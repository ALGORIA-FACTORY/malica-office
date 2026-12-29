//! L'anneau 1 : les lignes d'articles, prouvées à partir du centre.
//!
//! Preuve `{"op":"lignes", …}` (contrat §2). Déterministe, sans IA :
//! 1. les jetons se regroupent en rangées (même page, recouvrement vertical de
//!    plus de la moitié de la hauteur) ;
//! 2. une rangée est une ligne d'article si elle porte, de gauche à droite, une
//!    quantité q (lecture quelconque), un prix p et un montant m (lectures fortes)
//!    avec m = arrondi(q × p × (1 − r)) à la tolérance du pack près, r étant un
//!    taux de remise lu sur la rangée (jeton marqué « % »), sinon 0 ;
//! 3. la somme EXACTE des montants retenus doit valoir la valeur PROUVÉE du total
//!    au centre. Une seule combinaison (en valeurs) qui ferme : `prouve` ; aucune ou
//!    plusieurs : `signale`.
//!
//! Une grille dont les prix s'impriment TTC (« PU TTC 32,000 », montant HT « 26,891 »)
//! le déclare par la clé `prix_ttc` de l'op : la rangée ferme alors aussi par
//! m = arrondi(q × p × (1 − r) ÷ (1 + t)), t un taux du barème de la grille, et la ligne
//! rend son prix comme TTC (`prix_ttc`). Sans la clé, rien ne change.
//!
//! Quand cette stratégie ne prouve pas (une cellule perdue par l'OCR), la lecture
//! « du milieu vers les bords » (`milieu`) prend le relais : elle apprend la règle du
//! tableau de sa rangée la mieux expliquée, et peut déduire une cellule manquante.
//!
//! Non bloquant : cette preuve lit la sortie du centre et ne la modifie jamais.
//! Aucune constante réglementaire : le barème vient du pack (R4).

mod colonnes;
mod milieu;

use crate::entree::{Entree, Grille, Jeton, LexiqueDesLignes};
use crate::valeurs::{div_arrondi, CENT, PPM};
use crate::{ChampSortie, RefJeton};
use regex::Regex;
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

/// Le nom de l'op dans le langage des preuves.
pub const OP: &str = "lignes";

/// Les formes d'équation de ligne que le moteur sait jouer ; la grille déclare les siennes
/// (`formes` de la preuve). q × p = m ; q × p × (1 − r) = m ; q × p ÷ (1 + t) = m.
const FORME_PRODUIT: &str = "produit";
const FORME_PRODUIT_REMISE: &str = "produit_remise";
const FORME_PRODUIT_TTC: &str = "produit_ttc";
const FORMES: [&str; 3] = [FORME_PRODUIT, FORME_PRODUIT_REMISE, FORME_PRODUIT_TTC];

/// Plafond des combinaisons de triplets explorées ; au-delà, les lignes sont signalées.
const PLAFOND_COMBINAISONS: u64 = 100_000;

#[derive(Serialize, Clone)]
pub struct Cite {
    pub valeur: String,
    pub refs: Vec<RefJeton>,
    /// `lu` (la valeur est celle du jeton cité), `deduit` (aucun jeton : la valeur est
    /// déduite de la rangée et de la somme) ou `incertain` (une désignation dont un
    /// caractère est lu sans assurance : montrée, non vérifiée). Rendu par la lecture du milieu seulement ;
    /// absent, la cellule est lue.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub statut: Option<&'static str>,
    /// Pour une cellule déduite : l'endroit où elle devrait être imprimée (colonne ×
    /// bande de la rangée), pour une relecture ciblée.
    #[serde(rename = "case", skip_serializing_if = "Option::is_none")]
    pub case_: Option<Case>,
    /// Pour une cellule issue d'une case collée (`statut` « coupe ») : la coupe retenue,
    /// en caractères à gauche du jeton cité.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub coupe: Option<usize>,
}

/// Un rectangle de la page, en coordonnées du plan.
#[derive(Serialize, Clone)]
pub struct Case {
    pub page: u32,
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
}

impl Cite {
    fn lue(valeur: String, refs: Vec<RefJeton>) -> Self {
        Cite {
            valeur,
            refs,
            statut: None,
            case_: None,
            coupe: None,
        }
    }
}

#[derive(Serialize, Clone)]
pub struct TauxCite {
    pub code: String,
    pub refs: Vec<RefJeton>,
    /// Un taux que la ligne n'imprime pas, déduit (Lot 5, en ombre) : `ttc_de_la_ligne` (le
    /// montant TTC lu sur sa rangée) ou `bases_du_pied` (la seule répartition des lignes qui
    /// redonne chaque base lue au pied). Absent : le taux est lu sur la rangée.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deduit: Option<&'static str>,
}

#[derive(Serialize, Clone)]
pub struct LigneSortie {
    pub designation: Option<Cite>,
    /// Absente : la cellule n'est pas imprimée, ou illisible, et rien ne la prouve (une
    /// rangée « partielle » de la lecture du milieu) — elle est tue, jamais inventée.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub quantite: Option<Cite>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub prix: Option<Cite>,
    pub remise: Option<Cite>,
    pub montant: Cite,
    pub taux: Option<TauxCite>,
    /// Le prix lu est TTC : la rangée ferme par q × p ÷ (1 + taux) = montant HT.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub prix_ttc: bool,
    /// Aucune équation de ligne ne la ferme : elle est montrée telle que lue sous ses colonnes
    /// (`milieu::rangees_non_fermees`), jamais prouvée. Jamais écrit dans la sortie : les passes
    /// qui rejouent le pied sur la somme des lignes ne comptent que les lignes fermées.
    #[serde(skip)]
    pub non_fermee: bool,
}

#[derive(Serialize, Clone)]
pub struct LignesSortie {
    pub statut: String,
    pub instances: Vec<LigneSortie>,
    /// Σ montants des lignes par taux = base de ce taux au centre :
    /// `verifiee`, `echec` (les taux lus sont alors retirés) ou `non_evaluable`.
    pub taux_par_base: String,
    /// Le nombre de cellules déduites (lecture du milieu), quand il y en a.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deduites: Option<usize>,
    /// La remise globale qui sépare Σ montants des lignes du total HT prouvé, quand c'est
    /// elle qui ferme le tableau : sa valeur (positive) et le jeton qui la porte.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remise_globale: Option<Cite>,
    /// Des lignes lues SANS preuve (statut `signale`) : chacune a-t-elle sa désignation, sa
    /// quantité, son prix et son montant, sans rangée ambiguë laissée de côté ?
    #[serde(skip_serializing_if = "Option::is_none")]
    pub complet: Option<bool>,
    /// Pourquoi les lignes ne sont pas prouvées (trace, Lot 1 du 14 décembre 2026) :
    /// `attend_un_total_prouve` (elles ferment seules, aucun total n'est prouvé),
    /// `somme_en_ecart` (aucune combinaison ne vaut le total prouvé), `lignes_non_fermees` (la
    /// somme des lignes fait le total, mais une ligne ne ferme pas seule), `plusieurs_sommes`
    /// (plusieurs combinaisons le valent), `hors_budget` (plafond atteint) ou
    /// `aucune_rangee` (aucune rangée q × p = m, et la lecture du milieu ne prouve rien).
    /// Une trace : elle ne change aucune décision. Dans les passes d'ombre des
    /// lignes seulement : `cellule_deduite`, `appuis_non_disjoints` ou `taux_contredits`
    /// (`garder_les_lignes_de_l_ombre`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pourquoi: Option<&'static str>,
    /// Les montants lus forts qu'aucune ligne ni aucun champ ne cite, chacun avec la raison
    /// tirée de sa rangée (`seul_sur_sa_rangee`, `sans_triplet`, `plusieurs_triplets`,
    /// `rangee_ecartee`). Une trace : rien n'en est affirmé.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub montants_non_cites: Vec<MontantNonCite>,
    /// Lignes prouvées : les appuis de chaque montant sont-ils disjoints, le montant exclu ?
    /// Le produit (jetons de la quantité et du prix) et la somme (jetons du total et des
    /// autres montants) ne partagent aucun jeton. Une mesure : elle ne change aucune décision.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub appuis_disjoints: Option<bool>,
    /// Des rangées voisines se rattacheraient (`rattacher_les_rangees`) : la passe d'ombre des
    /// rangées candidates (Lot 4) a quelque chose à rejouer. Jamais écrit dans la sortie.
    #[serde(skip)]
    pub rattachables: bool,
    /// Des taux non imprimés se déduiraient (`deduire_les_taux`) : la passe d'ombre des taux
    /// implicites (Lot 5) a quelque chose à rejouer. Jamais écrit dans la sortie.
    #[serde(skip)]
    pub taux_deductibles: bool,
}

/// Un montant lu fort que rien ne cite, et pourquoi.
#[derive(Serialize, Clone)]
pub struct MontantNonCite {
    pub page: u32,
    pub ordinal: u32,
    pub valeur: String,
    pub raison: &'static str,
}

/// L'op lue dans la grille.
pub struct OpLignes {
    /// Le champ de la désignation.
    pub designation: String,
    pub montant_total: String,
    pub total_brut: Option<String>,
    /// Le champ de la remise de ligne, s'il est déclaré (ses repères disent un tableau à remise).
    pub remise: Option<String>,
    /// Le champ de la remise globale, s'il est déclaré : ses repères ancrent, dans le bloc
    /// des totaux, la remise qui sépare Σ montants du total HT.
    pub remise_globale: Option<String>,
    /// Les champs des lignes (désignation, quantité, prix, remise, montant, taux).
    pub champs_lignes: Vec<String>,
    /// Les champs des trois colonnes chiffrées : quantité, prix, montant.
    pub colonnes: [String; 3],
    pub bareme: Option<String>,
    pub base_par_taux: Option<String>,
    /// Le total des bases du groupe de taux (`total_base`), s'il est déclaré.
    pub total_base: Option<String>,
    pub avec_taux: bool,
    /// Le champ du prix TTC (`prix_ttc`), quand la grille dit que les prix peuvent s'imprimer TTC.
    pub prix_ttc: Option<String>,
}

fn cle(e: &Value, k: &str) -> Option<String> {
    e.get(k)
        .and_then(|v| v.as_str())
        .map(|s| s.trim_end_matches('?').trim().to_string())
}

/// Lit et contrôle l'op : tous les champs nommés existent dans la grille, avec le bon type.
pub fn lire_op(grille: &Grille, e: &Value) -> Result<OpLignes, String> {
    let genre = |nom: &str| -> Result<&str, String> {
        grille
            .champs
            .iter()
            .find(|c| c.code == nom)
            .map(|c| c.genre.as_str())
            .ok_or_else(|| format!("champ « {nom} » absent de la grille"))
    };
    let exige = |k: &str| cle(e, k).ok_or_else(|| format!("clé « {k} » manquante"));
    let numerique = |nom: &str| -> Result<(), String> {
        match genre(nom)? {
            "montant" | "nombre" => Ok(()),
            g => Err(format!("champ « {nom} » de type {g}, non numérique")),
        }
    };
    let designation = exige("designation")?;
    genre(&designation)?;
    let colonnes = [exige("quantite")?, exige("prix")?, exige("montant")?];
    for c in &colonnes {
        numerique(c)?;
    }
    let total = exige("total")?;
    numerique(&total)?;
    let remise = match cle(e, "remise") {
        Some(r) => {
            genre(&r)?;
            Some(r)
        }
        None => None,
    };
    let avec_taux = match cle(e, "taux") {
        Some(t) => {
            genre(&t)?;
            true
        }
        None => false,
    };
    let total_brut = match cle(e, "total_brut") {
        Some(t) => {
            numerique(&t)?;
            Some(t)
        }
        None => None,
    };
    // Le barème des taux de ligne : la clé `bareme`, sinon celui du groupe de taux de la grille.
    let groupe = grille
        .preuves
        .iter()
        .filter_map(|p| p.expression.as_ref())
        .find(|x| {
            x.get("op").and_then(|o| o.as_str()) == Some("groupe_taux")
                && cle(e, "bareme")
                    .is_none_or(|b| x.get("bareme").and_then(|v| v.as_str()) == Some(b.as_str()))
        });
    let bareme = cle(e, "bareme").or_else(|| groupe.and_then(|g| cle(g, "bareme")));
    let base_par_taux = groupe.and_then(|g| cle(g, "base"));
    let total_base = groupe.and_then(|g| cle(g, "total_base"));
    let remise_globale = match cle(e, "remise_globale") {
        Some(r) => {
            numerique(&r)?;
            Some(r)
        }
        None => None,
    };
    let prix_ttc = match cle(e, "prix_ttc") {
        Some(t) => {
            numerique(&t)?;
            Some(t)
        }
        None => None,
    };
    // Les formes d'équation que la grille déclare (`formes`, Lot 2 du 14 décembre 2026),
    // parmi celles que le moteur sait jouer. `produit` est exigée ; sans `produit_remise`,
    // la remise n'est pas lue ; sans `produit_ttc`, le prix TTC non plus.
    let formes: Vec<&str> = e
        .get("formes")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "clé « formes » manquante".to_string())?
        .iter()
        .map(|f| f.as_str().ok_or_else(|| "forme non textuelle".to_string()))
        .collect::<Result<_, _>>()?;
    if let Some(f) = formes.iter().find(|f| !FORMES.contains(f)) {
        return Err(format!("forme « {f} » inconnue du moteur"));
    }
    if !formes.contains(&FORME_PRODUIT) {
        return Err(format!("forme « {FORME_PRODUIT} » absente"));
    }
    let remise = remise.filter(|_| formes.contains(&FORME_PRODUIT_REMISE));
    let prix_ttc = prix_ttc.filter(|_| formes.contains(&FORME_PRODUIT_TTC));
    let champs_lignes = [
        "designation",
        "quantite",
        "prix",
        "prix_ttc",
        "remise",
        "montant",
        "taux",
    ]
    .iter()
    .filter_map(|k| cle(e, k))
    .collect();
    Ok(OpLignes {
        designation,
        montant_total: total,
        total_brut,
        remise,
        remise_globale,
        champs_lignes,
        colonnes,
        bareme,
        base_par_taux,
        total_base,
        avec_taux,
        prix_ttc,
    })
}

/// Un triplet d'une rangée (indices dans la rangée triée de gauche à droite).
#[derive(Clone)]
struct Triplet {
    q: (usize, i64),
    p: (usize, i64),
    m: (usize, i64),
    r: Option<(usize, i64)>,
    /// Le prix est TTC : le code du seul taux du barème qui ferme la rangée (`ferme_ttc`).
    ttc: Option<String>,
}

impl Triplet {
    fn valeurs(&self) -> (i64, i64, i64, i64) {
        (self.q.1, self.p.1, self.m.1, self.r.map_or(0, |x| x.1))
    }
}

/// Les rangées : jetons groupés par bande horizontale, triés de gauche à droite.
/// La pente d'une page sur laquelle les pentes de ses paires de jetons s'accordent le plus.
const PENTE_MAX: f64 = 0.15;
/// La largeur d'une classe de l'histogramme des pentes.
const PAS_DE_PENTE: f64 = 0.002;
/// Le nombre de paires d'accord en deçà duquel la page est tenue pour droite.
const ACCORD_MIN: usize = 6;

/// La demi-hauteur (fraction de page) de la fenêtre où se lit la pente LOCALE : une feuille
/// photographiée se courbe, et sa pente change de haut en bas (algoria-014, un PDF imprimé
/// photographié : 0,041 en haut du tableau, 0,018 en bas — aucune pente de page ne les
/// accorde, et le vote concluait à une page droite ; les rangées du haut se coupaient en
/// deux, le montant sous la quantité et le prix).
const FENETRE_DE_PENTE: f64 = 0.08;

/// Les votes de pente de chaque page (dy / dx), lus sur ses jetons seuls : chaque paire de
/// boîtes d'une même rangée vote, à la hauteur de son milieu.
///
/// Une page photographiée ou scannée de travers fait dériver une rangée de plusieurs
/// hauteurs de corps entre sa marge gauche et son montant : le montant ne recouvre plus la
/// référence, et la ligne d'articles se coupe en deux. Deux boîtes d'une même rangée,
/// éloignées en abscisse, donnent la pente de la page ; deux boîtes de deux rangées
/// voisines en donnent une autre, qui varie avec leur écart. Les pentes des vraies paires
/// s'accumulent toutes dans la même classe, celles des fausses s'étalent : la classe la
/// plus peuplée est la pente.
///
/// Le vote se fait par BOÎTE de l'OCR, pas par mot : les mots d'une même boîte (mêmes
/// bords, au bit près) sont horizontaux par construction, et deux longues lignes voisines
/// voteraient autant de fois que le produit de leurs mots.
fn votes_de_pente(jetons: &[Jeton]) -> BTreeMap<u32, Vec<(f64, f64)>> {
    // les boîtes : les jetons de mêmes bords (au bit près), recousus tant que le blanc qui
    // les sépare tient dans deux hauteurs de corps — les mots d'une boîte de l'OCR. Les
    // cellules d'une même rangée d'un PDF ont aussi les mêmes bords, mais un large blanc les
    // sépare : elles restent des boîtes distinctes, et votent pour une page droite.
    let mut memes_bords: BTreeMap<(u32, u64, u64), Vec<(f64, f64)>> = BTreeMap::new();
    for j in jetons {
        memes_bords
            .entry((j.page, j.y0.to_bits(), j.y1.to_bits()))
            .or_default()
            .push((j.x0, j.x1));
    }
    let mut par_page: BTreeMap<u32, Vec<(f64, f64, f64, f64)>> = BTreeMap::new();
    for ((page, y0, y1), mut xs) in memes_bords {
        let (y0, y1) = (f64::from_bits(y0), f64::from_bits(y1));
        xs.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
        let boites = par_page.entry(page).or_default();
        let mut courante: Option<(f64, f64)> = None;
        for (x0, x1) in xs {
            courante = match courante {
                Some((a, b)) if x0 - b <= 2.0 * (y1 - y0) => Some((a, b.max(x1))),
                Some((a, b)) => {
                    boites.push((a, y0, b, y1));
                    Some((x0, x1))
                }
                None => Some((x0, x1)),
            };
        }
        if let Some((a, b)) = courante {
            boites.push((a, y0, b, y1));
        }
    }
    par_page
        .into_iter()
        .map(|(page, b)| {
            let mut votes: Vec<(f64, f64)> = Vec::new();
            for (n, a) in b.iter().enumerate() {
                for c in &b[n + 1..] {
                    let h = (a.3 - a.1).max(c.3 - c.1);
                    let dx = (c.0 + c.2 - a.0 - a.2) / 2.0;
                    let dy = (c.1 + c.3 - a.1 - a.3) / 2.0;
                    // une paire éloignée, et dont l'écart vertical tient dans une hauteur de corps
                    if dx.abs() < 4.0 * h || dy.abs() > 1.5 * h {
                        continue;
                    }
                    let p = dy / dx;
                    if p.abs() <= PENTE_MAX {
                        votes.push(((a.1 + a.3 + c.1 + c.3) / 4.0, p));
                    }
                }
            }
            (page, votes)
        })
        .collect()
}

/// La pente sur laquelle des votes s'accordent : la classe la plus peuplée (avec ses deux
/// voisines), si assez de paires s'y accordent et que son miroir ne l'égale pas presque
/// (deux rangées voisines d'une page DROITE votent autant pour +p que pour −p) ; sinon rien.
fn pic_de_pente(pentes: &[f64]) -> Option<f64> {
    let classes = (2.0 * PENTE_MAX / PAS_DE_PENTE).round() as usize + 1;
    let mut histo = vec![0usize; classes];
    let classe = |p: f64| ((p + PENTE_MAX) / PAS_DE_PENTE).round() as usize;
    for &p in pentes {
        histo[classe(p).min(classes - 1)] += 1;
    }
    // à égalité, la plus proche de zéro
    let accord = |k: usize| {
        histo[k] + if k > 0 { histo[k - 1] } else { 0 } + histo.get(k + 1).copied().unwrap_or(0)
    };
    let pic = (0..classes).max_by_key(|&k| {
        (
            accord(k),
            std::cmp::Reverse((k as i64 - (classes / 2) as i64).abs()),
        )
    });
    let miroir = |k: usize| classes - 1 - k;
    pic.filter(|&k| {
        accord(k) >= ACCORD_MIN
            && (k.abs_diff(classes / 2) <= 1 || 2 * accord(miroir(k)) <= accord(k))
    })
    .map(|k| {
        let mut dans: Vec<f64> = pentes
            .iter()
            .copied()
            .filter(|&p| classe(p).abs_diff(k) <= 1)
            .collect();
        dans.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        dans[dans.len() / 2]
    })
}

/// Les jetons, leurs ordonnées redressées par la pente de leur page (`pentes`) : une ligne
/// d'articles suit sa page, quelle que soit son inclinaison, sans redresser l'image.
fn redresses(jetons: &[Jeton]) -> Vec<Jeton> {
    let votes = votes_de_pente(jetons);
    let pente: BTreeMap<u32, f64> = votes
        .iter()
        .map(|(&page, v)| {
            (
                page,
                pic_de_pente(&v.iter().map(|x| x.1).collect::<Vec<_>>()).unwrap_or(0.0),
            )
        })
        .collect();
    jetons
        .iter()
        .map(|j| {
            // la pente LOCALE, celle des paires voisines de la hauteur du jeton, quand elles
            // s'accordent ; sinon celle de la page
            let y = (j.y0 + j.y1) / 2.0;
            let locales: Vec<f64> = votes
                .get(&j.page)
                .map(|v| {
                    v.iter()
                        .filter(|(yp, _)| (yp - y).abs() <= FENETRE_DE_PENTE)
                        .map(|x| x.1)
                        .collect()
                })
                .unwrap_or_default();
            let p = pic_de_pente(&locales)
                .or_else(|| pente.get(&j.page).copied())
                .unwrap_or(0.0);
            let d = p * (j.x0 + j.x1) / 2.0;
            Jeton {
                y0: j.y0 - d,
                y1: j.y1 - d,
                ..j.clone()
            }
        })
        .collect()
}

/// Les lignes de texte d'une cellule, de haut en bas, chacune dans son ordre de lecture
/// (de droite à gauche pour une ligne arabe) : une rangée qui réunit les deux lignes d'une
/// désignation ne se lit pas en triant ses mots par abscisse.
pub(crate) fn en_lignes(jetons: &[Jeton], ids: &[usize]) -> Vec<Vec<usize>> {
    let mut ordre = ids.to_vec();
    ordre.sort_by(|&a, &b| {
        jetons[a]
            .y0
            .partial_cmp(&jetons[b].y0)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    let mut lignes: Vec<Vec<usize>> = Vec::new();
    for i in ordre {
        let j = &jetons[i];
        // Deux mots d'une même ligne ne se recouvrent pas : un jeton posé SUR un mot de la
        // ligne (plus de la moitié de la largeur du plus étroit) est d'une autre ligne — le
        // « SN : » de la ligne suivante d'une page inclinée (algoria-025, « Hub SN: USB-C »).
        let place = lignes.iter().rposition(|l| {
            let a = &jetons[l[0]];
            let h = (a.y1 - a.y0).min(j.y1 - j.y0).max(f64::EPSILON);
            (a.y1.min(j.y1) - a.y0.max(j.y0)) > 0.5 * h
                && l.iter().all(|&k| {
                    let b = &jetons[k];
                    let w = (b.x1 - b.x0).min(j.x1 - j.x0).max(f64::EPSILON);
                    b.x1.min(j.x1) - b.x0.max(j.x0) <= 0.5 * w
                })
        });
        match place {
            Some(k) => lignes[k].push(i),
            None => lignes.push(vec![i]),
        }
    }
    for l in &mut lignes {
        l.sort_by(|&a, &b| {
            jetons[a]
                .x0
                .partial_cmp(&jetons[b].x0)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        // une ligne écrite de droite à gauche se lit depuis sa droite — mais une suite de
        // mots latins ou de nombres y garde son ordre de gauche à droite (« غمد ICTA 20 مم »,
        // pas « غمد 20 ICTA », algoria-054)
        if l.iter()
            .any(|&k| crate::reperes::droite_a_gauche(&jetons[k].texte))
        {
            l.reverse();
            let mut debut = 0;
            while debut < l.len() {
                if crate::reperes::droite_a_gauche(&jetons[l[debut]].texte) {
                    debut += 1;
                    continue;
                }
                let fin = (debut..l.len())
                    .find(|&k| crate::reperes::droite_a_gauche(&jetons[l[k]].texte))
                    .unwrap_or(l.len());
                l[debut..fin].reverse();
                debut = fin;
            }
        }
    }
    lignes
}

/// Les rangées des lignes d'articles, sur des jetons redressés : les classes de la
/// relation « se recouvrent de plus de la moitié de la plus petite hauteur », de proche en
/// proche. Une cellule dont le texte tient sur deux lignes et dont les chiffres sont
/// centrés entre elles est UNE rangée : ses chiffres recouvrent l'une et l'autre ligne, et
/// aucun jeton n'en est l'ancre — l'ordre de lecture n'y change rien.
fn rangees(droits: &[Jeton]) -> Vec<Vec<usize>> {
    let n = droits.len();
    let mut parent: Vec<usize> = (0..n).collect();
    fn racine(p: &mut [usize], mut i: usize) -> usize {
        while p[i] != i {
            p[i] = p[p[i]];
            i = p[i];
        }
        i
    }
    for a in 0..n {
        for b in a + 1..n {
            let (ja, jb) = (&droits[a], &droits[b]);
            let h = (ja.y1 - ja.y0).min(jb.y1 - jb.y0).max(f64::EPSILON);
            if ja.page == jb.page && (ja.y1.min(jb.y1) - ja.y0.max(jb.y0)) > 0.5 * h {
                let (ra, rb) = (racine(&mut parent, a), racine(&mut parent, b));
                if ra != rb {
                    parent[ra.max(rb)] = ra.min(rb);
                }
            }
        }
    }
    let mut classes: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
    for i in 0..n {
        let r = racine(&mut parent, i);
        classes.entry(r).or_default().push(i);
    }
    let mut rangs: Vec<Vec<usize>> = classes.into_values().collect();
    let haut = |r: &Vec<usize>| {
        (
            droits[r[0]].page,
            r.iter().map(|&i| droits[i].y0).fold(f64::MAX, f64::min),
        )
    };
    rangs.sort_by(|a, b| {
        let (pa, ya) = haut(a);
        let (pb, yb) = haut(b);
        pa.cmp(&pb)
            .then(ya.partial_cmp(&yb).unwrap_or(std::cmp::Ordering::Equal))
    });
    for r in &mut rangs {
        r.sort_by(|&a, &b| {
            droits[a]
                .x0
                .partial_cmp(&droits[b].x0)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
    }
    rangs
}

/// Une rangée qui porte deux montants EMPILÉS dans une même colonne (leurs boîtes se
/// recouvrent en abscisse, pas en ordonnée) est plusieurs lignes : la fermeture de proche en
/// proche (`rangees`) a réuni deux articles par les lignes de texte intercalées — un numéro de
/// série, la suite d'une désignation (algoria-022, un scan : « 160,000 | 134,454 » et
/// « 43,500 | 36,555 », quantités perdues, dans une seule rangée). Elle se scinde en bandes,
/// une par montant de la colonne la plus empilée.
fn scinder_les_empilees(rangs: Vec<Vec<usize>>, droits: &[Jeton]) -> Vec<Vec<usize>> {
    let centre = |k: usize| (droits[k].y0 + droits[k].y1) / 2.0;
    let fort = |k: usize| droits[k].montants.iter().any(|l| l.forte);
    let empiles = |a: usize, b: usize| {
        let (ja, jb) = (&droits[a], &droits[b]);
        ja.x1.min(jb.x1) > ja.x0.max(jb.x0) && ja.y1.min(jb.y1) <= ja.y0.max(jb.y0)
    };
    let mut out = Vec::with_capacity(rangs.len());
    for rang in rangs {
        let forts: Vec<usize> = rang.iter().copied().filter(|&k| fort(k)).collect();
        // la colonne la plus empilée : pour chaque montant fort, ceux qu'il empile avec lui
        let pile: Vec<usize> = forts
            .iter()
            .map(|&a| {
                let mut p: Vec<usize> = forts
                    .iter()
                    .copied()
                    .filter(|&b| b == a || empiles(a, b))
                    .collect();
                p.sort_by(|&x, &y| centre(x).total_cmp(&centre(y)));
                p.dedup_by(|x, y| !empiles(*x, *y));
                p
            })
            .max_by_key(|p| p.len())
            .unwrap_or_default();
        if pile.len() < 2 {
            out.push(rang);
            continue;
        }
        // Chaque bande garde les jetons de la ligne de son montant ; les autres lignes de texte
        // (un numéro de série, une ligne de livraison « D1 **1.00 », la suite d'une
        // désignation) redeviennent des rangées à part, comme dans une rangée qui n'aurait
        // pas été réunie : la suite d'une désignation se rattache par sa colonne (`colonnes`).
        let recouvre = |a: usize, b: usize| {
            let (ja, jb) = (&droits[a], &droits[b]);
            let h = (ja.y1 - ja.y0).min(jb.y1 - jb.y0).max(f64::EPSILON);
            (ja.y1.min(jb.y1) - ja.y0.max(jb.y0)) > 0.5 * h
        };
        let mut parts: Vec<Vec<usize>> = vec![Vec::new(); pile.len()];
        let mut reste: Vec<usize> = Vec::new();
        for &k in &rang {
            match pile.iter().position(|&m| recouvre(m, k)) {
                Some(b) => parts[b].push(k),
                None => reste.push(k),
            }
        }
        parts.extend(en_lignes(droits, &reste));
        parts.retain(|p| !p.is_empty());
        parts.sort_by(|a, b| {
            let haut = |p: &Vec<usize>| {
                p.iter()
                    .map(|&k| droits[k].y0)
                    .fold(f64::INFINITY, f64::min)
            };
            haut(a).total_cmp(&haut(b))
        });
        out.extend(parts);
    }
    for r in &mut out {
        r.sort_by(|&a, &b| {
            droits[a]
                .x0
                .partial_cmp(&droits[b].x0)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
    }
    out
}

/// Les rangées, un jeton rejoignant la bande dont le premier jeton le recouvre de plus de
/// la moitié de `hauteur(h_premier, h_jeton)` : `f64::min` pour les lignes d'articles,
/// `f64::max` pour l'en-tête (un grand titre ne fusionne pas deux lignes de texte).
pub(crate) fn rangees_selon(jetons: &[Jeton], hauteur: fn(f64, f64) -> f64) -> Vec<Vec<usize>> {
    let mut ordre: Vec<usize> = (0..jetons.len()).collect();
    ordre.sort_by(|&a, &b| {
        let (ja, jb) = (&jetons[a], &jetons[b]);
        ja.page
            .cmp(&jb.page)
            .then(
                ja.y0
                    .partial_cmp(&jb.y0)
                    .unwrap_or(std::cmp::Ordering::Equal),
            )
            .then(
                ja.x0
                    .partial_cmp(&jb.x0)
                    .unwrap_or(std::cmp::Ordering::Equal),
            )
    });
    let mut rangs: Vec<Vec<usize>> = Vec::new();
    for i in ordre {
        let j = &jetons[i];
        let hj = (j.y1 - j.y0).max(f64::EPSILON);
        // l'ancre d'une rangée est son premier jeton
        let place = rangs.iter().rposition(|r| {
            let a = &jetons[r[0]];
            let ha = (a.y1 - a.y0).max(f64::EPSILON);
            a.page == j.page && (a.y1.min(j.y1) - a.y0.max(j.y0)) > 0.5 * hauteur(ha, hj)
        });
        match place {
            Some(k) => rangs[k].push(i),
            None => rangs.push(vec![i]),
        }
    }
    for r in &mut rangs {
        r.sort_by(|&a, &b| {
            jetons[a]
                .x0
                .partial_cmp(&jetons[b].x0)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
    }
    rangs
}

/// Une forme du lexique, prête à chercher : un signe seul se cherche comme un caractère (la
/// recherche d'un caractère est bien plus rapide que celle d'une sous-chaîne, et ces formes
/// sont testées sur chaque jeton de chaque rangée), une forme plus longue comme une chaîne.
pub(crate) enum Forme {
    Signe(char),
    Mot(String),
}

impl Forme {
    fn de(texte: &str) -> Self {
        let mut c = texte.chars();
        match (c.next(), c.next()) {
            (Some(signe), None) => Forme::Signe(signe),
            _ => Forme::Mot(texte.to_string()),
        }
    }
    fn dans(&self, texte: &str) -> bool {
        match self {
            Forme::Signe(c) => texte.contains(*c),
            Forme::Mot(m) => texte.contains(m.as_str()),
        }
    }
    fn en_tete(&self, texte: &str) -> bool {
        match self {
            Forme::Signe(c) => texte.starts_with(*c),
            Forme::Mot(m) => texte.starts_with(m.as_str()),
        }
    }
    fn en_fin(&self, texte: &str) -> bool {
        match self {
            Forme::Signe(c) => texte.ends_with(*c),
            Forme::Mot(m) => texte.ends_with(m.as_str()),
        }
    }
    fn est(&self, texte: &str) -> bool {
        match self {
            Forme::Signe(c) => {
                let mut t = texte.chars();
                t.next() == Some(*c) && t.next().is_none()
            }
            Forme::Mot(m) => texte == m,
        }
    }
    fn compte(&self, texte: &str) -> usize {
        match self {
            Forme::Signe(c) => texte.matches(*c).count(),
            Forme::Mot(m) => texte.matches(m.as_str()).count(),
        }
    }
}

/// Le lexique des lignes, lu du pack et prêt à servir (Lot 2 du 14 décembre 2026).
pub(crate) struct Lexique {
    pourcent: Regex,
    marques: Vec<Forme>,
    ouvrantes: Vec<Forme>,
    fermantes: Vec<Forme>,
    une_lettre: Vec<String>,
    /// Les signes entre la quantité et le prix (Lot 2b) : vides dans le lexique actif.
    operateurs: Vec<Forme>,
    /// Les préfixes d'un taux (Lot 2b), du plus long au plus court : vides dans le lexique actif.
    prefixes: Vec<String>,
}

impl Lexique {
    /// Un lexique sans motif de pourcentage, ou dont le motif ne se compile pas, ne sert pas :
    /// `lexique_incomplet` ou `lexique_illisible`.
    fn depuis(l: &LexiqueDesLignes) -> Result<Self, &'static str> {
        let motif = l.motif_pourcentage.as_deref().ok_or("lexique_incomplet")?;
        let pourcent = Regex::new(motif).map_err(|_| "lexique_illisible")?;
        let formes = |v: &[String]| v.iter().map(|f| Forme::de(f)).collect();
        Ok(Lexique {
            pourcent,
            marques: formes(&l.marques_pourcentage),
            ouvrantes: formes(&l.annotations_ouvrantes),
            fermantes: formes(&l.annotations_fermantes),
            une_lettre: l
                .mots_d_une_lettre
                .iter()
                .map(|m| m.to_lowercase())
                .collect(),
            operateurs: formes(&l.operateurs_produit),
            prefixes: {
                let mut p: Vec<String> = l
                    .prefixes_taux
                    .iter()
                    .filter(|p| !p.is_empty())
                    .cloned()
                    .collect();
                p.sort_by(|a, b| b.len().cmp(&a.len()).then_with(|| a.cmp(b)));
                p
            },
        })
    }

    /// Le jeton n'est-il (blancs exclus) qu'un signe entre la quantité et le prix ?
    fn operateur(&self, texte: &str) -> bool {
        let t = texte.trim();
        self.operateurs.iter().any(|o| o.est(t))
    }

    /// Le texte d'un taux préfixé (« T19% » → « 19% »), le plus long préfixe d'abord ; rien
    /// sans préfixe, ou quand le préfixe est tout le texte.
    fn sans_prefixe<'t>(&self, texte: &'t str) -> Option<&'t str> {
        self.prefixes
            .iter()
            .find_map(|p| texte.strip_prefix(p.as_str()).filter(|r| !r.is_empty()))
    }

    /// Le texte porte-t-il une marque de pourcentage ?
    fn marque(&self, texte: &str) -> bool {
        self.marques.iter().any(|m| m.dans(texte))
    }

    /// Le texte commence-t-il (blancs exclus) par une marque de pourcentage ?
    fn marque_en_tete(&self, texte: &str) -> bool {
        let t = texte.trim_start();
        self.marques.iter().any(|m| m.en_tete(t))
    }

    /// Le texte n'est-il (blancs exclus) qu'une marque de pourcentage ?
    fn marque_seule(&self, texte: &str) -> bool {
        let t = texte.trim();
        self.marques.iter().any(|m| m.est(t))
    }
}

/// Les lignes non évaluées faute de lexique.
fn sans_lexique(pourquoi: &'static str) -> LignesSortie {
    LignesSortie {
        statut: "absent".into(),
        instances: Vec::new(),
        taux_par_base: "non_evaluable".into(),
        deduites: None,
        remise_globale: None,
        complet: None,
        pourquoi: Some(pourquoi),
        montants_non_cites: Vec::new(),
        appuis_disjoints: None,
        rattachables: false,
        taux_deductibles: false,
    }
}

struct Contexte<'a> {
    jetons: &'a [Jeton],
    tol: i64,
    /// 10^décimales du pack.
    unite: i128,
    lex: Lexique,
    bareme: Vec<(String, i64)>,
    /// La grille déclare des prix TTC (`prix_ttc`).
    prix_ttc: bool,
    /// Les colonnes de REMISE nommées par l'en-tête du tableau : (x0, x1, bas de l'en-tête).
    colonnes_remise: Vec<(f64, f64, f64)>,
    /// Les repères (normalisés) des AUTRES champs de la parcelle de la désignation (le
    /// numéro de série, la référence…), et si ce champ est un identifiant : une ligne de sa
    /// cellule qui en ouvre un n'est pas la suite de la désignation (`designation`).
    autres_champs: Vec<(String, bool)>,
}

/// Les repères des autres champs répétés de la parcelle de la désignation, lus dans la
/// grille, et pour chacun si son champ est un identifiant (`genre`).
fn autres_champs(designation: &str, grille: &Grille) -> Vec<(String, bool)> {
    let parcelle = grille
        .champs
        .iter()
        .find(|c| c.code == designation)
        .and_then(|c| c.parcelle.as_ref());
    grille
        .champs
        .iter()
        .filter(|c| {
            c.repetee
                && c.code != designation
                && c.parcelle.is_some()
                && c.parcelle.as_ref() == parcelle
        })
        .flat_map(|c| {
            crate::reperes::reperes_de(c)
                .into_iter()
                .map(move |r| (r, c.genre == "identifiant"))
        })
        .collect()
}

/// Les lignes d'une cellule de désignation, sans celles qui ouvrent un autre champ de la
/// parcelle — sauf la ligne PRINCIPALE, celle qui recouvre le plus la cellule chiffrée
/// `ancre`, quand elle porte une valeur d'un champ qui n'est pas un identifiant : elle est
/// la désignation, même quand ses mots ressemblent à un libellé (« Droit de consommation
/// 25 % », un article ; dirigeant 100/B-20). Un identifiant (« SN : 9813… ») ou un repère
/// seul (« SN », sa valeur perdue ; algoria-032) n'est jamais une désignation.
fn sans_les_autres_champs(
    jetons: &[Jeton],
    lignes: Vec<Vec<usize>>,
    ancre: Option<usize>,
    autres: &[(String, bool)],
) -> Vec<Vec<usize>> {
    let recouvre = |l: &Vec<usize>, a: &Jeton| {
        l.iter()
            .map(|&k| (jetons[k].y1.min(a.y1) - jetons[k].y0.max(a.y0)).max(0.0))
            .fold(0.0, f64::max)
    };
    let principale = ancre.and_then(|a| {
        (0..lignes.len()).max_by(|&x, &y| {
            recouvre(&lignes[x], &jetons[a]).total_cmp(&recouvre(&lignes[y], &jetons[a]))
        })
    });
    lignes
        .into_iter()
        .enumerate()
        .filter(|(i, l)| match ouvre_un_autre_champ(jetons, l, autres) {
            None => true,
            Some(Ouverture { identifiant, vide }) => {
                Some(*i) == principale && !identifiant && !vide
            }
        })
        .map(|(_, l)| l)
        .collect()
}

/// Une ligne de texte de la cellule d'une désignation ouvre-t-elle un AUTRE champ de la
/// parcelle (`autres`) : elle commence par l'un de ses repères, suivi d'une valeur qui
/// commence par un chiffre, ou de rien (la valeur perdue) — « SN : 9813… », « S N :
/// 7585… », « SN: ». Elle n'est alors pas la suite de la désignation : c'est le numéro de
/// série de l'article (banc sans IA du 4 novembre 2026, algoria-018). Un mot qui ne fait
/// que commencer comme un repère court (« U-shaped » pour l'unité « U ») ou un libellé
/// suivi de lettres (« Réf : ABC ») reste dans la désignation.
fn ouvre_un_autre_champ(
    jetons: &[Jeton],
    ligne: &[usize],
    autres: &[(String, bool)],
) -> Option<Ouverture> {
    let texte: String = ligne
        .iter()
        .map(|&k| crate::reperes::normaliser(&jetons[k].texte))
        .collect();
    autres.iter().find_map(|(r, identifiant)| {
        let valeur = texte
            .strip_prefix(r.as_str())?
            .trim_start_matches(|c: char| !c.is_alphanumeric());
        (valeur.is_empty() || valeur.starts_with(|c: char| c.is_ascii_digit())).then_some(
            Ouverture {
                identifiant: *identifiant,
                vide: valeur.is_empty(),
            },
        )
    })
}

/// Ce qu'une ligne ouvre : le champ est-il un identifiant, et sa valeur est-elle absente ?
struct Ouverture {
    identifiant: bool,
    vide: bool,
}

impl Contexte<'_> {
    /// Le jeton est-il marqué « % » (sur lui-même, ou au début du jeton suivant de la rangée) ?
    fn marque_pourcent(&self, rang: &[usize], k: usize) -> bool {
        let j = &self.jetons[rang[k]];
        let centre = (j.x0 + j.x1) / 2.0;
        self.lex.marque(&j.texte)
            || rang.get(k + 1).is_some_and(|&n| self.lex.marque_en_tete(&self.jetons[n].texte))
            // sous l'intitulé d'une colonne de remise (« Remise », « R. ») : le « % » est dans l'en-tête
            || self.colonnes_remise.iter().any(|&(x0, x1, bas)| j.y0 >= bas && centre >= x0 && centre <= x1)
    }

    /// Les pourcentages lus sur un jeton, en unités mineures du pourcentage (« 10 % » → 10 × 10^déc).
    /// Un jeton sans lecture de montant (« 19% ») est lu par son seul motif de pourcentage.
    fn pourcentages(&self, j: &Jeton) -> Vec<i64> {
        if !j.montants.is_empty() {
            return j.montants.iter().map(|l| l.v).collect();
        }
        let t: String = j.texte.chars().filter(|c| !c.is_whitespace()).collect();
        self.pourcentages_du_texte(&t)
    }

    /// Les taux lus sur un jeton : ses pourcentages, ou, sans eux, ceux du texte privé d'un
    /// préfixe de taux du lexique (« T19% », Lot 2b). Un taux préfixé n'est jamais une remise :
    /// seuls le taux d'une ligne et le taux imprimé d'une rangée le lisent.
    fn taux_lus(&self, j: &Jeton) -> Vec<i64> {
        let v = self.pourcentages(j);
        if !v.is_empty() || self.lex.prefixes.is_empty() || !j.montants.is_empty() {
            return v;
        }
        let t: String = j.texte.chars().filter(|c| !c.is_whitespace()).collect();
        self.lex
            .sans_prefixe(&t)
            .map(|r| self.pourcentages_du_texte(r))
            .unwrap_or_default()
    }

    /// Les pourcentages d'un texte sans blancs, lus au motif du lexique.
    fn pourcentages_du_texte(&self, t: &str) -> Vec<i64> {
        let Some(c) = self.lex.pourcent.captures(t) else {
            return Vec::new();
        };
        let ent = c
            .name("e")
            .or_else(|| c.name("e2"))
            .map(|m| m.as_str())
            .unwrap_or("");
        let dec = c.name("d").map(|m| m.as_str()).unwrap_or("");
        let Ok(e) = ent.parse::<i128>() else {
            return Vec::new();
        };
        let mut v = e * self.unite;
        if !dec.is_empty() {
            let Ok(d) = dec.parse::<i128>() else {
                return Vec::new();
            };
            let echelle = 10i128.pow(dec.len() as u32);
            if self.unite % echelle != 0 {
                return Vec::new();
            }
            v += d * (self.unite / echelle);
        }
        i64::try_from(v).map(|x| vec![x]).unwrap_or_default()
    }

    /// Le code du barème dont le taux vaut ce pourcentage, s'il y en a un.
    fn taux_de(&self, v: i64) -> Option<&str> {
        // ppm = v × 10^6 / (100 × 10^déc), exactement
        let num = v as i128 * PPM;
        let den = CENT * self.unite;
        if num % den != 0 {
            return None;
        }
        let ppm = num / den;
        self.bareme
            .iter()
            .find(|(_, t)| *t as i128 == ppm)
            .map(|(c, _)| c.as_str())
    }

    fn ferme(&self, q: i64, p: i64, m: i64, r: i64) -> bool {
        let cent = CENT * self.unite;
        if r < 0 || r as i128 >= cent {
            return false;
        }
        let attendu = div_arrondi(
            q as i128 * p as i128 * (cent - r as i128),
            self.unite * cent,
        );
        (attendu - m as i128).abs() <= self.tol as i128
    }

    /// La rangée ferme-t-elle : par un prix HT (`Some(None)`), sinon, quand la grille le
    /// permet, par un prix TTC (`Some(Some(code))`) au seul taux du barème qui ferme — le
    /// taux imprimé sur la rangée hors des cellules `prises`, quand elle en imprime un. La
    /// même règle pour la stratégie de toujours et pour la lecture du milieu.
    fn fermeture(
        &self,
        (q, p, m, r): (i64, i64, i64, i64),
        rang: &[usize],
        prises: &[usize],
    ) -> Option<Option<String>> {
        if self.ferme(q, p, m, r) {
            return Some(None);
        }
        let imprime = self.taux_parmi(rang.iter().copied().filter(|k| !prises.contains(k)));
        self.ferme_ttc(q, p, m, r, imprime.as_ref().map(|t| t.code.as_str()))
            .map(Some)
    }

    /// Le prix TTC : m = arrondi(q × p × (1 − r) ÷ (1 + t)) pour un taux t du barème, à la
    /// tolérance du pack près. Rend le code du taux, s'il est le SEUL à fermer — et, quand la
    /// rangée imprime son taux (`imprime`), seulement ce taux-là : un prix TTC fermé à 7 % sur
    /// une ligne imprimée à 19 % n'est pas une lecture. Le taux nul n'en est pas un (le
    /// barème ne le porte pas) : un prix sans taxe est un prix HT, que `ferme` lit déjà.
    fn ferme_ttc(&self, q: i64, p: i64, m: i64, r: i64, imprime: Option<&str>) -> Option<String> {
        let cent = CENT * self.unite;
        if !self.prix_ttc || r < 0 || r as i128 >= cent {
            return None;
        }
        let ferment: Vec<&String> = self
            .bareme
            .iter()
            .filter(|(code, _)| imprime.is_none_or(|i| i == code))
            .filter(|(_, t)| {
                let attendu = div_arrondi(
                    q as i128 * p as i128 * (cent - r as i128) * PPM,
                    self.unite * cent * (PPM + *t as i128),
                );
                (attendu - m as i128).abs() <= self.tol as i128
            })
            .map(|(code, _)| code)
            .collect();
        match ferment.as_slice() {
            [un] => Some((*un).clone()),
            _ => None,
        }
    }

    /// Les triplets d'une rangée, dédoublonnés par valeurs (q, p, m, r) : à valeurs
    /// égales, on garde les jetons les plus à droite (la colonne, pas la désignation).
    /// `avec_ttc` : la rangée peut aussi fermer par un prix TTC (`fermeture`).
    fn triplets(&self, rang: &[usize], avec_ttc: bool) -> Vec<Triplet> {
        // q et m peuvent être négatifs (une reprise : « -20 × 1,500 = -30,000 ») ; p est positif.
        let lectures = |k: usize, prix: bool| -> Vec<i64> {
            let mut v: Vec<i64> = self.jetons[rang[k]]
                .montants
                .iter()
                .filter(|l| if prix { l.forte && l.v > 0 } else { l.v != 0 })
                .map(|l| l.v)
                .collect();
            v.sort();
            v.dedup();
            v
        };
        let remises: Vec<(usize, i64)> = (0..rang.len())
            .filter(|&k| self.marque_pourcent(rang, k))
            .flat_map(|k| {
                self.pourcentages(&self.jetons[rang[k]])
                    .into_iter()
                    .filter(|v| *v > 0)
                    .map(move |v| (k, v))
            })
            .collect();
        let mut par_valeurs: BTreeMap<(i64, i64, i64, i64), Triplet> = BTreeMap::new();
        let n = rang.len();
        let fortes = |k: usize| -> Vec<i64> {
            let mut v: Vec<i64> = self.jetons[rang[k]]
                .montants
                .iter()
                .filter(|l| l.forte && l.v != 0)
                .map(|l| l.v)
                .collect();
            v.sort();
            v.dedup();
            v
        };
        for qi in 0..n {
            for q in lectures(qi, false) {
                for pi in qi + 1..n {
                    for p in lectures(pi, true) {
                        for mi in pi + 1..n {
                            for m in fortes(mi) {
                                let mut candidats: Vec<Option<(usize, i64)>> = vec![None];
                                candidats.extend(
                                    remises
                                        .iter()
                                        .filter(|(k, _)| *k != qi && *k != pi && *k != mi)
                                        .map(|x| Some(*x)),
                                );
                                for r in candidats {
                                    let rv = r.map_or(0, |x| x.1);
                                    // Le taux imprimé sur la rangée, hors des trois cellules.
                                    let prises: Vec<usize> =
                                        [Some(qi), Some(pi), Some(mi), r.map(|x| x.0)]
                                            .into_iter()
                                            .flatten()
                                            .map(|k| rang[k])
                                            .collect();
                                    let ttc = match self.fermeture((q, p, m, rv), rang, &prises) {
                                        Some(None) => None,
                                        Some(Some(code)) if avec_ttc => Some(code),
                                        _ => continue,
                                    };
                                    let t = Triplet {
                                        q: (qi, q),
                                        p: (pi, p),
                                        m: (mi, m),
                                        r,
                                        ttc,
                                    };
                                    let cle = t.valeurs();
                                    let garder = match par_valeurs.get(&cle) {
                                        None => true,
                                        Some(x) => (t.m.0, t.q.0, t.p.0) > (x.m.0, x.q.0, x.p.0),
                                    };
                                    if garder {
                                        par_valeurs.insert(cle, t);
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        sans_les_prix_nets(par_valeurs.into_values().collect())
    }

    /// La désignation : les jetons donnés, ligne par ligne, cités.
    /// `ancre` est la cellule chiffrée de la ligne (sa quantité) : la ligne de texte qui la
    /// recouvre le plus est la ligne principale ; d'une autre ligne, seuls les mots qui se
    /// tiennent dans son étendue en sont la suite — un bloc posé à côté du tableau
    /// (« MATRICULE FISCAL ») que la rangée a recouvert n'en est pas.
    /// Une ligne qui ouvre un autre champ de la parcelle (`ouvre_un_autre_champ`) n'en est
    /// pas non plus. Rien ne reste : pas de désignation.
    fn designation(
        &self,
        jetons: &[usize],
        ancre: Option<usize>,
        chiffres: &[usize],
    ) -> Option<Cite> {
        let lignes = sans_les_autres_champs(
            self.jetons,
            en_lignes(self.jetons, jetons),
            ancre,
            &self.autres_champs,
        );
        // ni une ligne au-dessus de la principale qui ne recentre pas le texte sur les chiffres
        let lignes = colonnes::au_dessus_centrees(self.jetons, lignes, chiffres, ancre);
        if lignes.is_empty() {
            return None;
        }
        let recouvre = |l: &Vec<usize>, a: &Jeton| {
            l.iter()
                .map(|&k| (self.jetons[k].y1.min(a.y1) - self.jetons[k].y0.max(a.y0)).max(0.0))
                .fold(0.0, f64::max)
        };
        let principale = ancre.and_then(|a| {
            let a = &self.jetons[a];
            (0..lignes.len()).max_by(|&x, &y| {
                recouvre(&lignes[x], a)
                    .partial_cmp(&recouvre(&lignes[y], a))
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
        });
        let ordre: Vec<usize> = match principale {
            Some(m) => {
                // l'étendue de la ligne principale, élargie d'un blanc entre deux mots
                let h = lignes[m]
                    .iter()
                    .map(|&k| self.jetons[k].y1 - self.jetons[k].y0)
                    .fold(0.0, f64::max);
                let x0 = lignes[m]
                    .iter()
                    .map(|&k| self.jetons[k].x0)
                    .fold(f64::MAX, f64::min)
                    - 2.0 * h;
                let x1 = lignes[m]
                    .iter()
                    .map(|&k| self.jetons[k].x1)
                    .fold(f64::MIN, f64::max)
                    + 2.0 * h;
                lignes
                    .iter()
                    .enumerate()
                    .flat_map(|(i, l)| {
                        l.iter().copied().filter(move |&k| {
                            i == m || self.jetons[k].x1 > x0 && self.jetons[k].x0 < x1
                        })
                    })
                    .collect()
            }
            None => lignes.into_iter().flatten().collect(),
        };
        Some(Cite::lue(
            crate::entree::texte_joint(ordre.iter().map(|&k| &self.jetons[k])),
            ordre.iter().map(|&k| self.cite(k)).collect(),
        ))
    }

    /// Le taux d'une rangée : parmi ces jetons, ceux qui valent un taux du barème ;
    /// plusieurs taux distincts ou aucun → absent.
    fn taux_parmi(&self, jetons: impl Iterator<Item = usize>) -> Option<TauxCite> {
        let mut trouves: Vec<(String, usize)> = Vec::new();
        for jk in jetons {
            for v in self.taux_lus(&self.jetons[jk]) {
                if let Some(c) = self.taux_de(v) {
                    trouves.push((c.to_string(), jk));
                }
            }
        }
        let mut codes: Vec<&String> = trouves.iter().map(|(c, _)| c).collect();
        codes.sort();
        codes.dedup();
        if codes.len() == 1 {
            let code = codes[0].clone();
            let refs = trouves
                .iter()
                .filter(|(c, _)| *c == code)
                .map(|(_, k)| self.cite(*k))
                .collect();
            Some(TauxCite {
                code,
                refs,
                deduit: None,
            })
        } else {
            None
        }
    }

    fn cite(&self, k: usize) -> RefJeton {
        let j = &self.jetons[k];
        RefJeton {
            page: j.page,
            ordinal: j.ordinal,
        }
    }

    fn sortie(&self, rang: &[usize], t: &Triplet, avec_taux: bool) -> LigneSortie {
        let avant = sans_la_remise(
            &rang[..t.q.0],
            t.r.map(|(k, _)| rang[k]),
            self.jetons,
            &self.lex,
        );
        // Une rangée arabe retournée « 19 | 1 | ملف … | 1 481,900 » : avant la quantité ne reste
        // que le taux ; la désignation suit la quantité, avant le prix (un carnet arabe, jeu des
        // factures tunisiennes du 5 décembre 2026, FACT_007). Le côté de la désignation est
        // celui qui porte des lettres.
        let lettres = |k: &usize| self.jetons[*k].texte.chars().any(char::is_alphabetic);
        let pris = [Some(t.q.0), Some(t.p.0), Some(t.m.0), t.r.map(|x| x.0)];
        let entre: Vec<usize> = (t.q.0 + 1..t.p.0.max(t.q.0 + 1))
            .filter(|k| !pris.contains(&Some(*k)))
            .map(|k| rang[k])
            .collect();
        // « 2 x 3,500 » : entre la quantité et le prix, rien que des signes du lexique
        // (`operateurs_produit`, Lot 2b). Ce n'est pas une désignation. Un signe parmi d'autres
        // mots (« Câble 2,5 × 3 mm » d'une rangée retournée) reste dans la désignation.
        let entre = if !entre.is_empty()
            && entre
                .iter()
                .all(|&k| self.lex.operateur(&self.jetons[k].texte))
        {
            Vec::new()
        } else {
            entre
        };
        let au_milieu = !avant.iter().any(lettres) && entre.iter().any(lettres);
        let gauche = if au_milieu {
            entre.clone()
        } else {
            avant.clone()
        };
        let chiffres: Vec<usize> = [t.q.0, t.p.0, t.m.0].iter().map(|&k| rang[k]).collect();
        let designation = if gauche.is_empty() {
            None
        } else {
            self.designation(&gauche, Some(rang[t.q.0]), &chiffres)
        };
        let un = |(k, v): (usize, i64)| Cite::lue(v.to_string(), vec![self.cite(rang[k])]);
        // Le taux : un jeton de la rangée, à droite de la quantité, hors q, p, m et remise.
        let taux = if avec_taux {
            if au_milieu {
                // tout ce que la rangée porte hors de ses cellules et de sa désignation
                self.taux_parmi(
                    rang.iter()
                        .enumerate()
                        .filter(|(k, jk)| !pris.contains(&Some(*k)) && !gauche.contains(jk))
                        .map(|(_, &jk)| jk),
                )
            } else {
                self.taux_parmi(
                    rang.iter()
                        .enumerate()
                        .skip(t.q.0 + 1)
                        .filter(|(k, _)| !pris.contains(&Some(*k)))
                        .map(|(_, &jk)| jk),
                )
            }
        } else {
            None
        };
        LigneSortie {
            designation,
            quantite: Some(un(t.q)),
            prix: Some(un(t.p)),
            remise: t.r.map(un),
            montant: un(t.m),
            taux,
            prix_ttc: t.ttc.is_some(),
            non_fermee: false,
        }
    }
}

/// Une ligne qui imprime son prix brut, sa remise ET son prix net (« 1 500,000 | 5 % |
/// 1 425,000 ») ferme deux fois sur la même quantité et le même montant : q × brut × (1 − r)
/// et q × net. Ce n'est pas un doute, c'est la même ligne : le prix net se déduit des deux
/// autres. La lecture qui explique toutes les cellules (prix unitaire et remise) reste.
fn sans_les_prix_nets(ts: Vec<Triplet>) -> Vec<Triplet> {
    let nette = |t: &Triplet| {
        t.r.is_none()
            && ts
                .iter()
                .any(|b| b.r.is_some() && b.q == t.q && b.m == t.m && b.p.0 != t.p.0)
    };
    let garde: Vec<bool> = ts.iter().map(|t| !nette(t)).collect();
    let mut garde = garde.into_iter();
    ts.into_iter()
        .filter(|_| garde.next().unwrap_or(true))
        .collect()
}

/// Les jetons d'une désignation, sans la REMISE que la ligne y a prise, ni l'annotation
/// qui l'entoure : « Vitrerie trimestrielle (remise 10 %) » — la cellule « 10 » prise,
/// « (remise » et « %) » restaient dans la désignation (banc sans IA du 4 novembre 2026,
/// 100/A-07, couche de texte). L'annotation est le groupe entre parenthèses qui contient la
/// remise, sur sa rangée ; sans parenthèses, le « % » seul qui la suit.
/// L'écart (en hauteurs de mot) au-delà duquel deux mots d'une rangée ne sont plus voisins.
const ECART_DE_COLONNE: f64 = 4.0;

/// Une désignation lue avec la trace d'une faute de lecture (voir l'appelant).
fn designation_douteuse(jetons: &[&Jeton], lex: &Lexique) -> bool {
    let lettres = |j: &Jeton| j.texte.chars().filter(|c| c.is_alphabetic()).count();
    // une lettre seule, suivie sur sa rangée d'un mot en minuscule
    let fragment = jetons.iter().enumerate().any(|(i, j)| {
        let t = j.texte.trim();
        t.chars().count() == 1
            && t.chars().all(char::is_alphabetic)
            && !lex.une_lettre.contains(&t.to_lowercase())
            && jetons.get(i + 1).is_some_and(|s| {
                s.page == j.page
                    && (s.y0 - j.y0).abs() < (j.y1 - j.y0)
                    && s.texte.chars().next().is_some_and(char::is_lowercase)
            })
    });
    // une parenthèse ouverte et jamais refermée
    let texte: String = jetons
        .iter()
        .map(|j| j.texte.as_str())
        .collect::<Vec<_>>()
        .join(" ");
    let compte = |formes: &[Forme]| -> usize { formes.iter().map(|f| f.compte(&texte)).sum() };
    let ouverte = compte(&lex.ouvrantes) > compte(&lex.fermantes);
    // un mot isolé sur sa rangée, loin de tous les autres
    let isole = (0..jetons.len()).any(|i| {
        let j = jetons[i];
        let h = (j.y1 - j.y0).max(f64::EPSILON);
        let voisins: Vec<&Jeton> = (0..jetons.len())
            .filter(|&k| k != i && jetons[k].page == j.page && (jetons[k].y0 - j.y0).abs() < h)
            .map(|k| jetons[k])
            .collect();
        lettres(j) > 0
            && !voisins.is_empty()
            && voisins
                .iter()
                .all(|k| (k.x0 - j.x1).max(j.x0 - k.x1) > ECART_DE_COLONNE * h)
    });
    fragment || ouverte || isole
}

pub(crate) fn sans_la_remise(
    pris: &[usize],
    remise: Option<usize>,
    jetons: &[Jeton],
    lex: &Lexique,
) -> Vec<usize> {
    let Some(r) = remise else {
        return pris.to_vec();
    };
    let jr = &jetons[r];
    let rangee = |i: usize| {
        let j = &jetons[i];
        j.page == jr.page
            && (j.y1.min(jr.y1) - j.y0.max(jr.y0)) > 0.5 * (j.y1 - j.y0).min(jr.y1 - jr.y0)
    };
    let ouvre = pris
        .iter()
        .filter(|&&i| rangee(i) && jetons[i].x1 <= jr.x0 + f64::EPSILON)
        .max_by(|&&a, &&b| {
            jetons[a]
                .x0
                .partial_cmp(&jetons[b].x0)
                .unwrap_or(std::cmp::Ordering::Equal)
        })
        .filter(|&&i| {
            let t = jetons[i].texte.trim_start();
            lex.ouvrantes.iter().any(|o| o.en_tete(t))
        });
    let ferme = pris
        .iter()
        .filter(|&&i| rangee(i) && jetons[i].x0 >= jr.x1 - f64::EPSILON)
        .min_by(|&&a, &&b| {
            jetons[a]
                .x0
                .partial_cmp(&jetons[b].x0)
                .unwrap_or(std::cmp::Ordering::Equal)
        })
        .copied();
    let (x0, x1) = match (ouvre, ferme) {
        (Some(&o), Some(f))
            if lex
                .fermantes
                .iter()
                .any(|c| c.en_fin(jetons[f].texte.trim_end())) =>
        {
            (jetons[o].x0, jetons[f].x1)
        }
        (_, Some(f)) if lex.marque_seule(&jetons[f].texte) => (jr.x0, jetons[f].x1),
        _ => (jr.x0, jr.x1),
    };
    pris.iter()
        .copied()
        .filter(|&i| {
            i != r
                && !(rangee(i)
                    && jetons[i].x0 >= x0 - f64::EPSILON
                    && jetons[i].x1 <= x1 + f64::EPSILON)
        })
        .collect()
}

/// Les colonnes de remise d'un tableau : sur une rangée d'en-tête, l'intitulé, mot entier, d'un
/// repère du champ de la remise (« Remise », « R. »). Une rangée est un en-tête quand elle porte
/// au moins deux autres intitulés de la parcelle des lignes ; ou, sans aucun chiffre, celui de la
/// quantité ou du prix ; ou, sans aucun chiffre, un « % » contre l'intitulé (« Rem.% ») : un
/// en-tête qui dit « Produit | Qté | Px unit. | Rem.% | Montant » est encore un en-tête. Banc
/// sans IA du 4 novembre 2026 : « 5,00 » sous « R. », sans « % » sur la ligne, n'était pas une
/// remise, et les lignes de 46 factures ne fermaient pas. La colonne s'étend d'une largeur d'intitulé de part et d'autre (un nombre
/// se cadre à droite sous un intitulé court).
fn colonnes_de_remise(op: &OpLignes, entree: &Entree, lex: &Lexique) -> Vec<(f64, f64, f64)> {
    let cle = |s: &str| {
        crate::reperes::normaliser(s)
            .chars()
            .filter(|c| c.is_alphanumeric())
            .collect::<String>()
    };
    let grille = &entree.grille;
    let index = |nom: &str| {
        grille
            .champs
            .iter()
            .position(|c| c.code == nom.trim_end_matches('?'))
    };
    let Some(r) = op.remise.as_deref().and_then(index) else {
        return Vec::new();
    };
    let Some(parcelle) = index(&op.designation).and_then(|d| grille.champs[d].parcelle.clone())
    else {
        return Vec::new();
    };
    let reperes = |c: &crate::entree::Champ| -> Vec<String> {
        c.reperes_fr
            .iter()
            .chain(c.reperes_ar.iter())
            .map(|x| cle(x))
            .filter(|x| !x.is_empty())
            .collect()
    };
    let de_la_remise = reperes(&grille.champs[r]);
    // Les intitulés des autres colonnes, et parmi eux ceux qui n'existent que dans un tableau
    // d'articles : la quantité et le prix.
    let mut des_lignes: Vec<String> = Vec::new();
    let mut des_prix: Vec<String> = Vec::new();
    for (k, c) in grille.champs.iter().enumerate() {
        if k == r || c.parcelle.as_deref() != Some(parcelle.as_str()) {
            continue;
        }
        let cles = reperes(c);
        if [&op.colonnes[0], &op.colonnes[1]]
            .into_iter()
            .chain(op.prix_ttc.as_ref())
            .any(|n| index(n) == Some(k))
        {
            des_prix.extend(cles.iter().cloned());
        }
        des_lignes.extend(cles);
    }
    let mut colonnes = Vec::new();
    for rang in rangees_selon(&entree.jetons, f64::min) {
        let cles: Vec<String> = rang.iter().map(|&i| cle(&entree.jetons[i].texte)).collect();
        if !cles.iter().any(|k| de_la_remise.contains(k))
            && !rang
                .iter()
                .any(|&i| lex.marque_seule(&entree.jetons[i].texte))
        {
            continue;
        }
        // Un intitulé tient souvent en plusieurs mots (« Prix unitaire », « Montant HT ») :
        // des jetons qui se suivent, recollés.
        let intitules = |parmi: &[String]| -> usize {
            let mut n = 0;
            let mut i = 0;
            while i < cles.len() {
                let mut texte = String::new();
                let fin = (i..cles.len())
                    .take_while(|&f| {
                        texte.push_str(&cles[f]);
                        parmi.iter().any(|p| p.starts_with(texte.as_str()))
                    })
                    .filter(|&f| parmi.contains(&cles[i..=f].concat()))
                    .last()
                    .filter(|_| !cles[i].is_empty());
                match fin {
                    Some(f) => {
                        n += 1;
                        i = f + 1;
                    }
                    None => i += 1,
                }
            }
            n
        };
        // Une rangée sans aucun chiffre n'est pas une ligne d'articles ni un total.
        let sans_chiffre = !rang
            .iter()
            .any(|&i| entree.jetons[i].texte.chars().any(char::is_numeric));
        let en_pourcent = |p: usize| {
            [Some(p), p.checked_sub(1), Some(p + 1)]
                .into_iter()
                .flatten()
                .filter_map(|q| rang.get(q))
                .any(|&i| lex.marque(&entree.jetons[i].texte))
        };
        // Le voisin de l'intitulé, à un blanc près : « R % », « Rem. % » en deux mots.
        let accole = |p: usize, q: Option<usize>| -> Option<&Jeton> {
            let (j, v) = (&entree.jetons[rang[p]], &entree.jetons[*rang.get(q?)?]);
            ((v.x0 - j.x1).max(j.x0 - v.x1) <= j.y1 - j.y0).then_some(v)
        };
        let seuls = cles.iter().filter(|k| des_lignes.contains(k)).count();
        let deux = seuls.max(intitules(&des_lignes)) >= 2;
        let un_prix = sans_chiffre && intitules(&des_prix) >= 1;
        for (p, (&i, k)) in rang.iter().zip(&cles).enumerate() {
            let j = &entree.jetons[i];
            let voisins = [accole(p, p.checked_sub(1)), accole(p, Some(p + 1))];
            // Un « % » seul dans sa colonne, sous un en-tête d'articles, est une remise possible :
            // l'équation de la ligne la confirme, ou la ligne reste sans elle.
            let pourcent_seul =
                deux && lex.marque_seule(&j.texte) && voisins.iter().all(Option::is_none);
            if pourcent_seul
                || de_la_remise.contains(k) && (deux || un_prix || sans_chiffre && en_pourcent(p))
            {
                // le « % » accolé fait partie de l'intitulé : la colonne s'étend sous les deux
                let (x0, x1) = voisins
                    .into_iter()
                    .flatten()
                    .filter(|v| lex.marque_seule(&v.texte))
                    .fold((j.x0, j.x1), |(a, b), v| (a.min(v.x0), b.max(v.x1)));
                // au moins la hauteur du texte : un nombre dépasse un intitulé d'un seul signe
                let w = (x1 - x0).max(j.y1 - j.y0);
                colonnes.push((x0 - w, x1 + w, j.y1));
            }
        }
    }
    colonnes
}

/// La valeur prouvée d'un champ scalaire au centre.
fn prouvee(champs: &BTreeMap<String, ChampSortie>, code: &str) -> Option<i64> {
    champs
        .get(code)
        .filter(|c| c.statut == "prouve")
        .and_then(|c| c.valeur.as_ref())
        .and_then(|v| v.parse().ok())
}

/// Prouve les lignes. Rend la sortie `lignes` et le statut de la preuve.
pub fn prouver(
    op: &OpLignes,
    entree: &Entree,
    champs: &BTreeMap<String, ChampSortie>,
) -> (LignesSortie, &'static str) {
    let pack = &entree.pack;
    // Le lexique vient du pack (`ref.lexique_des_lignes`) : absent ou illisible, les lignes
    // ne sont pas évaluées. Aucune valeur de repli ici.
    let lex = match pack.lexique_des_lignes.as_ref().map(Lexique::depuis) {
        Some(Ok(l)) => l,
        Some(Err(pourquoi)) => return (sans_lexique(pourquoi), "non_evaluable"),
        None => return (sans_lexique("lexique_absent"), "non_evaluable"),
    };
    let colonnes_remise = colonnes_de_remise(op, entree, &lex);
    let ctx = Contexte {
        jetons: &entree.jetons,
        tol: pack.tolerance,
        unite: 10i128.pow(pack.decimales),
        lex,
        bareme: op
            .bareme
            .as_ref()
            .and_then(|b| pack.baremes.get(b))
            .map(|v| {
                v.iter()
                    .filter(|t| t.ppm > 0)
                    .map(|t| (t.code.clone(), t.ppm))
                    .collect()
            })
            .unwrap_or_default(),
        prix_ttc: op.prix_ttc.is_some(),
        colonnes_remise,
        autres_champs: autres_champs(&op.designation, &entree.grille),
    };
    let vide = |statut: &str| LignesSortie {
        statut: statut.into(),
        instances: Vec::new(),
        taux_par_base: "non_evaluable".into(),
        deduites: None,
        remise_globale: None,
        complet: None,
        pourquoi: None,
        montants_non_cites: Vec::new(),
        appuis_disjoints: None,
        rattachables: false,
        taux_deductibles: false,
    };

    let droits = redresses(&entree.jetons);
    let mut rangs = scinder_les_empilees(rangees(&droits), &droits);
    // Une rangée de droite à gauche (un tableau arabe : « المبلغ | الأداء | سعر الوحدة |
    // الكمية | البيان ») porte ses cellules dans l'ordre inverse : montant, prix, quantité,
    // puis la désignation. Quand elle ne se lit pas de gauche à droite, elle se lit
    // retournée — sa désignation, alors à la suite de la quantité, reprend son ordre de
    // lecture. Banc sans IA du 4 novembre 2026 : aucune ligne d'une facture arabe n'était lue.
    for r in rangs.iter_mut() {
        if ctx.triplets(r, true).is_empty()
            && r.iter()
                .any(|&k| crate::reperes::droite_a_gauche(&droits[k].texte))
        {
            let retournee: Vec<usize> = r.iter().rev().copied().collect();
            if !ctx.triplets(&retournee, true).is_empty() {
                *r = retournee;
            }
        }
    }
    // Les rangées candidates (Lot 4, en ombre) : une rangée sans ligne se rattache à sa
    // voisine du dessus ou du dessous. Dans l'actif, seulement le signe que la passe d'ombre
    // aurait à rejouer ; dans cette passe, les rangées rattachées.
    let mut rattachables = false;
    if entree.rangees_candidates || entree.ombre.as_ref().is_some_and(|o| o.rangees_candidates) {
        if let Some(r) = rattacher_les_rangees(&ctx, &rangs, &droits) {
            if entree.rangees_candidates {
                rangs = r;
            } else {
                rattachables = true;
            }
        }
    }
    let candidates: Vec<(usize, Vec<Triplet>)> = rangs
        .iter()
        .enumerate()
        .map(|(i, r)| (i, ctx.triplets(r, true)))
        .filter(|(_, t)| !t.is_empty())
        .collect();
    let cibles: Vec<i64> = [Some(op.montant_total.as_str()), op.total_brut.as_deref()]
        .into_iter()
        .flatten()
        .filter_map(|c| prouvee(champs, c))
        .collect();
    // Les rangées LUES, sans preuve : chacune ferme q × p = m d'une seule façon. Décision
    // du dirigeant (5 novembre 2026) : les lignes qu'aucune somme ne prouve se montrent
    // telles que l'OCR rapide les lit, SIGNALÉES (« lu, non vérifié ») ; la lecture de nuit
    // les reprend. Rien n'en est affirmé.
    // Les jetons que le centre cite déjà.
    let du_centre: BTreeSet<(u32, u32)> = champs
        .values()
        .flat_map(|c| {
            let des_instances = c.instances.iter().flatten().flat_map(|i| i.refs.iter());
            c.refs.iter().chain(des_instances)
        })
        .map(|r| (r.page, r.ordinal))
        .collect();
    // Une rangée du tableau que rien ne ferme (une remise que l'en-tête ne nomme pas) se montre
    // avec elles : une ligne lue ne se perd pas.
    let lues_sans_preuve = |candidates: &[(usize, Vec<Triplet>)]| -> milieu::Lu {
        let mut lignes: Vec<(usize, LigneSortie)> = candidates
            .iter()
            .filter(|(_, ts)| ts.len() == 1)
            .map(|(ri, ts)| (*ri, ctx.sortie(&rangs[*ri], &ts[0], op.avec_taux)))
            .collect();
        lignes.extend(milieu::rangees_non_fermees(
            &ctx,
            op,
            &entree.grille,
            &rangs,
            candidates,
            &cibles,
            &du_centre,
        ));
        lignes.sort_by_key(|(ri, _)| *ri);
        milieu::Lu {
            instances: lignes.into_iter().map(|(_, l)| l).collect(),
            deduites: 0,
            remise_globale: None,
        }
    };
    // Des rangées non fermées dont la somme fait le total : elles restent à vérifier une à une,
    // mais il n'en manque aucune.
    let en_echec = |lues: &milieu::Lu| -> &'static str {
        let somme: Option<i64> = lues
            .instances
            .iter()
            .map(|l| l.montant.valeur.parse::<i64>().ok())
            .sum();
        if somme.is_some_and(|s| cibles.contains(&s)) {
            "lignes_non_fermees"
        } else {
            "somme_en_ecart"
        }
    };
    let mut verdict = "verifiee";
    let mut pourquoi: Option<&'static str> = None;
    let lu = if candidates.is_empty() {
        // aucune rangée q × p = m : seule une graine ancrée par l'en-tête peut lire le tableau
        let r = if cibles.is_empty() {
            None
        } else {
            milieu::prouver(&ctx, op, &entree.grille, &rangs, &cibles)
        };
        let lues = match r {
            None if !cibles.is_empty() => {
                Some(lues_sans_preuve(&[])).filter(|l| !l.instances.is_empty())
            }
            _ => None,
        };
        match r.or_else(|| {
            let l = lues?;
            verdict = "echec";
            pourquoi = Some(en_echec(&l));
            Some(l)
        }) {
            Some(r) => r,
            None => {
                let mut l = vide("absent");
                l.pourquoi = Some("aucune_rangee");
                l.rattachables = rattachables;
                l.montants_non_cites = non_cites(&ctx, &droits, &rangs, &[], champs);
                return (l, "non_evaluable");
            }
        }
    } else if cibles.is_empty() {
        verdict = "non_evaluable";
        pourquoi = Some("attend_un_total_prouve");
        lues_sans_preuve(&candidates)
    } else {
        let lues = lues_sans_preuve(&candidates);
        match toujours(&ctx, op, &rangs, candidates, &cibles) {
            Ok(instances) => milieu::Lu {
                instances,
                deduites: 0,
                remise_globale: None,
            },
            // la stratégie de toujours ne prouve pas : la lecture du milieu, sinon son verdict
            Err(st) => match milieu::prouver(&ctx, op, &entree.grille, &rangs, &cibles) {
                Some(r) => r,
                None => {
                    verdict = st;
                    pourquoi = Some(match st {
                        "echec" => en_echec(&lues),
                        "indeterminee" => "plusieurs_sommes",
                        _ => "hors_budget",
                    });
                    lues
                }
            },
        }
    };
    let prouvees = verdict == "verifiee";
    let milieu::Lu {
        mut instances,
        deduites,
        remise_globale,
    } = lu;
    let affiner = |instances: &mut Vec<LigneSortie>| {
        colonnes::affiner(
            instances,
            &droits,
            &rangs,
            &entree.grille,
            &op.designation,
            &ctx.lex,
        );
    };
    // Une ligne montrée sans équation situe la colonne avec les autres, sans jamais faire taire
    // la désignation qu'une ligne fermée porte seule.
    let mut fermees: Vec<LigneSortie> = instances
        .iter()
        .filter(|l| !l.non_fermee)
        .cloned()
        .collect();
    let mixtes = fermees.len() < instances.len();
    affiner(&mut instances);
    if mixtes {
        affiner(&mut fermees);
        for (l, seule) in instances.iter_mut().filter(|l| !l.non_fermee).zip(fermees) {
            l.designation = l.designation.take().or(seule.designation);
        }
    }
    // Les chiffres d'une ligne sont prouvés par le calcul ; sa désignation ne l'est par
    // rien. Un mot que l'OCR lit sans assurance (« كاء » pour « كراء ») ferait une
    // désignation fausse : elle est tue, la ligne reste.
    // Un mot que l'OCR a pu mal lire (le lexique de l'adaptateur) fait taire la désignation
    // aussi : « Transport de matérel », « 12 chifres ».
    // Un caractère lu sans assurance aussi : « sans fi » pour « sans fil » sous une tache.
    let incertains: BTreeSet<(u32, u32)> = entree
        .jetons
        .iter()
        .filter(|j| j.incertain(pack))
        .map(|j| (j.page, j.ordinal))
        .collect();
    // Décision du dirigeant (5 novembre 2026) : la désignation incertaine se MONTRE, au
    // statut `incertain` (« lu, non vérifié ») ; elle n'est jamais rendue comme lue.
    for l in instances.iter_mut() {
        if let Some(d) = l.designation.as_mut() {
            if d.refs
                .iter()
                .any(|r| incertains.contains(&(r.page, r.ordinal)))
            {
                d.statut = Some("incertain");
            }
        }
    }
    // Une désignation qui porte la trace d'une lecture fautive ne se rend pas lue non plus
    // (jeu des factures tunisiennes du 5 décembre 2026, cinq désignations fausses affirmées) :
    // une lettre seule collée à un mot (« S rum » pour « Sérum », « b tir » pour « bâtir » :
    // l'OCR a perdu l'accent), une parenthèse ouverte qu'elle ne referme pas (« Grignons
    // d'olive (rem. »), ou un mot isolé loin des autres sur sa rangée (la colonne de l'unité,
    // « … مصقول | نسخة »).
    let par_ref: BTreeMap<(u32, u32), &Jeton> = entree
        .jetons
        .iter()
        .map(|j| ((j.page, j.ordinal), j))
        .collect();
    for l in instances.iter_mut() {
        let Some(d) = l.designation.as_mut() else {
            continue;
        };
        if d.statut.is_some() {
            continue;
        }
        let jetons: Vec<&Jeton> = d
            .refs
            .iter()
            .filter_map(|r| par_ref.get(&(r.page, r.ordinal)).copied())
            .collect();
        if designation_douteuse(&jetons, &ctx.lex) {
            d.statut = Some("incertain");
        }
    }
    colonnes::douter_des_bords(&mut instances, &droits, &entree.grille, &op.designation);
    if !prouvees {
        if instances.is_empty() {
            let mut l = vide("signale");
            l.pourquoi = pourquoi;
            l.rattachables = rattachables;
            l.montants_non_cites = non_cites(&ctx, &droits, &rangs, &[], champs);
            return (l, verdict);
        }
        // Tout est-il lu ? Chaque ligne a sa désignation, sa quantité, son prix et son
        // montant ; et, de la première à la dernière ligne lue (à une rangée près), aucune
        // rangée qui porte deux montants n'a été laissée de côté (un chiffre perdu, des
        // triplets ambigus). Au doute, `complet` est faux : il ne dit jamais plus que lu.
        let cites: BTreeSet<(u32, u32)> = instances
            .iter()
            .flat_map(|l| l.montant.refs.iter().map(|r| (r.page, r.ordinal)))
            .collect();
        let mut ys: Vec<f64> = instances
            .iter()
            .flat_map(|l| l.montant.refs.iter())
            .filter_map(|r| {
                droits
                    .iter()
                    .find(|j| j.page == r.page && j.ordinal == r.ordinal)
                    .map(|j| j.y0)
            })
            .collect();
        ys.sort_by(f64::total_cmp);
        // une rangée de plus au-dessus et au-dessous : le pas médian entre deux lignes lues
        let mut pas: Vec<f64> = ys.windows(2).map(|w| w[1] - w[0]).collect();
        pas.sort_by(f64::total_cmp);
        let pas = pas.get(pas.len() / 2).copied().unwrap_or(0.03);
        let (haut, bas) = (
            ys.first().copied().unwrap_or(0.0) - 1.2 * pas,
            ys.last().copied().unwrap_or(0.0) + 1.2 * pas,
        );
        let laissee = rangs.iter().any(|r| {
            let y = droits[r[0]].y0;
            let montants = r
                .iter()
                .filter(|&&k| droits[k].montants.iter().any(|m| m.forte))
                .count();
            y >= haut
                && y <= bas
                && montants >= 2
                && !r
                    .iter()
                    .any(|&k| cites.contains(&(droits[k].page, droits[k].ordinal)))
        });
        let complet = !laissee
            && instances
                .iter()
                .all(|l| l.designation.is_some() && l.quantite.is_some() && l.prix.is_some());
        let montants_non_cites = non_cites(&ctx, &droits, &rangs, &instances, champs);
        let sortie = LignesSortie {
            statut: "signale".into(),
            instances,
            taux_par_base: "non_evaluable".into(),
            deduites: None,
            remise_globale: None,
            complet: Some(complet),
            pourquoi,
            montants_non_cites,
            appuis_disjoints: None,
            rattachables,
            taux_deductibles: false,
        };
        return (sortie, verdict);
    }
    let nuls = op
        .bareme
        .as_ref()
        .and_then(|b| pack.taux_nuls.get(b))
        .map(Vec::as_slice)
        .unwrap_or_default();
    // Les taux implicites (Lot 5, en ombre) : dans l'actif, seulement le signe que la passe
    // d'ombre aurait à rejouer ; dans cette passe, les taux déduits.
    let mut taux_deductibles = false;
    if entree.taux_implicites || entree.ombre.as_ref().is_some_and(|o| o.taux_implicites) {
        if let Some(d) = deduire_les_taux(&ctx, op, champs, nuls, &droits, &rangs, &instances) {
            if entree.taux_implicites {
                instances = d;
            } else {
                taux_deductibles = true;
            }
        }
    }
    // Les taxes annexes (Lot 7, en ombre) : dans la seule passe qui les cherche, la base de
    // chaque taux peut porter, en plus de ses lignes, une charge prouvée assise sur le total HT.
    let annexes = if entree.taxes_annexes {
        taxes_annexes_prouvees(op, entree, champs)
    } else {
        0
    };
    let taux_par_base = verifier_taux(op, champs, nuls, annexes, &mut instances);
    let montants_non_cites = non_cites(&ctx, &droits, &rangs, &instances, champs);
    let appuis_disjoints = Some(appuis_disjoints(&instances, op, champs));
    let sortie = LignesSortie {
        statut: "prouve".into(),
        instances,
        taux_par_base: taux_par_base.into(),
        deduites: (deduites > 0).then_some(deduites),
        remise_globale,
        complet: None,
        pourquoi: None,
        montants_non_cites,
        appuis_disjoints,
        rattachables,
        taux_deductibles,
    };
    (sortie, "verifiee")
}

/// L'écart vertical (en hauteurs de jeton) au-delà duquel deux rangées ne sont plus voisines :
/// une ligne blanche les sépare.
const ECART_DES_RANGEES_VOISINES: f64 = 1.0;

/// Les rangées candidates (Lot 4, 14 décembre 2026, en ombre) : un reçu imprime un article
/// sur deux lignes (« Stylo bleu        215,705 » puis « 7 x 30,815 »), et aucune des deux
/// rangées ne ferme seule q × p = m. Une rangée sans ligne se rattache à sa voisine
/// immédiate (au-dessus ou au-dessous, même page, sans ligne blanche entre elles) quand
/// l'autre n'a pas de ligne non plus et que leur réunion en a une. Unicité : une rangée qui
/// se rattacherait des deux côtés ne se rattache à aucun (deux lectures possibles, aucune
/// n'est choisie). Les trois cellules restent trois jetons distincts, et le montant n'est
/// jamais un morceau du jeton de la quantité ou du prix (`triplets`). Une rangée lue de
/// droite à gauche ne se rattache pas. Rien à rattacher : `None`.
///
/// La désignation vient d'une seule des deux rangées : exactement l'une porte des mots
/// (lettres hors signes du lexique et hors taux préfixés), l'autre n'a que des chiffres.
/// Deux rangées de mots ne se réunissent jamais (deux désignations voisines mêlées). La
/// réunion se lit dans l'ordre : les mots de tête de la rangée de mots, jusqu'au premier
/// écart de colonne, puis tout le reste par abscisse, pour que la désignation (« Vis 6 x
/// 40 ») précède la quantité même quand la rangée des chiffres est en retrait sous elle.
fn rattacher_les_rangees(
    ctx: &Contexte,
    rangs: &[Vec<usize>],
    droits: &[Jeton],
) -> Option<Vec<Vec<usize>>> {
    let seule: Vec<bool> = rangs
        .iter()
        .map(|r| !ctx.triplets(r, true).is_empty())
        .collect();
    let rtl = |r: &[usize]| {
        r.iter()
            .any(|&k| crate::reperes::droite_a_gauche(&droits[k].texte))
    };
    let bornes = |r: &[usize]| {
        let haut = r.iter().map(|&k| droits[k].y0).fold(f64::MAX, f64::min);
        let bas = r.iter().map(|&k| droits[k].y1).fold(f64::MIN, f64::max);
        let h = r
            .iter()
            .map(|&k| droits[k].y1 - droits[k].y0)
            .fold(0.0, f64::max);
        (haut, bas, h)
    };
    // un mot : des lettres, ni un signe du lexique (« x ») ni un taux préfixé (« T19% »)
    let mot = |k: usize| {
        let j = &droits[k];
        j.texte.chars().any(char::is_alphabetic)
            && !ctx.lex.operateur(&j.texte)
            && ctx.taux_lus(j).is_empty()
    };
    let de_mots: Vec<bool> = rangs.iter().map(|r| r.iter().any(|&k| mot(k))).collect();
    let par_x = |v: &mut Vec<usize>| {
        v.sort_by(|&x, &y| {
            droits[x]
                .x0
                .partial_cmp(&droits[y].x0)
                .unwrap_or(std::cmp::Ordering::Equal)
        })
    };
    // la désignation : les mots de tête de la rangée de mots, jusqu'au premier écart de
    // colonne (`ECART_DE_COLONNE`) ; puis le reste des deux rangées par abscisse
    let reunion = |mots: &[usize], chiffres: &[usize]| -> Option<Vec<usize>> {
        let mut tete: Vec<usize> = mots.to_vec();
        par_x(&mut tete);
        let fin = (1..tete.len())
            .find(|&i| {
                let (g, d) = (&droits[tete[i - 1]], &droits[tete[i]]);
                let h = (g.y1 - g.y0).max(d.y1 - d.y0);
                d.x0 - g.x1 > ECART_DE_COLONNE * h
            })
            .unwrap_or(tete.len());
        if !tete[..fin].iter().any(|&k| mot(k)) {
            return None;
        }
        let mut reste: Vec<usize> = tete.split_off(fin);
        reste.extend_from_slice(chiffres);
        par_x(&mut reste);
        tete.extend(reste);
        Some(tete)
    };
    let reunir = |i: usize| -> Option<Vec<usize>> {
        if de_mots[i] {
            reunion(&rangs[i], &rangs[i + 1])
        } else {
            reunion(&rangs[i + 1], &rangs[i])
        }
    };
    let mut paires: Vec<usize> = Vec::new();
    for i in 0..rangs.len().saturating_sub(1) {
        let (a, b) = (&rangs[i], &rangs[i + 1]);
        if seule[i] || seule[i + 1] || rtl(a) || rtl(b) || de_mots[i] == de_mots[i + 1] {
            continue;
        }
        if droits[a[0]].page != droits[b[0]].page {
            continue;
        }
        let ((_, bas_a, ha), (haut_b, _, hb)) = (bornes(a), bornes(b));
        if haut_b - bas_a > ECART_DES_RANGEES_VOISINES * ha.max(hb) {
            continue;
        }
        if reunir(i).is_some_and(|r| !ctx.triplets(&r, true).is_empty()) {
            paires.push(i);
        }
    }
    // une rangée prise dans deux réunions possibles n'est prise dans aucune
    let retenues: Vec<usize> = paires
        .iter()
        .copied()
        .filter(|&i| !paires.contains(&(i + 1)) && (i == 0 || !paires.contains(&(i - 1))))
        .collect();
    if retenues.is_empty() {
        return None;
    }
    let mut out = Vec::with_capacity(rangs.len());
    let mut i = 0;
    while i < rangs.len() {
        if retenues.contains(&i) {
            out.push(reunir(i)?);
            i += 2;
        } else {
            out.push(rangs[i].clone());
            i += 1;
        }
    }
    Some(out)
}

/// La garde des lignes d'une passe d'ombre (Lot 3, 14 décembre 2026) : des lignes prouvées
/// dans une passe d'ombre ne restent prouvées que si chaque cellule est lue (aucune
/// déduite), si les appuis de chaque montant sont disjoints et si les taux ne sont pas
/// contredits par les bases. Sinon elles sont rendues signalées, avec leur raison dans
/// `pourquoi` : `cellule_deduite`, `appuis_non_disjoints` ou `taux_contredits`. Le banc des
/// mutations collées (lecture OCR corrompue des jetons collés) a trouvé trois lignes
/// prouvées fausses sans elle : une quantité coupée (« 1 0x5,860 ») lue 1, et le prix
/// déduit du montant. Elle ne joue que sur la sortie de l'ombre : l'actif n'est pas touché.
pub fn garder_les_lignes_de_l_ombre(l: &mut LignesSortie) {
    if l.statut != "prouve" {
        return;
    }
    let raison = if l.deduites.is_some() {
        "cellule_deduite"
    } else if l.appuis_disjoints == Some(false) {
        "appuis_non_disjoints"
    } else if l.taux_par_base == "echec" {
        "taux_contredits"
    } else {
        return;
    };
    l.statut = "signale".into();
    l.pourquoi = Some(raison);
}

/// Les montants lus forts que ni une ligne ni un champ du centre ne citent, chacun avec la
/// raison que sa rangée en donne. Une trace (Lot 1, 14 décembre 2026) : elle ne lit rien de
/// plus et n'affirme rien.
fn non_cites(
    ctx: &Contexte,
    droits: &[Jeton],
    rangs: &[Vec<usize>],
    instances: &[LigneSortie],
    champs: &BTreeMap<String, ChampSortie>,
) -> Vec<MontantNonCite> {
    let mut cites: BTreeSet<(u32, u32)> = BTreeSet::new();
    for l in instances {
        for c in [
            Some(&l.montant),
            l.quantite.as_ref(),
            l.prix.as_ref(),
            l.remise.as_ref(),
        ]
        .into_iter()
        .flatten()
        {
            cites.extend(c.refs.iter().map(|r| (r.page, r.ordinal)));
        }
    }
    for c in champs.values() {
        cites.extend(c.refs.iter().map(|r| (r.page, r.ordinal)));
        for i in c.instances.iter().flatten() {
            cites.extend(i.refs.iter().map(|r| (r.page, r.ordinal)));
        }
    }
    let mut out = Vec::new();
    for r in rangs {
        let fortes: Vec<usize> = r
            .iter()
            .copied()
            .filter(|&k| droits[k].montants.iter().any(|m| m.forte))
            .collect();
        if fortes.is_empty() {
            continue;
        }
        let ts = ctx.triplets(r, true);
        for k in fortes {
            let j = &droits[k];
            if cites.contains(&(j.page, j.ordinal)) {
                continue;
            }
            let dans = ts
                .iter()
                .filter(|t| [r[t.q.0], r[t.p.0], r[t.m.0]].contains(&k))
                .count();
            let raison = if dans > 0 && ts.len() > 1 {
                "plusieurs_triplets"
            } else if dans > 0 {
                "rangee_ecartee"
            } else if r
                .iter()
                .filter(|&&x| droits[x].montants.iter().any(|m| m.forte))
                .count()
                >= 2
            {
                "sans_triplet"
            } else {
                "seul_sur_sa_rangee"
            };
            let valeur = j
                .montants
                .iter()
                .find(|m| m.forte)
                .map(|m| m.v.to_string())
                .unwrap_or_default();
            out.push(MontantNonCite {
                page: j.page,
                ordinal: j.ordinal,
                valeur,
                raison,
            });
        }
    }
    out
}

/// Les appuis de chaque ligne prouvée sont-ils disjoints, le montant exclu ? Le chemin du
/// produit (jetons de la quantité et du prix) et celui de la somme (jetons du total prouvé
/// et des montants des autres lignes) ne partagent aucun jeton ; un total sans jeton cité
/// (déduit) n'est pas un appui. Une mesure (Lot 1) : elle ne change aucune décision.
fn appuis_disjoints(
    instances: &[LigneSortie],
    op: &OpLignes,
    champs: &BTreeMap<String, ChampSortie>,
) -> bool {
    let refs = |c: Option<&Cite>| -> BTreeSet<(u32, u32)> {
        c.map(|c| c.refs.iter().map(|r| (r.page, r.ordinal)).collect())
            .unwrap_or_default()
    };
    let total: BTreeSet<(u32, u32)> = [Some(op.montant_total.as_str()), op.total_brut.as_deref()]
        .into_iter()
        .flatten()
        .filter_map(|c| champs.get(c))
        .filter(|c| c.statut == "prouve")
        .flat_map(|c| c.refs.iter().map(|r| (r.page, r.ordinal)))
        .collect();
    if total.is_empty() {
        return false;
    }
    instances.iter().enumerate().all(|(i, l)| {
        let produit: BTreeSet<(u32, u32)> = refs(l.quantite.as_ref())
            .union(&refs(l.prix.as_ref()))
            .copied()
            .collect();
        if produit.is_empty() {
            return false;
        }
        let mut somme = total.clone();
        for (k, autre) in instances.iter().enumerate() {
            if k != i {
                somme.extend(refs(Some(&autre.montant)));
            }
        }
        let m = refs(Some(&l.montant));
        produit.is_disjoint(&somme) && produit.is_disjoint(&m) && somme.is_disjoint(&m)
    })
}

/// La stratégie de toujours : toutes les rangées candidates sont des lignes. Rend les
/// lignes, ou le statut de la preuve quand elles ne ferment pas.
fn toujours(
    ctx: &Contexte,
    op: &OpLignes,
    rangs: &[Vec<usize>],
    candidates: Vec<(usize, Vec<Triplet>)>,
    cibles: &[i64],
) -> Result<Vec<LigneSortie>, &'static str> {
    // Toutes les rangées candidates sont des lignes : une combinaison de leurs triplets
    // dont la somme des montants vaut exactement un total prouvé.
    let mut fermantes: Vec<Vec<usize>> = Vec::new();
    let mut explorees: u64 = 0;
    let mut depasse = false;
    let mut choix: Vec<usize> = Vec::with_capacity(candidates.len());
    fn chercher(
        c: &[(usize, Vec<Triplet>)],
        cibles: &[i64],
        somme: i64,
        choix: &mut Vec<usize>,
        out: &mut Vec<Vec<usize>>,
        explorees: &mut u64,
        depasse: &mut bool,
    ) {
        if *depasse || out.len() > 1 {
            return;
        }
        *explorees += 1;
        if *explorees > PLAFOND_COMBINAISONS {
            *depasse = true;
            return;
        }
        let k = choix.len();
        if k == c.len() {
            if cibles.contains(&somme) {
                out.push(choix.clone());
            }
            return;
        }
        for (i, t) in c[k].1.iter().enumerate() {
            choix.push(i);
            chercher(c, cibles, somme + t.m.1, choix, out, explorees, depasse);
            choix.pop();
        }
    }
    chercher(
        &candidates,
        cibles,
        0,
        &mut choix,
        &mut fermantes,
        &mut explorees,
        &mut depasse,
    );
    if depasse {
        return Err("non_evaluable");
    }
    match fermantes.len() {
        0 => return Err("echec"),
        1 => {}
        _ => return Err("indeterminee"),
    }
    Ok(candidates
        .iter()
        .zip(&fermantes[0])
        .map(|((ri, ts), &i)| ctx.sortie(&rangs[*ri], &ts[i], op.avec_taux))
        .collect())
}

/// Le plafond des répartitions essayées par `deduire_les_taux` : au-delà, rien n'est déduit.
const PLAFOND_DES_REPARTITIONS: u64 = 100_000;

/// Les taux implicites (Lot 5, 14 décembre 2026, en ombre) : une ligne qui n'imprime pas son
/// taux le reçoit quand ses montants lus l'imposent seuls, jamais par défaut.
///
/// 1. Le TTC de la ligne : un jeton fort de sa rangée, hors de ses cellules, vaut
///    m × (1 + t) pour UN SEUL taux t du barème (à la tolérance du pack près).
/// 2. Les bases du pied : les bases par taux sont prouvées au centre, et une SEULE
///    répartition des lignes restées sans taux entre les taux de ces bases redonne chaque
///    base, avec les taux déjà lus. Deux répartitions ou plus : rien (ambigu). Le plafond
///    tombe avant de le savoir : rien.
///
/// Garde : les taux déduits ne contredisent jamais les bases lues au pied. Si, avec eux, la
/// somme des lignes par taux ne redonne plus les bases (`verifier_taux` dirait `echec`),
/// rien n'est déduit. Rien à déduire : `None`. Chaque taux déduit le dit (`deduit`).
fn deduire_les_taux(
    ctx: &Contexte,
    op: &OpLignes,
    champs: &BTreeMap<String, ChampSortie>,
    nuls: &[String],
    droits: &[Jeton],
    rangs: &[Vec<usize>],
    instances: &[LigneSortie],
) -> Option<Vec<LigneSortie>> {
    if !op.avec_taux || instances.iter().all(|l| l.taux.is_some()) {
        return None;
    }
    let mut out: Vec<LigneSortie> = instances.to_vec();
    let mut change = false;
    let montant = |l: &LigneSortie| l.montant.valeur.parse::<i64>().ok();
    // 1. le TTC lu sur la rangée de la ligne
    let index: BTreeMap<(u32, u32), usize> = droits
        .iter()
        .enumerate()
        .map(|(k, j)| ((j.page, j.ordinal), k))
        .collect();
    for l in out.iter_mut().filter(|l| l.taux.is_none()) {
        let Some(m) = montant(l) else { continue };
        let Some(km) = l
            .montant
            .refs
            .first()
            .and_then(|r| index.get(&(r.page, r.ordinal)))
        else {
            continue;
        };
        let Some(rang) = rangs.iter().find(|r| r.contains(km)) else {
            continue;
        };
        let pris: BTreeSet<(u32, u32)> = [
            Some(&l.montant),
            l.quantite.as_ref(),
            l.prix.as_ref(),
            l.remise.as_ref(),
        ]
        .into_iter()
        .flatten()
        .chain(l.designation.iter())
        .flat_map(|c| c.refs.iter().map(|r| (r.page, r.ordinal)))
        .collect();
        let mut trouves: Vec<(String, usize)> = Vec::new();
        for &k in rang {
            let j = &droits[k];
            if pris.contains(&(j.page, j.ordinal)) {
                continue;
            }
            for v in j.montants.iter().filter(|v| v.forte).map(|v| v.v) {
                for (code, t) in ctx.bareme.iter().filter(|(_, t)| *t > 0) {
                    let attendu = div_arrondi(m as i128 * (PPM + *t as i128), PPM);
                    if (attendu - v as i128).abs() <= ctx.tol as i128 {
                        trouves.push((code.clone(), k));
                    }
                }
            }
        }
        let mut codes: Vec<&String> = trouves.iter().map(|(c, _)| c).collect();
        codes.sort();
        codes.dedup();
        if let [code] = codes.as_slice() {
            let code = (*code).clone();
            let refs = trouves
                .iter()
                .filter(|(c, _)| *c == code)
                .map(|(_, k)| RefJeton {
                    page: droits[*k].page,
                    ordinal: droits[*k].ordinal,
                })
                .collect();
            l.taux = Some(TauxCite {
                code,
                refs,
                deduit: Some("ttc_de_la_ligne"),
            });
            change = true;
        }
    }
    // 2. la seule répartition qui redonne les bases du pied
    if let Some(bases) = bases_du_centre(op, champs) {
        let inconnues: Vec<usize> = (0..out.len()).filter(|&i| out[i].taux.is_none()).collect();
        let lus_hors_bases = out
            .iter()
            .filter_map(|l| l.taux.as_ref())
            .any(|t| !bases.contains_key(&t.code));
        if !inconnues.is_empty() && !lus_hors_bases {
            let codes: Vec<&String> = bases.keys().collect();
            let mut reste: Vec<i64> = codes.iter().map(|c| bases[*c]).collect();
            for l in out.iter().filter(|l| l.taux.is_some()) {
                let i = codes
                    .iter()
                    .position(|c| **c == l.taux.as_ref().unwrap().code)?;
                reste[i] -= montant(l)?;
            }
            let valeurs: Vec<i64> = inconnues
                .iter()
                .map(|&i| montant(&out[i]))
                .collect::<Option<_>>()?;
            if let Some(choix) = seule_repartition(&valeurs, &mut reste) {
                // aucun jeton de la rangée ne le porte : rien n'est cité (la base, au pied, est
                // citée par son champ ; la citer ici en ferait un appui de chaque ligne)
                for (&i, &c) in inconnues.iter().zip(&choix) {
                    out[i].taux = Some(TauxCite {
                        code: codes[c].clone(),
                        refs: Vec::new(),
                        deduit: Some("bases_du_pied"),
                    });
                }
                change = true;
            }
        }
    }
    if !change {
        return None;
    }
    // la garde : jamais contre les bases lues au pied
    let mut essai = out.clone();
    if verifier_taux(op, champs, nuls, 0, &mut essai) == "echec" {
        return None;
    }
    Some(out)
}

/// La seule façon de répartir `valeurs` entre les taux pour que chaque `reste` tombe à zéro :
/// pour chaque valeur, l'indice de son taux. Aucune, deux ou plus, ou le plafond
/// (`PLAFOND_DES_REPARTITIONS`) atteint : `None`.
fn seule_repartition(valeurs: &[i64], reste: &mut [i64]) -> Option<Vec<usize>> {
    // les plus grandes d'abord ; tant que tout est positif, un reste négatif coupe la branche
    let mut ordre: Vec<usize> = (0..valeurs.len()).collect();
    ordre.sort_by_key(|&i| std::cmp::Reverse(valeurs[i].abs()));
    let positives = valeurs.iter().all(|v| *v >= 0) && reste.iter().all(|r| *r >= 0);
    struct Recherche<'a> {
        valeurs: &'a [i64],
        ordre: Vec<usize>,
        positives: bool,
        courant: Vec<usize>,
        trouvee: Option<Vec<usize>>,
        nombre: u32,
        pas: u64,
    }
    fn chercher(r: &mut Recherche, n: usize, reste: &mut [i64]) -> bool {
        r.pas += 1;
        if r.pas > PLAFOND_DES_REPARTITIONS {
            return false;
        }
        if n == r.ordre.len() {
            if reste.iter().all(|x| *x == 0) {
                r.nombre += 1;
                if r.nombre == 1 {
                    let mut choix = vec![0; r.ordre.len()];
                    for (k, &i) in r.ordre.iter().enumerate() {
                        choix[i] = r.courant[k];
                    }
                    r.trouvee = Some(choix);
                }
            }
            return r.nombre < 2;
        }
        let v = r.valeurs[r.ordre[n]];
        for c in 0..reste.len() {
            reste[c] -= v;
            if !(r.positives && reste[c] < 0) {
                r.courant.push(c);
                let continuer = chercher(r, n + 1, reste);
                r.courant.pop();
                if !continuer {
                    reste[c] += v;
                    return false;
                }
            }
            reste[c] += v;
        }
        true
    }
    let mut r = Recherche {
        valeurs,
        ordre,
        positives,
        courant: Vec::new(),
        trouvee: None,
        nombre: 0,
        pas: 0,
    };
    let au_bout = chercher(&mut r, 0, reste);
    (au_bout && r.nombre == 1).then_some(r.trouvee).flatten()
}

/// Les bases par taux prouvées au centre, par code du barème. Une base seulement déduite
/// (non imprimée) n'est connue que pour un taux unique : c'est alors le total des bases du
/// groupe, prouvé au centre.
fn bases_du_centre(
    op: &OpLignes,
    champs: &BTreeMap<String, ChampSortie>,
) -> Option<BTreeMap<String, i64>> {
    op.base_par_taux
        .as_ref()
        .and_then(|b| champs.get(b))
        .and_then(|c| {
            if c.statut != "prouve" {
                return None;
            }
            let inst = c.instances.as_ref()?;
            let deduite = match inst.as_slice() {
                [_] => op.total_base.as_deref().and_then(|t| prouvee(champs, t)),
                _ => None,
            };
            if inst.is_empty() {
                return None;
            }
            inst.iter()
                .map(|i| {
                    Some((
                        i.taux.clone(),
                        i.valeur
                            .as_ref()
                            .and_then(|v| v.parse::<i64>().ok())
                            .or(deduite)?,
                    ))
                })
                .collect()
        })
}

/// Σ montants des lignes par taux = base de ce taux au centre, quand c'est évaluable :
/// `verifiee`, `echec` (les taux lus sont alors retirés des lignes) ou `non_evaluable`.
/// La part exonérée d'une exonération partielle (une base au centre sous un taux nul,
/// `nuls`) vaut la somme des lignes sans taux.
/// La somme des charges prouvées que la grille assied sur le total HT des lignes et qui
/// entrent dans la base de TVA (`op: charge`, `base` = le total des lignes, `assiette: tva` :
/// le FODEC). Une charge non prouvée compte pour rien : la base de son taux ne se ferme alors
/// pas, et les taux restent contredits.
fn taxes_annexes_prouvees(
    op: &OpLignes,
    entree: &Entree,
    champs: &BTreeMap<String, ChampSortie>,
) -> i64 {
    entree
        .grille
        .preuves
        .iter()
        .filter(|p| p.statut.as_deref() != Some("a_traduire"))
        .filter_map(|p| p.expression.as_ref())
        .filter(|e| {
            cle(e, "op").as_deref() == Some("charge")
                && cle(e, "assiette").as_deref() == Some("tva")
                && cle(e, "base").as_deref() == Some(op.montant_total.as_str())
        })
        .filter_map(|e| cle(e, "montant"))
        .filter_map(|m| prouvee(champs, &m))
        .sum()
}

/// La base de TVA du seul taux d'une pièce qui porte des taxes annexes (Lot 7, en ombre) :
/// Σ montants des lignes + les charges prouvées que la grille assied sur le total HT et fait
/// entrer dans la base de TVA (`taxes_annexes_prouvees` : le FODEC). Base TVA = HT net + FODEC.
/// C'est la seule règle du moteur qui ajoute une charge à la somme des lignes ; elle est isolée
/// ici pour être validée seule.
///
/// Validation fiscale : la règle « Base TVA = HT net + FODEC » a été validée le 15 décembre
/// 2026 par l'expert-comptable du projet (références données : loi n° 99-101 du 31 décembre
/// 1999, art. 37 ; Code de la TVA, art. 6). Sa source dans le moteur reste la base :
/// `ref.fiscal_charges`, FODEC `taxable = true` (migration 20261019150000), et la preuve
/// `assiette: tva` de la grille. La même règle sert l'actif, au centre (`modele.rs`, charge
/// d'assiette). Voir `docs/sudoku/comportements-assumes.md`.
fn base_de_tva_avec_les_taxes_annexes(somme_des_lignes: i64, annexes: i64) -> i64 {
    somme_des_lignes + annexes
}

/// Les taux des lignes contre les bases imprimées : Σ montants de chaque taux = sa base. Avec
/// des taxes annexes prouvées (`annexes`, Lot 7 en ombre), une pièce à un seul taux se vérifie
/// aussi quand Σ montants + annexes = sa base ; à plusieurs taux, la part de chaque taux ne se
/// lit pas : les taux restent contredits.
///
/// COMPORTEMENT SOTA ASSUMÉ (15 décembre 2026) : plusieurs taux et une taxe annexe assise sur
/// le total HT (le FODEC), les taux des LIGNES ne se vérifient jamais contre les bases : la part
/// du FODEC qui entre dans la base de chaque taux n'est pas imprimée, et la déduire serait poser
/// une répartition que rien ne relit. `taux_par_base` n'est donc jamais `verifiee` ; les taux lus
/// sont retirés des lignes dès que les bases lues les contredisent. La pièce, elle, ne se prouve
/// que par les équations de son pied, chaque valeur lue (`docs/sudoku/comportements-assumes.md`).
fn verifier_taux(
    op: &OpLignes,
    champs: &BTreeMap<String, ChampSortie>,
    nuls: &[String],
    annexes: i64,
    instances: &mut [LigneSortie],
) -> &'static str {
    let mut taux_par_base = "non_evaluable";
    if let Some(bases) = bases_du_centre(op, champs) {
        if instances.iter().any(|l| l.taux.is_some()) {
            let mut sommes: BTreeMap<String, i64> = BTreeMap::new();
            let exoneree = bases.keys().find(|c| nuls.contains(c));
            for l in instances.iter() {
                let code = match (&l.taux, exoneree) {
                    (Some(t), _) => &t.code,
                    (None, Some(c)) => c,
                    (None, None) => continue,
                };
                *sommes.entry(code.clone()).or_default() +=
                    l.montant.valeur.parse::<i64>().unwrap_or_default();
            }
            let un_seul_taux_et_ses_annexes = annexes > 0
                && sommes.len() == 1
                && bases.len() == 1
                && sommes.iter().zip(bases.iter()).all(|((t, s), (u, b))| {
                    t == u && base_de_tva_avec_les_taxes_annexes(*s, annexes) == *b
                });
            if sommes == bases || un_seul_taux_et_ses_annexes {
                taux_par_base = "verifiee";
            } else {
                taux_par_base = "echec";
                for l in instances.iter_mut() {
                    l.taux = None;
                }
            }
        }
    }
    taux_par_base
}

#[cfg(test)]
mod la_seule_repartition {
    use super::seule_repartition;

    #[test]
    fn une_seule_facon_se_rend() {
        // 100 et 50 à 7 %, 30 à 19 % : bases 150 et 30
        let mut reste = vec![150, 30];
        assert_eq!(
            seule_repartition(&[100, 30, 50], &mut reste),
            Some(vec![0, 1, 0])
        );
        assert_eq!(reste, vec![150, 30]);
    }

    #[test]
    fn deux_facons_ne_rendent_rien() {
        // 50 et 50 : l'un ou l'autre à chaque taux
        assert_eq!(seule_repartition(&[50, 50], &mut [50, 50]), None);
    }

    #[test]
    fn aucune_facon_ne_rend_rien() {
        assert_eq!(seule_repartition(&[40, 70], &mut [100, 20]), None);
    }
}
