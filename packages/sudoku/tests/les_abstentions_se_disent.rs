//! Lot 1 (14 décembre 2026) : une pièce non prouvée dit pourquoi, en un genre fermé, et des
//! lignes non prouvées disent pourquoi. Une trace : aucune décision n'en dépend. Les entrées
//! sont celles du banc sans IA, sur des pièces fictives (`zero_faux_du_banc.json`).

use serde_json::Value;

const GENRES: [&str; 5] = [
    "ambigu",
    "refuse_par_une_garde",
    "insuffisant",
    "conflit",
    "hors_budget",
];

fn sorties() -> Vec<(String, Value)> {
    let cas: Vec<Value> =
        serde_json::from_str(include_str!("donnees/zero_faux_du_banc.json")).expect("jeu lisible");
    cas.into_iter()
        .map(|c| {
            let o = serde_json::from_str(&malica_sudoku::solve(&c["entree"].to_string()))
                .expect("sortie lisible");
            (c["id"].as_str().unwrap_or("?").to_string(), o)
        })
        .collect()
}

/// Prouvée : pas d'abstention. Sinon une abstention, d'un genre fermé, avec ce qui le fonde.
#[test]
fn chaque_piece_non_prouvee_dit_son_genre() {
    let tout = sorties();
    assert!(!tout.is_empty());
    for (id, o) in &tout {
        let issue = o["issue"].as_str().expect("issue");
        let a = &o["abstention"];
        if issue == "prouvee" {
            assert!(a.is_null(), "{id} : prouvée avec une abstention");
            continue;
        }
        let genre = a["genre"]
            .as_str()
            .unwrap_or_else(|| panic!("{id} : {issue} sans genre"));
        assert!(GENRES.contains(&genre), "{id} : genre inconnu {genre}");
        match genre {
            "ambigu" => assert_eq!(issue, "ambigue", "{id}"),
            "refuse_par_une_garde" => assert!(a["garde"].is_string(), "{id} : garde absente"),
            "conflit" => {
                let c = a["contradiction"].as_array().expect("contradiction");
                assert!(!c.is_empty(), "{id} : conflit sans contradiction");
                assert!(a["au_bout"].is_boolean(), "{id}");
            }
            "hors_budget" => assert!(a["budget"].is_string(), "{id} : budget absent"),
            _ => {}
        }
        if issue == "ambigue" {
            assert_eq!(genre, "ambigu", "{id}");
        }
    }
}

/// Des lignes non prouvées disent pourquoi ; prouvées, elles disent si leurs appuis sont
/// disjoints.
#[test]
fn des_lignes_non_prouvees_disent_pourquoi() {
    for (id, o) in sorties() {
        let l = &o["lignes"];
        if l.is_null() {
            continue;
        }
        match l["statut"].as_str() {
            Some("prouve") => {
                assert!(l["appuis_disjoints"].is_boolean(), "{id} : appuis non dits");
                assert!(l["pourquoi"].is_null(), "{id}");
            }
            Some(_) => assert!(l["pourquoi"].is_string(), "{id} : lignes sans pourquoi"),
            None => panic!("{id} : lignes sans statut"),
        }
    }
}
