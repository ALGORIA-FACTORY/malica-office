//! Le relevé bancaire se lit par son solveur (`releve_json`), quelle que soit la banque.
//!
//! Les pièces sont FICTIVES, construites ici : une banque imaginaire (« Banque du Jasmin »,
//! code 99, qui n'existe pas), des tiers imaginaires. Elles reproduisent les difficultés d'une
//! photo réelle de relevé tunisien (décision du dirigeant, 19 décembre 2026) :
//!
//! 1. trois formats de date (JJ-MM-AA en cartouche, JJ-MM sans année dans le tableau, ISO en
//!    date de valeur) ;
//! 2. le sens d'un solde donné par sa colonne (l'ancien solde dans la colonne Crédit, sans
//!    « (C) ») ou par un mot (« CRÉDITEUR » sous la colonne Débit, le montant sous Crédit) ;
//! 3. une banque sans étiquette « Banque : », reconnue par son enseigne ;
//! 4. un en-tête bilingue sur deux niveaux (« Mouvements العمليات » au-dessus de
//!    « Débit مدين | Crédit دائن ») ;
//! 5. des libellés en deux sous-colonnes, des abréviations FR/EN, des références collées
//!    (« TPE5672207313391187 »), une TVA à 19 % sur la ligne voisine d'une commission.
//!
//! La grille est celle que la migration livre (`donnees/grille_releve_tn.json`, extraite de
//! `ref_grille_champs_v` et `ref_grille_preuves_v` comme `sudoku.ts` les envoie).
//!
//! Règle 0FP : une pièce altérée (un chiffre, une ligne ôtée, deux lignes échangées) ne se
//! prouve jamais.

use serde_json::{json, Value};

fn grille() -> Value {
    serde_json::from_str(include_str!("donnees/grille_releve_tn.json")).expect("grille lisible")
}

fn pack() -> Value {
    json!({
        "decimales": 3,
        "tolerance": 1,
        "baremes": {"tva": [
            {"code": "TVA7", "ppm": 70000},
            {"code": "TVA13", "ppm": 130000},
            {"code": "TVA19", "ppm": 190000}
        ]}
    })
}

fn natures() -> Value {
    json!([
        {"code": "virement", "soumise_a_tva": false},
        {"code": "prelevement", "soumise_a_tva": false},
        {"code": "paiement_carte", "soumise_a_tva": false, "chiffres_de_carte": true},
        {"code": "retrait_especes", "soumise_a_tva": false},
        {"code": "versement_especes", "soumise_a_tva": false},
        {"code": "cheque", "soumise_a_tva": false},
        {"code": "commission", "soumise_a_tva": true},
        {"code": "frais_tenue_compte", "soumise_a_tva": true},
        {"code": "frais", "soumise_a_tva": true},
        {"code": "tva", "soumise_a_tva": false},
        {"code": "cotisation_sociale", "soumise_a_tva": false}
    ])
}

/// Une pièce en construction : des jetons posés à la main, page par page.
struct Piece {
    jetons: Vec<Value>,
    page: u32,
}

const H: f64 = 0.012;

impl Piece {
    fn new() -> Self {
        Piece {
            jetons: Vec::new(),
            page: 1,
        }
    }
    fn page(&mut self, p: u32) {
        self.page = p;
    }
    fn mot(&mut self, texte: &str, x0: f64, x1: f64, y: f64) -> &mut Value {
        let o = self.jetons.len() as u32;
        self.jetons.push(json!({
            "page": self.page, "ordinal": o, "texte": texte,
            "x0": x0, "y0": y - H / 2.0, "x1": x1, "y1": y + H / 2.0,
            "montants": []
        }));
        self.jetons.last_mut().unwrap()
    }
    /// Des mots séparés par des espaces, posés de gauche à droite à partir de `x0`.
    fn mots(&mut self, texte: &str, x0: f64, y: f64) {
        let mut x = x0;
        for m in texte.split_whitespace() {
            let l = 0.008 * m.chars().count() as f64;
            self.mot(m, x, x + l, y);
            x += l + 0.006;
        }
    }
    /// Un montant lu (lecture forte, unités mineures), aligné à droite sur `x1`.
    fn montant(&mut self, texte: &str, v: i64, x1: f64, y: f64) {
        let l = 0.008 * texte.chars().count() as f64;
        let j = self.mot(texte, x1 - l, x1, y);
        j["montants"] = json!([{"v": v, "forte": true}]);
    }
    fn date(&mut self, texte: &str, iso: &str, x0: f64, y: f64) {
        let l = 0.008 * texte.chars().count() as f64;
        let j = self.mot(texte, x0, x0 + l, y);
        j["date"] = json!(iso);
    }
    /// Un jour sans année (« 01-12 ») : `jour_mois` au format MM-JJ.
    fn jour(&mut self, texte: &str, mm_jj: &str, x0: f64, y: f64) {
        let l = 0.008 * texte.chars().count() as f64;
        let j = self.mot(texte, x0, x0 + l, y);
        j["jour_mois"] = json!(mm_jj);
    }
}

fn lire(jetons: &[Value], extra: Value) -> Value {
    let mut e = json!({
        "jetons": jetons,
        "grille": grille(),
        "pack": pack(),
        "natures": natures(),
        "banques": [{"code": "08", "nom": "Banque fictive des essais", "enseignes": []}],
        "mots_de_banque": ["Banque", "Bank", "بنك", "مصرف"]
    });
    for (k, v) in extra.as_object().unwrap() {
        e[k] = v.clone();
    }
    let s = malica_sudoku::releve_json(&e.to_string());
    serde_json::from_str(&s).expect("sortie lisible")
}

fn champ<'a>(o: &'a Value, code: &str) -> &'a Value {
    &o["champs"][code]
}

fn aucun_prouve(o: &Value) -> bool {
    let tout = o.to_string();
    !tout.contains("\"statut\":\"prouve\"")
}

/* ============================================ LE RELEVÉ DE LA BANQUE DU JASMIN ===== */

/// Une ligne du relevé : jour (MM-JJ), libellé principal, sous-colonne, débit ou crédit.
struct Ligne {
    jour: &'static str,
    libelle: &'static str,
    second: &'static str,
    debit: Option<(&'static str, i64)>,
    credit: Option<(&'static str, i64)>,
}

fn l(
    jour: &'static str,
    libelle: &'static str,
    second: &'static str,
    debit: Option<(&'static str, i64)>,
    credit: Option<(&'static str, i64)>,
) -> Ligne {
    Ligne {
        jour,
        libelle,
        second,
        debit,
        credit,
    }
}

fn lignes_du_jasmin() -> Vec<Ligne> {
    vec![
        l(
            "01",
            "PRLV LOYER SCI ESSAI",
            "632767393D",
            Some(("2 500,000", 2_500_000)),
            None,
        ),
        // « VT » seul dit le virement (énoncé du 20 décembre 2026).
        l(
            "02",
            "VT LOYER DEC",
            "",
            Some(("4 596,404", 4_596_404)),
            None,
        ),
        l(
            "03",
            "BIJOUTERIE ESSAI",
            "IB VIR",
            None,
            Some(("4 750,000", 4_750_000)),
        ),
        l(
            "04",
            "COMMISSION",
            "FRAIS VIREMENT",
            Some(("4,000", 4_000)),
            None,
        ),
        l("04", "T.V.A", "", Some(("0,760", 760)), None),
        l(
            "05",
            "CHQ 0004517",
            "",
            Some(("1 250,000", 1_250_000)),
            None,
        ),
        l(
            "06",
            "RETRAIT DAB 0412",
            "",
            Some(("400,000", 400_000)),
            None,
        ),
        l(
            "08",
            "VERSEMENT ESPECES",
            "VE GUICHET",
            None,
            Some(("2 300,000", 2_300_000)),
        ),
        l(
            "09",
            "TPE5672207313391187",
            "",
            None,
            Some(("1 180,500", 1_180_500)),
        ),
        l(
            "10",
            "COMMISSION",
            "COMMISSION TPE",
            Some(("3,000", 3_000)),
            None,
        ),
        l("10", "T.V.A", "", Some(("0,570", 570)), None),
        l("11", "TSTG 112233", "", Some(("850,000", 850_000)), None),
        l("12", "TOOR 445566", "", None, Some(("600,000", 600_000))),
        l(
            "15",
            "CNSS COTIS T4",
            "",
            Some(("1 120,000", 1_120_000)),
            None,
        ),
        l("16", "FRAIS TENUE CPTE", "", Some(("15,000", 15_000)), None),
        l("16", "T.V.A", "", Some(("2,850", 2_850)), None),
        l(
            "17",
            "VIR RECU CLIENT ESSAI",
            "",
            None,
            Some(("950,000", 950_000)),
        ),
        l(
            "18",
            "PRLV ELECTRICITE",
            "",
            Some(("120,000", 120_000)),
            None,
        ),
    ]
}

// Colonnes de la photo : Date | Libellé (deux sous-colonnes) | Valeur | Débit | Crédit.
const X_DATE: f64 = 0.04;
const X_LIB: f64 = 0.12;
const X_SECOND: f64 = 0.33;
const X_VAL: f64 = 0.50;
const X1_DEBIT: f64 = 0.74;
const X1_CREDIT: f64 = 0.92;

fn jasmin(lignes: &[Ligne], initial: i64, final_: (&str, i64)) -> Vec<Value> {
    let mut p = Piece::new();
    // Le cartouche : l'enseigne bilingue sans étiquette, le RIB, la date en boîte.
    p.mots("BANQUE DU JASMIN", 0.05, 0.04);
    p.mots("بنك الياسمين", 0.05, 0.06);
    p.mot("التاريخ", 0.74, 0.80, 0.04);
    p.mot("/", 0.81, 0.815, 0.04);
    p.mot("Date", 0.82, 0.86, 0.04);
    p.date("18-12-26", "2026-12-18", 0.76, 0.08);
    p.mot("RIB", 0.05, 0.08, 0.10);
    let rib = p.mot("99340940339826711910", 0.09, 0.30, 0.10);
    rib["identifiants"] = json!([{"format": "rib", "valeur": "99340940339826711910", "fin": 20}]);
    p.mots("Titulaire SOCIETE D'ESSAI SARL", 0.05, 0.12);
    // L'en-tête du tableau, sur deux niveaux.
    let y0 = 0.20;
    p.mot("Date", X_DATE, X_DATE + 0.04, y0);
    p.mot("Libellé", X_LIB, X_LIB + 0.06, y0);
    p.mot("Valeur", X_VAL, X_VAL + 0.06, y0);
    p.mot("Mouvements", 0.66, 0.76, y0);
    p.mot("العمليات", 0.78, 0.86, y0);
    let y1 = y0 + 0.016;
    p.mot("Débit", 0.64, 0.69, y1);
    p.mot("مدين", 0.70, 0.74, y1);
    p.mot("Crédit", 0.82, 0.87, y1);
    p.mot("دائن", 0.88, 0.92, y1);
    // L'ancien solde : dans la colonne Crédit, sans « (C) ».
    let mut y = 0.245;
    p.mots("SOLDE AU", X_LIB, y);
    p.date("30-11-26", "2026-11-30", X_LIB + 0.09, y);
    p.montant(&format_mille(initial), initial, X1_CREDIT, y);
    for li in lignes {
        y += 0.025;
        p.jour(
            &format!("{}-12", li.jour),
            &format!("12-{}", li.jour),
            X_DATE,
            y,
        );
        p.mots(li.libelle, X_LIB, y);
        if !li.second.is_empty() {
            p.mots(li.second, X_SECOND, y);
        }
        p.date(
            &format!("2026-12-{}", li.jour),
            &format!("2026-12-{}", li.jour),
            X_VAL,
            y,
        );
        if let Some((t, v)) = li.debit {
            p.montant(t, v, X1_DEBIT, y);
        }
        if let Some((t, v)) = li.credit {
            p.montant(t, v, X1_CREDIT, y);
        }
    }
    // Le pied : « الرصيد SOLDE », « CRÉDITEUR » sous la colonne Débit, le montant sous Crédit.
    y += 0.03;
    p.date("18-12-26", "2026-12-18", X_DATE, y);
    p.mot("الرصيد", X_LIB, X_LIB + 0.05, y);
    p.mot("SOLDE", X_LIB + 0.06, X_LIB + 0.11, y);
    p.mot("CRÉDITEUR", 0.64, 0.72, y);
    p.montant(final_.0, final_.1, X1_CREDIT, y);
    p.jetons
}

fn format_mille(v: i64) -> String {
    let ent = v / 1000;
    let dec = v % 1000;
    let s = ent.to_string();
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() {
        if i > 0 && (s.len() - i).is_multiple_of(3) {
            out.push(' ');
        }
        out.push(c);
    }
    format!("{out},{dec:03}")
}

const INITIAL: i64 = 18_450_000;
const FINAL: (&str, i64) = ("17 367,916", 17_367_916);

#[test]
fn le_releve_du_jasmin_se_ferme_et_se_structure() {
    let o = lire(&jasmin(&lignes_du_jasmin(), INITIAL, FINAL), json!({}));
    assert_eq!(o["statut"], "prouve", "{o:#}");
    // Les soldes, et leur sens : par la colonne, puis par le mot.
    assert_eq!(champ(&o, "solde_initial")["valeur"], "18450000");
    assert_eq!(champ(&o, "solde_initial")["statut"], "prouve");
    assert_eq!(champ(&o, "solde_initial_sens")["valeur"], "credit");
    assert_eq!(champ(&o, "solde_final")["valeur"], "17367916");
    assert_eq!(champ(&o, "solde_final")["statut"], "prouve");
    assert_eq!(champ(&o, "solde_final_sens")["valeur"], "credit");
    assert_eq!(champ(&o, "solde_initial_date")["valeur"], "2026-11-30");
    assert_eq!(champ(&o, "solde_final_date")["valeur"], "2026-12-18");
    // L'en-tête : la date sous son étiquette bilingue, la banque par son enseigne.
    assert_eq!(champ(&o, "date_edition")["valeur"], "2026-12-18", "{o:#}");
    assert_eq!(
        champ(&o, "banque_nom")["valeur"],
        "BANQUE DU JASMIN",
        "{o:#}"
    );
    // Le code 99 du RIB est fictif (absent des banques du pack) : l'enseigne imprimée reste
    // seule, sans nom déduit du code.
    assert_eq!(champ(&o, "banque_nom")["statut"], "conforme");
    // Les preuves jouées.
    for (p, v) in [
        ("P01", "ferme"),
        ("P07", "ferme"),
        ("P12", "ferme"),
        ("P14", "ferme"),
    ] {
        assert_eq!(o["preuves"][p], v, "{p} : {o:#}");
    }
    let lignes = o["lignes"].as_array().unwrap();
    assert_eq!(lignes.len(), 18, "{o:#}");
    // Aucune ancre ne devient un libellé.
    for li in lignes {
        let t = li["ligne_libelle"]["valeur"].as_str().unwrap_or("");
        assert!(!t.contains("SOLDE"), "ancre lue en libellé : {t}");
        // Un champ de texte n'est jamais « prouvé ».
        for c in [
            "ligne_libelle",
            "ligne_libelle_complementaire",
            "ligne_nature",
        ] {
            if let Some(s) = li[c]["statut"].as_str() {
                assert_ne!(s, "prouve", "{c} prouvé");
            }
        }
    }
    let ligne = |i: usize| &lignes[i];
    // Le jour sans année, daté par sa date de valeur.
    assert_eq!(ligne(0)["ligne_date_operation"]["valeur"], "2026-12-01");
    assert_eq!(ligne(0)["ligne_date_valeur"]["valeur"], "2026-12-01");
    assert_eq!(ligne(0)["ligne_libelle"]["valeur"], "PRLV LOYER SCI ESSAI");
    assert_eq!(
        ligne(0)["ligne_libelle_complementaire"]["valeur"],
        "632767393D"
    );
    assert_eq!(ligne(0)["ligne_nature"]["valeur"], "prelevement");
    assert_eq!(ligne(0)["ligne_debit"]["valeur"], "2500000");
    assert_eq!(ligne(0)["ligne_debit"]["statut"], "prouve");
    assert_eq!(ligne(0)["ligne_sens"]["valeur"], "debit");
    assert_eq!(ligne(1)["ligne_nature"]["valeur"], "virement");
    assert_eq!(ligne(1)["ligne_libelle"]["valeur"], "VT LOYER DEC");
    assert_eq!(ligne(2)["ligne_credit"]["valeur"], "4750000");
    assert_eq!(ligne(2)["ligne_libelle"]["valeur"], "BIJOUTERIE ESSAI");
    assert_eq!(ligne(2)["ligne_nature"]["valeur"], "virement");
    assert_eq!(ligne(3)["ligne_nature"]["valeur"], "commission");
    assert_eq!(ligne(4)["ligne_nature"]["valeur"], "tva");
    assert_eq!(ligne(5)["ligne_nature"]["valeur"], "cheque");
    assert_eq!(ligne(5)["ligne_numero_cheque"]["valeur"], "0004517");
    assert_eq!(ligne(6)["ligne_nature"]["valeur"], "retrait_especes");
    assert_eq!(ligne(6)["ligne_reference"]["valeur"], "0412");
    assert_eq!(ligne(7)["ligne_nature"]["valeur"], "versement_especes");
    assert_eq!(ligne(8)["ligne_nature"]["valeur"], "paiement_carte");
    assert_eq!(ligne(8)["ligne_reference"]["valeur"], "5672207313391187");
    assert_eq!(ligne(13)["ligne_nature"]["valeur"], "cotisation_sociale");
    assert_eq!(ligne(14)["ligne_nature"]["valeur"], "frais_tenue_compte");
    // Des chaînes opaques sans mot reconnu : libellé brut, aucune nature forcée.
    assert_eq!(ligne(11)["ligne_libelle"]["valeur"], "TSTG 112233");
    assert_eq!(ligne(12)["ligne_libelle"]["valeur"], "TOOR 445566");
    assert!(ligne(11)["ligne_nature"].is_null(), "TSTG : {}", ligne(11));
    assert!(ligne(12)["ligne_nature"].is_null(), "TOOR : {}", ligne(12));
    assert_eq!(ligne(11)["ligne_reference"]["valeur"], "112233");
}

#[test]
fn le_releve_du_jasmin_se_lit_sans_ses_dates_de_valeur_par_sa_periode() {
    // Sans la colonne Valeur, le jour sans année se date par la période (ancien et nouveau
    // solde datés) : une seule année l'y met.
    let jetons: Vec<Value> = jasmin(&lignes_du_jasmin(), INITIAL, FINAL)
        .into_iter()
        .filter(|j| !j["texte"].as_str().unwrap().starts_with("2026-12-") && j["texte"] != "Valeur")
        .collect();
    let o = lire(&jetons, json!({}));
    assert_eq!(o["statut"], "prouve", "{o:#}");
    assert_eq!(
        o["lignes"][17]["ligne_date_operation"]["valeur"],
        "2026-12-18"
    );
}

/// La même pièce telle qu'un lecteur latin seul la rend depuis la photo (mesure du 21 décembre
/// 2026) : sans les mots arabes de l'en-tête, « Débit » et « Crédit » alignés à gauche au-dessus
/// de montants alignés à droite ; le jour d'opération d'une ligne illisible (« 1l-12 »), sa date
/// de valeur lue ; au pied, la date sous « Valeur » et la mention légale sur la ligne de base de
/// « SOLDE CRÉDITEUR ».
fn photo_latine(alterer: Option<(&str, &str, i64)>) -> Vec<Value> {
    let mut jetons: Vec<Value> = jasmin(&lignes_du_jasmin(), INITIAL, FINAL)
        .into_iter()
        .filter(|j| !["مدين", "دائن", "العمليات", "الرصيد"].contains(&j["texte"].as_str().unwrap()))
        .collect();
    for j in jetons.iter_mut() {
        // Comme sur la photo : chaque titre finit bien avant le bord droit de ses montants.
        if j["texte"] == "Débit" {
            j["x0"] = json!(0.58);
            j["x1"] = json!(0.625);
        }
        if j["texte"] == "Crédit" {
            j["x0"] = json!(0.80);
            j["x1"] = json!(0.85);
        }
        if j["texte"] == "11-12" {
            j["texte"] = json!("1l-12");
            j.as_object_mut().unwrap().remove("jour_mois");
        }
        if let Some((texte, nouveau, v)) = alterer {
            if j["texte"] == texte {
                j["texte"] = json!(nouveau);
                j["montants"] = json!([{"v": v, "forte": true}]);
            }
        }
    }
    let pied = jetons
        .iter()
        .rposition(|j| j["texte"] == "18-12-26")
        .expect("la date du pied");
    let y = (jetons[pied]["y0"].as_f64().unwrap() + jetons[pied]["y1"].as_f64().unwrap()) / 2.0;
    jetons[pied]["x0"] = json!(X_VAL - 0.09);
    jetons[pied]["x1"] = json!(X_VAL - 0.026);
    let mut p = Piece::new();
    p.jetons = jetons;
    p.mots("Prière de nous", 0.02, y);
    p.jetons
}

#[test]
fn la_photo_lue_par_un_lecteur_latin_seul_se_prouve() {
    let o = lire(&photo_latine(None), json!({}));
    assert_eq!(o["statut"], "prouve", "{o:#}");
    assert_eq!(o["lignes"].as_array().unwrap().len(), 18, "{o:#}");
    // Les débits restent au débit malgré l'en-tête aligné à gauche.
    assert_eq!(o["lignes"][0]["ligne_debit"]["valeur"], "2500000", "{o:#}");
    assert_eq!(o["lignes"][3]["ligne_debit"]["valeur"], "4000", "{o:#}");
    // La ligne sans jour lisible : son montant et sa date de valeur, pas de date d'opération.
    let tstg = o["lignes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|l| l["ligne_debit"]["valeur"] == "850000")
        .expect("la ligne TSTG");
    assert_eq!(tstg["ligne_date_valeur"]["valeur"], "2026-12-11", "{o:#}");
    assert!(tstg["ligne_date_operation"].is_null(), "{o:#}");
    // Le pied : le nouveau solde, malgré la mention légale à sa gauche.
    assert_eq!(champ(&o, "solde_final")["valeur"], "17367916");
    assert_eq!(champ(&o, "solde_final_sens")["valeur"], "credit");
    assert_eq!(champ(&o, "solde_final_date")["valeur"], "2026-12-18");
}

/// Le pied d'une photo qui se courbe, sur une pièce bilingue (21 décembre 2026) : « الرصيد »,
/// plus haut que les mots latins, est posé juste au-dessus de « SOLDE », et la gauche du pied
/// (« Prière de nous », « SOLDE ») descend un peu sous « CRÉDITEUR 17 367,916 ». Le mot arabe ne
/// fait pas de pont : la rangée latine reste entière et le nouveau solde se lit.
fn pied_courbe_sous_une_etiquette_arabe(jetons: &mut Vec<Value>) {
    let solde = jetons
        .iter()
        .rposition(|j| j["texte"] == "SOLDE")
        .expect("SOLDE au pied");
    let y = (jetons[solde]["y0"].as_f64().unwrap() + jetons[solde]["y1"].as_f64().unwrap()) / 2.0;
    let (x0, x1) = (jetons[solde]["x0"].clone(), jetons[solde]["x1"].clone());
    for j in jetons.iter_mut() {
        let cy = (j["y0"].as_f64().unwrap() + j["y1"].as_f64().unwrap()) / 2.0;
        let t = j["texte"].as_str().unwrap();
        if (cy - y).abs() < 1e-9 && ["SOLDE", "Prière", "de", "nous"].contains(&t) {
            j["y0"] = json!(cy + 0.45 * H - H / 2.0);
            j["y1"] = json!(cy + 0.45 * H + H / 2.0);
        }
    }
    let o = jetons.len() as u32;
    jetons.push(json!({
        "page": 1, "ordinal": o, "texte": "الرصيد",
        "x0": x0, "x1": x1, "y0": y - 1.45 * H, "y1": y + 0.55 * H, "montants": []
    }));
}

#[test]
fn le_pied_courbe_sous_une_etiquette_arabe_garde_son_nouveau_solde() {
    let mut jetons = photo_latine(None);
    pied_courbe_sous_une_etiquette_arabe(&mut jetons);
    let o = lire(&jetons, json!({}));
    assert_eq!(o["statut"], "prouve", "{o:#}");
    assert_eq!(champ(&o, "solde_final")["valeur"], "17367916");
    assert_eq!(champ(&o, "solde_final_sens")["valeur"], "credit");
}

#[test]
fn le_pied_courbe_altere_ne_prouve_rien() {
    let mut jetons = photo_latine(Some(("850,000", "860,000", 860_000)));
    pied_courbe_sous_une_etiquette_arabe(&mut jetons);
    assert!(aucun_prouve(&lire(&jetons, json!({}))));
}

#[test]
fn la_photo_latine_alteree_sur_sa_ligne_sans_jour_ne_prouve_rien() {
    let o = lire(
        &photo_latine(Some(("850,000", "860,000", 860_000))),
        json!({}),
    );
    assert!(aucun_prouve(&o), "{o:#}");
}

#[test]
fn chaque_chiffre_altere_casse_la_preuve() {
    // 0FP : chaque montant de ligne altéré d'une unité de chiffre ne se prouve jamais.
    let base = lignes_du_jasmin();
    for i in 0..base.len() {
        for delta in [9, 90, 900, 9_000, 90_000] {
            let mut ls = lignes_du_jasmin();
            if let Some((t, v)) = ls[i].debit {
                ls[i].debit = Some((t, v + delta));
            }
            if let Some((t, v)) = ls[i].credit {
                ls[i].credit = Some((t, v + delta));
            }
            let o = lire(&jasmin(&ls, INITIAL, FINAL), json!({}));
            assert_ne!(o["statut"], "prouve", "ligne {i} +{delta}");
            assert!(aucun_prouve(&o), "ligne {i} +{delta} : {o}");
        }
    }
    // L'ancien et le nouveau solde altérés.
    let o = lire(&jasmin(&base, INITIAL + 1_000, FINAL), json!({}));
    assert!(aucun_prouve(&o), "{o}");
    let o = lire(
        &jasmin(&base, INITIAL, ("17 367,917", 17_367_917)),
        json!({}),
    );
    assert!(aucun_prouve(&o), "{o}");
}

#[test]
fn une_ligne_otee_ou_deux_lignes_de_sens_contraire_echangees_cassent_la_preuve() {
    for i in 0..lignes_du_jasmin().len() {
        let mut ls = lignes_du_jasmin();
        ls.remove(i);
        let o = lire(&jasmin(&ls, INITIAL, FINAL), json!({}));
        assert!(aucun_prouve(&o), "ligne {i} ôtée : {o}");
    }
    // Un débit lu dans la colonne Crédit (et l'inverse) : le sens change, la somme casse.
    let mut ls = lignes_du_jasmin();
    let (d, c) = (ls[0].debit.take(), ls[2].credit.take());
    ls[0].credit = d;
    ls[2].debit = c;
    let o = lire(&jasmin(&ls, INITIAL, FINAL), json!({}));
    assert!(aucun_prouve(&o), "{o}");
}

#[test]
fn une_lecture_tronquee_ne_prouve_rien() {
    let o = lire(
        &jasmin(&lignes_du_jasmin(), INITIAL, FINAL),
        json!({"tronque": true}),
    );
    assert_eq!(o["statut"], "signale");
    assert!(aucun_prouve(&o), "{o}");
    assert!(o["raison"].as_str().unwrap().contains("tronquée"));
    // Les lignes lues restent affichées.
    assert_eq!(o["lignes"].as_array().unwrap().len(), 18);
}

#[test]
fn un_sens_que_rien_n_imprime_se_fixe_par_la_seule_fermeture() {
    // L'ancien solde dans un cartouche, sans colonne ni mot de sens : seule la fermeture le
    // fixe, et seulement parce qu'elle n'en admet qu'un (crédit).
    let mut jetons: Vec<Value> = jasmin(&lignes_du_jasmin(), INITIAL, FINAL)
        .into_iter()
        .filter(|j| !(j["y0"].as_f64().unwrap() > 0.23 && j["y1"].as_f64().unwrap() < 0.26))
        .collect();
    let mut p = Piece::new();
    p.mots("Ancien solde", 0.05, 0.15);
    p.montant("18 450,000", INITIAL, 0.40, 0.15);
    for mut j in p.jetons {
        j["ordinal"] = json!(1000 + j["ordinal"].as_u64().unwrap());
        jetons.push(j);
    }
    let o = lire(&jetons, json!({}));
    assert_eq!(o["statut"], "prouve", "{o:#}");
    assert_eq!(champ(&o, "solde_initial")["valeur"], "18450000");
    assert_eq!(champ(&o, "solde_initial_sens")["valeur"], "credit");
    assert_eq!(champ(&o, "solde_initial_sens")["statut"], "prouve");
}

/* ========================================= LA CHARTE ANGLAISE, SOLDE PROGRESSIF ===== */

fn charte_anglaise(soldes: &[(&str, i64)]) -> Vec<Value> {
    let mut p = Piece::new();
    p.mots("FICTIVE BANK OF TESTS", 0.05, 0.04);
    p.mots("Date of issue", 0.70, 0.04);
    p.date("05/01/2027", "2027-01-05", 0.86, 0.04);
    p.mots("Opening balance", 0.05, 0.10);
    p.montant("1 000,000", 1_000_000, 0.40, 0.10);
    p.mot("CR", 0.41, 0.43, 0.10);
    // En-tête : Posting date | Description | Debit | Credit | Balance
    let y0 = 0.16;
    p.mots("Posting date", 0.04, y0);
    p.mot("Description", 0.18, 0.28, y0);
    p.mot("Debit", 0.55, 0.60, y0);
    p.mot("Credit", 0.69, 0.75, y0);
    p.mot("Balance", 0.84, 0.91, y0);
    let mouvements: [(&str, &str, Option<(&str, i64)>, Option<(&str, i64)>); 4] = [
        (
            "2026-12-02",
            "WIRE TRANSFER ACME",
            None,
            Some(("500,000", 500_000)),
        ),
        (
            "2026-12-05",
            "POS PAYMENT 4411",
            Some(("120,250", 120_250)),
            None,
        ),
        (
            "2026-12-09",
            "ATM WITHDRAWAL",
            Some(("200,000", 200_000)),
            None,
        ),
        ("2026-12-20", "BANK CHARGES", Some(("5,000", 5_000)), None),
    ];
    let mut y = y0 + 0.03;
    for (k, (d, lib, deb, cre)) in mouvements.iter().enumerate() {
        p.date(d, d, 0.04, y);
        p.mots(lib, 0.18, y);
        if let Some((t, v)) = deb {
            p.montant(t, *v, 0.62, y);
        }
        if let Some((t, v)) = cre {
            p.montant(t, *v, 0.76, y);
        }
        p.montant(soldes[k].0, soldes[k].1, 0.92, y);
        y += 0.025;
    }
    y += 0.01;
    p.mots("Closing balance", 0.18, y);
    p.montant("1 174,750", 1_174_750, 0.92, y);
    p.jetons
}

const SOLDES_ANGLAIS: [(&str, i64); 4] = [
    ("1 500,000", 1_500_000),
    ("1 379,750", 1_379_750),
    ("1 179,750", 1_179_750),
    ("1 174,750", 1_174_750),
];

#[test]
fn la_charte_anglaise_a_solde_progressif_se_prouve_ligne_a_ligne() {
    let o = lire(&charte_anglaise(&SOLDES_ANGLAIS), json!({}));
    assert_eq!(o["statut"], "prouve", "{o:#}");
    assert_eq!(o["preuves"]["P03"], "ferme");
    assert_eq!(champ(&o, "solde_initial")["valeur"], "1000000");
    assert_eq!(champ(&o, "solde_initial_sens")["valeur"], "credit");
    assert_eq!(champ(&o, "solde_final")["valeur"], "1174750");
    assert_eq!(champ(&o, "date_edition")["valeur"], "2027-01-05");
    assert_eq!(champ(&o, "banque_nom")["valeur"], "FICTIVE BANK OF TESTS");
    let lignes = o["lignes"].as_array().unwrap();
    assert_eq!(lignes.len(), 4);
    assert_eq!(lignes[0]["ligne_nature"]["valeur"], "virement");
    assert_eq!(lignes[1]["ligne_nature"]["valeur"], "paiement_carte");
    assert_eq!(lignes[2]["ligne_nature"]["valeur"], "retrait_especes");
    assert_eq!(lignes[3]["ligne_nature"]["valeur"], "frais");
    assert_eq!(lignes[1]["ligne_solde_apres"]["statut"], "prouve");
}

#[test]
fn un_solde_progressif_altere_designe_sa_ligne() {
    let mut soldes = SOLDES_ANGLAIS;
    soldes[1] = ("1 379,760", 1_379_760);
    let o = lire(&charte_anglaise(&soldes), json!({}));
    assert_ne!(o["statut"], "prouve", "{o:#}");
    assert_eq!(o["preuves"]["P03"], "casse");
    assert!(o["ecarts"].as_array().unwrap().contains(&json!(1)), "{o:#}");
    // La ligne d'avant reste prouvée par son propre solde, l'altérée ne l'est pas.
    assert_eq!(o["lignes"][0]["ligne_credit"]["statut"], "prouve");
    assert_eq!(o["lignes"][1]["ligne_debit"]["statut"], "signale");
    // R2 : le solde altéré est parmi les cases à relire, et sa voisine prouvée n'y est pas.
    let refs = |l: usize, champ: &str| o["lignes"][l][champ]["refs"].clone();
    let a_relire = o["a_relire"]
        .as_array()
        .expect("des cases à relire")
        .clone();
    for r in refs(1, "ligne_solde_apres").as_array().unwrap() {
        assert!(a_relire.contains(r), "{o:#}");
    }
    for r in refs(0, "ligne_credit").as_array().unwrap() {
        assert!(!a_relire.contains(r), "{o:#}");
    }
}

/* ===================================================== LA CHARTE ARABE SEULE ===== */

#[test]
fn la_charte_arabe_seule_se_ferme() {
    // Les mots arabes de plusieurs jetons sont rangés par x, donc à rebours : « الرصيد
    // السابق » s'imprime « السابق » à gauche de « الرصيد ».
    let mut p = Piece::new();
    p.mots("مصرف التجارب", 0.70, 0.04);
    let y0 = 0.14;
    p.mot("الرصيد", 0.88, 0.94, y0 - 0.04);
    let _ = p.mot("السابق", 0.80, 0.87, y0 - 0.04);
    p.montant("2 000,000", 2_000_000, 0.30, y0 - 0.04);
    p.mot("دائن", 0.31, 0.35, y0 - 0.04);
    p.mot("التاريخ", 0.88, 0.95, y0);
    p.mot("البيان", 0.60, 0.66, y0);
    p.mot("مدين", 0.36, 0.41, y0);
    p.mot("دائن", 0.20, 0.25, y0);
    let rangs: [(&str, &str, Option<i64>, Option<i64>); 3] = [
        ("2026-12-03", "تحويل", None, Some(300_000)),
        ("2026-12-07", "سحب", Some(150_000), None),
        ("2026-12-10", "عمولة", Some(2_500), None),
    ];
    let mut y = y0 + 0.03;
    for (d, lib, deb, cre) in rangs {
        p.date(d, d, 0.88, y);
        p.mots(lib, 0.60, y);
        if let Some(v) = deb {
            p.montant(&format_mille(v), v, 0.42, y);
        }
        if let Some(v) = cre {
            p.montant(&format_mille(v), v, 0.26, y);
        }
        y += 0.025;
    }
    p.mot("الجديد", 0.80, 0.87, y);
    p.mot("الرصيد", 0.88, 0.94, y);
    p.montant("2 147,500", 2_147_500, 0.26, y);
    let o = lire(&p.jetons, json!({}));
    assert_eq!(o["statut"], "prouve", "{o:#}");
    assert_eq!(champ(&o, "solde_initial")["valeur"], "2000000");
    assert_eq!(champ(&o, "solde_final")["valeur"], "2147500");
    let lignes = o["lignes"].as_array().unwrap();
    assert_eq!(lignes[0]["ligne_nature"]["valeur"], "virement");
    assert_eq!(lignes[1]["ligne_nature"]["valeur"], "retrait_especes");
    assert_eq!(lignes[2]["ligne_nature"]["valeur"], "commission");
    assert_eq!(champ(&o, "banque_nom")["valeur"], "مصرف التجارب");
}

/* ============================================= PLUSIEURS PAGES ET LEURS REPORTS ===== */

fn deux_pages(report: (&str, i64)) -> Vec<Value> {
    let mut p = Piece::new();
    let tete = |p: &mut Piece, y0: f64| {
        p.mot("Date", 0.04, 0.08, y0);
        p.mot("Libellé", 0.15, 0.22, y0);
        p.mot("Débit", 0.60, 0.65, y0);
        p.mot("Crédit", 0.80, 0.86, y0);
    };
    p.mots("BANQUE FICTIVE DES ESSAIS", 0.05, 0.04);
    tete(&mut p, 0.14);
    p.mots("Ancien solde", 0.15, 0.17);
    p.montant("5 000,000", 5_000_000, 0.88, 0.17);
    let page1: [(&str, &str, Option<i64>, Option<i64>); 3] = [
        ("2026-11-02", "VIR RECU", None, Some(1_000_000)),
        ("2026-11-04", "PRLV ASSURANCE", Some(300_000), None),
        ("2026-11-09", "CHQ 1234567", Some(700_000), None),
    ];
    let mut y = 0.20;
    for (d, lib, deb, cre) in page1 {
        p.date(d, d, 0.04, y);
        p.mots(lib, 0.15, y);
        if let Some(v) = deb {
            p.montant(&format_mille(v), v, 0.67, y);
        }
        if let Some(v) = cre {
            p.montant(&format_mille(v), v, 0.88, y);
        }
        y += 0.025;
    }
    p.mots("À reporter", 0.15, y);
    p.montant(report.0, report.1, 0.88, y);
    p.page(2);
    tete(&mut p, 0.06);
    p.mots("Report", 0.15, 0.09);
    p.montant(report.0, report.1, 0.88, 0.09);
    let page2: [(&str, &str, Option<i64>, Option<i64>); 2] = [
        ("2026-11-15", "VERSEMENT ESPECES", None, Some(250_000)),
        ("2026-11-28", "AGIOS", Some(12_345), None),
    ];
    let mut y = 0.12;
    for (d, lib, deb, cre) in page2 {
        p.date(d, d, 0.04, y);
        p.mots(lib, 0.15, y);
        if let Some(v) = deb {
            p.montant(&format_mille(v), v, 0.67, y);
        }
        if let Some(v) = cre {
            p.montant(&format_mille(v), v, 0.88, y);
        }
        y += 0.025;
    }
    p.mots("Total débits", 0.15, y);
    p.montant("1 012,345", 1_012_345, 0.67, y);
    y += 0.025;
    p.mots("Total crédits", 0.15, y);
    p.montant("1 250,000", 1_250_000, 0.88, y);
    y += 0.025;
    p.mots("Nouveau solde", 0.15, y);
    p.montant("5 237,655", 5_237_655, 0.88, y);
    p.jetons
}

#[test]
fn deux_pages_se_ferment_par_leurs_reports_et_leurs_totaux() {
    let o = lire(&deux_pages(("5 000,000", 5_000_000)), json!({}));
    assert_eq!(o["statut"], "prouve", "{o:#}");
    assert_eq!(o["preuves"]["P04"], "ferme");
    assert_eq!(o["preuves"]["P02"], "ferme");
    assert_eq!(o["lignes"].as_array().unwrap().len(), 5);
    assert_eq!(champ(&o, "total_debits")["valeur"], "1012345");
    assert_eq!(o["lignes"][2]["ligne_numero_cheque"]["valeur"], "1234567");
    assert_eq!(o["lignes"][4]["ligne_nature"]["valeur"], "agios");
}

#[test]
fn un_report_faux_casse_la_preuve() {
    let o = lire(&deux_pages(("5 000,001", 5_000_001)), json!({}));
    assert!(aucun_prouve(&o), "{o:#}");
    assert_eq!(o["preuves"]["P04"], "casse");
}

/* ============================================== LA COLONNE SIGNÉE (MONTANT) ===== */

#[test]
fn une_colonne_signee_se_lit_par_ses_signes() {
    let mut p = Piece::new();
    p.mots("Solde initial", 0.05, 0.08);
    p.montant("3 000,000", 3_000_000, 0.40, 0.08);
    p.mot("Créditeur", 0.41, 0.50, 0.08);
    p.mot("Date", 0.04, 0.08, 0.14);
    p.mot("Opération", 0.15, 0.25, 0.14);
    p.mot("Montant", 0.80, 0.88, 0.14);
    // Les valeurs telles que le lecteur les rend (`lireUnMontantImprime`) : « -450,000 » vaut
    // -450000, le moins compris ; le solveur n'en garde que la grandeur et le sens.
    let rangs: [(&str, &str, &str, i64); 3] = [
        ("2026-10-02", "CARTE 0417 PAPETERIE", "-450,000", -450_000),
        ("2026-10-05", "VIR RECU", "+1 200,000", 1_200_000),
        ("2026-10-08", "FRAIS", "-7,500", -7_500),
    ];
    let mut y = 0.17;
    for (d, lib, t, v) in rangs {
        p.date(d, d, 0.04, y);
        p.mots(lib, 0.15, y);
        p.montant(t, v, 0.89, y);
        y += 0.025;
    }
    p.mots("Solde final", 0.15, y);
    p.montant("3 742,500", 3_742_500, 0.89, y);
    let o = lire(&p.jetons, json!({}));
    assert_eq!(o["statut"], "prouve", "{o:#}");
    let lignes = o["lignes"].as_array().unwrap();
    assert_eq!(lignes[0]["ligne_debit"]["valeur"], "450000");
    // Les derniers chiffres de la carte ne sont pas la référence de l'opération.
    assert_eq!(lignes[0]["ligne_nature"]["valeur"], "paiement_carte");
    assert!(lignes[0]["ligne_reference"].is_null(), "{}", lignes[0]);
    assert_eq!(lignes[1]["ligne_credit"]["valeur"], "1200000");
    assert_eq!(lignes[2]["ligne_debit"]["valeur"], "7500");
}

#[test]
fn un_mot_d_ancre_au_milieu_d_un_libelle_reste_un_libelle() {
    let mut ls = lignes_du_jasmin();
    ls[16].libelle = "REGLEMENT SOLDE FACTURE 88";
    let o = lire(&jasmin(&ls, INITIAL, FINAL), json!({}));
    assert_eq!(o["statut"], "prouve", "{o:#}");
    assert_eq!(
        o["lignes"][16]["ligne_libelle"]["valeur"],
        "REGLEMENT SOLDE FACTURE 88"
    );
}

#[test]
fn des_milliers_restes_en_deux_jetons_ne_se_lisent_pas_en_deux_montants() {
    // Le recollage des milliers est l'affaire de la lecture (`recollerLesMilliers`) : si elle
    // l'a manqué, la cellule porte deux lectures et le solveur s'abstient, sans rien prouver.
    let mut jetons = jasmin(&lignes_du_jasmin(), INITIAL, FINAL);
    let k = jetons
        .iter()
        .position(|j| j["texte"] == "4 750,000")
        .unwrap();
    let j = jetons[k].clone();
    let (x0, x1) = (j["x0"].as_f64().unwrap(), j["x1"].as_f64().unwrap());
    jetons[k]["texte"] = json!("750,000");
    jetons[k]["montants"] = json!([{"v": 750_000, "forte": true}]);
    jetons[k]["x0"] = json!(x0 + 0.016);
    let mut quatre = j.clone();
    quatre["ordinal"] = json!(5000);
    quatre["texte"] = json!("4");
    quatre["montants"] = json!([{"v": 4_000, "forte": true}]);
    quatre["x1"] = json!(x0 + 0.008);
    let _ = x1;
    jetons.push(quatre);
    let o = lire(&jetons, json!({}));
    assert!(aucun_prouve(&o), "{o:#}");
}

/* ===================================================== LE NOMBRE D'OPÉRATIONS ===== */

fn jasmin_et_son_compte(compte: &str) -> Vec<Value> {
    let mut jetons = jasmin(&lignes_du_jasmin(), INITIAL, FINAL);
    let mut p = Piece::new();
    p.mots(&format!("Nombre d'opérations : {compte}"), 0.05, 0.97);
    for mut j in p.jetons {
        j["ordinal"] = json!(9000 + j["ordinal"].as_u64().unwrap());
        jetons.push(j);
    }
    jetons
}

#[test]
fn le_nombre_d_operations_imprime_compte_les_lignes_et_se_prouve() {
    let o = lire(&jasmin_et_son_compte("18."), json!({}));
    assert_eq!(o["statut"], "prouve", "{o:#}");
    assert_eq!(champ(&o, "nombre_operations")["valeur"], "18");
    assert_eq!(champ(&o, "nombre_operations")["statut"], "prouve");
}

#[test]
fn un_nombre_d_operations_qui_ne_compte_pas_les_lignes_casse_la_preuve() {
    let o = lire(&jasmin_et_son_compte("19."), json!({}));
    assert!(aucun_prouve(&o), "{o:#}");
    assert_eq!(champ(&o, "nombre_operations")["statut"], "signale");
}

/// Une charte à totaux qui reprennent l'ancien solde, et au nouveau solde imprimé SOUS son
/// étiquette bilingue (puis « au JJ/MM/AAAA ») ; des TVA imprimées avant leur commission, le
/// même jour ; des codes collés par une barre (« CION/VIRT »). Pièce fictive (code 99).
fn charte_des_oliviers(tva_p1: (&str, i64), total_credits: (&str, i64)) -> Vec<Value> {
    oliviers(tva_p1, total_credits, false)
}

/// La même charte, ses totaux écrits un par rangée sous le tableau (« Total des débits »), le
/// montant dans la dernière colonne.
fn oliviers(tva_p1: (&str, i64), total_credits: (&str, i64), un_par_rangee: bool) -> Vec<Value> {
    let mut p = Piece::new();
    p.mots("RELEVÉ DE COMPTE", 0.50, 0.04);
    p.mots("DU", 0.50, 0.06);
    p.date("01/09/2026", "2026-09-01", 0.53, 0.06);
    p.mots("au", 0.62, 0.06);
    p.date("30/09/2026", "2026-09-30", 0.65, 0.06);
    let y0 = 0.20;
    p.mot("DATE", 0.10, 0.14, y0);
    p.mot("LIBELLÉ/RÉFÉRENCE", 0.26, 0.42, y0);
    p.mot("VALEUR", 0.52, 0.58, y0);
    p.mot("DÉBIT", 0.66, 0.71, y0);
    p.mot("CRÉDIT", 0.84, 0.89, y0);
    let mut y = 0.23;
    p.mots("Solde au", 0.17, y);
    p.date("31/08/2026", "2026-08-31", 0.24, y);
    p.montant("1 000,000", 1_000_000, 0.943, y);
    let lignes: [(&str, &str, &str, i64); 7] = [
        ("11/09/2026", "CION/VIRT INTERNET", "2,856", 2_856),
        ("11/09/2026", "TE FAV/PRESTATAIRE", "179,500", 179_500),
        ("14/09/2026", "TVA SUR SERVICE P2P3 09/26", "1,235", 1_235),
        ("14/09/2026", "CION SERVICE P1 09/26", "12,500", 12_500),
        ("14/09/2026", "CION SERVICE P2P3 09/26", "6,500", 6_500),
        ("14/09/2026", "TVA SUR SERVICE P1 09/26", tva_p1.0, tva_p1.1),
        ("22/09/2026", "PLV DECLARATION 09/2026", "30,000", 30_000),
    ];
    for (d, lib, m, v) in lignes {
        y += 0.02;
        let iso = format!("{}-{}-{}", &d[6..], &d[3..5], &d[..2]);
        p.date(d, &iso, 0.10, y);
        p.mots(lib, 0.17, y);
        p.date(d, &iso, 0.52, y);
        p.montant(m, v, 0.765, y);
    }
    let debits: i64 = 2_856 + 179_500 + 1_235 + 12_500 + 6_500 + tva_p1.1 + 30_000;
    y += 0.025;
    if un_par_rangee {
        p.mots("Total des débits", 0.72, y);
        p.montant(&format_mille(debits), debits, 0.943, y);
        y += 0.02;
        p.mots("Total des crédits", 0.72, y);
        p.montant(total_credits.0, total_credits.1, 0.943, y);
    } else {
        p.mot("TOTAUX", 0.485, 0.547, y);
        p.mot("الجملة", 0.56, 0.59, y);
        p.montant(&format_mille(debits), debits, 0.765, y);
        p.montant(total_credits.0, total_credits.1, 0.943, y);
    }
    y += 0.04;
    p.mots("RELEVÉ D'IDENTITÉ BANCAIRE", 0.10, y);
    p.mot("SOLDE", 0.462, 0.496, y);
    p.mot("الجديد", 0.503, 0.543, y);
    p.mot("الرصيد", 0.55, 0.59, y);
    y += 0.016;
    let solde = 1_000_000 - debits;
    p.montant(&format_mille(solde), solde, 0.943, y);
    y += 0.016;
    p.mot("au", 0.47, 0.485, y);
    p.date("30/09/2026", "2026-09-30", 0.49, y);
    p.jetons
}

#[test]
fn les_totaux_qui_reprennent_l_ancien_solde_et_le_solde_sous_son_etiquette_se_prouvent() {
    let o = lire(
        &charte_des_oliviers(("2,375", 2_375), ("1 000,000", 1_000_000)),
        json!({}),
    );
    assert_eq!(o["statut"], "prouve", "{o:#}");
    for p in ["P01", "P02", "P14"] {
        assert_eq!(o["preuves"][p], "ferme", "{p} : {o:#}");
    }
    assert_eq!(champ(&o, "solde_final")["valeur"], "765034", "{o:#}");
    assert_eq!(champ(&o, "solde_final")["statut"], "prouve");
    assert_eq!(champ(&o, "solde_final_date")["valeur"], "2026-09-30");
    assert_eq!(champ(&o, "total_credits")["statut"], "prouve");
    let lignes = o["lignes"].as_array().unwrap();
    let nature = |i: usize| lignes[i]["ligne_nature"]["valeur"].clone();
    // La première forme du libellé l'emporte, une barre sépare deux mots.
    assert_eq!(nature(0), "commission");
    assert_eq!(nature(1), "virement");
    assert_eq!(nature(2), "tva");
    assert_eq!(nature(3), "commission");
    assert_eq!(nature(5), "tva");
    assert_eq!(nature(6), "prelevement");
    // « 09/2026 » est un mois, pas une référence.
    assert!(lignes[6]["ligne_reference"].is_null(), "{}", lignes[6]);
}

#[test]
fn une_tva_sans_sa_base_du_jour_casse_p14() {
    // 2,385 n'est 19 % d'aucune commission du jour : P14 casse, rien n'est inventé.
    let o = lire(
        &charte_des_oliviers(("2,385", 2_385), ("1 000,000", 1_000_000)),
        json!({}),
    );
    assert_eq!(o["preuves"]["P14"], "casse", "{o:#}");
    // Une TVA qu'aucune base ne justifie ne laisse rien prouvé, même quand le relevé se ferme.
    assert!(aucun_prouve(&o), "{o:#}");
}

#[test]
fn des_tva_plus_nombreuses_que_leurs_frais_du_jour_se_refusent_vite() {
    // Onze commissions de 4,000 et douze TVA de 0,760 le même jour : une TVA reste sans base.
    // Le couplage est polynomial : la réponse vient sans parcourir les 12! affectations.
    let mut ls: Vec<Ligne> = Vec::new();
    for _ in 0..11 {
        ls.push(l("04", "COMMISSION", "", Some(("4,000", 4_000)), None));
    }
    for _ in 0..12 {
        ls.push(l("04", "T.V.A", "", Some(("0,760", 760)), None));
    }
    let final_ = INITIAL - 11 * 4_000 - 12 * 760;
    let texte = format_mille(final_);
    let debut = std::time::Instant::now();
    let o = lire(&jasmin(&ls, INITIAL, (&texte, final_)), json!({}));
    assert!(debut.elapsed().as_secs_f64() < 2.0, "{:?}", debut.elapsed());
    assert_eq!(o["preuves"]["P14"], "casse", "{o:#}");
    assert!(aucun_prouve(&o), "{o:#}");
}

#[test]
fn des_totaux_qui_ne_tiennent_ni_avec_ni_sans_l_ancien_solde_ne_prouvent_rien() {
    let o = lire(
        &charte_des_oliviers(("2,375", 2_375), ("1 000,001", 1_000_001)),
        json!({}),
    );
    assert!(aucun_prouve(&o), "{o:#}");
}

#[test]
fn un_total_par_rangee_sous_le_tableau_se_lit_quelle_que_soit_sa_colonne() {
    let o = lire(
        &oliviers(("2,375", 2_375), ("1 000,000", 1_000_000), true),
        json!({}),
    );
    assert_eq!(o["statut"], "prouve", "{o:#}");
    assert_eq!(champ(&o, "total_debits")["valeur"], "234966", "{o:#}");
    assert_eq!(champ(&o, "total_debits")["statut"], "prouve");
    assert_eq!(champ(&o, "total_credits")["statut"], "prouve");
}

/// R2 (23 décembre 2026) : un en-tête mal lu (« Crédt ») perd sa colonne, et le relevé ne se
/// ferme plus. Le solveur nomme alors, pour une relecture en grand, les seuls jetons de l'en-tête
/// qui ne nomment aucune colonne ; jamais un jeton déjà reconnu, rien d'un relevé qui se ferme.
#[test]
fn un_en_tete_mal_lu_nomme_ses_jetons_a_relire() {
    let mut jetons = photo_latine(None);
    let credit = jetons
        .iter()
        .position(|j| j["texte"] == "Crédit")
        .expect("l'en-tête Crédit");
    jetons[credit]["texte"] = json!("Crédt");
    let o = lire(&jetons, json!({}));
    assert_ne!(o["statut"], "prouve", "{o:#}");
    assert_eq!(
        o["a_relire"],
        json!([{"page": jetons[credit]["page"], "ordinal": jetons[credit]["ordinal"]}]),
        "{o:#}"
    );
    let lu = lire(&photo_latine(None), json!({}));
    assert!(lu.get("a_relire").is_none(), "{lu:#}");
}

/* =================================== UNE OPÉRATION PERDUE N'EST JAMAIS PROUVÉE ===== */

/// Un relevé sans solde progressif, sans totaux ni nombre d'opérations : un chèque remis et le
/// même impayé s'y annulent.
fn releve_a_somme_nulle() -> Vec<Value> {
    let lignes = vec![
        l(
            "02",
            "VERSEMENT ESPECES",
            "",
            None,
            Some(("500,000", 500_000)),
        ),
        l(
            "05",
            "REMISE CHQ 0004517",
            "",
            None,
            Some(("750,000", 750_000)),
        ),
        l(
            "09",
            "CHQ IMPAYE 0004517",
            "",
            Some(("750,000", 750_000)),
            None,
        ),
        l(
            "12",
            "PRLV ELECTRICITE",
            "",
            Some(("120,000", 120_000)),
            None,
        ),
    ];
    jasmin(&lignes, 1_000_000, ("1 380,000", 1_380_000))
}

/// Le jeton illisible : sa date, ses montants perdus, son texte abîmé.
fn illisible(j: &mut Value, texte: &str) {
    j["texte"] = json!(texte);
    j["montants"] = json!([]);
    for k in ["date", "jour_mois"] {
        j.as_object_mut().unwrap().remove(k);
    }
}

fn sur_la_rangee_de(jetons: &[Value], mot: &str) -> Vec<usize> {
    let y = jetons.iter().find(|j| j["texte"] == mot).unwrap()["y0"].clone();
    (0..jetons.len())
        .filter(|&i| jetons[i]["y0"] == y)
        .collect()
}

#[test]
fn deux_operations_qui_s_annulent_et_se_perdent_interdisent_la_preuve() {
    let jetons = releve_a_somme_nulle();
    let o = lire(&jetons, json!({}));
    assert_eq!(o["statut"], "prouve", "{o}");
    assert_eq!(o["lignes"].as_array().unwrap().len(), 4);

    // les dates des deux chèques illisibles : leurs montants restent sous leur colonne
    let mut sans_dates = jetons.clone();
    let mut montants = Vec::new();
    for mot in ["REMISE", "IMPAYE"] {
        for i in sur_la_rangee_de(&jetons, mot) {
            if jetons[i]["date"].is_string() || jetons[i]["jour_mois"].is_string() {
                illisible(&mut sans_dates[i], "0B-1Z");
            } else if jetons[i]["montants"] != json!([]) {
                montants.push(json!({"page": 1, "ordinal": jetons[i]["ordinal"]}));
            }
        }
    }
    let o = lire(&sans_dates, json!({}));
    assert_eq!(o["statut"], "signale", "{o}");
    assert!(aucun_prouve(&o), "{o}");
    for r in &montants {
        assert!(o["a_relire"].as_array().unwrap().contains(r), "{r} : {o}");
    }

    // leurs montants illisibles, leurs dates bien lues
    let mut sans_montants = jetons.clone();
    for mot in ["REMISE", "IMPAYE"] {
        for i in sur_la_rangee_de(&jetons, mot) {
            if jetons[i]["montants"] != json!([]) {
                illisible(&mut sans_montants[i], "7S0,000");
            }
        }
    }
    let o = lire(&sans_montants, json!({}));
    assert_eq!(o["statut"], "signale", "{o}");
    assert!(aucun_prouve(&o), "{o}");
}

/// Un à trois jetons des opérations rendus illisibles, toutes les combinaisons : le relevé ne se
/// prouve que complet.
#[test]
fn un_a_trois_jetons_illisibles_ne_prouvent_jamais_un_releve_incomplet() {
    let jetons = releve_a_somme_nulle();
    let cibles: Vec<usize> = ["VERSEMENT", "REMISE", "IMPAYE", "ELECTRICITE"]
        .iter()
        .flat_map(|m| sur_la_rangee_de(&jetons, m))
        .filter(|&i| {
            jetons[i]["date"].is_string()
                || jetons[i]["jour_mois"].is_string()
                || jetons[i]["montants"] != json!([])
        })
        .collect();
    assert_eq!(cibles.len(), 12);
    let mut joues = 0;
    for masque in 1u32..1 << cibles.len() {
        if masque.count_ones() > 3 {
            continue;
        }
        let mut p = jetons.clone();
        for (b, &i) in cibles.iter().enumerate() {
            if masque >> b & 1 == 1 {
                let montant = jetons[i]["montants"] != json!([]);
                illisible(&mut p[i], if montant { "7S0,000" } else { "0B-1Z" });
            }
        }
        let o = lire(&p, json!({}));
        joues += 1;
        assert!(
            o["statut"] != "prouve" || o["lignes"].as_array().unwrap().len() == 4,
            "relevé incomplet prouvé : {o}"
        );
    }
    assert_eq!(joues, 12 + 66 + 220);
}
