/**
 * TOU-02 (recette v29) — le tableau de bord de la tour : « filtres » testés.
 *
 * Les chiffres de tête sont aussi les filtres de la liste : un chiffre qui ne correspond pas à ce que sa
 * puce retient serait un mensonge à l'écran. Ces épreuves tiennent la logique des filtres (états, cabinet,
 * recherche, adresse) sur des clients fictifs, sans écran.
 *
 * L'EXPORT de la liste n'existe pas dans la tour : il n'est pas testé parce qu'il n'est pas construit, et
 * le construire est une décision du dirigeant (voir /tmp/mesure/code-restant/etat.md, TOU-02).
 */
import type { CabinetDeLaTour, PmeDeLaTour } from "@malica/socle/ports/repositories";
import { describe, expect, it } from "vitest";

import {
  auQuota,
  cabinetsEtLeursPme,
  compterParFiltre,
  correspond,
  etatDeLaPme,
  etatDuCabinet,
  filtreDeLAdresse,
  FILTRES_PME,
  offresEnUneLigne,
  pmeRetenues,
} from "../clients-de-la-tour";

let n = 0;
function pme(champs: Partial<PmeDeLaTour> = {}): PmeDeLaTour {
  n += 1;
  return {
    id: `pme-${n}`,
    nom: `Société ${n}`,
    matricule: null,
    devise: "TND",
    cabinet_id: null,
    cabinet_nom: null,
    paye_par_cabinet: false,
    origine_abonnement: null,
    licence_id: `licence-${n}`,
    offre_code: "solo",
    offre_libelle: "Solo",
    statut: "active",
    lectures_consommees: 10,
    lectures_droit: 100,
    documents: 0,
    transmis_mois: 0,
    dernier_depot_le: null,
    etat: "payee",
    reste_du: null,
    devise_du: null,
    echeance_le: null,
    couvert_au: null,
    offert: null,
    ...champs,
  };
}

function cabinet(champs: Partial<CabinetDeLaTour> = {}): CabinetDeLaTour {
  n += 1;
  return {
    id: `cab-${n}`,
    nom: `Comptabilité ${n}`,
    matricule: null,
    juridiction: "TN",
    devise: "TND",
    etat: null,
    reste_du: null,
    devise_du: null,
    echeance_le: null,
    ...champs,
  };
}

const sansCabinet = pme({ nom: "Atelier Sans Comptabilité" });
const enRetard = pme({
  nom: "Boulangerie du Lac",
  cabinet_id: "c1",
  cabinet_nom: "Fiduciaire Hédi",
  etat: "en_retard",
});
const irrecouvrable = pme({
  nom: "Garage Zitouna",
  cabinet_id: "c2",
  cabinet_nom: "Comptes Élite",
  etat: "irrecouvrable",
});
const auQuotaPme = pme({
  nom: "Épicerie Ennour",
  cabinet_id: "c1",
  cabinet_nom: "Fiduciaire Hédi",
  lectures_consommees: 100,
  lectures_droit: 100,
});
const suspendue = pme({
  nom: "Librairie Hannibal",
  cabinet_id: "c2",
  cabinet_nom: "Comptes Élite",
  statut: "suspendue",
  matricule: "1234567A/A/M/000",
});
const TOUTES = [sansCabinet, enRetard, irrecouvrable, auQuotaPme, suspendue];

describe("le filtre lu dans l'adresse", () => {
  it("un filtre connu se garde, un inconnu ou absent vaut « tous »", () => {
    for (const f of FILTRES_PME) expect(filtreDeLAdresse(f)).toBe(f);
    for (const v of ["nimporte", "", undefined, null, 3, {}, "IMPAYES"])
      expect(filtreDeLAdresse(v)).toBe("tous");
  });
});

describe("les filtres de la liste des PME", () => {
  const retenues = (filtre: (typeof FILTRES_PME)[number]) =>
    pmeRetenues(TOUTES, { filtre, cabinet: null, recherche: "" }).map((p) => p.nom);

  it("« tous » ne retient rien de moins", () => {
    expect(retenues("tous")).toEqual(TOUTES.map((p) => p.nom));
  });
  it("« sans comptabilité » : celles qui n'ont pas de cabinet", () => {
    expect(retenues("sans_cabinet")).toEqual(["Atelier Sans Comptabilité"]);
  });
  it("« impayés » : en retard et irrécouvrable, pas une facture à échoir ni payée en partie", () => {
    expect(retenues("impayes")).toEqual(["Boulangerie du Lac", "Garage Zitouna"]);
    for (const etat of ["a_echoir", "partielle", "payee", null] as const) {
      expect(
        pmeRetenues([pme({ etat })], { filtre: "impayes", cabinet: null, recherche: "" }),
      ).toEqual([]);
    }
  });
  it("« au quota » : les lectures consommées ont atteint le droit", () => {
    expect(retenues("au_quota")).toEqual(["Épicerie Ennour"]);
  });
  it("« suspendues » : le statut dit suspendue, pas résiliée", () => {
    expect(retenues("suspendus")).toEqual(["Librairie Hannibal"]);
    expect(
      pmeRetenues([pme({ statut: "resiliee" })], {
        filtre: "suspendus",
        cabinet: null,
        recherche: "",
      }),
    ).toEqual([]);
  });

  it("chaque chiffre de tête est exactement ce que sa puce retient", () => {
    const comptes = compterParFiltre(TOUTES);
    for (const f of FILTRES_PME) expect(comptes[f], f).toBe(retenues(f).length);
    expect(comptes.tous).toBe(TOUTES.length);
  });
  it("une liste vide donne des zéros, pas une erreur", () => {
    expect(compterParFiltre([])).toEqual({
      tous: 0,
      sans_cabinet: 0,
      impayes: 0,
      offertes: 0,
      au_quota: 0,
      suspendus: 0,
    });
  });

  it("le cabinet choisi restreint, en plus du filtre", () => {
    const dansC1 = pmeRetenues(TOUTES, { filtre: "tous", cabinet: "c1", recherche: "" }).map(
      (p) => p.nom,
    );
    expect(dansC1).toEqual(["Boulangerie du Lac", "Épicerie Ennour"]);
    const impayesC1 = pmeRetenues(TOUTES, { filtre: "impayes", cabinet: "c1", recherche: "" }).map(
      (p) => p.nom,
    );
    expect(impayesC1).toEqual(["Boulangerie du Lac"]);
    expect(pmeRetenues(TOUTES, { filtre: "tous", cabinet: "inconnu", recherche: "" })).toEqual([]);
  });

  it("la recherche ignore la casse et les accents, et lit le nom, le matricule et le cabinet", () => {
    const cherche = (recherche: string) =>
      pmeRetenues(TOUTES, { filtre: "tous", cabinet: null, recherche }).map((p) => p.nom);
    expect(cherche("EPICERIE")).toEqual(["Épicerie Ennour"]);
    expect(cherche("  elite ")).toEqual(["Garage Zitouna", "Librairie Hannibal"]);
    expect(cherche("1234567a")).toEqual(["Librairie Hannibal"]);
    expect(cherche("hedi")).toEqual(["Boulangerie du Lac", "Épicerie Ennour"]);
    expect(cherche("")).toHaveLength(TOUTES.length);
    expect(cherche("introuvable")).toEqual([]);
  });

  it("le filtre, le cabinet et la recherche se cumulent", () => {
    const r = pmeRetenues(TOUTES, { filtre: "impayes", cabinet: "c2", recherche: "zitouna" });
    expect(r.map((p) => p.nom)).toEqual(["Garage Zitouna"]);
    expect(pmeRetenues(TOUTES, { filtre: "suspendus", cabinet: "c1", recherche: "" })).toEqual([]);
  });

  it("une valeur nulle ne casse pas la recherche", () => {
    expect(correspond("x", null, null)).toBe(false);
    expect(correspond("", null)).toBe(true);
    expect(correspond("lac", "Boulangerie du Lac", null)).toBe(true);
  });

  it("le filtre ne modifie ni ne réordonne la liste d'origine", () => {
    const avant = TOUTES.map((p) => p.id);
    pmeRetenues(TOUTES, { filtre: "impayes", cabinet: "c1", recherche: "lac" });
    expect(TOUTES.map((p) => p.id)).toEqual(avant);
  });
});

describe("l'état d'un client, tel que la pastille le dit", () => {
  it("une licence suspendue l'emporte sur l'état des factures", () => {
    expect(etatDeLaPme(pme({ statut: "suspendue", etat: "payee" }))).toBe("suspendu");
  });
  it("sans licence : « sans licence », quelles que soient les factures", () => {
    expect(etatDeLaPme(pme({ licence_id: null, statut: null, etat: "payee" }))).toBe(
      "sans_licence",
    );
  });
  it("les états des factures se disent un à un", () => {
    const attendu = {
      en_retard: "impaye",
      irrecouvrable: "irrecouvrable",
      partielle: "partiel",
      a_echoir: "a_echoir",
      payee: "paye",
    } as const;
    for (const [etat, pastille] of Object.entries(attendu)) {
      expect(etatDeLaPme(pme({ etat: etat as PmeDeLaTour["etat"] })), etat).toBe(pastille);
      expect(etatDuCabinet(cabinet({ etat: etat as CabinetDeLaTour["etat"] })), etat).toBe(
        pastille,
      );
    }
    expect(etatDeLaPme(pme({ etat: null }))).toBe("sans_facture");
  });
});

describe("au quota", () => {
  it("jamais sans droit connu, ni avec un droit nul, ni en dessous", () => {
    expect(auQuota(pme({ lectures_droit: null, lectures_consommees: 5 }))).toBe(false);
    expect(auQuota(pme({ lectures_droit: 10, lectures_consommees: null }))).toBe(false);
    expect(auQuota(pme({ lectures_droit: 0, lectures_consommees: 0 }))).toBe(false);
    expect(auQuota(pme({ lectures_droit: 10, lectures_consommees: 9 }))).toBe(false);
  });
  it("à la limite et au-delà", () => {
    expect(auQuota(pme({ lectures_droit: 10, lectures_consommees: 10 }))).toBe(true);
    expect(auQuota(pme({ lectures_droit: 10, lectures_consommees: 12 }))).toBe(true);
  });
});

describe("les cabinets et leurs PME", () => {
  it("groupe par cabinet, compte les actives et les pièces transmises, ordonne les offres", () => {
    const c = cabinet({ id: "cx" });
    const a = pme({
      cabinet_id: "cx",
      offre_code: "team",
      offre_libelle: "Team",
      transmis_mois: 4,
    });
    const b = pme({
      cabinet_id: "cx",
      offre_code: "team",
      offre_libelle: "Team",
      transmis_mois: 1,
      statut: "suspendue",
    });
    const d = pme({
      cabinet_id: "cx",
      offre_code: "solo",
      offre_libelle: "Solo",
      transmis_mois: 0,
    });
    const r = pme({
      cabinet_id: "cx",
      offre_code: "basic",
      offre_libelle: "Basic",
      statut: "resiliee",
    });
    const autre = pme({ cabinet_id: "cy" });
    const seule = pme({ cabinet_id: null });
    const [ligne] = cabinetsEtLeursPme([c], [a, b, d, r, autre, seule]);
    expect(ligne!.pme.map((p) => p.id)).toEqual([a.id, b.id, d.id, r.id]);
    expect(ligne!.actifs).toBe(2);
    expect(ligne!.transmisMois).toBe(5);
    expect(offresEnUneLigne(ligne!.offres)).toBe("Team ×2 · Solo ×1");
  });
  it("un cabinet sans PME existe quand même, vide", () => {
    const [ligne] = cabinetsEtLeursPme([cabinet()], []);
    expect(ligne).toMatchObject({ pme: [], offres: [], actifs: 0, transmisMois: 0 });
  });
});
