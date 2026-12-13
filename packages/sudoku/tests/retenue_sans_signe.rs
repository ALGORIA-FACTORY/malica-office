//! La retenue à la source et l'acompte, imprimés AVEC ou SANS signe moins : le moteur prouve
//! le net à payer et la retenue quand l'ÉQUATION FERME avec UNE SEULE lecture du signe, jamais
//! sinon (zéro fausse preuve : la décision du 2 novembre 2026 l'emporte sur les pièces gagnées).
//!
//! La grille est celle que la base livre (`grille_facture_en_base.json`) à laquelle on ajoute,
//! comme les migrations 20261230090000 et 20261231399300 le font, le champ de la retenue, la
//! preuve M04 qui la nomme et les variantes M06 à M13 (net lu avec ou sans signe, retenue
//! contre le barème `retenue` du référentiel). Les taux du barème sont ceux du PACK D'ESSAI :
//! ils n'existent que dans ces tests (R4) ; le moteur n'en connaît aucun.
//!
//! Chaque variante se joue seule, comme `resoudreLaPiece` : ce que l'on vérifie est quelles
//! variantes PROUVENT la pièce, et ce qu'elles lisent.

mod commun;

use commun::jeux::{en_base, par_variante};
use commun::{jeton, valeur};
use serde_json::{json, Value};

/// Les champs dont le signe imprimé est dit par la preuve du net.
const SIGNES: [&str; 2] = ["montant_retenue_source", "acomptes_deduits"];

/// HT 400,000 + TVA 19 % 76,000 = 476,000 ; timbre 1,000.
const HT: i64 = 400_000;
const TVA: i64 = 76_000;
const TTC_HORS_TIMBRE: i64 = 476_000;
const TIMBRE: i64 = 1_000;
const TTC_AVEC_TIMBRE: i64 = 477_000;

fn somme(code: &str, variante: &str, regle: &str, expression: Value) -> Value {
    json!({"code": code, "regle": regle, "genre": "arithmetique", "statut": "defaut_a_valider",
           "variante": variante, "partielle": false, "expression": expression})
}

/// La grille et le pack tels que les migrations les livrent, retenue comprise.
fn contexte() -> (Value, Value) {
    let (mut grille, mut pack) = en_base();
    grille["champs"].as_array_mut().unwrap().push(json!({
        "code": "montant_retenue_source", "type": "montant",
        "reperes_fr": ["Retenue à la source"], "reperes_ar": [], "format_code": null
    }));
    let preuves = grille["preuves"].as_array_mut().unwrap();
    // M04 nomme sa retenue (20261230090000), et la lit en négatif.
    for p in preuves.iter_mut().filter(|p| p["code"] == "M04") {
        p["expression"] = json!({"op": "somme", "role": "ttc", "total": "net_a_payer",
            "parties": ["total_ttc", "droit_timbre?", "montant_retenue_source?", "acomptes_deduits?"],
            "retenue": "montant_retenue_source", "imprimes_negatifs": SIGNES});
    }
    let annoncee = "montant_retenue_source";
    let noyau_avec = json!({"op": "somme", "total": "total_ttc",
        "parties": ["total_ht", "montant_tva_par_taux", "montant_fodec?", "droit_timbre?"], "si_annoncee": annoncee});
    let noyau_hors = json!({"op": "somme", "total": "total_ttc",
        "parties": ["total_ht", "montant_tva_par_taux", "montant_fodec?"], "si_annoncee": annoncee});
    let net = |parties: Value, signes: &str| {
        json!({"op": "somme", "role": "ttc", "total": "net_a_payer", "parties": parties,
               "retenue": "montant_retenue_source", "si_annoncee": annoncee, signes: SIGNES})
    };
    let taux = json!({"op": "taux", "montant": "montant_retenue_source?", "base": "total_ttc",
                      "bareme": "retenue", "si_annoncee": annoncee});
    preuves.extend([
        somme(
            "M06",
            "ttc_avec_timbre_retenue",
            "noyau",
            noyau_avec.clone(),
        ),
        somme(
            "M07",
            "ttc_avec_timbre_retenue",
            "net sans signe",
            net(
                json!([
                    "total_ttc",
                    "-montant_retenue_source?",
                    "-acomptes_deduits?"
                ]),
                "imprimes_positifs",
            ),
        ),
        somme("M08", "ttc_avec_timbre_retenue_signee", "noyau", noyau_avec),
        somme(
            "M09",
            "ttc_avec_timbre_retenue_signee",
            "net signé",
            net(
                json!(["total_ttc", "montant_retenue_source?", "acomptes_deduits?"]),
                "imprimes_negatifs",
            ),
        ),
        somme("M10", "ttc_hors_timbre_retenue", "noyau", noyau_hors),
        somme(
            "M11",
            "ttc_hors_timbre_retenue",
            "net sans signe",
            net(
                json!([
                    "total_ttc",
                    "droit_timbre?",
                    "-montant_retenue_source?",
                    "-acomptes_deduits?"
                ]),
                "imprimes_positifs",
            ),
        ),
        somme("M12", "ttc_avec_timbre_retenue", "taux", taux.clone()),
        somme("M13", "ttc_hors_timbre_retenue", "taux", taux),
    ]);
    // Le barème `retenue` du référentiel (`ref.retenues_au_reglement`), valeurs d'essai.
    pack["baremes"]["retenue"] = json!([
        {"code": "RAS_A", "ppm": 10000},
        {"code": "RAS_B", "ppm": 15000},
        {"code": "RAS_C", "ppm": 30000}
    ]);
    (grille, pack)
}

/// `ttc_dans_le_timbre` : la facture imprime le timbre dans le TTC (« avec ») ou après (« hors »).
/// `retenue` / `acompte` : (texte imprimé, valeur lue avec son signe). `net` : le net imprimé.
struct Facture {
    avec_timbre: bool,
    retenue: Option<(&'static str, i64)>,
    acompte: Option<(&'static str, i64)>,
    net: i64,
}

impl Facture {
    fn jetons(&self) -> Vec<Value> {
        let ttc = if self.avec_timbre {
            TTC_AVEC_TIMBRE
        } else {
            TTC_HORS_TIMBRE
        };
        let mut n = 0;
        let mut y = 0.30;
        let mut v = Vec::new();
        let mut poser = |texte: &str, montant: i64| {
            v.push(jeton(n, texte, 0.6, y, &[(montant, true)]));
            n += 1;
            y += 0.03;
        };
        poser("Total HT 400,000", HT);
        poser("TVA 19% 76,000", TVA);
        if self.avec_timbre {
            poser("Timbre fiscal 1,000", TIMBRE);
        }
        poser(&format!("Total TTC {}", milli(ttc)), ttc);
        if let Some((t, m)) = self.retenue {
            poser(t, m);
        }
        if !self.avec_timbre {
            poser("Timbre fiscal 1,000", TIMBRE);
        }
        if let Some((t, m)) = self.acompte {
            poser(t, m);
        }
        poser(&format!("Net à payer {}", milli(self.net)), self.net);
        v
    }
}

fn milli(v: i64) -> String {
    format!("{},{:03}", v / 1000, (v % 1000).abs())
}

/// Les variantes qui PROUVENT la pièce : (nom, retenue lue, acompte lu, net lu).
fn prouvees(f: &Facture) -> Vec<(String, i64, i64, i64)> {
    let (grille, pack) = contexte();
    par_variante(&f.jetons(), &grille, &pack)
        .into_iter()
        .filter(|(_, o)| o["issue"] == "prouvee")
        .map(|(n, o)| {
            (
                n,
                valeur(&o, "montant_retenue_source"),
                valeur(&o, "acomptes_deduits"),
                valeur(&o, "net_a_payer"),
            )
        })
        .collect()
}

/// Les variantes qui LISENT la retenue ou l'acompte : à preuve égale, l'adaptateur garde celle-là
/// (la variante sans retenue prouve le TTC seul, net non lu).
fn noms(p: &[(String, i64, i64, i64)]) -> Vec<&str> {
    p.iter()
        .filter(|x| x.1 != 0 || x.2 != 0)
        .map(|x| x.0.as_str())
        .collect()
}

// Retenue 1,5 % : 7,140 sur 476,000 ; 7,155 sur 477,000.
const RET_HORS: i64 = 7_140;
const RET_AVEC: i64 = 7_155;

#[test]
fn hors_timbre_retenue_sans_signe_prouve_le_net_et_la_retenue() {
    let f = Facture {
        avec_timbre: false,
        retenue: Some(("Retenue à la source 1,5 % 7,140", RET_HORS)),
        acompte: None,
        net: TTC_HORS_TIMBRE + TIMBRE - RET_HORS,
    };
    let p = prouvees(&f);
    assert_eq!(noms(&p), vec!["ttc_hors_timbre_retenue"], "{p:?}");
    assert_eq!((p[0].1, p[0].3), (RET_HORS, 469_860), "{p:?}");
}

#[test]
fn hors_timbre_retenue_imprimee_en_negatif_prouve_le_net_et_la_retenue() {
    let f = Facture {
        avec_timbre: false,
        retenue: Some(("Retenue à la source 1,5 % -7,140", -RET_HORS)),
        acompte: None,
        net: TTC_HORS_TIMBRE + TIMBRE - RET_HORS,
    };
    let p = prouvees(&f);
    assert_eq!(noms(&p), vec!["ttc_hors_timbre"], "{p:?}");
    assert_eq!((p[0].1, p[0].3), (-RET_HORS, 469_860), "{p:?}");
}

#[test]
fn avec_timbre_retenue_sans_signe_prouve_le_net_et_la_retenue() {
    let f = Facture {
        avec_timbre: true,
        retenue: Some(("Retenue à la source 1,5 % 7,155", RET_AVEC)),
        acompte: None,
        net: TTC_AVEC_TIMBRE - RET_AVEC,
    };
    let p = prouvees(&f);
    assert_eq!(noms(&p), vec!["ttc_avec_timbre_retenue"], "{p:?}");
    assert!(p.iter().any(|x| (x.1, x.3) == (RET_AVEC, 469_845)), "{p:?}");
}

#[test]
fn avec_timbre_retenue_en_negatif_prouve_le_net_et_la_retenue() {
    let f = Facture {
        avec_timbre: true,
        retenue: Some(("Retenue à la source 1,5 % -7,155", -RET_AVEC)),
        acompte: None,
        net: TTC_AVEC_TIMBRE - RET_AVEC,
    };
    let p = prouvees(&f);
    assert_eq!(noms(&p), vec!["ttc_avec_timbre_retenue_signee"], "{p:?}");
    assert!(
        p.iter().any(|x| (x.1, x.3) == (-RET_AVEC, 469_845)),
        "{p:?}"
    );
}

#[test]
fn acompte_sans_signe_prouve_le_net_et_l_acompte() {
    let f = Facture {
        avec_timbre: false,
        retenue: None,
        acompte: Some(("Acompte 50,000", 50_000)),
        net: TTC_HORS_TIMBRE + TIMBRE - 50_000,
    };
    let p = prouvees(&f);
    // Comme l'adaptateur : la variante de la retenue (M10, M11) ne se joue que si la pièce
    // imprime le libellé de la retenue (`si_annoncee`) ; un acompte seul, sans signe, n'est
    // donc pas prouvé. Il n'est jamais lu autrement.
    assert!(!p.iter().any(|x| x.0 == "ttc_hors_timbre_retenue"), "{p:?}");
    assert!(
        p.iter()
            .all(|x| x.2 == 0 || (x.2 == 50_000 && x.3 == 427_000)),
        "aucune autre lecture : {p:?}"
    );
}

#[test]
fn acompte_en_negatif_prouve_le_net_et_l_acompte() {
    let f = Facture {
        avec_timbre: false,
        retenue: None,
        acompte: Some(("Acompte -50,000", -50_000)),
        net: TTC_HORS_TIMBRE + TIMBRE - 50_000,
    };
    let p = prouvees(&f);
    assert!(
        p.iter()
            .any(|x| x.0 == "ttc_hors_timbre" && x.2 == -50_000 && x.3 == 427_000),
        "{p:?}"
    );
    assert!(
        p.iter().all(|x| x.2 == -50_000 && x.3 == 427_000),
        "aucune autre lecture : {p:?}"
    );
}

/// Une retenue imprimée qui n'est le taux d'aucune ligne du référentiel (7,000 sur 476,000 :
/// 1,47 %) : l'équation sans signe ferme, mais RIEN ne prouve que 7,000 soit la retenue et non
/// un autre montant — silence, jamais une valeur devinée.
#[test]
fn une_retenue_hors_du_bareme_ne_prouve_pas_le_net() {
    let f = Facture {
        avec_timbre: false,
        retenue: Some(("Retenue à la source 7,000", 7_000)),
        acompte: None,
        net: TTC_HORS_TIMBRE + TIMBRE - 7_000,
    };
    let p = prouvees(&f);
    assert!(p.is_empty(), "aucune variante ne doit prouver : {p:?}");
}

/// Le signe change la preuve : « -7,140 » imprimé, un net qui AJOUTE 7,140. Lu sans signe
/// (net = TTC + timbre − (−7,140)), l'équation ferme avec une retenue négative : fausse preuve.
#[test]
fn un_net_qui_ajoute_la_retenue_imprimee_en_negatif_est_refuse() {
    let f = Facture {
        avec_timbre: false,
        retenue: Some(("Retenue à la source 1,5 % -7,140", -RET_HORS)),
        acompte: None,
        net: TTC_HORS_TIMBRE + TIMBRE + RET_HORS,
    };
    let p = prouvees(&f);
    assert!(p.is_empty(), "aucune variante ne doit prouver : {p:?}");
}

/// Les DEUX lectures du signe ferment, avec des montants différents : retenue « 5,000 » et acompte
/// « -5,000 » (net = TTC). Sans signe : TTC − 5 − (−5) ; en négatif : TTC + 5 + (−5). Même net,
/// mais le sens de chaque montant n'est pas prouvé : aucune retenue ni acompte n'est rendu prouvé.
#[test]
fn deux_lectures_du_signe_qui_ferment_ne_prouvent_ni_la_retenue_ni_l_acompte() {
    let f = Facture {
        avec_timbre: false,
        retenue: Some(("Retenue à la source 5,000", 5_000)),
        acompte: Some(("Acompte -5,000", -5_000)),
        net: TTC_HORS_TIMBRE + TIMBRE,
    };
    let p = prouvees(&f);
    assert!(
        noms(&p).is_empty(),
        "ni la retenue ni l'acompte ne sont prouvés quand le sens est ambigu : {p:?}"
    );
}

/// Une retenue imprimée SANS signe (« 7,140 ») que le net AJOUTE : la lecture « imprimée en négatif »
/// ferme (net = TTC + timbre + 7,140) mais une retenue positive ne se retranche pas : refusée.
#[test]
fn un_net_qui_ajoute_une_retenue_imprimee_sans_signe_est_refuse() {
    let f = Facture {
        avec_timbre: false,
        retenue: Some(("Retenue à la source 1,5 % 7,140", RET_HORS)),
        acompte: None,
        net: TTC_HORS_TIMBRE + TIMBRE + RET_HORS,
    };
    let p = prouvees(&f);
    assert!(
        noms(&p).is_empty(),
        "la retenue ne doit être lue par aucune variante : {p:?}"
    );
}

/// Un acompte imprimé en négatif (« -50,000 ») que le net AJOUTE (net = TTC + timbre + 50,000) :
/// lu sans signe, l'équation ferme avec un acompte négatif.
#[test]
fn un_net_qui_ajoute_un_acompte_imprime_en_negatif_est_refuse() {
    let f = Facture {
        avec_timbre: false,
        retenue: None,
        acompte: Some(("Acompte -50,000", -50_000)),
        net: TTC_HORS_TIMBRE + TIMBRE + 50_000,
    };
    let p = prouvees(&f);
    assert!(
        noms(&p).is_empty(),
        "l'acompte ne doit être lu par aucune variante : {p:?}"
    );
}

/// Un acompte imprimé sans signe que le net ajoute (lecture signée, valeur positive) : refusé.
#[test]
fn un_net_qui_ajoute_un_acompte_imprime_sans_signe_est_refuse() {
    let f = Facture {
        avec_timbre: false,
        retenue: None,
        acompte: Some(("Acompte 50,000", 50_000)),
        net: TTC_HORS_TIMBRE + TIMBRE + 50_000,
    };
    let p = prouvees(&f);
    assert!(
        noms(&p).is_empty(),
        "l'acompte ne doit être lu par aucune variante : {p:?}"
    );
}
