//! Les montants orphelins, face aux rangées candidates en ombre (Lot 4, 15 décembre 2026).
//!
//! La passe des rangées candidates ne se rejoue que si l'actif voit une rangée de mots et une
//! rangée de chiffres voisines qui, réunies, ferment q × p = m (`rattachables`). Un montant
//! orphelin, loin de toute rangée de mots, ne la déclenche pas, et rien ne le rattache. Les
//! cas sont des pièces FICTIVES et synthétiques, tirées du reçu fictif L4-recu-r4.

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
    serde_json::from_str(&commun::donnees("les_montants_orphelins_en_ombre.json"))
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
    e["ombre"] = json!({ "rangees_candidates": true });
    e
}

fn sortie(e: &Value) -> Value {
    serde_json::from_str(&solve(e)).unwrap()
}

/// L'ordinal du jeton lu `texte`.
fn ordinal(entree: &Value, texte: &str) -> u64 {
    entree["jetons"]
        .as_array()
        .unwrap()
        .iter()
        .find(|j| j["texte"] == texte)
        .unwrap_or_else(|| panic!("jeton {texte} absent"))["ordinal"]
        .as_u64()
        .unwrap()
}

/// Les ordinaux que cite une ligne, toutes cellules comprises.
fn cites(ligne: &Value) -> Vec<u64> {
    ["designation", "quantite", "prix", "montant"]
        .iter()
        .flat_map(|c| ligne[*c]["refs"].as_array().cloned().unwrap_or_default())
        .map(|r| r["ordinal"].as_u64().unwrap())
        .collect()
}

#[test]
fn la_sortie_active_ne_change_pas_d_un_octet() {
    for c in jeu().cas {
        let actif = solve(&c.entree);
        let allume = solve(&en_ombre(&c.entree));
        if allume == actif {
            continue;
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
fn un_montant_colle_seul_ne_declenche_pas_la_passe() {
    // aucune rangée de mots à côté du montant orphelin : la passe ne se rejoue pas
    let o = sortie(&en_ombre(&cas("L4-montant-colle-seul")));
    assert!(o["ombre"]["rangees_candidates"].is_null());
}

#[test]
fn un_montant_colle_orphelin_ne_se_rattache_a_aucune_ligne() {
    let e = cas("L4-montant-colle-orphelin");
    let orphelin = ordinal(&e, "1×22,413");
    let o = sortie(&en_ombre(&e));
    let s = &o["ombre"]["rangees_candidates"];
    // les trois articles se lisent, sans lui
    assert_eq!(s["lignes"]["statut"], "prouve");
    let lignes = s["lignes"]["instances"].as_array().unwrap();
    assert_eq!(lignes.len(), 3);
    for l in lignes {
        assert!(!cites(l).contains(&orphelin));
    }
}

#[test]
fn une_rangee_de_chiffres_sans_designation_ne_se_prouve_pas() {
    // l'article du haut a perdu sa rangée de mots : « 1 × 22,413 T7% » reste seul. L'ombre
    // ne prouve pas ses lignes, et le montant qu'elle n'a pas lu n'est cité par aucun jeton.
    let o = sortie(&en_ombre(&cas("L4-orpheline-sans-designation")));
    let s = &o["ombre"]["rangees_candidates"];
    assert_ne!(s["lignes"]["statut"], "prouve");
    for l in s["lignes"]["instances"].as_array().unwrap() {
        if l["montant"]["refs"]
            .as_array()
            .is_some_and(|r| r.is_empty())
        {
            assert_ne!(l["montant"]["statut"], "prouve");
        }
    }
}
