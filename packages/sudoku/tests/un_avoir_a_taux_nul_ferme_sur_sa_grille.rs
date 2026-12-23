//! Un avoir à TVA 0 % ferme sur la grille de l'avoir, qui n'a pas de groupe par taux.
//!
//! Pilote, 23 décembre 2026 : un avoir à l'export se lit, en production, sur la grille `avoir`
//! (son titre la désigne). Sa preuve de taux (`taux`, barème `tva`) ne connaissait que les taux
//! non nuls du barème : la TVA imprimée « 0,00 » la contredisait, et la pièce ne fermait jamais.
//! Le pack déclare des taux nuls pour ce barème (`taux_nuls`) : la preuve les admet quand un
//! « 0 % » est écrit sur la pièce, et seulement alors. Réplique fictive : la géométrie est celle
//! de la pièce, aucun nom, montant ni numéro n'en vient.

mod commun;

use commun::jeux;
use serde_json::{json, Value};

/// (ordinal, texte, x0, y0, x1, y1, montant en millimes ou -1 sans montant)
#[rustfmt::skip]
const JETONS: &[(u32, &str, f64, f64, f64, f64, i64)] = &[
    (0, "Avoir", 0.0858, 0.1096, 0.2122, 0.1585, -1),
    (1, "Total", 0.5431, 0.5428, 0.5783, 0.5558, -1),
    (2, "HT", 0.5825, 0.5428, 0.6035, 0.5558, -1),
    (3, "480,00", 0.8616, 0.5428, 0.9148, 0.5558, 480000),
    (4, "TVA", 0.5431, 0.5678, 0.5724, 0.5807, -1),
    (5, "0", 0.5766, 0.5678, 0.5864, 0.5807, -1),
    (6, "%", 0.5907, 0.5678, 0.6030, 0.5807, -1),
    (7, "0,00", 0.8812, 0.5678, 0.9148, 0.5807, 0),
    (8, "Total", 0.5431, 0.6035, 0.5916, 0.6208, -1),
    (9, "TTC", 0.5966, 0.6035, 0.6313, 0.6208, -1),
    (10, "480,00", 0.7961, 0.6035, 0.8696, 0.6208, 480000),
];

fn jetons(sans: &[u32]) -> Vec<Value> {
    JETONS
        .iter()
        .filter(|j| !sans.contains(&j.0))
        .map(|&(ordinal, texte, x0, y0, x1, y1, montant)| {
            let montants: Vec<Value> = if montant >= 0 {
                vec![json!({"v": montant, "forte": true})]
            } else {
                Vec::new()
            };
            json!({"page": 1, "ordinal": ordinal, "texte": texte, "x0": x0, "y0": y0,
                   "x1": x1, "y1": y1, "montants": montants, "date": null})
        })
        .collect()
}

/// Les totaux de la grille de l'avoir et ses deux preuves de montants, telles que la base les
/// livre (migration 20261205091100) ; le pack est celui de la base.
fn grille_de_l_avoir() -> (Value, Value) {
    let (facture, pack) = jeux::en_base();
    let champ = |code: &str| {
        facture["champs"]
            .as_array()
            .unwrap()
            .iter()
            .find(|c| c["code"] == code)
            .cloned()
            .unwrap()
    };
    let mut tva = champ("total_ht");
    tva["code"] = json!("montant_tva");
    tva["reperes_fr"] = json!(["TVA"]);
    tva["reperes_ar"] = json!([]);
    let grille = json!({
        "code": "avoir",
        "titres": ["Avoir"],
        "champs": [champ("total_ht"), tva, champ("total_ttc")],
        "preuves": [
            {"code": "P03", "statut": "defaut_a_valider", "variante": null, "partielle": false,
             "expression": {"op": "somme", "total": "total_ttc",
                            "parties": ["total_ht", "montant_tva"]}},
            {"code": "P03b", "statut": "defaut_a_valider", "variante": null, "partielle": false,
             "expression": {"op": "taux", "base": "total_ht", "bareme": "tva",
                            "montant": "montant_tva"}}
        ]
    });
    (grille, pack)
}

fn lire(jetons: Vec<Value>) -> Value {
    let (g, p) = grille_de_l_avoir();
    let e = json!({"jetons": jetons, "grille": g, "pack": p, "texte_exact": true});
    serde_json::from_str(&malica_sudoku::solve(&e.to_string())).unwrap()
}

#[test]
fn l_avoir_a_zero_pour_cent_ecrit_ferme() {
    let o = lire(jetons(&[]));
    assert_eq!(o["issue"], "prouvee", "{o}");
    assert_eq!(o["champs"]["montant_tva"]["valeur"], "0", "{o}");
    assert_eq!(o["champs"]["total_ht"]["valeur"], "480000", "{o}");
}

#[test]
fn sans_zero_pour_cent_ecrit_la_tva_nulle_ne_ferme_pas() {
    let o = lire(jetons(&[5, 6]));
    assert_ne!(o["issue"], "prouvee", "{o}");
}
