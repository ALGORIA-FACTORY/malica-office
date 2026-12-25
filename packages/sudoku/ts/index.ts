/**
 * Le chargeur du sudoku — le moteur Rust, servi en WebAssembly.
 *
 * Le moteur est SANS ÉTAT : un JSON entre, un JSON sort (contrat du
 * moteur, MEMOIRE-DU-PROJET.md). Il ne lit aucun texte de
 * montant et ne porte aucune constante réglementaire : tout ce qu'il sait lui
 * est donné ici, par l'appelant, depuis la base.
 *
 * Quatre exports bruts, sans wasm-bindgen : `alloc`, `dealloc`, `solve_json` et
 * `releve_json` (le solveur du relevé bancaire). Les deux derniers rendent un u64 :
 * l'adresse de la sortie dans les 32 bits hauts, sa longueur dans les 32 bits bas.
 */
import { readFileSync } from "node:fs";

/* ============================================================ L'ENTRÉE (§3) */

export interface LectureDeMontant {
  /** La valeur, en unités mineures entières. */
  readonly v: number;
  /** Lecture décimale (forte), ou lecture de repli (milliers, entier). */
  readonly forte: boolean;
  /**
   * Obtenue en substituant un chiffre que l'OCR confond (« 1 » ↔ « 7 »). Le moteur ne la
   * retient que pour un jeton incertain au sens du pack, et toujours faible.
   */
  readonly substituee?: boolean;
}

export interface JetonDuSudoku {
  readonly page: number;
  readonly ordinal: number;
  readonly texte: string;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly montants: readonly LectureDeMontant[];
  /** La confiance de l'OCR dans ce jeton (0..1) ; absente, il est exact. */
  readonly confiance?: number;
  /** Le jeton porte un mot que l'OCR a pu mal lire (`lexique.ts` de l'API). */
  readonly douteux?: boolean;
  /** La probabilité du caractère le moins sûr du mot, quand le lecteur la donne. */
  readonly faible?: number;
  /** La plus forte probabilité d'une lettre non émise entre deux caractères du mot. */
  readonly manque?: number;
  /** Date ISO, ou null. */
  readonly date: string | null;
  /**
   * Un jour imprimé sans année (« 01-12 », colonne Date d'un relevé), au format « MM-JJ »,
   * quand la convention du pack l'admet (`ref.conventions_de_date.jours_mois_sans_annee`).
   * Seul le solveur du relevé le date, par la date de valeur ou la période.
   */
  readonly jour_mois?: string;
  /**
   * Quand la date s'écrit sur plusieurs jetons d'une rangée (« 13 mai 2026 ») :
   * l'ordinal du dernier. Elle est portée par le premier, et citée en entier.
   */
  readonly date_fin?: number;
  /**
   * Les identifiants que le lecteur du pack lit dans ce jeton (et ses voisins
   * collés jusqu'à `fin`) : le matricule normalisé par `normaliserMatricule`,
   * sous le code de son format. Le moteur ne relit pas le texte.
   */
  readonly identifiants?: readonly {
    readonly format: string;
    readonly valeur: string;
    readonly fin: number;
  }[];
  /**
   * Le montant écrit en toutes lettres qui commence à ce jeton, lu par
   * l'adaptateur (`lireLeMontantEnLettres`) dans la devise de la pièce, en
   * unités mineures ; `fin` : l'ordinal de son dernier mot.
   */
  readonly lettres?: { readonly v: number; readonly fin: number };
  /**
   * Les coupes possibles d'un jeton où l'OCR a collé deux cellules
   * (« 12400,000 » = « 1 » | « 2400,000 ») : `coupe` caractères à gauche, lus
   * comme un entier (`gauche`, en unités mineures) ; le reste, comme un montant.
   */
  readonly decoupes?: readonly {
    readonly coupe: number;
    readonly gauche: number;
    readonly droite: readonly LectureDeMontant[];
  }[];
  /**
   * La découpe multiple (Lot 3, mode ombre) : les morceaux d'un jeton où l'OCR a collé
   * plusieurs cellules autour d'un signe ou d'un préfixe du lexique (« 9×37,679T7% » =
   * « 9 » | « × » | « 37,679 » | « T7% »). `debut` et `fin` : les caractères du texte du
   * jeton (fin exclue). Chaque morceau est lu par le lecteur de montants de production.
   * Seule la passe d'ombre `ombre.decoupe_multiple` s'en sert.
   */
  readonly segments?: readonly {
    readonly debut: number;
    readonly fin: number;
    readonly texte: string;
    readonly montants: readonly LectureDeMontant[];
  }[];
}

export interface ChampDeGrille {
  readonly code: string;
  readonly type: string;
  readonly reperes_fr: readonly string[];
  readonly reperes_ar: readonly string[];
  readonly format_code: string | null;
  /** La famille d'experts du concept du champ (`ref.concepts.expert`). */
  readonly expert?: string;
  /** La parcelle de la grille où le champ s'imprime (`ref.grille_champs.parcelle`). */
  readonly parcelle?: string;
  /**
   * La partie que le champ décrit (`ref.grille_champs.role` : fournisseur, client,
   * employeur…), ou `null` : l'identité du dossier ne remplit qu'un seul rôle par pièce.
   */
  readonly role?: string | null;
  /**
   * Le champ appartient à une parcelle répétée (une occurrence par ligne, par résolution,
   * par mouvement : `ref.grille_champs.repetee`) : il ne se lit pas comme un champ unique.
   */
  readonly repetee?: boolean;
  /** La marque qu'un champ de présence attend (`ref.grille_champs.marque` : « cachet »). */
  readonly marque?: "cachet";
  /** Ce que la valeur doit contenir pour être affirmée (`ref.grille_champs.forme_attendue`). */
  readonly forme_attendue?: string;
  /**
   * Le domaine d'un champ « liste » (`ref_valeurs_des_domaines_v`) : chaque code et ses
   * formes imprimables. Présent, le champ ne se lit qu'en un code de ce domaine.
   */
  readonly valeurs?: readonly { readonly code: string; readonly formes: readonly string[] }[];
  /** La donnée du dossier qui vaut quand la pièce n'imprime rien (`devise`). */
  readonly defaut_du_dossier?: "devise";
}

export interface PreuveDeGrille {
  readonly code: string;
  readonly expression: unknown;
  readonly statut: string;
  /** Nulle : la preuve vaut pour toute la grille. Nommée : pour cette variante seule. */
  readonly variante?: string | null;
  /**
   * La base dit que cette preuve ne couvre qu'une part de la pièce (`ref.grille_preuves.partielle`) :
   * une variante qui en porte une, même fermée, ne rend jamais la pièce prouvée. Le moteur
   * l'ignore ; c'est l'adaptateur qui le lit (`resoudreLaPiece`).
   */
  readonly partielle?: boolean;
}

export interface Grille {
  readonly code: string;
  readonly champs: readonly ChampDeGrille[];
  readonly preuves: readonly PreuveDeGrille[];
  /** Les titres imprimés de la grille : le numéro sans libellé se lit après eux. */
  readonly titres?: readonly string[];
}

/** Ce que le moteur reconnaît d'écrit sur une rangée d'articles, par genre. */
export interface LexiqueDesLignes {
  /** Groupes nommés `e` (entier), `d` (décimales) ou `e2` (« %7 »). */
  readonly motif_pourcentage?: string;
  readonly marques_pourcentage: readonly string[];
  readonly annotations_ouvrantes: readonly string[];
  readonly annotations_fermantes: readonly string[];
  readonly mots_d_une_lettre: readonly string[];
  /** Les signes entre la quantité et le prix, et les préfixes d'un taux (Lot 2b). */
  readonly operateurs_produit: readonly string[];
  readonly prefixes_taux: readonly string[];
}

/** Les essais en mode ombre : allumés, ils ne changent jamais la décision active. */
export interface OmbreDuSudoku {
  /**
   * La découpe multiple (Lot 3) : allumée, le moteur rejoue la pièce avec les `segments`
   * des jetons collés et rend cette sortie dans `ombre.decoupe_multiple`.
   */
  readonly decoupe_multiple: boolean;
  /**
   * Le lexique des lignes de la passe d'ombre (Lot 2b) : présent, le moteur rejoue la pièce
   * avec lui et rend cette sortie dans `ombre.lexique_des_lignes`, sans changer la décision.
   */
  readonly lexique_des_lignes?: LexiqueDesLignes;
  /**
   * Les rangées candidates (Lot 4) : allumées, une rangée sans ligne se rattache à sa voisine
   * du dessus ou du dessous (un article imprimé sur deux lignes) ; le moteur rejoue la pièce,
   * seulement quand une rangée se rattache, et rend cette sortie dans
   * `ombre.rangees_candidates`.
   */
  readonly rangees_candidates?: boolean;
  /**
   * Les taux implicites (Lot 5) : allumés, une ligne sans taux imprimé reçoit le taux que
   * ses montants lus imposent seuls (son TTC lu sur la rangée, ou la seule répartition des
   * lignes qui redonne les bases du pied) ; le moteur rejoue la pièce, seulement quand un
   * taux se déduit, et rend cette sortie dans `ombre.taux_implicites`.
   */
  readonly taux_implicites?: boolean;
  /**
   * La réconciliation globale (Lot 6) : allumée, une pièce non prouvée dont les lignes lues
   * attendent un total se rejoue avec leur somme pour total HT ; le pied doit fermer par ses
   * équations, à une seule solution. Rendue dans `ombre.reconciliation_globale` seulement si
   * la pièce rejouée se prouve toute.
   */
  readonly reconciliation_globale?: boolean;
  /**
   * Le sudoku complexe (Lot 7) : la réconciliation globale étendue aux modificateurs du pied.
   * Total HT net = Σ lignes − remise globale lue sous son libellé ; une taxe annexe
   * proportionnelle (FODEC) entre par les équations de la grille (base de TVA, TTC). Rendue
   * dans `ombre.sudoku_complexe` seulement si une seule lecture se prouve toute.
   */
  readonly sudoku_complexe?: boolean;
}

export interface PackDuSudoku {
  readonly decimales: number;
  readonly tolerance: number;
  readonly baremes: Readonly<Record<string, readonly { code: string; ppm: number }[]>>;
  /** Les codes des taux nuls de chaque barème : ils nomment la part exonérée, jamais un calcul. */
  readonly taux_nuls?: Readonly<Record<string, readonly string[]>>;
  /**
   * Le lexique des lignes (`ref.lexique_des_lignes`). Absent : la preuve `lignes` n'est pas
   * évaluée (le moteur n'a aucune valeur de repli).
   */
  readonly lexique_des_lignes?: LexiqueDesLignes;
  readonly charges: readonly {
    code: string;
    /** Le montant standard ; gardé pour compatibilité, il compte parmi les admis. */
    montant_fixe: number | null;
    /** Tout montant que le pack admet au jour de la pièce (le standard et son barème). */
    montants_admis?: readonly number[];
    taux_ppm: number | null;
    assiette_tva: boolean;
  }[];
  readonly formats: Readonly<Record<string, string>>;
  /**
   * La FORME d'un identifiant, plus large que son motif (`pattern_apparent`), par code de
   * format : un texte qui l'a sans tenir le motif est un identifiant invalide, qui désigne
   * sa partie sans jamais se prouver.
   */
  readonly apparences?: Readonly<Record<string, string>>;
  /**
   * La règle de la lettre de contrôle, par code de format (`ref.identifiant_controles`), avec
   * les glyphes qu'une OCR confond avec un chiffre (`ref.glyphes_confondus`, `[chiffre, glyphe]`) :
   * une lettre lue comme un chiffre de même dessin ne se répare que par eux.
   */
  readonly controles?: Readonly<
    Record<
      string,
      {
        poids: readonly number[];
        modulo: number;
        alphabet: string;
        glyphes_confondus: readonly (readonly [string, string])[];
      }
    >
  >;
  /**
   * Sous cette confiance de lecture, un texte qu'aucun calcul ne prouve (une
   * désignation) n'est pas rendu (`lecture.confiance_du_texte`).
   */
  readonly confiance_du_texte?: number;
  /**
   * Sous cette probabilité, le caractère le moins sûr d'un mot (`faible`) le rend
   * incertain (`lecture.confiance_du_caractere`).
   */
  readonly confiance_du_caractere?: number;
  /** Au-dessus de ce manque (`manque`), une lettre a pu se perdre : le mot est incertain. */
  readonly manque_du_caractere?: number;
}

/** Ce que la base sait du dossier et de ses tiers (anneau 2). */
export interface Connus {
  readonly dossier: { readonly matricule: string; readonly raison_sociale: string | null } | null;
  readonly tiers: readonly {
    readonly code: string;
    readonly matricule: string;
    readonly raison_sociale: string | null;
  }[];
  readonly formes_juridiques: readonly string[];
  /**
   * Le sens déclaré par la personne (à la capture, ou corrigé après la lecture). Il place
   * le dossier ; l'autre matricule est le tiers. Absent : le moteur le cherche sur la pièce.
   */
  readonly sens?: "achat" | "vente";
  /** La devise du dossier : celle d'une pièce qui n'en imprime aucune. */
  readonly devise?: string;
}

/** Une marque vue sans modèle sur la page (un cachet), en coordonnées 0..1. */
export interface MarqueDuSudoku {
  readonly page: number;
  readonly type: "cachet";
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export interface EntreeDuSudoku {
  readonly connus?: Connus;
  readonly jetons: readonly JetonDuSudoku[];
  /** Les marques de la pièce (les cachets) : un champ de présence qui en attend une la lit. */
  readonly marques?: readonly MarqueDuSudoku[];
  readonly grille: Grille;
  readonly pack: PackDuSudoku;
  readonly plafond?: number;
  /** Plafond de chaque recherche du diagnostic d'une abstention (trace) ; défaut du moteur sinon. */
  readonly plafond_du_diagnostic?: number;
  /**
   * Plafond dur de la recherche relâchée des passes d'ombre du pied (Lots 6 et 7) : au plus
   * ce nombre de montants du pied (lus forts, sur la rangée du total HT ou plus bas). Absent,
   * ou dépassé, ces passes s'abstiennent.
   */
  readonly plafond_recherche_relachee?: number;
  /** Les essais en mode ombre (`lecture.ombre_decoupe_multiple`). */
  readonly ombre?: OmbreDuSudoku;
  /** Les jetons sont le texte exact de la pièce (la couche de texte d'un PDF). */
  readonly texte_exact?: boolean;
  /** Les jetons viennent d'un lecteur génératif (un modèle de vision) : ses sommes ne se prouvent pas seules. */
  readonly lecteur_generatif?: boolean;
}

/* ============================================================ LA SORTIE (§4) */

export interface RefDeJeton {
  readonly page: number;
  readonly ordinal: number;
}

export interface InstanceLue {
  /** Le code du taux dans le barème du pack. */
  readonly taux: string;
  readonly valeur: string | null;
  readonly refs: readonly RefDeJeton[];
}

export interface ChampLu {
  readonly valeur: string | null;
  readonly refs: readonly RefDeJeton[];
  readonly statut: "prouve" | "conforme" | "deduit" | "signale" | "absent";
  readonly instances?: readonly InstanceLue[];
}

/** Une valeur lue et citée. */
export interface Cite {
  readonly valeur: string;
  readonly refs: readonly RefDeJeton[];
  /**
   * « deduit » : trouvée par le calcul du tableau, pas lue ; « coupe » : lue dans
   * un jeton où l'OCR a collé deux cases, à la coupe `coupe` ; « incertain » : une
   * désignation dont un caractère est lu sans assurance, montrée non vérifiée ; absente,
   * elle est lue.
   */
  readonly statut?: "lu" | "deduit" | "coupe" | "incertain";
  /** Pour une cellule « coupe » : la coupe retenue parmi les `decoupes` du jeton. */
  readonly coupe?: number;
  /** Pour une cellule déduite : là où elle devrait être imprimée (relecture ciblée). */
  readonly case?: {
    readonly page: number;
    readonly x0: number;
    readonly y0: number;
    readonly x1: number;
    readonly y1: number;
  };
}

/** Une ligne d'article (anneau 1). */
export interface LigneLue {
  readonly designation: Cite | null;
  /** Absente : une ligne partielle (lecture du milieu) tait la cellule qu'elle ne prouve pas. */
  readonly quantite?: Cite;
  readonly prix?: Cite;
  readonly remise: Cite | null;
  readonly montant: Cite;
  readonly taux: {
    readonly code: string;
    readonly refs: readonly RefDeJeton[];
    /** Un taux non imprimé, déduit (Lot 5, en ombre seulement). Absent : lu sur la rangée. */
    readonly deduit?: "ttc_de_la_ligne" | "bases_du_pied";
  } | null;
  /** Le prix lu est TTC : la rangée ferme par q × prix ÷ (1 + taux) = montant HT. */
  readonly prix_ttc?: boolean;
}

/** Une valeur de l'en-tête, citée, avec son statut. */
export interface ValeurLue {
  readonly valeur: string;
  readonly refs: readonly RefDeJeton[];
  readonly statut: "prouve" | "conforme" | "signale";
  /**
   * Un identifiant INVALIDE (la forme du pack sans son motif) : jamais prouvé, montré à
   * vérifier ; l'écriture ne l'attend pas d'un modèle.
   */
  readonly invalide?: boolean;
}

/** Un montant libellé sous les totaux que rien ne reprend, en unités mineures. */
export interface MontantOrphelin {
  readonly libelle: string;
  readonly valeur: string;
  readonly refs: readonly RefDeJeton[];
}

/** Un total libellé que la solution ne reprend pas (unités mineures). */
export interface EcartDeLibelle {
  readonly champ: string;
  /** Absent : le nombre imprimé sous le libellé est illisible, ou perdu. */
  readonly lu?: string;
  readonly retenu: string;
  readonly refs: readonly RefDeJeton[];
  readonly genre: "explique" | "contredit" | "illisible" | "hors_du_noyau" | "sans_montant";
}

/** Une valeur prouvée que son jeton n'imprime pas telle quelle en lecture forte. */
export interface LectureFaible {
  readonly champ: string;
  /** Le taux, pour l'instance d'un groupe. */
  readonly taux?: string;
  /** Le texte du jeton, tel que lu. */
  readonly lu: string;
  /** La valeur retenue, en unités mineures. */
  readonly retenu: string;
  readonly refs: readonly RefDeJeton[];
  /** Un chiffre a été remplacé par celui qu'il imite (« 7,000 » retenu 1,000). */
  readonly substituee: boolean;
}

export interface SortieDuSudoku {
  /** Les parties (anneau 2) : le sens par le matricule du dossier, la contrepartie par les tiers. */
  readonly parties?: {
    readonly sens: "achat" | "vente" | null;
    readonly statut: "prouve" | "signale" | "absent";
    readonly emetteur: { readonly matricule: ValeurLue | null; readonly nom: ValeurLue | null };
    readonly client: {
      readonly matricule: ValeurLue | null;
      readonly nom: ValeurLue | null;
      /** L'identifiant fiscal ÉTRANGER du client d'une vente : forme reconnue, jamais prouvé. */
      readonly identifiant_etranger?: ValeurLue;
    };
    readonly tiers: { readonly code: string; readonly statut: string } | null;
    /** Le sens vient de la déclaration de la personne, que la pièce ne contredit pas. */
    readonly declare?: boolean;
    readonly raison?: string;
  };
  /** Les lignes d'articles, quand la grille porte une preuve `lignes`. Non bloquantes. */
  readonly lignes?: {
    readonly statut: "prouve" | "signale" | "absent";
    readonly instances: readonly LigneLue[];
    readonly taux_par_base: string;
    /** Le nombre de cellules trouvées par le calcul (lecture middle-out). */
    readonly deduites?: number;
    /** La remise globale lue qui ferme les lignes sur le total HT, quand le total brut n'est pas prouvé. */
    readonly remise_globale?: Cite | null;
    /**
     * Des lignes lues SANS preuve (`statut` « signale ») : chacune a-t-elle sa désignation,
     * sa quantité, son prix et son montant ? Décision du 5 novembre 2026 : elles se montrent
     * « lu, non vérifié », la lecture de nuit les reprend.
     */
    readonly complet?: boolean;
    /** Pourquoi les lignes ne sont pas prouvées (trace, aucune décision). */
    readonly pourquoi?:
      | "attend_un_total_prouve"
      | "somme_en_ecart"
      | "plusieurs_sommes"
      | "hors_budget"
      | "aucune_rangee"
      | "lexique_absent"
      | "lexique_incomplet"
      | "lexique_illisible";
    /** Les montants lus forts qu'aucune ligne ni aucun champ ne cite, avec la raison de leur rangée. */
    readonly montants_non_cites?: readonly MontantNonCite[];
    /** Lignes prouvées : les appuis de chaque montant sont disjoints, le montant exclu. */
    readonly appuis_disjoints?: boolean;
  } | null;
  /**
   * `signalee` : une seule affectation ferme l'arithmétique, mais une preuve de
   * recoupement la contredit (le montant en lettres, ou un total imprimé sous son libellé :
   * `ecarts_de_libelle`) — la pièce n'est pas prouvée.
   */
  readonly issue: "prouvee" | "signalee" | "ambigue" | "aucune";
  /** La variante de la grille qui a prouvé la pièce, quand la grille en a. */
  readonly variante?: string;
  readonly solutions: number;
  readonly champs: Readonly<Record<string, ChampLu>>;
  readonly preuves: Readonly<Record<string, string>>;
  readonly combinaisons: number;
  readonly raison?: string;
  /**
   * Le champ dont la valeur vient du montant en lettres : rien ne fermait en
   * chiffres, et la pièce s'est prouvée par lui (le total relevé de travers).
   */
  readonly par_lettres?: string;
  /**
   * Une pièce `ambigue` : pour chaque champ dont les solutions restantes ne s'accordent pas, les
   * jetons qui portent leurs valeurs différentes (deux). Une relecture qui CONFIRME l'un d'eux
   * peut trancher ; elle ne remplace jamais rien.
   */
  readonly duels?: readonly DuelDeJetons[];
  /**
   * Les totaux imprimés sous leur libellé que la solution ne reprend pas : `explique` par une
   * partie du pied (timbre, retenue, acompte…), la preuve tient ; `contredit` ou `illisible`, la
   * pièce est signalée ; `hors_du_noyau`, un net qu'une preuve partielle ne lit pas ;
   * `sans_montant`, un libellé dont le nombre est perdu : ce seul champ sort signalé.
   */
  readonly ecarts_de_libelle?: readonly EcartDeLibelle[];
  /**
   * Les montants libellés, imprimés sous les totaux, que ni la solution ni la grille ne reprend (un
   * débours, un solde antérieur). Ils n'infirment pas la preuve : la comptabilité doit les voir.
   */
  readonly montants_orphelins?: readonly MontantOrphelin[];
  /** Les champs prouvés sur une lecture faible (un chiffre substitué, un séparateur perdu). */
  readonly lectures_faibles?: readonly LectureFaible[];
  /** Une pièce non prouvée : le genre de son abstention (trace, aucune décision). */
  readonly abstention?: Abstention;
  /** Les passes d'ombre demandées (`entree.ombre`) : jamais la décision active. */
  readonly ombre?: {
    readonly lexique_des_lignes?: SortieDuSudoku;
    readonly decoupe_multiple?: SortieDecoupee;
    readonly rangees_candidates?: SortieDuSudoku;
    readonly taux_implicites?: SortieDuSudoku;
    readonly reconciliation_globale?: SortieDuSudoku;
    readonly sudoku_complexe?: SortieDuSudoku;
    /**
     * Une remise globale imprimée sans total brut, que rien ne prouve (Lot 8, avec
     * `sudoku_complexe`) : le moteur s'abstient et rend la zone à relire en haute définition.
     */
    readonly demande_relecture_fhd?: {
      readonly motif: "remise_sans_total_brut";
      readonly zone: readonly RefDeJeton[];
    };
  };
}

/**
 * La passe d'ombre de la découpe multiple (Lot 3) : la pièce rejouée avec les morceaux des
 * jetons collés. Une citation d'un morceau garde l'ordinal de son jeton et porte `segment`
 * (son rang, à partir de 1) ; `segments` dit, pour chacun, les caractères du jeton qu'il lit.
 */
export interface SortieDecoupee {
  readonly sortie: SortieDuSudoku;
  readonly segments: readonly {
    readonly page: number;
    readonly ordinal: number;
    readonly segment: number;
    readonly debut: number;
    readonly fin: number;
    readonly texte: string;
  }[];
}

/** Un montant lu fort qu'aucune ligne ni aucun champ ne cite. */
export interface MontantNonCite {
  readonly page: number;
  readonly ordinal: number;
  readonly valeur: string;
  readonly raison: "seul_sur_sa_rangee" | "sans_triplet" | "plusieurs_triplets" | "rangee_ecartee";
}

/** Pourquoi une pièce n'est pas prouvée, en un genre fermé. */
export interface Abstention {
  readonly genre: "ambigu" | "refuse_par_une_garde" | "insuffisant" | "conflit" | "hors_budget";
  /** `refuse_par_une_garde` : la garde qui a écarté une lecture qui fermait. */
  readonly garde?: string;
  /** `insuffisant` : les preuves que les jetons lus ne ferment pas même seules. */
  readonly seules_impossibles?: readonly string[];
  /** `conflit` : les preuves qui ne ferment pas ensemble (minimal quand `au_bout`). */
  readonly contradiction?: readonly string[];
  /** Le diagnostic est allé au bout sans toucher son plafond. */
  readonly au_bout?: boolean;
  /** `hors_budget` : le plafond atteint, celui de la recherche ou celui du diagnostic. */
  readonly budget?: "recherche" | "diagnostic";
  /** `ambigu` : les preuves indépendantes lues sur la pièce qui pourraient départager. */
  readonly departage?: readonly string[];
}

/** Deux jetons d'un même champ en duel entre les solutions restantes. */
export interface DuelDeJetons {
  readonly champ: string;
  readonly refs: readonly RefDeJeton[];
}

/* ============================================================ LE RELEVÉ ==== */

/**
 * L'entrée du solveur du relevé : les jetons, la grille et le pack du sudoku, et ce que la
 * base dit des relevés (natures d'opération, banques par leur code, mots d'une enseigne).
 */
export interface EntreeDuReleve {
  readonly jetons: readonly JetonDuSudoku[];
  readonly grille: Grille;
  readonly pack: PackDuSudoku;
  /** Des pages n'ont pas été lues (`lecture.pages_max`) : rien ne se prouve. */
  readonly tronque?: boolean;
  /** La période imprimée, quand l'en-tête l'a lue (ISO). */
  readonly periode?: { readonly debut?: string | null; readonly fin?: string | null };
  /** `ref.natures_operations_bancaires` au jour dit. */
  readonly natures?: readonly {
    readonly code: string;
    readonly soumise_a_tva: boolean;
    /** Un nombre court derrière cette nature est la fin du numéro de la carte. */
    readonly chiffres_de_carte: boolean;
  }[];
  /** `ref.banques` au jour dit : le code à deux chiffres d'un RIB, le nom, les enseignes. */
  readonly banques?: readonly {
    readonly code: string;
    readonly nom: string;
    readonly enseignes: readonly string[];
  }[];
  /** Les formes du domaine `mot_de_banque` (« Banque », « Bank », « بنك »…). */
  readonly mots_de_banque?: readonly string[];
}

export interface ValeurDuReleve {
  readonly valeur: string;
  readonly refs: readonly RefDeJeton[];
  /** `prouve`, `conforme` (lu), `deduit` (tiré d'une table par un identifiant), `signale`. */
  readonly statut: "prouve" | "conforme" | "deduit" | "signale";
}

export interface SortieDuReleve {
  /** `prouve` : le relevé se ferme ; `signale` : il ne se ferme pas ; `absent` : rien lu. */
  readonly statut: "prouve" | "signale" | "absent";
  readonly champs: Readonly<Record<string, ValeurDuReleve>>;
  readonly lignes: readonly Readonly<Record<string, ValeurDuReleve>>[];
  /** Chaque preuve jouée, par son code : `ferme` ou `casse`. */
  readonly preuves: Readonly<Record<string, "ferme" | "casse">>;
  /** Les rangs des lignes dont le solde ne se déduit pas du précédent (P03). */
  readonly ecarts: readonly number[];
  readonly raison?: string;
  /**
   * Les jetons à relire en grand (R2) : ceux de l'en-tête probable du tableau qui ne nomment
   * aucune colonne. Absent : rien à relire.
   */
  readonly a_relire?: readonly RefDeJeton[];
}

/* ============================================================ LE MOTEUR ==== */

interface Exports {
  readonly memory: { readonly buffer: ArrayBuffer };
  alloc(len: number): number;
  dealloc(ptr: number, len: number): void;
  solve_json(ptr: number, len: number): bigint;
  releve_json(ptr: number, len: number): bigint;
}

interface WasmGlobal {
  Module: new (octets: Uint8Array) => object;
  Instance: new (module: object, imports: object) => { exports: unknown };
}

let moteur: Exports | null = null;

/** Le moteur est compilé une fois par processus, au premier appel. */
function charger(): Exports {
  if (moteur) return moteur;
  let octets: Buffer;
  try {
    octets = readFileSync(new URL("../malica_sudoku.wasm", import.meta.url));
  } catch {
    throw new Error("sudoku : moteur absent — « npm run build -w @malica/sudoku » le construit");
  }
  // `WebAssembly` est un global de Node, que les types de Node ne déclarent pas
  // (ils vivent dans la bibliothèque DOM) : on décrit ici le seul usage qu'on en fait.
  const wasm = (globalThis as unknown as { WebAssembly: WasmGlobal }).WebAssembly;
  moteur = new wasm.Instance(new wasm.Module(octets), {}).exports as Exports;
  return moteur;
}

/** Le moteur est-il construit ? Les épreuves qui en dépendent s'en servent pour se dire sautées. */
export function moteurDisponible(): boolean {
  try {
    charger();
    return true;
  } catch {
    return false;
  }
}

const encodeur = new TextEncoder();
const decodeur = new TextDecoder();

/** Résoudre une pièce : une entrée du contrat, une sortie du contrat. */
export function resoudre(entree: EntreeDuSudoku): SortieDuSudoku {
  return appeler((m) => m.solve_json.bind(m), entree) as SortieDuSudoku;
}

/** Lire un relevé bancaire par son solveur (`releve.rs`) : sa structure et sa fermeture. */
export function lireLeReleve(entree: EntreeDuReleve): SortieDuReleve {
  return appeler((m) => m.releve_json.bind(m), entree) as SortieDuReleve;
}

function appeler(
  quoi: (m: Exports) => (ptr: number, len: number) => bigint,
  entree: unknown,
): unknown {
  const m = charger();
  const octets = encodeur.encode(JSON.stringify(entree));
  const ptr = m.alloc(octets.length);
  if (octets.length > 0 && ptr === 0) throw new Error("sudoku : mémoire refusée");
  new Uint8Array(m.memory.buffer, ptr, octets.length).set(octets);

  const rendu = quoi(m)(ptr, octets.length);
  m.dealloc(ptr, octets.length);

  const sortiePtr = Number(BigInt.asUintN(64, rendu) >> 32n);
  const sortieLen = Number(BigInt.asUintN(64, rendu) & 0xffffffffn);
  if (sortiePtr === 0) throw new Error("sudoku : mémoire refusée");
  // Copier AVANT de libérer : la vue pointe dans la mémoire du moteur.
  const texte = decodeur.decode(new Uint8Array(m.memory.buffer, sortiePtr, sortieLen).slice());
  m.dealloc(sortiePtr, sortieLen);
  return JSON.parse(texte);
}
