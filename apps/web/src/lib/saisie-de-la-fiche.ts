/**
 * La fiche fiscale telle qu'elle se saisit, la même pour la comptabilité et pour la société : ce
 * qui se lit de la fiche en place, ce qui repart à l'enregistrement, et les questions que la forme
 * juridique ouvre. Les listes viennent du référentiel (R8) ; les libellés, du dictionnaire.
 *
 * Pur, sans React : la traduction reçoit `t` en paramètre.
 */
import type {
  FicheCourante,
  FormeDisponible,
  NouvelleFiche,
} from "@malica/socle/ports/repositories";

import type { MessageKey } from "@/i18n";

/** Tout en texte : vide veut dire « la fiche ne le sait pas ». Oui et non s'écrivent ainsi. */
export interface SaisieDeLaFiche {
  regimeImposition: string;
  regimeTva: string;
  prorata: string;
  secteur: string;
  debut: string;
  cloture: string;
  forme: string;
  mode: string;
  categorie: string;
  societe: string;
  imposition: string;
  commissaire: string;
  prixDeTransfert: string;
  optionForfait: string;
}

const SAISIE_VIDE: SaisieDeLaFiche = {
  regimeImposition: "",
  regimeTva: "",
  prorata: "",
  secteur: "",
  debut: "",
  cloture: "",
  forme: "",
  mode: "",
  categorie: "",
  societe: "",
  imposition: "",
  commissaire: "",
  prixDeTransfert: "",
  optionForfait: "",
};

/** Le régime de TVA qui ouvre un prorata : la base n'en admet un que pour lui. */
export const PARTIEL = "partiel";

const ouiOuNon = (v: boolean | null | undefined) => (v == null ? "" : v ? "oui" : "non");
const vraiOuFaux = (v: string) => (v === "" ? null : v === "oui");

/** Ce que porte la fiche en place. Sans fiche, tout est vide. */
export function saisieDepuis(f: FicheCourante | null | undefined): SaisieDeLaFiche {
  if (!f) return SAISIE_VIDE;
  return {
    regimeImposition: f.regimeImposition ?? "",
    regimeTva: f.regimeTva ?? "",
    prorata: f.prorataTva ?? "",
    secteur: f.secteur ?? "",
    debut: f.debutActivite ?? "",
    cloture: f.clotureExercice ?? "",
    forme: f.formeJuridique ?? "",
    mode: f.modeDepot ?? "",
    categorie: f.categorieIrpp ?? "",
    societe: f.formeSociete ?? "",
    imposition: f.impositionSociete ?? "",
    commissaire: ouiOuNon(f.commissaireAuxComptes),
    prixDeTransfert: ouiOuNon(f.prixDeTransfert),
    optionForfait: ouiOuNon(f.optionForfait),
  };
}

/**
 * Ce qui part à l'enregistrement : toute la fiche affichée, vide compris. Un champ que l'écran ne
 * montre pas pour cette forme ou ce régime part vide.
 */
export function champsDeLaFiche(s: SaisieDeLaFiche) {
  const physique = s.forme === "physique";
  const morale = s.forme === "morale";
  return {
    regimeImposition: s.regimeImposition || null,
    regimeTva: s.regimeTva || null,
    prorataTva: s.regimeTva === PARTIEL && s.prorata ? Number(s.prorata) : null,
    secteur: s.secteur.trim() || null,
    debutActivite: s.debut || null,
    clotureExercice: s.cloture || null,
    formeJuridique: s.forme || null,
    modeDepot: s.mode || null,
    categorieIrpp: physique ? s.categorie || null : null,
    optionForfait: physique ? vraiOuFaux(s.optionForfait) : null,
    formeSociete: morale ? s.societe || null : null,
    impositionSociete: morale ? s.imposition || null : null,
    commissaireAuxComptes: morale ? vraiOuFaux(s.commissaire) : null,
    prixDeTransfert: vraiOuFaux(s.prixDeTransfert),
  } satisfies Partial<NouvelleFiche>;
}

/** La saisie dit-elle autre chose que la fiche en place ? */
export function ficheChangee(s: SaisieDeLaFiche, enPlace: FicheCourante | null | undefined) {
  return (
    JSON.stringify(champsDeLaFiche(s)) !== JSON.stringify(champsDeLaFiche(saisieDepuis(enPlace)))
  );
}

type Traduire = (cle: MessageKey) => string;

/** Le libellé d'un choix du référentiel ; un code sans traduction se montre tel quel. */
function libelleDuChoix(axe: string, code: string, t: Traduire): string {
  const cle = `fiche.${axe}.${code}` as MessageKey;
  const traduit = t(cle);
  return traduit === cle ? code : traduit;
}

/** Les choix d'un axe du référentiel, avec leur libellé. */
export function choixDe(
  formes: readonly FormeDisponible[],
  axe: FormeDisponible["axe"],
  t: Traduire,
) {
  return formes
    .filter((f) => f.axe === axe)
    .map((f) => ({ code: f.code, libelle: libelleDuChoix(axe, f.code, t) }));
}

export interface QuestionDeLaFiche {
  champ:
    "categorie" | "optionForfait" | "societe" | "imposition" | "commissaire" | "prixDeTransfert";
  label: string;
  options: ReadonlyArray<{ code: string; libelle: string }>;
  aide?: string;
}

/**
 * Les questions que la forme juridique ouvre : elles décident des échéances de l'année. Une réponse
 * qui manque laisse l'échéance « à préciser », jamais supposée.
 */
export function questionsDeLaForme(
  forme: string,
  formes: readonly FormeDisponible[],
  t: Traduire,
): QuestionDeLaFiche[] {
  const reponses = [
    { code: "oui", libelle: t("fiche.reponse.oui") },
    { code: "non", libelle: t("fiche.reponse.non") },
  ];
  const prixDeTransfert: QuestionDeLaFiche = {
    champ: "prixDeTransfert",
    label: t("fiche.champ.prixDeTransfert"),
    options: reponses,
    aide: t("fiche.aide.prixDeTransfert"),
  };
  if (forme === "physique")
    return [
      {
        champ: "categorie",
        label: t("fiche.champ.categorie"),
        options: choixDe(formes, "categorie", t),
      },
      {
        champ: "optionForfait",
        label: t("fiche.champ.optionForfait"),
        options: reponses,
      },
      prixDeTransfert,
    ];
  if (forme === "morale")
    return [
      { champ: "societe", label: t("fiche.champ.societe"), options: choixDe(formes, "societe", t) },
      {
        champ: "imposition",
        label: t("fiche.champ.impositionSociete"),
        options: [
          { code: "is", libelle: t("fiche.impositionSociete.is") },
          { code: "transparence", libelle: t("fiche.impositionSociete.transparence") },
        ],
        aide: t("fiche.aide.impositionSociete"),
      },
      { champ: "commissaire", label: t("fiche.champ.commissaire"), options: reponses },
      prixDeTransfert,
    ];
  return [];
}
