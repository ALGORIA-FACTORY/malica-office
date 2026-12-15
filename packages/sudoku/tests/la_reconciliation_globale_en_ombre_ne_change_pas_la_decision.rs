//! La réconciliation globale, en ombre (Lot 6, 15 décembre 2026).
//!
//! Des lignes lues et justes attendent un total prouvé : le pied, pivoté, ne se résout pas
//! (chaque libellé est au bout d'une rangée, son montant au début de la suivante). Avec
//! `ombre.reconciliation_globale`, le moteur rejoue la pièce avec la somme des lignes pour
//! total HT ; le TTC et ce qui y entre ne sont fixés que par les équations du pied, à une seule
//! solution. La pièce rejouée n'est rendue que si elle se prouve toute. La sortie active ne
//! change pas d'un octet. Les cas sont des pièces FICTIVES du banc des présentations.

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
    serde_json::from_str(&commun::donnees("la_reconciliation_globale_en_ombre.json"))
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

/// Le plafond de la recherche relâchée posé en base (`lecture.plafond_recherche_relachee`).
const PLAFOND: u64 = 20;

fn en_ombre(entree: &Value) -> Value {
    let mut e = entree.clone();
    e["ombre"] = json!({ "reconciliation_globale": true });
    e["plafond_recherche_relachee"] = json!(PLAFOND);
    e
}

fn sortie(e: &Value) -> Value {
    serde_json::from_str(&solve(e)).unwrap()
}

fn somme_des_lignes(o: &Value) -> i64 {
    o["lignes"]["instances"]
        .as_array()
        .unwrap()
        .iter()
        .map(|l| {
            l["montant"]["valeur"]
                .as_str()
                .unwrap()
                .parse::<i64>()
                .unwrap()
        })
        .sum()
}

#[test]
fn la_sortie_active_ne_change_pas_d_un_octet() {
    for c in jeu().cas {
        let actif = solve(&c.entree);
        let avec = solve(&en_ombre(&c.entree));
        if avec == actif {
            continue; // rien à rejouer, ou rien qui se prouve : pas de champ `ombre`
        }
        let prefixe = &actif[..actif.len() - 1];
        assert!(avec.starts_with(prefixe), "{}", c.id);
        assert!(avec[prefixe.len()..].starts_with(",\"ombre\":"), "{}", c.id);
    }
}

#[test]
fn l_actif_attend_un_total_prouve() {
    for c in jeu().cas {
        let o = sortie(&c.entree);
        assert_eq!(o["issue"], "aucune", "{}", c.id);
        assert_eq!(o["lignes"]["statut"], "signale", "{}", c.id);
        assert_eq!(
            o["lignes"]["pourquoi"], "attend_un_total_prouve",
            "{}",
            c.id
        );
    }
}

#[test]
fn en_ombre_la_somme_des_lignes_ferme_le_pied() {
    let e = cas("L6-pied-pivote");
    let o = sortie(&en_ombre(&e));
    let s = &o["ombre"]["reconciliation_globale"];
    assert_eq!(s["issue"], "prouvee");
    assert_eq!(s["lignes"]["statut"], "prouve");
    let ch = &s["champs"];
    // la somme des lignes est le total HT ; le pied ferme : HT + TVA + timbre = TTC
    assert_eq!(somme_des_lignes(s), 828_784);
    assert_eq!(ch["total_ht"]["valeur"], "828784");
    assert_eq!(ch["droit_timbre"]["valeur"], "1000");
    assert_eq!(ch["total_ttc"]["valeur"], "987253");
    // les lignes de l'actif sont celles de l'ombre
    assert_eq!(somme_des_lignes(&o), 828_784);
}

#[test]
fn un_ttc_qui_ne_ferme_pas_ne_rend_rien() {
    // le TTC lu vaut 5 millimes de trop : HT + TVA + timbre ne le redonne plus
    let e = cas("L6-pied-pivote-ttc-ne-ferme-pas");
    assert_eq!(solve(&en_ombre(&e)), solve(&e));
}

#[test]
fn un_champ_hors_des_equations_du_ht_garde_son_libelle() {
    // la variante où le timbre n'entre pas dans le TTC : rien ne le relie aux lignes, il ne
    // prend que ce que son libellé ancre — ici rien (la quantité « 2 » se lirait 2,000)
    let o = sortie(&en_ombre(&cas("L6-timbre-hors-equation")));
    let s = &o["ombre"]["reconciliation_globale"];
    assert!(
        s.is_null() || s["champs"]["droit_timbre"]["valeur"].is_null(),
        "aucun timbre ne se prouve sans son libellé"
    );
}

#[test]
fn sans_plafond_la_passe_s_abstient() {
    // aucune valeur de repli : sans `plafond_recherche_relachee`, rien ne se rejoue
    for c in jeu().cas {
        let mut e = en_ombre(&c.entree);
        e.as_object_mut()
            .unwrap()
            .remove("plafond_recherche_relachee");
        let o = sortie(&e);
        assert!(o["ombre"]["reconciliation_globale"].is_null(), "{}", c.id);
    }
}

#[test]
fn un_pied_plus_large_que_le_plafond_ne_se_rejoue_pas() {
    for c in jeu().cas {
        let mut e = en_ombre(&c.entree);
        e["plafond_recherche_relachee"] = json!(1);
        let o = sortie(&e);
        assert!(o["ombre"]["reconciliation_globale"].is_null(), "{}", c.id);
    }
}
