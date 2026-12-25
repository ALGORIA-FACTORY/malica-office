//! La découpe multiple des jetons collés, en ombre (Lot 3, 14 décembre 2026).
//!
//! Un reçu imprime « 7x25,061T7% » d'un seul tenant : l'adaptateur en donne les morceaux
//! (`segments` : « 7 » | « x » | « 25,061 » | « T7% »), chacun lu par le lecteur de
//! production. Avec `ombre.decoupe_multiple`, le moteur rejoue la pièce où chaque jeton
//! collé est remplacé par ses morceaux, et rend cette sortie à part, avec la trace de chaque
//! morceau. La sortie active ne change pas d'un octet. Les cas sont des pièces FICTIVES du
//! banc des présentations.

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
    serde_json::from_str(&commun::donnees("la_decoupe_multiple_en_ombre.json"))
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
    e["ombre"] = json!({ "decoupe_multiple": true });
    e
}

fn lignes(o: &Value) -> Vec<Value> {
    o["lignes"]["instances"]
        .as_array()
        .cloned()
        .unwrap_or_default()
}

/// Les citations d'une cellule : (ordinal, segment).
fn refs(cellule: &Value) -> Vec<(u64, Option<u64>)> {
    cellule["refs"]
        .as_array()
        .map(|a| {
            a.iter()
                .map(|r| (r["ordinal"].as_u64().unwrap(), r["segment"].as_u64()))
                .collect()
        })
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
        // sans morceaux, la découpe ne rejoue rien et la sortie est l'active
        let mut sans = c.entree.clone();
        for j in sans["jetons"].as_array_mut().unwrap() {
            j.as_object_mut().unwrap().remove("segments");
        }
        assert_eq!(solve(&en_ombre(&sans)), solve(&sans), "{}", c.id);
    }
}

#[test]
fn en_ombre_le_recu_colle_se_lit_et_chaque_morceau_est_trace() {
    let e = cas("L3-recu-colle");
    let actif: Value = serde_json::from_str(&solve(&e)).unwrap();
    let o: Value = serde_json::from_str(&solve(&en_ombre(&e))).unwrap();
    let d = &o["ombre"]["decoupe_multiple"];
    let ombre = &d["sortie"];
    // La décision du pied ne bouge pas : un morceau n'est jamais candidat à un champ du pied
    // (sans cette règle, le « 2 » d'une quantité devenait un droit de timbre prouvé). Le pied
    // de cet appel (le TTC hors timbre) se prouve sans timbre, qu'aucun libellé n'ancre
    // (15 décembre 2026) : les lignes que la découpe lit s'y prouvent.
    assert_eq!(ombre["issue"], actif["issue"]);
    assert_eq!(ombre["champs"], actif["champs"]);
    assert_eq!(actif["champs"]["droit_timbre"]["statut"], "absent");
    assert_eq!(actif["lignes"]["statut"], "absent");
    assert_eq!(ombre["lignes"]["statut"], "prouve");
    let traces: Vec<(u64, u64)> = d["segments"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| {
            (
                s["ordinal"].as_u64().unwrap(),
                s["segment"].as_u64().unwrap(),
            )
        })
        .collect();
    let lues = lignes(ombre);
    let valeurs: Vec<[&str; 3]> = lues
        .iter()
        .map(|l| {
            [
                l["quantite"]["valeur"].as_str().unwrap(),
                l["prix"]["valeur"].as_str().unwrap(),
                l["montant"]["valeur"].as_str().unwrap(),
            ]
        })
        .collect();
    assert_eq!(
        valeurs,
        [
            ["7000", "25061", "175427"],
            ["2000", "12715", "25430"],
            ["7000", "4434", "31038"],
            ["4000", "8264", "33056"],
            ["6000", "23780", "142680"],
        ]
    );
    for l in &lues {
        let (q, p, m) = (refs(&l["quantite"]), refs(&l["prix"]), refs(&l["montant"]));
        // la quantité et le prix sont des morceaux tracés d'un même jeton collé
        for (ordinal, segment) in q.iter().chain(&p) {
            let s = segment.expect("un morceau");
            assert!(
                traces.contains(&(*ordinal, s)),
                "morceau {ordinal}:{s} non tracé"
            );
        }
        assert_eq!(q[0].0, p[0].0);
        // le montant est un autre jeton, lu entier : l'appui indépendant de la ligne
        assert!(m.iter().all(|(o, s)| s.is_none() && *o != q[0].0));
        assert!(!l["taux"].is_null());
    }
}

#[test]
fn le_montant_n_est_jamais_un_morceau_du_jeton_de_sa_quantite() {
    // Le montant de chaque ligne recollé au jeton de sa quantité et de son prix : la ligne
    // ne tient plus que par un seul jeton lu, elle ne se prouve pas.
    let mut e = cas("L3-recu-colle");
    let o: Value = serde_json::from_str(&solve(&en_ombre(&e))).unwrap();
    let montants: Vec<u64> = lignes(&o["ombre"]["decoupe_multiple"]["sortie"])
        .iter()
        .map(|l| refs(&l["montant"])[0].0)
        .collect();
    let quantites: Vec<u64> = lignes(&o["ombre"]["decoupe_multiple"]["sortie"])
        .iter()
        .map(|l| refs(&l["quantite"])[0].0)
        .collect();
    let jetons = e["jetons"].as_array_mut().unwrap();
    for (&q, &m) in quantites.iter().zip(&montants) {
        let jm = jetons
            .iter()
            .find(|j| j["ordinal"].as_u64() == Some(m))
            .unwrap()
            .clone();
        let jq = jetons
            .iter_mut()
            .find(|j| j["ordinal"].as_u64() == Some(q))
            .unwrap();
        let n = jq["texte"].as_str().unwrap().chars().count();
        let tm = jm["texte"].as_str().unwrap().to_string();
        let segments = jq["segments"].as_array_mut().unwrap();
        segments.push(json!({ "debut": n, "fin": n + 1, "texte": "x", "montants": [] }));
        segments.push(json!({
            "debut": n + 1, "fin": n + 1 + tm.chars().count(),
            "texte": tm, "montants": jm["montants"],
        }));
    }
    jetons.retain(|j| !montants.contains(&j["ordinal"].as_u64().unwrap()));
    let o: Value = serde_json::from_str(&solve(&en_ombre(&e))).unwrap();
    let ombre = &o["ombre"]["decoupe_multiple"]["sortie"];
    for l in lignes(ombre) {
        let q = refs(&l["quantite"]);
        assert!(refs(&l["montant"]).iter().all(|(o, _)| *o != q[0].0));
    }
    assert_ne!(ombre["lignes"]["statut"], "prouve");
}

#[test]
fn une_designation_collee_garde_son_ecriture() {
    let e = cas("L3-designation-collee");
    let o: Value = serde_json::from_str(&solve(&en_ombre(&e))).unwrap();
    let ombre = &o["ombre"]["decoupe_multiple"]["sortie"];
    let designations: Vec<String> = lignes(ombre)
        .iter()
        .filter_map(|l| l["designation"]["valeur"].as_str().map(String::from))
        .collect();
    assert!(
        designations.iter().any(|d| d.contains("6x40")),
        "{designations:?}"
    );
    assert!(designations.iter().all(|d| !d.contains("6 x 40")));
}

/// Banc des mutations collées (MC-39-17) : « 10x5,860T19% » lu « 1 0x5,860I19% ». La
/// quantité coupée se lit 1, et le prix ne se lisait plus : la lecture du milieu le
/// déduisait du montant (58,600 ÷ 1) et l'ombre prouvait une ligne fausse. Une ligne
/// d'ombre ne reste prouvée que si toutes ses cellules sont lues : ici elle est signalée,
/// avec sa raison, et l'actif ne change pas.
#[test]
fn en_ombre_une_cellule_deduite_ne_prouve_pas_la_ligne() {
    let e = cas("L3-mutation-quantite-coupee");
    let actif = solve(&e);
    let avec = solve(&en_ombre(&e));
    assert!(avec.starts_with(&actif[..actif.len() - 1]));
    let o: Value = serde_json::from_str(&avec).unwrap();
    let s = &o["ombre"]["decoupe_multiple"]["sortie"];
    assert_eq!(s["issue"], o["issue"]);
    assert_eq!(s["champs"], o["champs"]);
    assert_eq!(s["lignes"]["statut"], "signale");
    assert_eq!(s["lignes"]["pourquoi"], "cellule_deduite");
    assert_eq!(s["lignes"]["deduites"], 1);
}

/// La passe d'ombre renumérote les jetons (× 16) : un écart d'ordinaux se mesure sur le plan.
/// FACT_029 : « Medjerda » de l'en-tête (un caractère à 0,53) n'est assuré que par une
/// seconde écriture sur une AUTRE ligne (plus de 8 ordinaux). Ici sa seule seconde écriture
/// sûre est à 3 ordinaux (le « SIM » de la ligne voisine, réécrit) : la raison sociale reste
/// signalée, en actif comme en ombre (relevé de la revue de la PR : sans `rang`, l'ombre la
/// disait conforme).
#[test]
fn en_ombre_la_seconde_ecriture_se_mesure_sur_le_plan() {
    let tous: Vec<Value> =
        serde_json::from_str(&commun::donnees("le_jeu_des_factures_tunisiennes.json"))
            .expect("jeu lisible");
    let mut e = tous
        .into_iter()
        .find(|c| c["id"] == "FACT_029")
        .expect("FACT_029")["entree"]
        .clone();
    let jetons = e["jetons"].as_array_mut().unwrap();
    for j in jetons.iter_mut() {
        if j["texte"] == "SIM" {
            j["texte"] = json!("Medjerda");
        } else if j["texte"] == "Medjerda" && j["ordinal"] != 2 {
            j.as_object_mut().unwrap().remove("confiance");
        }
    }
    // un jeton collé, pour que la passe de découpe joue
    let colle = jetons
        .iter_mut()
        .find(|j| j["montants"].as_array().is_some_and(|m| !m.is_empty()))
        .expect("un montant");
    let texte = colle["texte"].as_str().unwrap().to_string();
    let n = texte.chars().count() as u64;
    colle["segments"] = json!([
        { "debut": 0, "fin": 1, "texte": texte.chars().take(1).collect::<String>(), "montants": [] },
        { "debut": 1, "fin": n, "texte": texte.chars().skip(1).collect::<String>(), "montants": [] },
    ]);
    let actif: Value = serde_json::from_str(&solve(&e)).unwrap();
    assert_eq!(
        actif["champs"]["raison_sociale_emetteur"]["statut"],
        "signale"
    );
    let o: Value = serde_json::from_str(&solve(&en_ombre(&e))).unwrap();
    let s = &o["ombre"]["decoupe_multiple"]["sortie"];
    assert!(!s.is_null(), "la passe de découpe a joué");
    assert_eq!(
        s["champs"]["raison_sociale_emetteur"]["statut"], "signale",
        "{}",
        s["champs"]["raison_sociale_emetteur"]
    );
}
