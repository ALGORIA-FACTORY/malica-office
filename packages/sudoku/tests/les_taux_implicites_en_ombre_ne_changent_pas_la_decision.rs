//! Les taux implicites, en ombre (Lot 5, 14 décembre 2026).
//!
//! Un reçu n'imprime pas le taux de ses articles : seul le pied le dit, avec sa base. Avec
//! `ombre.taux_implicites`, le moteur rejoue la pièce où une ligne sans taux imprimé reçoit
//! le taux que ses montants lus imposent seuls : son TTC lu sur sa rangée, ou la seule
//! répartition des lignes qui redonne les bases du pied. Un taux déduit le dit, et ne
//! contredit jamais les bases. La sortie active ne change pas d'un octet. Les cas sont des
//! pièces FICTIVES du banc des présentations (le TTC des rangées est ajouté au reçu ;
//! `L5-ligne-ht-ttc` mêle 7 % et 19 % sans base par taux au pied).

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
    serde_json::from_str(&commun::donnees("les_taux_implicites_en_ombre.json"))
        .expect("jeu lisible")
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

fn en_ombre(entree: &Value) -> Value {
    let mut e = entree.clone();
    e["ombre"] = json!({ "decoupe_multiple": false, "taux_implicites": true });
    e
}

fn sortie(e: &Value) -> Value {
    serde_json::from_str(&solve(e)).unwrap()
}

/// (code, deduit) de chaque ligne.
fn taux(o: &Value) -> Vec<(Option<String>, Option<String>)> {
    o["lignes"]["instances"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .iter()
        .map(|l| {
            (
                l["taux"]["code"].as_str().map(String::from),
                l["taux"]["deduit"].as_str().map(String::from),
            )
        })
        .collect()
}

#[test]
fn la_sortie_active_ne_change_pas_d_un_octet() {
    for c in jeu().cas {
        let actif = solve(&c.entree);
        let avec = solve(&en_ombre(&c.entree));
        if avec == actif {
            continue; // rien à déduire : pas de passe
        }
        let prefixe = &actif[..actif.len() - 1];
        assert!(avec.starts_with(prefixe), "{}", c.id);
        assert!(avec[prefixe.len()..].starts_with(",\"ombre\":"), "{}", c.id);
    }
}

#[test]
fn l_actif_ne_deduit_aucun_taux() {
    for c in jeu().cas {
        let o = sortie(&c.entree);
        assert!(o["ombre"].is_null(), "{}", c.id);
        assert!(
            taux(&o).iter().all(|(code, _)| code.is_none()),
            "{} : le reçu n'imprime aucun taux",
            c.id
        );
    }
}

#[test]
fn en_ombre_la_seule_repartition_qui_redonne_la_base_du_pied() {
    let o = sortie(&en_ombre(&cas("L5-recu-pied")));
    let s = &o["ombre"]["taux_implicites"];
    assert_eq!(s["lignes"]["statut"], "prouve");
    assert_eq!(s["lignes"]["taux_par_base"], "verifiee");
    let t = taux(s);
    assert_eq!(t.len(), 6);
    for (code, deduit) in t {
        assert_eq!(code.as_deref(), Some("TVA19"));
        assert_eq!(deduit.as_deref(), Some("bases_du_pied"));
    }
    // la décision de la pièce ne bouge pas
    assert_eq!(s["issue"], o["issue"]);
}

#[test]
fn en_ombre_le_ttc_de_la_rangee_donne_le_taux() {
    let o = sortie(&en_ombre(&cas("L5-recu-ttc")));
    let s = &o["ombre"]["taux_implicites"];
    assert_eq!(s["lignes"]["taux_par_base"], "verifiee");
    for (code, deduit) in taux(s) {
        assert_eq!(code.as_deref(), Some("TVA19"));
        assert_eq!(deduit.as_deref(), Some("ttc_de_la_ligne"));
    }
}

#[test]
fn un_taux_qui_contredit_la_base_du_pied_ne_se_deduit_pas() {
    // le TTC des rangées vaut 7 %, le pied dit 19 % : rien n'est déduit, pas de passe
    let e = cas("L5-recu-ttc-contredit");
    assert_eq!(solve(&en_ombre(&e)), solve(&e));
}

#[test]
fn en_ombre_le_ht_et_le_ttc_d_une_meme_ligne_donnent_son_taux() {
    // chaque ligne imprime son HT et son TTC, aucun taux ; deux taux au pied (7 % et 19 %),
    // sans base par taux : seul le TTC de la rangée dit le taux de chaque ligne
    let e = cas("L5-ligne-ht-ttc");
    let o = sortie(&en_ombre(&e));
    assert!(
        taux(&o).iter().all(|(code, _)| code.is_none()),
        "l'actif ne déduit rien"
    );
    let s = &o["ombre"]["taux_implicites"];
    assert_eq!(s["issue"], o["issue"]);
    assert_eq!(s["lignes"]["statut"], "prouve");
    let t = taux(s);
    let attendu = ["TVA07", "TVA07", "TVA07", "TVA19", "TVA19", "TVA19"];
    assert_eq!(t.len(), attendu.len());
    for ((code, deduit), a) in t.iter().zip(attendu) {
        assert_eq!(code.as_deref(), Some(a));
        assert_eq!(deduit.as_deref(), Some("ttc_de_la_ligne"));
    }
    // chaque taux cite le jeton TTC de sa rangée, et lui seul
    for l in s["lignes"]["instances"].as_array().unwrap() {
        assert_eq!(l["taux"]["refs"].as_array().unwrap().len(), 1);
    }
}
