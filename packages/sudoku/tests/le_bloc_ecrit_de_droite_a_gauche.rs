//! Le nom d'un émetteur arabe, en tête d'un bloc aligné à DROITE : nom, adresse, puis
//! « المعرف الجبائي : matricule ». Banc sans IA du 3 décembre 2026, sens déclaré, sur des
//! pièces fictives du jeu d'ALGORIA ; les entrées sont celles du banc
//! (`banc-sans-ia.ts --entrees --sens-declare`).

use serde_json::Value;

fn entree(id: &str) -> Value {
    let tous: Vec<Value> = serde_json::from_str(include_str!(
        "donnees/le_bloc_ecrit_de_droite_a_gauche.json"
    ))
    .expect("jeu lisible");
    tous.into_iter()
        .find(|c| c["id"] == id)
        .unwrap_or_else(|| panic!("{id} absent du jeu"))["entree"]
        .clone()
}

fn nom_de_l_emetteur(id: &str) -> Value {
    let o: Value = serde_json::from_str(&malica_sudoku::solve(&entree(id).to_string()))
        .expect("sortie lisible");
    o["parties"]["emetteur"]["nom"].clone()
}

#[test]
fn le_nom_en_tete_d_un_bloc_arabe_se_lit_dans_son_ordre() {
    for (id, attendu) in [
        ("algoria-052", "قصارين للنقل"),
        ("algoria-063", "سيدمارة للبلاستيك"),
    ] {
        let n = nom_de_l_emetteur(id);
        assert_eq!(n["valeur"], attendu, "{id} : {n}");
        // l'OCR arabe ne dit pas la confiance de chaque caractère : le nom n'est pas
        // affirmé, il est rendu à VÉRIFIER
        assert_eq!(n["statut"], "signale", "{id} : {n}");
    }
}

#[test]
fn sans_adresse_lisible_sous_le_nom_rien_n_est_rendu() {
    // algoria-051 : la ligne sous le nom est lue « 8 », sans mot : la structure ne prouve rien
    assert!(nom_de_l_emetteur("algoria-051").is_null());
}

#[test]
fn un_libelle_colle_au_nom_n_est_pas_un_nom() {
    // algoria-109, une vente : le bloc aligné à droite du client commence par
    // « الحريفمجمع مدران للتوزيع », son libellé « الحريف » collé à son nom par l'OCR
    let o: Value = serde_json::from_str(&malica_sudoku::solve(&entree("algoria-109").to_string()))
        .expect("sortie lisible");
    assert!(
        o["champs"]["nom_client"]["valeur"].is_null(),
        "{}",
        o["champs"]["nom_client"]
    );
}
