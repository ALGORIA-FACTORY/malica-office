//! L'en-tête d'une facture se lit par les libellés qu'elle imprime (lot 2.2 du réveil du
//! sudoku, 12 décembre 2026). Jeu des 50 factures du dirigeant, grille et pack que la base
//! livre : ces dates et numéros imprimés se taisaient. Chaque valeur rendue est celle de la
//! pièce, et conforme.

mod commun;

use commun::jeux::{self, la_piece, par_variante};
use serde::Deserialize;
use serde_json::Value;

#[derive(Deserialize)]
struct Verite {
    entete: Option<Value>,
}

/// La sortie de la pièce `id` et sa vérité d'en-tête.
fn lue(id: &str) -> (Value, Value) {
    let (g, p) = jeux::en_base();
    let piece = jeux::pieces::<Verite>()
        .into_iter()
        .find(|x| x.id == id)
        .unwrap_or_else(|| panic!("{id} absente du jeu"));
    let jetons: Vec<Value> = piece.jetons.iter().map(jeux::jeton).collect();
    let o = la_piece(&par_variante(&jetons, &g, &p));
    (
        o["champs"].clone(),
        piece.verite.entete.unwrap_or(Value::Null),
    )
}

fn date_lue(id: &str) {
    let (c, v) = lue(id);
    let d = &c["date_emission"];
    assert_eq!(d["valeur"], v["date"], "{id} : {d}");
    assert_eq!(d["statut"], "conforme", "{id} : {d}");
}

fn numero_lu(id: &str) {
    let (c, v) = lue(id);
    let n = &c["numero_facture"];
    assert_eq!(n["valeur"], v["numero"], "{id} : {n}");
    assert_eq!(n["statut"], "conforme", "{id} : {n}");
}

#[test]
fn date_de_facture_se_lit() {
    // « Date de facture : 3 juillet 2026 »
    date_lue("50/19");
}

#[test]
fn emise_le_se_lit() {
    // « Émise le 05/01/2026 »
    date_lue("50/26");
}

#[test]
fn la_date_anglaise_derriere_invoice_date_se_lit() {
    // « Invoice date : Jul 1, 2026 »
    date_lue("50/18");
}

#[test]
fn invoice_no_point_se_lit() {
    // « Invoice No. BP20260712-07 »
    numero_lu("50/20");
}

#[test]
fn facture_n_point_se_lit() {
    // « FACTURE N. 0045-B »
    numero_lu("50/45");
}

#[test]
fn le_libelle_bilingue_n_barre_adad_se_lit() {
    // « N° / عدد : H/2026/045 »
    for id in ["50/10", "50/25", "50/43"] {
        numero_lu(id);
    }
}

#[test]
fn la_date_sous_date_d_emission_imprime_lettre_a_lettre_se_lit() {
    // « D A T E   D ' É M I S S I O N », la date dessous
    for id in ["50/03", "50/28", "50/47"] {
        date_lue(id);
    }
}

#[test]
fn la_date_imprimee_avec_le_numero_sous_le_titre_se_lit() {
    // « FACTURE | FT2602-0048917 | 05/02/2026 », « N° PX-0326 — 18 mars 2026 », « FACTURE
    // REC-260905-3312 | 05/09/2026 », « N° TMS-26-1453 | Du 04/08/2026 »
    for id in ["50/06", "50/11", "50/14", "50/21", "50/38"] {
        date_lue(id);
    }
}

#[test]
fn une_facture_pro_forma_n_a_pas_de_titre() {
    // « DEVIS / FACTURE PRO FORMA », « N° DV-PX-2026-0911 — 11 septembre 2026 » : la date n'est
    // pas lue sous un titre de facture.
    let (c, _) = lue("50/48");
    assert_ne!(
        c["date_emission"]["statut"], "conforme",
        "{}",
        c["date_emission"]
    );
}
