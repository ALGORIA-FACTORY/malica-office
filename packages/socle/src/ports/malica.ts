/**
 * Le port de Malica — la couche agentique, vue par les écrans.
 *
 * ============================================================== POURQUOI
 *
 * R3 : Malica appelle, ne calcule pas. Tout ce qui passe par ce port fait
 * parler un modèle — l'œil qui relève une pièce, le désignateur qui choisit
 * des tokens, le raisonneur qui répond, la rédaction d'un PV. Ces gestes
 * vivent dans l'API, où sont les clés, et non dans `/rpc` : un appel de
 * modèle dure des secondes ou des minutes, et `/rpc` s'exécute dans une
 * transaction que la base coupe après dix secondes d'inactivité.
 *
 * Ce fichier ne porte que des types. Les valeurs qu'ils décrivent viennent
 * des moteurs du Socle ou des tokens relus dans le plan — jamais d'un modèle
 * seul (R2).
 */
import type {
  BlocDeSimulation,
  EvenementDeLAssistant,
  FinDeLaReponse,
  QuestionALAssistant,
  FeuilleDeBloc,
} from "./assistant.ts";
import type { Locale } from "../messages.ts";
import type { PvReunion, SourceCitee, SuiviDeTrace } from "./repositories.ts";

/* ------------------------------------------------------------- le relevé */

export interface PageToken {
  page: number;
  ordinal: number;
  text: string;
  /** Coordonnées normalisées 0..1 dans la page. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  confidence?: number | null;
  /**
   * La probabilité du caractère le MOINS sûr du mot, quand le lecteur la donne (le second
   * lecteur, `infra/ocr/service.py`). La confiance d'une ligne est la moyenne de ses
   * caractères : un mot sous une tache s'y noie (« sans fi », le i à 0,69, la ligne à 0,98).
   */
  faible?: number;
  /**
   * La plus forte probabilité d'une lettre que la lecture n'a PAS émise entre deux
   * caractères du mot, quand le lecteur la donne : une lettre perdue (« Claver » pour
   * « Clavier », le i à 0,33 dans le blanc).
   */
  manque?: number;
  /**
   * Le jeton a été relu SEUL, dans sa boîte agrandie, et la seconde lecture a rendu le même
   * texte avec assurance (`relecture.ts`, `avecLesConfirmations`) : deux lectures
   * indépendantes qui s'accordent.
   */
  relu?: boolean;
  /**
   * Le jeton a été relu seul et la seconde lecture a rendu un AUTRE texte : deux lectures qui
   * se contredisent (`relecture.ts`, `avecLesDuelsRelus`). Son texte reste celui de la page ;
   * le moteur le tient pour incertain.
   */
  douteux?: boolean;
  /**
   * Le modèle qui a lu ce jeton, quand ce n'est pas l'OCR : une zone que le moteur n'a pas
   * su lire, découpée seule et lue par un modèle de vision (`zones-par-ia.ts`, décision du
   * dirigeant du 9 décembre 2026). Son texte n'est jamais cru tel quel : le jeton est douteux
   * pour le moteur, et un champ qui le cite reste « à vérifier · lu par l'IA » tant que le
   * calcul ou un recoupement ne le prouve pas (`lecture-par-champ.ts`).
   */
  luPar?: string;
  /**
   * Quand l'OCR a lu la page redressée ou remise d'aplomb (une photo prise de travers) et non
   * l'image reçue : l'homographie 3×3, ligne par ligne, qui porte un point de la page lue
   * (coordonnées normalisées, celles de `x0`…`y1`) dans l'image reçue. Le moteur raisonne sur
   * la page lue ; l'écran surligne sur l'image qu'il montre (`citer`, `token-plan.ts`).
   */
  versLaPhoto?: readonly number[];
}

/**
 * Une marque vue sur la page sans être un texte : un cachet d'encre de couleur, relevé sans
 * modèle par le second lecteur (`infra/ocr/service.py`, `_cachets`). Coordonnées
 * normalisées 0..1 dans la page.
 */
export interface MarqueDeLaPage {
  page: number;
  type: "cachet";
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface TokenRef {
  page: number;
  ordinal: number;
  /**
   * Fin de plage, pour un champ textuel porté par plusieurs tokens contigus
   * (« DREAM OPTIC SARL »). La valeur reste relue dans le plan : on ne fait que
   * concaténer des tokens existants, jamais compléter un mot absent.
   */
  ordinalEnd?: number;
}

export interface FieldCitation extends TokenRef {
  field: string;
  zone?: string | null;
  /**
   * Champ confié à l'interface : sans ambiguïté, la citation dit quelle valeur
   * l'écran affiche et à quel titre. La relecture d'un audit n'a plus à deviner
   * quel libellé portait ce token.
   */
  ui_field?: string | null;
  ui_role?: "montant" | "texte" | "date" | null;
  /** Coordonnées normalisées du token cité, telles que surlignées par l'UI. */
  bbox?: { x0: number; y0: number; x1: number; y1: number } | null;
}

export interface ReadFlag {
  field: string;
  code:
    | "MISSING_CITATION"
    | "TOKEN_NOT_FOUND"
    | "VALUE_NOT_A_NUMBER"
    /** Le texte porte plusieurs lectures admissibles et rien ne les départage. */
    | "SEPARATEUR_AMBIGU"
    /** Le texte était ambigu ; l’arithmétique de la facture a tranché. */
    | "DECIDE_PAR_ARITHMETIQUE"
    /**
     * Les valeurs RETENUES ne vérifient pas une équation de la facture.
     *
     * Posé le 5 octobre 2026, après qu'un montant coupé par l'espace des
     * milliers soit sorti en production sans aucun avertissement. Un montant
     * tronqué n'est pas ambigu — « 2 » a une lecture unique — donc il
     * franchissait tous les drapeaux, qui visaient tous l'ambiguïté. Celui-ci
     * ne juge pas la lecture d'un champ : il juge si la facture BOUCLE.
     */
    | "ARITHMETIQUE_INCOHERENTE"
    /**
     * Le montant cité a un voisin COLLÉ qui lui manque : il est amputé.
     *
     * Posé le 18 octobre 2026. Une facture arabe lue par la chaîne réelle est
     * sortie `extract.v1` VALIDE avec 650,000 D là où le papier porte
     * 5 650,000 D — le désignateur n'ayant cité que le second jeton de la
     * paire, sur les trois totaux à la fois. 650 000 + 73 500 + 1 000 =
     * 724 500 au millime : une amputation SYSTÉMATIQUE passe toutes les
     * équations, donc `ARITHMETIQUE_INCOHERENTE` ne pouvait rien y voir. Et
     * « 650,000 » n'est pas ambigu non plus — il a une lecture unique — donc
     * `SEPARATEUR_AMBIGU` non plus.
     *
     * Ce drapeau ne juge ni la lecture ni l'équation : il juge la PLAGE
     * citée, contre la contiguïté du plan de jetons. Il rend le montant
     * `null`, donc la pièce est partielle et rien ne peut s'écrire.
     */
    | "MONTANT_PEUT_ETRE_AMPUTE"
    /**
     * Une TVA de ligne lue plus grande que la base de sa ligne : l'une des
     * deux est mal lue.
     *
     * Posé le 29 octobre 2026, après une TVA de ligne lue 5 460 301,150 sur
     * une base de 1 585,000 (deux cellules jointes en un nombre). La TVA
     * sort `null` au lieu de nourrir une somme absurde ; la pièce est
     * partielle et rien ne peut s'écrire.
     */
    | "MONTANT_INVRAISEMBLABLE"
    /**
     * Plusieurs jetons satisfont la règle, et rien ne les départage.
     *
     * Posé le 18 octobre 2026, avec la fabrique de lecteurs. Un lecteur
     * spécialisé désigne par une règle, pas par un jugement : quand deux jetons
     * répondent également à cette règle, il n'a aucun moyen de choisir, et
     * choisir quand même serait un tirage au sort présenté comme une lecture.
     *
     * Aucun drapeau existant ne disait cela. `TOKEN_NOT_FOUND` dit le
     * CONTRAIRE de ce qui s'est passé — il y en avait trop, pas zéro — et
     * `SEPARATEUR_AMBIGU` juge la lecture d'un texte, pas le choix d'un jeton.
     * Les écrire l'un pour l'autre rendait « aucun candidat » et « deux
     * candidats » indiscernables au tableau de mesures, alors que le premier
     * dit qu'un format a changé et le second qu'une règle est trop large.
     *
     * C'est le signal de DÉRIVE d'une recette : il doit pouvoir la suspendre.
     */
    | "DESIGNATION_AMBIGUE"
    /**
     * Le sens de la pièce — achat ou vente — ne se tranche pas sans risque.
     *
     * Posé le 5 octobre 2026. Un modèle avait rendu « vente » sur un achat,
     * avec les deux matricules inversés : faux, et cohérent dans son inversion,
     * donc invisible au contrôle du destinataire. Le sens se déduit désormais de
     * la position du matricule du dossier, et ce drapeau porte les cas où la
     * déduction refuse de choisir.
     */
    | "SENS_A_CONFIRMER"
    /**
     * La devise de la pièce ne se décide pas : une devise imprimée contredit
     * la devise lue, ou plusieurs devises sont imprimées (revue de la PR 144 :
     * « 100,00 € » partait en dinars). Le jugement refuse ; le cabinet saisit.
     */
    | "DEVISE_INCOHERENTE"
    /**
     * Aucune devise n'est lue à côté des montants : la lecture s'est faite dans celle du dossier,
     * faute de mieux (25 décembre 2026). Le jugement la fait confirmer, à moins que la page ne
     * l'imprime ailleurs. Sans ce drapeau, un défaut se relisait comme une devise lue.
     */
    | "DEVISE_PAR_DEFAUT"
    | "DATE_UNREADABLE"
    | "DERIVED_BY_SOCLE"
    /**
     * La lettre de contrôle du matricule lu ne tient pas la règle du pack
     * (`lettreDeControle`). Posé le 7 décembre 2026 avec la carte lue sans
     * modèle : la règle AVERTIT, elle ne refuse pas — le matricule reste, et
     * l'écran dit qu'il est à vérifier.
     */
    | "LETTRE_DE_CONTROLE_DISCORDANTE"
    /**
     * Le champ cite un jeton qu'un modèle de vision a lu dans une zone découpée, le moteur
     * n'ayant pas su la lire (`PageToken.luPar`, 9 décembre 2026). `detail` nomme le modèle.
     * Le drapeau ne refuse rien : il dit d'où vient le texte, et l'état du champ en tient compte.
     */
    | "LU_PAR_IA"
    /**
     * Des pages de la pièce n'ont pas été lues (`VisionRead.pagesNonLues` ; `detail` en dit le
     * nombre). Gardé avec la lecture : tant qu'elle fait foi, rien de ce qu'elle a lu n'est
     * prouvé, sauf ce qu'une personne a donné. Même code que l'avertissement des champs lus.
     */
    | "lecture_tronquee"
    /**
     * Ce que le moteur a vu contredire les montants retenus (`scan/constats-du-moteur.ts`) : un
     * autre total imprimé, le montant en lettres, la somme des lignes, aucune ligne lue, un montant
     * libellé sous le total que rien ne reprend. `detail` porte les montants. Une réserve, jamais un refus.
     */
    | "TOTAL_CONTREDIT"
    | "LETTRES_CONTREDITES"
    | "LIGNES_EN_ECART"
    | "LIGNES_NON_LUES"
    | "MONTANT_NON_REPRIS"
    /**
     * Le moteur est tombé deux fois sur cette lecture, qu'un modèle avait désignée : rien n'y est
     * contrôlé. Une réserve, une alerte à confirmer, et aucune écriture ne s'inscrit sans qu'une
     * personne dise l'avoir contrôlée (`app.lecture_a_controler`). `detail` nomme la panne.
     */
    | "moteur.non_execute";
  detail?: string;
}

/* ------------------------------------------------------ lire une pièce */

export interface LectureDePiece {
  pieceId: string;
  contract: string;
  citations: number;
  flags: Array<{ field: string; code: string; detail?: string }>;
  valid: boolean;
  model: string;
  latencyMs: number;
  tokensIn: number | null;
  tokensOut: number | null;
  /** Le verdict de la pièce, jugée après la lecture (3B). Facultatif : absent avant le 18 sept. 2026. */
  verdict?: string;
  /** Chaque organe de la lecture, journalisé ou non (et pourquoi). */
  journal?: Array<{ agent: string; model: string; journalise: boolean; raison?: string }>;
}

export interface EtatDeLecture {
  enCours: boolean;
  depuisMs: number | null;
}

/* --------------------------------------------- lire la carte fiscale */

/**
 * Ce que la carte dit — ou ne dit pas. Chaque champ peut être nul : un
 * champ absent est une information, pas un trou à combler.
 */
export interface CarteLue {
  contract: string;
  raison_sociale: string | null;
  matricule_fiscal: string | null;
  adresse: string | null;
  activite: string | null;
  debut_activite: string | null;
  etablissement: string | null;
  regime_imposition: string | null;
  regime_tva: string | null;
  cloture_exercice: string | null;
  field_confidence: Record<string, number>;
  /**
   * Les cases du matricule relues une à une (`carte_fiscale.v1`, ajout facultatif du 19 décembre
   * 2026) : la clé et chaque groupe du format retenus, ou `null`.
   */
  matricule_cases?: { cle: string | null; groupes: (string | null)[] } | null;
}

export interface LectureDeCarte {
  contract: string;
  carte: CarteLue;
  citations: FieldCitation[];
  flags: ReadFlag[];
  valid: boolean;
  model: string;
  latencyMs: number;
  tokensIn: number | null;
  tokensOut: number | null;
}

/* ------------------------------------------------------- les contrôles */

export type Suite = "retirer" | "completer" | "signaler";

export interface Verdict {
  /** Le contrôle qui a cédé. Sert de clé de comptage dans la banque de cas. */
  code:
    | "article_non_fourni"
    | "edition_perimee"
    | "edition_plus_recente"
    | "statut_non_en_vigueur"
    | "portee_non_dite"
    | "chiffre_sans_source"
    | "lecture_incertaine";
  suite: Suite;
  /** Ce qu'on a trouvé, en clair. Va au journal, et au cabinet. */
  detail: string;
}

/* ------------------------------------------------- demander à Malica */

export interface QuestionAMalica {
  tenantId: string;
  pieceId?: string | null;
  question: string;
  locale: Locale;
  mode?: "reasoner" | "chat";
  /**
   * Le fil où ranger l'échange. Absent : Malica en ouvre un neuf et rend
   * son identifiant. L'historique se relit en base à partir de cet
   * identifiant, et la RLS décide de ce que la personne a le droit d'y relire.
   */
  conversationId?: string | null;
}

export interface ReponseDeMalica {
  answer: string;
  reasoning: string | null;
  model: string;
  latencyMs: number;
  tokensIn: number | null;
  tokensOut: number | null;
  runId: string | null;
  /** Le fil où cet échange a été rangé — neuf ou repris. */
  conversationId: string;
  /** L'identifiant du message rangé — ce que le cabinet juge. */
  messageId: string | null;
  /**
   * Ce que les contrôles ont trouvé. Le client n'en voit rien ; le cabinet
   * voit les « signaler », qui portent sur NOTRE corpus et non sur sa réponse.
   */
  controles: Verdict[];
  /** Son titre, si Malica vient de le nommer. */
  titre: string | null;
  /**
   * La réponse a-t-elle été retenue pour le cabinet ? Alors `answer` est la
   * phrase qui le dit au client, pas la réponse elle-même.
   */
  retenue: boolean;
  /**
   * La réponse est entrée dans la file de la comptabilité (retenue, ou annoncée à la personne) :
   * « Demander l'avis » n'a plus rien à poser. Absent : le serveur ne le dit pas.
   */
  auCabinet?: boolean;
  /** Ce que la question était, vue par Malica : conseil ou lecture du dossier. */
  conseil: {
    conseil: boolean;
    theme: string | null;
    certitude: number;
    sources: SourceCitee[];
    doute: string | null;
  } | null;
}

/* ------------------------------------------- répondre à l'expert-comptable */

/** Une source de la réponse à l'expert, avec de quoi la nommer et la peser. */
export interface SourceDuCorpus extends SourceCitee {
  nom: string | null;
  nature: string | null;
  statut: string | null;
}

export interface ReponseAuCabinet {
  reponse: string;
  certitude: number;
  theme: string | null;
  sources: SourceDuCorpus[];
  doute: string | null;
  /** Ce que les contrôles signalent sur NOTRE corpus — l'expert le voit. */
  signale: string[];
  model: string;
  latencyMs: number;
}

/* --------------------------------------------------------- rédiger */

export interface Fait {
  /** Ce que le nombre mesure, dans la langue de la personne. */
  label: string;
  /** La valeur, telle que le moteur l'a rendue (montant, date, compte). */
  valeur: string;
  /** Le moteur qui l'a produite — la citation du texte. */
  source: string;
}

export interface Briefing {
  texte: string;
  faits: Fait[];
}

export type RaisonDEchec =
  | "introuvable"
  | "envoye"
  | "sans_client"
  | "refuse"
  | "indisponible"
  /** Le réglage du dossier ne laisse rien partir vers un modèle : le texte s'écrit à la main. */
  | "envoi_ferme";

export type ResultatRedaction =
  { ok: true; pv: PvReunion } | { ok: false; raison: RaisonDEchec; pv: PvReunion | null };

/* ------------------------------------------------------------- le port */

/** Ce qu'il advient d'une demande d'avis à la comptabilité. */
export type AvisDemande =
  /** La question est chez la comptabilité ; `deja` : elle y était avant ce geste. */
  | { etat: "envoye"; deja: boolean }
  /** Aucune comptabilité n'est reliée au dossier. */
  | { etat: "sans_comptabilite" }
  /** Le fil ne porte pas encore de réponse de Malica. */
  | { etat: "sans_reponse" };

export interface MalicaPort {
  /**
   * « Parler à Malica » : la question part, la réponse revient EN FLUX —
   * chaque événement est remis à `surEvenement` dès qu'il arrive (voir
   * `./assistant`). Rend la fin. Un refus avant le flux (dossier, plafond)
   * lève comme toute route.
   */
  converser(
    question: QuestionALAssistant,
    surEvenement: (ev: EvenementDeLAssistant) => void,
    signal?: AbortSignal,
  ): Promise<FinDeLaReponse>;

  /**
   * Lire une pièce — ou rejoindre la lecture qui tourne déjà pour elle. La
   * requête peut mourir en route ; la lecture, non : un second appel attend
   * le même résultat.
   */
  lirePiece(pieceId: string): Promise<LectureDePiece>;
  /**
   * Une lecture est-elle en cours pour cette pièce ? Sert à l'écran qui
   * revient après une coupure : attendre, plutôt qu'annoncer une panne ou
   * relancer la lecture.
   */
  etatDeLecture(pieceId: string): Promise<EtatDeLecture>;
  /**
   * Relire une pièce DÉJÀ lue sous le type que la personne vient de choisir au crayon, par le
   * moteur seul, sur le plan gardé : ni lecteur, ni modèle, ni lecture décomptée. `facture` :
   * le type est lu par la grille de facture, rien n'est rejoué ; `sans_type` : aucune grille
   * unique ne lit ce type ; `jamais_lue` : la pièce n'a pas de plan.
   */
  relireSousLeType(
    pieceId: string,
  ): Promise<{ issue: "relue" | "facture" | "sans_type" | "jamais_lue" }>;
  /**
   * Lancer la lecture sans l'attendre : ce que la file hors ligne demande
   * après avoir déposé les octets. Le dossier dira quand c'est lu.
   *
   * ================================== POURQUOI ELLE REND LE NUMÉRO DU TRAVAIL
   *
   * L'accusé que la route renvoie part APRÈS l'écriture dans la file durable
   * (`fabrique.travaux`), et il porte ce numéro. Sans lui, l'appelant ne peut
   * demander où en est la lecture qu'à la MÉMOIRE DU PROCESSUS — qui répond
   * « plus rien ne tourne » aussi bien pour une lecture terminée que pour une
   * lecture morte avec son processus. L'écran de capture cochait la seconde.
   *
   * `deja` dit si le travail existait : la file hors ligne rejoue, et un
   * rejeu ne doit pas se lire comme une seconde lecture.
   */
  demanderLaLecture(
    pieceId: string,
    suivi?: SuiviDeTrace | null,
  ): Promise<{ travailId: string; deja: boolean }>;
  /**
   * Refait une simulation avec les valeurs que la personne vient d'écrire. Aucun modèle : le moteur
   * de calcul du Socle, et lui seul.
   */
  simuler(input: {
    simulation: BlocDeSimulation;
    valeurs: Record<string, string>;
    locale: Locale;
  }): Promise<BlocDeSimulation>;

  /**
   * Un bloc de réponse, en classeur Excel : la feuille du bloc (ses montants en
   * chaînes décimales) part, les octets du classeur reviennent.
   */
  exporterUnBloc(input: {
    titre: string;
    droiteAGauche: boolean;
    feuille: FeuilleDeBloc;
  }): Promise<Blob>;
  /**
   * L'œil lit la carte d'identification fiscale ; l'écran propose, l'expert arrête (R10).
   * `tenantId` est le dossier dont la carte est lue : son plafond du mois est exigé et
   * l'appel au modèle s'inscrit à son journal des agents. Absent : la société n'existe pas encore,
   * la carte sert à la créer ; la lecture se compte alors sur la personne.
   */
  lireCarte(input: {
    jurisdiction: string;
    tenantId?: string;
    fichier: Blob;
  }): Promise<LectureDeCarte>;
  demander(question: QuestionAMalica): Promise<ReponseDeMalica>;
  /** La question libre de l'expert au corpus — même moteur, sans dossier ni arbitrage. */
  repondreAuCabinet(input: {
    tenantId: string;
    question: string;
    locale: Locale;
  }): Promise<ReponseAuCabinet>;
  /**
   * « Demander l'avis de ma comptabilité » sur la dernière réponse d'un fil.
   * Le serveur relit le fil ; la demande ne se pose qu'une fois (`deja`).
   */
  demanderLAvis(input: {
    tenantId: string;
    conversationId: string;
    locale: Locale;
  }): Promise<AvisDemande>;
  redigerLePv(input: { pvId: string; locale: Locale }): Promise<ResultatRedaction>;
  /** Le briefing de transfert d'un dossier, depuis les faits que les moteurs rendent. */
  redigerLeBriefing(input: {
    cabinetId: string;
    clientId: string;
    collaborateur: string;
    langue: string;
  }): Promise<Briefing>;
}
