//! La remise globale, sur une facture lisible de bout en bout, face au sudoku complexe en ombre
//! (Lot 7, 15 décembre 2026).
//!
//! Trois lignes (Σ 225,000), une remise globale lue sous « Remise » (22,500), total HT 202,500,
//! TVA 19 % 38,475, timbre 1,000, TTC 241,975. Le total brut imprimé (Σ) est la seconde
//! écriture qui prouve la remise. Ce que ces cas établissent :
//! - lisible avec son total brut : l'actif prouve tout, remise comprise ; l'ombre n'a rien à
//!   rejouer ;
//! - sans total brut : rien ne prouve la remise ; l'actif prouve le pied, les lignes restent
//!   signalées, et le sudoku complexe ne se rejoue pas sur une pièce prouvée ;
//! - total HT sans son libellé : la pièce n'est pas prouvée, ni par l'actif ni par l'ombre.
//!   Le Lot 7 rejoue Σ − remise lue (202,500) mais le total HT ne porte toujours pas son
//!   libellé et les lignes ne le ferment pas sans total brut : abstention, rien n'est posé.
//!
//! Les cas sont des factures FICTIVES et synthétiques, sur la grille de FACT_065.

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

/// Le plafond de la recherche relâchée posé en base (`lecture.plafond_recherche_relachee`).
const PLAFOND: u64 = 20;

fn jeu() -> Jeu {
    serde_json::from_str(&commun::donnees("le_pied_synthetique_du_lot_7.json"))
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

/// Toutes les passes d'ombre des lignes et du pied allumées.
fn tout_allume(entree: &Value) -> Value {
    let mut e = entree.clone();
    e["ombre"] = json!({
        "rangees_candidates": true,
        "taux_implicites": true,
        "reconciliation_globale": true,
        "sudoku_complexe": true,
    });
    e["plafond_recherche_relachee"] = json!(PLAFOND);
    e
}

fn sortie(e: &Value) -> Value {
    serde_json::from_str(&solve(e)).unwrap()
}

fn champ<'a>(o: &'a Value, code: &str) -> (&'a str, Option<&'a str>) {
    let c = &o["champs"][code];
    (c["statut"].as_str().unwrap_or(""), c["valeur"].as_str())
}

#[test]
fn la_sortie_active_ne_change_pas_d_un_octet() {
    for c in jeu().cas {
        let actif = solve(&c.entree);
        let allume = solve(&tout_allume(&c.entree));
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
fn lisible_avec_son_total_brut_l_actif_prouve_tout_remise_comprise() {
    let o = sortie(&tout_allume(&cas("L7-remise-globale-lisible")));
    assert_eq!(o["issue"], "prouvee");
    assert_eq!(champ(&o, "total_ht"), ("prouve", Some("202500")));
    assert_eq!(champ(&o, "total_ttc"), ("prouve", Some("241975")));
    assert_eq!(champ(&o, "droit_timbre"), ("prouve", Some("1000")));
    let l = &o["lignes"];
    assert_eq!(l["statut"], "prouve");
    assert_eq!(l["remise_globale"]["valeur"], "22500");
    assert_eq!(l["instances"].as_array().unwrap().len(), 3);
    // rien à rejouer sur une pièce prouvée
    assert!(o.get("ombre").is_none());
}

#[test]
fn sans_total_brut_la_remise_ne_se_prouve_pas() {
    let o = sortie(&tout_allume(&cas("L7-remise-sans-brut-lisible")));
    assert_eq!(o["issue"], "prouvee");
    assert_eq!(champ(&o, "total_ht"), ("prouve", Some("202500")));
    assert_eq!(o["lignes"]["statut"], "signale");
    assert!(o["lignes"]["remise_globale"].is_null());
    assert!(o["ombre"]["sudoku_complexe"].is_null());
}

#[test]
fn un_total_ht_sans_libelle_reste_en_abstention() {
    for id in [
        "L7-remise-globale-ht-sans-libelle",
        "L7-remise-sans-brut-ht-sans-libelle",
    ] {
        let o = sortie(&tout_allume(&cas(id)));
        assert_ne!(o["issue"], "prouvee", "{id}");
        assert_ne!(champ(&o, "total_ht").0, "prouve", "{id}");
        for passe in ["reconciliation_globale", "sudoku_complexe"] {
            let s = &o["ombre"][passe];
            assert!(s.is_null() || s["issue"] != "prouvee", "{id} {passe}");
        }
    }
}

/// Comportement assumé (`docs/sudoku/comportements-assumes.md`) : à plusieurs taux avec une
/// taxe annexe d'assiette (le FODEC), la part de la taxe dans la base de chaque taux n'est pas
/// imprimée ; les taux des lignes ne se vérifient jamais contre les bases. La pièce peut se
/// prouver par son pied (ses équations), jamais par une répartition posée.
#[test]
fn a_plusieurs_taux_avec_fodec_les_taux_des_lignes_ne_se_verifient_pas() {
    for id in ["L7-multi-taux-fodec", "L7-multi-taux-fodec-ht-sans-libelle"] {
        let o = sortie(&tout_allume(&cas(id)));
        let lues = [&o, &o["ombre"]["sudoku_complexe"]];
        for s in lues.iter().filter(|s| !s.is_null()) {
            assert_ne!(s["lignes"]["taux_par_base"], "verifiee", "{id}");
            if s["issue"] == "prouvee" {
                // une pièce prouvée l'est à ses valeurs justes, rien de posé
                assert_eq!(champ(s, "total_ht"), ("prouve", Some("300000")), "{id}");
                assert_eq!(champ(s, "montant_fodec"), ("prouve", Some("3000")), "{id}");
                assert_eq!(champ(s, "total_ttc"), ("prouve", Some("349450")), "{id}");
            }
        }
    }
}

#[test]
fn le_fodec_sans_libelle_a_plusieurs_taux_se_prouve_en_ombre_par_le_pied() {
    // Σ lignes = 300,000, lu sous « Sous-total net » ; « Taxe 1 % 3,000 » sans le libellé du
    // FODEC. L'actif s'abstient ; le sudoku complexe ferme le pied, chaque valeur lue.
    let o = sortie(&tout_allume(&cas("L7-multi-taux-fodec-ht-sans-libelle")));
    assert_ne!(o["issue"], "prouvee");
    let s = &o["ombre"]["sudoku_complexe"];
    assert_eq!(s["issue"], "prouvee");
    assert_eq!(champ(s, "droit_timbre"), ("prouve", Some("1000")));
}

/// Signal FHD (Lot 8) : une remise imprimée sans total brut reste en abstention, et l'ombre
/// rend la zone de la remise à relire en haute définition. L'actif ne change pas.
#[test]
fn une_remise_sans_brut_demande_une_relecture_fhd() {
    for id in [
        "L7-remise-sans-brut-lisible",
        "L7-remise-sans-brut-ht-sans-libelle",
    ] {
        let e = cas(id);
        let o = sortie(&tout_allume(&e));
        let d = &o["ombre"]["demande_relecture_fhd"];
        assert_eq!(d["motif"], "remise_sans_total_brut", "{id}");
        let zone = d["zone"].as_array().expect("zone");
        assert!(!zone.is_empty(), "{id}");
        let jetons = e["jetons"].as_array().expect("jetons");
        let textes: Vec<&str> = zone
            .iter()
            .filter_map(|r| {
                jetons
                    .iter()
                    .find(|j| j["page"] == r["page"] && j["ordinal"] == r["ordinal"])
            })
            .filter_map(|j| j["texte"].as_str())
            .collect();
        assert!(textes.contains(&"Remise"), "{id} {textes:?}");
        assert!(textes.contains(&"22,500"), "{id} {textes:?}");
        // la remise n'est jamais posée
        assert!(o["lignes"]["remise_globale"].is_null(), "{id}");
        // l'actif est le même, ombre éteinte, et sans ombre aucun signal
        let eteint = sortie(&e);
        assert!(eteint["ombre"].is_null(), "{id}");
        let mut actif = o.clone();
        actif.as_object_mut().expect("objet").remove("ombre");
        assert_eq!(actif, eteint, "{id}");
    }
}

/// Le total brut imprimé prouve la remise : aucun signal.
#[test]
fn une_remise_avec_son_brut_ne_demande_rien() {
    for id in [
        "L7-remise-globale-lisible",
        "L7-remise-globale-ht-sans-libelle",
        "L7-multi-taux-fodec",
    ] {
        let o = sortie(&tout_allume(&cas(id)));
        assert!(o["ombre"]["demande_relecture_fhd"].is_null(), "{id}");
    }
}
