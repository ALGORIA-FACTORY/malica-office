//! Le sudoku : attribuer les valeurs lues d'une pièce aux champs de sa grille
//! par les seules relations de la grille et les paramètres du pack.
//!
//! Contrat (langage des preuves, entrée, sortie) : `MEMOIRE-DU-PROJET.md`.
//! Le moteur ne lit aucun montant lui-même (il reçoit `montants`
//! déjà lus par jeton) et ne porte aucune constante réglementaire (R4) : taux,
//! charges, formats et libellés arrivent en entrée. Toute valeur rendue cite le
//! jeton qui la porte (R2).

mod entete;
mod entree;
mod identite;
mod lettres;
mod lignes;
mod modele;
mod numerique;
mod releve;
mod remise;
mod reperes;
mod textuel;
mod totaux;
mod valeurs;

use entree::Entree;
use modele::{Contrainte, Modele, NonNumerique};
use numerique::{cle, Etat, Eval, Solution, Solveur};
pub use releve::releve_json;
use reperes::{reperes_de, Plan};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};
use textuel::Issue;
use valeurs::Domaine;

/// Plafond de combinaisons par défaut, quand l'entrée n'en fixe pas.
const PLAFOND_DEFAUT: u64 = 200_000;

/// Plafond de chaque recherche du diagnostic d'une abstention, quand l'entrée n'en fixe pas :
/// le diagnostic est une trace, il ne doit pas coûter plus que la décision (Lot 1, borne de
/// temps +10 % au p95).
const PLAFOND_D_UN_ESSAI: u64 = 3_000;

#[derive(Serialize, Clone, PartialEq, Eq)]
pub struct RefJeton {
    pub page: u32,
    pub ordinal: u32,
}

#[derive(Serialize, Clone)]
pub struct InstanceSortie {
    /// Code du taux dans le barème du pack.
    pub taux: String,
    pub valeur: Option<String>,
    pub refs: Vec<RefJeton>,
}

#[derive(Serialize, Clone)]
pub struct ChampSortie {
    pub valeur: Option<String>,
    pub refs: Vec<RefJeton>,
    pub statut: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub instances: Option<Vec<InstanceSortie>>,
}

#[derive(Serialize, Clone)]
pub struct Sortie {
    pub issue: String,
    pub solutions: usize,
    pub champs: BTreeMap<String, ChampSortie>,
    pub preuves: BTreeMap<String, String>,
    pub combinaisons: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub raison: Option<String>,
    /// Les lignes d'articles (anneau 1), quand la grille porte une preuve `lignes`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lignes: Option<lignes::LignesSortie>,
    /// Les parties de l'en-tête (anneau 2), quand la grille porte une preuve `parties`
    /// et que l'entrée porte le dossier (`connus`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parties: Option<entete::PartiesSortie>,
    /// Le champ dont la valeur vient du montant en lettres, quand c'est lui qui a fermé la
    /// pièce (`par_les_lettres`) : un total que les chiffres ne donnaient pas.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub par_lettres: Option<String>,
    /// Une pièce `ambigue` : pour chaque champ dont les solutions restantes ne s'accordent pas,
    /// les jetons qui portent leurs valeurs différentes, au plus deux. Une relecture qui
    /// CONFIRME l'un d'eux peut trancher le duel ; elle ne remplace jamais rien (R1).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub duels: Vec<Duel>,
    /// Une pièce qui n'est pas `prouvee` : le genre de son abstention (trace, Lot 1 du
    /// 14 décembre 2026). Absent d'une pièce prouvée et d'une entrée invalide (`raison` la dit).
    /// Une trace : elle ne change aucune décision.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub abstention: Option<Abstention>,
    /// Les totaux libellés que la solution ne reprend pas (`totaux::ecarts`) : `explique` (la
    /// preuve tient), `contredit` ou `illisible` (la pièce est signalée).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub ecarts_de_libelle: Vec<totaux::EcartDeLibelle>,
    /// Les montants libellés sous les totaux que rien ne reprend (un débours, un solde antérieur).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub montants_orphelins: Vec<totaux::MontantOrphelin>,
    /// Les champs prouvés sur une lecture FAIBLE : le texte lu, la valeur que le calcul retient,
    /// et si un chiffre y a été substitué (« 7,000 » retenu 1,000).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub lectures_faibles: Vec<LectureFaible>,
    /// Les passes d'ombre demandées par l'entrée (`entree.ombre`), chacune avec sa propre
    /// sortie. Absent sans ombre demandée. La décision active est celle des champs ci-dessus :
    /// une passe d'ombre ne la change jamais (Lot 2b du 14 décembre 2026).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ombre: Option<OmbreSortie>,
}

/// Une valeur prouvée que son jeton n'imprime pas telle quelle en lecture forte.
#[derive(Serialize, Clone)]
pub struct LectureFaible {
    pub champ: String,
    /// Le taux, pour l'instance d'un groupe.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub taux: Option<String>,
    /// Le texte du jeton, tel que lu.
    pub lu: String,
    /// La valeur retenue, en unités mineures.
    pub retenu: String,
    pub refs: Vec<RefJeton>,
    /// Un chiffre a été remplacé par celui qu'il imite (« 1 » ↔ « 7 »).
    pub substituee: bool,
}

/// Les lectures faibles sur lesquelles reposent les champs prouvés.
fn lectures_faibles(entree: &Entree, champs: &BTreeMap<String, ChampSortie>) -> Vec<LectureFaible> {
    let juger = |champ: &str, taux: Option<&String>, valeur: Option<&String>, refs: &[RefJeton]| {
        let v: i64 = valeur?.parse().ok()?;
        let [r] = refs else { return None };
        let j = entree
            .jetons
            .iter()
            .find(|j| j.page == r.page && j.ordinal == r.ordinal)?;
        let siennes = || j.montants.iter().filter(|m| m.v == v);
        if siennes().next().is_none() || siennes().any(|m| m.forte) {
            return None;
        }
        Some(LectureFaible {
            champ: champ.to_string(),
            taux: taux.cloned(),
            lu: j.texte.clone(),
            retenu: v.to_string(),
            refs: refs.to_vec(),
            substituee: siennes().all(|m| m.substituee),
        })
    };
    champs
        .iter()
        .filter(|(_, c)| c.statut == "prouve")
        .flat_map(|(code, c)| {
            juger(code, None, c.valeur.as_ref(), &c.refs)
                .into_iter()
                .chain(
                    c.instances
                        .iter()
                        .flatten()
                        .filter_map(|i| juger(code, Some(&i.taux), i.valeur.as_ref(), &i.refs)),
                )
                .collect::<Vec<_>>()
        })
        .collect()
}

/// Les sorties des passes d'ombre.
#[derive(Serialize, Clone)]
pub struct OmbreSortie {
    /// La pièce rejouée avec le lexique des lignes d'ombre (`entree.ombre.lexique_des_lignes`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lexique_des_lignes: Option<Box<Sortie>>,
    /// La pièce rejouée avec les morceaux des jetons collés (`entree.ombre.decoupe_multiple`,
    /// Lot 3) : `{ sortie, segments }`. Absente quand aucun jeton n'a de morceaux.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub decoupe_multiple: Option<serde_json::Value>,
    /// La pièce rejouée avec les rangées candidates (`entree.ombre.rangees_candidates`,
    /// Lot 4). Absente quand aucune rangée ne se rattache.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rangees_candidates: Option<Box<Sortie>>,
    /// La pièce rejouée avec les taux implicites (`entree.ombre.taux_implicites`, Lot 5).
    /// Absente quand aucune ligne n'a de taux à déduire.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub taux_implicites: Option<Box<Sortie>>,
    /// La pièce rejouée avec la somme de ses lignes pour total HT
    /// (`entree.ombre.reconciliation_globale`, Lot 6). Absente quand l'actif n'a pas de
    /// lignes en attente d'un total, ou quand la pièce rejouée ne se prouve pas toute.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reconciliation_globale: Option<Box<Sortie>>,
    /// La pièce rejouée avec, pour total HT net, la somme de ses lignes moins la remise globale
    /// qu'elles lisent, et les taxes annexes proportionnelles cherchées même sans libellé
    /// (`entree.ombre.sudoku_complexe`, Lot 7). Absente quand l'actif n'a pas de lignes en
    /// attente d'un total, ou quand aucune lecture, ou plus d'une, ne prouve toute la pièce.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sudoku_complexe: Option<Box<Sortie>>,
    /// Une remise globale imprimée sans total brut, que ni l'actif ni le sudoku complexe ne
    /// prouvent (`entree.ombre.sudoku_complexe`, Lot 8) : le moteur s'abstient et signale la
    /// zone à relire en haute définition. Absente sinon. Une trace, aucune décision.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub demande_relecture_fhd: Option<DemandeRelectureFhd>,
}

/// Une demande de relecture en haute définition : le motif, en un genre fermé, et les jetons
/// de la zone à recadrer.
#[derive(Serialize, Clone)]
pub struct DemandeRelectureFhd {
    pub motif: &'static str,
    pub zone: Vec<RefJeton>,
}

/// Pourquoi une pièce n'est pas prouvée, en un genre fermé :
/// - `ambigu` : plusieurs lectures ferment toutes les preuves ;
/// - `refuse_par_une_garde` : une lecture fermait, une garde l'a écartée (`garde`) ;
/// - `insuffisant` : rien d'exécutable, rien de vérifié, ou une preuve que les jetons lus ne
///   ferment pas même seule (`seules_impossibles`) ;
/// - `conflit` : chaque preuve ferme seule, pas ensemble ; `contradiction` en nomme un
///   ensemble (minimal par retrait, au sens du solveur, quand `au_bout`) ;
/// - `hors_budget` : un plafond de combinaisons est atteint, celui de la recherche ou
///   (`budget: diagnostic`) celui du diagnostic avant que le genre soit établi.
#[derive(Serialize, Clone, Default)]
pub struct Abstention {
    pub genre: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub garde: Option<&'static str>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub seules_impossibles: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub contradiction: Vec<String>,
    /// Le diagnostic est-il allé au bout sans toucher son plafond : la liste
    /// `seules_impossibles` est complète, l'ensemble `contradiction` est minimal.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub au_bout: Option<bool>,
    /// `hors_budget` : `recherche` ou `diagnostic`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub budget: Option<&'static str>,
    /// Pièce `ambigu` : les preuves indépendantes, lues sur la pièce, qui pourraient
    /// départager (le montant en lettres, les lignes). Rien n'est départagé ici.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub departage: Vec<String>,
}

/// Deux jetons d'un même champ en duel entre les solutions restantes d'une pièce `ambigue`.
#[derive(Serialize, Clone)]
pub struct Duel {
    pub champ: String,
    pub refs: Vec<RefJeton>,
}

/// Les jetons en duel au plus, par champ.
const JETONS_D_UN_DUEL: usize = 2;

fn erreur(m: String) -> String {
    let s = Sortie {
        issue: "aucune".into(),
        solutions: 0,
        champs: BTreeMap::new(),
        preuves: BTreeMap::new(),
        combinaisons: 0,
        raison: Some(m),
        lignes: None,
        parties: None,
        par_lettres: None,
        duels: Vec::new(),
        ecarts_de_libelle: Vec::new(),
        montants_orphelins: Vec::new(),
        lectures_faibles: Vec::new(),
        abstention: None,
        ombre: None,
    };
    serde_json::to_string(&s).unwrap_or_default()
}

/// Point d'entrée : JSON du contrat §3 en entrée, JSON du contrat §4 en sortie.
pub fn solve(input_json: &str) -> String {
    let entree: Entree = match serde_json::from_str(input_json) {
        Ok(e) => e,
        Err(e) => return erreur(format!("entrée invalide : {e}")),
    };
    let ombre_du_lexique = entree
        .ombre
        .as_ref()
        .is_some_and(|o| o.lexique_des_lignes.is_some());
    let ombre_de_la_decoupe = entree.ombre.as_ref().is_some_and(|o| o.decoupe_multiple);
    let ombre_des_rangees = entree.ombre.as_ref().is_some_and(|o| o.rangees_candidates);
    let ombre_des_taux = entree.ombre.as_ref().is_some_and(|o| o.taux_implicites);
    let ombre_de_la_reconciliation = entree
        .ombre
        .as_ref()
        .is_some_and(|o| o.reconciliation_globale);
    let ombre_du_complexe = entree.ombre.as_ref().is_some_and(|o| o.sudoku_complexe);
    // Les champs nommés lus une fois pour l'appel : les passes des lignes et du pied les
    // relisent sur les mêmes jetons (`entete::memoriser_les_champs_nommes`).
    entete::memoriser_les_champs_nommes(true);
    // La zone d'une remise imprimée sans total brut, lue avant la résolution (Lot 8).
    let remise_sans_brut = ombre_du_complexe
        .then(|| op_des_lignes(&entree.grille))
        .flatten()
        .and_then(|op| {
            let zone = remise::zone_d_une_remise_sans_brut(&entree, &op);
            op.remise_globale
                .filter(|_| !zone.is_empty())
                .map(|code| (code, zone))
        });
    let sortie = resoudre_l_entree(input_json, entree).map(|mut s| {
        // les rangées ne se rejouent que si l'actif en a vu se rattacher
        let ombre_des_rangees =
            ombre_des_rangees && s.lignes.as_ref().is_some_and(|l| l.rattachables);
        // les taux ne se rejouent que si l'actif en a vu se déduire
        let ombre_des_taux =
            ombre_des_taux && s.lignes.as_ref().is_some_and(|l| l.taux_deductibles);
        // la réconciliation ne se rejoue que sur des lignes lues qui attendent leur total
        let somme_des_lignes = ombre_de_la_reconciliation
            .then(|| lignes_en_attente_d_un_total(&s))
            .flatten();
        // le sudoku complexe aussi, la remise globale qu'elles lisent comprise
        let total_net = ombre_du_complexe
            .then(|| lignes_en_attente_d_un_total_net(&s))
            .flatten();
        // la remise n'est prouvée ni par les lignes ni par le bloc des totaux
        let remise_sans_brut = remise_sans_brut.filter(|(code, _)| {
            s.champs.get(code).is_none_or(|c| c.statut != "prouve")
                && s.lignes.as_ref().is_none_or(|l| l.remise_globale.is_none())
        });
        if ombre_du_lexique
            || ombre_de_la_decoupe
            || ombre_des_rangees
            || ombre_des_taux
            || somme_des_lignes.is_some()
            || total_net.is_some()
            || remise_sans_brut.is_some()
        {
            // Les rejeux du pied (Lots 6 et 7), joués une fois chacun : sans remise ni taxe
            // annexe, la réconciliation et le sudoku complexe rejouent la même pièce.
            let rejeux = Rejeux::default();
            let mut ombre = OmbreSortie {
                lexique_des_lignes: ombre_du_lexique
                    .then(|| {
                        entete::sans_la_memoire_des_champs_nommes(|| {
                            passe_d_ombre_du_lexique(input_json).map(Box::new)
                        })
                    })
                    .flatten(),
                decoupe_multiple: ombre_de_la_decoupe
                    .then(|| {
                        entete::sans_la_memoire_des_champs_nommes(|| {
                            passe_d_ombre_de_la_decoupe(input_json)
                        })
                    })
                    .flatten(),
                rangees_candidates: ombre_des_rangees
                    .then(|| passe_d_ombre_des_rangees(input_json).map(Box::new))
                    .flatten(),
                taux_implicites: ombre_des_taux
                    .then(|| passe_d_ombre_des_taux(input_json).map(Box::new))
                    .flatten(),
                reconciliation_globale: somme_des_lignes
                    .and_then(|ht| passe_d_ombre_de_la_reconciliation(input_json, ht, &rejeux))
                    .map(Box::new),
                sudoku_complexe: total_net
                    .and_then(|somme| passe_d_ombre_du_sudoku_complexe(input_json, somme, &rejeux))
                    .map(Box::new),
                demande_relecture_fhd: None,
            };
            // le sudoku complexe n'a pas prouvé la pièce : la zone est signalée
            if ombre
                .sudoku_complexe
                .as_ref()
                .is_none_or(|c| c.issue != "prouvee")
            {
                ombre.demande_relecture_fhd =
                    remise_sans_brut.map(|(_, zone)| DemandeRelectureFhd {
                        motif: "remise_sans_total_brut",
                        zone,
                    });
            }
            // aucune passe n'a rien rendu : pas de champ `ombre`
            if ombre.lexique_des_lignes.is_some()
                || ombre.decoupe_multiple.is_some()
                || ombre.rangees_candidates.is_some()
                || ombre.taux_implicites.is_some()
                || ombre.reconciliation_globale.is_some()
                || ombre.sudoku_complexe.is_some()
                || ombre.demande_relecture_fhd.is_some()
            {
                s.ombre = Some(ombre);
            }
        }
        s
    });
    entete::memoriser_les_champs_nommes(false);
    match sortie {
        Ok(s) => serde_json::to_string(&s).unwrap_or_else(|e| erreur(format!("sortie : {e}"))),
        Err(m) => erreur(m),
    }
}

/// La résolution d'une entrée lue, dans l'ordre de toujours : la recherche, puis, quand
/// rien ne ferme, les lettres.
fn resoudre_l_entree(input_json: &str, mut entree: Entree) -> Result<Sortie, String> {
    entree.retenir_les_substitutions();
    resoudre_et_oublier(&entree).map(|s| {
        if s.issue == "aucune" && s.solutions == 0 {
            par_les_lettres(input_json, &entree).unwrap_or(s)
        } else {
            s
        }
    })
}

/// La passe d'ombre des rangées candidates (Lot 4) : la même entrée, sans ombre, où les
/// lignes rattachent une rangée sans ligne à sa voisine (`lignes::rattacher_les_rangees`).
/// Ses lignes passent la garde de l'ombre (`lignes::garder_les_lignes_de_l_ombre`).
fn passe_d_ombre_des_rangees(input_json: &str) -> Option<Sortie> {
    let mut v: serde_json::Value = serde_json::from_str(input_json).ok()?;
    let objet = v.as_object_mut()?;
    objet.remove("ombre");
    objet.insert("rangees_candidates".into(), serde_json::Value::Bool(true));
    let texte = v.to_string();
    let entree: Entree = serde_json::from_str(&texte).ok()?;
    let mut sortie = resoudre_l_entree(&texte, entree).ok()?;
    if let Some(l) = sortie.lignes.as_mut() {
        lignes::garder_les_lignes_de_l_ombre(l);
    }
    Some(sortie)
}

/// La passe d'ombre des taux implicites (Lot 5) : la même entrée, sans ombre, où les lignes
/// déduisent les taux qu'elles n'impriment pas (`lignes::deduire_les_taux`), avec la garde
/// des lignes d'ombre.
fn passe_d_ombre_des_taux(input_json: &str) -> Option<Sortie> {
    let mut v: serde_json::Value = serde_json::from_str(input_json).ok()?;
    let objet = v.as_object_mut()?;
    objet.remove("ombre");
    objet.insert("taux_implicites".into(), serde_json::Value::Bool(true));
    let texte = v.to_string();
    let entree: Entree = serde_json::from_str(&texte).ok()?;
    let mut sortie = resoudre_l_entree(&texte, entree).ok()?;
    if let Some(l) = sortie.lignes.as_mut() {
        lignes::garder_les_lignes_de_l_ombre(l);
    }
    Some(sortie)
}

/// La somme des lignes d'une pièce non prouvée dont les lignes lues attendent un total
/// prouvé (`attend_un_total_prouve`) : sans cellule déduite ni remise globale, chaque montant
/// lisible. Sinon rien.
fn lignes_en_attente_d_un_total(s: &Sortie) -> Option<i64> {
    let l = s.lignes.as_ref()?;
    if s.issue == "prouvee"
        || l.statut != "signale"
        || l.pourquoi != Some("attend_un_total_prouve")
        || l.deduites.is_some()
        || l.remise_globale.is_some()
        || l.instances.is_empty()
    {
        return None;
    }
    l.instances
        .iter()
        .map(|x| x.montant.valeur.parse::<i64>().ok())
        .sum::<Option<i64>>()
}

/// La passe d'ombre de la réconciliation globale (Lot 6, 14 décembre 2026) : la validation
/// croisée finale. Les lignes lues écrivent une seconde fois le total HT (Σ q × p = Σ
/// montants) ; la pièce est rejouée avec, pour total HT, cette somme seule, et pour les autres
/// champs du pied (TVA, timbre, TTC), tout jeton lu, sans exiger que son libellé l'ancre. Le
/// pied doit alors fermer par ses propres équations (base × taux = TVA, HT + TVA + droits =
/// TTC), avec une seule solution, chaque garde de l'actif tenue. La pièce rejouée n'est rendue
/// que si elle se prouve toute : issue `prouvee`, lignes `prouve`, et Σ lignes = total HT,
/// exactement. Sinon rien.
fn passe_d_ombre_de_la_reconciliation(
    input_json: &str,
    ht: i64,
    rejeux: &Rejeux,
) -> Option<Sortie> {
    let sortie = rejouer_une_fois(rejeux, input_json, ht, false)?;
    let lignes = sortie.lignes.as_ref()?;
    let somme = lignes
        .instances
        .iter()
        .map(|x| x.montant.valeur.parse::<i64>().ok())
        .sum::<Option<i64>>()?;
    let total_ht = sortie
        .champs
        .get("total_ht")
        .and_then(|c| c.valeur.as_ref())
        .and_then(|v| v.parse::<i64>().ok());
    (sortie.issue == "prouvee" && lignes.statut == "prouve" && somme == ht && total_ht == Some(ht))
        .then_some(sortie)
}

/// Les pièces rejouées au pied d'un appel, par total HT et taxes annexes cherchées ou non.
type Rejeux = std::cell::RefCell<BTreeMap<(i64, bool), Option<Sortie>>>;

/// `rejouer_avec_le_total_ht`, une seule fois par appel pour un même total et un même
/// drapeau des taxes annexes : la même entrée rend la même pièce.
fn rejouer_une_fois(
    rejeux: &Rejeux,
    input_json: &str,
    ht: i64,
    taxes_annexes: bool,
) -> Option<Sortie> {
    if let Some(s) = rejeux.borrow().get(&(ht, taxes_annexes)) {
        return s.clone();
    }
    let s = rejouer_avec_le_total_ht(input_json, ht, taxes_annexes);
    rejeux.borrow_mut().insert((ht, taxes_annexes), s.clone());
    s
}

/// La pièce rejouée sans ombre, avec `ht` pour total HT (`entree.reconciliation_globale`) et,
/// si `taxes_annexes`, les taxes annexes proportionnelles cherchées même sans libellé. Rien
/// quand `ht` n'est pas lu fort au pied : la recherche serait celle de l'actif.
fn rejouer_avec_le_total_ht(input_json: &str, ht: i64, taxes_annexes: bool) -> Option<Sortie> {
    let mut v: serde_json::Value = serde_json::from_str(input_json).ok()?;
    // Une variante partielle de la grille (le noyau : un TTC sans les parties qu'il omet, le
    // timbre) ne prouve jamais la pièce. Rejouée avec un total HT, elle fermerait sur un TTC
    // imprimé à qui manque une partie lue ailleurs : rien à rejouer.
    let partielle = v
        .pointer("/grille/preuves")
        .and_then(|p| p.as_array())
        .is_some_and(|p| {
            p.iter()
                .any(|x| x.get("partielle") == Some(&serde_json::Value::Bool(true)))
        });
    if partielle {
        return None;
    }
    let objet = v.as_object_mut()?;
    objet.remove("ombre");
    objet.insert("reconciliation_globale".into(), serde_json::Value::from(ht));
    if taxes_annexes {
        objet.insert("taxes_annexes".into(), serde_json::Value::from(true));
    }
    let texte = v.to_string();
    let entree: Entree = serde_json::from_str(&texte).ok()?;
    // La somme non lue au pied ne change rien à la recherche (`resoudre`) : la pièce rejouée
    // serait l'actif, non prouvé. Rien à rejouer.
    let mut lue: Entree = serde_json::from_str(&texte).ok()?;
    lue.retenir_les_substitutions();
    let dom = Domaine::new(&lue.jetons);
    if !dom.forte(ht) {
        return None;
    }
    // Le plafond de la recherche relâchée : sans lui (aucune valeur de repli), ou quand le
    // pied offre plus de montants qu'il ne permet, la passe s'abstient.
    let plafond = entree.plafond_recherche_relachee?;
    if montants_du_pied(&lue.jetons, &dom, ht).len() > plafond {
        return None;
    }
    // Le coupe-circuit des taxes annexes (Lot 7) : le rejeu qui les cherche n'a lieu que si un
    // jeton lu fort vaut exactement base × taux d'une charge proportionnelle de la grille.
    if taxes_annexes && !une_charge_se_lit(&lue, &dom, ht) {
        return None;
    }
    let mut sortie = resoudre_l_entree(&texte, entree).ok()?;
    if let Some(l) = sortie.lignes.as_mut() {
        lignes::garder_les_lignes_de_l_ombre(l);
    }
    Some(sortie)
}

/// Les montants du pied qu'un champ relâché peut prendre (Lots 6 et 7) : les montants lus
/// forts, sur la page d'une occurrence du total HT, sur sa rangée ou plus bas. Une rangée
/// tolère la hauteur d'un jeton, pour un pied pivoté. Rien au-dessus du HT : ni une ligne
/// d'articles ni un en-tête ne sont un total.
fn montants_du_pied(jetons: &[entree::Jeton], dom: &Domaine, ht: i64) -> BTreeSet<i64> {
    let centre = |j: &entree::Jeton| (j.y0 + j.y1) / 2.0;
    let du_ht: Vec<&entree::Jeton> = dom
        .valeurs
        .get(&ht)
        .map(|v| {
            v.occurrences
                .iter()
                .filter(|o| o.forte)
                .map(|o| &jetons[o.jeton])
                .collect()
        })
        .unwrap_or_default();
    dom.valeurs
        .iter()
        .filter(|(_, v)| v.forte)
        .filter(|(_, v)| {
            v.occurrences.iter().filter(|o| o.forte).any(|o| {
                let j = &jetons[o.jeton];
                du_ht.iter().any(|h| {
                    h.page == j.page && centre(j) >= centre(h) - (h.y1 - h.y0).max(j.y1 - j.y0)
                })
            })
        })
        .map(|(&v, _)| v)
        .collect()
}

/// Une charge proportionnelle de la grille (taux et base : le FODEC) dont le montant, base ×
/// taux au total HT `ht`, est lu fort sur la pièce, à la tolérance d'arrondi du pack.
fn une_charge_se_lit(entree: &Entree, dom: &Domaine, ht: i64) -> bool {
    let modele = modele::construire(entree);
    let tol = entree.pack.tolerance;
    modele.contraintes.iter().any(|cp| match cp.c {
        Contrainte::Charge {
            taux_ppm: Some(t),
            base: Some(_),
            ..
        } if t > 0 => {
            let attendu = valeurs::Coef::ppm(t).applique(ht);
            dom.entre(attendu - tol, attendu + tol)
                .iter()
                .any(|&(v, faible)| !faible && dom.forte(v))
        }
        _ => false,
    })
}

/// Les lignes lues de l'actif dont le pied ne se prouve pas (Lot 7) : leur somme. Lues une à
/// une (q × p = m d'une seule façon) et signalées, parce qu'aucun total prouvé ne les attend
/// (`attend_un_total_prouve`) ou parce que le total que le pied fermait n'est pas leur somme
/// (`somme_en_ecart` : le pied fermait sur une autre lecture, que les lignes contredisent).
fn lignes_en_attente_d_un_total_net(s: &Sortie) -> Option<i64> {
    let l = s.lignes.as_ref()?;
    if s.issue == "prouvee"
        || l.statut != "signale"
        || !matches!(
            l.pourquoi,
            Some("attend_un_total_prouve") | Some("somme_en_ecart")
        )
        || l.deduites.is_some()
        || l.remise_globale.is_some()
        || l.instances.is_empty()
    {
        return None;
    }
    l.instances
        .iter()
        .map(|x| x.montant.valeur.parse::<i64>().ok())
        .sum::<Option<i64>>()
}

/// L'opération des lignes de la grille (`op: lignes`), si elle se traduit.
fn op_des_lignes(grille: &entree::Grille) -> Option<lignes::OpLignes> {
    grille
        .preuves
        .iter()
        .filter(|p| p.statut.as_deref() != Some("a_traduire"))
        .filter_map(|p| p.expression.as_ref())
        .find(|e| e.get("op").and_then(|o| o.as_str()) == Some(lignes::OP))
        .and_then(|e| lignes::lire_op(grille, e).ok())
}

/// La passe d'ombre du sudoku complexe (Lot 7, 15 décembre 2026) : la réconciliation
/// globale étendue aux modificateurs du pied. Total HT net = Σ lignes − remise globale, où la
/// remise est un montant LU sous son libellé (`remise::remises_libellees`), jamais une valeur
/// posée pour fermer ; sans remise lue, Σ lignes. Une taxe annexe proportionnelle (le FODEC,
/// `charge` à taux et à base) entre par les équations de la grille (base de TVA, TTC), son
/// libellé lu ou non. Chaque lecture (chaque total net, sans puis avec les taxes annexes non
/// annoncées) est rejouée ; la pièce n'est rendue que si les lectures qui se prouvent toutes
/// (issue `prouvee`, lignes `prouve`, Σ lignes − remise = total HT, la remise prouvée à sa
/// valeur) donnent une seule et même sortie. Deux sorties différentes sont un doute : rien.
fn passe_d_ombre_du_sudoku_complexe(
    input_json: &str,
    somme: i64,
    rejeux: &Rejeux,
) -> Option<Sortie> {
    let entree: Entree = serde_json::from_str(input_json).ok()?;
    let op = op_des_lignes(&entree.grille)?;
    let remises: Vec<i64> = std::iter::once(0)
        .chain(remise::remises_libellees(&entree, &op, somme))
        .collect();
    let tenue = |sortie: Sortie, remise: i64| -> Option<Sortie> {
        let lignes = sortie.lignes.as_ref()?;
        let somme_relue = lignes
            .instances
            .iter()
            .map(|x| x.montant.valeur.parse::<i64>().ok())
            .sum::<Option<i64>>()?;
        let prouvee = |code: &str| {
            sortie
                .champs
                .get(code)
                .filter(|c| c.statut == "prouve")
                .and_then(|c| c.valeur.as_ref())
                .and_then(|v| v.parse::<i64>().ok())
        };
        let remise_relue = lignes
            .remise_globale
            .as_ref()
            .and_then(|r| r.valeur.parse::<i64>().ok())
            .or_else(|| op.remise_globale.as_deref().and_then(prouvee))
            .unwrap_or(0);
        (sortie.issue == "prouvee"
            && lignes.statut == "prouve"
            && somme_relue == somme
            && remise_relue == remise
            && prouvee(&op.montant_total) == Some(somme - remise))
        .then_some(sortie)
    };
    let mut prouvees: Vec<(String, Sortie)> = Vec::new();
    for &remise in &remises {
        for taxes in [false, true] {
            if let Some(s) = rejouer_une_fois(rejeux, input_json, somme - remise, taxes)
                .and_then(|s| tenue(s, remise))
            {
                let texte = serde_json::to_string(&s).ok()?;
                if prouvees.iter().all(|(t, _)| *t != texte) {
                    prouvees.push((texte, s));
                }
            }
        }
    }
    // une seule sortie, quelle que soit la lecture qui la donne ; deux : un doute
    let (_, une) = prouvees.pop()?;
    prouvees.is_empty().then_some(une)
}

/// Le pas des ordinaux dans la passe d'ombre de la découpe : l'ordinal `o` d'un jeton y
/// devient `o × PAS`, et son morceau `i` (à partir de 1) `o × PAS + i`. L'ordre de lecture et
/// les plages (`date_fin`, `fin`) se gardent ; la sortie rend à chaque citation son ordinal.
const PAS_DES_MORCEAUX: u64 = 16;

/// La passe d'ombre de la découpe multiple (Lot 3) : la même entrée, sans ombre, où chaque
/// jeton collé (deux morceaux ou plus, lus par l'adaptateur) est remplacé par ses morceaux.
/// Un morceau garde la rangée de son jeton ; sa place sur la rangée suit ses caractères. Il
/// porte l'origine de son jeton : deux morceaux d'un même jeton ne sont jamais deux appuis
/// indépendants (`lignes`). Un jeton qui porte une date, un identifiant ou un montant en
/// lettres ne se découpe pas. Aucun jeton à découper : rien (la sortie serait l'active).
fn passe_d_ombre_de_la_decoupe(input_json: &str) -> Option<serde_json::Value> {
    use serde_json::{json, Value};
    let mut v: Value = serde_json::from_str(input_json).ok()?;
    let objet = v.as_object_mut()?;
    objet.remove("ombre");
    let jetons = objet.get_mut("jetons")?.as_array_mut()?;
    let echelle = |x: &Value| x.as_u64().map(|o| Value::from(o * PAS_DES_MORCEAUX));
    let mut morceaux_cites: Vec<Value> = Vec::new();
    let mut nouveaux: Vec<Value> = Vec::with_capacity(jetons.len());
    for j in jetons.drain(..) {
        let Value::Object(mut j) = j else { return None };
        let ordinal = j.get("ordinal")?.as_u64()?;
        let segments = j
            .remove("segments")
            .and_then(|s| s.as_array().cloned())
            .unwrap_or_default();
        let porte_autre_chose = j.get("date").is_some_and(|d| !d.is_null())
            || j.get("identifiants")
                .and_then(Value::as_array)
                .is_some_and(|a| !a.is_empty())
            || j.get("lettres").is_some_and(|l| !l.is_null());
        let a_decouper =
            segments.len() >= 2 && (segments.len() as u64) < PAS_DES_MORCEAUX && !porte_autre_chose;
        // L'ordinal du plan, gardé tel quel pour les écarts d'ordinaux (`Jeton::rang`).
        j.insert("rang".into(), Value::from(ordinal));
        if !a_decouper {
            j.insert("ordinal".into(), echelle(&Value::from(ordinal))?);
            if let Some(f) = j.get("date_fin").filter(|f| !f.is_null()) {
                let f = echelle(f)?;
                j.insert("date_fin".into(), f);
            }
            if let Some(ids) = j.get_mut("identifiants").and_then(Value::as_array_mut) {
                for id in ids.iter_mut() {
                    let f = echelle(id.get("fin")?)?;
                    id.as_object_mut()?.insert("fin".into(), f);
                }
            }
            if let Some(l) = j.get_mut("lettres").and_then(Value::as_object_mut) {
                let f = echelle(l.get("fin")?)?;
                l.insert("fin".into(), f);
            }
            nouveaux.push(Value::Object(j));
            continue;
        }
        let texte = j.get("texte").and_then(Value::as_str).unwrap_or("");
        let longueur = texte.chars().count().max(1) as f64;
        let (x0, x1) = (
            j.get("x0").and_then(Value::as_f64).unwrap_or(0.0),
            j.get("x1").and_then(Value::as_f64).unwrap_or(0.0),
        );
        let page = j.get("page").cloned().unwrap_or(Value::Null);
        for (i, s) in segments.iter().enumerate() {
            let debut = s.get("debut")?.as_u64()?;
            let fin = s.get("fin")?.as_u64()?;
            let mut m = j.clone();
            for cle in ["decoupes", "date_fin", "identifiants", "lettres"] {
                m.remove(cle);
            }
            m.insert(
                "ordinal".into(),
                Value::from(ordinal * PAS_DES_MORCEAUX + i as u64 + 1),
            );
            m.insert("origine".into(), Value::from(ordinal * PAS_DES_MORCEAUX));
            m.insert("texte".into(), s.get("texte")?.clone());
            m.insert(
                "montants".into(),
                s.get("montants").cloned().unwrap_or_else(|| json!([])),
            );
            m.insert(
                "x0".into(),
                Value::from(x0 + (x1 - x0) * debut as f64 / longueur),
            );
            m.insert(
                "x1".into(),
                Value::from(x0 + (x1 - x0) * fin as f64 / longueur),
            );
            morceaux_cites.push(json!({
                "page": page, "ordinal": ordinal, "segment": i + 1,
                "debut": debut, "fin": fin, "texte": s.get("texte")?,
            }));
            nouveaux.push(Value::Object(m));
        }
    }
    if morceaux_cites.is_empty() {
        return None;
    }
    *jetons = nouveaux;
    let texte = v.to_string();
    let entree: Entree = serde_json::from_str(&texte).ok()?;
    let mut sortie = resoudre_l_entree(&texte, entree).ok()?;
    if let Some(l) = sortie.lignes.as_mut() {
        lignes::garder_les_lignes_de_l_ombre(l);
    }
    let mut sortie = serde_json::to_value(&sortie).ok()?;
    rendre_les_ordinaux(&mut sortie);
    Some(json!({ "sortie": sortie, "segments": morceaux_cites }))
}

/// Rend à chaque citation de la passe de découpe l'ordinal de son jeton ; un morceau y
/// ajoute son rang (`segment`, à partir de 1).
fn rendre_les_ordinaux(v: &mut serde_json::Value) {
    match v {
        serde_json::Value::Object(o) => {
            if o.contains_key("page") {
                if let Some(n) = o.get("ordinal").and_then(serde_json::Value::as_u64) {
                    o.insert("ordinal".into(), (n / PAS_DES_MORCEAUX).into());
                    if n % PAS_DES_MORCEAUX != 0 {
                        o.insert("segment".into(), (n % PAS_DES_MORCEAUX).into());
                    }
                }
            }
            for x in o.values_mut() {
                rendre_les_ordinaux(x);
            }
        }
        serde_json::Value::Array(a) => a.iter_mut().for_each(rendre_les_ordinaux),
        _ => {}
    }
}

/// La passe d'ombre du lexique des lignes (Lot 2b) : la même entrée, son lexique des lignes
/// remplacé par celui de l'ombre, sans ombre. Une pièce à part : rien de la sortie active
/// n'en vient. Une entrée d'ombre illisible ne rend rien.
fn passe_d_ombre_du_lexique(input_json: &str) -> Option<Sortie> {
    let mut v: serde_json::Value = serde_json::from_str(input_json).ok()?;
    let objet = v.as_object_mut()?;
    let lexique = objet.remove("ombre")?.get("lexique_des_lignes")?.clone();
    objet
        .get_mut("pack")?
        .as_object_mut()?
        .insert("lexique_des_lignes".into(), lexique);
    let texte = v.to_string();
    let entree: Entree = serde_json::from_str(&texte).ok()?;
    resoudre_l_entree(&texte, entree).ok()
}

/// Le total que les chiffres ne donnent pas, les lettres le donnent (2 novembre 2026).
///
/// Une photo de facture MyTek : « 510,000 » relevé « 810,000 », et « Cinq Cent Dix Dinars »
/// écrit en toutes lettres. Aucune affectation ne fermait, et la preuve `lettres` restait
/// « non évaluable » : elle ne se jugeait que sur une pièce déjà prouvée. Ici, quand rien ne
/// ferme, le montant en lettres devient UN candidat de plus, porté par le premier mot de sa
/// phrase — et seulement pour les champs que la preuve `lettres` nomme (`egal_a`).
///
/// La pièce n'est retenue que si elle se prouve alors entièrement, par les mêmes règles
/// (le HT porte son libellé, les lignes confirment une exonération partielle…), et si les
/// lettres ne servent qu'à ces champs. Sinon rien ne change. Le moteur ne lit toujours
/// aucun mot : la valeur vient de l'adaptateur, avec le lexique du pack (règle ①).
fn par_les_lettres(input_json: &str, entree: &Entree) -> Option<Sortie> {
    // Les champs que les lettres peuvent porter, et le champ des lettres lui-même.
    let mut egal_a: BTreeSet<String> = BTreeSet::new();
    let mut champs_lettres: BTreeSet<String> = BTreeSet::new();
    for p in &entree.grille.preuves {
        let Some(e) = p
            .expression
            .as_ref()
            .filter(|e| e.get("op").and_then(|o| o.as_str()) == Some(lettres::OP))
        else {
            continue;
        };
        if p.statut.as_deref() == Some("a_traduire") {
            continue;
        }
        let Ok(op) = lettres::lire_op(&entree.grille, e) else {
            continue;
        };
        champs_lettres.insert(entree.grille.champs[op.champ].code.clone());
        egal_a.extend(
            op.egal_a
                .iter()
                .map(|&c| entree.grille.champs[c].code.clone()),
        );
    }
    if egal_a.is_empty() {
        return None;
    }
    // Un seul montant en lettres sur la pièce, strictement positif.
    let lus = lettres::lus(entree);
    let (v, phrase) = lus.first()?;
    if *v <= 0 || lus.iter().any(|(w, _)| w != v) {
        return None;
    }
    let (v, phrase) = (*v, phrase.clone());
    let porteurs: BTreeSet<(u32, u32)> = entree
        .jetons
        .iter()
        .filter(|j| j.lettres.is_some())
        .map(|j| (j.page, j.ordinal))
        .collect();

    let mut avec: Entree = serde_json::from_str(input_json).ok()?;
    avec.retenir_les_substitutions();
    for j in avec.jetons.iter_mut().filter(|j| j.lettres.is_some()) {
        j.montants.push(entree::Lecture {
            v,
            forte: true,
            substituee: false,
        });
    }
    let mut s = resoudre_et_oublier(&avec).ok()?;
    if s.issue != "prouvee" {
        return None;
    }
    let cite_les_lettres = |c: &ChampSortie| {
        c.refs
            .iter()
            .any(|r| porteurs.contains(&(r.page, r.ordinal)))
    };
    let mut porte = None;
    for (code, c) in &s.champs {
        let cite = cite_les_lettres(c)
            || c.instances.iter().flatten().any(|i| {
                i.refs
                    .iter()
                    .any(|r| porteurs.contains(&(r.page, r.ordinal)))
            });
        if !cite || champs_lettres.contains(code) {
            continue;
        }
        // Les lettres ne portent qu'un total qu'elles doivent égaler, et cette valeur-là.
        if !egal_a.contains(code)
            || c.statut != "prouve"
            || c.valeur.as_deref() != Some(&v.to_string())
        {
            return None;
        }
        porte = Some(code.clone());
    }
    let porte = porte?;
    // Le total cite toute sa phrase, comme le champ des lettres : un seul mot ne porte pas
    // le montant (« Cinq » pour « Cinq Cent Dix Dinars »).
    if let Some(c) = s.champs.get_mut(&porte) {
        c.refs = phrase;
    }
    s.raison = Some(format!("le total en chiffres ne ferme pas : le montant en lettres donne {porte}, et la pièce se prouve par lui"));
    s.par_lettres = Some(porte);
    Some(s)
}

/// `resoudre`, puis les mémoires des textes normalisés vidées (`reperes::oublier_les_normes`,
/// `entete::oublier_les_mots`) : rien ne passe d'une pièce à l'autre.
fn resoudre_et_oublier(entree: &Entree) -> Result<Sortie, String> {
    let s = resoudre(entree);
    reperes::oublier_les_normes();
    entete::oublier_les_mots();
    s
}

/// Les champs avec lesquels chaque champ peut partager un jeton imprimé : un total et ses parties,
/// la base d'un groupe de taux et son total de base (la règle de la garde du jeton partagé,
/// `egalitesDeLaGrille`, apps/api).
fn partenaires_de_citation(grille: &entree::Grille) -> Vec<Vec<usize>> {
    let index = |v: &serde_json::Value| -> Option<usize> {
        let nom = v
            .as_str()?
            .trim_start_matches('-')
            .trim_end_matches('?')
            .trim();
        grille.champs.iter().position(|c| c.code == nom)
    };
    let mut p = vec![Vec::new(); grille.champs.len()];
    for preuve in &grille.preuves {
        let Some(e) = preuve.expression.as_ref() else {
            continue;
        };
        let totaux: Vec<usize> = ["total", "total_base"]
            .iter()
            .filter_map(|k| e.get(*k).and_then(index))
            .collect();
        let parties: Vec<usize> = e
            .get("parties")
            .and_then(|x| x.as_array())
            .into_iter()
            .flatten()
            .chain(e.get("base"))
            .filter_map(index)
            .collect();
        for &t in &totaux {
            for &q in &parties {
                if t != q {
                    p[t].push(q);
                    p[q].push(t);
                }
            }
        }
    }
    p
}

/// Les champs qui sont le total d'une équation de la grille (`total`, `total_base`).
fn totaux_des_equations(grille: &entree::Grille) -> Vec<usize> {
    grille
        .preuves
        .iter()
        .filter_map(|p| p.expression.as_ref())
        .flat_map(|e| ["total", "total_base"].map(|k| e.get(k).cloned()))
        .flatten()
        .filter_map(|v| {
            let nom = v.as_str()?.trim_end_matches('?').trim().to_string();
            grille.champs.iter().position(|c| c.code == nom)
        })
        .collect()
}

fn resoudre(entree: &Entree) -> Result<Sortie, String> {
    let grille = &entree.grille;
    let plan = Plan::new(&entree.jetons);
    let dom = Domaine::new(&entree.jetons);
    let mut modele: Modele = modele::construire(entree);
    let reperes: Vec<Vec<String>> = grille.champs.iter().map(reperes_de).collect();
    let partenaires = partenaires_de_citation(grille);
    let totaux = totaux_des_equations(grille);
    // Les champs de la preuve arithmétique : ceux que son retrait fait passer à signalés.
    let numeriques: BTreeSet<String> = modele
        .vars
        .iter()
        .map(|v| v.champ)
        .chain(
            modele
                .groupes
                .iter()
                .flat_map(|g| [g.champ_base, g.champ_montant]),
        )
        .map(|c| grille.champs[c].code.clone())
        .collect();

    // Présence des champs facultatifs, décidée avant la recherche.
    let fixes: BTreeMap<usize, i64> = modele
        .contraintes
        .iter()
        .filter_map(|cp| match cp.c {
            Contrainte::Charge {
                m, fixe: Some(f), ..
            } => Some((m, f)),
            _ => None,
        })
        .collect();
    // Une CHARGE du pack (timbre, FODEC) est exigée dès que son libellé est lu, même
    // sans montant à côté : c'est ce qui empêche un TTC de « fermer » sans le timbre
    // imprimé que l'OCR a manqué. Les autres champs facultatifs (retenue, acompte…)
    // ne le sont que sur une rangée chiffrée.
    // Une charge PROPORTIONNELLE l'est aussi par son taux, imprimé sur une rangée chiffrée
    // (« 31,675 1 % ») : son libellé perdu ne l'efface pas.
    let charges: BTreeMap<usize, Option<i64>> = modele
        .contraintes
        .iter()
        .filter_map(|cp| match cp.c {
            Contrainte::Charge { m, taux_ppm, .. } => Some((m, taux_ppm)),
            _ => None,
        })
        .collect();
    // Sans groupe de taux (bulletin, quittance, déclaration…), un libellé de plusieurs mots
    // que l'OCR rend mot à mot (« Indemnité | de | transport | 89,000 ») annonce aussi son
    // champ (`annonce_en_mots`) : `annonce_chiffree` ne lit le repère que sur un seul jeton.
    // La facture garde sa règle.
    // Une grille SANS groupe de taux dans ses preuves (et non une facture dont le groupe ne
    // se traduit pas : elle garde ses règles).
    let sans_groupe = !grille.preuves.iter().any(|p| {
        p.expression
            .as_ref()
            .and_then(|e| e.get("op"))
            .and_then(|o| o.as_str())
            == Some("groupe_taux")
    });
    let annonce_par_rangee = |r: &[String]| sans_groupe && plan.annonce_en_mots(r);
    for (i, v) in modele.vars.iter_mut().enumerate() {
        if v.facultatif {
            let annonce = if let Some(taux) = charges.get(&i) {
                plan.annonce(&reperes[v.champ])
                    || taux.is_some_and(|t| t > 0 && plan.taux_chiffre(t))
            } else {
                plan.annonce_chiffree(&reperes[v.champ]) || annonce_par_rangee(&reperes[v.champ])
            };
            let fixe_imprime = fixes.get(&i).is_some_and(|f| dom.forte(*f));
            v.present = annonce || fixe_imprime;
        }
    }
    // Le sudoku complexe (Lot 7, passe d'ombre) : une taxe annexe PROPORTIONNELLE (une charge
    // à taux et à base, le FODEC) dont le libellé n'est pas lu est cherchée quand même, dans la
    // seule réconciliation. Son montant n'est jamais posé : il doit être un jeton lu que sa base
    // × son taux redonne, et que les équations du pied ferment, à une seule solution.
    if entree.taxes_annexes && entree.reconciliation_globale.is_some() {
        let proportionnelles: Vec<usize> = modele
            .contraintes
            .iter()
            .filter_map(|cp| match cp.c {
                Contrainte::Charge {
                    m,
                    taux_ppm: Some(t),
                    base: Some(_),
                    ..
                } if t > 0 => Some(m),
                _ => None,
            })
            .collect();
        for m in proportionnelles {
            modele.vars[m].present = true;
        }
    }
    // Les mentions d'exonération imprimées, et le taux nul que chacune nomme : la part
    // exonérée prend le taux de LA mention imprimée ; deux mentions de taux différents, ou
    // une mention sans taux, et elle n'est pas nommée.
    let mentions: Vec<Vec<Option<&String>>> = modele
        .groupes
        .iter()
        .map(|g| {
            g.exoneration
                .map(|c| (c, g.taux_exonere.as_ref()))
                .into_iter()
                .chain(g.autres_exonerations.iter().map(|(c, t)| (*c, Some(t))))
                .filter(|(c, _)| plan.annonce(&reperes[*c]))
                .map(|(_, t)| t)
                .collect()
        })
        .collect();
    // Sans mention, une ventilation qui imprime son taux nul (« TVA 0 % — Base … ») permet
    // l'exonération ; elle ne nomme pas son taux (EXO ou EXPORT) : décision du dirigeant
    // (5 novembre 2026), sans mention rien n'est affirmé — la part se prouve, son code se tait.
    let nul_imprime: Vec<bool> = modele
        .groupes
        .iter()
        .map(|g| {
            g.exoneration.is_some()
                && entree
                    .pack
                    .taux_nuls
                    .get(&g.bareme)
                    .is_some_and(|t| !t.is_empty())
                && plan.taux_nul_imprime()
        })
        .collect();
    let exo: Vec<bool> = mentions
        .iter()
        .zip(&nul_imprime)
        .map(|(m, n)| !m.is_empty() || *n)
        .collect();
    let taux_nomme: Vec<Option<String>> = mentions
        .iter()
        .map(|m| {
            let codes: BTreeSet<Option<&String>> = m.iter().copied().collect();
            match codes.into_iter().collect::<Vec<_>>().as_slice() {
                [Some(code)] => Some((*code).clone()),
                _ => None,
            }
        })
        .collect();

    // Un champ que seules des sommes exactes contraignent peut prendre n'importe quel
    // jeton : quand son libellé ancre des jetons porteurs de montants (sur le jeton
    // lui-même ou juste à gauche), il ne prend que ceux-là.
    // Un champ HORS ÉQUATION — aucune contrainte ne le relie à un autre champ (un droit de
    // timbre que la variante du TTC n'additionne pas, contraint par ses seuls montants
    // admis) — garde toujours son libellé : il ne prend que ce que son libellé ancre. S'il
    // n'ancre rien, le champ n'est pas lu (absent) : rien ne le prouve, et la variante prouve
    // le reste sans lui. Sans quoi la quantité « 2 » d'un ticket, lue 2,000, se prouvait
    // droit de timbre dans la variante du TTC hors timbre (15 décembre 2026).
    let mut sans_libelle: Vec<usize> = Vec::new();
    // Les valeurs que le libellé d'un champ ancre (sur le jeton lui-même ou juste à gauche).
    let ancrees_de = |i: usize| -> BTreeSet<i64> {
        let champ = modele.vars[i].champ;
        dom.valeurs
            .iter()
            // Le montant en lettres, porté par le premier mot de sa phrase quand il devient
            // candidat (`par_les_lettres`), est ancré par sa propre phrase : il compte.
            .filter(|(_, val)| {
                val.occurrences.iter().any(|o| {
                    plan.ancre(o.jeton, &reperes[champ], None, false)
                        || plan.apparie(o.jeton, &reperes[champ])
                        || entree.jetons[o.jeton].lettres.is_some()
                        // sans groupe de taux (bulletin, déclaration…) : le montant d'une
                        // rubrique, au bout de sa rangée (`fin_de_rangee_libellee`)
                        || (sans_groupe
                            && (plan.fin_de_rangee_libellee(o.jeton, &reperes[champ])
                                // ou en tête de sa colonne (« Net servi » sur le
                                // tableau d'un certificat de retenue)
                                || plan.ancre(o.jeton, &reperes[champ], None, true)))
                })
            })
            .map(|(v, _)| *v)
            .collect()
    };
    let restreints: Vec<Option<BTreeSet<i64>>> = (0..modele.vars.len())
        .map(|i| {
            let soi = modele::Unite::S(i);
            let somme_seule = modele.contraintes.iter().all(|cp| match &cp.c {
                Contrainte::Lin { .. } => true,
                c => !numerique::unites(c, &modele).contains(&soi),
            });
            let hors_equation = modele.contraintes.iter().all(|cp| {
                let u = numerique::unites(&cp.c, &modele);
                !u.contains(&soi) || u.iter().all(|x| *x == soi)
            });
            if !somme_seule && !hors_equation {
                return None;
            }
            let ancrees = ancrees_de(i);
            if ancrees.is_empty() {
                if hors_equation {
                    sans_libelle.push(i);
                }
                None
            } else {
                Some(ancrees)
            }
        })
        .collect();
    // La réconciliation globale (Lot 6, passe d'ombre) : les lignes écrivent le total HT. Il
    // ne prend que leur somme, lue au pied. Un champ qu'une somme lie au total HT ou aux
    // montants d'un groupe de taux (le TTC, le timbre qui y entre) prend tout jeton lu : son
    // libellé ne le restreint plus, ce sont les équations du pied qui le fixent, à une seule
    // solution. Tout autre champ ne prend que ce que son libellé ancre — rien s'il n'ancre
    // rien : aucune équation ne le relie aux lignes. Somme non lue au pied : rien ne change.
    let restreints: Vec<Option<BTreeSet<i64>>> = match entree.reconciliation_globale {
        Some(ht) if dom.forte(ht) => {
            let du_pied = montants_du_pied(&entree.jetons, &dom, ht);
            let bases: BTreeSet<usize> =
                modele.groupes.iter().filter_map(|g| g.total_base).collect();
            let du_ht = |u: &modele::Unite| match *u {
                modele::Unite::S(i) => bases.contains(&i),
                modele::Unite::M(g) | modele::Unite::B(g) => modele.groupes[g]
                    .total_base
                    .is_some_and(|t| bases.contains(&t)),
            };
            let liees: BTreeSet<usize> = modele
                .contraintes
                .iter()
                .filter_map(|cp| match &cp.c {
                    Contrainte::Lin { termes, .. } if termes.iter().any(|(u, _)| du_ht(u)) => {
                        Some(termes)
                    }
                    _ => None,
                })
                .flatten()
                .filter_map(|(u, _)| match *u {
                    modele::Unite::S(i) => Some(i),
                    _ => None,
                })
                .collect();
            (0..modele.vars.len())
                .map(|i| {
                    if bases.contains(&i) {
                        Some(BTreeSet::from([ht]))
                    } else if liees.contains(&i) {
                        Some(du_pied.clone())
                    } else {
                        Some(ancrees_de(i))
                    }
                })
                .collect()
        }
        _ => restreints,
    };
    for &i in &sans_libelle {
        modele.vars[i].present = false;
    }

    let plafond = entree.plafond.unwrap_or(PLAFOND_DEFAUT);
    // Une facture à l'export n'imprime pas de ligne de TVA : ni montant, ni zéro (« Exonération
    // de TVA — exportation », HT, timbre, TTC ; jeu des factures tunisiennes, FACT_063, 080).
    // L'exonération totale se cherche alors sans zéro, à deux conditions tenues ici : sa
    // mention est lue, et AUCUN montant de la page n'est sous un libellé de TVA (une vente
    // en suspension imprime sa TVA, puis la retire). La troisième — chaque montant de la
    // lecture sous son libellé — se juge sur la lecture, plus bas.
    // Un montant sous le libellé du TOTAL HT n'est pas une TVA, même quand la mention
    // d'exonération, sur la même rangée, nomme la TVA (« Exonération de TVA — exportation
    // Total HT net 7 071,352 »).
    let tva_chiffree = modele.groupes.iter().any(|gr| {
        let r = &reperes[gr.champ_montant];
        let ht = gr.total_base.map(|t| &reperes[modele.vars[t].champ]);
        dom.valeurs.values().any(|x| {
            x.occurrences.iter().any(|o| {
                let sous = |r: &[String]| {
                    plan.ancre(o.jeton, r, None, false)
                        || plan.libelle_avant_a_une_lettre(o.jeton, r)
                };
                sous(r) && !ht.is_some_and(|h| sous(h))
            })
        })
    });
    let exo_sans_zero = exo.iter().any(|&e| e) && !dom.forte(0) && !tva_chiffree;
    let exo_du_diagnostic = exo.clone();
    let restreints_du_diagnostic = restreints.clone();
    let mut s = Solveur::new(&modele, &dom, &entree.pack, exo, restreints, plafond);
    // La preuve `taux` (un seul montant de TVA, sans groupe par taux : la grille de l'avoir)
    // admet une TVA nulle quand le pack a des taux nuls pour son barème et qu'un « 0 % » est écrit
    // sur la pièce. Elle ne nomme pas le taux (EXO ou EXPORT) : sans groupe, rien n'est affirmé
    // de son code. Pilote, 23 décembre 2026 : un avoir à l'export ne fermait jamais.
    if plan.taux_nul_ecrit() {
        let nuls: BTreeSet<String> = modele
            .contraintes
            .iter()
            .filter_map(|cp| match &cp.c {
                modele::Contrainte::Taux { bareme, .. } => Some(bareme.clone()),
                _ => None,
            })
            .filter(|b| entree.pack.taux_nuls.get(b).is_some_and(|t| !t.is_empty()))
            .collect();
        s.admettre_le_taux_nul(nuls);
    }
    if exo_sans_zero {
        s.permettre_l_exoneration_sans_zero();
    }
    let a_chercher = !modele.contraintes.is_empty();
    if a_chercher {
        s.chercher();
    }

    // Déduplication : une même solution par deux chemins n'en fait qu'une, la plus forte —
    // et, à force égale, celle qui n'invoque pas d'exonération partielle (qui exige les lignes).
    let partielle = |sol: &Solution| {
        sol.etat
            .g
            .iter()
            .any(|g| g.as_ref().is_some_and(|g| g.partielle))
    };
    let mut uniques: BTreeMap<_, Solution> = BTreeMap::new();
    for sol in s.solutions.drain(..) {
        let k = cle(&sol.etat);
        let remplace = match uniques.get(&k) {
            None => true,
            Some(x) => {
                (x.faible && !sol.faible)
                    || (x.faible == sol.faible && partielle(x) && !partielle(&sol))
            }
        };
        if remplace {
            uniques.insert(k, sol);
        }
    }
    let toutes: Vec<Solution> = uniques.into_values().collect();
    // Une solution qui ne s'appuie que sur des lectures fortes l'emporte.
    let fortes: Vec<Solution> = toutes.iter().filter(|x| !x.faible).cloned().collect();
    let retenues = if fortes.is_empty() { toutes } else { fortes };

    // Une valeur imprimée une fois n'est lue que pour UN champ. Banc sans IA du 4 novembre
    // 2026, algoria-135 : « Total 304,000 », seul ; net à rembourser = total − avance
    // (absente) fermait sur ce même jeton, et le net, jamais imprimé, était rendu prouvé —
    // une preuve qui ne compare un jeton qu'à lui-même. Les champs en surnombre (d'abord les
    // facultatifs, puis ceux dont le libellé n'ancre aucune occurrence) sont absents — un net
    // à payer sans timbre n'est pas imprimé à part du TTC —, puis les contraintes se
    // réévaluent : une preuve qui ne tenait que par ce partage tombe. Un champ OBLIGATOIRE
    // en surnombre invalide la solution : elle lisait un champ requis là où il n'est pas.
    // Ce partage se juge sur CHAQUE solution retenue, avant l'unicité : une solution qui lit
    // un champ requis sur le jeton d'un autre (le HT à 0 sur « 0 % », le TTC sur le seul
    // « 1,000 » du timbre, algoria-055) n'est pas une seconde lecture de la pièce.
    let sans_partage = |etat: &Etat| -> (Etat, bool) {
        let mut e = etat.clone();
        let mut requis = false;
        let mut par_valeur: BTreeMap<i64, Vec<(bool, bool, usize)>> = BTreeMap::new();
        let mut faibles: BTreeSet<i64> = BTreeSet::new();
        for (i, x) in e.s.iter().enumerate() {
            if let Some(x) = x.filter(|x| !x.absent) {
                if x.faible {
                    faibles.insert(x.v);
                }
                let champ = modele.vars[i].champ;
                let ancree = dom.valeurs.get(&x.v).is_some_and(|val| {
                    val.occurrences
                        .iter()
                        .any(|o| plan.ancre(o.jeton, &reperes[champ], None, false))
                });
                par_valeur
                    .entry(x.v)
                    .or_default()
                    .push((modele.vars[i].facultatif, !ancree, i));
            }
        }
        for (v, mut vars) in par_valeur {
            // lue forte, une valeur ne compte que ses occurrences fortes : le « 1 » d'une
            // adresse n'est pas un second « 1,000 »
            let jetons: BTreeSet<usize> = dom
                .valeurs
                .get(&v)
                .map(|val| {
                    val.occurrences
                        .iter()
                        .filter(|o| o.forte || faibles.contains(&v))
                        .map(|o| o.jeton)
                        .collect()
                })
                .unwrap_or_default();
            if vars.len() <= jetons.len() {
                continue;
            }
            vars.sort();
            for &(_, _, i) in &vars[jetons.len()..] {
                requis |= !modele.vars[i].facultatif;
                e.s[i] = Some(numerique::Val {
                    v: 0,
                    absent: true,
                    faible: false,
                });
            }
        }
        (e, requis)
    };
    // Nettoyée, la solution doit encore tenir : une contrainte qui échoue sans le champ
    // retiré (le TTC qui ne tenait que par le « 1,000 » du timbre) la disqualifie.
    // Sans groupe de taux, une somme dont les termes s'annulent deux à deux ne prouve rien :
    // elle tient quelles que soient les valeurs. Banc du 8 novembre 2026, algoria-136 (relevé) :
    // « solde final = solde initial + crédits − débits » fermait sur 199 049,541 pris pour les
    // deux soldes et 3,610 (imprimé deux fois) pour les deux totaux. Une telle lecture n'est
    // pas une solution.
    let s_annule = |e: &Etat| {
        sans_groupe
            && modele.contraintes.iter().any(|cp| match &cp.c {
                Contrainte::Lin { termes, .. } => {
                    let (mut plus, mut moins) = (Vec::new(), Vec::new());
                    for (u, coef) in termes {
                        if let modele::Unite::S(i) = u {
                            if let Some(x) = e.s[*i].filter(|x| !x.absent) {
                                if *coef > 0 {
                                    plus.push(x.v);
                                } else {
                                    moins.push(x.v);
                                }
                            }
                        }
                    }
                    plus.sort_unstable();
                    moins.sort_unstable();
                    // deux paires au moins : « total = une partie » (deux jetons égaux sous
                    // deux libellés) reste une lecture ; la garde du partage juge le jeton seul
                    plus.len() >= 2 && plus == moins
                }
                _ => false,
            })
    };
    // Une exonération totale (aucun taux, HT = TTC) ne se lit que sur un HT qui porte son
    // libellé : sans lui, n'importe quel montant imprimé deux fois « fermait ». Banc du
    // 8 novembre 2026, factures à l'export (algoria-111, synthétique 046, 054, 070, 098) :
    // deux lectures, le vrai total et un montant d'article, donc ambiguës. Entre plusieurs
    // lectures, celles dont le HT exonéré ne porte pas son libellé sont écartées.
    let exo_sans_libelle = |e: &Etat| {
        modele.groupes.iter().enumerate().any(|(g, gr)| {
            let (Some(sol), Some(t)) = (e.g[g].as_ref(), gr.total_base) else {
                return false;
            };
            if !(sol.exoneration && sol.instances.is_empty()) {
                return false;
            }
            let Some(ht) = e.s[t].filter(|v| !v.absent).map(|v| v.v) else {
                return false;
            };
            let r = &reperes[modele.vars[t].champ];
            !dom.valeurs.get(&ht).is_some_and(|x| {
                x.occurrences.iter().any(|o| {
                    plan.libelle_avant_a_une_lettre(o.jeton, r)
                        || plan.ancre(o.jeton, r, None, true)
                        || plan.apparie(o.jeton, r)
                })
            })
        })
    };
    // Une exonération totale sans zéro imprimé ne vaut que si CHAQUE montant de la lecture
    // porte son libellé : sans zéro ni libellés, des montants voisins fermeraient la somme.
    let exo_sans_zero_ni_libelles = |e: &Etat| {
        let exo_totale = modele.groupes.iter().enumerate().any(|(g, _)| {
            e.g[g]
                .as_ref()
                .is_some_and(|sol| sol.exoneration && sol.instances.is_empty())
        });
        exo_totale
            && !s.zero_imprime()
            && modele.vars.iter().enumerate().any(|(i, var)| {
                let Some(v) = e.s[i].filter(|v| !v.absent).map(|v| v.v) else {
                    return false;
                };
                let r = &reperes[var.champ];
                !dom.valeurs.get(&v).is_some_and(|x| {
                    x.occurrences.iter().any(|o| {
                        plan.libelle_avant_a_une_lettre(o.jeton, r)
                            || plan.ancre(o.jeton, r, None, true)
                            || plan.apparie(o.jeton, r)
                    })
                })
            })
    };
    let lues: Vec<Etat> = retenues
        .iter()
        .map(|r| sans_partage(&r.etat))
        .filter(|(e, requis)| {
            !requis
                && !s_annule(e)
                && !exo_sans_zero_ni_libelles(e)
                && modele
                    .contraintes
                    .iter()
                    .all(|cp| s.evaluer(e, &cp.c) != Eval::Echec)
        })
        .map(|(e, _)| e)
        .collect();
    // seulement pour départager : une lecture unique garde sa règle (les lignes qui
    // ferment le HT, plus bas — synthétique-100)
    let lues: Vec<Etat> = if lues.len() > 1 {
        let nommees: Vec<Etat> = lues
            .iter()
            .filter(|e| !exo_sans_libelle(e))
            .cloned()
            .collect();
        let nommees = if nommees.is_empty() { lues } else { nommees };
        // Puis, entre des lectures qui ferment toutes, celle qui loge CHAQUE base imprimée
        // l'emporte sur celle qui en laisse une part « exonérée » : l'exonération partielle
        // est l'hypothèse de plus, elle ne départage pas contre une lecture entière (jeu
        // tunisien, FACT_006 : « en suspension de TVA » autorise l'exonération, et un seul taux
        // sur trois, le reste exonéré, fermait aussi la somme).
        let entieres: Vec<Etat> = nommees
            .iter()
            .filter(|e| !e.g.iter().flatten().any(|g| g.partielle))
            .cloned()
            .collect();
        if entieres.is_empty() {
            nommees
        } else {
            entieres
        }
    } else {
        lues
    };
    let partage_requis = !retenues.is_empty() && lues.is_empty();
    let unique: Option<&Etat> = if lues.len() == 1 { lues.first() } else { None };
    let mut issue = match lues.len() {
        0 => "aucune",
        1 => "prouvee",
        _ => "ambigue",
    }
    .to_string();
    let mut raison = None;
    // La garde qui a écarté une lecture qui fermait (trace, Lot 1).
    let mut garde: Option<&'static str> = None;
    if partage_requis {
        issue = "aucune".into();
        raison = Some("une valeur imprimée une fois est lue pour deux champs".into());
        garde = Some("valeur_partagee");
    }
    if s.depasse {
        issue = "aucune".into();
        raison = Some(format!("plafond de {plafond} combinaisons atteint"));
    } else if !a_chercher {
        raison = Some("aucune preuve arithmétique exécutable".into());
    }

    // Statut de chaque contrainte dans la solution unique.
    let evals: Vec<Eval> = match unique {
        Some(e) if !s.depasse => modele
            .contraintes
            .iter()
            .map(|cp| s.evaluer(e, &cp.c))
            .collect(),
        _ => vec![Eval::Inconnu; modele.contraintes.len()],
    };
    // toutes les contraintes numériques sont arithmétiques : il en faut au moins une vérifiée
    let mut rien_de_verifie = false;
    if issue == "prouvee" && !evals.contains(&Eval::Ok) {
        issue = "aucune".into();
        raison = Some("aucune preuve arithmétique vérifiée".into());
        rien_de_verifie = true;
    }
    let mut prouvee = issue == "prouvee";

    // ---------- Les champs ----------
    let mut champs: BTreeMap<String, ChampSortie> = BTreeMap::new();
    let cite = |v: i64, champ: usize| -> Vec<RefJeton> {
        let occ = match dom.valeurs.get(&v) {
            Some(x) => &x.occurrences,
            None => return Vec::new(),
        };
        // l'occurrence ancrée au libellé du champ, puis forte, puis la plus basse de la dernière page
        let best = occ.iter().max_by(|a, b| {
            let ja = &entree.jetons[a.jeton];
            let jb = &entree.jetons[b.jeton];
            // Un libellé de plusieurs mots (« Total HT ») se lit sur les mots voisins : la couche
            // de texte d'un PDF rend un mot par jeton, et lu sur le seul voisin (« HT ») il
            // n'ancrait jamais (pilote, 23 décembre 2026, facture El Fatoora à l'export).
            let ancre = |k: usize, c: usize| {
                plan.ancre_valeur(k, k, &reperes[c], None, false, reperes::MOTS_D_UN_LIBELLE)
            };
            // Sans libellé à lui, un champ ne se cite pas sur le libellé d'un champ avec lequel il
            // ne peut pas partager un jeton : la garde du jeton partagé refuserait la pièce
            // (pilote, 23 décembre 2026 : la base d'un avoir à TVA 0 % citait le « Total de
            // l'avoir », le TTC, plutôt que le « Total HT » du même montant).
            let d_un_autre = |k: usize| {
                totaux
                    .iter()
                    .any(|&q| q != champ && !partenaires[champ].contains(&q) && ancre(k, q))
            };
            let ka = (
                ancre(a.jeton, champ),
                !d_un_autre(a.jeton),
                a.forte,
                ja.page,
            );
            let kb = (
                ancre(b.jeton, champ),
                !d_un_autre(b.jeton),
                b.forte,
                jb.page,
            );
            ka.cmp(&kb)
                .then(
                    ja.y0
                        .partial_cmp(&jb.y0)
                        .unwrap_or(std::cmp::Ordering::Equal),
                )
                .then(ja.ordinal.cmp(&jb.ordinal))
        });
        best.map(|o| {
            let j = &entree.jetons[o.jeton];
            vec![RefJeton {
                page: j.page,
                ordinal: j.ordinal,
            }]
        })
        .unwrap_or_default()
    };
    let signale = || ChampSortie {
        valeur: None,
        refs: Vec::new(),
        statut: "signale".into(),
        instances: None,
    };
    let absent = || ChampSortie {
        valeur: None,
        refs: Vec::new(),
        statut: "absent".into(),
        instances: None,
    };

    // Les duels d'une pièce ambiguë : les valeurs différentes d'un champ entre les solutions
    // restantes, et le jeton qui porte chacune (celui que la sortie citerait).
    let mut duels: BTreeMap<String, Vec<RefJeton>> = BTreeMap::new();
    if issue == "ambigue" {
        for (i, v) in modele.vars.iter().enumerate() {
            let valeurs: BTreeSet<i64> = lues
                .iter()
                .filter_map(|e| e.s[i].filter(|x| !x.absent).map(|x| x.v))
                .collect();
            if valeurs.len() < 2 {
                continue;
            }
            let refs = duels
                .entry(grille.champs[v.champ].code.clone())
                .or_default();
            for r in valeurs.into_iter().flat_map(|x| cite(x, v.champ)) {
                if refs.len() < JETONS_D_UN_DUEL && !refs.contains(&r) {
                    refs.push(r);
                }
            }
        }
    }
    let duels: Vec<Duel> = duels
        .into_iter()
        .filter(|(_, refs)| refs.len() == JETONS_D_UN_DUEL)
        .map(|(champ, refs)| Duel { champ, refs })
        .collect();

    for (i, v) in modele.vars.iter().enumerate() {
        if !s.utile(i) {
            continue;
        }
        let code = grille.champs[v.champ].code.clone();
        let sortie = match unique {
            Some(e) if prouvee => match e.s[i] {
                Some(x) if !x.absent => {
                    let dans_preuve = modele.contraintes.iter().zip(&evals).any(|(cp, ev)| {
                        *ev == Eval::Ok
                            && numerique::unites(&cp.c, &modele).contains(&modele::Unite::S(i))
                    });
                    ChampSortie {
                        valeur: Some(x.v.to_string()),
                        refs: cite(x.v, v.champ),
                        statut: if dans_preuve { "prouve" } else { "signale" }.into(),
                        instances: None,
                    }
                }
                _ => absent(),
            },
            _ => {
                if v.present {
                    signale()
                } else {
                    absent()
                }
            }
        };
        champs.insert(code, sortie);
    }
    // Les ventilations dont la part exonérée n'est nommée que provisoirement (un taux nul
    // imprimé sans mention) : tues après la vérification des lignes.
    let mut a_taire: Vec<String> = Vec::new();
    for (g, gr) in modele.groupes.iter().enumerate() {
        let coefs = s.coefs_groupe(g);
        for (champ, est_base) in [(gr.champ_base, true), (gr.champ_montant, false)] {
            let code = grille.champs[champ].code.clone();
            let sortie = match unique {
                Some(e) if prouvee => {
                    let sol = e.g[g].as_ref().expect("groupe résolu");
                    if sol.exoneration {
                        // Exonération totale : la part exonérée est tout le total des bases,
                        // nommée par le taux nul de la grille quand elle en désigne un.
                        let total = gr
                            .total_base
                            .and_then(|t| e.s[t].filter(|v| !v.absent))
                            .map(|v| v.v);
                        match (&taux_nomme[g], total) {
                            (Some(code), Some(t)) => {
                                let v = if est_base { t } else { 0 };
                                ChampSortie {
                                    valeur: None,
                                    refs: Vec::new(),
                                    statut: "prouve".into(),
                                    instances: Some(vec![InstanceSortie {
                                        taux: code.clone(),
                                        valeur: Some(v.to_string()),
                                        refs: cite(v, champ),
                                    }]),
                                }
                            }
                            _ if est_base => absent(),
                            _ => ChampSortie {
                                valeur: Some("0".into()),
                                refs: cite(0, champ),
                                statut: "prouve".into(),
                                instances: Some(Vec::new()),
                            },
                        }
                    } else {
                        // L'assiette PROUVÉE : la base d'un taux est la somme de tout ce que le
                        // pack met dans l'assiette de son barème — la base des lignes et les
                        // charges d'assiette présentes (le FODEC) —, jamais un jeton choisi. Banc
                        // sans IA du 4 novembre 2026 : la base rendue était le HT sur 10 pièces
                        // « prouvées » à FODEC. À plusieurs taux, la charge ne se répartit pas
                        // sans les lignes : la base n'est pas rendue.
                        let charges: Vec<i64> = modele
                            .contraintes
                            .iter()
                            .filter_map(|cp| match &cp.c {
                                modele::Contrainte::Charge {
                                    m,
                                    assiette: Some(b),
                                    ..
                                } if *b == gr.bareme => e.s[*m].filter(|x| !x.absent).map(|x| x.v),
                                _ => None,
                            })
                            .collect();
                        let majoration: i64 = charges.iter().sum();
                        let mut inst: Vec<InstanceSortie> = sol
                            .instances
                            .iter()
                            .map(|it| {
                                let v = if est_base { it.b } else { it.m };
                                let v = match v {
                                    Some(b) if est_base && majoration != 0 => {
                                        (sol.instances.len() == 1).then_some(b + majoration)
                                    }
                                    autre => autre,
                                };
                                InstanceSortie {
                                    taux: coefs[it.taux].0.clone(),
                                    valeur: v.map(|x| x.to_string()),
                                    refs: v.map(|x| cite(x, champ)).unwrap_or_default(),
                                }
                            })
                            .collect();
                        // Exonération partielle : la part exonérée est une instance de la
                        // ventilation — base = total des bases − Σ bases imprimées, montant nul —,
                        // nommée par le taux nul que la grille désigne. Sans ce taux, la
                        // ventilation est incomplète et n'est pas affirmée. Banc sans IA du
                        // 4 novembre 2026 : « 0 % 4 032,000 0,000 » imprimé, la ventilation
                        // rendue ne portait que le 19 %. Les lignes confirment le reste
                        // (contrôle plus bas), sinon la preuve est retirée.
                        // Un taux nul imprimé sans mention : la part se nomme, le temps que
                        // les lignes la vérifient, par un taux nul du barème ; son code est tu
                        // ensuite (`a_taire`).
                        let provisoire = (taux_nomme[g].is_none() && nul_imprime[g])
                            .then(|| {
                                entree
                                    .pack
                                    .taux_nuls
                                    .get(&gr.bareme)
                                    .and_then(|t| t.first().cloned())
                            })
                            .flatten();
                        if sol.partielle && provisoire.is_some() {
                            a_taire.push(code.clone());
                        }
                        let exoneree = match (
                            sol.partielle,
                            taux_nomme[g].as_ref().or(provisoire.as_ref()),
                        ) {
                            (false, _) => Some(None),
                            (true, None) => None,
                            (true, Some(code)) => gr
                                .total_base
                                .and_then(|t| e.s[t].filter(|v| !v.absent))
                                .map(|total| {
                                    let v = if est_base { total.v - sol.somme_b } else { 0 };
                                    Some(InstanceSortie {
                                        taux: code.clone(),
                                        valeur: Some(v.to_string()),
                                        refs: cite(v, champ),
                                    })
                                }),
                        };
                        match exoneree {
                            Some(reste) => {
                                inst.extend(reste);
                                ChampSortie {
                                    valeur: None,
                                    refs: Vec::new(),
                                    statut: "prouve".into(),
                                    instances: Some(inst),
                                }
                            }
                            None => signale(),
                        }
                    }
                }
                _ => signale(),
            };
            champs.insert(code, sortie);
        }
    }

    // Les champs non numériques.
    let mut lus: BTreeMap<usize, String> = BTreeMap::new();
    for (c, champ) in grille.champs.iter().enumerate() {
        if !textuel::traite(champ, &entree.pack) {
            continue;
        }
        // Deux champs de la grille portent le même format (le matricule de l'émetteur et celui
        // du client) : une valeur au format ne dit pas à quelle partie elle appartient — les
        // repères (« Matricule fiscal ») sont les mêmes. Seul l'anneau 2 (E01) l'établit ;
        // ici, elle est signalée, jamais attribuée (banc des 150 factures, 1er novembre 2026 :
        // le matricule du client lu « conforme » comme celui d'un émetteur étranger).
        let partage = champ.genre == "identifiant"
            && champ.format_code.is_some()
            && grille
                .champs
                .iter()
                .enumerate()
                .any(|(k, x)| k != c && x.format_code == champ.format_code);
        // Les repères des autres champs de date : un repère générique (« le ») ne prend pas la
        // date qu'un repère plus long d'un autre champ (« exercice clos le ») revendique — fût-ce
        // par ses seuls derniers mots (« l'exercice clos le » : « clos le » suffit).
        let concurrents: Vec<Vec<String>> = if champ.genre == "date" {
            grille
                .champs
                .iter()
                .enumerate()
                .filter(|(k, x)| *k != c && x.genre == "date" && !x.repetee)
                .map(|(_, x)| reperes::fins_de_reperes(x))
                .filter(|r| !r.is_empty())
                .collect()
        } else {
            Vec::new()
        };
        let sortie = match textuel::lire(champ, &entree.pack, &plan, &concurrents)? {
            Issue::Conforme(_) if partage => signale(),
            Issue::Conforme(l) if entete::le_dossier_parmi_d_autres(champ, entree, &l.valeur) => {
                signale()
            }
            Issue::Conforme(l) => {
                lus.insert(c, l.valeur.clone());
                ChampSortie {
                    valeur: Some(l.valeur),
                    refs: (l.jeton..=l.fin)
                        .map(|k| RefJeton {
                            page: entree.jetons[k].page,
                            ordinal: entree.jetons[k].ordinal,
                        })
                        .collect(),
                    statut: "conforme".into(),
                    instances: None,
                }
            }
            Issue::Signale => signale(),
            Issue::Absent => absent(),
        };
        champs.insert(champ.code.clone(), sortie);
    }

    // ---------- L'anneau 2 : l'en-tête, par ses relations avec la base du client ----------
    // Avant les preuves `format` et `ordre`, qui lisent les champs qu'il établit.
    let mut sortie_parties = None;
    let mut statuts_parties: Vec<(String, &str)> = Vec::new();
    let mut une_preuve_parties = false;
    for p in &grille.preuves {
        let Some(e) = p
            .expression
            .as_ref()
            .filter(|e| e.get("op").and_then(|o| o.as_str()) == Some(entete::OP))
        else {
            continue;
        };
        if p.statut.as_deref() == Some("a_traduire") {
            continue;
        }
        let st = if une_preuve_parties {
            // une seule preuve de parties par grille
            "non_evaluable"
        } else {
            une_preuve_parties = true;
            match entete::lire_op(grille, e) {
                Ok(op) => {
                    let r = entete::prouver(&op, entree, &mut champs);
                    for (c, v) in r.lus {
                        lus.insert(c, v);
                    }
                    sortie_parties = r.parties;
                    r.statut
                }
                Err(_) => "non_evaluable",
            }
        };
        statuts_parties.push((p.code.clone(), st));
    }

    // ---------- Les preuves ----------
    let mut preuves: BTreeMap<String, String> = BTreeMap::new();
    for i in modele.non_traduites.keys() {
        preuves.insert(grille.preuves[*i].code.clone(), "non_evaluable".into());
    }
    for (cp, ev) in modele.contraintes.iter().zip(&evals) {
        let st = if s.depasse {
            "non_fermee"
        } else if prouvee {
            match ev {
                Eval::Ok => "verifiee",
                Eval::NonEvaluable => "non_evaluable",
                Eval::Echec => "echec",
                Eval::Inconnu => "non_evaluable",
            }
        } else if issue == "ambigue" {
            "indeterminee"
        } else {
            "non_fermee"
        };
        preuves.insert(grille.preuves[cp.preuve].code.clone(), st.into());
    }
    for (p, nn) in &modele.non_numeriques {
        let st = match nn {
            NonNumerique::Format { champ, format } => {
                match (lus.get(champ), entree.pack.formats.get(format)) {
                    (Some(v), Some(motif)) => {
                        if textuel::respecte(v, motif)? {
                            "verifiee"
                        } else {
                            "echec"
                        }
                    }
                    _ => "non_evaluable",
                }
            }
            NonNumerique::Ordre { avant, apres } => match (lus.get(avant), lus.get(apres)) {
                (Some(a), Some(b)) => {
                    if a <= b {
                        "verifiee"
                    } else {
                        "echec"
                    }
                }
                _ => "non_evaluable",
            },
        };
        preuves.insert(grille.preuves[*p].code.clone(), st.into());
    }
    for (code, st) in statuts_parties {
        preuves.insert(code, st.into());
    }

    // ---------- L'anneau 1 : les lignes, sur la sortie du centre, sans la modifier ----------
    let mut sortie_lignes = None;
    for p in &grille.preuves {
        let Some(e) = p
            .expression
            .as_ref()
            .filter(|e| e.get("op").and_then(|o| o.as_str()) == Some(lignes::OP))
        else {
            continue;
        };
        if p.statut.as_deref() == Some("a_traduire") {
            continue;
        }
        let st = if sortie_lignes.is_some() {
            // une seule preuve de lignes par grille
            "non_evaluable"
        } else {
            match lignes::lire_op(grille, e) {
                Ok(op) => {
                    let (l, st) = lignes::prouver(&op, entree, &champs);
                    sortie_lignes = Some(l);
                    st
                }
                Err(_) => "non_evaluable",
            }
        };
        preuves.insert(p.code.clone(), st.into());
    }

    // ---------- Le total HT porte son libellé, ou les lignes le ferment ----------
    // Une preuve n'est retenue que si la valeur prise pour le total des bases (le HT) porte
    // son libellé — repères du champ, en base, sur le jeton ou dans la suite de purs mots juste
    // à sa gauche — ou si les lignes la ferment exactement. Décision du dirigeant (2 novembre
    // 2026) : zéro fausse preuve l'emporte sur les pièces gagnées. Sans elle :
    // - exonération totale (zéro instance) : le groupe ne contraint plus le HT, et HT + droits
    //   = TTC fermait sur le « Total TTC » pris pour le HT (100/B-15, tranches 0 % et 19 %,
    //   « 0,000 » et « exonérée » imprimés) ;
    // - deux taux sur un ticket, un chiffre du TTC mal lu : la base à 7 % passait pour le HT,
    //   et un montant d'article pour le TTC (50/05, OCR).
    // Exonération partielle, en plus : le reste, exonéré, n'est pas une base qu'un calcul de
    // taux prouve (le montant nul ferme n'importe quel zéro) ; les lignes seules l'établissent, chaque taux y valant sa base imprimée (`taux_par_base`).
    // Sinon la pièce n'est pas prouvée : rendue à la chaîne, valeurs gardées au statut signalé.
    // Un HT accepté par le seul libellé de la base, en attente des lettres (voir plus bas).
    let mut ht_par_la_base = false;
    if let (true, Some(e)) = (prouvee, unique) {
        // Les lignes lues sans cellule déduite ni remise globale, et dont la somme vaut `total`.
        let lignes_ferment = |total: i64, par_taux: bool| {
            sortie_lignes.as_ref().is_some_and(|l| {
                l.statut == "prouve"
                    && (!par_taux || l.taux_par_base == "verifiee")
                    && l.deduites.is_none()
                    && l.remise_globale.is_none()
                    && l.instances
                        .iter()
                        .map(|x| x.montant.valeur.parse::<i64>().ok())
                        .sum::<Option<i64>>()
                        == Some(total)
            })
        };
        // Le montant d'une ligne, quand les lignes lues sont plusieurs.
        let d_une_ligne = |k: usize| {
            let j = &entree.jetons[k];
            sortie_lignes
                .as_ref()
                .filter(|l| l.instances.len() > 1)
                .is_some_and(|l| {
                    l.instances
                        .iter()
                        .flat_map(|x| &x.montant.refs)
                        .any(|r| r.page == j.page && r.ordinal == j.ordinal)
                })
        };
        let mut refus: Option<(&str, &'static str)> = None;
        for (g, gr) in modele.groupes.iter().enumerate() {
            let Some(sol) = e.g[g].as_ref() else { continue };
            let Some(t) = gr.total_base else { continue };
            let Some(ht) = e.s[t].filter(|v| !v.absent).map(|v| v.v) else {
                continue;
            };
            let champ = modele.vars[t].champ;
            // Un libellé arabe se lit à une lettre près (`libelle_avant_a_une_lettre`). L'en-tête
            // d'une colonne (« Montant HT ») nomme le montant de chaque LIGNE, pas le total : il
            // n'ancre pas la cellule d'une ligne parmi d'autres (25 décembre 2026).
            let ancre_par = |reperes: &[String]| {
                dom.valeurs.get(&ht).is_some_and(|x| {
                    x.occurrences.iter().any(|o| {
                        plan.libelle_avant_a_une_lettre(o.jeton, reperes)
                            || plan.ancre(o.jeton, reperes, None, !d_une_ligne(o.jeton))
                            || plan.apparie(o.jeton, reperes)
                    })
                })
            };
            // À un seul taux, la base imprimée EST le total HT : une valeur imprimée sous le
            // libellé de la base (« Base TVA ») que base × taux = TVA vérifie peut tenir lieu
            // du libellé du HT (2 novembre 2026 : MyTek imprime « Total HT » timbre compris,
            // la base juste sous « Base TVA »). Jamais à zéro instance ni à plusieurs taux,
            // et jamais seule : il faut encore que le montant en lettres vérifie le total —
            // une seconde écriture de la pièce, indépendante des chiffres (plus bas).
            let base_seule =
                sol.instances.len() == 1 && sol.instances[0].b == Some(ht) && !sol.partielle;
            let ancre = ancre_par(&reperes[champ]);
            if sol.partielle && !lignes_ferment(ht, true) {
                refus = Some((
                    "exonération partielle non confirmée par les lignes",
                    "exoneration_partielle_non_confirmee",
                ));
            } else if !ancre && !lignes_ferment(ht, false) {
                if base_seule && ancre_par(&reperes[gr.champ_base]) {
                    ht_par_la_base = true;
                } else {
                    refus = Some((
                        "le total HT ne porte pas son libellé",
                        "total_ht_sans_libelle",
                    ));
                }
            }
        }
        if let Some((r, code)) = refus {
            ht_par_la_base = false;
            garde = Some(code);
            retirer_la_preuve(
                &mut prouvee,
                &mut issue,
                &mut raison,
                &mut champs,
                &numeriques,
                r,
            );
            for (cp, ev) in modele.contraintes.iter().zip(&evals) {
                if *ev == Eval::Ok {
                    preuves.insert(grille.preuves[cp.preuve].code.clone(), "non_fermee".into());
                }
            }
        }
    }

    // ---------- Sans groupe de taux : chaque total et chaque base portent leur libellé ----------
    // Les pièces autres que la facture (ticket, BL, reçu, bon de commande, relevé, bulletin…)
    // se prouvent par `somme` et `taux` seuls, sans le groupe de taux et ses garde-fous (le HT
    // qui porte son libellé, plus haut). Banc sans IA du 8 novembre 2026, 50/05 (ticket à deux
    // taux) : la base à 7 % (« HT 12.450 ») prise pour le total HT, sa TVA « 0.872 », et le
    // montant d'un article (« 13.322 ») pour le total TTC — une somme et un taux qui ferment,
    // trois valeurs fausses. Ici, sans groupe, la valeur prise pour le TOTAL d'une somme doit
    // porter son libellé (repères du champ, sur le jeton ou dans la suite de purs mots à sa
    // gauche) — ou, quand la pièce a un taux, la base de chaque taux porte le sien ; sinon la
    // pièce n'est pas prouvée.
    if let (true, Some(e), true) = (prouvee, unique, sans_groupe) {
        let porte_son_libelle = |i: usize| {
            let Some(v) = e.s[i].filter(|v| !v.absent).map(|v| v.v) else {
                return true;
            };
            let reperes = &reperes[modele.vars[i].champ];
            dom.valeurs.get(&v).is_some_and(|x| {
                x.occurrences.iter().any(|o| {
                    plan.libelle_avant(o.jeton, reperes)
                        || plan.ancre(o.jeton, reperes, None, true)
                        || plan.apparie(o.jeton, reperes)
                        || plan.fin_de_rangee_libellee(o.jeton, reperes)
                })
            })
        };
        let a_juger: BTreeSet<usize> = modele
            .contraintes
            .iter()
            .filter_map(|cp| match &cp.c {
                Contrainte::Lin { termes, .. } => match termes.first() {
                    Some((modele::Unite::S(i), _)) => Some(*i),
                    _ => None,
                },
                _ => None,
            })
            .collect();
        // Ou la base de chaque taux porte le sien : le total HT nommé, la TVA qui en est le
        // taux et la somme déterminent le TTC (algoria-127 sous PP-OCRv6, avoir arabe :
        // « المجموع » lu « Egaall », le HT sous « المبلغ دون اعتبار الأداءات »).
        let bases: Vec<usize> = modele
            .contraintes
            .iter()
            .filter_map(|cp| match &cp.c {
                Contrainte::Taux { b, .. } => Some(*b),
                _ => None,
            })
            .collect();
        let bases_nommees = !bases.is_empty() && bases.iter().all(|&b| porte_son_libelle(b));
        // Ou le total est le plus grand montant lu fort de la pièce : un TTC l'est. Sur 50/05,
        // le « 13.322 » d'un article ne l'est pas (le TOTAL TTC imprime 99.404).
        let plus_grand = dom
            .valeurs
            .iter()
            .filter(|(_, x)| x.forte)
            .map(|(v, _)| *v)
            .max();
        let total_ou_maximum = |i: usize| {
            porte_son_libelle(i)
                || e.s[i]
                    .filter(|v| !v.absent && !v.faible)
                    .is_some_and(|v| Some(v.v) == plus_grand)
        };
        if !bases_nommees && !a_juger.into_iter().all(total_ou_maximum) {
            garde = Some("total_sans_libelle");
            retirer_la_preuve(
                &mut prouvee,
                &mut issue,
                &mut raison,
                &mut champs,
                &numeriques,
                "un total ne porte pas son libellé",
            );
            for (cp, ev) in modele.contraintes.iter().zip(&evals) {
                if *ev == Eval::Ok {
                    preuves.insert(grille.preuves[cp.preuve].code.clone(), "non_fermee".into());
                }
            }
        }
    }

    // La part exonérée prouvée, son taux non nommé : la ventilation se signale (EXO ou
    // EXPORT, la pièce ne le dit pas : le comptable choisit). Le reste de la preuve tient.
    for code in &a_taire {
        champs.insert(code.clone(), signale());
    }

    // ---------- L'anneau 3 : les champs nommés, que nulle preuve ne lit ----------
    entete::nommes(entree, &mut champs);

    // ---------- Ce que le dossier dit quand la pièce n'imprime rien ----------
    // Décision du dirigeant (5 novembre 2026) : une pièce sans devise imprimée est dans la
    // devise du dossier. Le champ dont le concept le porte (`ref.concepts.defaut_du_dossier`)
    // et que rien n'a lu — pas même son étiquette — la reçoit, DÉDUITE, sans référence.
    for ch in grille.champs.iter().filter(|c| !c.repetee) {
        let Some(valeur) = ch
            .defaut_du_dossier
            .as_deref()
            .and_then(|d| entree.connus.as_ref().and_then(|c| c.defaut(d)))
        else {
            continue;
        };
        let dans_le_domaine = ch.valeurs.is_empty() || ch.valeurs.iter().any(|v| v.code == valeur);
        if dans_le_domaine && champs.get(&ch.code).is_none_or(|c| c.statut == "absent") {
            champs.insert(
                ch.code.clone(),
                ChampSortie {
                    valeur: Some(valeur.to_string()),
                    refs: Vec::new(),
                    statut: "deduit".into(),
                    instances: None,
                },
            );
        }
    }

    // ---------- Les lettres : la seconde écriture du total ----------
    let mut contredite = false;
    for p in &grille.preuves {
        let Some(e) = p
            .expression
            .as_ref()
            .filter(|e| e.get("op").and_then(|o| o.as_str()) == Some(lettres::OP))
        else {
            continue;
        };
        if p.statut.as_deref() == Some("a_traduire") {
            continue;
        }
        let st = match lettres::lire_op(grille, e) {
            Ok(op) => {
                let valeur_prouvee = |c: usize| -> Option<i64> {
                    champs
                        .get(&grille.champs[c].code)
                        .filter(|x| x.statut == "prouve")
                        .and_then(|x| x.valeur.as_deref())
                        .and_then(|v| v.parse().ok())
                };
                let r = lettres::prouver(
                    &op,
                    entree,
                    prouvee.then_some(&valeur_prouvee as &dyn Fn(usize) -> Option<i64>),
                );
                if let Some(c) = r.champ {
                    champs.insert(grille.champs[op.champ].code.clone(), c);
                }
                r.statut
            }
            Err(_) => "non_evaluable",
        };
        contredite |= st == "echec";
        preuves.insert(p.code.clone(), st.into());
    }
    // Le HT pris sous le libellé de la base ne tient que si les lettres vérifient le total.
    let lettres_verifient = preuves.iter().any(|(code, st)| {
        st == "verifiee"
            && grille.preuves.iter().any(|p| {
                &p.code == code
                    && p.expression
                        .as_ref()
                        .and_then(|e| e.get("op"))
                        .and_then(|o| o.as_str())
                        == Some(lettres::OP)
            })
    });
    if ht_par_la_base && prouvee && !lettres_verifient {
        garde = Some("ht_par_la_base_sans_lettres");
        retirer_la_preuve(
            &mut prouvee,
            &mut issue,
            &mut raison,
            &mut champs,
            &numeriques,
            "le total HT ne porte pas son libellé",
        );
        for (cp, ev) in modele.contraintes.iter().zip(&evals) {
            if *ev == Eval::Ok {
                preuves.insert(grille.preuves[cp.preuve].code.clone(), "non_fermee".into());
            }
        }
    }
    // Les chiffres ferment, les lettres les contredisent : la pièce n'est pas prouvée, elle
    // est signalée. Ses valeurs restent citées, au statut `signale`.
    if contredite && issue == "prouvee" {
        issue = "signalee".into();
        raison = Some("le montant en lettres contredit les chiffres".into());
        garde = Some("lettres_contredisent");
        for c in champs.values_mut() {
            if c.statut == "prouve" {
                c.statut = "signale".into();
            }
        }
    }

    // ---------- Tout total libellé s'explique par la solution ----------
    let totaux::Bilan {
        ecarts: ecarts_de_libelle,
        orphelins: montants_orphelins,
    } = match unique {
        Some(e) if issue == "prouvee" => {
            totaux::bilan(entree, &plan, &dom, &modele, &reperes, &totaux, e)
        }
        _ => totaux::Bilan::default(),
    };
    // Le montant en lettres qui vérifie le total retenu en est une seconde écriture, indépendante
    // des chiffres : elle l'emporte sur UN libellé mal lu ou décalé. L'écart reste dit.
    if let Some(x) = ecarts_de_libelle
        .iter()
        .find(|x| x.refuse() && !lettres_verifient)
    {
        issue = "signalee".into();
        raison = Some(match &x.lu {
            Some(lu) => format!(
                "un total imprimé contredit la preuve : {} lu {lu}, retenu {}",
                x.champ, x.retenu
            ),
            None => format!(
                "un total imprimé est illisible : {}, retenu {} sans libellé",
                x.champ, x.retenu
            ),
        });
        garde = Some("total_libelle_contredit");
        for c in champs.values_mut() {
            if c.statut == "prouve" {
                c.statut = "signale".into();
            }
        }
    }

    // Un total dont le nombre est perdu ne vaut pas celui d'un autre : il se montre, signalé.
    for x in ecarts_de_libelle
        .iter()
        .filter(|x| x.genre == "sans_montant")
    {
        if let Some(c) = champs.get_mut(&x.champ).filter(|c| c.statut == "prouve") {
            c.statut = "signale".into();
        }
    }

    // Un noyau dont le net imprimé ne s'explique pas garde ce que ses sommes prouvent ; un champ
    // qu'aucune somme ne lie (un timbre reconnu par son seul montant admis) n'est plus affirmé.
    if ecarts_de_libelle.iter().any(|x| x.genre == "hors_du_noyau") {
        for (i, v) in modele.vars.iter().enumerate() {
            let dans_une_somme = modele.contraintes.iter().any(|cp| {
                matches!(cp.c, Contrainte::Lin { .. })
                    && numerique::unites(&cp.c, &modele).contains(&modele::Unite::S(i))
            });
            if let Some(c) = champs
                .get_mut(&grille.champs[v.champ].code)
                .filter(|c| !dans_une_somme && c.statut == "prouve")
            {
                c.statut = "signale".into();
            }
        }
    }

    // ---------- La remise globale, par le seul bloc des totaux ----------
    // Les lignes ne l'ont pas fermée (elles ne se lisent pas, ou sans elle) : B − R = HT
    // prouvé, sur les rangées libellées de la remise et du brut (`remise.rs`).
    let mut remise_des_totaux: Vec<String> = Vec::new();
    if issue == "prouvee"
        && sortie_lignes
            .as_ref()
            .is_none_or(|l| l.remise_globale.is_none())
    {
        if let Some(r) = op_des_lignes(grille).and_then(|op| remise::prouver(entree, &op, &champs))
        {
            for (code, v, k) in std::iter::once(r.remise).chain(r.brut) {
                champs.insert(
                    code.clone(),
                    ChampSortie {
                        valeur: Some(v.to_string()),
                        refs: vec![remise::cite(entree, k)],
                        statut: "prouve".into(),
                        instances: None,
                    },
                );
                remise_des_totaux.push(code);
            }
        }
    }

    // ---------- L'identité du dossier : un seul rôle par pièce ----------
    identite::exclusive(entree, &mut champs);

    // ---------- Ce qu'aucun calcul ne prouve se lit avec assurance ----------
    // Hors de son ressort : ce que l'arithmétique prouve (les montants du centre), ce que les
    // chiffres confirment (le montant en lettres), et ce qu'un domaine fermé valide (une
    // valeur de liste n'est rendue qu'égale, forme pour forme, à un code de son domaine).
    let mut garantis: BTreeSet<&str> = modele
        .vars
        .iter()
        .map(|v| grille.champs[v.champ].code.as_str())
        .collect();
    for p in grille
        .preuves
        .iter()
        .filter(|p| p.statut.as_deref() != Some("a_traduire"))
    {
        if let Some(op) = p
            .expression
            .as_ref()
            .filter(|e| e.get("op").and_then(|o| o.as_str()) == Some(lettres::OP))
            .and_then(|e| lettres::lire_op(grille, e).ok())
        {
            garantis.insert(grille.champs[op.champ].code.as_str());
        }
    }
    garantis.extend(
        grille
            .champs
            .iter()
            .filter(|c| !c.valeurs.is_empty())
            .map(|c| c.code.as_str()),
    );
    garantis.extend(remise_des_totaux.iter().map(String::as_str));
    identite::assurance(entree, &mut champs, &garantis);

    // ---------- Un lecteur génératif : ses chiffres ne se prouvent pas seuls ----------
    // Une erreur de chiffre répétée par le modèle dans chaque occurrence ferme les sommes.
    // Sans le montant en lettres qui vérifie le total, rien n'est affirmé : les valeurs
    // restent citées, signalées, et les lignes aussi. Le matricule du dossier, que la base
    // confirme caractère par caractère, ne dépend pas de la lecture.
    if entree.lecteur_generatif && !lettres_verifient {
        let compact = |s: &str| -> String {
            s.chars()
                .filter(|c| c.is_alphanumeric())
                .flat_map(char::to_uppercase)
                .collect()
        };
        let dossier = entree
            .connus
            .as_ref()
            .and_then(|c| c.dossier.as_ref())
            .map(|d| compact(&d.matricule));
        let mut retiree = false;
        for c in champs.values_mut() {
            if !matches!(c.statut.as_str(), "prouve" | "conforme") {
                continue;
            }
            let confirme = dossier.as_ref().is_some_and(|m| {
                !m.is_empty() && c.valeur.as_deref().is_some_and(|v| compact(v) == *m)
            });
            if !confirme {
                c.statut = "signale".into();
                retiree = true;
            }
        }
        if let Some(l) = sortie_lignes.as_mut() {
            if l.statut == "prouve" {
                l.statut = "signale".into();
                retiree = true;
            }
        }
        if retiree && issue == "prouvee" {
            issue = "signalee".into();
            raison = Some("lecteur génératif : le total n'est pas recoupé par ses lettres".into());
            garde = Some("lecteur_generatif");
        }
    }

    // un duel ne se dit que d'une pièce restée ambiguë
    let duels = if issue == "ambigue" {
        duels
    } else {
        Vec::new()
    };

    // ---------- L'abstention typée (trace, Lot 1) : aucune décision ne change ici ----------
    let abstention = match issue.as_str() {
        "prouvee" => None,
        "ambigue" => Some(Abstention {
            genre: "ambigu",
            departage: departages(entree, sortie_lignes.as_ref()),
            ..Default::default()
        }),
        _ if s.depasse => Some(Abstention {
            genre: "hors_budget",
            budget: Some("recherche"),
            ..Default::default()
        }),
        _ => Some(match garde {
            Some(g) => Abstention {
                genre: "refuse_par_une_garde",
                garde: Some(g),
                ..Default::default()
            },
            None if rien_de_verifie || !a_chercher => Abstention {
                genre: "insuffisant",
                ..Default::default()
            },
            None if retenues.is_empty() => diagnostiquer(&Diagnostic {
                modele: &modele,
                dom: &dom,
                pack: &entree.pack,
                exo: &exo_du_diagnostic,
                restreints: &restreints_du_diagnostic,
                plafond: entree.plafond_du_diagnostic.unwrap_or(PLAFOND_D_UN_ESSAI),
                exo_sans_zero,
                grille,
            }),
            // une lecture fermait, écartée sans garde nommée
            None => Abstention {
                genre: "refuse_par_une_garde",
                garde: Some("lecture_ecartee"),
                ..Default::default()
            },
        }),
    };
    let lectures_faibles = lectures_faibles(entree, &champs);
    Ok(Sortie {
        issue,
        solutions: retenues.len(),
        champs,
        preuves,
        combinaisons: s.combinaisons,
        raison,
        lignes: sortie_lignes,
        parties: sortie_parties,
        par_lettres: None,
        duels,
        ecarts_de_libelle,
        montants_orphelins,
        lectures_faibles,
        abstention,
        ombre: None,
    })
}

/// Les preuves indépendantes, lues sur la pièce, qui pourraient départager une pièce
/// ambiguë : le montant en lettres s'il est lu, les lignes si une rangée est lue. Une liste :
/// rien n'est départagé ici (règle : jamais une valeur déduite, seulement des jetons lus).
fn departages(entree: &Entree, lignes: Option<&lignes::LignesSortie>) -> Vec<String> {
    let lettres_lues = !lettres::lus(entree).is_empty();
    let lignes_lues = lignes.is_some_and(|l| !l.instances.is_empty());
    entree
        .grille
        .preuves
        .iter()
        .filter(|p| p.statut.as_deref() != Some("a_traduire"))
        .filter(|p| {
            match p
                .expression
                .as_ref()
                .and_then(|e| e.get("op"))
                .and_then(|o| o.as_str())
            {
                Some(lettres::OP) => lettres_lues,
                Some(lignes::OP) => lignes_lues,
                _ => false,
            }
        })
        .map(|p| p.code.clone())
        .collect()
}

/// Ce qu'il faut pour rejouer la recherche sur une partie des contraintes.
struct Diagnostic<'a> {
    modele: &'a Modele,
    dom: &'a Domaine,
    pack: &'a entree::Pack,
    exo: &'a [bool],
    restreints: &'a [Option<BTreeSet<i64>>],
    plafond: u64,
    exo_sans_zero: bool,
    grille: &'a entree::Grille,
}

impl Diagnostic<'_> {
    /// La recherche sur les seules contraintes `garder` : `Some(true)` si une affectation les
    /// ferme, `Some(false)` si aucune, `None` si le plafond tombe avant de le savoir.
    fn ferme(&self, garder: &[usize]) -> Option<bool> {
        let mut m = self.modele.clone();
        m.contraintes = garder
            .iter()
            .map(|&i| self.modele.contraintes[i].clone())
            .collect();
        let mut s = Solveur::new(
            &m,
            self.dom,
            self.pack,
            self.exo.to_vec(),
            self.restreints.to_vec(),
            self.plafond,
        );
        if self.exo_sans_zero {
            s.permettre_l_exoneration_sans_zero();
        }
        s.arreter_a_la_premiere();
        s.chercher();
        if !s.solutions.is_empty() {
            Some(true)
        } else if s.depasse {
            None
        } else {
            Some(false)
        }
    }

    /// Les codes des preuves des contraintes `idx`, sans doublon, dans l'ordre.
    fn codes(&self, idx: &[usize]) -> Vec<String> {
        let mut vus = BTreeSet::new();
        idx.iter()
            .map(|&i| {
                self.grille.preuves[self.modele.contraintes[i].preuve]
                    .code
                    .clone()
            })
            .filter(|c| vus.insert(c.clone()))
            .collect()
    }
}

/// Aucune affectation ne ferme toutes les preuves : manque (une preuve que les jetons lus ne
/// ferment pas même seule) ou conflit (chacune ferme seule, pas ensemble). Le conflit nomme
/// un ensemble minimal par retrait : une contrainte n'en sort que si, sans elle, rien ne
/// ferme encore. Chaque essai a son plafond : un essai sans réponse ne prouve rien ; il garde
/// sa contrainte dans le conflit, et le diagnostic n'est plus `au_bout`. Sans aucune preuve
/// impossible seule, un seul essai sans réponse sur une preuve seule laisse le genre non
/// établi : `hors_budget` (`budget: diagnostic`), jamais un conflit supposé.
fn diagnostiquer(d: &Diagnostic) -> Abstention {
    let n = d.modele.contraintes.len();
    let mut au_bout = true;
    let mut seules = Vec::new();
    for i in 0..n {
        match d.ferme(&[i]) {
            Some(false) => seules.push(i),
            None => au_bout = false,
            Some(true) => {}
        }
    }
    if !seules.is_empty() {
        return Abstention {
            genre: "insuffisant",
            seules_impossibles: d.codes(&seules),
            au_bout: Some(au_bout),
            ..Default::default()
        };
    }
    if !au_bout {
        return Abstention {
            genre: "hors_budget",
            budget: Some("diagnostic"),
            ..Default::default()
        };
    }
    let mut garde: Vec<usize> = (0..n).collect();
    let mut k = 0;
    while k < garde.len() {
        let sans: Vec<usize> = garde
            .iter()
            .enumerate()
            .filter(|(j, _)| *j != k)
            .map(|(_, &c)| c)
            .collect();
        match d.ferme(&sans) {
            Some(false) => garde = sans,
            Some(true) => k += 1,
            None => {
                au_bout = false;
                k += 1;
            }
        }
    }
    Abstention {
        genre: "conflit",
        contradiction: d.codes(&garde),
        au_bout: Some(au_bout),
        ..Default::default()
    }
}

/// Une preuve retirée : la pièce rendue à la chaîne, ses valeurs gardées au statut signalé.
/// La preuve arithmétique retirée : ses champs (`numeriques`) passent de prouvés à signalés.
/// Ceux que l'anneau 2 a établis par l'identité (les matricules des parties) ne dépendent
/// pas d'elle et restent : sinon l'en-tête changerait avec la variante de la grille.
fn retirer_la_preuve(
    prouvee: &mut bool,
    issue: &mut String,
    raison: &mut Option<String>,
    champs: &mut BTreeMap<String, ChampSortie>,
    numeriques: &BTreeSet<String>,
    r: &str,
) {
    *prouvee = false;
    *issue = "aucune".into();
    *raison = Some(r.into());
    for (code, c) in champs.iter_mut() {
        if c.statut == "prouve" && numeriques.contains(code) {
            c.statut = "signale".into();
        }
    }
}

/// Exports WebAssembly, sans wasm-bindgen : l'hôte alloue, écrit l'entrée,
/// appelle `solve_json`, lit la sortie (pointeur << 32 | longueur), puis libère.
#[cfg(target_arch = "wasm32")]
mod wasm {
    use std::alloc::{alloc as sys_alloc, dealloc as sys_dealloc, Layout};

    #[no_mangle]
    pub extern "C" fn alloc(len: usize) -> *mut u8 {
        if len == 0 {
            return core::ptr::NonNull::<u8>::dangling().as_ptr();
        }
        match Layout::from_size_align(len, 1) {
            Ok(l) => unsafe { sys_alloc(l) },
            Err(_) => core::ptr::null_mut(),
        }
    }

    /// # Safety
    /// `ptr` doit venir de `alloc(len)` ou de `solve_json`, avec la même longueur.
    #[no_mangle]
    pub unsafe extern "C" fn dealloc(ptr: *mut u8, len: usize) {
        if len == 0 || ptr.is_null() {
            return;
        }
        if let Ok(l) = Layout::from_size_align(len, 1) {
            sys_dealloc(ptr, l);
        }
    }

    /// # Safety
    /// `ptr` doit désigner `len` octets lisibles (l'entrée JSON en UTF-8).
    #[no_mangle]
    pub unsafe extern "C" fn solve_json(ptr: *const u8, len: usize) -> u64 {
        let octets = if len == 0 {
            &[][..]
        } else {
            core::slice::from_raw_parts(ptr, len)
        };
        let sortie = match core::str::from_utf8(octets) {
            Ok(s) => crate::solve(s),
            Err(_) => crate::erreur("entrée non UTF-8".into()),
        };
        rendre(&sortie)
    }

    /// Le solveur des relevés (`releve::releve_json`), même protocole que `solve_json`.
    ///
    /// # Safety
    /// `ptr` doit désigner `len` octets lisibles (l'entrée JSON en UTF-8).
    #[no_mangle]
    pub unsafe extern "C" fn releve_json(ptr: *const u8, len: usize) -> u64 {
        let octets = if len == 0 {
            &[][..]
        } else {
            core::slice::from_raw_parts(ptr, len)
        };
        let sortie = match core::str::from_utf8(octets) {
            Ok(s) => crate::releve::releve_json(s),
            Err(_) => crate::erreur("entrée non UTF-8".into()),
        };
        rendre(&sortie)
    }

    unsafe fn rendre(sortie: &str) -> u64 {
        let b = sortie.as_bytes();
        let p = alloc(b.len());
        if p.is_null() {
            return 0;
        }
        if !b.is_empty() {
            core::ptr::copy_nonoverlapping(b.as_ptr(), p, b.len());
        }
        ((p as u32 as u64) << 32) | (b.len() as u32 as u64)
    }
}

#[cfg(test)]
mod le_pied_de_la_recherche_relachee {
    use super::{montants_du_pied, Domaine};
    use crate::entree::Jeton;

    /// Un jeton lu fort `v`, sa boîte à `(x0, y0)`, haute de 0,016.
    fn jeton(ordinal: u32, v: i64, x0: f64, y0: f64) -> Jeton {
        serde_json::from_value(serde_json::json!({
            "page": 1, "ordinal": ordinal, "texte": v.to_string(),
            "x0": x0, "y0": y0, "x1": x0 + 0.08, "y1": y0 + 0.016,
            "montants": [{ "v": v, "forte": true }],
        }))
        .unwrap()
    }

    #[test]
    fn seuls_les_montants_de_la_rangee_du_ht_et_dessous_en_sont() {
        let jetons = vec![
            jeton(0, 125_000, 0.75, 0.20), // une ligne d'articles, au-dessus du total HT
            jeton(1, 202_500, 0.75, 0.40), // le total HT
            jeton(2, 19_000, 0.40, 0.405), // sur sa rangée, à gauche (un pied pivoté)
            jeton(3, 38_475, 0.75, 0.43),
            jeton(4, 241_975, 0.75, 0.46),
        ];
        let dom = Domaine::new(&jetons);
        let pied: Vec<i64> = montants_du_pied(&jetons, &dom, 202_500)
            .into_iter()
            .collect();
        assert_eq!(pied, vec![19_000, 38_475, 202_500, 241_975]);
    }

    #[test]
    fn un_ht_absent_n_a_pas_de_pied() {
        let jetons = vec![jeton(0, 125_000, 0.75, 0.20)];
        let dom = Domaine::new(&jetons);
        assert!(montants_du_pied(&jetons, &dom, 202_500).is_empty());
    }
}
