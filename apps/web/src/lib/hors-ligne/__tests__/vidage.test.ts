/**
 * Le vidage, avec un dépôt en mémoire et des ports factices.
 *
 * Ce qu'il établit : la pièce est rangée avant tout appel ; une application
 * tuée entre deux pas reprend au pas manquant avec la même clé ; un réseau
 * absent arrête la passe et recule ; un refus n'arrête pas les autres ; dix
 * appels concurrents ne font qu'une passe ; le plafond se dit.
 */
import { describe, expect, it } from "vitest";

import { ErreurApi, ErreurReseau, REFUS_A_RECOMMENCER } from "@/lib/transport/erreurs";

import { depotMemoire } from "../depot";
import {
  delaiAvantEssai,
  ESSAIS_D_EFFACEMENT,
  estAbandonne,
  estRefuse,
  nouvelElement,
  PLAFOND_ELEMENTS,
} from "../file";
import type { EtapeDeLAppareil, SuiviDeTrace } from "@malica/socle/ports/repositories";

import {
  creerVidage,
  EffacementReporte,
  FilePleine,
  suiviDuPas,
  type PortsDuVidage,
} from "../vidage";

/*
 * ============================ POURQUOI L'ENTRÉE TYPE N'EST PLUS « PERSONNEL »
 *
 * Elle l'était, et tous ces cas attendaient une lecture derrière le dépôt.
 * C'était justement le défaut : `public.lecture_autorisee` refuse toute pièce
 * `personnel` (B6), et la file demandait quand même. Trente pièces
 * photographiées, zéro lue, trente refus au journal d'audit.
 *
 * Le lot type est donc une pièce destinée à la société — le cas où la lecture
 * part vraiment. Le cas `personnel` a son propre scénario, juste en dessous.
 */
const ENTREE = {
  tenantId: "t1",
  entityId: null,
  source: "photo" as const,
  vis: "entite" as const,
  contentType: "application/pdf",
  nomFichier: "recu.pdf",
};

function octets(n = 10): Blob {
  return new Blob([new Uint8Array(n)], { type: "application/pdf" });
}

/** Des ports qui comptent, et échouent quand on le leur dit. */
function ports(defauts: Partial<Record<keyof PortsDuVidage, () => Error | null>> = {}) {
  const appels: string[] = [];
  let n = 0;
  const p: PortsDuVidage = {
    async enregistrer(e) {
      appels.push(`enregistrer:${e.cle}`);
      const d = defauts.enregistrer?.();
      if (d) throw d;
      n += 1;
      return `piece-${e.cle}`;
    },
    async deposerOctets(pieceId) {
      appels.push(`deposer:${pieceId}`);
      const d = defauts.deposerOctets?.();
      if (d) throw d;
    },
    async demanderLaLecture(pieceId) {
      appels.push(`lire:${pieceId}`);
      const d = defauts.demanderLaLecture?.();
      if (d) throw d;
    },
    async effacerLaPieceVide(pieceId) {
      appels.push(`effacer:${pieceId}`);
      const d = defauts.effacerLaPieceVide?.();
      if (d) throw d;
    },
  };
  return { ports: p, appels, enregistrees: () => n };
}

describe("un dépôt en ligne", () => {
  it("range d'abord, puis enregistre, dépose, demande la lecture, et purge", async () => {
    const depot = depotMemoire();
    const r = ports();
    const v = creerVidage({ compte: () => "compte-1", depot, ports: r.ports, enLigne: () => true });
    const cle = await v.deposer({ ...ENTREE, cle: "k1" }, octets());
    const arrivee = await v.attendre(cle, 1000);
    expect(arrivee).toMatchObject({ pieceId: "piece-k1" });
    await v.vider();
    expect(r.appels).toEqual(["enregistrer:k1", "deposer:piece-k1", "lire:piece-k1"]);
    expect(await depot.lister()).toEqual([]);
  });

  it("un dépôt refusé parce que la pièce est déjà scellée (409) est un dépôt arrivé", async () => {
    // Même clé rejouée, ou reçu regénéré pour les mêmes règlements : les octets
    // qui font foi sont déjà chez l'API. L'élément ne reste pas en échec.
    const depot = depotMemoire();
    const r = ports({
      deposerOctets: () => new ErreurApi("le contenu de cette pièce est scellé", 409),
    });
    const v = creerVidage({ compte: () => "compte-1", depot, ports: r.ports, enLigne: () => true });
    const cle = await v.deposer(
      { ...ENTREE, cle: "scelle", documentKind: "recu_de_paiement" },
      octets(),
    );
    const arrivee = await v.attendre(cle, 1000, "deposee");
    expect(arrivee).toMatchObject({ pieceId: "piece-scelle", etat: "deposee" });
    await v.vider();
    expect(await depot.lister()).toEqual([]);
  });

  it("les octets d'une pièce remplacée entre-temps (410) partent sans demander de lecture", async () => {
    // La photo a été reprise ailleurs avant que ses octets arrivent : l'API
    // n'en veut plus. Ce n'est ni un dépôt arrivé à relire, ni un échec à montrer.
    const depot = depotMemoire();
    const r = ports({ deposerOctets: () => new ErreurApi("refus.piece.remplacee", 410) });
    const v = creerVidage({ compte: () => "compte-1", depot, ports: r.ports, enLigne: () => true });
    await v.deposer({ ...ENTREE, cle: "tard" }, octets());
    await v.vider();
    expect(r.appels).toEqual(["enregistrer:tard", "deposer:piece-tard"]);
    expect(await depot.lister()).toEqual([]);
  });

  it("une reprise refusée se garde comme une pièce à part, ou remplace la version actuelle", async () => {
    const depot = depotMemoire();
    const cibles: Array<string | null> = [];
    let refus = true;
    const r = ports();
    const reprise: PortsDuVidage = {
      ...r.ports,
      async enregistrer(e) {
        cibles.push(e.remplace ?? null);
        if (refus) throw new ErreurApi("refus.piece.remplacee", 400);
        return r.ports.enregistrer(e);
      },
    };
    const v = creerVidage({ compte: () => "compte-1", depot, ports: reprise, enLigne: () => true });
    const cle = await v.deposer({ ...ENTREE, cle: "reprise", remplace: "A" }, octets());
    await v.vider();
    expect((await depot.lister())[0]).toMatchObject({
      etat: "echec_definitif",
      derniereErreur: "refus.piece.remplacee",
    });

    // « Remplacer la version actuelle » : la même photo, vers la courante.
    refus = false;
    await v.recibler(cle, "C");
    await v.vider();
    expect(cibles).toEqual(["A", "C"]);
    expect(await depot.lister()).toEqual([]);

    // « Garder comme nouvelle pièce » : sans lien.
    refus = true;
    const cle2 = await v.deposer({ ...ENTREE, cle: "libre", remplace: "A" }, octets());
    await v.vider();
    refus = false;
    await v.recibler(cle2, null);
    await v.vider();
    expect(cibles.slice(2)).toEqual(["A", null]);
    expect(await depot.lister()).toEqual([]);
  });

  it("attendre le dépôt ne conclut pas sur une pièce enregistrée mais encore vide", async () => {
    const depot = depotMemoire();
    const r = ports({ deposerOctets: () => new ErreurReseau("injoignable") });
    const v = creerVidage({ compte: () => "compte-1", depot, ports: r.ports, enLigne: () => true });
    const cle = await v.deposer({ ...ENTREE, cle: "vide" }, octets());
    const arrivee = await v.attendre(cle, 300, "deposee");
    expect(arrivee?.pieceId).toBe("piece-vide");
    expect(arrivee?.etat).toBe("enregistree");
  });

  it("un élément abandonné pendant son enregistrement ne revient pas quand l'appel aboutit", async () => {
    const depot = depotMemoire();
    let liberer: () => void = () => undefined;
    const enVol = new Promise<void>((r) => (liberer = r));
    const r = ports();
    const lent: PortsDuVidage = {
      ...r.ports,
      async enregistrer(e) {
        await enVol;
        return r.ports.enregistrer(e);
      },
    };
    const v = creerVidage({ compte: () => "compte-1", depot, ports: lent, enLigne: () => true });
    const cle = await v.deposer({ ...ENTREE, cle: "lent" }, octets());
    await v.abandonner(cle);
    liberer();
    await v.vider();
    expect(await depot.lister()).toEqual([]);
  });

  it("un nouveau dépôt sous une clé abandonnée repart normalement", async () => {
    const depot = depotMemoire();
    const r = ports();
    let t = 0;
    const v = creerVidage({
      compte: () => "compte-1",
      depot,
      ports: r.ports,
      enLigne: () => true,
      maintenant: () => Date.UTC(2026, 9, 25, 12, 0, t++),
    });
    const cle = await v.deposer({ ...ENTREE, cle: "meme-recu" }, octets());
    await v.abandonner(cle);
    await v.deposer({ ...ENTREE, cle: "meme-recu" }, octets());
    const arrivee = await v.attendre("meme-recu", 1000, "deposee");
    expect(arrivee).toMatchObject({ pieceId: "piece-meme-recu" });
  });

  it("un reçu que Malica vient de fabriquer ne repart PAS en lecture", async () => {
    /*
     * 13 octobre 2026. Trois reçus se sont retrouvés en base classés
     * « facture_vente » : déposés puis envoyés au modèle comme n'importe
     * quelle photo, ils en revenaient défigurés. Un reçu compté comme une
     * vente double le chiffre d'affaires, et il réapparaissait dans la liste
     * comme un document à classer — ces « Émetteur non trouvé » que
     * personne ne comprenait.
     *
     * Malica sait ce qu'elle vient de dessiner. La relire coûte un appel de
     * modèle pour en apprendre moins qu'elle n'en savait.
     */
    const depot = depotMemoire();
    const r = ports();
    const v = creerVidage({ compte: () => "compte-1", depot, ports: r.ports, enLigne: () => true });

    const cle = await v.deposer(
      { ...ENTREE, cle: "recu", documentKind: "recu_de_paiement" },
      octets(),
    );
    await v.attendre(cle, 1000);
    await v.vider();

    expect(r.appels).toEqual(["enregistrer:recu", "deposer:piece-recu"]);
    // Et la file se vide quand même : ne pas lire n'est pas rester coincé.
    expect(await depot.lister()).toEqual([]);
  });

  it("une pièce de l'espace privé est déposée, et PAS envoyée à la lecture", async () => {
    /*
     * 18 octobre 2026, mesuré sur le dossier d'atelier : 30 pièces
     * photographiées, 0 lue. Toute pièce née de l'obturateur naît
     * `personnel` — c'est la décision du 7 octobre, et elle est juste : rien
     * ne part avant d'être connu. Et `public.lecture_autorisee` refuse toute
     * pièce `personnel` : B6, l'espace privé l'est aussi du patron.
     *
     * La file demandait quand même, et récoltait un refus par pièce au
     * journal d'audit. Demander ce qu'on sait refusé n'est pas une sécurité,
     * c'est du bruit.
     *
     * Ce qui ne change pas, et c'est la règle absolue : la CAPTURE n'est
     * jamais bloquée. La pièce est enregistrée, ses octets déposés, elle
     * existe et se relit. Seule la lecture ne part pas — et c'est l'écran de
     * capture qui la demande, une fois la destination répondue.
     */
    const depot = depotMemoire();
    const r = ports();
    const v = creerVidage({ compte: () => "compte-1", depot, ports: r.ports, enLigne: () => true });

    const cle = await v.deposer({ ...ENTREE, cle: "privee", vis: "personnel" }, octets());
    await v.attendre(cle, 1000);
    await v.vider();

    expect(r.appels).toEqual(["enregistrer:privee", "deposer:piece-privee"]);
    expect(await depot.lister()).toEqual([]);
  });
});

describe("une pièce arrivée", () => {
  it("se dit une fois par pièce, privée comprise, et pas à chaque passe", async () => {
    // Le rappel compte les pièces pour la demande d'avis Google Play (avis-du-magasin.ts).
    const depot = depotMemoire();
    const r = ports();
    let arrivees = 0;
    const v = creerVidage({
      compte: () => "compte-1",
      depot,
      ports: r.ports,
      enLigne: () => true,
      surPieceArrivee: () => {
        arrivees += 1;
      },
    });
    await v.attendre(await v.deposer({ ...ENTREE, cle: "a1" }, octets()), 1000);
    await v.attendre(await v.deposer({ ...ENTREE, cle: "p1", vis: "personnel" }, octets()), 1000);
    await v.vider();
    await v.vider();
    expect(arrivees).toBe(2);
  });
});

describe("hors ligne, puis de retour", () => {
  it("garde tout, n'appelle rien, et part dans l'ordre au retour du réseau", async () => {
    const depot = depotMemoire();
    let enLigne = false;
    const r = ports();
    const v = creerVidage({
      compte: () => "compte-1",
      depot,
      ports: r.ports,
      enLigne: () => enLigne,
    });
    await v.deposer({ ...ENTREE, cle: "k1" }, octets());
    await v.deposer({ ...ENTREE, cle: "k2" }, octets());
    expect(await v.attendre("k1", 20)).toMatchObject({ etat: "a_envoyer", pieceId: null });
    expect(r.appels).toEqual([]);
    expect((await depot.lister()).map((e) => e.cle)).toEqual(["k1", "k2"]);

    enLigne = true;
    await v.vider();
    expect(r.appels).toEqual([
      "enregistrer:k1",
      "deposer:piece-k1",
      "lire:piece-k1",
      "enregistrer:k2",
      "deposer:piece-k2",
      "lire:piece-k2",
    ]);
  });
});

describe("tuée entre deux pas", () => {
  it("reprend au pas manquant, avec la même clé, sans enregistrer deux fois", async () => {
    const depot = depotMemoire();
    // Première vie : les octets tombent en panne réseau après l'enregistrement.
    let panne = true;
    const r1 = ports({ deposerOctets: () => (panne ? new ErreurReseau("hors_ligne") : null) });
    const v1 = creerVidage({
      compte: () => "compte-1",
      depot,
      ports: r1.ports,
      enLigne: () => true,
    });
    await v1.deposer({ ...ENTREE, cle: "k1" }, octets());
    await v1.vider();
    expect(r1.appels).toEqual(["enregistrer:k1", "deposer:piece-k1"]);
    const persiste = (await depot.lister())[0]!;
    expect(persiste).toMatchObject({ etat: "enregistree", pieceId: "piece-k1", tentatives: 1 });

    // Seconde vie : un nouveau vidage sur le même dépôt, une fois le délai passé.
    panne = false;
    const r2 = ports();
    const v2 = creerVidage({
      compte: () => "compte-1",
      depot,
      ports: r2.ports,
      enLigne: () => true,
      maintenant: () => Date.now() + 10_000,
    });
    await v2.vider();
    expect(r2.appels).toEqual(["deposer:piece-k1", "lire:piece-k1"]);
    expect(r2.enregistrees()).toBe(0);
    expect(await depot.lister()).toEqual([]);
  });
});

describe("les échecs pendant une passe", () => {
  it("un réseau absent arrête la passe : les suivants attendent", async () => {
    const depot = depotMemoire();
    const r = ports({ enregistrer: () => new ErreurReseau("injoignable") });
    const v = creerVidage({ compte: () => "compte-1", depot, ports: r.ports, enLigne: () => true });
    await v.deposer({ ...ENTREE, cle: "k1" }, octets());
    await v.deposer({ ...ENTREE, cle: "k2" }, octets());
    await v.vider();
    // Une seule tentative, sur le premier ; le second n'a pas été touché.
    expect(r.appels.filter((a) => a.startsWith("enregistrer")).length).toBeLessThanOrEqual(2);
    const [k1] = await depot.lister();
    expect(k1).toMatchObject({ cle: "k1", etat: "a_envoyer", tentatives: 1 });
    expect(k1!.prochainEssaiLe).not.toBeNull();
  });

  it("un refus de l'API marque l'élément, et laisse partir les suivants", async () => {
    const depot = depotMemoire();
    let premier = true;
    const r = ports({
      enregistrer: () => {
        if (premier) {
          premier = false;
          return new ErreurApi("pièce trop volumineuse", 413);
        }
        return null;
      },
    });
    const v = creerVidage({ compte: () => "compte-1", depot, ports: r.ports, enLigne: () => true });
    await v.deposer({ ...ENTREE, cle: "k1" }, octets());
    await v.deposer({ ...ENTREE, cle: "k2" }, octets());
    await v.vider();
    const restants = await depot.lister();
    expect(restants).toHaveLength(1);
    expect(restants[0]).toMatchObject({
      cle: "k1",
      etat: "echec_definitif",
      derniereErreur: "pièce trop volumineuse",
    });
    expect(r.appels).toContain("lire:piece-k2");

    // « Réessayer » remet k1 en route ; « abandonner » le retire.
    await v.reessayer("k1");
    await v.vider();
    expect(await depot.lister()).toEqual([]);
  });

  /*
   * Recette H-20 (4 décembre 2026) : une pièce refusée au dépôt de ses octets
   * (41 Mo, 413) puis « Abandonnée » restait sur le serveur, sans contenu :
   * comptée dans la liste, une vignette en 404. L'abandon efface aussi la
   * pièce née à l'enregistrement — jamais une pièce dont les octets sont partis.
   */
  it("abandonner un refus au dépôt des octets efface aussi la pièce vide du serveur", async () => {
    const depot = depotMemoire();
    const r = ports({
      deposerOctets: () => new ErreurApi("refus.piece.trop_volumineuse?limite=40", 413),
    });
    const v = creerVidage({ compte: () => "compte-1", depot, ports: r.ports, enLigne: () => true });
    await v.deposer({ ...ENTREE, cle: "lourde" }, octets());
    await v.vider();
    expect(await depot.lister()).toMatchObject([
      { cle: "lourde", etat: "echec_definitif", pieceId: "piece-lourde" },
    ]);
    await v.abandonner("lourde");
    expect(r.appels).toContain("effacer:piece-lourde");
    expect(await depot.lister()).toEqual([]);
  });

  it("l'abandon dit quelle pièce il a effacée", async () => {
    const depot = depotMemoire();
    const r = ports({
      deposerOctets: () => new ErreurApi("refus.piece.trop_volumineuse?limite=40", 413),
    });
    const v = creerVidage({ compte: () => "compte-1", depot, ports: r.ports, enLigne: () => true });
    await v.deposer({ ...ENTREE, cle: "dite" }, octets());
    await v.vider();
    expect(await v.abandonner("dite")).toBe("piece-dite");
  });

  /*
   * Recette H-23 (re-test 3 de H-20) : un effacement en panne (502, réseau)
   * était avalé — la pièce vide restait, sans message ni reprise. Il se
   * reprend, au rythme de la file, un nombre borné de fois.
   */
  it("un effacement en panne passagère se reprend, au rythme de la file", async () => {
    const depot = depotMemoire();
    let pannes = 2;
    const r = ports({
      deposerOctets: () => new ErreurApi("refus.piece.trop_volumineuse?limite=40", 413),
      effacerLaPieceVide: () => (pannes-- > 0 ? new ErreurApi("passerelle", 502) : null),
    });
    const attentes: number[] = [];
    const v = creerVidage({
      compte: () => "compte-1",
      depot,
      ports: r.ports,
      enLigne: () => true,
      patienter: async (ms) => {
        attentes.push(ms);
      },
    });
    await v.deposer({ ...ENTREE, cle: "reprise" }, octets());
    await v.vider();
    expect(await v.abandonner("reprise")).toBe("piece-reprise");
    expect(r.appels.filter((a) => a === "effacer:piece-reprise")).toHaveLength(3);
    expect(attentes).toEqual([delaiAvantEssai(1), delaiAvantEssai(2)]);
  });

  it("un effacement toujours en panne s'arrête, et l'abandon le dit", async () => {
    const depot = depotMemoire();
    const r = ports({
      deposerOctets: () => new ErreurApi("refus.piece.trop_volumineuse?limite=40", 413),
      effacerLaPieceVide: () => new ErreurReseau("injoignable"),
    });
    const v = creerVidage({
      compte: () => "compte-1",
      depot,
      ports: r.ports,
      enLigne: () => true,
      patienter: async () => {},
    });
    await v.deposer({ ...ENTREE, cle: "panne" }, octets());
    await v.vider();
    const echec = await v.abandonner("panne").catch((e: unknown) => e);
    expect(echec).toBeInstanceOf(EffacementReporte);
    expect((echec as EffacementReporte).pieceId).toBe("piece-panne");
    expect((echec as EffacementReporte).cause).toBeInstanceOf(ErreurReseau);
    expect(r.appels.filter((a) => a === "effacer:piece-panne")).toHaveLength(ESSAIS_D_EFFACEMENT);
  });

  /*
   * Recette H-24 (re-test 4 de H-23) : l'élément était retiré de la file AVANT
   * l'effacement. Pendant les reprises, puis pour de bon après leur échec, la
   * pièce vide revenait dans le lot (« Suivant (1) ») et dans « À lire », et
   * plus aucun geste ne relançait l'effacement. L'élément reste, marqué
   * abandonné, jusqu'à ce que la pièce soit effacée.
   */
  describe("un abandon dont l'effacement est en panne (H-24)", () => {
    const LOURDE = () => new ErreurApi("refus.piece.trop_volumineuse?limite=40", 413);

    it("pendant les reprises du geste, l'élément reste dans la file, abandonné", async () => {
      const depot = depotMemoire();
      let pannes = 2;
      const r = ports({
        deposerOctets: LOURDE,
        effacerLaPieceVide: () => (pannes-- > 0 ? new ErreurReseau("injoignable") : null),
      });
      const pendant: unknown[] = [];
      const v = creerVidage({
        compte: () => "compte-1",
        depot,
        ports: r.ports,
        enLigne: () => true,
        patienter: async () => {
          pendant.push(await depot.lister());
        },
      });
      await v.deposer({ ...ENTREE, cle: "attente" }, octets());
      await v.vider();
      expect(await v.abandonner("attente")).toBe("piece-attente");
      expect(pendant).toHaveLength(2);
      for (const liste of pendant as Array<Array<Parameters<typeof estAbandonne>[0]>>) {
        expect(liste).toHaveLength(1);
        expect(estAbandonne(liste[0]!)).toBe(true);
        expect(liste[0]!.pieceId).toBe("piece-attente");
        // Ce n'est plus un refus à trancher : rien ne le propose à « Réessayer ».
        expect(estRefuse(liste[0]!)).toBe(false);
      }
      expect(await depot.lister()).toEqual([]);
    });

    it("reprises épuisées, l'élément reste, abandonné, et attend son prochain essai", async () => {
      const t = Date.UTC(2026, 11, 4, 18, 0, 0);
      const depot = depotMemoire();
      const r = ports({
        deposerOctets: LOURDE,
        effacerLaPieceVide: () => new ErreurReseau("injoignable"),
      });
      const v = creerVidage({
        compte: () => "compte-1",
        depot,
        ports: r.ports,
        enLigne: () => true,
        maintenant: () => t,
        patienter: async () => {},
      });
      await v.deposer({ ...ENTREE, cle: "reste" }, octets());
      await v.vider();
      await expect(v.abandonner("reste")).rejects.toBeInstanceOf(EffacementReporte);
      const [e] = await depot.lister();
      expect(e).toMatchObject({ cle: "reste", pieceId: "piece-reste" });
      expect(estAbandonne(e!)).toBe(true);
      expect(e!.prochainEssaiLe).toBe(
        new Date(t + delaiAvantEssai(ESSAIS_D_EFFACEMENT)).toISOString(),
      );
      // Avant son heure, la passe ne le touche pas.
      const avant = r.appels.length;
      await v.vider();
      expect(r.appels).toHaveLength(avant);
    });

    it("la file reprend seule l'effacement, au retour du réseau, puis retire l'élément", async () => {
      let t = Date.UTC(2026, 11, 4, 18, 0, 0);
      let enLigne = true;
      let panne = true;
      const depot = depotMemoire();
      const r = ports({
        deposerOctets: LOURDE,
        effacerLaPieceVide: () => (panne ? new ErreurReseau("injoignable") : null),
      });
      const v = creerVidage({
        compte: () => "compte-1",
        depot,
        ports: r.ports,
        enLigne: () => enLigne,
        maintenant: () => t,
        patienter: async () => {},
      });
      await v.deposer({ ...ENTREE, cle: "retour" }, octets());
      await v.vider();
      await expect(v.abandonner("retour")).rejects.toBeInstanceOf(EffacementReporte);

      // Hors ligne, rien ne part.
      enLigne = false;
      t += 60_000;
      const avant = r.appels.length;
      await v.vider();
      expect(r.appels).toHaveLength(avant);

      // Le réseau revient : la passe efface la pièce, et l'élément s'en va.
      enLigne = true;
      panne = false;
      await v.vider();
      expect(r.appels.slice(avant)).toEqual(["effacer:piece-retour"]);
      expect(await depot.lister()).toEqual([]);
      // Jamais d'envoi ni de nouvel enregistrement pour un élément abandonné.
      expect(r.appels.filter((a) => a === "enregistrer:retour")).toHaveLength(1);
      expect(r.appels.filter((a) => a === "deposer:piece-retour")).toHaveLength(1);
    });

    it("une panne à la reprise recule l'élément, sans rien envoyer", async () => {
      let t = Date.UTC(2026, 11, 4, 18, 0, 0);
      const depot = depotMemoire();
      const r = ports({
        deposerOctets: LOURDE,
        effacerLaPieceVide: () => new ErreurApi("passerelle", 502),
      });
      const v = creerVidage({
        compte: () => "compte-1",
        depot,
        ports: r.ports,
        enLigne: () => true,
        maintenant: () => t,
        patienter: async () => {},
      });
      await v.deposer({ ...ENTREE, cle: "recule" }, octets());
      await v.vider();
      await expect(v.abandonner("recule")).rejects.toBeInstanceOf(EffacementReporte);
      t += delaiAvantEssai(ESSAIS_D_EFFACEMENT);
      await v.vider();
      const [e] = await depot.lister();
      expect(estAbandonne(e!)).toBe(true);
      expect(e!.tentatives).toBe(ESSAIS_D_EFFACEMENT + 1);
      expect(e!.prochainEssaiLe).toBe(
        new Date(t + delaiAvantEssai(ESSAIS_D_EFFACEMENT + 1)).toISOString(),
      );
      expect(r.appels.filter((a) => a.startsWith("deposer"))).toHaveLength(1);
    });

    it("« Abandonner » de nouveau relance l'effacement tout de suite", async () => {
      let panne = true;
      const depot = depotMemoire();
      const r = ports({
        deposerOctets: LOURDE,
        effacerLaPieceVide: () => (panne ? new ErreurReseau("injoignable") : null),
      });
      const v = creerVidage({
        compte: () => "compte-1",
        depot,
        ports: r.ports,
        enLigne: () => true,
        patienter: async () => {},
      });
      await v.deposer({ ...ENTREE, cle: "encore" }, octets());
      await v.vider();
      await expect(v.abandonner("encore")).rejects.toBeInstanceOf(EffacementReporte);
      panne = false;
      expect(await v.abandonner("encore")).toBe("piece-encore");
      expect(await depot.lister()).toEqual([]);
    });

    it("« Réessayer » sur un élément abandonné ne le renvoie pas", async () => {
      const depot = depotMemoire();
      const r = ports({
        deposerOctets: LOURDE,
        effacerLaPieceVide: () => new ErreurReseau("injoignable"),
      });
      const v = creerVidage({
        compte: () => "compte-1",
        depot,
        ports: r.ports,
        enLigne: () => true,
        patienter: async () => {},
      });
      await v.deposer({ ...ENTREE, cle: "fige" }, octets());
      await v.vider();
      await expect(v.abandonner("fige")).rejects.toBeInstanceOf(EffacementReporte);
      await v.reessayer("fige");
      await v.vider();
      expect(r.appels.filter((a) => a === "enregistrer:fige")).toHaveLength(1);
      expect(r.appels.filter((a) => a === "deposer:piece-fige")).toHaveLength(1);
      expect(estAbandonne((await depot.lister())[0]!)).toBe(true);
    });

    it("un refus de la base à la reprise retire l'élément : rien ne se reprend plus", async () => {
      let t = Date.UTC(2026, 11, 4, 18, 0, 0);
      let reponse: () => Error | null = () => new ErreurReseau("injoignable");
      const depot = depotMemoire();
      const r = ports({ deposerOctets: LOURDE, effacerLaPieceVide: () => reponse() });
      const v = creerVidage({
        compte: () => "compte-1",
        depot,
        ports: r.ports,
        enLigne: () => true,
        maintenant: () => t,
        patienter: async () => {},
      });
      await v.deposer({ ...ENTREE, cle: "interdite" }, octets());
      await v.vider();
      await expect(v.abandonner("interdite")).rejects.toBeInstanceOf(EffacementReporte);
      reponse = () => new ErreurApi("refus.suppression.interdite", 403);
      t += delaiAvantEssai(ESSAIS_D_EFFACEMENT);
      await v.vider();
      expect(await depot.lister()).toEqual([]);
    });
  });

  it("un refus de la base à l'effacement ne se reprend pas", async () => {
    const depot = depotMemoire();
    const r = ports({
      deposerOctets: () => new ErreurApi("refus.piece.trop_volumineuse?limite=40", 413),
      effacerLaPieceVide: () => new ErreurApi("refus.suppression.interdite", 403),
    });
    const v = creerVidage({
      compte: () => "compte-1",
      depot,
      ports: r.ports,
      enLigne: () => true,
      patienter: async () => {},
    });
    await v.deposer({ ...ENTREE, cle: "refusee" }, octets());
    await v.vider();
    await expect(v.abandonner("refusee")).rejects.toBeInstanceOf(ErreurApi);
    expect(r.appels.filter((a) => a === "effacer:piece-refusee")).toHaveLength(1);
    expect(await depot.lister()).toEqual([]);
  });

  it("une pièce dont les octets sont partis ne s'efface jamais, même par la reprise", async () => {
    const depot = depotMemoire();
    const r = ports({ demanderLaLecture: () => new ErreurApi("refus.lecture.quota", 403) });
    const v = creerVidage({
      compte: () => "compte-1",
      depot,
      ports: r.ports,
      enLigne: () => true,
      patienter: async () => {},
    });
    await v.deposer({ ...ENTREE, cle: "pleine" }, octets());
    await v.vider();
    expect(await v.abandonner("pleine")).toBeNull();
    expect(r.appels.filter((a) => a.startsWith("effacer"))).toEqual([]);
  });

  it("abandonner un refus de la lecture n'efface pas la pièce : ses octets sont partis", async () => {
    const depot = depotMemoire();
    const r = ports({ demanderLaLecture: () => new ErreurApi("refus.lecture.quota", 403) });
    const v = creerVidage({ compte: () => "compte-1", depot, ports: r.ports, enLigne: () => true });
    await v.deposer({ ...ENTREE, cle: "lue" }, octets());
    await v.vider();
    expect(await depot.lister()).toMatchObject([{ cle: "lue", etat: "echec_definitif" }]);
    await v.abandonner("lue");
    expect(r.appels.filter((a) => a.startsWith("effacer"))).toEqual([]);
    expect(await depot.lister()).toEqual([]);
  });

  it("un élément rangé avant que la file retienne ses octets ne s'efface pas à l'abandon", async () => {
    const depot = depotMemoire();
    const r = ports();
    const v = creerVidage({
      compte: () => "compte-1",
      depot,
      ports: r.ports,
      enLigne: () => false,
    });
    const ancien = {
      ...nouvelElement({ ...ENTREE, cle: "ancien", taille: 10 }, Date.UTC(2026, 10, 1)),
      etat: "echec_definitif" as const,
      pieceId: "piece-ancien",
      derniereErreur: "refus.lecture.quota",
    };
    delete (ancien as { octetsDeposes?: boolean }).octetsDeposes;
    await depot.ecrire(ancien, octets());
    await v.abandonner("ancien");
    expect(r.appels.filter((a) => a.startsWith("effacer"))).toEqual([]);
    expect(await depot.lister()).toEqual([]);
  });

  it("abandonner un refus à l'enregistrement n'efface rien : aucune pièce n'est née", async () => {
    const depot = depotMemoire();
    const r = ports({ enregistrer: () => new ErreurApi("refus.societe.archivee", 403) });
    const v = creerVidage({ compte: () => "compte-1", depot, ports: r.ports, enLigne: () => true });
    await v.deposer({ ...ENTREE, cle: "archivee" }, octets());
    await v.vider();
    await v.abandonner("archivee");
    expect(r.appels.filter((a) => a.startsWith("effacer"))).toEqual([]);
  });

  it("la pièce née d'un enregistrement en vol au moment de l'abandon s'efface à son retour", async () => {
    const depot = depotMemoire();
    let liberer: () => void = () => undefined;
    const enVol = new Promise<void>((ok) => (liberer = ok));
    const r = ports();
    const lent: PortsDuVidage = {
      ...r.ports,
      async enregistrer(e) {
        await enVol;
        return r.ports.enregistrer(e);
      },
    };
    const v = creerVidage({ compte: () => "compte-1", depot, ports: lent, enLigne: () => true });
    await v.deposer({ ...ENTREE, cle: "en-vol" }, octets());
    await v.abandonner("en-vol");
    liberer();
    await v.vider();
    expect(r.appels).toContain("effacer:piece-en-vol");
    expect(r.appels).not.toContain("deposer:piece-en-vol");
    expect(await depot.lister()).toEqual([]);
  });

  it("un 401 arrête la passe sans compter une tentative : la session est à refaire", async () => {
    const depot = depotMemoire();
    const r = ports({ enregistrer: () => new ErreurApi("authentification requise", 401) });
    const v = creerVidage({ compte: () => "compte-1", depot, ports: r.ports, enLigne: () => true });
    await v.deposer({ ...ENTREE, cle: "k1" }, octets());
    await v.vider();
    expect((await depot.lister())[0]).toMatchObject({ etat: "a_envoyer", tentatives: 0 });
  });
});

describe("une réponse passagère n'est pas un refus", () => {
  const T0 = Date.parse("2026-09-05T20:00:00Z");
  const essaiDans = (iso: string | null) => (Date.parse(iso!) - T0) / 1000;

  it.each([
    ["408", new ErreurApi("trop long", 408)],
    ["425", new ErreurApi("trop tôt", 425)],
    ["429", new ErreurApi("trop de demandes", 429)],
    ["deux gestes simultanés en base", new ErreurApi(REFUS_A_RECOMMENCER, 400)],
  ])("%s : la pièce attend, et repart seule", async (_nom, panne) => {
    const depot = depotMemoire();
    let heure = T0;
    let enPanne = true;
    const r = ports({ enregistrer: () => (enPanne ? panne : null) });
    const v = creerVidage({
      depot,
      compte: () => "compte-1",
      ports: r.ports,
      enLigne: () => true,
      maintenant: () => heure,
    });
    await v.deposer({ ...ENTREE, cle: "k" }, octets());
    await v.vider();
    expect(await depot.lister()).toMatchObject([{ etat: "a_envoyer", tentatives: 1 }]);
    enPanne = false;
    heure += 1000;
    await v.vider();
    expect(await depot.lister()).toEqual([]);
  });

  it("le délai demandé par le serveur est tenu, et la passe s'arrête", async () => {
    const depot = depotMemoire();
    const r = ports({ enregistrer: () => new ErreurApi("trop de demandes", 429, null, 60) });
    const v = creerVidage({
      depot,
      compte: () => "compte-1",
      ports: r.ports,
      enLigne: () => false,
      maintenant: () => T0,
    });
    for (const cle of ["k1", "k2", "k3"]) await v.deposer({ ...ENTREE, cle }, octets());
    const enLigne = creerVidage({
      depot,
      compte: () => "compte-1",
      ports: r.ports,
      enLigne: () => true,
      maintenant: () => T0,
    });
    await enLigne.vider();
    expect(r.appels).toHaveLength(1);
    const [premier, ...autres] = (await depot.lister()).sort((a, b) => a.cle.localeCompare(b.cle));
    expect(essaiDans(premier!.prochainEssaiLe)).toBe(60);
    expect(autres.map((e) => e.etat)).toEqual(["a_envoyer", "a_envoyer"]);
  });

  it("un délai démesuré se borne à une heure", async () => {
    const depot = depotMemoire();
    const r = ports({ enregistrer: () => new ErreurApi("plus tard", 429, null, 1e30) });
    const v = creerVidage({
      depot,
      compte: () => "compte-1",
      ports: r.ports,
      enLigne: () => true,
      maintenant: () => T0,
    });
    await v.deposer({ ...ENTREE, cle: "k" }, octets());
    await v.vider();
    expect(essaiDans((await depot.lister())[0]!.prochainEssaiLe)).toBe(3600);
  });

  it("à l'effacement d'un abandon, l'élément reste et l'heure demandée est tenue", async () => {
    const depot = depotMemoire();
    const r = ports({
      deposerOctets: () => new ErreurApi("trop lourde", 413),
      effacerLaPieceVide: () => new ErreurApi("trop de demandes", 429, null, 60),
    });
    const attentes: number[] = [];
    const v = creerVidage({
      depot,
      compte: () => "compte-1",
      ports: r.ports,
      enLigne: () => true,
      maintenant: () => T0,
      patienter: async (ms) => void attentes.push(ms),
    });
    await v.deposer({ ...ENTREE, cle: "k" }, octets());
    await v.vider();
    // Le geste ne retient pas la personne une minute : la file reprendra.
    await expect(v.abandonner("k")).rejects.toBeInstanceOf(EffacementReporte);
    expect(attentes).toEqual([]);
    const [reste] = await depot.lister();
    expect(estAbandonne(reste!)).toBe(true);
    expect(essaiDans(reste!.prochainEssaiLe)).toBe(60);

    // Et la reprise, encore refusée pour un temps, ne retire pas l'élément.
    await depot.ecrire({ ...reste!, prochainEssaiLe: null });
    await v.vider();
    expect(essaiDans((await depot.lister())[0]!.prochainEssaiLe)).toBe(60);
  });
});

describe("le vol unique et le plafond", () => {
  it("dix appels concurrents ne font qu'une passe", async () => {
    const depot = depotMemoire();
    const r = ports();
    const v = creerVidage({ compte: () => "compte-1", depot, ports: r.ports, enLigne: () => true });
    await v.deposer({ ...ENTREE, cle: "k1" }, octets());
    await Promise.all(Array.from({ length: 10 }, () => v.vider()));
    expect(r.appels).toEqual(["enregistrer:k1", "deposer:piece-k1", "lire:piece-k1"]);
  });

  it("au-delà du plafond, la file le dit au lieu de jeter", async () => {
    const depot = depotMemoire();
    const r = ports();
    const v = creerVidage({
      compte: () => "compte-1",
      depot,
      ports: r.ports,
      enLigne: () => false,
    });
    for (let i = 0; i < PLAFOND_ELEMENTS; i += 1) {
      await v.deposer({ ...ENTREE, cle: `k${i}` }, octets(1));
    }
    await expect(v.deposer({ ...ENTREE, cle: "trop" }, octets(1))).rejects.toBeInstanceOf(
      FilePleine,
    );
    await v.abandonner("k0");
    await expect(v.deposer({ ...ENTREE, cle: "encore" }, octets(1))).resolves.toBe("encore");
  });
});

describe("la trace suit la pièce, de la capture à la synchronisation", () => {
  const TRACE = "0b5c7f4e-2a51-4c1e-9d0e-6f7a1b2c3d4e";

  it("hors ligne puis deux échecs réseau : la même trace et la même clé à chaque renvoi", async () => {
    const depot = depotMemoire();
    let enLigne = false;
    let pannes = 2;
    const suivis: string[] = [];
    const noter = (pas: string, suivi: SuiviDeTrace | null) =>
      suivis.push(`${pas}:${suivi?.trace ?? "-"}:${suivi?.cle ?? "-"}`);
    const ports: PortsDuVidage = {
      async enregistrer(e) {
        noter("enregistrer", suiviDuPas(e, "enregistrer"));
        if (pannes > 0) {
          pannes -= 1;
          throw new ErreurReseau("injoignable");
        }
        return "piece-1";
      },
      async deposerOctets(_id, _o, _t, suivi) {
        noter("octets", suivi);
      },
      async demanderLaLecture(_id, suivi) {
        noter("lecture", suivi);
      },
      async effacerLaPieceVide() {},
    };
    const etapes: EtapeDeLAppareil[] = [];
    const retenues: string[] = [];
    let horloge = Date.parse("2026-11-03T08:00:00Z");
    const v = creerVidage({
      compte: () => "compte-1",
      depot,
      ports,
      enLigne: () => enLigne,
      maintenant: () => horloge,
      nouvelleTrace: () => TRACE,
      parcours: {
        signaler: (e) => etapes.push(e),
        retenir: (ids, trace) => retenues.push(`${ids.join(",")}>${trace}`),
      },
    });

    // La capture, sans réseau : rangée, tracée, en attente.
    await v.deposer({ ...ENTREE, cle: "k1" }, octets());
    const range = (await depot.lister())[0]!;
    expect(range).toMatchObject({ trace: TRACE, horsLigneLe: "2026-11-03T08:00:00.000Z" });
    expect(etapes.map((e) => e.etape)).toEqual(["capture", "file_hors_ligne"]);

    // Le réseau revient, tombe deux fois, puis tient : trois passes.
    enLigne = true;
    for (let i = 0; i < 3; i += 1) {
      horloge += 10 * 60 * 1000;
      await v.vider();
    }
    expect(await depot.lister()).toEqual([]);
    expect(suivis).toEqual([
      `enregistrer:${TRACE}:k1.enregistrer`,
      `enregistrer:${TRACE}:k1.enregistrer`,
      `enregistrer:${TRACE}:k1.enregistrer`,
      `octets:${TRACE}:k1.octets`,
      `lecture:${TRACE}:k1.lecture`,
    ]);
    expect(retenues).toEqual([`k1>${TRACE}`, `piece-1>${TRACE}`]);

    // Une seule trace d'un bout à l'autre ; la synchronisation nomme la pièce,
    // part une fois, et mesure l'attente depuis la mise en file.
    expect(new Set(etapes.map((e) => e.trace))).toEqual(new Set([TRACE]));
    const synchro = etapes.filter((e) => e.etape === "synchronisation");
    expect(synchro).toHaveLength(1);
    expect(synchro[0]).toMatchObject({
      issue: "ok",
      cle: "synchronisation",
      piece: "piece-1",
      debut: "2026-11-03T08:00:00.000Z",
      dureeMs: 30 * 60 * 1000,
      detail: { tentatives: 2 },
    });
    // Capture et attente se redisent à l'arrivée, avec la pièce et la même clé.
    expect(etapes.filter((e) => e.etape === "capture").map((e) => [e.cle, e.piece])).toEqual([
      ["capture", null],
      ["capture", "piece-1"],
    ]);
  });

  it("un refus définitif se dit comme une synchronisation refusée", async () => {
    const depot = depotMemoire();
    const r = ports({ enregistrer: () => new ErreurApi("refus.piece.remplacee", 400) });
    const etapes: EtapeDeLAppareil[] = [];
    const v = creerVidage({
      compte: () => "compte-1",
      depot,
      ports: r.ports,
      enLigne: () => true,
      nouvelleTrace: () => TRACE,
      parcours: { signaler: (e) => etapes.push(e), retenir: () => undefined },
    });
    await v.deposer({ ...ENTREE, cle: "k1" }, octets());
    await v.vider();
    expect(etapes.find((e) => e.etape === "synchronisation")).toMatchObject({
      issue: "refus",
      trace: TRACE,
    });
  });
});

describe("ce que l'appareil a envoyé, l'application fermée", () => {
  it("se retire de la file, sans rien renvoyer, et l'arrivée se dit", async () => {
    const depot = depotMemoire();
    const r = ports();
    const arrivees: string[] = [];
    await depot.ecrire(
      {
        ...nouvelElement({ ...ENTREE, cle: "k", taille: 3 }, 0),
        etat: "lecture_demandee",
        pieceId: "p1",
      },
      octets(3),
    );
    const v = creerVidage({
      depot,
      ports: r.ports,
      compte: () => null,
      enLigne: () => false,
      surPieceArrivee: () => arrivees.push("arrivee"),
    });
    const vus: (string | null)[] = [];
    v.surChangement((liste) => vus.push(...liste.map((e) => e.pieceId)));
    await v.vider();
    expect(r.appels).toEqual([]);
    expect(await depot.lister()).toEqual([]);
    expect(arrivees).toEqual(["arrivee"]);
    expect(vus).toContain("p1");
  });
});
