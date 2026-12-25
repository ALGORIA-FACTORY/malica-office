//! Un total que la pièce imprime sous son libellé s'explique par la preuve, ou la pièce n'est
//! pas prouvée (revue du moteur, 25 décembre 2026).
//!
//! Deux pièces fictives reproduites, puis un générateur de contre-exemples : des factures
//! synthétiques de mises en page courantes, dont un à trois jetons sont abîmés comme un OCR les
//! abîme (chiffre changé, chiffre pris pour une lettre, jeton perdu). La graine est fixe : le
//! même jeu à chaque passage. Aucune pièce ne doit sortir prouvée avec un montant faux, ni un
//! noyau inscrire un champ faux au statut `prouve`.

mod commun;

use commun::jeux::{en_base_avec_les_preuves_partielles, par_variante};
use commun::{Lecteur, Ligne};
use serde_json::Value;

/// Une page : ses mots, à la rangée et à la colonne où ils s'impriment.
#[derive(Default, Clone)]
struct Page(Vec<Ligne>);

impl Page {
    fn mot(&mut self, x: f64, y: f64, texte: &str) {
        self.0.push(Ligne {
            text: texte.into(),
            x0: x,
            y0: y,
            x1: x + 0.009 * texte.chars().count() as f64,
            y1: y + 0.012,
        });
    }
    /// Une cellule alignée à droite sur `x1`, comme s'imprime un montant.
    fn montant(&mut self, x1: f64, y: f64, texte: &str) {
        self.mot(x1 - 0.009 * texte.chars().count() as f64, y, texte);
    }
    fn remplacer(&mut self, avant: &str, apres: &str) {
        for l in self.0.iter_mut().filter(|l| l.text == avant) {
            l.text = apres.into();
        }
    }
    /// Chaque variante de la grille en base, jouée seule.
    fn jouer(&self, lecteur: &Lecteur, contexte: &(Value, Value)) -> Vec<(String, Value)> {
        par_variante(&lecteur.jetons(&self.0), &contexte.0, &contexte.1)
    }
}

fn millimes(v: i64) -> String {
    let (e, d) = (v / 1000, v % 1000);
    if e >= 1000 {
        format!("{} {:03},{d:03}", e / 1000, e % 1000)
    } else {
        format!("{e},{d:03}")
    }
}

/// Le tableau « Montant HT | TVA | TTC » de la revue, et son pied.
fn tableau_a_trois_montants() -> Page {
    let mut p = Page::default();
    for (x, t) in [
        (0.05, "Désignation"),
        (0.45, "Montant HT"),
        (0.63, "TVA"),
        (0.80, "TTC"),
    ] {
        p.mot(x, 0.30, t);
    }
    for (y, nom, m) in [
        (0.33, "Entretien", ["100,000", "19,000", "119,000"]),
        (0.36, "Dépannage", ["200,000", "38,000", "238,000"]),
    ] {
        p.mot(0.05, y, nom);
        for (x, t) in [(0.54, m[0]), (0.69, m[1]), (0.87, m[2])] {
            p.montant(x, y, t);
        }
    }
    for (y, nom, m) in [
        (0.50, "Total HT", "300,000"),
        (0.53, "Total TVA", "57,000"),
        (0.56, "Total TTC", "357,000"),
    ] {
        p.mot(0.55, y, nom);
        p.montant(0.87, y, m);
    }
    p
}

fn issues(sorties: &[(String, Value)]) -> Vec<(&str, &str)> {
    sorties
        .iter()
        .map(|(v, o)| (v.as_str(), o["issue"].as_str().unwrap()))
        .collect()
}

/// Deux TTC mal lus : la première rangée d'articles (100 + 19 = 119) fermait à la place du pied
/// que « Total HT 300,000 » imprime.
#[test]
fn une_rangee_d_articles_ne_tient_pas_lieu_du_pied() {
    let (lecteur, contexte) = (Lecteur::new(), en_base_avec_les_preuves_partielles());
    let mut p = tableau_a_trois_montants();
    assert!(
        issues(&p.jouer(&lecteur, &contexte))
            .iter()
            .any(|(_, i)| *i == "prouvee"),
        "la pièce bien lue se prouve"
    );
    p.remplacer("238,000", "2S8,000");
    p.remplacer("357,000", "3S7,000");
    let sorties = p.jouer(&lecteur, &contexte);
    for (v, o) in &sorties {
        assert_ne!(o["issue"], "prouvee", "{v} : {o}");
        for c in ["total_ht", "total_ttc", "montant_tva_par_taux"] {
            assert_ne!(o["champs"][c]["statut"], "prouve", "{v} {c} : {o}");
        }
    }
    // l'écart est désigné : le champ, ce qui est imprimé, ce que la somme retenait
    assert!(
        sorties.iter().any(|(_, o)| {
            o["issue"] == "signalee"
                && o["ecarts_de_libelle"].as_array().is_some_and(|e| {
                    e.iter().any(|x| {
                        x["champ"] == "total_ht" && x["lu"] == "300000" && x["retenu"] == "100000"
                    })
                })
        }),
        "{sorties:?}"
    );
}

/// Un pied : HT, TVA, timbre, TTC, puis ce qui mène au net à payer.
fn pied(rangees: &[(&str, &str)]) -> Page {
    let mut p = Page::default();
    for (k, (nom, m)) in rangees.iter().enumerate() {
        let y = 0.50 + 0.03 * k as f64;
        p.mot(0.55, y, nom);
        p.montant(0.87, y, m);
    }
    p
}

#[test]
fn un_net_a_payer_contradictoire_signale_la_piece() {
    let (lecteur, contexte) = (Lecteur::new(), en_base_avec_les_preuves_partielles());
    let entieres = |p: &Page| -> Vec<Value> {
        p.jouer(&lecteur, &contexte)
            .into_iter()
            .filter(|(v, _)| v != "noyau")
            .map(|(_, o)| o)
            .collect()
    };
    // la rangée du timbre, puis celle de la retenue, perdues par l'OCR
    for rangees in [
        &[
            ("Total HT", "300,000"),
            ("Total TVA", "57,000"),
            ("Total TTC", "357,000"),
            ("Net à payer", "358,000"),
        ][..],
        &[
            ("Total HT", "300,000"),
            ("Total TVA", "57,000"),
            ("Timbre fiscal", "1,000"),
            ("Total TTC", "358,000"),
            ("Net à payer", "354,420"),
        ][..],
    ] {
        let sorties = entieres(&pied(rangees));
        assert!(
            sorties.iter().all(|o| o["issue"] != "prouvee"),
            "{sorties:?}"
        );
        let net = rangees.last().unwrap().1.replace(',', "");
        assert!(
            sorties.iter().any(|o| o["issue"] == "signalee"
                && o["ecarts_de_libelle"][0]["champ"] == "net_a_payer"
                && o["ecarts_de_libelle"][0]["lu"] == net.as_str()),
            "{sorties:?}"
        );
    }
    // les mêmes pieds, entiers, et les mises en page où le net diffère du TTC à bon droit
    for rangees in [
        &[
            ("Total HT", "300,000"),
            ("Total TVA", "57,000"),
            ("Total TTC", "357,000"),
            ("Timbre fiscal", "1,000"),
            ("Net à payer", "358,000"),
        ][..],
        &[
            ("Total HT", "300,000"),
            ("Total TVA", "57,000"),
            ("Timbre fiscal", "1,000"),
            ("Total TTC", "358,000"),
            ("Retenue à la source", "3,580"),
            ("Net à payer", "354,420"),
        ][..],
        &[
            ("Total HT", "300,000"),
            ("Total TVA", "57,000"),
            ("Timbre fiscal", "1,000"),
            ("Total TTC", "358,000"),
            ("Acompte versé", "100,000"),
            ("Reste à payer", "258,000"),
        ][..],
        &[
            ("Total HT à reporter", "180,000"),
            ("Total HT", "300,000"),
            ("Total TVA", "57,000"),
            ("Timbre fiscal", "1,000"),
            ("Net à payer TTC", "358,000"),
        ][..],
    ] {
        let sorties = entieres(&pied(rangees));
        assert!(
            sorties.iter().any(|o| o["issue"] == "prouvee"),
            "{rangees:?} : {sorties:?}"
        );
    }
}

/// Un générateur congruentiel (constantes de Knuth, MMIX) : la même suite partout.
struct Alea(u64);

impl Alea {
    fn sous(&mut self, n: usize) -> usize {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        ((self.0 >> 33) % n as u64) as usize
    }
    fn vrai(&mut self) -> bool {
        self.sous(2) == 0
    }
}

/// Ce que la pièce dit vraiment, en millimes.
#[derive(Debug, Clone)]
struct Verite {
    ht: i64,
    tva: i64,
    timbre: i64,
    retenue: i64,
    net: i64,
}

fn facture(a: &mut Alea) -> (Page, Verite) {
    let mut p = Page::default();
    let trois_montants = a.vrai();
    let entetes: &[(f64, &str)] = if trois_montants {
        &[
            (0.05, "Désignation"),
            (0.45, "Montant HT"),
            (0.63, "TVA"),
            (0.80, "TTC"),
        ]
    } else {
        &[
            (0.05, "Désignation"),
            (0.40, "Qté"),
            (0.55, "P.U. HT"),
            (0.77, "Montant HT"),
        ]
    };
    for (x, t) in entetes {
        p.mot(*x, 0.30, t);
    }
    let noms = ["Entretien", "Dépannage", "Peinture", "Câblage", "Nettoyage"];
    let n = 1 + a.sous(4);
    let (mut ht, mut tva) = (0, 0);
    for (k, nom) in noms.iter().enumerate().take(n) {
        let y = 0.33 + 0.025 * k as f64;
        // des bases au multiple de 100 millimes : 19 % y tombe juste
        let pu = 100 * (50 + a.sous(4000)) as i64;
        let q = if trois_montants {
            1
        } else {
            1 + a.sous(5) as i64
        };
        let m = pu * q;
        let t = m * 19 / 100;
        ht += m;
        tva += t;
        p.mot(0.05, y, nom);
        if trois_montants {
            p.montant(0.54, y, &millimes(m));
            p.montant(0.69, y, &millimes(t));
            p.montant(0.87, y, &millimes(m + t));
        } else {
            p.montant(0.43, y, &q.to_string());
            p.montant(0.62, y, &millimes(pu));
            p.montant(0.87, y, &millimes(m));
        }
    }
    let timbre = if a.vrai() { 1000 } else { 0 };
    let ttc = ht + tva + timbre;
    // le timbre après le TTC : « Total TTC » est hors timbre, et la retenue se calcule dessus
    let timbre_apres = timbre > 0 && a.vrai();
    let assiette = if timbre_apres { ttc - timbre } else { ttc };
    let retenue = if a.sous(3) == 0 {
        (assiette + 50) / 100
    } else {
        0
    };
    let net = ttc - retenue;
    let mut rangees = vec![("Total HT", ht), ("TVA 19 %", tva)];
    if timbre_apres {
        rangees.extend([("Total TTC", ttc - timbre), ("Timbre fiscal", timbre)]);
        if retenue > 0 {
            rangees.push(("Retenue à la source", retenue));
        }
        rangees.push(("Net à payer", net));
    } else {
        if timbre > 0 {
            rangees.push(("Timbre fiscal", timbre));
        }
        rangees.push(("Total TTC", ttc));
        if retenue > 0 {
            rangees.push(("Retenue à la source", retenue));
        }
        if retenue > 0 || a.vrai() {
            rangees.push(("Net à payer", net));
        }
    }
    for (k, (nom, v)) in rangees.iter().enumerate() {
        let y = 0.55 + 0.025 * k as f64;
        p.mot(0.55, y, nom);
        p.montant(0.87, y, &millimes(*v));
    }
    let v = Verite {
        ht,
        tva,
        timbre,
        retenue,
        net,
    };
    (p, v)
}

/// Abîmer un jeton chiffré comme un OCR l'abîme.
fn abimer(p: &mut Page, a: &mut Alea) {
    let chiffres: Vec<usize> = (0..p.0.len())
        .filter(|&i| p.0[i].text.contains(','))
        .collect();
    let i = chiffres[a.sous(chiffres.len())];
    let mut t: Vec<char> = p.0[i].text.chars().collect();
    let rangs: Vec<usize> = (0..t.len()).filter(|&k| t[k].is_ascii_digit()).collect();
    let k = rangs[a.sous(rangs.len())];
    match a.sous(4) {
        // un chiffre pour un autre
        0 | 1 => {
            let c = t[k].to_digit(10).unwrap();
            t[k] = char::from_digit((c + 1 + a.sous(9) as u32) % 10, 10).unwrap();
        }
        // un chiffre pris pour une lettre
        2 => t[k] = ['S', 'O', 'I', 'B'][a.sous(4)],
        _ => {
            p.0.remove(i);
            return;
        }
    }
    p.0[i].text = t.into_iter().collect();
}

/// Les montants que la sortie affirme (`prouve`) et qui sont faux.
fn faux(o: &Value, v: &Verite) -> Vec<String> {
    let ttc = v.ht + v.tva + v.timbre;
    let affirme = |c: &str| -> Option<i64> {
        let c = &o["champs"][c];
        (c["statut"] == "prouve")
            .then(|| c["valeur"].as_str()?.parse::<i64>().ok())
            .flatten()
    };
    let mut f = Vec::new();
    let mut juger = |c: &str, admis: &[i64]| {
        if let Some(x) = affirme(c).filter(|x| !admis.contains(x)) {
            f.push(format!("{c} {x} au lieu de {admis:?}"));
        }
    };
    juger("total_ht", &[v.ht]);
    // « Total TTC » s'imprime avant ou après le timbre
    juger("total_ttc", &[ttc, ttc - v.timbre]);
    juger("droit_timbre", &[v.timbre]);
    juger("montant_retenue_source", &[v.retenue]);
    juger("net_a_payer", &[v.net]);
    let tva = &o["champs"]["montant_tva_par_taux"];
    if tva["statut"] == "prouve" {
        let s: i64 = tva["instances"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|i| i["valeur"].as_str()?.parse::<i64>().ok())
            .sum();
        if s != v.tva {
            f.push(format!("tva {s} au lieu de {}", v.tva));
        }
    }
    f
}

#[test]
fn un_a_trois_jetons_abimes_ne_donnent_aucune_fausse_preuve() {
    let (lecteur, contexte) = (Lecteur::new(), en_base_avec_les_preuves_partielles());
    let mut a = Alea(20_261_225);
    let (mut intactes, mut prouvees, mut abimees) = (0, 0, 0);
    let mut fausses = Vec::new();
    let pieces = std::env::var("CONTRE_EXEMPLES")
        .ok()
        .and_then(|n| n.parse().ok())
        .unwrap_or(PIECES);
    for n in 0..pieces {
        let (saine, v) = facture(&mut a);
        let prouve = |s: &[(String, Value)]| {
            s.iter()
                .any(|(k, o)| k != "noyau" && o["issue"] == "prouvee")
        };
        let sorties = saine.jouer(&lecteur, &contexte);
        intactes += usize::from(prouve(&sorties));
        for (k, o) in &sorties {
            for f in faux(o, &v) {
                fausses.push(format!("pièce {n} intacte, {k} : {f}"));
            }
        }
        for _ in 0..MUTATIONS {
            let mut p = saine.clone();
            for _ in 0..1 + a.sous(3) {
                abimer(&mut p, &mut a);
            }
            abimees += 1;
            let sorties = p.jouer(&lecteur, &contexte);
            prouvees += usize::from(prouve(&sorties));
            for (k, o) in &sorties {
                for f in faux(o, &v) {
                    let texte: Vec<&str> = p.0.iter().map(|l| l.text.as_str()).collect();
                    fausses.push(format!("pièce {n}, {k} : {f}\n  {}", texte.join(" | ")));
                }
            }
        }
    }
    println!("CONTRE-EXEMPLES : {pieces} pièces, {intactes} prouvées intactes ; {abimees} abîmées, {prouvees} encore prouvées, {} fausses preuves", fausses.len());
    assert!(
        fausses.is_empty(),
        "{} fausses preuves :\n{}",
        fausses.len(),
        fausses
            .iter()
            .take(12)
            .cloned()
            .collect::<Vec<_>>()
            .join("\n")
    );
    // le garde-fou n'a pas éteint le moteur : les pièces bien lues se prouvent
    assert!(intactes * 100 >= pieces * 95, "{intactes}/{pieces}");
    assert!(prouvees > 0);
}

/// Les pièces du passage ordinaire ; `CONTRE_EXEMPLES=1000` en joue davantage à la main.
const PIECES: usize = 60;
const MUTATIONS: usize = 4;

/// Les sorties des variantes entières d'un pied.
fn entieres(rangees: &[(&str, &str)]) -> Vec<Value> {
    pied(rangees)
        .jouer(&Lecteur::new(), &en_base_avec_les_preuves_partielles())
        .into_iter()
        .filter(|(v, _)| v != "noyau")
        .map(|(_, o)| o)
        .collect()
}

/// « Total avec timbre 86,294 » nomme le timbre, et c'est un sous-total : le timbre reste 1,000.
#[test]
fn un_sous_total_qui_compte_le_timbre_ne_le_contredit_pas() {
    let rangees = |sous_total| {
        [
            ("Total HT", "85,294"),
            ("TVA 19 %", "16,206"),
            ("Timbre fiscal", "1.000"),
            ("Total avec Timbre", sous_total),
            ("Total TTC", "102,500"),
        ]
    };
    let sorties = entieres(&rangees("86,294"));
    assert!(
        sorties.iter().any(|o| o["issue"] == "prouvee"
            && o["champs"]["droit_timbre"]["valeur"] == "1000"
            && o["champs"]["droit_timbre"]["statut"] == "prouve"),
        "{sorties:?}"
    );
}

/// Deux « Total TTC » qui ne disent pas le même montant : le premier ne suffit pas.
#[test]
fn un_total_redit_plus_bas_en_se_contredisant_signale_la_piece() {
    let tete = [
        ("Total HT", "100,000"),
        ("TVA 19 %", "19,000"),
        ("Total TTC", "119,000"),
    ];
    let avec = |suite: &[(&'static str, &'static str)]| entieres(&[&tete[..], suite].concat());
    let sorties = avec(&[("Total TTC à payer", "126,500")]);
    assert!(
        sorties.iter().all(|o| o["issue"] != "prouvee")
            && sorties.iter().any(|o| o["issue"] == "signalee"
                && o["ecarts_de_libelle"][0]["lu"] == "126500"
                && o["ecarts_de_libelle"][0]["retenu"] == "119000"),
        "{sorties:?}"
    );
    // expliqué par ce que la pièce imprime : rien à dire
    let sorties = avec(&[("Timbre fiscal", "1,000"), ("Total TTC à payer", "120,000")]);
    assert!(
        sorties.iter().any(|o| o["issue"] == "prouvee"),
        "{sorties:?}"
    );
}

/// Un montant libellé sous le total, que rien ne reprend, se dit ; ceux que la grille connaît, un
/// total redit, une somme de montants retenus ou un nombre loin du bloc ne se disent pas.
#[test]
fn un_montant_orphelin_sous_le_total_se_dit() {
    let tete = [
        ("Total HT", "100,000"),
        ("TVA 19 %", "19,000"),
        ("Timbre fiscal", "1,000"),
        ("Total TTC", "120,000"),
    ];
    let orphelins = |suite: &[(&'static str, &'static str)]| -> Vec<(String, String)> {
        let sorties = entieres(&[&tete[..], suite].concat());
        let o = sorties
            .iter()
            .find(|o| o["issue"] == "prouvee")
            .unwrap_or_else(|| panic!("{sorties:?}"));
        o["montants_orphelins"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|x| {
                let s = |k: &str| x[k].as_str().unwrap().to_string();
                (s("libelle"), s("valeur"))
            })
            .collect()
    };
    assert_eq!(
        orphelins(&[("Débours", "845,300"), ("Solde antérieur", "2 310,000")]),
        [
            ("Débours".to_string(), "845300".to_string()),
            ("Solde antérieur".to_string(), "2310000".to_string())
        ]
    );
    assert_eq!(orphelins(&[]), []);
    assert_eq!(
        orphelins(&[
            ("Net à payer", "120,000"),
            ("Montant hors timbre", "119,000")
        ]),
        []
    );
}

/// Le millier rendu dans un jeton à part se compte dans la précision de la devise : « 2 | 310,00 »
/// en euros vaut 2 310,00, pas 20 310,00.
#[test]
fn un_montant_orphelin_coupe_suit_la_precision_de_la_devise() {
    let (grille, mut pack) = en_base_avec_les_preuves_partielles();
    let mut page = pied(&[
        ("Total HT", "100,000"),
        ("TVA 19 %", "19,000"),
        ("Timbre fiscal", "1,000"),
        ("Total TTC", "120,000"),
        ("Solde antérieur", "310,000"),
    ]);
    let suite = page
        .0
        .iter()
        .find(|l| l.text == "310,000")
        .expect("le montant coupé");
    let (x, y) = (suite.x0 - 0.004, suite.y0);
    page.montant(x, y, "2");
    let mut jetons = Lecteur::new().jetons(&page.0);
    let solde = |jetons: &[Value], pack: &Value| -> Value {
        let sorties = par_variante(jetons, &grille, pack);
        let (_, o) = sorties
            .iter()
            .find(|(v, o)| v != "noyau" && o["issue"] == "prouvee")
            .unwrap_or_else(|| panic!("{sorties:?}"));
        o["montants_orphelins"][0]["valeur"].clone()
    };
    assert_eq!(solde(&jetons, &pack), "2310000");
    // la même page dans une devise à deux décimales : « 310,000 » s'y imprime « 310,00 »
    for j in &mut jetons {
        let texte = j["texte"].as_str().unwrap().to_string();
        if let Some(t) = texte.strip_suffix('0').filter(|t| t.contains(',')) {
            j["texte"] = t.into();
        }
        for m in j["montants"].as_array_mut().into_iter().flatten() {
            m["v"] = (m["v"].as_i64().unwrap() / 10).into();
        }
    }
    pack["decimales"] = 2.into();
    for c in pack["charges"].as_array_mut().unwrap() {
        if let Some(fixe) = c["montant_fixe"].as_i64() {
            c["montant_fixe"] = (fixe / 10).into();
        }
    }
    assert_eq!(solde(&jetons, &pack), "231000");
}

/// Une page qui imprime son tableau SOUS ses totaux : les articles ne sont pas des orphelins, que la
/// rangée porte un prix unitaire ou que la colonne porte un titre.
#[test]
fn les_articles_imprimes_sous_les_totaux_ne_sont_pas_orphelins() {
    let tete = [
        ("Total HT", "100,000"),
        ("TVA 19 %", "19,000"),
        ("Total TTC", "119,000"),
    ];
    let y = 0.02 + pied(&tete).0.iter().map(|l| l.y1).fold(0.0, f64::max);
    let orphelins = |avec_prix: bool, avec_titre: bool| -> Vec<Value> {
        let mut p = pied(&tete);
        let mut y = y;
        if avec_titre {
            p.mot(0.79, y, "Montant");
            y += 0.025;
        }
        for (nom, m) in [("Entretien", "45,000"), ("Peinture", "55,000")] {
            p.mot(0.05, y, nom);
            if avec_prix {
                p.montant(0.45, y, m);
            }
            p.montant(0.87, y, m);
            y += 0.025;
        }
        let sorties = p.jouer(&Lecteur::new(), &en_base_avec_les_preuves_partielles());
        let o = sorties
            .iter()
            .find(|(v, o)| v != "noyau" && o["issue"] == "prouvee")
            .unwrap_or_else(|| panic!("{sorties:?}"));
        o.1["montants_orphelins"]
            .as_array()
            .cloned()
            .unwrap_or_default()
    };
    assert_eq!(orphelins(true, false), Vec::<Value>::new());
    assert_eq!(orphelins(false, true), Vec::<Value>::new());
    // Rien ne dit un tableau : les deux montants libellés se disent.
    assert_eq!(orphelins(false, false).len(), 2);
}
