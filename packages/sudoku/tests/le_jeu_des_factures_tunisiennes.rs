//! Zéro valeur fausse sur le jeu des 100 factures tunisiennes (5 décembre 2026,
//! `outils/jeu-factures-tunisie`) : chaque cas est une valeur que le moteur affirmait fausse.
//! Les entrées sont celles du banc (`banc-sans-ia.ts --entrees`, sens déclaré), sur des
//! pièces fictives.

use serde_json::Value;

fn sortie(id: &str) -> Value {
    let tous: Vec<Value> =
        serde_json::from_str(include_str!("donnees/le_jeu_des_factures_tunisiennes.json"))
            .expect("jeu lisible");
    let e = tous
        .into_iter()
        .find(|c| c["id"] == id)
        .unwrap_or_else(|| panic!("{id} absent du jeu"))["entree"]
        .clone();
    serde_json::from_str(&malica_sudoku::solve(&e.to_string())).expect("sortie")
}

fn designations(o: &Value) -> Vec<(String, Option<String>)> {
    o["lignes"]["instances"]
        .as_array()
        .map(|l| {
            l.iter()
                .filter_map(|i| {
                    let d = &i["designation"];
                    d["valeur"]
                        .as_str()
                        .map(|v| (v.to_string(), d["statut"].as_str().map(str::to_string)))
                })
                .collect()
        })
        .unwrap_or_default()
}

#[test]
fn le_sigle_du_logo_n_est_pas_le_nom_de_l_emetteur() {
    // « SIM » (le logo) devant « SARL — Fabrication de matériaux… », sous « Société
    // Industrielle Medjerda des Bâtiments »
    let o = sortie("FACT_029");
    assert_ne!(
        o["parties"]["emetteur"]["nom"]["valeur"], "SIM SARL",
        "{}",
        o["parties"]
    );
}

#[test]
fn la_colonne_du_taux_n_est_pas_la_designation_d_un_carnet_arabe() {
    // « % | الكمية | البيان | س.ف | المجموع » : la désignation est entre la quantité et le prix
    for id in ["FACT_099", "FACT_007"] {
        let o = sortie(id);
        assert!(
            designations(&o).iter().all(|(v, _)| v != "19"),
            "{id} : {:?}",
            designations(&o)
        );
    }
}

#[test]
fn n_degre_d_une_adresse_n_ouvre_pas_le_numero() {
    // « Rue 8020, n° 5, Bizerte »
    let o = sortie("FACT_082");
    assert_ne!(
        o["champs"]["numero_facture"]["valeur"], "5,",
        "{}",
        o["champs"]["numero_facture"]
    );
}

#[test]
fn une_designation_qui_a_perdu_une_lettre_se_montre_a_verifier() {
    // « S rum physiologique » pour « Sérum physiologique » : montrée, non affirmée
    let o = sortie("FACT_054");
    for (v, statut) in designations(&o) {
        if v.starts_with("S rum") {
            assert_eq!(statut.as_deref(), Some("incertain"), "{v}");
        }
    }
}
