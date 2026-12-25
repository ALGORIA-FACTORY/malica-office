//! L'entrée du moteur (contrat §3) : le plan de jetons déjà lu, la grille du
//! type de document et les paramètres du pack. Rien ici n'a de valeur par
//! défaut réglementaire : un champ absent de l'entrée reste absent (R4).

use serde::Deserialize;
use std::collections::HashMap;

#[derive(Deserialize)]
pub struct Entree {
    pub jetons: Vec<Jeton>,
    pub grille: Grille,
    pub pack: Pack,
    /// Plafond de combinaisons explorées ; au-delà, l'issue est `aucune`.
    #[serde(default)]
    pub plafond: Option<u64>,
    /// Plafond de combinaisons de CHAQUE recherche du diagnostic d'une abstention (`lib.rs`,
    /// `diagnostiquer`) ; au-delà, l'essai reste sans réponse. Une trace : aucune décision.
    #[serde(default)]
    pub plafond_du_diagnostic: Option<u64>,
    /// Les essais en mode ombre (`lecture.ombre_*`) : chacun se joue dans une passe à part,
    /// rendue à côté de la sortie active, qu'elle ne change pas (`lib.rs`, `solve`).
    #[serde(default)]
    pub ombre: Option<Ombre>,
    /// La passe d'ombre des rangées candidates (Lot 4) se joue avec ce drapeau : les lignes
    /// y rattachent les rangées voisines. Posé par le moteur, jamais par l'appelant.
    #[serde(default)]
    pub rangees_candidates: bool,
    /// La passe d'ombre des taux implicites (Lot 5) se joue avec ce drapeau : les lignes y
    /// déduisent les taux qu'elles n'impriment pas. Posé par le moteur, jamais par l'appelant.
    #[serde(default)]
    pub taux_implicites: bool,
    /// La passe d'ombre de la réconciliation globale (Lot 6) se joue avec la somme des lignes
    /// lues par l'actif : le total HT qu'elles écrivent une seconde fois. Posé par le moteur,
    /// jamais par l'appelant.
    #[serde(default)]
    pub reconciliation_globale: Option<i64>,
    /// La passe d'ombre du sudoku complexe (Lot 7) se joue aussi avec ce drapeau : une taxe
    /// annexe proportionnelle (le FODEC), dont le libellé n'est pas lu, est cherchée comme si
    /// elle était annoncée ; seules les équations du pied la fixent. Posé par le moteur, jamais
    /// par l'appelant, et sans effet hors de la réconciliation.
    #[serde(default)]
    pub taxes_annexes: bool,
    /// Le plafond de la recherche relâchée des réconciliations (Lots 6 et 7,
    /// `lecture.plafond_recherche_relachee`) : le nombre de montants du pied qu'un champ
    /// relâché peut prendre. Au-delà, la passe s'abstient. Absent : aucune recherche relâchée
    /// (le moteur n'a pas de valeur de repli).
    #[serde(default)]
    pub plafond_recherche_relachee: Option<usize>,
    /// Ce que la base sait du dossier et de ses tiers (anneau 2). Absent : l'en-tête
    /// se lit par le format et les repères seuls.
    #[serde(default)]
    pub connus: Option<Connus>,
    /// Les marques vues sans modèle sur la pièce (les cachets du second lecteur).
    #[serde(default)]
    pub marques: Vec<Marque>,
    /// Les jetons sont le texte EXACT de la pièce (la couche de texte d'un PDF), pas une
    /// lecture de l'image : un identifiant y est imprimé tel quel.
    #[serde(default)]
    pub texte_exact: bool,
    /// Les jetons viennent d'un lecteur GÉNÉRATIF (un modèle de vision) : il récrit ce qu'il
    /// lit, et peut répéter la même erreur de chiffre partout — le HT, la TVA et le TTC lus
    /// avec un 6 pour un 8 ferment encore (banc Qwen du 8 novembre 2026, algoria-073). Ses
    /// sommes ne prouvent rien seules : il leur faut la seconde écriture du total.
    #[serde(default)]
    pub lecteur_generatif: bool,
}

/// Une marque de la page qui n'est pas un texte : un cachet d'encre. Sa page et sa boîte
/// sont dans l'entrée : le moteur en lit le genre, et ce que sa boîte couvre.
#[derive(Deserialize)]
pub struct Marque {
    #[serde(rename = "type")]
    pub genre: String,
    /// Sa page et sa boîte (fractions de la page) : le texte qu'elle couvre est celui du
    /// cachet, pas l'en-tête de la pièce.
    #[serde(default)]
    pub page: u32,
    #[serde(default)]
    pub x0: f64,
    #[serde(default)]
    pub y0: f64,
    #[serde(default)]
    pub x1: f64,
    #[serde(default)]
    pub y1: f64,
}

/// Les données du dossier et de ses tiers, lues en base par l'adaptateur.
#[derive(Deserialize, Default)]
pub struct Connus {
    #[serde(default)]
    pub dossier: Option<Partie>,
    #[serde(default)]
    pub tiers: Vec<Tiers>,
    /// Les formes juridiques (« SARL », « SA »…) que la comparaison des raisons
    /// sociales ignore : des mots du catalogue, fournis en entrée, jamais en dur.
    #[serde(default)]
    pub formes_juridiques: Vec<String>,
    /// Le sens de la pièce DÉCLARÉ par la personne (« achat », « vente ») : à la capture,
    /// ou corrigé après la lecture. Il place le dossier (client d'un achat, émetteur d'une
    /// vente) ; l'autre matricule est le tiers. Les indices de la pièce, unanimes contre
    /// lui, le font signaler — jamais recopier.
    #[serde(default)]
    pub sens: Option<String>,
    /// La devise du dossier : celle d'une pièce qui n'en imprime aucune.
    #[serde(default)]
    pub devise: Option<String>,
}

impl Connus {
    /// La donnée du dossier qu'un concept nomme (`ref.concepts.defaut_du_dossier`).
    pub fn defaut(&self, donnee: &str) -> Option<&str> {
        match donnee {
            "devise" => self.devise.as_deref(),
            _ => None,
        }
    }
}

#[derive(Deserialize, Clone)]
pub struct Partie {
    pub matricule: String,
    #[serde(default)]
    pub raison_sociale: Option<String>,
}

#[derive(Deserialize, Clone)]
pub struct Tiers {
    pub code: String,
    pub matricule: String,
    #[serde(default)]
    pub raison_sociale: Option<String>,
}

#[derive(Deserialize, Clone)]
pub struct Jeton {
    pub page: u32,
    pub ordinal: u32,
    #[serde(default)]
    pub texte: String,
    #[serde(default)]
    pub x0: f64,
    #[serde(default)]
    pub y0: f64,
    #[serde(default)]
    pub x1: f64,
    #[serde(default)]
    pub y1: f64,
    /// Lectures du treillis, en unités mineures. Le moteur ne relit jamais le texte.
    #[serde(default)]
    pub montants: Vec<Lecture>,
    /// La confiance de l'OCR dans ce jeton (0..1) ; absente, il est exact (couche de
    /// texte d'un PDF).
    #[serde(default)]
    pub confiance: Option<f64>,
    /// Le jeton porte un mot que l'OCR a pu mal lire (le lexique de l'adaptateur le dit).
    #[serde(default)]
    pub douteux: bool,
    /// La probabilité du caractère le MOINS sûr du mot (0..1), quand le lecteur la donne :
    /// la confiance d'une ligne en est la moyenne, où un mot sous une tache se noie.
    #[serde(default)]
    pub faible: Option<f64>,
    /// La plus forte probabilité d'une lettre que la lecture n'a pas émise entre deux
    /// caractères du mot (une lettre perdue : « Claver » pour « Clavier »).
    #[serde(default)]
    pub manque: Option<f64>,
    /// Relu seul, dans sa boîte agrandie, et lu pareil avec assurance (l'adaptateur,
    /// `relecture.ts`) : il n'est pas incertain.
    #[serde(default)]
    pub relu: bool,
    /// Date ISO rendue par `normalizeDate`, ou `null`.
    #[serde(default)]
    pub date: Option<String>,
    /// Une date imprimée SANS année (« 03-12 »), rendue `MM-JJ` par l'adaptateur quand la
    /// convention du pack l'admet (`ref.conventions_de_date.jours_mois_sans_annee`). Son année
    /// vient d'ailleurs sur la pièce (le relevé : la date de valeur de la ligne, la période),
    /// jamais du jour où on lit.
    #[serde(default)]
    pub jour_mois: Option<String>,
    /// Quand la date s'écrit sur plusieurs jetons d'une rangée (« 13 mai 2026 ») : l'ordinal
    /// du dernier. La date est portée par le premier ; la citation couvre toute la plage.
    #[serde(default)]
    pub date_fin: Option<u32>,
    /// Les identifiants que le lecteur du pack lit dans ce jeton (jusqu'au jeton `fin`) :
    /// la valeur normalisée, sous le code de son format. Le moteur ne relit pas le texte.
    #[serde(default)]
    pub identifiants: Vec<IdentifiantLu>,
    /// Le montant écrit en toutes lettres qui commence à ce jeton, lu par l'adaptateur dans
    /// la devise de la pièce (unités mineures), jusqu'au jeton `fin`.
    #[serde(default)]
    pub lettres: Option<LettresLues>,
    /// Pour un jeton chiffré sans espace dont la partie entière a au moins 4 chiffres : ses
    /// coupes possibles en deux cases collées, lues par le lecteur de production. Le moteur
    /// ne fait que choisir une coupe fournie ; il ne relit jamais le texte.
    #[serde(default)]
    pub decoupes: Vec<Decoupe>,
    /// Le jeton d'origine d'un morceau, posé par la passe d'ombre de la découpe multiple
    /// (Lot 3), qui lit les `segments` de l'adaptateur : deux morceaux d'un même jeton ne
    /// sont pas deux appuis indépendants.
    #[serde(default)]
    pub origine: Option<u32>,
    /// L'ordinal du jeton dans le plan, posé par la passe d'ombre de la découpe multiple, qui
    /// renumérote les jetons (× `PAS_DES_MORCEAUX`) : un écart d'ordinaux (« une autre ligne
    /// de la page ») se mesure sur le plan, jamais sur la renumérotation (`Jeton::rang_du_plan`).
    #[serde(default)]
    pub rang: Option<u32>,
}

impl Jeton {
    /// L'ordinal du jeton dans le plan imprimé : `rang` dans la passe d'ombre de la découpe,
    /// l'ordinal sinon.
    pub fn rang_du_plan(&self) -> u32 {
        self.rang.unwrap_or(self.ordinal)
    }
}

impl Entree {
    /// Ce que l'entrée garde des lectures substituées (`Lecture::substituee`) : celles des
    /// jetons incertains seulement, et jamais fortes. Un jeton lu avec assurance n'offre pas
    /// d'autre chiffre que le sien.
    pub fn retenir_les_substitutions(&mut self) {
        let pack = &self.pack;
        for j in self.jetons.iter_mut() {
            if j.incertain(pack) {
                for l in j.montants.iter_mut().filter(|l| l.substituee) {
                    l.forte = false;
                }
            } else {
                j.montants.retain(|l| !l.substituee);
            }
        }
    }
}

/// Le texte de jetons qui se suivent, séparés d'un blanc ; deux morceaux d'un même jeton
/// collé (découpe multiple, Lot 3) se rejoignent sans blanc : « Vis 6x40 » reste écrit comme
/// la pièce l'imprime.
pub fn texte_joint<'a>(jetons: impl IntoIterator<Item = &'a Jeton>) -> String {
    let mut texte = String::new();
    let mut precedent: Option<Option<u32>> = None;
    for j in jetons {
        if let Some(origine) = precedent {
            if origine.is_none() || origine != j.origine {
                texte.push(' ');
            }
        }
        texte.push_str(j.texte.trim());
        precedent = Some(j.origine);
    }
    texte
}

impl Jeton {
    /// Un texte qu'aucun calcul ne prouve (une désignation, un nom) ne se rend pas lu par ce
    /// jeton : un mot que le lexique de l'adaptateur dit douteux, une ligne lue sous la
    /// confiance du texte, ou un caractère du mot lu sous la confiance du caractère.
    pub fn incertain(&self, pack: &Pack) -> bool {
        // relu seul, agrandi, et lu pareil avec assurance : deux lectures qui s'accordent
        if self.relu && !self.douteux {
            return false;
        }
        self.douteux
            || pack
                .confiance_du_texte
                .is_some_and(|s| self.confiance.is_some_and(|c| c < s))
            || pack
                .confiance_du_caractere
                .is_some_and(|s| self.faible.is_some_and(|f| f < s))
            || pack
                .manque_du_caractere
                .is_some_and(|s| s > 0.0 && self.manque.is_some_and(|m| m > s))
    }
}

/// Un identifiant lu par l'adaptateur (`normaliserMatricule`, forme du pack).
#[derive(Deserialize, Clone)]
pub struct IdentifiantLu {
    pub format: String,
    pub valeur: String,
    pub fin: u32,
}

/// Un montant en toutes lettres lu par l'adaptateur, en unités mineures.
#[derive(Deserialize, Clone, Copy)]
pub struct LettresLues {
    pub v: i64,
    pub fin: u32,
}

/// Une coupe d'un jeton : `coupe` caractères à gauche lus comme un entier (en unités
/// mineures), le reste lu comme un montant.
#[derive(Deserialize, Clone)]
pub struct Decoupe {
    pub coupe: usize,
    pub gauche: i64,
    #[serde(default)]
    pub droite: Vec<Lecture>,
}

#[derive(Deserialize, Clone, Copy)]
pub struct Lecture {
    pub v: i64,
    pub forte: bool,
    /// Une lecture obtenue en SUBSTITUANT un chiffre confondu par l'OCR (« 1 » ↔ « 7 »,
    /// diagnostic du 8 novembre 2026 : la faute de lecture la plus fréquente). L'adaptateur
    /// la propose pour tout jeton qui s'y prête ; le moteur ne la retient que si le jeton
    /// est INCERTAIN au sens du pack (`Jeton::incertain`), et toujours faible : c'est
    /// l'arithmétique de la pièce qui la choisit, jamais la lecture seule.
    #[serde(default)]
    pub substituee: bool,
}

#[derive(Deserialize)]
pub struct Grille {
    pub champs: Vec<Champ>,
    #[serde(default)]
    pub preuves: Vec<Preuve>,
    /// Les titres imprimés de la pièce (« FACTURE DE VENTE »), du référentiel : un numéro
    /// imprimé juste après le titre, sans libellé, se lit par lui.
    #[serde(default)]
    pub titres: Vec<String>,
}

#[derive(Deserialize)]
pub struct Champ {
    pub code: String,
    #[serde(rename = "type")]
    pub genre: String,
    #[serde(default)]
    pub reperes_fr: Vec<String>,
    #[serde(default)]
    pub reperes_ar: Vec<String>,
    #[serde(default)]
    pub format_code: Option<String>,
    /// La famille d'experts du concept du champ (`ref.concepts.expert`).
    #[serde(default)]
    pub expert: Option<String>,
    /// La parcelle de la grille où le champ s'imprime.
    #[serde(default)]
    pub parcelle: Option<String>,
    /// La partie que le champ décrit (`ref.grille_champs.role`), s'il en décrit une.
    #[serde(default)]
    pub role: Option<String>,
    /// Le champ appartient à une parcelle répétée (une occurrence par ligne) : il ne se lit
    /// pas comme un champ unique de la pièce.
    #[serde(default)]
    pub repetee: bool,
    /// La marque qu'un champ de présence attend (« cachet », `ref.grille_champs.marque`).
    #[serde(default)]
    pub marque: Option<String>,
    /// Ce que la valeur lue doit contenir pour être affirmée (`ref.grille_champs.forme_attendue`) ;
    /// sinon le champ garde sa lecture, à vérifier.
    #[serde(default)]
    pub forme_attendue: Option<String>,
    /// Le domaine d'un champ « liste » : chaque code et ses formes imprimables (le libellé du
    /// code dans les trois langues, ses marques). Présent, le champ ne se lit qu'en un code.
    #[serde(default)]
    pub valeurs: Vec<ValeurDuDomaine>,
    /// La donnée du dossier qui vaut quand la pièce n'imprime rien
    /// (`ref.concepts.defaut_du_dossier` : `devise`).
    #[serde(default)]
    pub defaut_du_dossier: Option<String>,
}

#[derive(Deserialize, Clone)]
pub struct ValeurDuDomaine {
    pub code: String,
    #[serde(default)]
    pub formes: Vec<String>,
}

#[derive(Deserialize)]
pub struct Preuve {
    pub code: String,
    #[serde(default)]
    pub expression: Option<serde_json::Value>,
    #[serde(default)]
    pub statut: Option<String>,
    /// La preuve ne prouve qu'un NOYAU de la pièce (`ref.grille_preuves.partielle`) : jamais le
    /// net à payer, que l'adaptateur laisse signalé.
    #[serde(default)]
    pub partielle: bool,
}

/// La lettre attendue : `alphabet[(Σ poids[i] × chiffre[i]) mod modulo]`.
#[derive(Deserialize, Clone, Debug)]
pub struct Controle {
    pub poids: Vec<u32>,
    pub modulo: u32,
    pub alphabet: String,
    /// Les glyphes qui se confondent avec un chiffre, `(chiffre, glyphe)` : une seule table,
    /// en base (`ref.glyphes_confondus`), que lisent aussi le Socle et l'écran. Une lettre de
    /// contrôle lue comme un chiffre de même dessin ne se répare que par elle. Pas de défaut :
    /// une règle de contrôle arrive avec ses glyphes, ou elle ne se lit pas.
    pub glyphes_confondus: Vec<(char, char)>,
}

impl Controle {
    /// La lettre de contrôle d'un noyau de chiffres, s'il a la longueur des poids.
    pub fn lettre(&self, chiffres: &str) -> Option<char> {
        let d: Vec<u32> = chiffres
            .chars()
            .map(|c| c.to_digit(10))
            .collect::<Option<_>>()?;
        if d.len() != self.poids.len() || self.modulo == 0 {
            return None;
        }
        let somme: u32 = d.iter().zip(&self.poids).map(|(c, p)| c * p).sum();
        self.alphabet.chars().nth((somme % self.modulo) as usize)
    }

    /// La forme de comparaison d'un identifiant : imprimé sans sa lettre (le noyau de
    /// chiffres suivi d'un séparateur ou de rien), la lettre calculée s'insère après le
    /// noyau ; sinon il est rendu tel quel.
    pub fn complete(&self, v: &str) -> String {
        let n = self.poids.len();
        let noyau: String = v.chars().take(n).collect();
        let reste: String = v.chars().skip(n).collect();
        let sans_lettre =
            noyau.chars().count() == n && !reste.starts_with(|c: char| c.is_alphanumeric());
        match (sans_lettre, self.lettre(&noyau)) {
            (true, Some(l)) => format!("{noyau}{l}{reste}"),
            _ => v.to_string(),
        }
    }
}

#[derive(Deserialize)]
pub struct Pack {
    pub decimales: u32,
    pub tolerance: i64,
    #[serde(default)]
    pub baremes: HashMap<String, Vec<TauxBareme>>,
    #[serde(default)]
    pub charges: Vec<ChargePack>,
    #[serde(default)]
    pub formats: HashMap<String, String>,
    /// La FORME d'un identifiant, plus large que son motif (`pattern_apparent`), par code de
    /// format : un texte qui l'a sans tenir le motif est un identifiant INVALIDE, qui désigne
    /// sa partie sans jamais se prouver.
    #[serde(default)]
    pub apparences: HashMap<String, String>,
    /// La règle de la lettre de contrôle d'un format (`ref.identifiant_controles`), par
    /// code de format : un identifiant imprimé SANS sa lettre se compare par la lettre
    /// calculée. Absente, il ne se compare qu'à l'identique.
    #[serde(default)]
    pub controles: HashMap<String, Controle>,
    /// La confiance de lecture au-dessous de laquelle un TEXTE qu'aucun calcul ne prouve
    /// (une désignation) n'est pas rendu (`lecture.confiance_du_texte`) ; absente, tout
    /// texte lu est rendu.
    #[serde(default)]
    pub confiance_du_texte: Option<f64>,
    /// La probabilité au-dessous de laquelle le caractère le moins sûr d'un mot (`faible`)
    /// rend ce mot incertain (`lecture.confiance_du_caractere`) ; absente, rien n'est lu
    /// au caractère.
    #[serde(default)]
    pub confiance_du_caractere: Option<f64>,
    /// Au-dessus de ce manque (`manque`), une lettre a pu se perdre dans le mot : il est
    /// incertain (`lecture.manque_du_caractere`) ; absent, rien ne se lit au manque.
    #[serde(default)]
    pub manque_du_caractere: Option<f64>,
    /// Les taux nuls de chaque barème (`EXO`, `EXPORT`), par leur code. Ils ne sont pas dans
    /// `baremes` : un zéro imprimé fermerait n'importe quelle instance « 0 % ». Ils ne servent
    /// qu'à NOMMER la part exonérée d'une exonération partielle prouvée par les lignes.
    #[serde(default)]
    pub taux_nuls: HashMap<String, Vec<String>>,
    /// Le lexique des lignes d'articles (`ref.lexique_des_lignes`, Lot 2 du 14 décembre
    /// 2026) : ce que le moteur reconnaît d'écrit sur une rangée. Absent : la preuve `lignes`
    /// n'est pas évaluée (aucune valeur de repli dans le moteur).
    #[serde(default)]
    pub lexique_des_lignes: Option<LexiqueDesLignes>,
}

/// Le lexique des lignes, par genre (`ref.lexique_des_lignes.genre`).
#[derive(Deserialize, Clone, Default)]
pub struct LexiqueDesLignes {
    /// Le motif d'un pourcentage écrit (« 19% », « (10%) ») : groupes `e` (entier), `d`
    /// (décimales) ou `e2` (« %7 »).
    #[serde(default)]
    pub motif_pourcentage: Option<String>,
    /// Les marques d'un pourcentage (« % »), sur le jeton ou en tête du suivant.
    #[serde(default)]
    pub marques_pourcentage: Vec<String>,
    /// Ce qui ouvre et ferme l'annotation d'une remise dans une désignation (« ( », « ) »).
    #[serde(default)]
    pub annotations_ouvrantes: Vec<String>,
    #[serde(default)]
    pub annotations_fermantes: Vec<String>,
    /// Les mots d'une seule lettre qu'une désignation porte légitimement.
    #[serde(default)]
    pub mots_d_une_lettre: Vec<String>,
    /// Les signes posés entre la quantité et le prix (« 2 x 3,500 ») : un jeton qui n'est
    /// que l'un d'eux n'est pas une désignation (Lot 2b).
    #[serde(default)]
    pub operateurs_produit: Vec<String>,
    /// Ce qui précède le taux d'une ligne (« T19% ») : retiré, le reste se lit au motif du
    /// pourcentage, comme taux seulement, jamais comme remise (Lot 2b).
    #[serde(default)]
    pub prefixes_taux: Vec<String>,
}

#[derive(Deserialize, Clone)]
pub struct TauxBareme {
    pub code: String,
    pub ppm: i64,
}

#[derive(Deserialize, Clone)]
pub struct ChargePack {
    pub code: String,
    /// Le montant standard (`ref.fiscal_charges`). Gardé pour compatibilité : il compte
    /// parmi les montants admis.
    #[serde(default)]
    pub montant_fixe: Option<i64>,
    /// Tout montant que le pack admet pour cette charge au jour de la pièce : le standard et
    /// les tranches de son barème, toutes catégories (`ref.baremes_des_droits`). Le lecteur
    /// ne juge pas la conformité — le Socle le fait ensuite : il reconnaît un montant admis.
    #[serde(default)]
    pub montants_admis: Vec<i64>,
    #[serde(default)]
    pub taux_ppm: Option<i64>,
    #[serde(default)]
    pub assiette_tva: bool,
}

/// Les essais en mode ombre : chacun, allumé, ne change jamais la décision active.
#[derive(Deserialize, Clone, Default)]
pub struct Ombre {
    /// La découpe multiple (`lecture.ombre_decoupe_multiple`, Lot 3) : allumée, le moteur
    /// rejoue la pièce avec les morceaux des jetons collés (`Jeton::segments`).
    #[serde(default)]
    pub decoupe_multiple: bool,
    /// Le lexique des lignes de la passe d'ombre (`lecture.ombre_lexique_des_lignes`, Lot 2b) :
    /// l'actif et les formes en mode ombre. Présent, le moteur rejoue la pièce avec lui.
    #[serde(default)]
    pub lexique_des_lignes: Option<LexiqueDesLignes>,
    /// Les rangées candidates (`lecture.ombre_rangees_candidates`, Lot 4) : allumées, le
    /// moteur rejoue la pièce où une rangée sans ligne se rattache à sa voisine.
    #[serde(default)]
    pub rangees_candidates: bool,
    /// Les taux implicites (`lecture.ombre_taux_implicites`, Lot 5) : allumés, le moteur
    /// rejoue la pièce où une ligne sans taux imprimé reçoit le taux que ses montants lus
    /// imposent seuls (`lignes::deduire_les_taux`).
    #[serde(default)]
    pub taux_implicites: bool,
    /// La réconciliation globale (`lecture.ombre_reconciliation_globale`, Lot 6) : allumée,
    /// le moteur rejoue la pièce que ses lignes lues attendent de voir fermer, avec leur
    /// somme pour total HT (`lib.rs`, `passe_d_ombre_de_la_reconciliation`).
    #[serde(default)]
    pub reconciliation_globale: bool,
    /// Le sudoku complexe (`lecture.ombre_sudoku_complexe`, Lot 7) : allumé, le moteur rejoue
    /// la pièce dont les lignes lues attendent leur total, avec pour total HT net leur somme
    /// moins la remise globale qu'elles lisent, et les taxes annexes proportionnelles cherchées
    /// même sans libellé (`lib.rs`, `passe_d_ombre_du_sudoku_complexe`).
    #[serde(default)]
    pub sudoku_complexe: bool,
}
