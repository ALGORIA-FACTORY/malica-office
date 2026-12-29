/**
 * Comment lire un article : les repères remis avec chaque texte, à tous les modèles.
 *
 * Un article seul ne suffit pas. Le fiscaliste regarde s'il tient encore, quelle loi l'a changé
 * depuis l'édition qu'il a sous les yeux, et quelle note dit comment l'administration l'applique.
 * La base le sait, avec la phrase officielle qui le prouve ; ces lignes le disent au modèle.
 *
 * Claude, DeepSeek et tout modèle qui prendra leur suite reçoivent les MÊMES lignes : le droit
 * remis ne dépend pas de qui répond. Elles s'annoncent hors du texte officiel, pour qu'aucune
 * réponse ne les cite comme la loi.
 */
import type { LectureDUnArticle, LienDUnPassage, SuiteDUnTexte } from "../../depots/corpus.ts";

const ANNONCE = "[Repères de Malica, hors du texte officiel]";
/** Au-delà, la phrase officielle se lit dans l'article lui-même. */
const PHRASE_MAX = 320;

const ETATS: Readonly<Record<string, string>> = {
  en_vigueur: "en vigueur",
  en_vigueur_partiel: "en vigueur en partie",
  abroge: "ABROGÉ",
  remplace: "REMPLACÉ",
  suspendu: "SUSPENDU",
};

const VERBES: Readonly<Record<string, string>> = {
  abroge: "Abrogé",
  remplace: "Remplacé",
  modifie: "Modifié",
  complete: "Complété",
  cree: "Créé",
  suspend: "Suspendu",
  proroge: "Prorogé",
};

const LIENS: Readonly<Record<LienDUnPassage["sens"], string>> = {
  change: "change",
  commente: "note commune qui commente",
  fonde: "texte que vise",
};

export interface AvecReperes {
  corpus: string;
  numero: string;
  validFrom: string | null;
  entier?: boolean | undefined;
  aVenir?: boolean | undefined;
  lecture?: LectureDUnArticle | null | undefined;
  lien?: LienDUnPassage | null | undefined;
  reserves?: readonly string[] | undefined;
}

const court = (phrase: string) => {
  const p = phrase.replace(/\s+/g, " ").trim();
  return p.length > PHRASE_MAX ? `${p.slice(0, PHRASE_MAX)}…` : p;
};

/** L'état prouvé, en quelques mots pour un titre ; `null` quand le corpus ne l'établit pas. */
export function etatEnClair(lecture: LectureDUnArticle | null | undefined): string | null {
  const etat = lecture?.etat ? ETATS[lecture.etat] : undefined;
  if (!etat) return null;
  return lecture?.etatDepuis ? `${etat} depuis le ${lecture.etatDepuis}` : etat;
}

/** Un article changé vingt fois : les derniers changements suffisent à dire que la règle a bougé. */
const SUITES_MAX = 6;

/** Une ligne par article visé : ce texte dit la règle d'un jour, et l'article a changé depuis. */
function suitesEnClair(suites: readonly SuiteDUnTexte[]): string[] {
  const parArticle = new Map<string, SuiteDUnTexte[]>();
  for (const s of suites) {
    const article = `${s.cible.corpus} art. ${s.cible.numero}`;
    parArticle.set(article, [...(parArticle.get(article) ?? []), s]);
  }
  return [...parArticle].map(([article, siennes]) => {
    const dites = siennes
      .slice(0, SUITES_MAX)
      .map(
        (s) =>
          `${s.corpus} art. ${s.numero} (${(VERBES[s.type] ?? s.type).toLowerCase()}${s.portee === "partiel" ? " en partie" : ""}` +
          `${s.effetLe ? `, effet le ${s.effetLe}` : ""}${s.aVenir ? ", À VENIR" : ""})`,
      );
    const reste = siennes.length > dites.length ? " ; et d'autres avant" : "";
    return (
      `ATTENTION, texte d'époque : ${article}, qu'il vise, a changé depuis par ${dites.join(" ; ")}${reste}. ` +
      "Lis-les avant d'appliquer la règle de ce texte à une date postérieure."
    );
  });
}

/** Les repères d'un texte, une ligne chacun ; vide quand la base n'a rien à en dire. */
export function reperesDe(p: AvecReperes): string[] {
  const lignes: string[] = [];
  if (p.lien) {
    const quand = p.lien.effetLe
      ? `, à compter du ${p.lien.effetLe}${p.lien.aVenir ? " (À VENIR : pas encore applicable au jour demandé)" : ""}`
      : "";
    lignes.push(
      `Ajouté par un lien : ${LIENS[p.lien.sens]} ${p.lien.corpus} art. ${p.lien.numero}${quand}.`,
    );
  }
  if (p.aVenir)
    lignes.push(`Texte À VENIR : en vigueur le ${p.validFrom}, pas encore au jour demandé.`);
  if (p.lecture) {
    const etat = etatEnClair(p.lecture);
    lignes.push(
      etat
        ? `État : ${etat}${p.lecture.preuve ? ` (preuve : ${court(p.lecture.preuve)})` : ""}.`
        : "État : non établi par le corpus, à vérifier avant de s'appuyer dessus seul.",
    );
    for (const c of p.lecture.changements)
      lignes.push(
        `${VERBES[c.type] ?? c.type}${c.portee === "partiel" ? " en partie" : ""} ${c.memeAnnee ? "l'année même de cette édition" : "ensuite"} par ${c.corpus} art. ${c.numero}` +
          `${c.effetLe ? `, effet le ${c.effetLe}` : ", date d'effet non établie"}` +
          `${c.aVenir ? " (À VENIR : pas encore applicable au jour demandé)" : ""} : « ${court(c.phrase)} »` +
          (c.memeAnnee
            ? ". L'édition peut avoir manqué ce changement : si son texte dit encore l'ancienne règle, ce changement l'emporte à partir de sa date d'effet."
            : ""),
      );
    lignes.push(...suitesEnClair(p.lecture.suites ?? []));
    if (p.lecture.notes.length > 0)
      lignes.push(
        `Notes communes qui le commentent : ${p.lecture.notes
          .map(
            (n) =>
              `${n.corpus} n° ${n.numero}${n.articleChangeEnsuite ? " (l'article a changé après elle)" : ""}`,
          )
          .join(" ; ")}.`,
      );
  }
  for (const r of p.reserves ?? [])
    lignes.push(
      `Réserve sur ce texte : ${r.trim().replace(/\.$/, "")}. Tiens-en compte pour la date des faits.`,
    );
  if (p.entier === false)
    lignes.push("Texte partiel : le reste de l'article existe et peut être ouvert en entier.");
  return lignes.length > 0 ? [ANNONCE, ...lignes] : [];
}
