//! Zéro valeur fausse sur le jeu des 100 factures tunisiennes (5 décembre 2026,
//! `outils/jeu-factures-tunisie`) : chaque cas est une valeur que le moteur affirmait fausse.
//! Les entrées sont celles du banc (`banc-sans-ia.ts --entrees`, sens déclaré), sur des
//! pièces fictives.

use serde_json::Value;

fn entree(id: &str) -> Value {
    let tous: Vec<Value> =
        serde_json::from_str(include_str!("donnees/le_jeu_des_factures_tunisiennes.json"))
            .expect("jeu lisible");
    tous.into_iter()
        .find(|c| c["id"] == id)
        .unwrap_or_else(|| panic!("{id} absent du jeu"))["entree"]
        .clone()
}

fn resoudre(e: &Value) -> Value {
    serde_json::from_str(&malica_sudoku::solve(&e.to_string())).expect("sortie")
}

fn sortie(id: &str) -> Value {
    resoudre(&entree(id))
}

fn designations(o: &Value) -> Vec<(String, Option<String>)> {
    o["lignes"]["instances"]
        .as_array()
        .map(|l| {
            l.iter()
                .filter_map(|i| {
                    let d = &i["designation"];
                    d["valeur"]
                        .as_str()
                        .map(|v| (v.to_string(), d["statut"].as_str().map(str::to_string)))
                })
                .collect()
        })
        .unwrap_or_default()
}

#[test]
fn le_sigle_du_logo_n_est_pas_le_nom_de_l_emetteur() {
    // « SIM » (le logo) devant « SARL — Fabrication de matériaux… », sous « Société
    // Industrielle Medjerda des Bâtiments »
    let o = sortie("FACT_029");
    assert_ne!(
        o["parties"]["emetteur"]["nom"]["valeur"], "SIM SARL",
        "{}",
        o["parties"]
    );
}

#[test]
fn la_colonne_du_taux_n_est_pas_la_designation_d_un_carnet_arabe() {
    // « % | الكمية | البيان | س.ف | المجموع » : la désignation est entre la quantité et le prix
    for id in ["FACT_099", "FACT_007"] {
        let o = sortie(id);
        assert!(
            designations(&o).iter().all(|(v, _)| v != "19"),
            "{id} : {:?}",
            designations(&o)
        );
    }
}

#[test]
fn n_degre_d_une_adresse_n_ouvre_pas_le_numero() {
    // « Rue 8020, n° 5, Bizerte »
    let o = sortie("FACT_082");
    assert_ne!(
        o["champs"]["numero_facture"]["valeur"], "5,",
        "{}",
        o["champs"]["numero_facture"]
    );
}

#[test]
fn une_designation_qui_a_perdu_une_lettre_se_montre_a_verifier() {
    // « S rum physiologique » pour « Sérum physiologique » : montrée, non affirmée
    let o = sortie("FACT_054");
    for (v, statut) in designations(&o) {
        if v.starts_with("S rum") {
            assert_eq!(statut.as_deref(), Some("incertain"), "{v}");
        }
    }
}

#[test]
fn la_date_arabe_en_mots_se_lit_sous_son_libelle_a_droite() {
    // « التاريخ | 25 | : | جوان | 2026 », de droite à gauche : le deux-points (0,63) fait
    // seul baisser la confiance de la ligne, le mois est un nom de la liste fermée
    for (id, date) in [("FACT_056", "2026-06-25"), ("FACT_060", "2026-07-09")] {
        let o = sortie(id);
        let c = &o["champs"]["date_emission"];
        assert_eq!(
            (c["valeur"].as_str(), c["statut"].as_str()),
            (Some(date), Some("conforme")),
            "{id} : {c}"
        );
    }
}

#[test]
fn un_mot_mal_assure_est_assure_par_sa_seconde_ecriture() {
    // « Medjerda » de l'en-tête (un caractère à 0,53), relu à 0,99 au pied de la page
    let o = sortie("FACT_029");
    let c = &o["champs"]["raison_sociale_emetteur"];
    assert_eq!(
        (c["valeur"].as_str(), c["statut"].as_str()),
        (
            Some("Société Industrielle Medjerda des Bâtiments"),
            Some("conforme")
        ),
        "{c}"
    );
    // la seconde lecture qui ne dit rien de sa confiance n'assure rien
    let mut e = entree("FACT_029");
    for j in e["jetons"].as_array_mut().unwrap() {
        if j["texte"] == "Medjerda" && j["ordinal"] != 2 {
            j.as_object_mut().unwrap().remove("confiance");
        }
    }
    let c = resoudre(&e)["champs"]["raison_sociale_emetteur"].clone();
    assert_eq!(c["statut"], "signale", "{c}");
}

#[test]
fn le_numero_arabe_et_bilingue_se_lit_sans_ia() {
    for (id, numero, pourquoi) in [
        // « فاتورة عدد » nomme sa valeur sur sa rangée, pas le « 14 » de la date dessous
        (
            "FACT_005",
            "0360/2026",
            "libellé arabe au-dessus d'une date",
        ),
        // « N° 2026-0082 » et « فاتورة عدد 0082-2026 » : le même numéro, retourné à l'affichage
        ("FACT_066", "2026-0082", "numéro bilingue retourné"),
        // « مذكة أتعاب عدد » : le premier mot mal reconnu, la fin du titre reste un repère
        ("FACT_079", "2026-0059", "fin du libellé arabe"),
        // « FACTURE » mal lu (0,68) fait seul baisser la ligne du numéro sûr (0,999)
        ("FACT_069", "2026-0215", "ligne baissée par un autre mot"),
        // « N° 002456 فاتورة » : le titre arabe à droite ne prend pas le numéro du carnet
        ("FACT_004", "002456", "titre arabe à droite"),
        // « N° 2026-0057 0057-2026 » : la seconde écriture, retournée, n'est pas une suite
        ("FACT_051", "2026-0057", "seconde écriture collée"),
    ] {
        let o = sortie(id);
        let c = &o["champs"]["numero_facture"];
        assert_eq!(
            (c["valeur"].as_str(), c["statut"].as_str()),
            (Some(numero), Some("conforme")),
            "{id} ({pourquoi}) : {c}"
        );
    }
}

#[test]
fn le_nom_arabe_se_lit_en_tete_de_son_bloc_meme_a_cote_d_un_logo() {
    // « الساحل للتوزيع الفلاحي » collé au sigle « SAD » de son logo, sous lui l'activité et une
    // adresse sans numéro : le nom, pas l'activité (rendue avant, la rangée du nom sautée)
    for (id, nom) in [
        ("FACT_035", "الساحل للتوزيع الفلاحي"),
        ("FACT_056", "نوفا داتا للخدمات"),
    ] {
        let o = sortie(id);
        let c = &o["champs"]["raison_sociale_emetteur"];
        assert_eq!(c["valeur"].as_str(), Some(nom), "{id} : {c}");
    }
}

#[test]
fn le_matricule_ecrit_plus_souvent_et_bien_forme_l_emporte_sur_une_lecture_isolee() {
    // « 0675512V » écrit quatre fois (en tête, RNE, pied), lu une fois « 0673512V », dont la
    // lettre n'est pas celle que la règle calcule : le matricule de l'émetteur se lit
    let o = sortie("FACT_042");
    let c = &o["champs"]["matricule_fiscal_emetteur"];
    assert_eq!(c["valeur"].as_str(), Some("0675512V/A/M/000"), "{c}");
    // sans les écritures de plus, rien n'est tranché
    let mut e = entree("FACT_042");
    let jetons = e["jetons"].as_array_mut().unwrap();
    let mut vus = 0;
    jetons.retain(|j| {
        let garde = !j["texte"].as_str().unwrap_or("").contains("0675512V") || vus == 0;
        if j["texte"].as_str().unwrap_or("").contains("0675512V") {
            vus += 1;
        }
        garde
    });
    let c = resoudre(&e)["champs"]["matricule_fiscal_emetteur"].clone();
    assert_ne!(c["valeur"].as_str(), Some("0673512V/A/M/000"), "{c}");
}

#[test]
fn un_numero_relu_seul_a_l_identique_est_assure() {
    // « 2026-0118 », un caractère à 0,73 sur la page : signalé ; relu seul, agrandi, et lu
    // pareil avec assurance (`relu`), il est affirmé
    let mut e = entree("FACT_015");
    let c = resoudre(&e)["champs"]["numero_facture"].clone();
    assert_eq!(c["statut"], "signale", "{c}");
    for j in e["jetons"].as_array_mut().unwrap() {
        if j["texte"] == "2026-0118" {
            j["relu"] = serde_json::json!(true);
        }
    }
    let c = resoudre(&e)["champs"]["numero_facture"].clone();
    assert_eq!(
        (c["valeur"].as_str(), c["statut"].as_str()),
        (Some("2026-0118"), Some("conforme")),
        "{c}"
    );
}

/// FACT_006, variante de la TVA suspendue : « en suspension de TVA » autorise l'exonération,
/// et un seul taux sur trois, le reste exonéré, fermait aussi la somme. La lecture qui loge les
/// trois bases imprimées l'emporte : la pièce est prouvée, la TVA suspendue est leur somme.
#[test]
fn la_lecture_qui_loge_chaque_base_l_emporte_sur_l_exoneration_partielle() {
    let o = sortie("FACT_006");
    assert_eq!(o["issue"], "prouvee", "{}", o["issue"]);
    assert_eq!(o["champs"]["total_ht"]["valeur"], "10790736");
    assert_eq!(o["champs"]["montant_tva_suspendue"]["valeur"], "917003");
    assert_eq!(o["champs"]["total_ttc"]["valeur"], "10791736");
    let taux: Vec<&str> = o["champs"]["montant_tva_par_taux"]["instances"]
        .as_array()
        .expect("instances")
        .iter()
        .filter_map(|i| i["taux"].as_str())
        .collect();
    assert_eq!(taux, ["TVA07", "TVA13", "TVA19"]);
}

/// FACT_019 photographiée : le libellé du FODEC est perdu, et l'OCR colle le « % » au taux
/// (« 29,246 | %1 »). Le taux en fin de rangée arabe se lit collé comme séparé : le FODEC est
/// exigé, et le HT n'est plus le HT augmenté du FODEC.
#[test]
fn le_taux_colle_a_son_signe_se_lit_en_fin_de_rangee_arabe() {
    let o = sortie("FACT_019_photo");
    assert_eq!(o["issue"], "prouvee", "{}", o["issue"]);
    assert_eq!(o["champs"]["total_ht"]["valeur"], "2924580");
    assert_eq!(o["champs"]["montant_fodec"]["valeur"], "29246");
}
