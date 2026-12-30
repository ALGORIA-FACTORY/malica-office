/**
 * Les pièces juridiques et sociales d'un dossier de société, pour les épreuves de lecture.
 *
 * Toutes FICTIVES : la société, les personnes, les adresses, les numéros sont inventés (le
 * matricule est celui du jeu fictif, `DOSSIER_FICTIF`). Aucune pièce d'identité, aucun RIB.
 * Chaque pièce est écrite ligne à ligne, comme la couche de texte d'un PDF la rend : un jeton par
 * mot, les lignes dans l'ordre de la page, le titre imprimé plus grand. L'arabe s'écrit de droite
 * à gauche (le premier mot à droite), dans l'ordre de lecture.
 *
 * La vérité de chaque pièce dit ce qu'elle imprime, champ de sa grille par champ ; ce qui n'y est
 * pas ne doit pas être lu. Elle est écrite à la main, depuis le texte de la pièce, jamais depuis
 * le moteur mesuré.
 */
import { DEVISE_D_ESSAI } from "../../../scan/referentiel-d-essai.ts";
import type { PageToken } from "../token-plan.ts";
import { DOSSIER_FICTIF } from "./jeu.ts";

interface Ligne {
  readonly texte: string;
  /** La hauteur relative du corps (1 : le corps du texte ; un titre est plus grand). */
  readonly taille?: number;
  /** Une ligne arabe : les mots se posent de droite à gauche. */
  readonly rtl?: boolean;
  /**
   * Une rangée de tableau : chaque cellule posée à son abscisse (son bord gauche, ou son bord
   * droit pour un montant aligné à droite), comme la couche de texte d'un PDF la rend. Sans
   * cellules, les mots de `texte` se suivent depuis la marge.
   */
  readonly cellules?: readonly Cellule[];
}

interface Cellule {
  readonly texte: string;
  readonly x: number;
  readonly aDroite?: boolean;
}

const MARGE = 0.08;
const LARGEUR_D_UNE_LETTRE = 0.0075;
const HAUTEUR = 0.011;
const INTERLIGNE = 0.008;

/** Le plan d'une page écrite ligne à ligne : un jeton par mot. */
export function planDesLignes(lignes: readonly Ligne[]): PageToken[] {
  const plan: PageToken[] = [];
  let y = 0.04;
  for (const l of lignes) {
    const t = l.taille ?? 1;
    const h = HAUTEUR * t;
    const largeur = (m: string) => m.length * LARGEUR_D_UNE_LETTRE * t;
    const espace = LARGEUR_D_UNE_LETTRE * t;
    const mots = (texte: string) => texte.split(/\s+/u).filter((m) => m !== "");
    const cellules: readonly Cellule[] = l.cellules ?? [
      { texte: l.texte, x: l.rtl ? 1 - MARGE : MARGE, aDroite: l.rtl ?? false },
    ];
    for (const c of cellules) {
      const ms = mots(c.texte);
      const total = ms.reduce((s, m) => s + largeur(m), 0) + espace * Math.max(ms.length - 1, 0);
      // Une ligne arabe se pose mot à mot de droite à gauche ; une cellule alignée à droite
      // garde l'ordre de lecture et finit à son abscisse.
      let x = l.rtl ? c.x : c.aDroite ? c.x - total : c.x;
      for (const m of ms) {
        const w = largeur(m);
        const x0 = l.rtl ? x - w : x;
        plan.push({
          page: 1,
          ordinal: plan.length,
          text: m,
          x0: Number(x0.toFixed(4)),
          y0: Number(y.toFixed(4)),
          x1: Number((x0 + w).toFixed(4)),
          y1: Number((y + h).toFixed(4)),
        });
        x = l.rtl ? x0 - espace : x0 + w + espace;
      }
    }
    y += h + INTERLIGNE;
  }
  return plan;
}

/** Une facture fictive : son titre, l'en-tête du tableau, ses rangées, puis ses totaux. */
export function planDUneFacture(f: {
  readonly titre?: string;
  readonly x: readonly number[];
  readonly entete: readonly string[];
  readonly rangees: readonly (readonly string[])[];
  readonly totaux: readonly (readonly [libelle: string, montant: string])[];
}): PageToken[] {
  const ligne = (textes: readonly string[]): Ligne => ({
    texte: textes.join(" "),
    cellules: textes.flatMap((texte, i) =>
      texte === "" ? [] : [{ texte, x: f.x[i]!, aDroite: i > 0 }],
    ),
  });
  return planDesLignes([
    { texte: f.titre ?? "FACTURE", taille: 1.6 },
    { texte: "N° : FA-2026-0147" },
    { texte: "Date : 12/03/2026" },
    { texte: "" },
    ...(f.entete.length > 0 ? [ligne(f.entete)] : []),
    ...f.rangees.map(ligne),
    { texte: "" },
    ...f.totaux.map(([libelle, montant]) => ({
      texte: `${libelle} ${montant}`,
      cellules: [
        { texte: libelle, x: 0.6 },
        { texte: montant, x: 0.95, aDroite: true },
      ],
    })),
  ]);
}

/** Les abscisses des colonnes d'un extrait de compte : date, libellé, débit et crédit. */
const COLONNES_D_UN_EXTRAIT = { date: MARGE, libelle: 0.22, debit: 0.7, credit: 0.88 } as const;

/**
 * Une rangée d'extrait de compte : la date et le libellé à gauche, les montants alignés à droite
 * sous leur colonne (l'en-tête, lui, se pose au bord gauche de chaque colonne).
 */
function tableau(
  date: string,
  libelle: string,
  debit: string,
  credit: string,
  montants = true,
): Ligne {
  const c = COLONNES_D_UN_EXTRAIT;
  const ecart = 0.06;
  return {
    texte: [date, libelle, debit, credit].filter((t) => t !== "").join(" "),
    cellules: [
      { texte: date, x: c.date },
      { texte: libelle, x: c.libelle },
      { texte: debit, x: montants ? c.debit : c.debit - ecart, aDroite: montants },
      { texte: credit, x: montants ? c.credit : c.credit - ecart, aDroite: montants },
    ].filter((x) => x.texte !== ""),
  };
}

export interface PieceJuridique {
  readonly id: string;
  /** La grille que la pièce doit désigner par son titre (nulle : aucun titre ne la désigne). */
  readonly grille: string | null;
  readonly lignes: readonly Ligne[];
  /** Ce que la pièce imprime, par champ de sa grille (dates `JJ/MM/AAAA`, montants décimaux). */
  readonly verite: Readonly<Record<string, string>>;
  /** Les rangées imprimées (mouvements d'un relevé), champ par champ, dans l'ordre de la page. */
  readonly rangees?: readonly Readonly<Record<string, string>>[];
  /** Les champs que la lecture DOIT rendre justes (le reste peut rester muet, jamais faux). */
  readonly attendus: readonly string[];
}

const NOM = "ATLAS VERGER CONSEIL";
const MF = DOSSIER_FICTIF.matricule;
const IU = MF.slice(0, 8);

export const PIECES_JURIDIQUES: readonly PieceJuridique[] = [
  {
    id: "statuts-sarl",
    grille: "statuts",
    lignes: [
      { texte: "STATUTS", taille: 2 },
      { texte: `${NOM} SARL` },
      { texte: "Entre les soussignés :" },
      {
        texte:
          "M. Karim Fictif, de nationalité tunisienne, né le 31/12/1978 à Sfax, demeurant à 4 rue des Amandiers, 3000 Sfax ;",
      },
      {
        texte:
          "Mme Leila Exemple, de nationalité tunisienne, née le 2 mai 1985 à Tunis, demeurant à 9 avenue des Pins, 1002 Tunis ;",
      },
      {
        texte:
          "Il a été établi ainsi qu'il suit les statuts d'une société à responsabilité limitée.",
      },
      {
        texte:
          "Article 1 - Forme : Il est formé entre les propriétaires des parts ci-après créées une société à responsabilité limitée.",
      },
      { texte: `Article 2 - Dénomination : La société prend la dénomination « ${NOM} ».` },
      {
        texte:
          "Article 3 - Objet : La société a pour objet le conseil en organisation et la formation professionnelle.",
      },
      {
        texte:
          "Article 4 - Siège social : Le siège social est fixé au 12 rue des Orangers, 1002 Tunis.",
      },
      {
        texte:
          "Article 5 - Durée : La durée de la société est fixée à 99 années à compter de son immatriculation au registre national des entreprises.",
      },
      {
        texte:
          "Article 6 - Capital social : Le capital social est fixé à la somme de 10 000,000 dinars, divisé en 1 000 parts sociales de 10,000 dinars chacune.",
      },
      { texte: "Fait à Tunis, le 15/03/2024, en quatre exemplaires originaux." },
    ],
    verite: {
      denomination: NOM,
      forme_juridique: "SARL",
      objet_social: "le conseil en organisation et la formation professionnelle",
      siege_social: "12 rue des Orangers, 1002 Tunis",
      duree_annees: "99",
      capital_montant: "10000.000",
      // « dinars » imprimé : la devise du dossier, que le moteur déduit
      capital_devise: DEVISE_D_ESSAI,
      nombre_titres: "1000",
      valeur_nominale: "10.000",
      date_acte: "15/03/2024",
      lieu_acte: "Tunis",
    },
    attendus: [
      "denomination",
      "forme_juridique",
      "objet_social",
      "siege_social",
      "duree_annees",
      "capital_montant",
      "nombre_titres",
      "date_acte",
    ],
  },
  {
    id: "extrait-rne",
    grille: "extrait_rne",
    lignes: [
      { texte: "République Tunisienne" },
      { texte: "EXTRAIT DU REGISTRE NATIONAL DES ENTREPRISES", taille: 1.6 },
      { texte: "Référence : RNE-2026-000123" },
      { texte: `Identifiant unique : ${IU}` },
      { texte: `Dénomination : ${NOM}` },
      { texte: "Forme juridique : Société à responsabilité limitée" },
      { texte: "Capital : 10 000,000 dinars" },
      { texte: "Siège social : 12 rue des Orangers, 1002 Tunis" },
      { texte: "Activité principale : Conseil en organisation" },
      { texte: "Date d'immatriculation : 20/03/2024" },
      { texte: "Statut : Actif" },
      { texte: "Dirigeants" },
      { texte: "Gérant : Karim Fictif" },
      { texte: "Associée : Leila Fictive, née le 15/03/1981 à Tunis" },
      // Le libellé au-dessus de sa valeur, comme dans un tableau : la grille « facture »
      // ancrait « Date » sur la ligne du dessus et lisait 1978-12-31 en date d'opération.
      { texte: "Date de naissance" },
      { texte: "31/12/1978" },
      { texte: "Nationalité : Tunisienne" },
      { texte: "Délivré le 02/10/2026" },
    ],
    verite: {
      numero_extrait: "RNE-2026-000123",
      identifiant_unique: IU,
      denomination: NOM,
      forme_juridique: "SARL",
      capital: "10000.000",
      siege: "12 rue des Orangers, 1002 Tunis",
      activite_principale: "Conseil en organisation",
      date_immatriculation: "20/03/2024",
      statut_entreprise: "Actif",
      dirigeant_nom: "Karim Fictif",
      dirigeant_qualite: "Gérant",
      dirigeant_nationalite: "Tunisienne",
      date_delivrance: "02/10/2026",
    },
    attendus: [
      "identifiant_unique",
      "denomination",
      "forme_juridique",
      "capital",
      "siege",
      "date_immatriculation",
      "date_delivrance",
    ],
  },
  {
    id: "extrait-rne-arabe",
    grille: "extrait_rne",
    lignes: [
      { texte: "الجمهورية التونسية", rtl: true },
      { texte: "مضمون من السجل الوطني للمؤسسات", taille: 1.6, rtl: true },
      { texte: `المعرف الوحيد : ${IU}`, rtl: true },
      { texte: `التسمية الاجتماعية : ${NOM}`, rtl: true },
    ],
    verite: { identifiant_unique: IU, denomination: NOM },
    attendus: ["identifiant_unique"],
  },
  {
    id: "attestation-immatriculation",
    grille: "extrait_rne",
    lignes: [
      { texte: "Registre National des Entreprises" },
      {
        texte: "ATTESTATION D'IMMATRICULATION AU REGISTRE NATIONAL DES ENTREPRISES",
        taille: 1.4,
      },
      {
        texte: `Le Registre national des entreprises atteste que la société ${NOM}, société à responsabilité limitée, est immatriculée sous l'identifiant unique ${IU} depuis le 20/03/2024.`,
      },
      { texte: `Matricule fiscal : ${MF}` },
      { texte: "Délivré le 05/10/2026" },
    ],
    verite: {
      denomination: NOM,
      forme_juridique: "SARL",
      identifiant_unique: IU,
      date_immatriculation: "20/03/2024",
      matricule_fiscal: MF,
      date_delivrance: "05/10/2026",
    },
    attendus: ["denomination", "identifiant_unique", "date_immatriculation", "date_delivrance"],
  },
  {
    id: "attestation-affiliation-cnss",
    grille: "certificat_affiliation_cnss",
    lignes: [
      { texte: "Caisse Nationale de Sécurité Sociale" },
      { texte: "ATTESTATION D'AFFILIATION", taille: 1.6 },
      { texte: "N° : CNSS-2026-4471" },
      { texte: `Raison sociale : ${NOM}` },
      { texte: "N° employeur : 123456-78" },
      { texte: `Matricule fiscal : ${MF}` },
      { texte: "Adresse : 12 rue des Orangers, 1002 Tunis" },
      { texte: "Activité : Conseil en organisation" },
      { texte: "Date d'affiliation : 01/04/2024" },
      { texte: "Fait à Tunis, le 06/10/2026" },
    ],
    verite: {
      numero_document: "CNSS-2026-4471",
      employeur_raison_sociale: NOM,
      employeur_numero_cnss: "123456-78",
      employeur_matricule_fiscal: MF,
      employeur_adresse: "12 rue des Orangers, 1002 Tunis",
      activite: "Conseil en organisation",
      date_affiliation: "01/04/2024",
      date_cachet: "06/10/2026",
    },
    attendus: [
      "employeur_raison_sociale",
      "employeur_numero_cnss",
      "employeur_matricule_fiscal",
      "date_affiliation",
    ],
  },
  {
    id: "contrat-prestation",
    grille: "contrat_commercial",
    lignes: [
      { texte: "CONTRAT DE PRESTATION DE SERVICES", taille: 1.6 },
      { texte: "Entre les soussignés :" },
      {
        texte: `La société ${NOM}, société à responsabilité limitée, dont le siège est au 12 rue des Orangers, 1002 Tunis, ci-après « le Prestataire »,`,
      },
      { texte: "Et la société NOVA DATTES EXPORT, ci-après « le Client »," },
      { texte: "Il a été convenu ce qui suit :" },
      {
        texte:
          "Article 1 - Objet : Le présent contrat a pour objet l'accompagnement du Client dans l'organisation de son service comptable.",
      },
      {
        texte:
          "Article 2 - Durée : Le présent contrat est conclu pour une durée de 12 mois à compter du 01/11/2026.",
      },
      {
        texte: "Article 3 - Prix : Le prix forfaitaire est fixé à 18 000,000 dinars hors taxes.",
      },
      { texte: "Fait à Tunis, le 20/10/2026, en deux exemplaires." },
    ],
    verite: {
      objet: "l'accompagnement du Client dans l'organisation de son service comptable",
      duree: "12 mois",
      date_effet: "01/11/2026",
      prix_montant: "18000.000",
      devise: DEVISE_D_ESSAI,
      lieu_signature: "Tunis",
      date_signature: "20/10/2026",
    },
    attendus: ["objet", "date_effet", "prix_montant", "date_signature"],
  },
  {
    id: "contrat-bail",
    grille: "bail_commercial",
    lignes: [
      { texte: "CONTRAT DE BAIL", taille: 1.8 },
      { texte: "Entre les soussignés :" },
      {
        texte: "M. Hedi Imaginaire, propriétaire, ci-après dénommé « le Bailleur », d'une part,",
      },
      {
        texte: `Et la société ${NOM}, ci-après dénommée « le Preneur », d'autre part,`,
      },
      {
        texte:
          "Article 1 : Le Bailleur donne en location au Preneur un local à usage de bureaux sis au 12 rue des Orangers, 1002 Tunis.",
      },
      {
        texte:
          "Article 2 : Le présent bail est consenti pour une durée de 3 ans à compter du 01/04/2024.",
      },
      {
        texte: "Article 3 : Le loyer mensuel est fixé à 1 200,000 dinars, payable d'avance.",
      },
      { texte: "Fait à Tunis, le 15/03/2024." },
    ],
    verite: {
      bailleur_identite: "Hedi Imaginaire",
      preneur_identite: NOM,
      destination: "bureaux",
      adresse_local: "12 rue des Orangers, 1002 Tunis",
      duree: "3 ans",
      date_effet: "01/04/2024",
      loyer_montant: "1200.000",
      date_signature: "15/03/2024",
    },
    attendus: [
      "bailleur_identite",
      "preneur_identite",
      "adresse_local",
      "date_effet",
      "loyer_montant",
      "date_signature",
    ],
  },
  {
    id: "releve-extrait-de-compte",
    grille: "releve_bancaire",
    lignes: [
      { texte: "BANQUE FICTIVE DU SAHEL" },
      { texte: "EXTRAIT DE COMPTE", taille: 1.6 },
      { texte: `Titulaire : ${NOM}` },
      { texte: "Période du 01/10/2026 au 31/10/2026" },
      tableau("Date", "Libellé", "Débit", "Crédit", false),
      tableau("01/10/2026", "Ancien solde", "", "5 000,000"),
      tableau("05/10/2026", "Virement reçu client", "", "2 000,000"),
      tableau("12/10/2026", "Prélèvement loyer", "1 200,000", ""),
      tableau("31/10/2026", "Nouveau solde", "", "5 800,000"),
    ],
    verite: {
      banque_nom: "BANQUE FICTIVE DU SAHEL",
      compte_titulaire_nom: NOM,
      periode_debut: "01/10/2026",
      periode_fin: "31/10/2026",
      solde_initial: "5000.000",
      solde_initial_date: "01/10/2026",
      // Le sens des soldes est celui de leur colonne : l'ancien et le nouveau solde sous Crédit.
      solde_initial_sens: "credit",
      solde_final: "5800.000",
      solde_final_date: "31/10/2026",
      solde_final_sens: "credit",
    },
    // Aucune colonne de solde : chaque mouvement a le sens de sa colonne, que la fermeture de
    // l'extrait confirme (ancien solde + crédits − débits = nouveau solde).
    rangees: [
      {
        ligne_date_operation: "05/10/2026",
        ligne_libelle: "Virement reçu client",
        ligne_credit: "2000.000",
        ligne_sens: "credit",
        ligne_nature: "virement",
      },
      {
        ligne_date_operation: "12/10/2026",
        ligne_libelle: "Prélèvement loyer",
        ligne_debit: "1200.000",
        ligne_sens: "debit",
        ligne_nature: "prelevement",
      },
    ],
    attendus: [
      "periode_debut",
      "periode_fin",
      "solde_initial",
      "solde_final",
      "rangee.ligne_credit",
      "rangee.ligne_debit",
    ],
  },
  {
    // Une pièce qu'aucun titre ne désigne, et qui imprime une date de naissance : elle se lit
    // sans grille, et rien n'est affirmé (ni date d'opération, ni registre de commerce).
    id: "fiche-sans-titre",
    grille: null,
    lignes: [
      { texte: NOM },
      { texte: "Fiche de renseignements du gérant" },
      { texte: "Nom : Karim Fictif" },
      { texte: "Associée : Leila Fictive, née le 15/03/1981 à Tunis" },
      // Le libellé au-dessus de sa valeur, comme dans un tableau : la grille « facture »
      // ancrait « Date » sur la ligne du dessus et lisait 1978-12-31 en date d'opération.
      { texte: "Date de naissance" },
      { texte: "31/12/1978" },
      { texte: `Identifiant unique : ${IU}` },
      { texte: "Adresse : 4 rue des Amandiers, 3000 Sfax" },
    ],
    verite: {},
    attendus: [],
  },
];
