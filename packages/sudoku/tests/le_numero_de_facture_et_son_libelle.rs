//! Le numéro de facture se lit derrière son libellé, collé ou non : « Facture #F-2026-07-3391 »,
//! « Invoice #INV-2026-0716-88413 ». Banc sans IA du 5 décembre 2026, jeu du dirigeant : ces
//! numéros imprimés se taisaient. Les entrées sont celles du banc (`banc-sans-ia.ts
//! --entrees`, sens déclaré), sur des pièces fictives.

use serde_json::Value;

fn entree(id: &str) -> Value {
    let tous: Vec<Value> = serde_json::from_str(include_str!(
        "donnees/le_numero_de_facture_et_son_libelle.json"
    ))
    .expect("jeu lisible");
    tous.into_iter()
        .find(|c| c["id"] == id)
        .unwrap_or_else(|| panic!("{id} absent du jeu"))["entree"]
        .clone()
}

fn numero(e: &Value) -> Value {
    let o: Value = serde_json::from_str(&malica_sudoku::solve(&e.to_string())).expect("sortie");
    o["champs"]["numero_facture"].clone()
}

#[test]
fn le_numero_colle_a_son_libelle_anglais_se_lit() {
    let n = numero(&entree("dirigeant-50/18"));
    assert_eq!(n["valeur"], "INV-2026-0716-88413", "{n}");
    assert_eq!(n["statut"], "conforme", "{n}");
}

#[test]
fn le_numero_colle_a_facture_diese_se_lit() {
    let n = numero(&entree("dirigeant-50/19"));
    assert_eq!(n["valeur"], "F-2026-07-3391", "{n}");
    assert_eq!(n["statut"], "conforme", "{n}");
}

#[test]
fn sans_son_repere_le_numero_se_tait() {
    let mut e = entree("dirigeant-50/19");
    let champs = e["grille"]["champs"].as_array_mut().expect("champs");
    let c = champs
        .iter_mut()
        .find(|c| c["code"] == "numero_facture")
        .expect("numero_facture");
    c["reperes_fr"] = serde_json::json!(["Facture N°", "N°", "Numéro"]);
    assert!(numero(&e)["valeur"].is_null());
}

#[test]
fn le_numero_sous_le_titre_se_lit_sans_libelle() {
    // « FACTURE DE VENTE » puis, juste dessous, « APT/FV/2026/0612 », sans « N° ».
    let n = numero(&entree("dirigeant-50/17"));
    assert_eq!(n["valeur"], "APT/FV/2026/0612", "{n}");
    assert_eq!(n["statut"], "conforme", "{n}");
}

#[test]
fn le_numero_qui_suit_le_titre_sur_sa_rangee_se_lit() {
    let n = numero(&entree("dirigeant-50/38"));
    assert_eq!(n["valeur"], "REC-260905-3312", "{n}");
}

#[test]
fn sans_titre_du_referentiel_le_numero_se_tait() {
    let mut e = entree("dirigeant-50/17");
    e["grille"]["titres"] = serde_json::json!([]);
    assert!(numero(&e)["valeur"].is_null());
}

#[test]
fn l_abreviation_collee_n_est_pas_un_numero() {
    // « FACTURE N.0045-B » : « N. » abrège « numéro » ; « N.0045-B » n'est pas la référence.
    let n = numero(&entree("dirigeant-50/45"));
    assert_ne!(n["valeur"], "N.0045-B", "{n}");
}
