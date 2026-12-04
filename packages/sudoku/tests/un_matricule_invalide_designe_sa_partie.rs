//! Un matricule INVALIDE (la forme du pack sans son motif : « 0812446/E/M/000 », E n'est pas
//! un code TVA) ne se prouve jamais ; il se rend « à vérifier », et il désigne le bloc de sa
//! partie, où le nom se cherche. Banc du 4 décembre 2026, jeu du dirigeant : 66 noms de
//! fournisseurs muets faute de leur bloc. Les entrées sont celles du banc
//! (`banc-sans-ia.ts --entrees`, sens déclaré), sur des pièces fictives.

use serde_json::Value;

fn entree(id: &str) -> Value {
    let tous: Vec<Value> = serde_json::from_str(include_str!(
        "donnees/un_matricule_invalide_designe_sa_partie.json"
    ))
    .expect("jeu lisible");
    tous.into_iter()
        .find(|c| c["id"] == id)
        .unwrap_or_else(|| panic!("{id} absent du jeu"))["entree"]
        .clone()
}

fn emetteur(e: &Value) -> Value {
    let o: Value = serde_json::from_str(&malica_sudoku::solve(&e.to_string())).expect("sortie");
    o["parties"]["emetteur"].clone()
}

#[test]
fn le_matricule_invalide_se_rend_a_verifier_et_designe_le_nom() {
    let e = emetteur(&entree("dirigeant-100/A-05"));
    assert_eq!(e["matricule"]["valeur"], "0812446/E/M/000");
    assert_eq!(e["matricule"]["statut"], "signale");
    assert_eq!(e["nom"]["valeur"], "IMPRIMERIE ESSALEM SARL");
}

#[test]
fn un_nom_mal_lu_sous_un_matricule_invalide_reste_signale() {
    // « TRANPPORT » pour « TRANSPORT » : sans la caution d'un matricule valide, le nom
    // n'est affirmé que lu avec assurance.
    let e = emetteur(&entree("dirigeant-100/C-10"));
    assert_eq!(e["matricule"]["statut"], "signale");
    assert_ne!(e["nom"]["statut"], "conforme");
    assert_ne!(e["nom"]["statut"], "prouve");
}

#[test]
fn sans_la_forme_du_pack_rien_ne_change() {
    let mut x = entree("dirigeant-100/A-05");
    x["pack"]["apparences"] = serde_json::json!({});
    let e = emetteur(&x);
    assert!(e["matricule"].is_null(), "{e}");
    assert!(e["nom"].is_null(), "{e}");
}

#[test]
fn un_matricule_valide_garde_sa_preuve() {
    let e = emetteur(&entree("dirigeant-100/A-01"));
    assert_eq!(e["matricule"]["statut"], "prouve");
    assert_eq!(e["nom"]["valeur"], "TECHNOPRO INFORMATIQUE SARL");
}
