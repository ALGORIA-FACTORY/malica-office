//! Le relevé bancaire, quelle que soit la banque : sa structure en deux dimensions et sa
//! fermeture arithmétique.
//!
//! Décision du dirigeant (19 décembre 2026, PR R1) : la lecture d'un relevé ne suit plus une
//! mise en page. Tout ce qui dépend d'une banque, d'une langue ou d'un usage arrive en entrée,
//! lu en base (R4) :
//!
//! - les COLONNES se trouvent par les repères des champs de la ligne (`reperes_fr`, où vit
//!   aussi l'anglais, et `reperes_ar`), à chaque page, sur un en-tête d'une ou deux rangées
//!   (« Mouvements » au-dessus de « Débit مدين | Crédit دائن ») : une, deux ou trois colonnes
//!   de montants (signée ; débit et crédit ; débit, crédit et solde) ;
//! - le SENS d'un montant vient de sa colonne, d'un signe, ou d'une forme du domaine du sens
//!   (`sens_bancaire` : « CR », « Créditeur », « دائن »…) ; deux indices contraires : aucun
//!   sens. Un sens que rien n'imprime ne se devine : seule la fermeture le fixe, et seulement
//!   si elle n'en admet qu'un ;
//! - les ANCRES (soldes, totaux, reports) se reconnaissent par les repères de leurs champs et
//!   ne deviennent jamais un libellé ; un repère commun à plusieurs soldes (« Solde au ») se
//!   range par sa place : avant le premier mouvement, l'ancien solde ; après le dernier, le
//!   nouveau ; entre deux pages, un report ;
//! - la NATURE d'une opération vient des formes du domaine `nature_operation_bancaire`
//!   (« VIR », « PRLV », « TPE », « T.V.A », « تحويل »…), la plus longue en mots entiers.
//!
//! Les preuves jouées sont celles que la grille traduit (`op: releve`), et elles seules :
//! fermeture (P01), totaux (P02), solde progressif (P03), reports de page (P04), période
//! (P07), un seul sens par ligne (P12, qui porte aussi la structure de la ligne) et TVA des
//! frais (P14). Un relevé n'est « prouvé » que s'il se ferme de bout en bout, une seule
//! lecture des sens le fermant, et que toutes ses pages ont été lues. Un champ de texte n'est
//! jamais « prouvé » : il est lu (« conforme »).
//!
//! Le moteur ne relit aucun montant : il prend la lecture forte du jeton (`montants`). Il lit
//! des MOTS (repères, formes) et des SIGNES (« − »), comme le reste du moteur.

use crate::entree::{Champ, Grille, Jeton, Pack};
use crate::reperes::normaliser;
use crate::RefJeton;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashMap};

/// Le plus de sens inconnus (un ancien solde sans sens, des montants d'une colonne non
/// signée) que la fermeture essaie : 2^12 suites. Au-delà, aucun sens ne se déduit.
const PLAFOND_DES_SENS: usize = 12;

/// Deux rangées d'un même en-tête sont à moins de tant de hauteurs de rangée.
const HAUTEURS_D_UN_EN_TETE: f64 = 2.5;

/// Une rangée de texte sous une ligne datée en est le complément si elle la suit à moins de
/// tant de hauteurs de rangée.
const HAUTEURS_D_UN_COMPLEMENT: f64 = 2.0;
/// Le plus long code d'opération imprimé en tête de ligne, en signes.
const CODE_D_OPERATION_MAX: usize = 6;

/// Une gouttière entre deux sous-colonnes du libellé vaut au moins tant de hauteurs de jeton.
const HAUTEURS_D_UNE_GOUTTIERE: f64 = 1.5;

/// Un montant aligné sur le bord de sa colonne déborde son en-tête : la première (ou la
/// dernière) colonne s'ouvre de tant de fois la plus large lecture du corps.
const DEBORD_D_UN_MONTANT: f64 = 1.25;

/// Les mots d'une enseigne sont espacés de moins de tant de hauteurs de rangée.
const HAUTEURS_ENTRE_LES_MOTS_D_UNE_ENSEIGNE: f64 = 2.0;

/// L'étiquette d'une date du cartouche est au plus tant de rangées au-dessus d'elle.
const RANGEES_D_UNE_ETIQUETTE: usize = 3;

/// Une référence imprimée (n° de chèque, de terminal, d'ordre) : au moins tant de caractères.
const LONGUEUR_D_UNE_REFERENCE: usize = 6;
/// Au-delà de tant de fois le plus grand pas entre deux mouvements, une rangée sans rien
/// dessous est du pied de la page, plus du tableau.
const PAS_D_UN_PIED_DE_PAGE: f64 = 2.0;

/// L'opération des preuves de la grille que ce solveur joue, et lui seul.
pub(crate) const OP: &str = "releve";

/* =============================================================== L'ENTRÉE ==== */

#[derive(Deserialize)]
pub struct EntreeReleve {
    pub jetons: Vec<Jeton>,
    pub grille: Grille,
    pub pack: Pack,
    /// Des pages de la pièce n'ont pas été lues (`lecture.pages_max`) : rien n'y est prouvé.
    #[serde(default)]
    pub tronque: bool,
    /// La période imprimée, quand l'en-tête l'a lue (ISO) : elle date les jours sans année et
    /// borne les opérations (P07).
    #[serde(default)]
    pub periode: Option<Periode>,
    /// Les natures d'opération du pack (`ref.natures_operations_bancaires`).
    #[serde(default)]
    pub natures: Vec<NatureDuPack>,
    /// Les banques du pack par leur code (`ref.banques`).
    #[serde(default)]
    pub banques: Vec<BanqueDuPack>,
    /// Les mots qui disent une banque dans une enseigne (`mot_de_banque`).
    #[serde(default)]
    pub mots_de_banque: Vec<String>,
}

#[derive(Deserialize, Clone)]
pub struct Periode {
    #[serde(default)]
    pub debut: Option<String>,
    #[serde(default)]
    pub fin: Option<String>,
}

#[derive(Deserialize, Clone)]
pub struct NatureDuPack {
    pub code: String,
    pub soumise_a_tva: bool,
    /// Un nombre court derrière cette nature est la fin du numéro de la carte.
    #[serde(default)]
    pub chiffres_de_carte: bool,
}

#[derive(Deserialize, Clone)]
pub struct BanqueDuPack {
    pub code: String,
    pub nom: String,
    #[serde(default)]
    pub enseignes: Vec<String>,
}

/* =============================================================== LA SORTIE === */

#[derive(Serialize, Clone, Debug)]
pub struct ValeurReleve {
    pub valeur: String,
    pub refs: Vec<RefJeton>,
    /// `prouve` (fermé par une équation), `conforme` (lu), `deduit` (tiré d'une table par un
    /// identifiant lu), `signale` (lu, mais une équation le contredit).
    pub statut: String,
}

#[derive(Serialize, Default)]
pub struct SortieReleve {
    /// `prouve` : le relevé se ferme ; `signale` : une équation casse ; `absent` : rien à fermer.
    pub statut: String,
    pub champs: BTreeMap<String, ValeurReleve>,
    pub lignes: Vec<BTreeMap<String, ValeurReleve>>,
    /// Chaque preuve jouée : `ferme` ou `casse`.
    pub preuves: BTreeMap<String, String>,
    /// Les rangs (à partir de 0) des lignes dont le solde ne se déduit pas du précédent.
    pub ecarts: Vec<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub raison: Option<String>,
    /// Les jetons à relire en grand (R2) d'un relevé qui ne se ferme pas : ceux de son en-tête
    /// qui ne nomment aucune colonne (« Date | Libellé | Debr | Crédt | Solde »), celui de
    /// l'en-tête reconnu ou, sans en-tête, de l'en-tête probable. L'appelant les relit seuls, et
    /// ne garde la relecture que si le relevé s'en trouve mieux fermé.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub a_relire: Vec<RefJeton>,
}

impl std::fmt::Debug for RefJeton {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}.{}", self.page, self.ordinal)
    }
}

/* ========================================================= LA STRUCTURE ===== */

/// Ce que la grille dit du relevé : quel champ porte quelle cellule (P12) et quelles règles
/// se jouent.
struct Structure {
    lignes: HashMap<String, String>,
    soldes: HashMap<String, String>,
    totaux: HashMap<String, String>,
    periode: HashMap<String, String>,
    en_tete: HashMap<String, String>,
    /// règle → code de la preuve
    regles: HashMap<String, String>,
    tva: Option<(String, String)>,
}

fn carte(v: &serde_json::Value, cle: &str) -> HashMap<String, String> {
    v.get(cle)
        .and_then(|m| m.as_object())
        .map(|m| {
            m.iter()
                .filter_map(|(k, x)| x.as_str().map(|s| (k.clone(), s.to_string())))
                .collect()
        })
        .unwrap_or_default()
}

fn structure(grille: &Grille) -> Option<Structure> {
    let mut s = Structure {
        lignes: HashMap::new(),
        soldes: HashMap::new(),
        totaux: HashMap::new(),
        periode: HashMap::new(),
        en_tete: HashMap::new(),
        regles: HashMap::new(),
        tva: None,
    };
    for p in &grille.preuves {
        if p.statut.as_deref() == Some("a_traduire") {
            continue;
        }
        let Some(e) = p.expression.as_ref() else {
            continue;
        };
        if e.get("op").and_then(|x| x.as_str()) != Some(OP) {
            continue;
        }
        let Some(regle) = e.get("regle").and_then(|x| x.as_str()) else {
            continue;
        };
        s.regles.insert(regle.to_string(), p.code.clone());
        if regle == "un_seul_sens" {
            s.lignes = carte(e, "lignes");
            s.soldes = carte(e, "soldes");
            s.totaux = carte(e, "totaux");
            s.periode = carte(e, "periode");
            s.en_tete = carte(e, "en_tete");
        }
        if regle == "tva_des_frais" {
            if let (Some(b), Some(n)) = (
                e.get("bareme").and_then(|x| x.as_str()),
                e.get("nature_tva").and_then(|x| x.as_str()),
            ) {
                s.tva = Some((b.to_string(), n.to_string()));
            }
        }
    }
    (!s.lignes.is_empty()).then_some(s)
}

/* ============================================================== LES MOTS ===== */

/// La clé d'un mot : normalisé (casse, accents, proclitiques arabes), sans ponctuation.
/// « T.V.A » est « tva », « VIR.ORDON » est « virordon ».
fn cle(s: &str) -> String {
    normaliser(s)
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect()
}

/// Une forme par sa clé. Un signe imprimé (« + », « − ») se lit contre le montant
/// (`signe_imprime`), pas comme un mot.
#[derive(Clone)]
struct Forme {
    cle: String,
}

fn forme(s: &str) -> Option<Forme> {
    let k = cle(s);
    (!k.is_empty()).then_some(Forme { cle: k })
}

/// La plus longue forme qui se lit en mots entiers à partir du jeton `i` de la rangée : rend
/// (le rang de la forme, le jeton qui suit). Une forme collée devant des chiffres (« TPE5672… »)
/// se lit aussi, quand `prefixe` le permet.
fn lire_une_forme(
    rangee: &[&Jeton],
    i: usize,
    formes: &[Forme],
    prefixe: bool,
) -> Option<(usize, usize)> {
    let mut meilleur: Option<(usize, usize, usize)> = None; // (forme, fin, longueur)
    let mut acc = String::new();
    // Les mots d'une forme écrite de droite à gauche se suivent, rangés par x, à rebours.
    let mut rebours = String::new();
    for j in i..rangee.len() {
        let mot = cle(&rangee[j].texte);
        acc.push_str(&mot);
        rebours.insert_str(0, &mot);
        if acc.is_empty() {
            break;
        }
        for (k, f) in formes.iter().enumerate() {
            if f.cle.is_empty() {
                continue;
            }
            let entier = acc == f.cle || (j > i && rebours == f.cle && de_droite_a_gauche(&f.cle));
            let colle = prefixe
                && j == i
                && acc.len() > f.cle.len()
                && acc.starts_with(&f.cle)
                && acc[f.cle.len()..].chars().all(|c| c.is_ascii_digit());
            if (entier || colle) && meilleur.is_none_or(|(_, _, l)| f.cle.len() > l) {
                meilleur = Some((k, j + 1, f.cle.len()));
            }
        }
        if !formes.iter().any(|f| {
            !f.cle.is_empty()
                && (f.cle.starts_with(&acc)
                    || (de_droite_a_gauche(&f.cle) && f.cle.ends_with(&rebours)))
        }) {
            break;
        }
    }
    meilleur.map(|(k, fin, _)| (k, fin))
}

/// Une clé écrite de droite à gauche : elle porte une lettre arabe.
fn de_droite_a_gauche(cle: &str) -> bool {
    cle.chars().any(|c| matches!(c, '\u{0600}'..='\u{06FF}'))
}

/* ============================================================== LA PAGE ====== */

#[derive(Clone)]
struct Rangee<'a> {
    page: u32,
    y: f64,
    h: f64,
    jetons: Vec<&'a Jeton>,
}

/// Les rangées d'une pièce, page par page, de haut en bas : des jetons dont les centres
/// verticaux sont à moins d'une demi-hauteur du centre de leur rangée (21 décembre 2026).
///
/// Le centre d'une rangée est la moyenne de ses jetons latins (et chiffres), sa hauteur la
/// plus grande des leurs ; un jeton rejoint la rangée la plus proche qui l'admet. Les jetons
/// arabes se rangent ensuite, sans déplacer la rangée qu'ils rejoignent : leurs boîtes sont
/// plus hautes (points, hampes), et sur une pièce bilingue l'étiquette arabe est souvent
/// posée juste au-dessus de la française (« الرصيد » sur « SOLDE ») ; rangés d'abord, ils
/// faisaient un pont entre deux lignes et coupaient « SOLDE | CRÉDITEUR 17 367,916 » sur une
/// photo dont le pied se courbe.
fn rangees(jetons: &[Jeton]) -> Vec<Rangee<'_>> {
    let arabe = |j: &Jeton| de_droite_a_gauche(&j.texte);
    let mut tries: Vec<&Jeton> = jetons.iter().collect();
    tries.sort_by(|a, b| {
        a.page
            .cmp(&b.page)
            .then(arabe(a).cmp(&arabe(b)))
            .then((a.y0 + a.y1).total_cmp(&(b.y0 + b.y1)))
            .then(a.x0.total_cmp(&b.x0))
    });
    // (rangée, somme des centres latins, nombre de jetons latins)
    let mut out: Vec<(Rangee, f64, usize)> = Vec::new();
    for t in tries {
        let y = (t.y0 + t.y1) / 2.0;
        let h = (t.y1 - t.y0).max(1e-6);
        let latin = !arabe(t);
        let proche = out
            .iter_mut()
            .filter(|(r, _, _)| r.page == t.page && (r.y - y).abs() <= r.h.min(h) / 2.0)
            .min_by(|a, b| (a.0.y - y).abs().total_cmp(&(b.0.y - y).abs()));
        if let Some((r, somme, n)) = proche {
            r.jetons.push(t);
            if latin {
                *somme += y;
                *n += 1;
                r.y = *somme / *n as f64;
                r.h = r.h.max(h);
            }
            continue;
        }
        out.push((
            Rangee {
                page: t.page,
                y,
                h,
                jetons: vec![t],
            },
            if latin { y } else { 0.0 },
            latin as usize,
        ));
    }
    let mut out: Vec<Rangee> = out.into_iter().map(|(r, _, _)| r).collect();
    out.sort_by(|a, b| a.page.cmp(&b.page).then(a.y.total_cmp(&b.y)));
    for r in out.iter_mut() {
        r.jetons.sort_by(|a, b| a.x0.total_cmp(&b.x0));
    }
    out
}

/// La lecture forte, unique, d'un jeton (unités mineures).
fn montant(j: &Jeton) -> Option<i64> {
    let fortes: BTreeSet<i64> = j.montants.iter().filter(|m| m.forte).map(|m| m.v).collect();
    (fortes.len() == 1).then(|| *fortes.iter().next().unwrap())
}

/// Le signe imprimé contre un montant : un moins devant ou derrière ses chiffres.
fn signe_imprime(j: &Jeton) -> Option<i8> {
    let t = j.texte.trim();
    let moins = |c: char| matches!(c, '-' | '−' | '–');
    if t.starts_with(moins) || t.ends_with(moins) {
        return Some(-1);
    }
    if t.starts_with('+') {
        return Some(1);
    }
    None
}

fn est_une_date(j: &Jeton) -> bool {
    j.date.is_some() || j.jour_mois.is_some()
}

/* ============================================================ LES COLONNES === */

/// Les rôles d'une cellule de ligne qu'un en-tête nomme.
const ROLES_DES_COLONNES: [&str; 7] = [
    "date_operation",
    "date_valeur",
    "libelle",
    "debit",
    "credit",
    "montant",
    "solde",
];
const ROLES_DES_MONTANTS: [&str; 4] = ["debit", "credit", "montant", "solde"];

#[derive(Clone, Debug)]
struct Colonne {
    role: String,
    x0: f64,
    x1: f64,
}

impl Colonne {
    fn centre(&self) -> f64 {
        (self.x0 + self.x1) / 2.0
    }
}

#[derive(Clone, Debug, Default)]
struct Colonnes {
    toutes: Vec<Colonne>,
    /// Les colonnes de montants, de gauche à droite, avec leurs bornes `[gauche, droite)`.
    montants: Vec<(Colonne, f64, f64)>,
    /// Le bas de l'en-tête (y) sur sa page.
    bas: f64,
    haut: f64,
}

impl Colonnes {
    fn de(&self, role: &str) -> Option<&Colonne> {
        self.toutes.iter().find(|c| c.role == role)
    }

    /// La colonne de montant d'un jeton, par son centre.
    fn montant_de(&self, j: &Jeton) -> Option<&str> {
        let x = (j.x0 + j.x1) / 2.0;
        self.montants
            .iter()
            .find(|(_, g, d)| x >= *g && x < *d)
            .map(|(c, _, _)| c.role.as_str())
    }

    /// Un jeton hors de la plage des colonnes de montants : un mot du libellé, une date.
    fn hors_des_montants(&self, j: &Jeton) -> bool {
        let x = (j.x0 + j.x1) / 2.0;
        match (self.montants.first(), self.montants.last()) {
            (Some(a), Some(b)) => x < a.1 || x >= b.2,
            _ => true,
        }
    }
}

struct Lexique {
    /// Les formes de chaque rôle de colonne.
    colonnes: Vec<(String, Vec<Forme>)>,
    /// Les formes des ancres : rôle d'ancre → formes.
    ancres: Vec<(String, Vec<Forme>)>,
    sens: Vec<(i8, Forme)>,
    natures: Vec<(String, Forme)>,
    mots_de_banque: Vec<Forme>,
    date_d_en_tete: Vec<Forme>,
    /// Les repères du numéro de chèque (« CHQ N° ») : ils prolongent la nature.
    cheque: Vec<Forme>,
    /// Les formes de l'étiquette du nombre d'opérations (« Nombre d'opérations »).
    nombre: Vec<Forme>,
    /// Les repères de la pièce liée (« FACT ») : le mot qui les suit la désigne.
    lien: Vec<Forme>,
}

fn formes_du_champ(grille: &Grille, code: Option<&String>) -> Vec<Forme> {
    let Some(code) = code else {
        return Vec::new();
    };
    grille
        .champs
        .iter()
        .find(|c| &c.code == code)
        .map(|c: &Champ| {
            c.reperes_fr
                .iter()
                .chain(c.reperes_ar.iter())
                .filter_map(|r| forme(r))
                .filter(|f| !f.cle.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

fn valeurs_du_champ(grille: &Grille, code: Option<&String>) -> Vec<(String, Forme)> {
    let Some(code) = code else {
        return Vec::new();
    };
    grille
        .champs
        .iter()
        .find(|c| &c.code == code)
        .map(|c| {
            c.valeurs
                .iter()
                .flat_map(|v| {
                    v.formes
                        .iter()
                        .chain(std::iter::once(&v.code))
                        .filter_map(|f| forme(f).map(|x| (v.code.clone(), x)))
                })
                .collect()
        })
        .unwrap_or_default()
}

fn lexique(entree: &EntreeReleve, s: &Structure) -> Lexique {
    let g = &entree.grille;
    let colonnes = ROLES_DES_COLONNES
        .iter()
        .map(|r| (r.to_string(), formes_du_champ(g, s.lignes.get(*r))))
        .collect();
    let mut ancres = Vec::new();
    for (role, m) in [
        ("initial", &s.soldes),
        ("final", &s.soldes),
        ("intermediaire", &s.soldes),
        ("debits", &s.totaux),
        ("credits", &s.totaux),
    ] {
        ancres.push((role.to_string(), formes_du_champ(g, m.get(role))));
    }
    // Le sens : les formes du domaine du champ « sens » de la ligne (crédit +1, débit −1).
    let sens = valeurs_du_champ(g, s.lignes.get("sens"))
        .into_iter()
        .filter_map(|(code, f)| match code.as_str() {
            c if Some(c) == s_credit(g, s) => Some((1, f)),
            c if Some(c) == s_debit(g, s) => Some((-1, f)),
            _ => None,
        })
        .collect();
    let natures = valeurs_du_champ(g, s.lignes.get("nature"));
    let mots_de_banque = entree
        .mots_de_banque
        .iter()
        .filter_map(|m| forme(m))
        .collect();
    let mut date_d_en_tete = formes_du_champ(g, s.en_tete.get("date"));
    date_d_en_tete.extend(formes_du_champ(g, s.lignes.get("date_operation")));
    Lexique {
        colonnes,
        ancres,
        sens,
        natures,
        mots_de_banque,
        date_d_en_tete,
        cheque: formes_du_champ(g, s.lignes.get("cheque")),
        nombre: formes_du_champ(g, s.totaux.get("nombre")),
        lien: formes_du_champ(g, s.lignes.get("lien")),
    }
}

/// Le code « crédit » du domaine du sens : celui dont une forme est un repère de la colonne
/// crédit (« Crédit », « دائن ») ; le code « débit » de même. Aucun code n'est écrit ici.
fn s_credit<'g>(g: &'g Grille, s: &Structure) -> Option<&'g str> {
    code_du_sens(g, s, "credit")
}
fn s_debit<'g>(g: &'g Grille, s: &Structure) -> Option<&'g str> {
    code_du_sens(g, s, "debit")
}
fn code_du_sens<'g>(g: &'g Grille, s: &Structure, colonne: &str) -> Option<&'g str> {
    let reperes: BTreeSet<String> = formes_du_champ(g, s.lignes.get(colonne))
        .into_iter()
        .map(|f| f.cle)
        .collect();
    let champ = g
        .champs
        .iter()
        .find(|c| Some(&c.code) == s.lignes.get("sens"))?;
    let codes: Vec<&str> = champ
        .valeurs
        .iter()
        .filter(|v| v.formes.iter().any(|f| reperes.contains(&cle(f))))
        .map(|v| v.code.as_str())
        .collect();
    (codes.len() == 1).then(|| codes[0])
}

/// Les rôles de colonnes qu'une rangée nomme : (rôle, x0, x1), la forme la plus longue d'abord.
fn roles_de_la_rangee(r: &Rangee, lx: &Lexique) -> Vec<Colonne> {
    let mut out = Vec::new();
    let mut i = 0;
    let toutes: Vec<(usize, Forme)> = lx
        .colonnes
        .iter()
        .enumerate()
        .flat_map(|(k, (_, f))| f.iter().map(move |x| (k, x.clone())))
        .collect();
    let formes: Vec<Forme> = toutes.iter().map(|(_, f)| f.clone()).collect();
    while i < r.jetons.len() {
        if let Some((k, fin)) = lire_une_forme(&r.jetons, i, &formes, false) {
            let role = lx.colonnes[toutes[k].0].0.clone();
            let x0 = r.jetons[i..fin]
                .iter()
                .map(|j| j.x0)
                .fold(f64::INFINITY, f64::min);
            let x1 = r.jetons[i..fin]
                .iter()
                .map(|j| j.x1)
                .fold(f64::NEG_INFINITY, f64::max);
            out.push(Colonne { role, x0, x1 });
            i = fin;
        } else {
            i += 1;
        }
    }
    out
}

/// Une rangée d'en-tête : elle nomme des colonnes, sans porter ni montant ni date
/// (« Opening balance 1 000,000 CR » nomme un solde et un sens : ce n'est pas un en-tête).
fn est_une_rangee_d_en_tete(r: &Rangee, lx: &Lexique) -> bool {
    est_pure(r) && est_un_en_tete(&roles_de_la_rangee(r, lx))
}

fn est_pure(r: &Rangee) -> bool {
    r.jetons
        .iter()
        .all(|j| montant(j).is_none() && !est_une_date(j))
}

fn est_un_en_tete(roles: &[Colonne]) -> bool {
    let a = |r: &str| roles.iter().any(|c| c.role == r);
    let montants = ["debit", "credit", "solde"].iter().filter(|r| a(r)).count();
    montants >= 2 || (a("montant") && (a("date_operation") || a("libelle")))
}

/// L'en-tête PROBABLE d'un tableau que rien n'a reconnu : la rangée pure (ni montant ni date)
/// qui nomme le plus de colonnes parmi celles dont certains jetons ne nomment rien, au-dessus
/// d'une rangée qui porte un montant. Ce sont ces jetons-là qu'une relecture en grand peut rendre lisibles
/// (photo du 21 décembre 2026 : « Debr », « Crédt » sous un « Solde » bien lu). Une rangée qui
/// ne nomme aucune colonne n'est pas un en-tête probable : rien à relire.
fn en_tete_a_relire(rs: &[Rangee], lx: &Lexique) -> Vec<RefJeton> {
    let corps_dessous = |i: usize| {
        rs[i + 1..]
            .iter()
            .take_while(|r| r.page == rs[i].page)
            .any(|r| r.jetons.iter().any(|j| montant(j).is_some()))
    };
    (0..rs.len())
        .filter(|&i| est_pure(&rs[i]) && corps_dessous(i))
        .map(|i| {
            let roles = roles_de_la_rangee(&rs[i], lx);
            (i, jetons_muets(&rs[i], &roles), roles)
        })
        .filter(|(_, m, roles)| !m.is_empty() && !roles.is_empty() && !est_un_en_tete(roles))
        .max_by(|(a, _, ra), (b, _, rb)| ra.len().cmp(&rb.len()).then(b.cmp(a)))
        .map(|(_, m, _)| m)
        .unwrap_or_default()
}

/// Les jetons qui ne nomment rien sur les rangées de l'en-tête reconnu (la rangée d'en-tête et
/// ses voisines d'en-tête, comme `colonnes_de_la_page`) : un relevé qui ne se ferme pas a pu
/// perdre une colonne mal lue (« Crédt » sous « Mouvements », sur une ligne à part).
fn muets_de_l_en_tete(rs: &[Rangee], lx: &Lexique) -> Vec<RefJeton> {
    let Some(tete) = (0..rs.len()).find(|&i| est_une_rangee_d_en_tete(&rs[i], lx)) else {
        return Vec::new();
    };
    (0..rs.len())
        .filter(|&i| {
            rs[i].page == rs[tete].page
                && est_pure(&rs[i])
                && (rs[i].y - rs[tete].y).abs() <= HAUTEURS_D_UN_EN_TETE * rs[tete].h
        })
        .flat_map(|i| {
            let roles = roles_de_la_rangee(&rs[i], lx);
            if i != tete && roles.is_empty() {
                return Vec::new();
            }
            jetons_muets(&rs[i], &roles)
        })
        .collect()
}

/// Les jetons d'une rangée qu'aucune colonne nommée ne couvre.
fn jetons_muets(r: &Rangee, roles: &[Colonne]) -> Vec<RefJeton> {
    r.jetons
        .iter()
        .filter(|j| {
            let x = (j.x0 + j.x1) / 2.0;
            !roles.iter().any(|c| x >= c.x0 && x <= c.x1)
        })
        .map(|j| rf(j))
        .collect()
}

/// Les colonnes d'une page : la rangée d'en-tête et ses voisines d'en-tête (deux niveaux),
/// chaque rôle borné par l'union de ses mots (« Débit » et « مدين » font une colonne).
fn colonnes_de_la_page(rs: &[Rangee], page: u32, lx: &Lexique) -> Option<(Colonnes, usize)> {
    let idx: Vec<usize> = (0..rs.len()).filter(|&i| rs[i].page == page).collect();
    let tete = idx
        .iter()
        .copied()
        .find(|&i| est_une_rangee_d_en_tete(&rs[i], lx))?;
    let mut roles = roles_de_la_rangee(&rs[tete], lx);
    let (mut haut, mut bas) = (rs[tete].y - rs[tete].h / 2.0, rs[tete].y + rs[tete].h / 2.0);
    for &i in &idx {
        if i == tete || (rs[i].y - rs[tete].y).abs() > HAUTEURS_D_UN_EN_TETE * rs[tete].h {
            continue;
        }
        let autres = roles_de_la_rangee(&rs[i], lx);
        if est_pure(&rs[i]) && !autres.is_empty() {
            roles.extend(autres);
            haut = haut.min(rs[i].y - rs[i].h / 2.0);
            bas = bas.max(rs[i].y + rs[i].h / 2.0);
        }
    }
    let mut toutes: Vec<Colonne> = Vec::new();
    for c in roles {
        if let Some(d) = toutes.iter_mut().find(|d| d.role == c.role) {
            d.x0 = d.x0.min(c.x0);
            d.x1 = d.x1.max(c.x1);
        } else {
            toutes.push(c);
        }
    }
    // Un titre de groupe (« Mouvements » au-dessus de « Débit | Crédit ») n'est pas une
    // colonne : il couvre les centres de deux colonnes de montants au moins.
    let couvre = |c: &Colonne, toutes: &[Colonne]| {
        toutes
            .iter()
            .filter(|d| d.role != c.role && ROLES_DES_MONTANTS.contains(&d.role.as_str()))
            .filter(|d| d.centre() >= c.x0 && d.centre() <= c.x1)
            .count()
            >= 2
    };
    let groupes: Vec<String> = toutes
        .iter()
        .filter(|c| ROLES_DES_MONTANTS.contains(&c.role.as_str()) && couvre(c, &toutes))
        .map(|c| c.role.clone())
        .collect();
    toutes.retain(|c| !groupes.contains(&c.role));
    // Une colonne signée n'a de sens que seule : avec un débit ET un crédit, « Mouvements »
    // titre leur groupe.
    if toutes.iter().any(|c| c.role == "debit") && toutes.iter().any(|c| c.role == "credit") {
        toutes.retain(|c| c.role != "montant");
    }
    let mut montants: Vec<Colonne> = toutes
        .iter()
        .filter(|c| ROLES_DES_MONTANTS.contains(&c.role.as_str()))
        .cloned()
        .collect();
    montants.sort_by(|a, b| a.centre().total_cmp(&b.centre()));
    // La plus large lecture forte du corps : un montant aligné à droite déborde son en-tête.
    let largeur = idx
        .iter()
        .filter(|&&i| rs[i].y > bas)
        .flat_map(|&i| rs[i].jetons.iter())
        .filter(|j| montant(j).is_some())
        .map(|j| j.x1 - j.x0)
        .fold(0.0, f64::max);
    // Le sens de la page : le libellé (ou la date) à gauche des montants, ou à leur droite
    // (une charte écrite de droite à gauche). La plage des montants s'ouvre du côté opposé.
    let centre_des_montants =
        montants.iter().map(|c| c.centre()).sum::<f64>() / montants.len().max(1) as f64;
    let rtl = toutes
        .iter()
        .find(|c| c.role == "libelle")
        .or_else(|| toutes.iter().find(|c| c.role == "date_operation"))
        .is_some_and(|c| c.centre() > centre_des_montants);
    let mut bornes = Vec::new();
    for (k, c) in montants.iter().enumerate() {
        let large = largeur.max(c.x1 - c.x0) * DEBORD_D_UN_MONTANT;
        let gauche = match (k, rtl) {
            (0, _) => c.x1 - large,
            _ => (montants[k - 1].x1 + c.x0) / 2.0,
        };
        let droite = match (montants.get(k + 1), rtl) {
            (Some(n), _) => (c.x1 + n.x0) / 2.0,
            // Aligné à droite, un montant déborde son en-tête vers la droite.
            (None, _) => c.x1 + large,
        };
        bornes.push((c.clone(), gauche, droite));
    }
    aligner_sur_le_corps(&mut bornes, rs, &idx, bas);
    Some((
        Colonnes {
            toutes,
            montants: bornes,
            bas,
            haut,
        },
        tete,
    ))
}

/// Les bornes des colonnes de montants redites par le corps (21 décembre 2026). Un en-tête
/// aligné à gauche au-dessus de montants alignés à droite (« Débit » seul, sans « مدين » à sa
/// droite) met la frontière à mi-chemin des EN-TÊTES, et les débits passent au crédit. Quand
/// les montants du corps forment autant de colonnes alignées à droite (bords droits groupés,
/// séparés d'une gouttière) qu'il y a de colonnes de montants, la frontière passe à mi-chemin
/// des montants eux-mêmes, et la plage s'ouvre à leur bord gauche. Sinon (un seul sens
/// imprimé sur la page, montants alignés autrement), les bornes de l'en-tête restent : rien
/// n'est deviné.
fn aligner_sur_le_corps(
    bornes: &mut [(Colonne, f64, f64)],
    rs: &[Rangee],
    idx: &[usize],
    bas: f64,
) {
    if bornes.len() < 2 {
        return;
    }
    let (debut, fin) = (bornes[0].1, bornes[bornes.len() - 1].2);
    let mut corps: Vec<&Jeton> = idx
        .iter()
        .filter(|&&i| rs[i].y > bas)
        .flat_map(|&i| rs[i].jetons.iter().copied())
        .filter(|j| montant(j).is_some())
        .filter(|j| {
            let x = (j.x0 + j.x1) / 2.0;
            x >= debut && x < fin
        })
        .collect();
    if corps.len() < bornes.len() {
        return;
    }
    corps.sort_by(|a, b| a.x1.total_cmp(&b.x1));
    let mut hauteurs: Vec<f64> = corps.iter().map(|j| j.y1 - j.y0).collect();
    hauteurs.sort_by(f64::total_cmp);
    let h = hauteurs[hauteurs.len() / 2];
    let mut groupes: Vec<Vec<&Jeton>> = vec![vec![corps[0]]];
    for w in corps.windows(2) {
        if w[1].x1 - w[0].x1 > HAUTEURS_D_UNE_GOUTTIERE * h {
            groupes.push(Vec::new());
        }
        groupes.last_mut().unwrap().push(w[1]);
    }
    let aligne = |g: &Vec<&Jeton>| g.last().unwrap().x1 - g[0].x1 <= h;
    if groupes.len() != bornes.len() || !groupes.iter().all(aligne) {
        return;
    }
    let centre = |j: &&Jeton| (j.x0 + j.x1) / 2.0;
    let mut frontieres = Vec::new();
    for k in 0..groupes.len() - 1 {
        let gauche = groupes[k]
            .iter()
            .map(centre)
            .fold(f64::NEG_INFINITY, f64::max);
        let droite = groupes[k + 1]
            .iter()
            .map(centre)
            .fold(f64::INFINITY, f64::min);
        if gauche >= droite {
            return;
        }
        frontieres.push((gauche + droite) / 2.0);
    }
    for (k, f) in frontieres.into_iter().enumerate() {
        bornes[k].2 = f;
        bornes[k + 1].1 = f;
    }
    // La plage s'ouvre au plus large montant de la première colonne, à une hauteur près : la
    // date de valeur ou le « SOLDE » du pied, à sa gauche, n'est plus pris pour un montant.
    let bord = groupes[0]
        .iter()
        .map(|j| j.x0)
        .fold(f64::INFINITY, f64::min)
        - h;
    bornes[0].1 = bornes[0].1.max(bord);
}

/* =============================================================== LE CORPS ==== */

#[derive(Clone, Debug)]
struct Montant {
    v: i64,
    refs: Vec<RefJeton>,
    /// +1 crédit, −1 débit, None : rien ne le dit.
    sens: Option<i8>,
    /// Les indices se contredisent (colonne crédit, mot « débiteur ») : aucune valeur.
    contradiction: bool,
}

#[derive(Clone, Debug)]
struct Mouvement {
    page: u32,
    date_op: Option<(String, RefJeton)>,
    jour_mois_op: Option<(String, RefJeton)>,
    date_valeur: Option<(String, RefJeton)>,
    libelle: Vec<RefJeton>,
    libelle_texte: Vec<String>,
    complement: Vec<RefJeton>,
    complement_texte: Vec<String>,
    /// Le code d'opération imprimé AVANT la date d'opération, hors de toute colonne nommée
    /// (« 71 11/09/2026 CION/VIRT INTERNET ») : ni le libellé, ni son complément.
    code: Option<(String, RefJeton)>,
    mouvement: Option<Montant>,
    /// Deux montants de mouvement sur la ligne : débit ET crédit (P12).
    double: bool,
    solde: Option<Montant>,
    bas: f64,
    h: f64,
}

#[derive(Clone, Debug)]
enum GenreDAncre {
    Initial,
    Final,
    Intermediaire,
    /// Un repère commun à plusieurs soldes : sa place le range.
    Solde,
    Totaux,
}

#[derive(Clone, Debug)]
struct Ancre {
    genre: GenreDAncre,
    page: u32,
    /// Le nombre de mouvements lus avant elle.
    rang: usize,
    solde: Option<Montant>,
    debits: Option<Montant>,
    credits: Option<Montant>,
    date: Option<(String, RefJeton)>,
    /// Le bas de sa rangée et sa hauteur : un solde imprimé sous son étiquette s'y rattache.
    bas: f64,
    h: f64,
}

fn rf(j: &Jeton) -> RefJeton {
    RefJeton {
        page: j.page,
        ordinal: j.ordinal,
    }
}

/// Le sens qu'une rangée imprime en mots : une forme du domaine du sens, en mot entier ; une
/// forme d'une lettre (« C », « D ») seulement entre parenthèses (« (C) ») — seule, elle peut
/// être la marque d'une devise.
fn sens_ecrit(jetons: &[&Jeton], lx: &Lexique) -> Option<i8> {
    let mut vus = BTreeSet::new();
    let formes: Vec<Forme> = lx.sens.iter().map(|(_, f)| f.clone()).collect();
    let mut i = 0;
    while i < jetons.len() {
        if let Some((k, fin)) = lire_une_forme(jetons, i, &formes, false) {
            let court = lx.sens[k].1.cle.chars().count() == 1;
            let entre_parentheses = jetons[i..fin]
                .iter()
                .any(|j| j.texte.contains('(') || j.texte.contains(')'));
            if !court || entre_parentheses {
                vus.insert(lx.sens[k].0);
            }
            i = fin;
        } else {
            i += 1;
        }
    }
    (vus.len() == 1).then(|| *vus.iter().next().unwrap())
}

/// Un montant d'une cellule, et son sens : sa colonne, son signe, un mot de sens.
fn montant_de_cellule(
    porteurs: &[&Jeton],
    colonne: &str,
    sens_du_mot: Option<i8>,
) -> Option<Montant> {
    if porteurs.len() != 1 {
        return None;
    }
    let j = porteurs[0];
    // La grandeur seule : le lecteur rend « -450,000 » en -450000, et le moins imprimé est
    // déjà un indice de sens (`signe_imprime`) ; le garder dans la valeur le compterait deux fois.
    let v = montant(j)?.abs();
    let mut indices: BTreeSet<i8> = BTreeSet::new();
    match colonne {
        "debit" => {
            indices.insert(-1);
        }
        "credit" => {
            indices.insert(1);
        }
        _ => {}
    }
    if let Some(s) = signe_imprime(j) {
        indices.insert(s);
    }
    if let Some(s) = sens_du_mot {
        indices.insert(s);
    }
    Some(Montant {
        v,
        refs: vec![rf(j)],
        sens: (indices.len() == 1).then(|| *indices.iter().next().unwrap()),
        contradiction: indices.len() > 1,
    })
}

/// L'ancre qu'une rangée imprime EN TÊTE de ses mots : (genre, premier jeton, jeton qui suit).
///
/// En tête : au premier mot (dates et montants mis à part) ; ou juste après une étiquette
/// arabe qui précède la française (« الرصيد SOLDE ») ; ou, écrite de droite à gauche, au
/// dernier mot rangé par x (« … السابق الرصيد »). Un mot d'ancre au milieu d'un libellé
/// (« PAIEMENT SOLDE FACTURE ») n'en fait pas une ancre.
fn ancre_de_la_rangee(
    jetons: &[&Jeton],
    lx: &Lexique,
    apres_une_gouttiere: bool,
) -> Option<(GenreDAncre, usize, usize)> {
    let formes: Vec<Forme> = lx
        .ancres
        .iter()
        .flat_map(|(_, f)| f.iter().cloned())
        .collect();
    let mots: Vec<usize> = (0..jetons.len())
        .filter(|&i| !est_une_date(jetons[i]) && montant(jetons[i]).is_none())
        .collect();
    let (&premier, &dernier) = (mots.first()?, mots.last()?);
    let arabe = |i: usize| de_droite_a_gauche(&cle(&jetons[i].texte));
    let mut debuts = vec![premier];
    if let Some(&apres) = mots.iter().find(|&&i| !arabe(i)) {
        if mots.iter().take_while(|&&i| i != apres).all(|&i| arabe(i)) {
            debuts.push(apres);
        }
    }
    // Une rangée sans date d'opération peut porter son ancre après une gouttière : le pied
    // « Prière de nous aviser …    SOLDE CRÉDITEUR   17 367,916 », dont la mention légale
    // partage la ligne de base. Une ligne de mouvement (datée) n'y a pas droit : sa seconde
    // sous-colonne (« PRLV | SOLDE FACTURE ») reste un libellé.
    if apres_une_gouttiere {
        for w in mots.windows(2) {
            let (a, b) = (jetons[w[0]], jetons[w[1]]);
            let h = (a.y1 - a.y0).max(b.y1 - b.y0);
            if b.x0 - a.x1 >= HAUTEURS_D_UNE_GOUTTIERE * h && !debuts.contains(&w[1]) {
                debuts.push(w[1]);
            }
        }
    }
    let mut meilleur: Option<(usize, usize, usize, usize)> = None; // (forme, début, fin, longueur)
    let mut garder = |k: usize, debut: usize, fin: usize| {
        let l = formes[k].cle.len();
        if meilleur.is_none_or(|(_, _, _, m)| l > m) {
            meilleur = Some((k, debut, fin, l));
        }
    };
    for &i in &debuts {
        if let Some((k, fin)) = lire_une_forme(jetons, i, &formes, false) {
            garder(k, i, fin);
        }
    }
    for &i in &mots {
        if let Some((k, fin)) = lire_une_forme(jetons, i, &formes, false) {
            if fin == dernier + 1 && de_droite_a_gauche(&formes[k].cle) {
                garder(k, i, fin);
            }
        }
    }
    let (k, debut, fin, _) = meilleur?;
    let cle_lue = &formes[k].cle;
    // Les rôles d'ancre qui portent cette forme : un seul, elle est propre ; sinon commune.
    let roles: BTreeSet<&str> = lx
        .ancres
        .iter()
        .filter(|(_, f)| f.iter().any(|x| &x.cle == cle_lue))
        .map(|(r, _)| r.as_str())
        .collect();
    let genre = if roles.iter().all(|r| *r == "debits" || *r == "credits") {
        GenreDAncre::Totaux
    } else if roles.len() == 1 {
        match *roles.iter().next().unwrap() {
            "initial" => GenreDAncre::Initial,
            "final" => GenreDAncre::Final,
            _ => GenreDAncre::Intermediaire,
        }
    } else if roles.contains("initial")
        || roles.contains("final")
        || roles.contains("intermediaire")
    {
        GenreDAncre::Solde
    } else {
        GenreDAncre::Totaux
    };
    Some((genre, debut, fin))
}

/// Les rôles d'ancre (`debits`, `credits`, `initial`…) dont une forme est l'étiquette lue.
fn roles_de_l_etiquette<'a>(etiquette: &[&Jeton], lx: &'a Lexique) -> Vec<&'a str> {
    let droite: String = etiquette.iter().map(|j| cle(&j.texte)).collect();
    let rebours: String = etiquette.iter().rev().map(|j| cle(&j.texte)).collect();
    lx.ancres
        .iter()
        .filter(|(_, f)| f.iter().any(|x| x.cle == droite || x.cle == rebours))
        .map(|(r, _)| r.as_str())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect()
}

/// La nature lue dans les mots d'une ligne (sa première forme), et la référence collée à sa forme.
fn nature_de_la_ligne(
    jetons: &[&Jeton],
    lx: &Lexique,
) -> Option<(String, Vec<RefJeton>, Option<(String, RefJeton)>, usize)> {
    let formes: Vec<Forme> = lx.natures.iter().map(|(_, f)| f.clone()).collect();
    // Une barre sépare des mots dans un même jeton (« CION/VIRT », « VIR O/TIERS ») : chaque
    // morceau se lit comme un mot, sous la référence de son jeton.
    let (morceaux, origine): (Vec<Jeton>, Vec<usize>) = jetons
        .iter()
        .enumerate()
        .flat_map(|(o, j)| {
            j.texte
                .split('/')
                .filter(|t| !t.trim().is_empty())
                .map(|t| {
                    (
                        Jeton {
                            texte: t.to_string(),
                            ..(*j).clone()
                        },
                        o,
                    )
                })
                .collect::<Vec<_>>()
        })
        .unzip();
    let jetons: Vec<&Jeton> = morceaux.iter().collect();
    let jetons = &jetons[..];
    // La nature est la PREMIÈRE forme lue dans le libellé (le code d'opération l'ouvre :
    // « TVA / CION / … » est une TVA, « CION/VIRT … » une commission) ; à une même place, la
    // plus longue (« FRAIS TENUE CPTE » avant « FRAIS »).
    let meilleur = (0..jetons.len())
        .find_map(|i| lire_une_forme(jetons, i, &formes, true).map(|(k, fin)| (k, i, fin)));
    let (k, debut, fin) = meilleur?;
    let code = lx.natures[k].0.clone();
    // La référence collée (« TPE5672207313391187 ») : les chiffres après la forme.
    let colle = (fin == debut + 1)
        .then(|| {
            let t = cle(&jetons[debut].texte);
            let reste = t[formes[k].cle.len()..].to_string();
            (!reste.is_empty()).then(|| (reste, rf(jetons[debut])))
        })
        .flatten();
    let mut refs: Vec<RefJeton> = Vec::new();
    for j in &jetons[debut..fin] {
        if !refs
            .iter()
            .any(|r| r.page == j.page && r.ordinal == j.ordinal)
        {
            refs.push(rf(j));
        }
    }
    // La fin, dans les jetons reçus : celui qui suit le dernier jeton de la forme.
    Some((code, refs, colle, origine[fin - 1] + 1))
}

/// Une référence imprimée : un mot d'au moins `LONGUEUR_D_UNE_REFERENCE` caractères qui porte
/// des chiffres, sans être un montant ni une date.
fn est_une_reference(j: &Jeton) -> bool {
    let t = j.texte.trim();
    t.chars().count() >= LONGUEUR_D_UNE_REFERENCE
        && t.chars().any(|c| c.is_ascii_digit())
        && t.chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '-' | '/' | '.'))
        && montant(j).is_none()
        && !est_une_date(j)
        && !est_un_mois(t)
}

/// Un mois imprimé (« 09/2026 », « 10-26 ») : une période, pas une référence.
fn est_un_mois(t: &str) -> bool {
    let parts: Vec<&str> = t.split(['/', '-', '.']).collect();
    parts.len() == 2
        && parts.iter().all(|p| p.chars().all(|c| c.is_ascii_digit()))
        && parts[0].len() <= 2
        && parts[0].parse::<u32>().is_ok_and(|m| (1..=12).contains(&m))
        && matches!(parts[1].len(), 2 | 4)
}

/* =========================================================== LES DATES ======== */

fn jour_iso(s: &str) -> Option<(i32, u32, u32)> {
    let p: Vec<&str> = s.split('-').collect();
    if p.len() != 3 {
        return None;
    }
    Some((p[0].parse().ok()?, p[1].parse().ok()?, p[2].parse().ok()?))
}

fn jours(y: i32, m: u32, d: u32) -> Option<i64> {
    // Jour julien d'une date grégorienne réelle ; None si elle n'existe pas.
    let fev = if (y % 4 == 0 && y % 100 != 0) || y % 400 == 0 {
        29
    } else {
        28
    };
    let lg = [31, fev, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if !(1..=12).contains(&m) || d == 0 || d > lg[(m - 1) as usize] {
        return None;
    }
    let (a, mm) = if m <= 2 { (y - 1, m + 9) } else { (y, m - 3) };
    let era = a.div_euclid(400);
    let yoe = a - era * 400;
    let doy = (153 * mm + 2) / 5 + d - 1;
    let doe = yoe as i64 * 365 + (yoe / 4) as i64 - (yoe / 100) as i64 + doy as i64;
    Some(era as i64 * 146_097 + doe)
}

fn iso(y: i32, m: u32, d: u32) -> String {
    format!("{y:04}-{m:02}-{d:02}")
}

/// L'année d'un jour sans année : celle qui le met au plus près de la date de valeur de sa
/// ligne ; sinon l'unique année qui le met dans la période. Jamais l'année du jour.
fn dater(jour_mois: &str, valeur: Option<&str>, periode: Option<(&str, &str)>) -> Option<String> {
    let mut p = jour_mois.split('-');
    let m: u32 = p.next()?.parse().ok()?;
    let d: u32 = p.next()?.parse().ok()?;
    if let Some((vy, vm, vd)) = valeur.and_then(jour_iso) {
        let v = jours(vy, vm, vd)?;
        let mut cands: Vec<(i64, i32)> = (vy - 1..=vy + 1)
            .filter_map(|y| jours(y, m, d).map(|j| ((j - v).abs(), y)))
            .collect();
        cands.sort();
        if let Some(&(ecart, y)) = cands.first() {
            if cands.get(1).is_none_or(|c| c.0 > ecart) {
                return Some(iso(y, m, d));
            }
        }
        return None;
    }
    let (debut, fin) = periode?;
    let (dy, dm, dd) = jour_iso(debut)?;
    let (fy, fm, fd) = jour_iso(fin)?;
    let (a, b) = (jours(dy, dm, dd)?, jours(fy, fm, fd)?);
    let ans: Vec<i32> = (dy..=fy)
        .filter(|&y| jours(y, m, d).is_some_and(|j| j >= a && j <= b))
        .collect();
    (ans.len() == 1).then(|| iso(ans[0], m, d))
}

/* ============================================================ LA LECTURE ======= */

/// Une rangée du tableau qui porte un montant, lisible ou non, dans une colonne de mouvement, et
/// qui n'est ni un mouvement (aucune date lue) ni une ancre : une opération peut-être perdue.
#[derive(Clone, Debug)]
struct Orphelin {
    page: u32,
    /// Le nombre de mouvements et d'ancres lus avant elle.
    rang: usize,
    ancres: usize,
    refs: Vec<RefJeton>,
    y: f64,
}

struct Lu {
    mouvements: Vec<Mouvement>,
    ancres: Vec<Ancre>,
    orphelins: Vec<Orphelin>,
    /// Les rangées au-dessus du premier en-tête (l'en-tête de la pièce).
    cartouche: Vec<usize>,
}

fn lire<'a>(rs: &[Rangee<'a>], lx: &Lexique) -> Option<Lu> {
    let pages: BTreeSet<u32> = rs.iter().map(|r| r.page).collect();
    let mut courantes: Option<Colonnes> = None;
    let mut mouvements: Vec<Mouvement> = Vec::new();
    let mut ancres: Vec<Ancre> = Vec::new();
    let mut orphelins: Vec<Orphelin> = Vec::new();
    let mut cartouche = Vec::new();
    let mut premiere_tete = None;
    for page in pages {
        let trouvees = colonnes_de_la_page(rs, page, lx);
        let (cols, tete) = match (&trouvees, &courantes) {
            (Some((c, t)), _) => (c.clone(), Some(*t)),
            (None, Some(c)) => (
                Colonnes {
                    bas: f64::NEG_INFINITY,
                    haut: f64::NEG_INFINITY,
                    ..c.clone()
                },
                None,
            ),
            (None, None) => {
                cartouche.extend((0..rs.len()).filter(|&i| rs[i].page == page));
                continue;
            }
        };
        if premiere_tete.is_none() {
            premiere_tete = Some((page, cols.haut));
        }
        courantes = Some(cols.clone());
        for i in (0..rs.len()).filter(|&i| rs[i].page == page) {
            let r = &rs[i];
            if Some(i) == tete {
                continue;
            }
            let au_dessus = r.y + r.h / 2.0 <= cols.haut + 1e-9 || r.y < cols.haut;
            let dans_l_en_tete = r.y >= cols.haut - 1e-9 && r.y <= cols.bas + 1e-9;
            if dans_l_en_tete && tete.is_some() {
                continue;
            }
            // Un en-tête répété sur la page (rare) : sauté.
            if est_une_rangee_d_en_tete(r, lx) {
                continue;
            }
            if au_dessus {
                if premiere_tete.map(|(p, _)| p) == Some(page) && mouvements.is_empty() {
                    cartouche.push(i);
                }
                if let Some(a) = ancre_du_cartouche(r, lx, mouvements.len()) {
                    ancres.push(a);
                }
                continue;
            }
            let avant = (mouvements.len(), ancres.len());
            lire_une_rangee(r, &cols, lx, &mut mouvements, &mut ancres);
            let refs = montants_de_mouvement(r, &cols);
            if avant == (mouvements.len(), ancres.len())
                && !refs.is_empty()
                && !ancres.iter().any(|a| {
                    // le montant imprimé sous l'étiquette de son solde
                    a.solde
                        .as_ref()
                        .is_some_and(|m| m.refs.iter().any(|x| refs.contains(x)))
                })
            {
                orphelins.push(Orphelin {
                    page: r.page,
                    rang: avant.0,
                    ancres: avant.1,
                    refs,
                    y: r.y,
                });
            }
        }
    }
    courantes.map(|_| Lu {
        mouvements,
        ancres,
        orphelins,
        cartouche,
    })
}

/// Les jetons d'une rangée qui portent un montant sous une colonne de mouvement : lus, ou d'une
/// écriture de montant que le lecteur n'a pas su lire (« 7S0,000 »).
fn montants_de_mouvement(r: &Rangee, cols: &Colonnes) -> Vec<RefJeton> {
    r.jetons
        .iter()
        .filter(|j| {
            montant(j).is_some()
                || (!est_une_date(j)
                    && !j.texte.contains('%')
                    && j.texte.contains([',', '.'])
                    && j.texte.chars().filter(char::is_ascii_digit).count() >= 2)
        })
        .filter(|j| matches!(cols.montant_de(j), Some("debit" | "credit" | "montant")))
        .map(|j| rf(j))
        .collect()
}

/// Les rangées orphelines du corps du relevé, entre l'ancien et le nouveau solde : chacune peut
/// être une opération perdue. Deux opérations de somme nulle (un chèque et son impayé) ferment
/// le relevé sans elles (revue du 25 décembre 2026) : une seule suffit à refuser la preuve.
///
/// Hors du corps : ce qui suit les totaux ou le nouveau solde, et ce qui suit le dernier
/// mouvement d'une page de bien plus loin que deux mouvements ne se suivent (son pied).
fn operations_perdues(lu: &Lu) -> Vec<RefJeton> {
    let pas = lu
        .mouvements
        .windows(2)
        .filter(|w| w[0].page == w[1].page)
        .map(|w| w[1].bas - w[0].bas)
        .fold(None, |m: Option<f64>, d| Some(m.map_or(d, |x| x.max(d))));
    let dernier = lu.mouvements.len();
    let mut refs = Vec::new();
    // le bas de la dernière rangée retenue, par page : une perte en suit une autre
    let mut precedente: Option<(u32, f64)> = None;
    for o in &lu.orphelins {
        let apres = &lu.ancres[o.ancres..];
        let pied = o.rang == dernier
            && lu.ancres[..o.ancres].iter().rev().any(|a| {
                a.rang == dernier && (apres.is_empty() || matches!(a.genre, GenreDAncre::Totaux))
            });
        // la suite de la page : un mouvement ou une ancre y vient encore
        let suivie = lu.mouvements.get(o.rang).is_some_and(|m| m.page == o.page)
            || apres.first().is_some_and(|a| a.page == o.page);
        let au_dessus = lu.mouvements[..o.rang]
            .last()
            .filter(|m| m.page == o.page)
            .map(|m| m.bas)
            .into_iter()
            .chain(precedente.filter(|(p, _)| *p == o.page).map(|(_, y)| y))
            .fold(None, |m: Option<f64>, y| Some(m.map_or(y, |x| x.max(y))));
        let loin = !suivie
            && pas
                .zip(au_dessus)
                .is_some_and(|(pas, y)| o.y - y > PAS_D_UN_PIED_DE_PAGE * pas);
        if pied || loin {
            continue;
        }
        precedente = Some((o.page, o.y));
        refs.extend(o.refs.iter().cloned());
    }
    refs
}

/// Une ancre d'un cartouche au-dessus du tableau (« Ancien solde : 1 000,000 ») : seulement
/// par un repère PROPRE (une forme commune ne se range pas hors du tableau), le montant fort
/// qui la suit sur sa rangée.
fn ancre_du_cartouche(r: &Rangee, lx: &Lexique, rang: usize) -> Option<Ancre> {
    let (genre, debut, fin) = ancre_de_la_rangee(&r.jetons, lx, false)?;
    if matches!(genre, GenreDAncre::Solde | GenreDAncre::Totaux) {
        return None;
    }
    // Ce que la rangée porte hors de son étiquette (à droite, ou à gauche si elle s'écrit de
    // droite à gauche).
    let suite: Vec<&Jeton> = r.jetons[..debut]
        .iter()
        .chain(&r.jetons[fin..])
        .copied()
        .collect();
    let porteur: Vec<&Jeton> = suite
        .iter()
        .copied()
        .filter(|j| montant(j).is_some())
        .take(1)
        .collect();
    let m = montant_de_cellule(&porteur, "", sens_ecrit(&suite, lx))?;
    Some(Ancre {
        genre,
        page: r.page,
        rang,
        solde: Some(m),
        debits: None,
        credits: None,
        date: suite
            .iter()
            .find(|j| j.date.is_some())
            .map(|j| (j.date.clone().unwrap(), rf(j))),
        bas: r.y + r.h / 2.0,
        h: r.h,
    })
}

/// La date imprimée juste après l'étiquette d'une ancre (« SOLDE AU 31/12/2025 »), du côté où
/// l'étiquette se lit : à sa droite, ou à sa gauche si elle s'écrit de droite à gauche.
fn date_de_l_etiquette<'a>(jetons: &[&'a Jeton], etiquette: &[&Jeton]) -> Option<&'a Jeton> {
    let x0 = etiquette.iter().map(|j| j.x0).fold(f64::INFINITY, f64::min);
    let x1 = etiquette
        .iter()
        .map(|j| j.x1)
        .fold(f64::NEG_INFINITY, f64::max);
    let rtl = etiquette.iter().any(|j| de_droite_a_gauche(&cle(&j.texte)));
    jetons
        .iter()
        .copied()
        .filter(|j| j.date.is_some())
        .filter(|j| if rtl { j.x1 <= x0 } else { j.x0 >= x1 })
        .min_by(|a, b| {
            let d = |j: &Jeton| if rtl { x0 - j.x1 } else { j.x0 - x1 };
            d(a).total_cmp(&d(b))
        })
}

fn lire_une_rangee(
    r: &Rangee,
    cols: &Colonnes,
    lx: &Lexique,
    mouvements: &mut Vec<Mouvement>,
    ancres: &mut Vec<Ancre>,
) {
    // Les montants de la rangée, par colonne.
    let mut par_colonne: BTreeMap<&str, Vec<&Jeton>> = BTreeMap::new();
    let mut autres: Vec<&Jeton> = Vec::new();
    for j in &r.jetons {
        match (montant(j), cols.montant_de(j)) {
            (Some(_), Some(c)) => par_colonne.entry(c).or_default().push(j),
            _ => autres.push(j),
        }
    }
    let sens_du_mot = sens_ecrit(&autres, lx);
    // Les dates : par la colonne de date la plus proche de leur centre.
    let (c_op, c_val) = (cols.de("date_operation"), cols.de("date_valeur"));
    let mut date_op: Option<&Jeton> = None;
    let mut date_val: Option<&Jeton> = None;
    for j in autres.iter().copied().filter(|j| est_une_date(j)) {
        if !cols.hors_des_montants(j) {
            continue;
        }
        let x = (j.x0 + j.x1) / 2.0;
        let vers_op = c_op.map(|c| (c.centre() - x).abs());
        let vers_val = c_val.map(|c| (c.centre() - x).abs());
        let est_valeur = match (vers_op, vers_val) {
            (Some(o), Some(v)) => v < o,
            (None, Some(_)) => date_op.is_some(),
            _ => date_op.is_some() && c_val.is_some(),
        };
        // Deux dates pour une colonne : la plus proche de son centre (« FRAIS TENUE COMPTE AU
        // 30/09/2026 » avant la date de valeur, relevé réel du 24 décembre 2026 : la date du
        // libellé prenait la place de la date de valeur, imprimée sous sa colonne).
        let (place, colonne) = if est_valeur {
            (&mut date_val, c_val)
        } else {
            (&mut date_op, c_op)
        };
        let ecart = |d: &Jeton| colonne.map(|c| (c.centre() - (d.x0 + d.x1) / 2.0).abs());
        if place.is_none_or(|d| ecart(j).zip(ecart(d)).is_some_and(|(n, a)| n < a)) {
            *place = Some(j);
        }
    }
    let mots: Vec<&Jeton> = autres
        .iter()
        .copied()
        .filter(|j| {
            !date_op.is_some_and(|d| std::ptr::eq(d, *j))
                && !date_val.is_some_and(|d| std::ptr::eq(d, *j))
        })
        .collect();

    // Un solde imprimé SOUS son étiquette (« SOLDE / الرصيد الجديد », puis le montant, puis
    // « au 30/09/2026 ») : la rangée qui suit de près une ancre de solde restée sans montant, et
    // qui ne porte qu'un montant dans une seule colonne (et au plus une date), le lui donne ; la
    // rangée suivante, une date seule, lui donne sa date.
    if let Some(a) = ancres.last_mut().filter(|a| {
        a.page == r.page
            && a.rang == mouvements.len()
            && !matches!(a.genre, GenreDAncre::Totaux)
            && a.debits.is_none()
            && a.credits.is_none()
            && (r.y - r.h / 2.0) - a.bas <= HAUTEURS_D_UN_COMPLEMENT * a.h.max(r.h)
    }) {
        let sans_mot = mots.iter().all(|j| cle(&j.texte).chars().count() <= 2);
        if a.solde.is_none() && sans_mot && par_colonne.len() == 1 {
            let (c, v) = par_colonne.iter().next().unwrap();
            let c = if matches!(*c, "debit" | "credit" | "solde") {
                *c
            } else {
                ""
            };
            a.solde = montant_de_cellule(v, c, sens_du_mot);
            if a.date.is_none() {
                a.date = date_op
                    .or(date_val)
                    .and_then(|j| j.date.clone().map(|d| (d, rf(j))));
            }
            a.bas = r.y + r.h / 2.0;
            return;
        }
        if a.solde.is_some() && a.date.is_none() && sans_mot && par_colonne.is_empty() {
            if let Some(j) = date_op.or(date_val) {
                a.date = j.date.clone().map(|d| (d, rf(j)));
                a.bas = r.y + r.h / 2.0;
                return;
            }
        }
    }

    // Une ancre : un solde, un total, un report — jamais un libellé.
    if let Some((genre, debut, fin)) = ancre_de_la_rangee(&mots, lx, date_op.is_none()) {
        let suite: Vec<&Jeton> = mots[..debut].iter().chain(&mots[fin..]).copied().collect();
        let sens_ancre = sens_ecrit(&suite, lx).or(sens_du_mot);
        let mut a = Ancre {
            genre: genre.clone(),
            page: r.page,
            rang: mouvements.len(),
            solde: None,
            debits: None,
            credits: None,
            // « SOLDE AU 31/12/2025 » : la date qui suit l'étiquette est celle du solde ; la date
            // de la rangée (01/01/2026, colonne Date) n'est que celle de l'écriture.
            date: date_de_l_etiquette(&autres, &mots[debut..fin])
                .or(date_op)
                .or(date_val)
                .and_then(|j| j.date.clone().map(|d| (d, rf(j)))),
            bas: r.y + r.h / 2.0,
            h: r.h,
        };
        let cellule = |c: &str| par_colonne.get(c).cloned().unwrap_or_default();
        match genre {
            GenreDAncre::Totaux => {
                a.debits = montant_de_cellule(&cellule("debit"), "", None);
                a.credits = montant_de_cellule(&cellule("credit"), "", None);
                // « Total des débits 54.928,899 » sous le tableau, le montant dans une autre
                // colonne : une étiquette d'un seul total prend le seul montant de sa rangée.
                let seul: Vec<&Jeton> = par_colonne.values().flatten().copied().collect();
                match roles_de_l_etiquette(&mots[debut..fin], lx).as_slice() {
                    ["debits"] if a.debits.is_none() => {
                        a.debits = montant_de_cellule(&seul, "", None);
                    }
                    ["credits"] if a.credits.is_none() => {
                        a.credits = montant_de_cellule(&seul, "", None);
                    }
                    _ => {}
                }
            }
            _ => {
                // Un report peut porter les cumuls (débit, crédit) ET le solde.
                let colonnes: Vec<&str> = par_colonne.keys().copied().collect();
                if colonnes.len() == 1 {
                    let c = colonnes[0];
                    a.solde = montant_de_cellule(&cellule(c), c, sens_ancre);
                } else {
                    a.solde = montant_de_cellule(&cellule("solde"), "solde", sens_ancre);
                    a.debits = montant_de_cellule(&cellule("debit"), "", None);
                    a.credits = montant_de_cellule(&cellule("credit"), "", None);
                }
            }
        }
        ancres.push(a);
        return;
    }

    let dans_les_mouvements: Vec<(&str, &Vec<&Jeton>)> = par_colonne
        .iter()
        .filter(|(c, _)| matches!(**c, "debit" | "credit" | "montant"))
        .map(|(c, v)| (*c, v))
        .collect();
    // Une ligne datée : par sa date d'opération, ou par sa seule date de valeur, SOUS l'en-tête
    // « Valeur », quand celle d'opération ne s'est pas lue (« 0B-12 » sur une photo) — son
    // montant reste imprimé, et la perdre casserait P01 et P02 sans raison ; sa date
    // d'opération reste absente.
    let valeur_sous_sa_colonne = date_val
        .zip(c_val)
        .is_some_and(|(j, c)| j.x0 < c.x1 && j.x1 > c.x0);
    if (date_op.is_some() || valeur_sous_sa_colonne) && !dans_les_mouvements.is_empty() {
        // Le sens écrit derrière le montant d'une colonne signée.
        let mut m = Mouvement {
            page: r.page,
            date_op: date_op.and_then(|j| j.date.clone().map(|d| (d, rf(j)))),
            jour_mois_op: date_op.and_then(|j| j.jour_mois.clone().map(|d| (d, rf(j)))),
            date_valeur: date_val.and_then(|j| j.date.clone().map(|d| (d, rf(j)))),
            libelle: Vec::new(),
            libelle_texte: Vec::new(),
            complement: Vec::new(),
            complement_texte: Vec::new(),
            code: None,
            mouvement: None,
            double: dans_les_mouvements.len() > 1,
            solde: None,
            bas: r.y + r.h / 2.0,
            h: r.h,
        };
        if !m.double {
            let (c, v) = dans_les_mouvements[0];
            let mot = if c == "montant" { sens_du_mot } else { None };
            m.mouvement = montant_de_cellule(v, c, mot);
        }
        if let Some(v) = par_colonne.get("solde") {
            m.solde = montant_de_cellule(v, "solde", None);
        }
        // Le code d'opération : UN mot court, imprimé avant la date d'opération et hors de la
        // colonne du libellé (relevé réel du 24 décembre 2026 : « 71 », « 53 », « 12 » en tête
        // de chaque ligne, sous aucun en-tête ; il passait pour le libellé, et le vrai libellé
        // pour son complément).
        let c_lib = cols.de("libelle");
        let avant_la_date: Vec<&Jeton> = date_op
            .map(|d| {
                mots.iter()
                    .copied()
                    .filter(|j| j.x1 <= d.x0 && c_lib.is_none_or(|c| j.x1 <= c.x0))
                    .collect()
            })
            .unwrap_or_default();
        if let [j] = avant_la_date.as_slice() {
            let t = j.texte.trim();
            if (1..=CODE_D_OPERATION_MAX).contains(&t.chars().count())
                && t.chars().all(|c| c.is_alphanumeric())
            {
                m.code = Some((t.to_string(), rf(j)));
            }
        }
        // Le libellé : les mots avant la première colonne de montants.
        let libelle: Vec<&Jeton> = mots
            .iter()
            .copied()
            .filter(|j| cols.hors_des_montants(j))
            .filter(|j| !m.code.as_ref().is_some_and(|(_, r)| *r == rf(j)))
            .filter(|j| sens_ecrit(&[*j], lx).is_none() || j.texte.chars().count() > 3)
            .collect();
        for j in &libelle {
            m.libelle.push(rf(j));
            m.libelle_texte.push(j.texte.trim().to_string());
        }
        mouvements.push(m);
        return;
    }

    // Une rangée de mots sous une ligne datée, proche : son complément. Pas après une ancre
    // (les totaux, un solde) venue sous la ligne : ce qui suit est le pied de la page (relevé
    // réel du 24 décembre 2026 : le RIB, le titulaire et l'avis à la clientèle, sous « TOTAUX »,
    // finissaient dans le complément de la dernière ligne).
    let ancre_apres = ancres.last().is_some_and(|a| a.rang == mouvements.len());
    if par_colonne.is_empty() && date_op.is_none() && !mots.is_empty() && !ancre_apres {
        if let Some(m) = mouvements.last_mut() {
            let haut = r.y - r.h / 2.0;
            if m.page == r.page && haut - m.bas <= HAUTEURS_D_UN_COMPLEMENT * m.h {
                for j in mots.iter().filter(|j| cols.hors_des_montants(j)) {
                    m.complement.push(rf(j));
                    m.complement_texte.push(j.texte.trim().to_string());
                }
                m.bas = r.y + r.h / 2.0;
            }
        }
    }
}

/* ======================================================= LES SOUS-COLONNES ===== */

/// La gouttière qui coupe le libellé en deux sous-colonnes (« PRLV LOYER | 632767393D ») : un
/// écart d'au moins `HAUTEURS_D_UNE_GOUTTIERE` hauteurs sur deux lignes au moins, et qu'aucun
/// mot d'aucune ligne ne traverse (une allée blanche verticale). Sinon, un seul libellé.
fn gouttiere(
    jetons_de: &dyn Fn(&RefJeton) -> Option<(f64, f64, f64)>,
    ms: &[Mouvement],
) -> Option<f64> {
    let mut coupes = Vec::new();
    let mut toutes: Vec<(f64, f64, f64)> = Vec::new();
    for m in ms {
        let boites: Vec<(f64, f64, f64)> = m.libelle.iter().filter_map(jetons_de).collect();
        toutes.extend(boites.iter().copied());
        if boites.len() < 2 {
            continue;
        }
        let h = boites.iter().map(|b| b.2).fold(0.0, f64::max);
        let mut meilleur: Option<(f64, f64)> = None;
        for w in boites.windows(2) {
            let ecart = w[1].0 - w[0].1;
            if ecart >= HAUTEURS_D_UNE_GOUTTIERE * h && meilleur.is_none_or(|(e, _)| ecart > e) {
                meilleur = Some((ecart, (w[0].1 + w[1].0) / 2.0));
            }
        }
        if let Some((_, x)) = meilleur {
            coupes.push(x);
        }
    }
    if coupes.len() < 2 {
        return None;
    }
    coupes.sort_by(|a, b| a.total_cmp(b));
    let x = coupes[coupes.len() / 2];
    let traverse = toutes.iter().any(|b| b.0 < x && b.1 > x);
    let premier = toutes.iter().map(|b| b.0).fold(f64::INFINITY, f64::min);
    // Une coupe avant tout mot n'en est pas une.
    (!traverse && x > premier).then_some(x)
}

/* ========================================================== LA FERMETURE ======= */

#[derive(Clone, Copy, Debug)]
struct Point {
    /// Le nombre de mouvements avant le point.
    rang: usize,
    v: i64,
    sens: Option<i8>,
}

/// Les sens qui ferment : chaque inconnu essayé dans les deux sens. Rend les suites qui
/// tiennent toutes les équations jouées.
#[allow(clippy::too_many_arguments)]
fn fermetures(
    initial: &Montant,
    mouvements: &[(i64, Option<i8>)],
    soldes: &[Option<Point>],
    points: &[Point],
    final_: &Point,
    totaux: (Option<i64>, Option<i64>),
    progressif: bool,
) -> Option<Vec<(Option<i8>, Vec<i8>)>> {
    let mut inconnus: Vec<usize> = mouvements
        .iter()
        .enumerate()
        .filter(|(_, m)| m.1.is_none())
        .map(|(i, _)| i)
        .collect();
    let initial_inconnu = initial.sens.is_none();
    let n = inconnus.len() + usize::from(initial_inconnu);
    if n > PLAFOND_DES_SENS {
        return None;
    }
    let tient = |calcule: i64, p: &Point| {
        calcule.abs() == p.v
            && p.sens
                .is_none_or(|s| calcule == 0 || calcule.signum() as i8 == s)
    };
    let mut ferment = Vec::new();
    for k in 0..(1u32 << n) {
        let bit = |b: usize| if (k >> b) & 1 == 1 { -1i8 } else { 1i8 };
        let s_init = initial.sens.unwrap_or_else(|| bit(inconnus.len()));
        let sens: Vec<i8> = mouvements
            .iter()
            .enumerate()
            .map(|(i, m)| {
                m.1.unwrap_or_else(|| bit(inconnus.iter().position(|&x| x == i).unwrap()))
            })
            .collect();
        let mut run = s_init as i64 * initial.v;
        let mut ok = true;
        let (mut deb, mut cre) = (0i64, 0i64);
        let mut pts = points.iter().peekable();
        for (i, (v, _)) in mouvements.iter().enumerate() {
            while let Some(p) = pts.peek() {
                if p.rang == i {
                    ok &= tient(run, p);
                    pts.next();
                } else {
                    break;
                }
            }
            run += sens[i] as i64 * v;
            if sens[i] < 0 {
                deb += v;
            } else {
                cre += v;
            }
            if progressif {
                if let Some(Some(p)) = soldes.get(i) {
                    ok &= tient(run, p);
                }
            }
        }
        for p in pts {
            ok &= tient(run, p);
        }
        ok &= tient(run, final_);
        // Les totaux imprimés comptent les mouvements, ou les mouvements ET l'ancien solde dans
        // sa colonne (« TOTAUX » qui reprennent le solde reporté) : l'un ou l'autre, jamais un
        // mélange ; l'ancien solde non nul rend les deux lectures distinctes.
        let (deb_r, cre_r) = if s_init < 0 {
            (deb + initial.v, cre)
        } else {
            (deb, cre + initial.v)
        };
        let totaux_tiennent =
            |d: i64, c: i64| totaux.0.is_none_or(|t| t == d) && totaux.1.is_none_or(|t| t == c);
        ok &= totaux_tiennent(deb, cre) || (initial.v != 0 && totaux_tiennent(deb_r, cre_r));
        if ok {
            ferment.push((initial_inconnu.then_some(s_init), sens.clone()));
        }
    }
    inconnus.clear();
    Some(ferment)
}

/* ============================================================ LE RELEVÉ ======== */

fn valeur(v: impl Into<String>, refs: Vec<RefJeton>, statut: &str) -> ValeurReleve {
    ValeurReleve {
        valeur: v.into(),
        refs,
        statut: statut.into(),
    }
}

/// Le nombre d'opérations que la pièce imprime (« Nombre d'opérations : 5. ») : l'entier qui
/// suit son étiquette, la ponctuation finale ôtée. Le premier lu, toutes pages confondues.
fn nombre_d_operations(rs: &[Rangee], lx: &Lexique) -> Option<(u64, RefJeton)> {
    if lx.nombre.is_empty() {
        return None;
    }
    for r in rs {
        for i in 0..r.jetons.len() {
            let Some((_, fin)) = lire_une_forme(&r.jetons, i, &lx.nombre, false) else {
                continue;
            };
            let suivant = r.jetons[fin..].iter().find(|j| !cle(&j.texte).is_empty())?;
            let t = suivant
                .texte
                .trim_end_matches(|c: char| !c.is_alphanumeric());
            if !t.is_empty() && t.chars().all(|c| c.is_ascii_digit()) {
                return t.parse().ok().map(|n| (n, rf(suivant)));
            }
            return None;
        }
    }
    None
}

pub fn lire_le_releve(entree: &EntreeReleve) -> SortieReleve {
    let absent = |r: &str| SortieReleve {
        statut: "absent".into(),
        raison: Some(r.into()),
        ..Default::default()
    };
    let Some(s) = structure(&entree.grille) else {
        return absent("structure du relevé non traduite (P12)");
    };
    let lx = lexique(entree, &s);
    let rs = rangees(&entree.jetons);
    let Some(lu) = lire(&rs, &lx) else {
        return SortieReleve {
            a_relire: en_tete_a_relire(&rs, &lx),
            ..absent("en-tête du tableau introuvable")
        };
    };
    let par_ref: HashMap<(u32, u32), &Jeton> = entree
        .jetons
        .iter()
        .map(|j| ((j.page, j.ordinal), j))
        .collect();
    let jeton = |r: &RefJeton| par_ref.get(&(r.page, r.ordinal)).copied();
    let mut out = SortieReleve {
        statut: "absent".into(),
        ..Default::default()
    };
    let champ = |m: &HashMap<String, String>, k: &str| m.get(k).cloned();

    // ---- L'en-tête de la pièce : la date, la banque.
    en_tete(entree, &s, &lx, &rs, &lu, &mut out);

    // ---- Les ancres, rangées par leur place.
    let premier_rang = 0usize;
    let dernier_rang = lu.mouvements.len();
    let pages: BTreeSet<u32> = lu.mouvements.iter().map(|m| m.page).collect();
    let mut initial: Option<(Montant, Option<(String, RefJeton)>)> = None;
    let mut final_: Option<(Montant, Option<(String, RefJeton)>)> = None;
    let mut points: Vec<Point> = Vec::new();
    let mut cumuls: Vec<(usize, Option<i64>, Option<i64>)> = Vec::new();
    let (mut total_debits, mut total_credits): (Option<Montant>, Option<Montant>) = (None, None);
    let mut contradiction = false;
    for a in &lu.ancres {
        let genre = match a.genre {
            GenreDAncre::Solde if a.rang == premier_rang && !lu.mouvements.is_empty() => {
                // Avant le premier mouvement : l'ancien solde — sauf en haut d'une page qui
                // suit, où c'est un report.
                if pages.first().is_none_or(|p| *p == a.page) {
                    GenreDAncre::Initial
                } else {
                    GenreDAncre::Intermediaire
                }
            }
            GenreDAncre::Solde if a.rang == dernier_rang => GenreDAncre::Final,
            GenreDAncre::Solde => GenreDAncre::Intermediaire,
            // Un report n'est un report qu'entre deux mouvements : avant le premier de la
            // première page, c'est l'ancien solde ; après le dernier, le nouveau.
            GenreDAncre::Intermediaire
                if a.rang == premier_rang
                    && !lu.mouvements.is_empty()
                    && pages.first().is_none_or(|p| *p == a.page) =>
            {
                GenreDAncre::Initial
            }
            GenreDAncre::Intermediaire if a.rang == dernier_rang && !lu.mouvements.is_empty() => {
                GenreDAncre::Final
            }
            ref g => g.clone(),
        };
        if a.solde.as_ref().is_some_and(|m| m.contradiction) {
            contradiction = true;
            continue;
        }
        match genre {
            GenreDAncre::Initial if initial.is_none() => {
                if let Some(m) = a.solde.clone() {
                    initial = Some((m, a.date.clone()));
                }
            }
            GenreDAncre::Final => {
                if let Some(m) = a.solde.clone() {
                    final_ = Some((m, a.date.clone()));
                }
                if a.debits.is_some() || a.credits.is_some() {
                    total_debits = total_debits.or(a.debits.clone());
                    total_credits = total_credits.or(a.credits.clone());
                }
            }
            GenreDAncre::Totaux => {
                total_debits = a.debits.clone().or(total_debits);
                total_credits = a.credits.clone().or(total_credits);
            }
            GenreDAncre::Intermediaire => {
                if let Some(m) = &a.solde {
                    points.push(Point {
                        rang: a.rang,
                        v: m.v,
                        sens: m.sens,
                    });
                }
                if a.debits.is_some() || a.credits.is_some() {
                    cumuls.push((
                        a.rang,
                        a.debits.as_ref().map(|m| m.v),
                        a.credits.as_ref().map(|m| m.v),
                    ));
                }
            }
            _ => {}
        }
    }

    // ---- La période : imprimée, sinon les dates des soldes.
    let periode_debut = entree
        .periode
        .as_ref()
        .and_then(|p| p.debut.clone())
        .or_else(|| {
            initial
                .as_ref()
                .and_then(|i| i.1.as_ref().map(|d| d.0.clone()))
        });
    let periode_fin = entree
        .periode
        .as_ref()
        .and_then(|p| p.fin.clone())
        .or_else(|| {
            final_
                .as_ref()
                .and_then(|f| f.1.as_ref().map(|d| d.0.clone()))
        });
    let periode = periode_debut.as_deref().zip(periode_fin.as_deref());

    // ---- Les lignes : dates, libellés, natures, références.
    let boite = |r: &RefJeton| jeton(r).map(|j| (j.x0, j.x1, j.y1 - j.y0));
    let coupe = gouttiere(&boite, &lu.mouvements);
    let mut lignes: Vec<BTreeMap<String, ValeurReleve>> = Vec::new();
    let regle = |r: &str| s.regles.get(r).cloned();
    let mut p07_casse = false;
    let mut p12_casse = false;
    for m in &lu.mouvements {
        let mut l: BTreeMap<String, ValeurReleve> = BTreeMap::new();
        let date = m.date_op.clone().or_else(|| {
            m.jour_mois_op.as_ref().and_then(|(jm, r)| {
                dater(jm, m.date_valeur.as_ref().map(|d| d.0.as_str()), periode)
                    .map(|d| (d, r.clone()))
            })
        });
        if let (Some(c), Some((d, r))) = (champ(&s.lignes, "date_operation"), date.clone()) {
            let dans = periode.is_none_or(|(a, b)| d.as_str() >= a && d.as_str() <= b);
            let statut = if regle("periode").is_some() && !dans {
                p07_casse = true;
                "signale"
            } else {
                "conforme"
            };
            l.insert(c, valeur(d, vec![r], statut));
        }
        if let (Some(c), Some((d, r))) = (champ(&s.lignes, "date_valeur"), m.date_valeur.clone()) {
            l.insert(c, valeur(d, vec![r], "conforme"));
        }
        if let (Some(c), Some((code, r))) = (champ(&s.lignes, "code"), m.code.clone()) {
            l.insert(c, valeur(code, vec![r], "conforme"));
        }
        // Les mots de la ligne, en deux sous-colonnes si une gouttière les coupe.
        let mots: Vec<(&RefJeton, &String)> =
            m.libelle.iter().zip(m.libelle_texte.iter()).collect();
        let (principal, second): (Vec<_>, Vec<_>) = mots.iter().partition(|(r, _)| {
            coupe.is_none_or(|x| jeton(r).is_some_and(|j| (j.x0 + j.x1) / 2.0 < x))
        });
        let jetons_de = |v: &[&(&RefJeton, &String)]| -> Vec<&Jeton> {
            v.iter().filter_map(|(r, _)| jeton(r)).collect()
        };
        let tous: Vec<&Jeton> = jetons_de(&mots.iter().collect::<Vec<_>>());
        let incertain = tous.iter().any(|j| j.incertain(&entree.pack));
        let texte_statut = if incertain { "signale" } else { "conforme" };
        if let Some(c) = champ(&s.lignes, "libelle") {
            if !principal.is_empty() {
                l.insert(
                    c,
                    valeur(
                        principal
                            .iter()
                            .map(|(_, t)| t.as_str())
                            .collect::<Vec<_>>()
                            .join(" "),
                        principal.iter().map(|(r, _)| (*r).clone()).collect(),
                        texte_statut,
                    ),
                );
            }
        }
        let mut complement: Vec<(RefJeton, String)> = second
            .iter()
            .map(|(r, t)| ((*r).clone(), (*t).clone()))
            .collect();
        complement.extend(
            m.complement
                .iter()
                .cloned()
                .zip(m.complement_texte.iter().cloned()),
        );
        if let Some(c) = champ(&s.lignes, "complement") {
            if !complement.is_empty() {
                l.insert(
                    c,
                    valeur(
                        complement
                            .iter()
                            .map(|(_, t)| t.as_str())
                            .collect::<Vec<_>>()
                            .join(" "),
                        complement.iter().map(|(r, _)| r.clone()).collect(),
                        texte_statut,
                    ),
                );
            }
        }
        // La nature, et la référence : collée à sa forme, ou un mot-référence de la ligne.
        let mut tous_complements: Vec<&Jeton> = tous.clone();
        tous_complements.extend(m.complement.iter().filter_map(&jeton));
        // La pièce liée : le mot qui suit son repère (« FACT FAC-2026-12 »).
        let mut lie: Option<(u32, u32)> = None;
        if let Some(c) = champ(&s.lignes, "lien") {
            let lien = (0..tous_complements.len()).find_map(|i| {
                let (_, f) = lire_une_forme(&tous_complements, i, &lx.lien, false)?;
                tous_complements.get(f).copied().filter(|j| {
                    montant(j).is_none()
                        && !est_une_date(j)
                        && j.texte.chars().any(|c| c.is_ascii_digit())
                })
            });
            if let Some(j) = lien {
                lie = Some((j.page, j.ordinal));
                l.insert(c, valeur(j.texte.trim(), vec![rf(j)], "conforme"));
            }
        }
        if let Some((code, refs, colle, fin)) = nature_de_la_ligne(&tous_complements, &lx) {
            // Un repère du numéro de chèque qui prolonge la nature (« CHEQUE N° 4490345 »).
            let debut = refs
                .first()
                .and_then(|r| {
                    tous_complements
                        .iter()
                        .position(|j| j.page == r.page && j.ordinal == r.ordinal)
                })
                .unwrap_or(0);
            let fin = lire_une_forme(&tous_complements, debut, &lx.cheque, false)
                .map_or(fin, |(_, f)| f.max(fin));
            if let Some(c) = champ(&s.lignes, "nature") {
                l.insert(c, valeur(code.clone(), refs, "conforme"));
            }
            let suivant = tous_complements.get(fin).copied();
            let numero = colle.clone().or_else(|| {
                suivant
                    .filter(|j| j.texte.trim().chars().all(|c| c.is_ascii_digit()))
                    .map(|j| (j.texte.trim().to_string(), rf(j)))
            });
            if let Some((n, r)) = numero {
                let cheque = champ(&s.lignes, "cheque").filter(|_| {
                    lx.natures.iter().any(|(k, _)| k == &code)
                        && champ_de_nature_cheque(&code, &s, entree)
                });
                // « CARTE 0417 » imprime les derniers chiffres de la carte, les mêmes à chaque
                // paiement : la nature le dit (`chiffres_de_carte`), ce n'est pas une référence.
                let de_la_carte = n.chars().count() < LONGUEUR_D_UNE_REFERENCE
                    && entree
                        .natures
                        .iter()
                        .any(|x| x.code == code && x.chiffres_de_carte);
                let cible =
                    cheque.or_else(|| champ(&s.lignes, "reference").filter(|_| !de_la_carte));
                if let Some(c) = cible {
                    l.insert(c, valeur(n, vec![r], "conforme"));
                }
            }
        }
        if let Some(c) = champ(&s.lignes, "reference") {
            if let std::collections::btree_map::Entry::Vacant(e) = l.entry(c) {
                if let Some(j) = tous_complements
                    .iter()
                    .copied()
                    .find(|j| est_une_reference(j) && lie != Some((j.page, j.ordinal)))
                {
                    e.insert(valeur(j.texte.trim(), vec![rf(j)], "conforme"));
                }
            }
        }
        if m.double {
            p12_casse = true;
        }
        lignes.push(l);
    }

    // ---- La fermeture.
    let mvts: Vec<(i64, Option<i8>)> = lu
        .mouvements
        .iter()
        .map(|m| {
            m.mouvement
                .as_ref()
                .map(|x| (x.v, x.sens))
                .unwrap_or((0, None))
        })
        .collect();
    let lisibles = lu
        .mouvements
        .iter()
        .all(|m| m.mouvement.as_ref().is_some_and(|x| !x.contradiction) && !m.double);
    let soldes: Vec<Option<Point>> = lu
        .mouvements
        .iter()
        .enumerate()
        .map(|(i, m)| {
            m.solde.as_ref().map(|x| Point {
                rang: i + 1,
                v: x.v,
                sens: x.sens,
            })
        })
        .collect();
    let progressif = regle("solde_progressif").is_some();
    let a_des_soldes = soldes.iter().any(|x| x.is_some());
    let totaux = (
        total_debits
            .as_ref()
            .map(|m| m.v)
            .filter(|_| regle("totaux").is_some()),
        total_credits
            .as_ref()
            .map(|m| m.v)
            .filter(|_| regle("totaux").is_some()),
    );
    let points_joues: Vec<Point> = if regle("report").is_some() {
        points.clone()
    } else {
        Vec::new()
    };
    let solutions = match (&initial, &final_, lisibles, regle("fermeture")) {
        (Some((i, _)), Some((f, _)), true, Some(_)) if !lu.mouvements.is_empty() => fermetures(
            i,
            &mvts,
            &soldes,
            &points_joues,
            &Point {
                rang: lu.mouvements.len(),
                v: f.v,
                sens: f.sens,
            },
            totaux,
            progressif,
        ),
        _ => None,
    };
    let unique = solutions
        .as_ref()
        .filter(|x| x.len() == 1)
        .map(|x| x[0].clone());
    // Le nombre d'opérations imprimé compte les lignes lues : une ligne manquée casse la preuve.
    let nombre = nombre_d_operations(&rs, &lx).filter(|_| regle("totaux").is_some());
    let nombre_casse = nombre
        .as_ref()
        .is_some_and(|(n, _)| *n != lu.mouvements.len() as u64);
    // Une rangée qui porte un montant de mouvement sans être comptée : une opération a pu se
    // perdre, le relevé ne se prouve pas sans elle.
    let perdues = operations_perdues(&lu);
    let ferme = unique.is_some()
        && !p07_casse
        && !p12_casse
        && !contradiction
        && !nombre_casse
        && perdues.is_empty();

    // Les sens retenus : ceux que la pièce imprime, et ceux que la fermeture seule fixe.
    let sens_retenus: Vec<Option<i8>> = match &unique {
        Some((_, s)) => s.iter().map(|x| Some(*x)).collect(),
        None => mvts.iter().map(|m| m.1).collect(),
    };
    let s_init = initial
        .as_ref()
        .and_then(|(m, _)| m.sens.or(unique.as_ref().and_then(|u| u.0)));

    // ---- P03, ligne par ligne : le solde de la ligne se déduit-il du précédent ?
    let mut precedent: Option<i64> = initial
        .as_ref()
        .and_then(|(m, _)| s_init.map(|s| s as i64 * m.v));
    let mut prouvees = vec![false; lu.mouvements.len()];
    for (i, m) in lu.mouvements.iter().enumerate() {
        let lu_solde = m.solde.as_ref();
        let mv = m.mouvement.as_ref();
        let calcule = match (precedent, mv, sens_retenus[i]) {
            (Some(p), Some(x), Some(s)) if !x.contradiction && !m.double => {
                Some(p + s as i64 * x.v)
            }
            _ => None,
        };
        let ok = match (calcule, lu_solde) {
            (Some(c), Some(x)) => {
                c.abs() == x.v && x.sens.is_none_or(|s| c == 0 || c.signum() as i8 == s)
            }
            _ => false,
        };
        if progressif && a_des_soldes {
            if ok {
                prouvees[i] = true;
            } else {
                out.ecarts.push(i);
            }
        }
        // Le solde suivant part de ce qui est lu : une erreur ne se propage pas.
        // Un solde lu sans sens prend celui du calcul, sinon celui du solde d'avant.
        precedent = match (lu_solde, calcule) {
            (Some(x), Some(c)) if c.abs() == x.v => Some(c),
            (Some(x), c) => x
                .sens
                .map(i64::from)
                .or_else(|| c.or(precedent).map(|v| if v < 0 { -1 } else { 1 }))
                .map(|s| s * x.v),
            (None, c) => c,
        };
    }

    // ---- R2 : les cases d'une ligne qui casse la chaîne des soldes, à relire en grand : son
    // mouvement, son solde et le solde d'avant (l'ancien solde pour la première). Une seule case
    // mal lue casse sa ligne (un mouvement) ou deux lignes de suite (un solde) : elle est parmi
    // celles-ci. La relecture n'est gardée que si toute la chaîne se referme.
    let cases_des_ecarts: Vec<RefJeton> = out
        .ecarts
        .iter()
        .flat_map(|&i| {
            let m = &lu.mouvements[i];
            let avant = match i {
                0 => initial.as_ref().map(|(x, _)| x),
                _ => lu.mouvements[i - 1].solde.as_ref(),
            };
            [m.mouvement.as_ref(), m.solde.as_ref(), avant]
                .into_iter()
                .flatten()
                .flat_map(|x| x.refs.clone())
                .collect::<Vec<_>>()
        })
        .fold(Vec::new(), |mut v, r| {
            if !v
                .iter()
                .any(|x: &RefJeton| x.page == r.page && x.ordinal == r.ordinal)
            {
                v.push(r);
            }
            v
        });

    // ---- P14 : la TVA d'une commission ou de frais, sur la ligne voisine. Jouée AVANT les
    // statuts : une TVA qu'aucune base ne justifie ne laisse rien « prouvé » (règle 0FP).
    let p14 = tva_des_frais(entree, &s, &lu.mouvements, &lignes, &sens_retenus);
    let ferme = ferme && p14 != Some(false);

    // ---- Les montants des lignes, et leur statut.
    for (i, m) in lu.mouvements.iter().enumerate() {
        let l = &mut lignes[i];
        let prouve = (ferme || prouvees[i]) && !entree.tronque;
        let statut = if prouve { "prouve" } else { "signale" };
        if let Some(x) = m.mouvement.as_ref().filter(|x| !x.contradiction) {
            if let Some(sens) = sens_retenus[i] {
                let role = if sens < 0 { "debit" } else { "credit" };
                if let Some(c) = champ(&s.lignes, role) {
                    l.insert(c, valeur(x.v.to_string(), x.refs.clone(), statut));
                }
                if let (Some(c), Some(code)) = (
                    champ(&s.lignes, "sens"),
                    if sens < 0 {
                        s_debit(&entree.grille, &s)
                    } else {
                        s_credit(&entree.grille, &s)
                    },
                ) {
                    l.insert(c, valeur(code, x.refs.clone(), statut));
                }
            }
        }
        if let Some(x) = &m.solde {
            if let Some(c) = champ(&s.lignes, "solde") {
                l.insert(c, valeur(x.v.to_string(), x.refs.clone(), statut));
            }
        }
    }

    // ---- Les preuves jouées.
    let joue = |out: &mut SortieReleve, r: &str, ok: bool| {
        if let Some(code) = regle(r) {
            out.preuves
                .insert(code, if ok { "ferme" } else { "casse" }.into());
        }
    };
    if initial.is_some() && final_.is_some() && solutions.is_some() {
        joue(&mut out, "fermeture", unique.is_some());
    }
    if totaux.0.is_some() || totaux.1.is_some() || nombre.is_some() {
        joue(&mut out, "totaux", unique.is_some() && !nombre_casse);
    }
    if progressif && a_des_soldes {
        let sans_ecart = out.ecarts.is_empty();
        joue(&mut out, "solde_progressif", sans_ecart);
    }
    if !points_joues.is_empty() {
        joue(&mut out, "report", unique.is_some());
    }
    if periode.is_some() {
        joue(&mut out, "periode", !p07_casse);
    }
    joue(&mut out, "un_seul_sens", !p12_casse);
    if let Some(ok) = p14 {
        joue(&mut out, "tva_des_frais", ok);
    }
    let _ = cumuls;

    // ---- L'en-tête du relevé : soldes, totaux, dates.
    let statut_tete = if ferme && !entree.tronque {
        "prouve"
    } else {
        "conforme"
    };
    if let Some((m, d)) = &initial {
        if let Some(c) = champ(&s.soldes, "initial") {
            out.champs
                .insert(c, valeur(m.v.to_string(), m.refs.clone(), statut_tete));
        }
        if let (Some(c), Some(sens)) = (champ(&s.soldes, "sens_initial"), s_init) {
            if let Some(code) = code_de_sens(&entree.grille, &s, sens) {
                let st = if m.sens.is_some() {
                    statut_tete
                } else if ferme && !entree.tronque {
                    "prouve"
                } else {
                    ""
                };
                if !st.is_empty() {
                    out.champs.insert(c, valeur(code, m.refs.clone(), st));
                }
            }
        }
        if let (Some(c), Some((dd, r))) = (champ(&s.soldes, "date_initial"), d) {
            out.champs
                .insert(c, valeur(dd.clone(), vec![r.clone()], "conforme"));
        }
    }
    if let Some((m, d)) = &final_ {
        if let Some(c) = champ(&s.soldes, "final") {
            out.champs
                .insert(c, valeur(m.v.to_string(), m.refs.clone(), statut_tete));
        }
        let s_fin = m.sens.or_else(|| {
            // La fermeture fixe le sens du nouveau solde : celui du calcul.
            unique.as_ref().and_then(|(si, sens)| {
                let i0 = initial.as_ref()?;
                let s0 = i0.0.sens.or(*si)? as i64;
                let run = s0 * i0.0.v
                    + sens
                        .iter()
                        .zip(mvts.iter())
                        .map(|(s, (v, _))| *s as i64 * v)
                        .sum::<i64>();
                (run != 0).then(|| run.signum() as i8)
            })
        });
        if let (Some(c), Some(sens)) = (champ(&s.soldes, "sens_final"), s_fin) {
            if let Some(code) = code_de_sens(&entree.grille, &s, sens) {
                let st = if m.sens.is_some() {
                    statut_tete
                } else if ferme && !entree.tronque {
                    "prouve"
                } else {
                    ""
                };
                if !st.is_empty() {
                    out.champs.insert(c, valeur(code, m.refs.clone(), st));
                }
            }
        }
        if let (Some(c), Some((dd, r))) = (champ(&s.soldes, "date_final"), d) {
            out.champs
                .insert(c, valeur(dd.clone(), vec![r.clone()], "conforme"));
        }
    }
    if let (Some(c), Some((n, r))) = (champ(&s.totaux, "nombre"), &nombre) {
        let st = if nombre_casse { "signale" } else { statut_tete };
        out.champs
            .insert(c, valeur(n.to_string(), vec![r.clone()], st));
    }
    for (role, m) in [("debits", &total_debits), ("credits", &total_credits)] {
        if let (Some(c), Some(m)) = (champ(&s.totaux, role), m) {
            out.champs
                .insert(c, valeur(m.v.to_string(), m.refs.clone(), statut_tete));
        }
    }

    out.lignes = lignes;
    out.statut = if lu.mouvements.is_empty() {
        "absent".into()
    } else if ferme && !entree.tronque {
        "prouve".into()
    } else {
        "signale".into()
    };
    out.raison = if entree.tronque {
        Some("lecture tronquée : des pages n'ont pas été lues".into())
    } else if lu.mouvements.is_empty() {
        Some("aucun mouvement lu".into())
    } else if contradiction {
        Some("le sens d'un solde se contredit".into())
    } else if initial.is_none() || final_.is_none() {
        Some("ancien ou nouveau solde introuvable".into())
    } else if !lisibles {
        Some("un mouvement illisible".into())
    } else if solutions.as_ref().is_some_and(|x| x.len() > 1) {
        Some("plusieurs sens des mouvements ferment le relevé".into())
    } else if solutions.is_none() {
        Some("trop de sens inconnus".into())
    } else if !ferme {
        Some(if !perdues.is_empty() {
            "un montant imprimé dans une colonne de mouvement n'est compté dans aucune opération"
                .into()
        } else if nombre_casse {
            "le nombre d'opérations imprimé ne compte pas les lignes lues".into()
        } else if !out.ecarts.is_empty() {
            "un solde ne se déduit pas du précédent".into()
        } else if p07_casse {
            "une opération hors de la période".into()
        } else {
            "le relevé ne se ferme pas".into()
        })
    } else {
        None
    };
    if out.statut != "prouve" && !entree.tronque {
        out.a_relire = muets_de_l_en_tete(&rs, &lx);
        out.a_relire.extend(cases_des_ecarts);
        for r in perdues {
            if !out.a_relire.contains(&r) {
                out.a_relire.push(r);
            }
        }
    }
    out
}

fn code_de_sens(g: &Grille, s: &Structure, sens: i8) -> Option<String> {
    if sens < 0 {
        s_debit(g, s).map(str::to_string)
    } else {
        s_credit(g, s).map(str::to_string)
    }
}

/// La nature est-elle celle d'un chèque ? Celle dont une forme est un repère du champ
/// « n° de chèque » (« Chq », « CHQ N° ») : aucun code n'est écrit ici.
fn champ_de_nature_cheque(code: &str, s: &Structure, entree: &EntreeReleve) -> bool {
    let reperes: BTreeSet<String> = formes_du_champ(&entree.grille, s.lignes.get("cheque"))
        .into_iter()
        .map(|f| f.cle)
        .collect();
    let Some(champ) = entree
        .grille
        .champs
        .iter()
        .find(|c| Some(&c.code) == s.lignes.get("nature"))
    else {
        return false;
    };
    champ
        .valeurs
        .iter()
        .filter(|v| v.code == code)
        .any(|v| v.formes.iter().any(|f| reperes.contains(&cle(f))))
}

/// P14 : chaque ligne de TVA est le produit, par UN taux du barème (à la tolérance du pack),
/// d'une commission ou de frais de même sens, voisine ou passée le même jour (« TVA SUR … P2P3 »
/// imprimée avant « CION … P1 » et « CION … P2P3 ») ; deux lignes de TVA ne reprennent jamais la
/// même base. Rend `None` sans ligne de TVA à juger.
fn tva_des_frais(
    entree: &EntreeReleve,
    s: &Structure,
    ms: &[Mouvement],
    lignes: &[BTreeMap<String, ValeurReleve>],
    sens: &[Option<i8>],
) -> Option<bool> {
    let (bareme, nature_tva) = s.tva.as_ref()?;
    let taux = entree.pack.baremes.get(bareme)?;
    let champ_nature = s.lignes.get("nature")?;
    let nature = |i: usize| {
        lignes
            .get(i)
            .and_then(|l| l.get(champ_nature))
            .map(|v| v.valeur.as_str())
    };
    let soumise = |code: &str| {
        entree
            .natures
            .iter()
            .any(|n| n.code == code && n.soumise_a_tva)
    };
    let jour = |i: usize| ms[i].date_op.as_ref().map(|d| d.0.as_str());
    // Les bases possibles d'une ligne de TVA : les frais de même sens, voisins ou du même jour,
    // dont UN seul taux du barème donne la TVA lue.
    let ferme = |t: &Montant, f: &Montant| {
        taux.iter()
            .filter(|b| {
                ((f.v as i128 * b.ppm as i128 + 500_000) / 1_000_000 - t.v as i128).abs()
                    <= entree.pack.tolerance as i128
            })
            .count()
            == 1
    };
    let tvas: Vec<usize> = (0..ms.len())
        .filter(|&i| nature(i) == Some(nature_tva.as_str()))
        .collect();
    if tvas.is_empty() {
        return None;
    }
    let mut candidates: Vec<Vec<usize>> = Vec::new();
    for &i in &tvas {
        let Some(t) = ms[i].mouvement.as_ref() else {
            return Some(false);
        };
        let c: Vec<usize> = (0..ms.len())
            .filter(|&k| k != i && nature(k).is_some_and(soumise) && sens[k] == sens[i])
            .filter(|&k| k + 1 == i || i + 1 == k || (jour(i).is_some() && jour(k) == jour(i)))
            .filter(|&k| ms[k].mouvement.as_ref().is_some_and(|f| ferme(t, f)))
            .collect();
        candidates.push(c);
    }
    // Un couplage : chaque TVA à une base distincte. Chemins augmentants (Kuhn) : polynomial,
    // là où une recherche exhaustive explose sur des frais du jour de même montant.
    fn augmenter(
        t: usize,
        c: &[Vec<usize>],
        vus: &mut [bool],
        base_de: &mut [Option<usize>],
    ) -> bool {
        for &k in &c[t] {
            if vus[k] {
                continue;
            }
            vus[k] = true;
            if base_de[k].is_none_or(|autre| augmenter(autre, c, vus, base_de)) {
                base_de[k] = Some(t);
                return true;
            }
        }
        false
    }
    let mut base_de: Vec<Option<usize>> = vec![None; ms.len()];
    Some((0..candidates.len()).all(|t| {
        let mut vus = vec![false; ms.len()];
        augmenter(t, &candidates, &mut vus, &mut base_de)
    }))
}

/// L'en-tête de la pièce : la date d'édition (une date au-dessus du tableau, sous ou à côté
/// de son étiquette), et la banque (une enseigne, et le code banque du RIB).
fn en_tete(
    entree: &EntreeReleve,
    s: &Structure,
    lx: &Lexique,
    rs: &[Rangee],
    lu: &Lu,
    out: &mut SortieReleve,
) {
    let cartouche: Vec<&Rangee> = lu.cartouche.iter().map(|&i| &rs[i]).collect();
    // La date : une date du cartouche dont l'étiquette est à sa gauche, sur sa rangée, ou
    // au-dessus d'elle (jusqu'à trois rangées), dans sa colonne.
    if let Some(c) = s.en_tete.get("date") {
        let mut dates: Vec<(String, RefJeton)> = Vec::new();
        for (k, r) in cartouche.iter().enumerate() {
            for (i, j) in r.jetons.iter().enumerate() {
                let Some(d) = j.date.clone() else { continue };
                let a_gauche = (0..i).any(|g| {
                    lire_une_forme(&r.jetons, g, &lx.date_d_en_tete, false)
                        .is_some_and(|(_, f)| f == i)
                });
                let dessus = cartouche[..k]
                    .iter()
                    .rev()
                    .take(RANGEES_D_UNE_ETIQUETTE)
                    .any(|h| {
                        h.page == r.page
                            && h.jetons.iter().enumerate().any(|(g, e)| {
                                e.x0 < j.x1
                                    && e.x1 > j.x0
                                    && lire_une_forme(&h.jetons, g, &lx.date_d_en_tete, false)
                                        .is_some()
                            })
                    });
                if a_gauche || dessus {
                    dates.push((d, rf(j)));
                }
            }
        }
        let distinctes: BTreeSet<&String> = dates.iter().map(|d| &d.0).collect();
        if distinctes.len() == 1 {
            let (d, r) = dates[0].clone();
            out.champs.insert(c.clone(), valeur(d, vec![r], "conforme"));
        }
    }
    // La banque : la première enseigne qui porte un mot de banque, et le code du RIB.
    let Some(c) = s.en_tete.get("banque") else {
        return;
    };
    let mut enseigne: Option<(String, Vec<RefJeton>)> = None;
    'r: for r in &cartouche {
        for (i, _) in r.jetons.iter().enumerate() {
            if lire_une_forme(&r.jetons, i, &lx.mots_de_banque, false).is_some() {
                // Le groupe de mots serrés autour du mot de banque.
                let h = r.h;
                let (mut a, mut b) = (i, i);
                while a > 0
                    && r.jetons[a].x0 - r.jetons[a - 1].x1
                        < HAUTEURS_ENTRE_LES_MOTS_D_UNE_ENSEIGNE * h
                {
                    a -= 1;
                }
                while b + 1 < r.jetons.len()
                    && r.jetons[b + 1].x0 - r.jetons[b].x1
                        < HAUTEURS_ENTRE_LES_MOTS_D_UNE_ENSEIGNE * h
                {
                    b += 1;
                }
                let groupe = &r.jetons[a..=b];
                if groupe
                    .iter()
                    .any(|j| montant(j).is_some() || est_une_date(j))
                {
                    continue;
                }
                enseigne = Some((
                    groupe
                        .iter()
                        .map(|j| j.texte.trim())
                        .collect::<Vec<_>>()
                        .join(" "),
                    groupe.iter().map(|j| rf(j)).collect(),
                ));
                break 'r;
            }
        }
    }
    let format_rib = s
        .en_tete
        .get("rib")
        .and_then(|code| entree.grille.champs.iter().find(|c| &c.code == code))
        .and_then(|c| c.format_code.clone());
    let rib = format_rib.and_then(|f| {
        entree
            .jetons
            .iter()
            .flat_map(|j| j.identifiants.iter().map(move |i| (i, j)))
            .find(|(i, _)| i.format == f)
            .map(|(i, j)| (i.valeur.clone(), rf(j)))
    });
    let banque = rib
        .as_ref()
        .and_then(|(v, _)| entree.banques.iter().find(|b| v.starts_with(&b.code)));
    match (enseigne, banque) {
        (Some((nom, refs)), Some(b)) => {
            let k = cle(&nom);
            let confirme = b.enseignes.iter().chain(std::iter::once(&b.nom)).any(|e| {
                let e = cle(e);
                !e.is_empty() && (k.contains(&e) || e.contains(&k))
            });
            out.champs.insert(
                c.clone(),
                valeur(nom, refs, if confirme { "conforme" } else { "signale" }),
            );
        }
        (Some((nom, refs)), None) => {
            out.champs.insert(c.clone(), valeur(nom, refs, "conforme"));
        }
        (None, Some(b)) => {
            let r = rib.map(|x| x.1).into_iter().collect();
            out.champs
                .insert(c.clone(), valeur(b.nom.clone(), r, "deduit"));
        }
        (None, None) => {}
    }
}

/// L'entrée JSON, la sortie JSON : le point d'entrée du WebAssembly.
pub fn releve_json(entree: &str) -> String {
    let sortie = match serde_json::from_str::<EntreeReleve>(entree) {
        Ok(e) => lire_le_releve(&e),
        Err(e) => SortieReleve {
            statut: "absent".into(),
            raison: Some(format!("entrée invalide : {e}")),
            ..Default::default()
        },
    };
    crate::reperes::oublier_les_normes();
    serde_json::to_string(&sortie).unwrap_or_default()
}
