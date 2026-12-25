//! Un libellé de plusieurs mots (« Total HT ») ancre son montant, même quand la couche de
//! texte d'un PDF le rend en deux jetons.
//!
//! Pilote, 23 décembre 2026 : une facture électronique à l'export (TVA 0 %, HT = TTC) imprime
//! « Total HT 360,00 EUR » en page 1 et « Total TTC 360,000 EUR » en page 2. Le HT n'ancrait
//! que sur le voisin seul (« HT »), qui n'est pas un repère : sa citation tombait sur le TTC de
//! la dernière page. HT et TTC citaient le même jeton, et la garde du partage écartait la
//! lecture entière. Réplique fictive : aucun nom, aucun montant ni numéro de la pièce réelle.

mod commun;

use commun::jeux::{self, la_piece, par_variante_selon};
use serde_json::{json, Value};

/// Un jeton de la couche de texte : un mot, et le montant qu'il porte (en millimes).
fn mot(page: u32, ordinal: u32, texte: &str, x0: f64, y0: f64, montant: Option<i64>) -> Value {
    let largeur = 8.0 * texte.chars().count() as f64;
    let montants: Vec<Value> = montant
        .map(|v| vec![json!({"v": v, "forte": true})])
        .unwrap_or_default();
    json!({"page": page, "ordinal": ordinal, "texte": texte, "x0": x0, "y0": y0,
           "x1": x0 + largeur, "y1": y0 + 12.0, "montants": montants, "date": null, "date_fin": null})
}

/// La réplique : un article à 1 250,000, TVA 0 % à 0,000, « Total HT 1 250,00 », « Montant
/// total TAXES 0,00 » en page 1, « Total TTC 1 250,000 » seul en page 2.
fn replique() -> Vec<Value> {
    let mut j = Vec::new();
    let mut o = 0;
    let mut pousse = |page, texte: &str, x, y, m| {
        j.push(mot(page, o, texte, x, y, m));
        o += 1;
    };
    pousse(1, "FACTURE", 40.0, 40.0, None);
    pousse(1, "EXPORT", 120.0, 40.0, None);
    pousse(1, "Prestation", 60.0, 300.0, None);
    pousse(1, "TVA", 420.0, 300.0, None);
    pousse(1, "0%", 450.0, 300.0, None);
    pousse(1, "250,00", 520.0, 300.0, Some(250_000));
    pousse(1, "1250,000", 600.0, 300.0, Some(1_250_000));
    pousse(1, "TVA", 60.0, 360.0, None);
    pousse(1, "0%", 420.0, 360.0, None);
    pousse(1, "0,000", 600.0, 360.0, Some(0));
    pousse(1, "Total", 440.0, 400.0, None);
    pousse(1, "HT", 480.0, 400.0, None);
    pousse(1, "1250,00", 600.0, 400.0, Some(1_250_000));
    pousse(1, "EUR", 680.0, 400.0, None);
    pousse(1, "Montant", 380.0, 420.0, None);
    pousse(1, "total", 440.0, 420.0, None);
    pousse(1, "TAXES", 480.0, 420.0, None);
    pousse(1, "0,00", 600.0, 420.0, Some(0));
    pousse(1, "EUR", 680.0, 420.0, None);
    pousse(2, "Total", 440.0, 40.0, None);
    pousse(2, "TTC", 480.0, 40.0, None);
    pousse(2, "1250,000", 600.0, 40.0, Some(1_250_000));
    pousse(2, "EUR", 680.0, 40.0, None);
    j
}

fn cite(o: &Value, champ: &str) -> Value {
    o["champs"][champ]["refs"][0].clone()
}

#[test]
fn le_total_ht_cite_son_libelle_et_non_le_ttc() {
    let (g, p) = jeux::en_base();
    let (outs, _) = par_variante_selon(&replique(), &g, &p, None, true);
    let o = la_piece(&outs);
    assert_eq!(o["champs"]["total_ht"]["valeur"], "1250000", "{o}");
    // « 1250,00 » derrière « Total HT », en page 1 (ordinal 12)
    assert_eq!(
        cite(&o, "total_ht"),
        json!({"page": 1, "ordinal": 12}),
        "{o}"
    );
    // « 1250,000 » derrière « Total TTC », en page 2 (ordinal 21)
    assert_eq!(
        cite(&o, "total_ttc"),
        json!({"page": 2, "ordinal": 21}),
        "{o}"
    );
}

#[test]
fn chaque_variante_prouvee_garde_un_jeton_par_total() {
    let (g, p) = jeux::en_base();
    let (outs, _) = par_variante_selon(&replique(), &g, &p, None, true);
    for (variante, o) in outs.iter().filter(|(_, o)| o["issue"] == "prouvee") {
        assert_ne!(
            cite(o, "total_ht"),
            cite(o, "total_ttc"),
            "{variante} : HT et TTC citent le même jeton : {o}"
        );
    }
}
