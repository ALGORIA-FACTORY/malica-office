//! Les rangées candidates, en ombre (Lot 4, 14 décembre 2026).
//!
//! Un reçu imprime un article sur deux lignes : « Classeur dos 8cm      22,413 » puis
//! « 1 × 22,413 T7% » en retrait dessous. Aucune des deux rangées ne ferme seule
//! q × p = m. Avec `ombre.rangees_candidates`, le moteur rejoue la pièce où une rangée sans
//! ligne se rattache à sa voisine immédiate, et rend cette sortie à part. La sortie active
//! ne change pas d'un octet. Les cas sont des pièces FICTIVES du banc des présentations.

mod commun;

use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Deserialize)]
struct Cas {
    id: String,
    entree: Value,
}

#[derive(Deserialize)]
struct Jeu {
    cas: Vec<Cas>,
}

fn jeu() -> Jeu {
    serde_json::from_str(&commun::donnees("les_rangees_candidates_en_ombre.json"))
        .expect("jeu lisible")
}

fn cas(id: &str) -> Value {
    jeu()
        .cas
        .into_iter()
        .find(|c| c.id == id)
        .unwrap_or_else(|| panic!("{id} absent"))
        .entree
}

fn solve(entree: &Value) -> String {
    malica_sudoku::solve(&entree.to_string())
}

fn en_ombre(entree: &Value) -> Value {
    let mut e = entree.clone();
    e["ombre"] = json!({ "decoupe_multiple": false, "rangees_candidates": true });
    e
}

fn lignes(o: &Value) -> Vec<Value> {
    o["lignes"]["instances"]
        .as_array()
        .cloned()
        .unwrap_or_default()
}

fn ordinaux(cellule: &Value) -> Vec<u64> {
    cellule["refs"]
        .as_array()
        .map(|a| a.iter().map(|r| r["ordinal"].as_u64().unwrap()).collect())
        .unwrap_or_default()
}

#[test]
fn la_sortie_active_ne_change_pas_d_un_octet() {
    for c in jeu().cas {
        let actif = solve(&c.entree);
        let avec = solve(&en_ombre(&c.entree));
        let prefixe = &actif[..actif.len() - 1];
        assert!(avec.starts_with(prefixe), "{}", c.id);
        assert!(avec[prefixe.len()..].starts_with(",\"ombre\":"), "{}", c.id);
        let o: Value = serde_json::from_str(&avec).unwrap();
        assert!(o["ombre"]["rangees_candidates"].is_object(), "{}", c.id);
    }
}

#[test]
fn sans_l_interrupteur_rien_n_est_rejoue() {
    for c in jeu().cas {
        let o: Value = serde_json::from_str(&solve(&c.entree)).unwrap();
        assert!(o["ombre"]["rangees_candidates"].is_null(), "{}", c.id);
    }
}

#[test]
fn en_ombre_le_recu_sur_deux_lignes_se_lit() {
    let e = cas("L4-recu-r4");
    let actif: Value = serde_json::from_str(&solve(&e)).unwrap();
    assert!(lignes(&actif).is_empty(), "l'actif ne lit aucune ligne");
    let o: Value = serde_json::from_str(&solve(&en_ombre(&e))).unwrap();
    let s = &o["ombre"]["rangees_candidates"];
    assert_eq!(s["lignes"]["statut"], "prouve");
    let instances = lignes(s);
    let designations: Vec<&str> = instances
        .iter()
        .map(|l| l["designation"]["valeur"].as_str().unwrap_or(""))
        .collect();
    assert_eq!(
        designations,
        ["Classeur dos 8cm", "Cable HDMI 2m", "Clavier AZERTY"]
    );
    // q, p et m : trois jetons distincts, jamais un de la désignation
    for l in &instances {
        let (q, p, m) = (
            ordinaux(&l["quantite"]),
            ordinaux(&l["prix"]),
            ordinaux(&l["montant"]),
        );
        let d = ordinaux(&l["designation"]);
        for a in [&q, &p, &m] {
            assert_eq!(a.len(), 1);
            assert!(!d.contains(&a[0]));
        }
        assert!(q[0] != p[0] && p[0] != m[0] && q[0] != m[0]);
    }
}

#[test]
fn en_ombre_la_designation_s_arrete_a_l_ecart_de_colonne() {
    // « Vis 6 x 40 » : des chiffres et un signe dans la désignation, puis le montant loin à
    // droite ; la quantité et le prix en retrait dessous
    let o: Value = serde_json::from_str(&solve(&en_ombre(&cas("L4-recu-piege")))).unwrap();
    let s = &o["ombre"]["rangees_candidates"];
    assert_eq!(s["lignes"]["statut"], "prouve");
    let premiere = &lignes(s)[0];
    assert_eq!(premiere["designation"]["valeur"], "Vis 6 x 40");
    assert_eq!(premiere["quantite"]["valeur"], "6000");
}
