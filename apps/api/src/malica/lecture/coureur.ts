/**
 * Le coureur — ce qui fait tourner la file durable des lectures.
 *
 * ================================================================= POURQUOI
 *
 * `fabrique/travaux.ts` et `travaux-execution.ts` savent prendre un travail,
 * l'exécuter et inscrire son issue. Personne ne les appelait : la file
 * existait, vide, et la lecture d'arrière-plan restait une promesse en
 * mémoire du processus. Ce fichier est le seul consommateur réel des deux,
 * et il tient en une boucle.
 *
 * Depuis le 20 octobre, il en fait tourner DEUX natures : la lecture d'une
 * pièce, et la GÉNÉRATION d'une recette. C'est ce qui met la fabrique de
 * lecteurs en marche — elle était inerte, faute de quoi que ce soit qui
 * déclenche une génération en production. La nature décide, dans le corps de
 * la boucle, et nulle part ailleurs.
 *
 * La relecture de nuit (`relecture_piece`) n'est PAS de son ressort, et ne
 * l'est plus depuis le 2 novembre 2026 (passe de nuit, décision 4) : elle ne
 * part plus en journée, au premier appel d'un membre, mais la nuit, sous le
 * relecteur de nuit (`passe-de-nuit.ts`). La faire tourner ici la prendrait
 * aussi sous l'identité d'un membre qui ne lit pas forcément la pièce
 * (constat B.0, `le-coureur-ne-prend-que-ce-qu-il-lit.test.ts`).
 *
 * ================================================== IL VIDE LA FILE, PUIS IL ÉCOUTE
 *
 * Un coureur par société et par serveur. Il prend tant qu'il reste une lecture
 * que son demandeur peut prendre : 30 pièces déposées d'un coup se lisent toutes
 * sans nouveau dépôt. Une demande reçue pendant qu'il tourne n'est pas perdue :
 * elle s'ajoute à sa liste, avec SON identité — la file que voit Sami n'est pas
 * celle que voit Sonia —, et il la sert avant de s'arrêter. Entre « la liste est
 * vide » et « il est arrêté », aucune attente : rien ne peut s'y glisser.
 *
 * ========================================================= UNE SOCIÉTÉ, UN TOUR
 *
 * Chaque lecture attend une place, et les places se servent dans l'ordre des
 * demandes (`lecture.file.lectures_simultanees`, en base). Une société mène une
 * lecture à la fois et se remet au bout après chacune : trois cents pièces chez
 * l'une n'empêchent pas la pièce unique de l'autre de passer.
 *
 * ============================================================ QUI LE RÉVEILLE
 *
 * La demande d'un membre (`malica.ts`), et le balayage (`balayage-des-lectures.ts`)
 * pour ce qui redevient prenable tout seul : une panne passagère dont le repli est
 * passé, un travail abandonné par un serveur mort. Dans les deux cas il tourne
 * SOUS L'IDENTITÉ de la personne qui a demandé la lecture (R6) : la base décide de
 * ce qu'elle voit, et la prise en base empêche deux serveurs de lire la même pièce.
 *
 * À l'arrêt du serveur (`arreter`), il ne prend plus rien, laisse un court délai
 * aux lectures en cours, puis REND les autres à la file : elles repartent après
 * leur repli, au lieu de rester « en cours » jusqu'à leur âge d'abandon.
 */

import { creerAppelLocal, type AppelApi } from "../appel-local.ts";
import { avantUnAppel } from "../avant-un-appel.ts";
import {
  horsRlsAuthentificationSeule,
  sousIdentite,
  sousIdentiteDuServeur,
  traceDOrigineDeLaPiece,
} from "../../db.ts";
import { generateurDeepSeek } from "../../fabrique/generateur-modele.ts";
import { executerUneGeneration } from "../../fabrique/travail-de-generation.ts";
import {
  executerUnTravail,
  type AvecBase,
  type CompteRendu,
} from "../../fabrique/travaux-execution.ts";
import {
  inscrireIssue,
  reglagesDeLaFile,
  type NatureDeTravail,
  type TravailPris,
} from "../../fabrique/travaux.ts";
import { tracerUnTravail } from "../../observabilite/journal.ts";
import { traceCourante } from "../../observabilite/trace.ts";

import { registre } from "./lectures-en-cours.ts";
import { nommerLEchec, readPieceFlow } from "./read-flow.ts";

/**
 * Ce que ce coureur SAIT exécuter, ici et maintenant.
 *
 * La génération n'y entre que si un générateur est configuré. Ce n'est pas
 * une précaution de style : sans clé, une génération prise échouerait trois
 * fois — la borne du référentiel — puis passerait « épuisée », et son format
 * n'en aurait plus jamais. Ne pas la prendre la laisse « à faire », et elle
 * partira au premier appel qui suivra la configuration de la clé.
 */
export function naturesDuCoureur(
  env: Record<string, string | undefined> = process.env,
): NatureDeTravail[] {
  // Pas de relecture : elle est à la passe de nuit, jamais en journée.
  const natures: NatureDeTravail[] = ["lecture_piece"];
  if (env["DEEPSEEK_API_KEY"]) natures.push("generation_recette");
  return natures;
}

/**
 * Les natures que le coureur prend pour cette société, à cet instant. Au plafond du mois, une
 * génération ne se prend pas : prise puis refusée, elle compterait comme un refus du format. Elle
 * reste « à faire » et part au premier passage qui trouve de la place sous le plafond. De même
 * quand le réglage d'envoi du dossier ne laisse rien partir.
 */
async function naturesSousLePlafond(api: AppelApi, tenantId: string): Promise<NatureDeTravail[]> {
  const natures = naturesDuCoureur();
  if (!natures.includes("generation_recette")) return natures;
  try {
    await avantUnAppel(api, tenantId);
    return natures;
  } catch (e: unknown) {
    console.info(
      `[coureur] aucune génération prise — société ${tenantId} : ${
        e instanceof Error ? e.message : String(e)
      }`,
    );
    return natures.filter((n) => n !== "generation_recette");
  }
}

/** Le motif d'un travail rendu à l'arrêt : le code que l'écran sait déjà dire, puis la raison. */
const RENDU_A_L_ARRET = "lecture.lecteur_indisponible : arrêt du serveur, travail rendu à la file";

/** Une lecture de la file : la chaîne entière, ou un faux lecteur dans une épreuve. */
type LirePiece = (api: AppelApi, pieceId: string) => Promise<unknown>;

/** La pièce déposée et la trace de sa requête — rien quand c'est le balayage qui réveille. */
type Demande = { pieceId: string; trace: string | null } | null;

/** Les demandes qu'un coureur doit encore servir, une par personne. */
type Demandes = Map<string, Demande>;

/** Les places de lecture, servies dans l'ordre des demandes. */
class Places {
  private prises = 0;
  private readonly attente: Array<() => void> = [];

  async prendre(combien: number): Promise<void> {
    if (this.prises < combien) {
      this.prises += 1;
      return;
    }
    // Celui qui rend sa place la passe directement au premier de la file.
    await new Promise<void>((suivant) => this.attente.push(suivant));
  }

  rendre(): void {
    const suivant = this.attente.shift();
    if (suivant) suivant();
    else this.prises -= 1;
  }
}

/** Les coureurs d'un serveur : un par société, des places communes. */
export function creerLesCoureurs(lire: LirePiece = readPieceFlow) {
  /** Par société : les demandes que le coureur en marche doit encore servir. */
  const files = new Map<string, Demandes>();
  const enMarche = new Set<Promise<void>>();
  /** Les travaux pris et pas encore rendus, pour les rendre à l'arrêt. */
  const enMain = new Map<string, { tenantId: string; avecBase: AvecBase; travail: TravailPris }>();
  const places = new Places();
  let arrete = false;

  /**
   * Fait tourner la file d'une société pour cette personne. Ne lève jamais :
   * personne n'attend la réponse, chaque issue s'inscrit en base, et ce qui
   * tombe se crie au journal du serveur.
   */
  function reveiller(tenantId: string, utilisateurId: string, pieceId: string | null): void {
    if (arrete) return;
    // La trace se lit ICI, dans la requête : le coureur en marche est né d'une autre.
    const demande = pieceId === null ? null : { pieceId, trace: traceCourante()?.id ?? null };
    const demandes = files.get(tenantId);
    if (demandes) {
      demandes.set(utilisateurId, demande ?? demandes.get(utilisateurId) ?? null);
      return;
    }
    const neuves: Demandes = new Map([[utilisateurId, demande]]);
    files.set(tenantId, neuves);
    const course = servir(tenantId, neuves).finally(() => enMarche.delete(course));
    enMarche.add(course);
  }

  async function servir(tenantId: string, demandes: Demandes): Promise<void> {
    for (;;) {
      const [prochaine] = demandes;
      if (!prochaine || arrete) {
        // Aucune attente entre ce constat et cette ligne : une demande arrive
        // avant (elle est servie) ou après (elle ouvre un nouveau coureur).
        files.delete(tenantId);
        return;
      }
      const [utilisateurId, demande] = prochaine;
      demandes.delete(utilisateurId);
      try {
        await vider(tenantId, utilisateurId, demande);
      } catch (e: unknown) {
        // La demande suivante est servie quand même ; le balayage reprendra celle-ci.
        console.error(
          `[coureur] la file n'a pas tourné — société ${tenantId} : ${
            e instanceof Error ? e.message : String(e)
          }`,
        );
      }
    }
  }

  /** Prend et exécute tant que la base rend un travail à cette personne. */
  async function vider(tenantId: string, utilisateurId: string, demande: Demande): Promise<void> {
    const api = creerAppelLocal((travail) => sousIdentite(utilisateurId, travail));
    // La file écrit lectures, exécutions et journaux : elle le fait en tant
    // que serveur, sous la RLS de l'utilisateur (`sousIdentiteDuServeur`).
    const avecBase: AvecBase = (travail) => sousIdentiteDuServeur(utilisateurId, travail);
    const { lecturesSimultanees } = await horsRlsAuthentificationSeule(reglagesDeLaFile);
    for (;;) {
      await places.prendre(lecturesSimultanees);
      try {
        if (arrete) return;
        const pris: { travail?: TravailPris } = {};
        const natures = await naturesSousLePlafond(api, tenantId);
        const fait = await executerUnTravail(avecBase, tenantId, natures, (t) => {
          pris.travail = t;
          enMain.set(t.travailId, { tenantId, avecBase, travail: t });
          return executer(t, { tenantId, api, avecBase, demande });
        }).finally(() => {
          if (pris.travail) enMain.delete(pris.travail.travailId);
        });
        if (!fait) return;
        if (fait.issue !== "termine") {
          console.error(
            `[coureur] ${fait.issue} — pièce ${fait.pieceId}, tentative ${String(fait.tentative)} : ${
              fait.motif ?? "(sans motif)"
            }`,
          );
        }
      } finally {
        places.rendre();
      }
    }
  }

  /**
   * LA NATURE DÉCIDE, et elle décide ici seulement : un travail de génération
   * pris par la file ne s'exécute pas comme une lecture.
   */
  async function executer(
    t: TravailPris,
    c: {
      tenantId: string;
      api: AppelApi;
      avecBase: AvecBase;
      demande: Demande;
    },
  ): Promise<CompteRendu | void> {
    if (t.nature === "generation_recette") {
      if (t.signatureCle === null) {
        // La base l'interdit par un `check` : si on arrive ici, c'est un
        // défaut de notre code, et on ne le rejoue pas.
        throw new Error(`travail de génération sans format — travail ${t.travailId}`);
      }
      const cle = process.env["DEEPSEEK_API_KEY"];
      if (!cle) throw new Error("DEEPSEEK_API_KEY absente : aucune recette ne se fabrique");
      const inscrite = await executerUneGeneration(
        c.avecBase,
        { tenantId: c.tenantId, signatureCle: t.signatureCle },
        generateurDeepSeek(cle),
      );
      console.info(
        `[coureur] recette candidate ${inscrite.versionId} (rang ${String(inscrite.rang)}) ` +
          `pour « ${t.signatureCle} »`,
      );
      return;
    }

    /*
     * UNE REPRISE NE RELIT PAS UNE PIÈCE DÉJÀ LUE. La tentative précédente a pu
     * mourir juste après avoir persisté sa lecture : la base refuserait la
     * nouvelle (`piece_deja_lue`) et le travail se fermerait « refusé », sans
     * jugement. La lecture et ses champs sont là, ensemble : il reste à juger.
     * Elle ne se décompte pas — l'arbitrage écrit dans `readPieceFlow`.
     */
    if (t.tentative > 1) {
      const verdict = await c.api.rpc<{ motif: string }>("capture", "lectureAutorisee", [
        t.pieceId,
      ]);
      if (verdict.motif === "piece_deja_lue") {
        await c.api.rpc("capture", "analyser", [t.pieceId]);
        return { motif: "reprise.lecture_deja_persistee" };
      }
    }

    /*
     * Une trace ENFANT par travail : celle de la requête qui l'a demandé
     * pour sa pièce, celle de la capture pour un travail repris d'un autre.
     * La file draine aussi ces derniers : sans cela, leurs étapes
     * s'inscriraient sous une requête qui ne les a pas faits naître.
     */
    const parente =
      t.pieceId === c.demande?.pieceId
        ? c.demande.trace
        : await traceDOrigineDeLaPiece(t.pieceId).catch(() => null);
    /*
     * Le registre en mémoire reste le garde-fou du MÊME processus : si
     * quelqu'un lit la même pièce en attendant la réponse, les deux rejoignent
     * la même lecture au lieu de payer deux fois l'œil. La file, elle, tient le
     * cas que le registre ne peut pas tenir : la mort du processus.
     */
    // Une erreur que la chaîne ne nomme pas s'inscrit avec un code (`nommerLEchec`) :
    // l'écran ne lit que lui, et un motif sans code ne lui disait rien.
    await tracerUnTravail(
      "lecture_piece",
      parente,
      () => registre<unknown>().lireOuRejoindre(t.pieceId, () => lire(c.api, t.pieceId)),
      { tenant: c.tenantId, tentative: t.tentative, travailId: t.travailId },
    ).catch((e: unknown) => {
      throw nommerLEchec(e);
    });
  }

  /**
   * L'arrêt : plus aucune prise, un délai pour finir, puis les travaux encore en
   * main sont rendus à la file (`panne_fournisseur`, la seule issue rejouée).
   * Rend le nombre de travaux rendus. L'appelant arrête le processus ensuite.
   */
  async function arreter(delaiMs: number): Promise<number> {
    arrete = true;
    let minuteur: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.all(enMarche),
      new Promise<void>((fin) => {
        minuteur = setTimeout(fin, delaiMs);
      }),
    ]);
    clearTimeout(minuteur);
    const rendus = await Promise.all(
      [...enMain.values()].map(({ tenantId, avecBase, travail }) =>
        avecBase((db) =>
          inscrireIssue(db, {
            tenantId,
            travailId: travail.travailId,
            tentative: travail.tentative,
            nature: "panne_fournisseur",
            motif: RENDU_A_L_ARRET,
          }),
        ).then(
          () => true,
          (e: unknown) => {
            // Finie entre-temps, ou base injoignable : l'âge d'abandon la rendra.
            console.error(
              `[coureur] travail non rendu — pièce ${travail.pieceId} : ${
                e instanceof Error ? e.message : String(e)
              }`,
            );
            return false;
          },
        ),
      ),
    );
    return rendus.filter(Boolean).length;
  }

  return { reveiller, arreter };
}

export type Coureurs = Pick<ReturnType<typeof creerLesCoureurs>, "reveiller">;

/** Les coureurs de ce serveur. */
export const coureurs = creerLesCoureurs();

/**
 * Fait tourner la file de la société à laquelle appartient cette pièce, pour
 * la personne qui vient de demander sa lecture. Ne lève jamais : l'appelant a
 * déjà répondu « en cours ».
 */
export function coureurDeLectures(utilisateurId: string, pieceId: string): void {
  void (async () => {
    const tenantId = await sousIdentite(utilisateurId, async (db) => {
      const { rows } = await db.query<{ tenant_id: string }>(
        `select tenant_id from pieces_v where id = $1`,
        [pieceId],
      );
      return rows[0]?.tenant_id ?? null;
    });
    // La RLS a répondu non, ou la pièce a disparu : il n'y a pas de file à
    // faire tourner, et surtout pas de message à inventer.
    if (tenantId) coureurs.reveiller(tenantId, utilisateurId, pieceId);
  })().catch((e: unknown) => {
    console.error(
      `[coureur] la file n'a pas tourné — pièce ${pieceId} : ${
        e instanceof Error ? e.message : String(e)
      }`,
    );
  });
}
