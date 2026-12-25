//! Le numéro de facture bien lu ne se perd pas pour une faute de l'OCR sur le TITRE voisin.
//!
//! Banc du 25 décembre 2026, des factures photographiées lues en plus grand : selon la taille,
//! l'OCR relit la fin de « FACTURE » (« E », « - », « : ») entre le titre et « N° », élargit la
//! boîte de « فاتورة » jusqu'au numéro, ou perd une lettre du titre arabe. Le libellé et le
//! numéro sont lus dans tous les cas. Les boîtes suivent celles du banc ; pièces fictives.

use serde_json::{json, Value};

/// Une rangée : (texte, bord gauche, bord droit), dans l'ordre où l'OCR la rend.
fn numero(rangee: &[(&str, f64, f64)]) -> Value {
    let mut e: Value = serde_json::from_str(include_str!("donnees/grille_facture_en_base.json"))
        .expect("grille lisible");
    let jetons: Vec<Value> = rangee
        .iter()
        .enumerate()
        .map(|(n, (texte, x0, x1))| {
            json!({"page": 1, "ordinal": n, "texte": texte, "x0": x0, "x1": x1,
                   "y0": 0.156, "y1": 0.178, "confiance": 1.0, "faible": 1.0, "manque": 0.0,
                   "montants": [], "date": null})
        })
        .collect();
    e["jetons"] = json!(jetons);
    let o: Value = serde_json::from_str(&malica_sudoku::solve(&e.to_string())).expect("sortie");
    o["champs"]["numero_facture"].clone()
}

fn lu(rangee: &[(&str, f64, f64)], attendu: &str) {
    let n = numero(rangee);
    assert_eq!(n["valeur"], attendu, "{n}");
    assert_eq!(n["statut"], "conforme", "{n}");
}

#[test]
fn un_signe_relu_sur_le_titre_ne_cache_pas_le_libelle() {
    for (signe, x0, x1) in [
        ("E", 0.558, 0.574),
        ("-", 0.568, 0.587),
        (":", 0.565, 0.594),
    ] {
        let n = if signe == "E" { 0.5896 } else { 0.579 };
        lu(
            &[
                ("FACTURE", 0.432, 0.5735),
                (signe, x0, x1),
                ("N°", n, 0.615),
                ("009118", 0.632, 0.732),
            ],
            "009118",
        );
    }
}

#[test]
fn un_signe_imprime_a_sa_place_reste_dans_le_libelle() {
    // « B N° » : la lettre a sa place entre ses voisins, elle n'est pas l'encre du titre.
    let n = numero(&[
        ("CONTRAT", 0.400, 0.520),
        ("B", 0.535, 0.550),
        ("N°", 0.565, 0.600),
        ("009118", 0.617, 0.717),
    ]);
    assert!(n["valeur"].is_null(), "{n}");
}

#[test]
fn le_titre_arabe_dont_la_boite_touche_le_numero_n_en_est_pas_un_morceau() {
    for x0 in [0.452, 0.4714] {
        lu(
            &[
                ("N°", 0.318, 0.352),
                ("009118", 0.3687, 0.469),
                ("فاتورة", x0, 0.530),
            ],
            "009118",
        );
    }
}

#[test]
fn un_libelle_arabe_a_une_lettre_pres_nomme_le_numero() {
    let rangee = |titre| {
        [
            (titre, 0.865, 0.9176),
            ("عدد", 0.823, 0.8545),
            ("0911/2026", 0.676, 0.81),
        ]
    };
    lu(&rangee("فاتورة"), "0911/2026");
    lu(&rangee("فاترة"), "0911/2026");
    // un autre mot (« commande ») ne le nomme pas
    let n = numero(&rangee("طلبية"));
    assert!(n["valeur"].is_null(), "{n}");
}
