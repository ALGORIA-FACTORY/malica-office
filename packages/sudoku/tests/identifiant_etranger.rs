//! L'identifiant fiscal ÉTRANGER du client d'une vente (migration 20261231685000). Pièce fictive
//! du jeu d'ALGORIA (algoria-115, une vente) dont le matricule du client est remplacé par un
//! identifiant de TVA intracommunautaire FICTIF. Exigences : il désigne le client d'une vente
//! quand aucun matricule tunisien n'est lu pour lui ; il n'est jamais rendu comme matricule, ni
//! prouvé ; un matricule tunisien lu reste prioritaire ; sans repère, il ne désigne rien.

use serde_json::{json, Value};

const ETRANGER: &str = "FR00123456789";

fn entree() -> Value {
    let tous: Vec<Value> = serde_json::from_str(include_str!("donnees/des_parties_declarees.json"))
        .expect("jeu lisible");
    let mut e = tous
        .into_iter()
        .find(|c| c["id"] == "algoria-115")
        .expect("algoria-115")["entree"]
        .clone();
    e["connus"].as_object_mut().expect("connus").remove("sens");
    e["pack"]["formats"]["identifiant_fiscal_etranger"] =
        json!("(?:DE[0-9]{9})|(?:FR[0-9A-Z]{2}[0-9]{9})");
    let champs = e["grille"]["champs"].as_array_mut().expect("champs");
    champs.push(json!({
        "code": "identifiant_fiscal_client", "type": "identifiant",
        "reperes_fr": ["Matricule fiscal non tunisien", "N° TVA intracommunautaire", "VAT"],
        "reperes_ar": [], "format_code": "identifiant_fiscal_etranger",
        "parcelle": "Destinataire (client)", "expert": "identifiant", "role": "client"
    }));
    for p in e["grille"]["preuves"].as_array_mut().expect("preuves") {
        if p["code"] == "E01" {
            p["expression"]["client_etranger"] = json!("identifiant_fiscal_client");
        }
    }
    e
}

/// Le matricule du client (« M.F.: 4323018S/A/M/000 ») devient `libelle` `valeur`.
fn client_ecrit(e: &mut Value, libelle: &str, valeur: &str) {
    for j in e["jetons"].as_array_mut().expect("jetons") {
        if j["texte"] == "M.F.:" {
            j["texte"] = json!(libelle);
        } else if j["texte"] == "4323018S/A/M/000" {
            j["texte"] = json!(valeur);
        }
    }
}

fn sortie(e: &Value) -> Value {
    serde_json::from_str(&malica_sudoku::solve(&e.to_string())).expect("sortie lisible")
}

#[test]
fn l_identifiant_etranger_designe_le_client_d_une_vente_sans_etre_un_matricule() {
    let mut e = entree();
    client_ecrit(&mut e, "Matricule fiscal non tunisien :", ETRANGER);
    let o = sortie(&e);
    let p = &o["parties"];
    assert_eq!(
        (p["sens"].as_str(), p["statut"].as_str()),
        (Some("vente"), Some("prouve")),
        "{p}"
    );
    assert!(
        p["client"]["matricule"].is_null(),
        "jamais un matricule : {p}"
    );
    assert_eq!(p["client"]["identifiant_etranger"]["valeur"], ETRANGER);
    assert_eq!(
        p["client"]["identifiant_etranger"]["statut"], "conforme",
        "une forme reconnue n'est pas prouvée"
    );
    assert_eq!(o["champs"]["identifiant_fiscal_client"]["valeur"], ETRANGER);
    assert!(o["champs"]["matricule_fiscal_client"]["valeur"].is_null());
}

#[test]
fn un_matricule_tunisien_du_client_reste_prioritaire() {
    // le matricule tunisien du client est lu ; un identifiant étranger est aussi imprimé (le sens
    // déclaré, comme au jeu d'origine : sans lui, la pièce ne dit pas le sien)
    let mut e = entree();
    e["connus"]["sens"] = json!("vente");
    let mut vat = e["jetons"][0].clone();
    vat["ordinal"] = json!(9001);
    vat["texte"] = json!(format!("VAT:{ETRANGER}"));
    (vat["x0"], vat["x1"], vat["y0"], vat["y1"]) =
        (json!(0.25), json!(0.4), json!(0.27), json!(0.28));
    e["jetons"].as_array_mut().expect("jetons").push(vat);
    let p = sortie(&e)["parties"].clone();
    assert_eq!(
        p["client"]["matricule"]["valeur"], "4323018S/A/M/000",
        "{p}"
    );
    assert!(p["client"]["identifiant_etranger"].is_null(), "{p}");
}

#[test]
fn sans_repere_l_identifiant_etranger_ne_designe_rien() {
    let mut e = entree();
    client_ecrit(&mut e, "Réf. :", ETRANGER);
    let p = sortie(&e)["parties"].clone();
    assert_eq!(p["raison"], "seul le matricule du dossier est lu", "{p}");
    assert!(p["client"]["identifiant_etranger"].is_null());
}

#[test]
fn un_achat_a_un_fournisseur_etranger_reste_muet() {
    // la personne déclare un achat : l'identifiant étranger n'est pas celui d'un client
    let mut e = entree();
    client_ecrit(&mut e, "Matricule fiscal non tunisien :", ETRANGER);
    e["connus"]["sens"] = json!("achat");
    let p = sortie(&e)["parties"].clone();
    assert!(p["client"]["identifiant_etranger"].is_null(), "{p}");
    assert!(p["emetteur"]["identifiant_etranger"].is_null(), "{p}");
}
