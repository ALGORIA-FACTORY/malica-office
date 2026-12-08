//! Le même moteur, deux autres grilles du catalogue (R5 : un seul moteur, N grilles) :
//! le relevé bancaire et le bulletin de paie, sur des pièces synthétiques. Une seule
//! équation de somme ne suffit pas à distinguer les champs (a + b − c = d admet ses
//! permutations) : ce sont les libellés repères du catalogue qui les ancrent.

mod commun;

use commun::*;
use serde_json::{json, Value};

fn grille_releve() -> Value {
    json!({
        "code": "releve_bancaire",
        "champs": [
            {"code": "solde_initial", "type": "montant", "reperes_fr": ["Solde précédent", "Ancien solde", "Solde au", "Solde reporté"]},
            {"code": "solde_final", "type": "montant", "reperes_fr": ["Nouveau solde", "Solde final", "Solde au", "Solde créditeur/débiteur au"]},
            {"code": "total_debits", "type": "montant", "reperes_fr": ["Total débit", "Total mouvements débit"]},
            {"code": "total_credits", "type": "montant", "reperes_fr": ["Total crédit"]},
            {"code": "periode_debut", "type": "date", "reperes_fr": ["Du", "Période du"]},
            {"code": "periode_fin", "type": "date", "reperes_fr": ["Au", "Arrêté au"]}
        ],
        "preuves": [
            {"code": "soldes", "regle": "solde_initial + total_credits − total_debits = solde_final",
             "expression": {"op": "somme", "total": "solde_final", "parties": ["solde_initial", "total_credits", "-total_debits"]}},
            {"code": "periode", "regle": "periode_debut ≤ periode_fin",
             "expression": {"op": "ordre", "avant": "periode_debut", "apres": "periode_fin"}}
        ]
    })
}

fn releve(solde_final: i64) -> Vec<Value> {
    let mut du = jeton(0, "Période du 01/03/2026", 0.05, 0.10, &[]);
    du["date"] = json!("2026-03-01");
    let mut au = jeton(1, "Arrêté au 31/03/2026", 0.5, 0.10, &[]);
    au["date"] = json!("2026-03-31");
    vec![
        du,
        au,
        jeton(
            2,
            "Solde précédent 1 250,000",
            0.5,
            0.20,
            &[(1250000, true)],
        ),
        jeton(3, "Virement reçu 1 900,500", 0.05, 0.30, &[(1900500, true)]),
        jeton(4, "Retrait DAB 600,250", 0.05, 0.33, &[(600250, true)]),
        jeton(5, "Chèque 1 500,000", 0.05, 0.36, &[(1500000, true)]),
        jeton(6, "Virement reçu 1 500,000", 0.05, 0.39, &[(1500000, true)]),
        jeton(7, "Total débit 2 100,250", 0.5, 0.60, &[(2100250, true)]),
        jeton(8, "Total crédit 3 400,500", 0.5, 0.63, &[(3400500, true)]),
        jeton(9, "Nouveau solde", 0.5, 0.66, &[(solde_final, true)]),
    ]
}

#[test]
fn releve_bancaire_prouve_puis_signale() {
    let o = resoudre(releve(2550250), grille_releve(), pack_essai());
    assert_eq!(o["issue"], "prouvee", "{o}");
    assert_eq!(valeur(&o, "solde_initial"), 1250000);
    assert_eq!(valeur(&o, "total_credits"), 3400500);
    assert_eq!(valeur(&o, "total_debits"), 2100250);
    assert_eq!(valeur(&o, "solde_final"), 2550250);
    assert_eq!(
        o["champs"]["solde_final"]["refs"],
        json!([{"page": 1, "ordinal": 9}])
    );
    assert_eq!(o["preuves"]["soldes"], "verifiee");
    assert_eq!(o["preuves"]["periode"], "verifiee");
    // un chiffre cassé dans le nouveau solde : signalé, aucune valeur émise
    let o = resoudre(releve(2550260), grille_releve(), pack_essai());
    assert_eq!(o["issue"], "aucune", "{o}");
    assert_eq!(o["champs"]["solde_final"]["statut"], "signale");
    assert!(o["champs"]["solde_final"]["valeur"].is_null());
}

fn grille_paie() -> Value {
    json!({
        "code": "bulletin_paie",
        "champs": [
            {"code": "salaire_base", "type": "montant", "reperes_fr": ["Salaire de base", "Base"]},
            {"code": "salaire_brut", "type": "montant", "reperes_fr": ["Salaire brut", "Brut", "Total brut"]},
            {"code": "total_retenues", "type": "montant", "reperes_fr": ["Total retenues"]},
            {"code": "net_a_payer", "type": "montant", "reperes_fr": ["Net à payer", "Net", "Salaire net"]}
        ],
        "preuves": [
            {"code": "net", "regle": "net_a_payer = salaire_brut − total_retenues",
             "expression": {"op": "somme", "total": "net_a_payer", "parties": ["salaire_brut", "-total_retenues"]}}
        ]
    })
}

fn bulletin(net: i64) -> Vec<Value> {
    vec![
        jeton(
            0,
            "Salaire de base 1 600,000",
            0.05,
            0.20,
            &[(1600000, true)],
        ),
        jeton(
            1,
            "Prime de rendement 250,000",
            0.05,
            0.23,
            &[(250000, true)],
        ),
        jeton(2, "Salaire brut 1 850,000", 0.05, 0.30, &[(1850000, true)]),
        jeton(3, "Retenue CNSS 170,385", 0.05, 0.40, &[(170385, true)]),
        jeton(4, "IRPP 210,500", 0.05, 0.43, &[(210500, true)]),
        jeton(5, "CSS 9,250", 0.05, 0.46, &[(9250, true)]),
        jeton(6, "Total retenues 390,135", 0.05, 0.50, &[(390135, true)]),
        jeton(7, "Net à payer", 0.05, 0.60, &[(net, true)]),
    ]
}

#[test]
fn bulletin_de_paie_prouve_puis_signale() {
    let o = resoudre(bulletin(1459865), grille_paie(), pack_essai());
    assert_eq!(o["issue"], "prouvee", "{o}");
    assert_eq!(valeur(&o, "salaire_brut"), 1850000);
    assert_eq!(valeur(&o, "total_retenues"), 390135);
    assert_eq!(valeur(&o, "net_a_payer"), 1459865);
    // un champ qu'aucune preuve n'emploie n'est pas rendu
    assert!(o["champs"].get("salaire_base").is_none());
    // Un chiffre cassé dans le net : signalé. (Mesuré : sans les repères, l'équation
    // seule rend « ambiguë » dans les deux cas — 4 affectations sur la pièce juste,
    // 2 sur la pièce cassée, dont la coïncidence brut − prime = base.)
    let o = resoudre(bulletin(1459875), grille_paie(), pack_essai());
    assert_eq!(o["issue"], "aucune", "{o}");
    assert_eq!(o["champs"]["net_a_payer"]["statut"], "signale");
}

/// Un PV d'assemblée : la date de l'assemblée a pour repères « L'an » et le générique « le » ;
/// la date de clôture, « exercice clos le ». Audit OCR du 8 décembre 2026 (E-13) : quand la
/// date de l'assemblée n'est pas lue comme une date (écrite en lettres, cassée par l'OCR), la
/// seule date ancrée par « le » était celle de la clôture, affirmée `conforme` comme date
/// d'assemblée. Elle reste celle de la clôture ; la date d'assemblée se tait.
fn grille_pv() -> Value {
    json!({
        "code": "pv_ago",
        "champs": [
            {"code": "date_assemblee", "type": "date", "reperes_fr": ["L'an", "réunie le", "le"]},
            {"code": "date_cloture_exercice", "type": "date", "reperes_fr": ["exercice clos le"]}
        ],
        "preuves": []
    })
}

fn mot(ordinal: u32, texte: &str, x0: f64, y: f64) -> Value {
    let mut j = jeton(ordinal, texte, x0, y, &[]);
    j["x1"] = json!(x0 + 0.04);
    j
}

fn pv(assemblee_lue: bool) -> Vec<Value> {
    pv_avec(assemblee_lue, "exercice")
}

fn pv_avec(assemblee_lue: bool, exercice: &str) -> Vec<Value> {
    let mut assemblee = mot(2, "22/06/2026", 0.15, 0.10);
    if assemblee_lue {
        assemblee["date"] = json!("2026-06-22");
    }
    let mut cloture = mot(6, "31/12/2025", 0.25, 0.20);
    cloture["date"] = json!("2025-12-31");
    vec![
        mot(0, "réunie", 0.05, 0.10),
        mot(1, "le", 0.10, 0.10),
        assemblee,
        mot(3, exercice, 0.05, 0.20),
        mot(4, "clos", 0.10, 0.20),
        mot(5, "le", 0.15, 0.20),
        cloture,
    ]
}

#[test]
fn la_date_de_cloture_n_est_jamais_la_date_de_l_assemblee() {
    let o = resoudre(pv(false), grille_pv(), pack_essai());
    assert_eq!(
        o["champs"]["date_cloture_exercice"]["valeur"], "2025-12-31",
        "{o}"
    );
    assert_eq!(o["champs"]["date_cloture_exercice"]["statut"], "conforme");
    assert_ne!(o["champs"]["date_assemblee"]["valeur"], "2025-12-31", "{o}");
    assert_ne!(o["champs"]["date_assemblee"]["statut"], "conforme", "{o}");
}

#[test]
fn la_date_de_l_assemblee_lue_reste_la_sienne() {
    let o = resoudre(pv(true), grille_pv(), pack_essai());
    assert_eq!(o["champs"]["date_assemblee"]["valeur"], "2026-06-22", "{o}");
    assert_eq!(o["champs"]["date_assemblee"]["statut"], "conforme");
    assert_eq!(o["champs"]["date_cloture_exercice"]["valeur"], "2025-12-31");
}

#[test]
fn les_derniers_mots_du_repere_de_la_cloture_suffisent() {
    // « l'exercice clos le » : le repère « exercice clos le » n'est pas lu en entier (l'article
    // est collé), mais « clos le » désigne déjà la clôture.
    let o = resoudre(pv_avec(false, "l'exercice"), grille_pv(), pack_essai());
    assert_ne!(o["champs"]["date_assemblee"]["valeur"], "2025-12-31", "{o}");
    assert_ne!(o["champs"]["date_assemblee"]["statut"], "conforme", "{o}");
}
