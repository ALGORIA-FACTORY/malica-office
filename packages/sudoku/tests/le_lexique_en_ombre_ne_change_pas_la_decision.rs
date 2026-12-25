//! Le lexique des lignes en ombre (Lot 2b, 14 décembre 2026).
//!
//! Les signes entre la quantité et le prix (« 2 x 3,500 ») et les préfixes d'un taux
//! (« T19% ») se jouent d'abord en OMBRE : l'entrée porte `ombre.lexique_des_lignes`, le moteur
//! rejoue la pièce avec lui et rend cette sortie à part, dans `ombre.lexique_des_lignes`. La
//! sortie active ne change pas d'un octet. Les cas sont des reçus FICTIFS du banc des
//! présentations, lus avec le lexique du Lot 2 (sans signes ni préfixes).
//!
//! Le Lot 2b est ensuite passé en actif (migration 20261231669400) ; ces épreuves gardent le
//! mécanisme de l'ombre, qui sert aux lots suivants.

mod commun;

use serde_json::{json, Value};

struct Jeu {
    lexique_d_ombre: Value,
    cas: Vec<(String, Value)>,
}

fn jeu() -> Jeu {
    let v: Value =
        serde_json::from_str(&commun::donnees("le_lexique_en_ombre.json")).expect("jeu lisible");
    Jeu {
        lexique_d_ombre: v["lexique_d_ombre"].clone(),
        cas: v["cas"]
            .as_array()
            .expect("cas")
            .iter()
            .map(|c| (c["id"].as_str().unwrap().to_string(), c["entree"].clone()))
            .collect(),
    }
}

fn solve(entree: &Value) -> String {
    malica_sudoku::solve(&entree.to_string())
}

fn avec_l_ombre(entree: &Value, lexique: &Value) -> Value {
    let mut e = entree.clone();
    e["ombre"] = json!({ "decoupe_multiple": false, "lexique_des_lignes": lexique });
    e
}

fn lignes(o: &Value) -> Vec<Value> {
    o["lignes"]["instances"]
        .as_array()
        .cloned()
        .unwrap_or_default()
}

#[test]
fn la_sortie_active_ne_change_pas_d_un_octet() {
    let j = jeu();
    for (id, entree) in &j.cas {
        let sans = solve(entree);
        let avec = solve(&avec_l_ombre(entree, &j.lexique_d_ombre));
        // La passe d'ombre s'ajoute en dernier champ : tout ce qui précède est l'actif, à l'octet.
        let actif = &sans[..sans.len() - 1];
        assert!(avec.starts_with(actif), "{id} : la sortie active a changé");
        assert!(avec[actif.len()..].starts_with(",\"ombre\":"), "{id}");
        // Sans ombre demandée, aucun champ `ombre`.
        assert!(!sans.contains("\"ombre\""), "{id}");
    }
}

#[test]
fn l_ombre_est_la_piece_rejouee_avec_le_lexique_d_ombre() {
    let j = jeu();
    for (id, entree) in &j.cas {
        let avec: Value =
            serde_json::from_str(&solve(&avec_l_ombre(entree, &j.lexique_d_ombre))).unwrap();
        let mut promue = entree.clone();
        promue["pack"]["lexique_des_lignes"] = j.lexique_d_ombre.clone();
        let attendue: Value = serde_json::from_str(&solve(&promue)).unwrap();
        assert_eq!(avec["ombre"]["lexique_des_lignes"], attendue, "{id}");
    }
}

#[test]
fn en_ombre_un_taux_prefixe_se_lit_et_se_verifie() {
    let j = jeu();
    let entree = &j
        .cas
        .iter()
        .find(|c| c.0 == "L0-ticket-taux-prefixes")
        .unwrap()
        .1;
    let actif: Value = serde_json::from_str(&solve(entree)).unwrap();
    assert_eq!(actif["lignes"]["statut"], "prouve");
    assert!(lignes(&actif).iter().all(|l| l["taux"].is_null()));
    assert_eq!(actif["lignes"]["taux_par_base"], "non_evaluable");

    let o: Value = serde_json::from_str(&solve(&avec_l_ombre(entree, &j.lexique_d_ombre))).unwrap();
    let ombre = &o["ombre"]["lexique_des_lignes"];
    assert_eq!(ombre["issue"], actif["issue"]);
    assert!(lignes(ombre).iter().all(|l| !l["taux"].is_null()));
    // Chaque taux lu est confirmé par les bases imprimées au pied.
    assert_eq!(ombre["lignes"]["taux_par_base"], "verifiee");
    // Un taux préfixé n'est jamais pris pour une remise.
    assert!(lignes(ombre).iter().all(|l| l["remise"].is_null()));
}

#[test]
fn en_ombre_le_signe_entre_quantite_et_prix_n_est_plus_une_designation() {
    let j = jeu();
    let entree = &j
        .cas
        .iter()
        .find(|c| c.0 == "L0-ticket-designation-x")
        .unwrap()
        .1;
    let actif: Value = serde_json::from_str(&solve(entree)).unwrap();
    let designations = |o: &Value| -> Vec<Value> {
        lignes(o)
            .iter()
            .map(|l| l["designation"]["valeur"].clone())
            .collect()
    };
    assert!(designations(&actif).contains(&json!("x")));
    let o: Value = serde_json::from_str(&solve(&avec_l_ombre(entree, &j.lexique_d_ombre))).unwrap();
    let ombre = &o["ombre"]["lexique_des_lignes"];
    assert!(!designations(ombre).contains(&json!("x")));
    // Les cellules chiffrées ne bougent pas : seule la désignation fausse se tait.
    let cellules = |o: &Value| -> Vec<(Value, Value, Value)> {
        lignes(o)
            .iter()
            .map(|l| {
                (
                    l["quantite"]["valeur"].clone(),
                    l["prix"]["valeur"].clone(),
                    l["montant"]["valeur"].clone(),
                )
            })
            .collect()
    };
    assert_eq!(cellules(ombre), cellules(&actif));
    assert_eq!(ombre["issue"], actif["issue"]);
}

#[test]
fn un_signe_parmi_d_autres_mots_reste_dans_la_designation() {
    // « كابل كهربائي 2,5 × 3 مم » : une rangée arabe retournée, dont la désignation est entre la
    // quantité et le prix ; son « × » n'est pas le signe d'un produit.
    let tous: Vec<Value> =
        serde_json::from_str(&commun::donnees("des_silences_aux_preuves.json")).unwrap();
    let entree = tous.iter().find(|c| c["id"] == "algoria-054").unwrap()["entree"].clone();
    let j = jeu();
    let o: Value =
        serde_json::from_str(&solve(&avec_l_ombre(&entree, &j.lexique_d_ombre))).unwrap();
    let mut actif = o.clone();
    actif.as_object_mut().unwrap().remove("ombre");
    assert_eq!(o["ombre"]["lexique_des_lignes"], actif);
    assert!(lignes(&actif).iter().any(|l| l["designation"]["valeur"]
        .as_str()
        .is_some_and(|d| d.contains('×'))));
}

#[test]
fn un_lexique_actif_vide_d_operateurs_et_de_prefixes_ne_lit_rien_de_plus() {
    // Les deux genres vides (le lexique du Lot 2) : la pièce se lit comme au Lot 2.
    let j = jeu();
    let mut vide = j.lexique_d_ombre.clone();
    vide["operateurs_produit"] = json!([]);
    vide["prefixes_taux"] = json!([]);
    for (id, entree) in &j.cas {
        let mut e = entree.clone();
        e["pack"]["lexique_des_lignes"] = vide.clone();
        assert_eq!(solve(&e), solve(entree), "{id}");
    }
}
