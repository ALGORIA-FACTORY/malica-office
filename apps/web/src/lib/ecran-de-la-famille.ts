/**
 * L'écran d'une pièce par famille de document — ce qu'il montre, dérivé en un seul endroit.
 *
 * ================================================================== POURQUOI
 *
 * Maquettes validées par le dirigeant le 8 décembre 2026 (planche A) : une carte fiscale, une
 * déclaration CNSS, un PV d'AGO, un relevé bancaire n'ont ni TTC, ni règlement, ni « charges et
 * TVA ». Chacun a son information clé, ses onglets, et le contrôle que le moteur — jamais l'IA —
 * a établi.
 *
 * Rien n'est écrit ici par famille : la vue (`capture.vueDeLaLecture`) porte la configuration de la
 * base (`ref.grille_vue`, `ref.grille_ecran`). Les groupes `titre` et `sous_titre` font la tête ;
 * le groupe clé fait la carte du haut ; un onglet est `lecture`, `rangees`, `piece`, `suivi`, ou le
 * code d'un groupe du résumé qui a le sien. Les rôles `debit`, `credit`, `facture` sont le
 * vocabulaire de la vue (`vue-de-la-lecture.ts`), pas d'une famille.
 *
 * Aucun calcul : chaque valeur est celle que le serveur a rendue (montant en décimal, valeur
 * masquée avant de partir). La couleur double un mot, jamais ne le remplace.
 */
import type { MessageKey } from "@/i18n";
import type { EtatDuMatricule } from "@/lib/etat-du-matricule";
import type { EtatDuChamp } from "@/lib/fiche-de-la-piece";
import { montant, montantEtDevise } from "@/lib/lisible";
import type {
  RangeeDeLaVue,
  StatutDuChamp,
  ValeurDeLaVue,
  VueDeLaLecture,
} from "@malica/socle/vue-de-la-lecture";

type Traduire = (k: MessageKey, vars?: Record<string, string | number>) => string;

const cle = (c: string) => c as MessageKey;

/** Le nom d'une grille, celui de son écran (`pme.famille.titre.<grille>`, fr/en/ar). */
export const titreDeLaGrille = (grille: string): MessageKey => cle(`pme.famille.titre.${grille}`);

/** Les deux groupes du résumé qui font la tête de l'écran, et rien d'autre. */
const GROUPES_DE_TETE: ReadonlySet<string> = new Set(["titre", "sous_titre"]);

/** Les onglets qui ne sont pas un groupe du résumé. */
const ONGLETS_FIXES: ReadonlySet<string> = new Set(["lecture", "rangees", "piece", "suivi"]);

export interface OngletDeLaFamille {
  readonly code: string;
  readonly libelle: MessageKey;
  /** Le groupe du résumé que l'onglet montre seul ; nul pour un onglet fixe. */
  readonly groupe: string | null;
}

/** Les onglets de l'écran, dans l'ordre que la base donne (`ref.grille_ecran.onglets`). */
export function ongletsDeLaFamille(vue: VueDeLaLecture): OngletDeLaFamille[] {
  return (vue.ecran?.onglets ?? []).map((code) =>
    !ONGLETS_FIXES.has(code)
      ? { code, libelle: cle(`pme.vue.groupe.${code}`), groupe: code }
      : {
          code,
          libelle: cle(
            code === "rangees"
              ? `pme.famille.onglet.rangees.${vue.grille}`
              : `pme.famille.onglet.${code}`,
          ),
          groupe: null,
        },
  );
}

/**
 * Un écran SOBRE : rien d'autre à lire que la pièce et son suivi (`ref.grille_ecran.onglets`) —
 * statuts, extrait RNE, attestation CNSS, contrat, bail, reçu, pièce non reconnue (décision du
 * dirigeant, 9 décembre 2026). Il garde l'en-tête de la fiche (le type en titre, la vignette, le
 * statut, la pastille du type et son crayon), trois gestes et peu de mots. Une famille qui a une
 * lecture ou des rangées à relire (carte fiscale, CNSS trimestrielle, PV, relevé) garde son écran.
 * La base le dit par ses onglets : aucune famille n'est nommée ici.
 */
export function ecranSobre(vue: VueDeLaLecture): boolean {
  const onglets = vue.ecran?.onglets ?? [];
  return onglets.length > 0 && onglets.every((o) => o === "piece" || o === "suivi");
}

/** Les groupes de l'onglet Lecture : tout ce que la tête, la carte clé et un onglet propre ne montrent pas. */
export function groupesDeLaLecture(vue: VueDeLaLecture): VueDeLaLecture["groupes"] {
  const aLeurOnglet = new Set(ongletsDeLaFamille(vue).flatMap((o) => (o.groupe ? [o.groupe] : [])));
  return vue.groupes.filter(
    (g) =>
      !GROUPES_DE_TETE.has(g.code) && g.code !== vue.ecran?.groupeCle && !aLeurOnglet.has(g.code),
  );
}

/** Les valeurs d'un groupe de la vue (vide s'il n'existe pas). */
export function valeursDuGroupe(vue: VueDeLaLecture, code: string): readonly ValeurDeLaVue[] {
  return vue.groupes.find((g) => g.code === code)?.valeurs ?? [];
}

/**
 * Le mot d'une valeur, dans le vocabulaire de l'écran de la pièce (`MotDuChamp`) : prouvé par le
 * calcul, à vérifier (le moteur signale), lu sur la pièce. Non lue : rien à dire de plus que « non lu ».
 */
export function etatDeLaValeur(statut: StatutDuChamp | null): EtatDuChamp {
  if (statut === "prouve") return { genre: "prouve" };
  if (statut === "signale") return { genre: "aVerifier", raison: null };
  if (statut === null || statut === "absent") return { genre: "inconnu" };
  return { genre: "lu" };
}

export interface MiseEnForme {
  readonly t: Traduire;
  readonly locale: string;
  /** La devise des montants de la vue : celle du dossier. */
  readonly devise: string;
  /** Une date ISO mise en forme pour la langue ; nulle si illisible. */
  readonly jour: (iso: string | null) => string | null;
}

/**
 * Un montant ne paraît à l'écran que si le moteur l'a établi (`prouve`, `conforme`). Lu sans preuve,
 * il ne s'affiche pas : la case dit « À vérifier » et renvoie à la pièce (règle du dirigeant,
 * 9 décembre 2026 : aucun risque d'afficher un montant faux).
 */
export function montantAVerifier(x: ValeurDeLaVue): boolean {
  return (
    x.type === "montant" && x.valeur !== null && x.statut !== "prouve" && x.statut !== "conforme"
  );
}

/**
 * Une valeur de la vue, rendue pour l'écran. Nulle : non lue (jamais zéro, jamais le silence —
 * l'écran dit « non lu »). Un code d'une liste se nomme par le dictionnaire quand il le connaît,
 * sinon il se dit tel que la pièce l'imprime ; une valeur masquée se rend telle quelle.
 */
export function rendreLaValeur(x: ValeurDeLaVue, m: MiseEnForme): string | null {
  if (x.valeur === null) return null;
  if (x.masquee) return x.valeur;
  switch (x.type) {
    case "montant":
      return montantEtDevise(montant(x.valeur, m.locale), m.devise);
    case "date":
      return m.jour(x.valeur) ?? x.valeur;
    case "booleen":
      return x.valeur === "true"
        ? m.t("pme.famille.oui")
        : x.valeur === "false"
          ? m.t("pme.famille.non")
          : x.valeur;
    case "taux":
      return /^\d+(?:[.,]\d+)?$/u.test(x.valeur) ? `${x.valeur} %` : x.valeur;
    default: {
      if (x.domaine) {
        const k = cle(`pme.vue.valeur.${x.domaine}.${x.valeur}`);
        const nomme = m.t(k);
        if (nomme !== k) return nomme;
      }
      return x.valeur;
    }
  }
}

/**
 * La tête de l'écran : le titre (les valeurs du groupe `titre`, chacune dans sa phrase) et la ligne
 * d'identification (`sous_titre`, séparée par des points médians). Ce qui n'est pas lu ne paraît pas.
 */
export function teteDeLaFamille(
  vue: VueDeLaLecture,
  m: MiseEnForme,
): { titre: string | null; sous: string | null } {
  const phrase = (prefixe: string, x: ValeurDeLaVue) => {
    const v = rendreLaValeur(x, m);
    return v === null ? null : m.t(cle(`${prefixe}.${x.role}`), { valeur: v });
  };
  const joindre = (code: string, prefixe: string, sep: string) => {
    const s = valeursDuGroupe(vue, code)
      .map((x) => phrase(prefixe, x))
      .filter((x): x is string => x !== null)
      .join(sep);
    return s === "" ? null : s;
  };
  return {
    titre: joindre("titre", "pme.famille.h1", " "),
    sous: joindre("sous_titre", "pme.famille.sous", " · "),
  };
}

/**
 * Ce qui se ferme ou ne se ferme pas dans les rangées et les soldes (`vue.fermeture`), en une
 * phrase — la même à « Vérifier la lecture » et sur l'écran de la pièce.
 */
export function phraseDeFermeture(vue: VueDeLaLecture, m: MiseEnForme): string | null {
  const f = vue.fermeture;
  if (f === null) return null;
  if (f.statut === "prouvee") return m.t(cle(`pme.vue.fermeture.prouvee.${vue.grille}`));
  if (f.statut === "non_prouvee") return m.t(cle(`pme.vue.fermeture.non_prouvee.${vue.grille}`));
  if (f.motif === "totaux") return m.t("pme.vue.fermeture.signalee.totaux");
  if (f.motif === "solde")
    return m.t("pme.vue.fermeture.signalee.solde", {
      attendu: montantEtDevise(montant(f.attendu ?? "", m.locale), m.devise),
      calcule: montantEtDevise(montant(f.calcule ?? "", m.locale), m.devise),
    });
  return m.t(cle(`pme.vue.fermeture.signalee.ligne.${vue.grille}`), {
    rang: m.t(cle(`pme.vue.rangee.${vue.grille}`), { n: f.rang ?? 0 }),
  });
}

type TonDuControle = "ok" | "am" | "neutre";

export interface ControleMontre {
  readonly ton: TonDuControle;
  readonly texte: string;
  /** Ce que l'information clé dit quand elle n'a pas été trouvée sur la pièce. */
  readonly vide?: string;
}

/**
 * Le contrôle montré sous l'information clé, selon `ref.grille_ecran.controle` :
 *
 *  - `matricule` : le matricule lu, comparé à la fiche de la société par le Socle
 *    (`etatDuMatricule`) ;
 *  - `fermeture` : les soldes et les lignes se recoupent (`vue.fermeture`) ;
 *  - `moteur` : ce que le moteur a prouvé sur les valeurs du groupe clé. Rien de prouvé ne se dit
 *    pas « vérifié » : « lu sur la pièce, sans contrôle de calcul ».
 */
export function controleDeLaFamille(
  vue: VueDeLaLecture,
  m: MiseEnForme,
  matricule: { etat: EtatDuMatricule | null; inscrit: string | null },
): ControleMontre | null {
  const ecran = vue.ecran;
  if (!ecran) return null;
  if (ecran.controle === "matricule") {
    const e = matricule.etat;
    if (!e) return null;
    if (e.statut === "conforme") return { ton: "ok", texte: m.t("pme.famille.controle.conforme") };
    if (e.statut === "different")
      return {
        ton: "am",
        texte: m.t("pme.famille.controle.different", { mf: matricule.inscrit ?? "" }),
      };
    if (e.statut === "absent") return { ton: "am", texte: m.t("pme.famille.controle.absent") };
    // Rien trouvé sur la carte : le matricule de la fiche est dit, l'écran ne parle pas d'échec.
    if (e.statut === "illisible" && matricule.inscrit)
      return {
        ton: "am",
        texte: m.t("pme.famille.controle.pasTrouve", { mf: matricule.inscrit }),
        vide: m.t("fiche.mf.illisible"),
      };
    return {
      ton: "am",
      texte: m.t(
        e.statut === "illisible"
          ? "fiche.mf.illisible"
          : e.statut === "cases"
            ? "fiche.mf.cases"
            : "fiche.mf.partiel",
      ),
    };
  }
  // La pièce n'est pas reconnue : rien d'affirmé, la question du type tient lieu de contrôle.
  if (ecran.controle === "type" || ecran.groupeCle === null) return null;
  if (ecran.controle === "fermeture") {
    const phrase = phraseDeFermeture(vue, m);
    if (phrase === null || vue.fermeture === null) return null;
    return { ton: vue.fermeture.statut === "prouvee" ? "ok" : "am", texte: phrase };
  }
  const lues = valeursDuGroupe(vue, ecran.groupeCle).filter((x) => x.valeur !== null);
  if (lues.length === 0) return null;
  if (lues.some((x) => x.statut === "signale"))
    return { ton: "am", texte: m.t("pme.famille.controle.signale") };
  if (lues.every((x) => x.statut === "prouve"))
    return { ton: "ok", texte: m.t(cle(`pme.famille.controle.prouve.${vue.grille}`)) };
  return { ton: "neutre", texte: m.t("pme.famille.controle.lu") };
}

/**
 * L'état de la pièce, en tête : « À vérifier » dès que le moteur signale un écart ; « N à
 * rapprocher » (azur, la règle de la charte) pour des mouvements qu'aucun rapprochement n'a encore
 * appariés ; « Lue » sinon.
 */
export function etatDeLaTete(vue: VueDeLaLecture): {
  ton: "ok" | "am" | "az";
  cle: MessageKey;
  count?: number;
} {
  const signale =
    vue.fermeture?.statut === "signalee" ||
    vue.groupes.some((g) => g.valeurs.some((x) => x.statut === "signale")) ||
    vue.rangees.some((r) => r.statut === "signale");
  if (signale) return { ton: "am", cle: "pme.famille.etat.aVerifier" };
  // L'information clé n'a pas été lue : la pièce ne se dit pas « Lue ».
  const cles = vue.ecran?.groupeCle ? valeursDuGroupe(vue, vue.ecran.groupeCle) : [];
  if (cles.length > 0 && cles.every((x) => x.valeur === null))
    return { ton: "am", cle: "pme.famille.etat.partielle" };
  if (aRapprocher(vue) && vue.rangees.length > 0)
    return { ton: "az", cle: "pme.famille.etat.aRapprocher", count: vue.rangees.length };
  return { ton: "ok", cle: "pme.famille.etat.lue" };
}

/** Des mouvements à rapprocher : la vue porte une colonne `facture` (le relevé). */
export function aRapprocher(vue: VueDeLaLecture): boolean {
  return vue.colonnes.includes("facture");
}

export interface LigneDeRangee {
  /** Le texte de la ligne : libellés, objets, noms, identifiants (masqués s'ils le sont). */
  readonly titre: string | null;
  /** Ce qui l'accompagne : dates, nombres, montants secondaires, chacun nommé. */
  readonly details: readonly string[];
  /** Le montant de la ligne, signé par son rôle (`debit` −, `credit` +), ou nul. */
  readonly montant: string | null;
  /** La référence de facture que la pièce imprime pour cette ligne, ou nulle. */
  readonly facture: string | null;
}

const TEXTUELS: ReadonlySet<string> = new Set(["texte", "liste", "identifiant", "adresse"]);

/** Une rangée de la vue, rangée pour une ligne d'écran. */
export function ligneDeRangee(
  vue: VueDeLaLecture,
  r: RangeeDeLaVue,
  m: MiseEnForme,
): LigneDeRangee {
  let principal: string | null = null;
  const titres: string[] = [];
  const details: string[] = [];
  let facture: string | null = null;
  r.valeurs.forEach((x, i) => {
    const role = vue.colonnes[i] ?? x.role;
    const v = rendreLaValeur(x, m);
    if (v === null) return;
    if (role === "facture") {
      facture = v;
      return;
    }
    if (x.type === "montant" && principal === null) {
      principal = role === "debit" ? `− ${v}` : role === "credit" ? `+ ${v}` : v;
      return;
    }
    if (TEXTUELS.has(x.type)) titres.push(v);
    else details.push(`${m.t(cle(`pme.vue.role.${role}`))} ${v}`);
  });
  return {
    titre: titres.length > 0 ? titres.join(" · ") : null,
    details,
    montant: principal,
    facture,
  };
}
