//! Le sudoku complexe, en ombre (Lot 7, 15 décembre 2026).
//!
//! La réconciliation globale (Lot 6) étendue aux modificateurs du pied : total HT net = Σ
//! lignes − remise globale lue sous son libellé ; une taxe annexe proportionnelle assise sur
//! le total HT (le FODEC) entre par les équations de la grille (base de TVA, TTC), même quand
//! son libellé n'est pas lu. Rien n'est posé pour fermer : le montant de la taxe est un jeton
//! lu, et la pièce n'est rendue que si une seule lecture se prouve toute. La sortie active ne
//! change pas d'un octet. Le cas est une pièce FICTIVE du jeu des factures tunisiennes,
//! lue par l'OCR du banc (FACT_065 : FODEC 1 % dans la base de TVA, timbre, libellé du FODEC
//! illisible).

mod commun;

use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Deserialize)]
struct Cas {
    id: String,
    entree: Value,
}

#[derive(Deserialize)]
struct Jeu {
    cas: Vec<Cas>,
}

fn jeu() -> Jeu {
    serde_json::from_str(&commun::donnees("le_sudoku_complexe_en_ombre.json")).expect("jeu lisible")
}

fn cas(id: &str) -> Value {
    jeu()
        .cas
        .into_iter()
        .find(|c| c.id == id)
        .unwrap_or_else(|| panic!("{id} absent"))
        .entree
}

fn solve(entree: &Value) -> String {
    malica_sudoku::solve(&entree.to_string())
}

/// Le plafond de la recherche relâchée posé en base (`lecture.plafond_recherche_relachee`).
const PLAFOND: u64 = 20;

fn avec(entree: &Value, passe: &str) -> Value {
    let mut e = entree.clone();
    e["ombre"] = json!({ passe: true });
    e["plafond_recherche_relachee"] = json!(PLAFOND);
    e
}

fn sortie(e: &Value) -> Value {
    serde_json::from_str(&solve(e)).unwrap()
}

fn prouve<'a>(o: &'a Value, code: &str) -> &'a str {
    let c = &o["champs"][code];
    assert_eq!(c["statut"], "prouve", "{code}");
    c["valeur"].as_str().unwrap()
}

/// Le jeton lu `texte` remplacé, ses montants lus avec lui.
fn remplace_le_jeton(entree: &mut Value, texte: &str, nouveau: &str, v: i64) {
    let j = entree["jetons"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|j| j["texte"] == texte)
        .unwrap_or_else(|| panic!("jeton {texte} absent"));
    j["texte"] = json!(nouveau);
    j["montants"] = json!([{ "v": v, "forte": true }]);
}

#[test]
fn la_sortie_active_ne_change_pas_d_un_octet() {
    for c in jeu().cas {
        let actif = solve(&c.entree);
        let allume = solve(&avec(&c.entree, "sudoku_complexe"));
        if allume == actif {
            continue; // rien à rejouer, ou rien qui se prouve : pas de champ `ombre`
        }
        let prefixe = &actif[..actif.len() - 1];
        assert!(allume.starts_with(prefixe), "{}", c.id);
        assert!(
            allume[prefixe.len()..].starts_with(",\"ombre\":"),
            "{}",
            c.id
        );
    }
}

#[test]
fn le_fodec_sans_libelle_ferme_le_pied_par_ses_equations() {
    let e = cas("fact065-ttc-avec-timbre");
    let actif = sortie(&e);
    assert_ne!(actif["issue"], "prouvee");
    assert_eq!(actif["lignes"]["statut"], "signale");

    let o = &sortie(&avec(&e, "sudoku_complexe"))["ombre"]["sudoku_complexe"];
    assert_eq!(o["issue"], "prouvee");
    // les valeurs de la vérité terrain du jeu (FACT_065)
    assert_eq!(prouve(o, "total_ht"), "9560312");
    assert_eq!(prouve(o, "montant_fodec"), "95603");
    assert_eq!(prouve(o, "droit_timbre"), "1000");
    assert_eq!(prouve(o, "total_ttc"), "11491539");
    let base = &o["champs"]["base_tva_par_taux"]["instances"][0]["valeur"];
    let tva = &o["champs"]["montant_tva_par_taux"]["instances"][0]["valeur"];
    assert_eq!(base, "9655915"); // 9 560,312 + 95,603
    assert_eq!(tva, "1834624");
    // Σ lignes = total HT, et la base du seul taux = Σ lignes + FODEC
    let l = &o["lignes"];
    assert_eq!(l["statut"], "prouve");
    assert_eq!(l["taux_par_base"], "verifiee");
    let somme: i64 = l["instances"]
        .as_array()
        .unwrap()
        .iter()
        .map(|x| {
            x["montant"]["valeur"]
                .as_str()
                .unwrap()
                .parse::<i64>()
                .unwrap()
        })
        .sum();
    assert_eq!(somme, 9560312);
}

#[test]
fn la_reconciliation_du_lot_6_seule_ne_ferme_pas_ce_pied() {
    // sans les taxes annexes, la base de TVA (HT + FODEC) contredit les lignes
    let e = cas("fact065-ttc-avec-timbre");
    let o = sortie(&avec(&e, "reconciliation_globale"));
    assert!(o["ombre"]["reconciliation_globale"].is_null());
}

#[test]
fn un_fodec_qui_ne_se_relit_pas_ne_se_pose_pas() {
    // le montant du FODEC n'est plus celui que base × taux redonne : rien ne ferme, et le
    // moteur ne pose pas la valeur qui fermerait le pied
    let mut e = cas("fact065-ttc-avec-timbre");
    remplace_le_jeton(&mut e, "95.603", "95.630", 95630);
    let o = sortie(&avec(&e, "sudoku_complexe"));
    assert!(o["ombre"]["sudoku_complexe"].is_null());
}

#[test]
fn une_somme_des_lignes_non_lue_au_pied_ne_se_pose_pas() {
    // le total HT imprimé ne vaut plus Σ lignes : la somme n'est lue nulle part, rien ne se rejoue
    let mut e = cas("fact065-ttc-avec-timbre");
    remplace_le_jeton(&mut e, "9 560.312", "9 560.321", 9560321);
    let o = sortie(&avec(&e, "sudoku_complexe"));
    assert!(o["ombre"]["sudoku_complexe"].is_null());
}

#[test]
fn eteint_rien_ne_change() {
    for c in jeu().cas {
        let o = sortie(&c.entree);
        assert!(o.get("ombre").is_none(), "{}", c.id);
    }
}

#[test]
fn une_variante_partielle_ne_se_rejoue_pas() {
    // le noyau (TTC = HT + TVA + FODEC, sans timbre) d'une pièce dont le TTC imprimé a perdu
    // son timbre : rejoué, il fermerait sur ce TTC alors que le timbre 1,000 est imprimé.
    // Une variante partielle ne prouve jamais la pièce : aucune des deux passes ne la rejoue.
    let e = cas("l0-014-noyau-ttc-sans-timbre");
    for passe in ["reconciliation_globale", "sudoku_complexe"] {
        let o = sortie(&avec(&e, passe));
        assert!(o["ombre"][passe].is_null(), "{passe}");
    }
}

#[test]
fn sans_plafond_le_sudoku_complexe_s_abstient() {
    let mut e = avec(&cas("fact065-ttc-avec-timbre"), "sudoku_complexe");
    e.as_object_mut()
        .unwrap()
        .remove("plafond_recherche_relachee");
    assert!(sortie(&e)["ombre"]["sudoku_complexe"].is_null());
}

#[test]
fn un_pied_plus_large_que_le_plafond_ne_se_rejoue_pas() {
    // le pied de FACT_065 compte six montants, de sa rangée du total HT vers le bas
    let e = cas("fact065-ttc-avec-timbre");
    let mut juste = avec(&e, "sudoku_complexe");
    juste["plafond_recherche_relachee"] = json!(6);
    assert_eq!(
        sortie(&juste)["ombre"]["sudoku_complexe"]["issue"],
        "prouvee"
    );
    let mut sous = avec(&e, "sudoku_complexe");
    sous["plafond_recherche_relachee"] = json!(5);
    assert!(sortie(&sous)["ombre"]["sudoku_complexe"].is_null());
}

#[test]
fn le_coupe_circuit_des_taxes_annexes_tient_aux_seuls_jetons_lus() {
    // le FODEC lu (95,603) est base × taux au total HT : le rejeu des taxes a lieu, la pièce
    // se prouve. Le même pied où ce jeton dit 95,630 : aucun jeton ne vaut base × taux, le
    // rejeu des taxes n'a pas lieu (`un_fodec_qui_ne_se_relit_pas_ne_se_pose_pas`).
    let e = cas("fact065-ttc-avec-timbre");
    assert_eq!(
        sortie(&avec(&e, "sudoku_complexe"))["ombre"]["sudoku_complexe"]["champs"]["montant_fodec"]
            ["valeur"],
        "95603"
    );
}
