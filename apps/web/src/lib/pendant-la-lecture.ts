/**
 * Les étapes montrées pendant une lecture (planche 11, 7 novembre 2026) — une
 * activité, jamais un résultat : l'étape avance avec le temps écoulé depuis
 * la demande, et la dernière tient jusqu'à la fin de la lecture.
 */
import type { MessageKey } from "@/i18n";

export const ETAPES_DE_LECTURE: readonly MessageKey[] = [
  "pme.lecture.pas.fournisseur",
  "pme.lecture.pas.matricule",
  "pme.lecture.pas.lignes",
  "pme.lecture.pas.recompte",
  "pme.lecture.pas.lettres",
];

/**
 * Les étapes d'un type que la lecture sait lire hors facture, par son code de type de document
 * (recette du 27 novembre 2026, OCR-26 : « Je trouve le fournisseur… » s'affichait pour un procès-
 * verbal). Deux étapes communes, puis ce que ce type lit et ce qu'il vérifie. Un type absent d'ici
 * garde les étapes de la facture : une étape ne dit jamais autre chose que ce que fait la lecture.
 */
const ETAPES_PAR_TYPE: Readonly<Record<string, readonly MessageKey[]>> = {
  pv_ago: [
    "pme.lecture.hf.titre",
    "pme.lecture.hf.parties",
    "pme.lecture.hf.contenu.pv_ago",
    "pme.lecture.hf.preuve.pv_ago",
  ],
  releve_bancaire: [
    "pme.lecture.hf.titre",
    "pme.lecture.hf.parties",
    "pme.lecture.hf.contenu.releve_bancaire",
    "pme.lecture.hf.preuve.releve_bancaire",
  ],
  recu_de_paiement: [
    "pme.lecture.hf.titre",
    "pme.lecture.hf.parties",
    "pme.lecture.hf.contenu.recu_de_paiement",
    "pme.lecture.hf.preuve.recu_de_paiement",
  ],
  carte_identification_fiscale: [
    "pme.lecture.hf.titre",
    "pme.lecture.hf.contenu.carte_identification_fiscale",
    "pme.lecture.hf.preuve.carte_identification_fiscale",
  ],
  declaration_cnss: [
    "pme.lecture.hf.titre",
    "pme.lecture.hf.parties",
    "pme.lecture.hf.contenu.declaration_cnss",
    "pme.lecture.hf.preuve.declaration_cnss",
  ],
};

/**
 * Les étapes à montrer pour le type que la personne a déclaré à l'import. Les codes sont ceux de
 * `ref.document_types` ; la carte et la déclaration CNSS n'y sont pas proposées à la capture
 * (`propose_a_la_capture = false`) : leurs étapes ne s'affichent que si le type est connu.
 */
export function etapesDeLecture(typeDeDocument: string | null | undefined): readonly MessageKey[] {
  return (typeDeDocument ? ETAPES_PAR_TYPE[typeDeDocument] : undefined) ?? ETAPES_DE_LECTURE;
}

/** Une étape toutes les quatre secondes : la lecture dure vingt à trente secondes. */
const DUREE_D_UNE_ETAPE_MS = 4_000;

/** L'étape montrée, d'après le temps écoulé depuis la demande. */
export function etapeMontree(
  demandeLe: string | null,
  maintenant: number,
  nombreDEtapes: number = ETAPES_DE_LECTURE.length,
): number {
  const debut = demandeLe ? Date.parse(demandeLe) : Number.NaN;
  if (!Number.isFinite(debut)) return 0;
  const n = Math.floor(Math.max(0, maintenant - debut) / DUREE_D_UNE_ETAPE_MS);
  return Math.min(nombreDEtapes - 1, n);
}
