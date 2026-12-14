//! Le lexique des lignes d'articles vient du pack (Lot 2, 14 décembre 2026).
//!
//! Le motif du pourcentage, sa marque, les annotations entre parenthèses, les mots d'une lettre
//! et les formes d'équation d'une ligne sont des données du référentiel
//! (`ref.lexique_des_lignes`, clé `formes` de la preuve `lignes`). Le moteur n'en garde aucune
//! valeur de repli : sans lexique, il n'évalue pas la preuve des lignes, et il le dit.

mod commun;

use serde_json::{json, Value};

fn jeu(fichier: &str, id: &str) -> Value {
    let tous: Vec<Value> = serde_json::from_str(&commun::donnees(fichier)).expect("jeu lisible");
    tous.into_iter()
        .find(|c| c["id"] == id)
        .unwrap_or_else(|| panic!("{id} absent de {fichier}"))["entree"]
        .clone()
}

fn resoudre(entree: &Value) -> Value {
    serde_json::from_str(&malica_sudoku::solve(&entree.to_string())).expect("sortie lisible")
}

/// La preuve `lignes` de la grille (L01).
fn op_lignes(entree: &mut Value) -> &mut Value {
    entree["grille"]["preuves"]
        .as_array_mut()
        .expect("preuves")
        .iter_mut()
        .map(|p| &mut p["expression"])
        .find(|e| e["op"] == "lignes")
        .expect("une preuve des lignes")
}

fn code_lignes(entree: &Value) -> String {
    entree["grille"]["preuves"]
        .as_array()
        .expect("preuves")
        .iter()
        .find(|p| p["expression"]["op"] == "lignes")
        .expect("une preuve des lignes")["code"]
        .as_str()
        .expect("code")
        .to_string()
}

/// Une pièce dont le pourcentage d'une ligne décide de la preuve.
fn piece_au_pourcentage() -> Value {
    jeu("des_silences_aux_preuves.json", "synthetique-087")
}

#[test]
fn le_lexique_du_pack_est_celui_que_le_moteur_applique() {
    let entree = piece_au_pourcentage();
    assert_eq!(
        entree["pack"]["lexique_des_lignes"],
        commun::lexique_des_lignes()
    );
    assert_eq!(resoudre(&entree)["issue"], "prouvee");

    // Le même lexique, dans un autre ordre : un ensemble, la décision ne bouge pas.
    let mut range = entree.clone();
    range["pack"]["lexique_des_lignes"]["mots_d_une_lettre"] =
        json!(["d", "l", "x", "y", "à", "a"]);
    assert_eq!(resoudre(&range), resoudre(&entree));

    // Un motif qui ne reconnaît plus le pourcentage : la pièce ne se prouve plus. Le moteur
    // lit bien le motif du pack, pas un motif à lui.
    let mut sans_motif = entree.clone();
    sans_motif["pack"]["lexique_des_lignes"]["motif_pourcentage"] = json!("^jamais$");
    assert_ne!(resoudre(&sans_motif)["issue"], "prouvee");
}

#[test]
fn la_marque_du_pourcentage_vient_du_pack() {
    let entree = jeu("zero_faux_du_banc.json", "dirigeant-100_A_07");
    assert_eq!(resoudre(&entree)["lignes"]["statut"], "prouve");
    let mut sans_marque = entree.clone();
    sans_marque["pack"]["lexique_des_lignes"]["marques_pourcentage"] = json!([]);
    assert_eq!(resoudre(&sans_marque)["lignes"]["statut"], "signale");
}

#[test]
fn sans_lexique_les_lignes_ne_sont_pas_evaluees_et_le_disent() {
    let entree = piece_au_pourcentage();
    let code = code_lignes(&entree);
    let cas = [
        ("lexique_absent", None),
        (
            "lexique_incomplet",
            Some({
                let mut l = commun::lexique_des_lignes();
                l.as_object_mut().unwrap().remove("motif_pourcentage");
                l
            }),
        ),
        (
            "lexique_illisible",
            Some({
                let mut l = commun::lexique_des_lignes();
                l["motif_pourcentage"] = json!("(");
                l
            }),
        ),
    ];
    for (pourquoi, lexique) in cas {
        let mut e = entree.clone();
        match lexique {
            Some(l) => e["pack"]["lexique_des_lignes"] = l,
            None => {
                e["pack"]
                    .as_object_mut()
                    .unwrap()
                    .remove("lexique_des_lignes");
            }
        }
        let o = resoudre(&e);
        assert_eq!(o["lignes"]["statut"], "absent", "{pourquoi}");
        assert_eq!(o["lignes"]["pourquoi"], pourquoi);
        assert_eq!(o["preuves"][&code], "non_evaluable", "{pourquoi}");
        assert_ne!(
            o["issue"], "prouvee",
            "{pourquoi} : rien ne se prouve sans lexique"
        );
    }
}

#[test]
fn les_formes_d_une_ligne_sont_exigees_et_connues() {
    let entree = piece_au_pourcentage();
    let code = code_lignes(&entree);
    let formes_mal_dites = [
        None,
        Some(json!([])),
        Some(json!(["produit_remise"])),
        Some(json!(["produit", "inconnue"])),
        Some(json!(["produit", 3])),
        Some(json!("produit")),
    ];
    for formes in formes_mal_dites {
        let mut e = entree.clone();
        let op = op_lignes(&mut e).as_object_mut().unwrap();
        match &formes {
            Some(f) => {
                op.insert("formes".into(), f.clone());
            }
            None => {
                op.remove("formes");
            }
        }
        let o = resoudre(&e);
        assert_eq!(o["preuves"][&code], "non_evaluable", "formes {formes:?}");
        assert!(
            o.get("lignes").is_none_or(|l| l.is_null()),
            "formes {formes:?} : {}",
            o["lignes"]
        );
    }
}
