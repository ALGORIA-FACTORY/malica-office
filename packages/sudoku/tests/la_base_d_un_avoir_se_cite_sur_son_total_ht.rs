//! La base d'un avoir à TVA 0 % se cite sur son « Total HT », pas sur le total de l'avoir.
//!
//! Pilote, 23 décembre 2026 : un avoir à l'export, couche de texte d'un PDF. Le même montant
//! s'imprime trois fois : en tête (« MONTANT DE L'AVOIR »), sous « Total HT » et sous « Total de
//! l'avoir ». La base du taux nul se citait sur le plus bas, le total de l'avoir, que le TTC cite
//! aussi : la garde du jeton partagé (apps/api) refusait alors toute la pièce. Son numéro,
//! imprimé sous le grand titre « Avoir » sans libellé, ne se lisait pas : le montant imprimé en
//! grand à droite fait une rangée entre le titre et le numéro. Réplique fictive :
//! la géométrie est celle de la pièce, aucun nom, montant ni numéro n'en vient.

mod commun;

use commun::jeux::{self, la_piece, par_variante_selon};
use serde_json::{json, Value};

const MATRICULE: &str = "1234567R/A/M/000";

/// (page, ordinal, texte, x0, y0, x1, y1, montant en millimes ou -1 sans montant, date)
#[rustfmt::skip]
const JETONS: &[(u32, u32, &str, f64, f64, f64, f64, i64, bool)] = &[
    (1, 0, "ACME", 0.1382, 0.0569, 0.2167, 0.0693, -1, false),
    (1, 1, "REF-2026-007", 0.7832, 0.0576, 0.9147, 0.0691, -1, false),
    (1, 2, "Avoir", 0.0858, 0.1096, 0.2122, 0.1585, -1, false),
    (1, 3, "MONTANT", 0.7618, 0.1354, 0.8313, 0.1454, -1, false),
    (1, 4, "DE", 0.8378, 0.1354, 0.8550, 0.1454, -1, false),
    (1, 5, "L’AVOIR", 0.8614, 0.1354, 0.9131, 0.1454, -1, false),
    (1, 6, "480,00", 0.7213, 0.1500, 0.8748, 0.1874, 480000, false),
    (1, 7, "EUR", 0.8815, 0.1684, 0.9148, 0.1828, -1, false),
    (1, 8, "Date", 0.0858, 0.2400, 0.1200, 0.2520, -1, false),
    (1, 9, "08/10/2026", 0.1300, 0.2400, 0.2100, 0.2520, -1, true),
    (1, 10, "Total", 0.5431, 0.5428, 0.5783, 0.5558, -1, false),
    (1, 11, "HT", 0.5825, 0.5428, 0.6035, 0.5558, -1, false),
    (1, 12, "480,00", 0.8616, 0.5428, 0.9148, 0.5558, 480000, false),
    (1, 13, "TVA", 0.5431, 0.5678, 0.5724, 0.5807, -1, false),
    (1, 14, "0", 0.5766, 0.5678, 0.5864, 0.5807, -1, false),
    (1, 15, "%", 0.5907, 0.5678, 0.6030, 0.5807, -1, false),
    (1, 16, "—", 0.6072, 0.5678, 0.6223, 0.5807, -1, false),
    (1, 17, "prestation", 0.6266, 0.5678, 0.6989, 0.5807, -1, false),
    (1, 18, "exportée", 0.7031, 0.5678, 0.7673, 0.5807, -1, false),
    (1, 19, "0,00", 0.8812, 0.5678, 0.9148, 0.5807, 0, false),
    (1, 20, "Total", 0.5431, 0.6035, 0.5916, 0.6208, -1, false),
    (1, 21, "de", 0.5966, 0.6035, 0.6213, 0.6208, -1, false),
    (1, 22, "l’avoir", 0.6263, 0.6035, 0.6827, 0.6208, -1, false),
    (1, 23, "480,00", 0.7961, 0.6035, 0.8696, 0.6208, 480000, false),
    (1, 24, "EUR", 0.8746, 0.6035, 0.9147, 0.6208, -1, false),
    (1, 25, "AV-2026-0042", 0.1077, 0.1655, 0.2432, 0.1813, -1, false),
];

fn replique() -> Vec<Value> {
    JETONS
        .iter()
        .map(|&(page, ordinal, texte, x0, y0, x1, y1, montant, date)| {
            let montants: Vec<Value> = if montant >= 0 {
                vec![json!({"v": montant, "forte": true})]
            } else {
                Vec::new()
            };
            json!({"page": page, "ordinal": ordinal, "texte": texte, "x0": x0, "y0": y0,
                   "x1": x1, "y1": y1, "montants": montants,
                   "date": if date { json!("2026-10-08") } else { Value::Null }})
        })
        .collect()
}

#[test]
fn la_base_du_taux_nul_ne_partage_pas_le_jeton_du_ttc() {
    let (g, p) = jeux::en_base();
    let connus = json!({"dossier": {"matricule": MATRICULE, "raison_sociale": "ACME"},
                        "sens": "vente"});
    let (outs, _) = par_variante_selon(&replique(), &g, &p, Some(&connus), true);
    let o = la_piece(&outs);
    let c = &o["champs"];
    assert_eq!(
        c["total_ht"]["refs"],
        json!([{"page": 1, "ordinal": 12}]),
        "{c}"
    );
    let base = &c["base_tva_par_taux"]["instances"][0];
    assert_eq!(base["refs"], json!([{"page": 1, "ordinal": 12}]), "{base}");
    assert_ne!(c["total_ttc"]["refs"], base["refs"], "{c}");
}

#[test]
fn le_numero_sous_le_titre_avoir_est_le_numero() {
    let (mut g, p) = jeux::en_base();
    // « Avoir » est un titre de la grille de l'avoir (`grille_du_titre`) : la réplique le donne à
    // la grille facture du jeu, la seule relevée.
    g["titres"].as_array_mut().unwrap().push(json!("Avoir"));
    let connus = json!({"dossier": {"matricule": MATRICULE, "raison_sociale": "ACME"}});
    let (outs, _) = par_variante_selon(&replique(), &g, &p, Some(&connus), true);
    let n = &la_piece(&outs)["champs"]["numero_facture"];
    assert_eq!(n["valeur"], "AV-2026-0042", "{n}");
    assert_eq!(n["refs"], json!([{"page": 1, "ordinal": 25}]), "{n}");
}
