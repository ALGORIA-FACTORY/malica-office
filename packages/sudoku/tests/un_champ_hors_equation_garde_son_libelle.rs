//! Un champ hors équation garde son libellé (15 décembre 2026).
//!
//! Dans la variante de grille où le TTC n'additionne pas le droit de timbre (M05 : TTC = HT +
//! TVA + FODEC), le timbre n'est relié à aucun autre champ : seuls ses montants admis le
//! contraignent. Sans libellé lu, il prenait tout jeton d'un montant admis, et la quantité
//! « 2 » d'un ticket, lue 2,000, se prouvait droit de timbre. Il ne prend désormais que ce
//! que son libellé ancre ; s'il n'ancre rien, le timbre n'est pas lu et la variante prouve le
//! reste sans lui. Les cas sont des pièces FICTIVES du banc des présentations (le pied remis
//! droit).

mod commun;

use serde::Deserialize;
use serde_json::Value;

#[derive(Deserialize)]
struct Cas {
    id: String,
    entree: Value,
}

#[derive(Deserialize)]
struct Jeu {
    cas: Vec<Cas>,
}

fn sortie(id: &str) -> Value {
    let jeu: Jeu = serde_json::from_str(&commun::donnees(
        "un_champ_hors_equation_garde_son_libelle.json",
    ))
    .expect("jeu lisible");
    let e = jeu
        .cas
        .into_iter()
        .find(|c| c.id == id)
        .unwrap_or_else(|| panic!("{id} absent"))
        .entree;
    serde_json::from_str(&malica_sudoku::solve(&e.to_string())).unwrap()
}

#[test]
fn une_quantite_ne_se_prouve_pas_droit_de_timbre() {
    let o = sortie("ticket-sans-timbre");
    let timbre = &o["champs"]["droit_timbre"];
    assert_eq!(timbre["statut"], "absent", "{timbre}");
    assert!(timbre["valeur"].is_null(), "{timbre}");
    // le reste se prouve sans lui : HT + TVA = TTC
    assert_eq!(o["issue"], "prouvee");
    assert_eq!(o["champs"]["total_ht"]["valeur"], "762346");
    assert_eq!(o["champs"]["total_ttc"]["valeur"], "850090");
}

#[test]
fn un_timbre_sous_son_libelle_se_prouve() {
    let o = sortie("ticket-timbre-libelle");
    assert_eq!(o["issue"], "prouvee");
    assert_eq!(o["champs"]["droit_timbre"]["valeur"], "1000");
    assert_eq!(o["champs"]["droit_timbre"]["statut"], "prouve");
    assert_eq!(o["champs"]["total_ttc"]["valeur"], "850090");
}
