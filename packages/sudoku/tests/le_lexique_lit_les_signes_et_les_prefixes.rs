//! Les signes entre la quantité et le prix (« 2 x 3,500 ») et les préfixes d'un taux
//! (« T19% ») viennent du lexique des lignes du pack. Les cas sont des reçus FICTIFS du banc
//! des présentations, relevés avec un lexique sans signes ni préfixes : chaque épreuve compare
//! cette lecture à celle du lexique en vigueur.

mod commun;

use serde_json::{json, Value};

fn cas() -> Vec<(String, Value)> {
    serde_json::from_str::<Vec<Value>>(&commun::donnees("les_signes_et_les_prefixes.json"))
        .expect("jeu lisible")
        .iter()
        .map(|c| (c["id"].as_str().unwrap().to_string(), c["entree"].clone()))
        .collect()
}

fn piece(id: &str) -> Value {
    cas().into_iter().find(|c| c.0 == id).unwrap().1
}

fn solve(entree: &Value) -> Value {
    serde_json::from_str(&malica_sudoku::solve(&entree.to_string())).unwrap()
}

fn avec(entree: &Value, lexique: Value) -> Value {
    let mut e = entree.clone();
    e["pack"]["lexique_des_lignes"] = lexique;
    solve(&e)
}

fn lignes(o: &Value) -> Vec<Value> {
    o["lignes"]["instances"]
        .as_array()
        .cloned()
        .unwrap_or_default()
}

#[test]
fn un_taux_prefixe_se_lit_et_se_verifie() {
    let entree = piece("L0-ticket-taux-prefixes");
    let sans = solve(&entree);
    assert_eq!(sans["lignes"]["statut"], "prouve");
    assert!(lignes(&sans).iter().all(|l| l["taux"].is_null()));
    assert_eq!(sans["lignes"]["taux_par_base"], "non_evaluable");

    let lu = avec(&entree, commun::lexique_des_lignes());
    assert_eq!(lu["issue"], sans["issue"]);
    assert!(lignes(&lu).iter().all(|l| !l["taux"].is_null()));
    // Chaque taux lu est confirmé par les bases imprimées au pied.
    assert_eq!(lu["lignes"]["taux_par_base"], "verifiee");
    // Un taux préfixé n'est jamais pris pour une remise.
    assert!(lignes(&lu).iter().all(|l| l["remise"].is_null()));
}

#[test]
fn le_signe_entre_quantite_et_prix_n_est_pas_une_designation() {
    let entree = piece("L0-ticket-designation-x");
    let sans = solve(&entree);
    let designations = |o: &Value| -> Vec<Value> {
        lignes(o)
            .iter()
            .map(|l| l["designation"]["valeur"].clone())
            .collect()
    };
    assert!(designations(&sans).contains(&json!("x")));
    let lu = avec(&entree, commun::lexique_des_lignes());
    assert!(!designations(&lu).contains(&json!("x")));
    // Les cellules chiffrées ne bougent pas : seule la désignation fausse se tait.
    let cellules = |o: &Value| -> Vec<Vec<Value>> {
        lignes(o)
            .iter()
            .map(|l| {
                ["quantite", "prix", "montant"]
                    .map(|c| l[c]["valeur"].clone())
                    .to_vec()
            })
            .collect()
    };
    assert_eq!(cellules(&lu), cellules(&sans));
    assert_eq!(lu["issue"], sans["issue"]);
}

#[test]
fn un_signe_parmi_d_autres_mots_reste_dans_la_designation() {
    // « كابل كهربائي 2,5 × 3 مم » : une rangée arabe retournée, dont la désignation est entre la
    // quantité et le prix ; son « × » n'est pas le signe d'un produit.
    let tous: Vec<Value> =
        serde_json::from_str(&commun::donnees("des_silences_aux_preuves.json")).unwrap();
    let entree = &tous.iter().find(|c| c["id"] == "algoria-054").unwrap()["entree"];
    let lu = avec(entree, commun::lexique_des_lignes());
    assert!(lignes(&lu).iter().any(|l| l["designation"]["valeur"]
        .as_str()
        .is_some_and(|d| d.contains('×'))));
}

#[test]
fn un_genre_vide_se_lit_comme_un_genre_absent() {
    let mut vide = commun::lexique_des_lignes();
    vide["operateurs_produit"] = json!([]);
    vide["prefixes_taux"] = json!([]);
    for (id, entree) in cas() {
        assert_eq!(avec(&entree, vide.clone()), solve(&entree), "{id}");
    }
}
