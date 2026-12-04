//! Le nom de l'émetteur d'un achat n'est jamais la ligne du client. Banc du 4 décembre 2026 :
//! sur cinq achats du jeu du dirigeant lus sans IA, « Client: ALGORIA FACTORY SARL » sortait
//! comme nom du fournisseur, affirmé « conforme » — la seule rangée à forme juridique hors
//! du nom exact du dossier (`Page::seul_autre_nom`). Les entrées sont celles du banc
//! (`banc-sans-ia.ts --entrees`), sur des pièces fictives.

use serde_json::Value;

fn sortie(id: &str) -> Value {
    let tous: Vec<Value> = serde_json::from_str(include_str!(
        "donnees/l_emetteur_n_est_pas_la_ligne_du_client.json"
    ))
    .expect("jeu lisible");
    let e = tous
        .into_iter()
        .find(|c| c["id"] == id)
        .unwrap_or_else(|| panic!("{id} absent du jeu"))["entree"]
        .clone();
    serde_json::from_str(&malica_sudoku::solve(&e.to_string())).expect("sortie lisible")
}

#[test]
fn la_ligne_du_client_n_est_pas_le_nom_du_fournisseur() {
    for id in ["dirigeant-100/A-06", "dirigeant-100/E-15"] {
        let o = sortie(id);
        assert_eq!(o["parties"]["sens"], "achat", "{id}");
        let nom = &o["parties"]["emetteur"]["nom"];
        assert!(
            nom.is_null() || !nom["valeur"].as_str().unwrap_or("").contains("ALGORIA"),
            "{id} : {nom}"
        );
        // le matricule du fournisseur, lui, reste prouvé
        assert_eq!(
            o["parties"]["emetteur"]["matricule"]["statut"], "prouve",
            "{id}"
        );
    }
}
