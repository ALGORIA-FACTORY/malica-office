//! La remise globale prouvée par le seul bloc des totaux, quand les lignes ne la ferment pas.
//! Banc du 4 décembre 2026 : « Total HT 545,000 / Remise 5% -27,250 / Net HT 517,750 »
//! (dirigeant 100/A-15) et « Remise globale 5 % -406,000 » (50/11) restaient muettes. Les
//! entrées sont celles du banc (`banc-sans-ia.ts --entrees`), sur les pièces fictives du jeu
//! du dirigeant.

use serde_json::Value;

fn entree(id: &str) -> Value {
    let tous: Vec<Value> = serde_json::from_str(include_str!("donnees/la_remise_des_totaux.json"))
        .expect("jeu lisible");
    tous.into_iter()
        .find(|c| c["id"] == id)
        .unwrap_or_else(|| panic!("{id} absent du jeu"))["entree"]
        .clone()
}

fn resoudre(e: &Value) -> Value {
    serde_json::from_str(&malica_sudoku::solve(&e.to_string())).expect("sortie lisible")
}

/// Le jeton dont le texte est `texte`.
fn jeton<'a>(e: &'a mut Value, texte: &str) -> &'a mut Value {
    e["jetons"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|j| j["texte"] == texte)
        .unwrap_or_else(|| panic!("« {texte} » absent"))
}

#[test]
fn le_brut_moins_la_remise_vaut_le_total_ht_prouve() {
    for (id, remise, brut, ht) in [
        ("dirigeant-100/A-15", "27250", "545000", "517750"),
        ("dirigeant-50/11", "406000", "8120000", "7714000"),
    ] {
        let o = resoudre(&entree(id));
        assert_eq!(o["champs"]["total_ht"]["valeur"], ht, "{id}");
        assert_eq!(o["champs"]["remise_globale"]["valeur"], remise, "{id}");
        assert_eq!(o["champs"]["remise_globale"]["statut"], "prouve", "{id}");
        assert_eq!(o["champs"]["total_brut_ht"]["valeur"], brut, "{id}");
    }
}

#[test]
fn une_remise_qui_ne_ferme_pas_n_est_pas_rendue() {
    let mut e = entree("dirigeant-100/A-15");
    let r = jeton(&mut e, "-27,250");
    r["texte"] = "-27,251".into();
    r["montants"] = serde_json::json!([{ "v": -27251, "forte": true }]);
    let o = resoudre(&e);
    assert!(
        o["champs"]["remise_globale"].is_null(),
        "{}",
        o["champs"]["remise_globale"]
    );
    assert!(o["champs"]["total_brut_ht"].is_null());
}

#[test]
fn un_taux_imprime_qui_contredit_la_remise_la_tait() {
    // 545,000 × 6 % = 32,700, pas 27,250 : la rangée se contredit, rien n'est affirmé.
    let mut e = entree("dirigeant-100/A-15");
    jeton(&mut e, "5%")["texte"] = "6%".into();
    let o = resoudre(&e);
    assert!(
        o["champs"]["remise_globale"].is_null(),
        "{}",
        o["champs"]["remise_globale"]
    );
}

#[test]
fn une_facture_sans_remise_n_en_recoit_pas() {
    let o = resoudre(&entree("dirigeant-100/A-01"));
    assert!(o["champs"]["remise_globale"].is_null());
}
