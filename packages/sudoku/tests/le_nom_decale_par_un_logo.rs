//! Le nom d'une partie imprimé au-dessus de son bloc, décalé à droite par un logo, parfois
//! suivi d'une ligne d'activité. Banc sans IA du 5 décembre 2026, jeu du dirigeant : 37 noms de
//! fournisseurs muets. Les entrées sont celles du banc (`banc-sans-ia.ts --entrees`, sens
//! déclaré), sur des pièces fictives.

use serde_json::Value;

fn entree(id: &str) -> Value {
    let tous: Vec<Value> =
        serde_json::from_str(include_str!("donnees/le_nom_decale_par_un_logo.json"))
            .expect("jeu lisible");
    tous.into_iter()
        .find(|c| c["id"] == id)
        .unwrap_or_else(|| panic!("{id} absent du jeu"))["entree"]
        .clone()
}

fn nom_emetteur(e: &Value) -> Value {
    let o: Value = serde_json::from_str(&malica_sudoku::solve(&e.to_string())).expect("sortie");
    o["parties"]["emetteur"]["nom"].clone()
}

#[test]
fn le_nom_decale_par_un_logo_se_rend_a_verifier() {
    let n = nom_emetteur(&entree("dirigeant-100/A-03"));
    assert_eq!(n["valeur"], "PAPETERIE EL KITEB", "{n}");
    assert_eq!(n["statut"], "signale", "{n}");
}

#[test]
fn la_ligne_d_activite_n_est_pas_le_nom() {
    let n = nom_emetteur(&entree("dirigeant-100/A-07"));
    assert_eq!(n["valeur"], "NET PLUS SERVICES", "{n}");
}

#[test]
fn un_nom_qui_porte_un_repere_ne_cede_pas_a_sa_ligne_d_activite() {
    // « SOCIÉTÉ D'IMPORT MAGHREB TRADE » porte un repère : rien n'est pris, surtout pas
    // « Importation—Distribution—Transit ».
    let n = nom_emetteur(&entree("dirigeant-100/B-05"));
    assert_ne!(n["valeur"], "Importation—Distribution—Transit", "{n}");
}
