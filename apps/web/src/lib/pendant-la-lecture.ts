/**
 * Les étapes montrées pendant une lecture (planche 11, 7 novembre 2026) — une
 * activité, jamais un résultat : l'étape avance avec le temps écoulé depuis
 * la demande, et la dernière tient jusqu'à la fin de la lecture.
 */
import type { MessageKey } from "@/i18n";

/** Les étapes d'une facture : ce que lit et recompte la lecture d'une facture, et rien d'autre. */
export const ETAPES_DE_LA_FACTURE: readonly MessageKey[] = [
  "pme.lecture.pas.fournisseur",
  "pme.lecture.pas.matricule",
  "pme.lecture.pas.lignes",
  "pme.lecture.pas.recompte",
  "pme.lecture.pas.lettres",
];

/**
 * Les étapes d'une pièce dont le type n'est ni déclaré ni encore lu (pilote, 8 décembre 2026 : la
 * personne importe le plus souvent avec « Je ne sais pas »). Rien n'y suppose une facture : la
 * lecture reconnaît d'abord le type, lit, puis vérifie — vrai de toute pièce.
 */
const ETAPES_NEUTRES: readonly MessageKey[] = [
  "pme.lecture.hf.titre",
  "pme.lecture.hf.texte",
  "pme.lecture.hf.verifie",
];

/**
 * Les étapes de chaque type, par son code de type de document (`ref.document_types.code`, la clé
 * étrangère de `capture.pieces.document_kind` et la colonne `ref.grilles.document_type` d'où vient
 * le type lu). Recette du 27 novembre 2026, OCR-26 : « Je trouve le fournisseur… » s'affichait
 * pour un procès-verbal. Une étape ne dit jamais autre chose que ce que fait la lecture : un type
 * absent d'ici reçoit les étapes neutres, jamais celles de la facture.
 *
 * POURQUOI UNE TABLE ICI, ET PAS EN BASE. Ce sont des textes d'écran (clés i18n fr/en/ar), pas
 * des paramètres métier : aucune table du référentiel ne porte d'étape de lecture sur cette
 * branche. Le jour où le référentiel en porte une, cette table s'y lit.
 *
 * `declaration_cnss` couvre les grilles `declaration_cnss_trimestrielle` et
 * `recepisse_quittance_cnss` : employeur, période, cotisations et total — LECTURE SEULE, aucune
 * étape ne parle d'échéance ni de pénalité. `carte_identification_fiscale` : la clé du matricule
 * est jugée par la règle du pack (`lettreDeControle`).
 */
const ETAPES_PAR_TYPE: Readonly<Record<string, readonly MessageKey[]>> = {
  facture_achat: ETAPES_DE_LA_FACTURE,
  facture_vente: ETAPES_DE_LA_FACTURE,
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
    "pme.lecture.hf.parties.declaration_cnss",
    "pme.lecture.hf.contenu.declaration_cnss",
  ],
};

/**
 * Les étapes à montrer pour un type de document : celui que le serveur a LU quand il le sait
 * (`typeLuDocument`), sinon celui que la personne a déclaré à l'import — c'est à l'appelant de
 * passer le premier connu. Inconnu ou nul : les étapes neutres.
 */
export function etapesDeLecture(typeDeDocument: string | null | undefined): readonly MessageKey[] {
  return (typeDeDocument ? ETAPES_PAR_TYPE[typeDeDocument] : undefined) ?? ETAPES_NEUTRES;
}

/** Une étape toutes les quatre secondes : la lecture dure vingt à trente secondes. */
const DUREE_D_UNE_ETAPE_MS = 4_000;

/** L'étape montrée, d'après le temps écoulé depuis la demande. */
export function etapeMontree(
  demandeLe: string | null,
  maintenant: number,
  nombreDEtapes: number = ETAPES_DE_LA_FACTURE.length,
): number {
  const debut = demandeLe ? Date.parse(demandeLe) : Number.NaN;
  if (!Number.isFinite(debut)) return 0;
  const n = Math.floor(Math.max(0, maintenant - debut) / DUREE_D_UNE_ETAPE_MS);
  return Math.min(nombreDEtapes - 1, n);
}
