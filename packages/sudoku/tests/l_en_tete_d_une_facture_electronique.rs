//! L'en-tête d'une facture électronique (El Fatoora, TEIF) se lit entier : son numéro, ses
//! parties, sa mention d'export.
//!
//! Pilote, 23 décembre 2026 : une facture de vente à l'export, couche de texte d'un PDF. Le
//! titre « FACTURE EXPORT » portait la mention d'export, qui, lue « après son repère », prenait
//! le numéro imprimé dessous ; le matricule du dossier n'était ancré à aucun camp (« Emetteur »,
//! « FOURNISSEUR » n'étaient pas des repères) et le client étranger n'a pas de matricule au
//! format du pack : le sens restait à saisir. Réplique fictive : aucun nom, aucun montant ni
//! aucun numéro de la pièce réelle ; le matricule fictif porte la lettre que la règle du pack
//! calcule.

mod commun;

use commun::jeux::{self, la_piece, par_variante_selon};
use serde_json::{json, Value};

/// Le matricule fictif du dossier : 1234567, lettre de contrôle R (Σ 7…1 mod 23).
const MATRICULE: &str = "1234567R/A/M/000";

/// Les jetons de la réplique : (page, ordinal, texte, x0, y0, x1, y1, montant en millimes,
/// date). La géométrie est celle de la pièce du pilote (coordonnées normalisées : titre de
/// bloc imprimé lettre à lettre, « F O U R N I S S E U R ») ; tous les textes sont fictifs.
#[rustfmt::skip]
const JETONS: &[(u32, u32, &str, f64, f64, f64, f64, i64, bool)] = &[
    (1, 0, "FACTURE", 0.0605, 0.1045, 0.2386, 0.1294, 0, false),
    (1, 1, "EXPORT", 0.2640, 0.1045, 0.4166, 0.1294, 0, false),
    (1, 2, "N°", 0.0630, 0.1509, 0.0761, 0.1616, 0, false),
    (1, 3, ":", 0.0826, 0.1509, 0.0892, 0.1616, 0, false),
    (1, 4, "ACME-TN-I01-2026-000042", 0.1823, 0.1507, 0.3949, 0.1614, 0, false),
    (1, 5, "Date", 0.0630, 0.1723, 0.0910, 0.1830, 0, false),
    (1, 6, ":", 0.0980, 0.1723, 0.1050, 0.1830, 0, false),
    (1, 7, "01/12/2026", 0.1823, 0.1721, 0.2580, 0.1828, 0, true),
    (1, 8, "Emetteur", 0.0630, 0.1937, 0.1228, 0.2044, 0, false),
    (1, 9, ":", 0.1303, 0.1937, 0.1378, 0.2044, 0, false),
    (1, 10, "1234567RAM000", 0.1823, 0.1935, 0.2766, 0.2042, 0, false),
    (1, 11, "(Matricule", 0.2839, 0.1935, 0.3564, 0.2042, 0, false),
    (1, 12, "Fiscal", 0.3637, 0.1935, 0.4072, 0.2042, 0, false),
    (1, 13, "Tunisien)", 0.4145, 0.1935, 0.4797, 0.2042, 0, false),
    (1, 14, "Récepteur", 0.0630, 0.2151, 0.1310, 0.2257, 0, false),
    (1, 15, ":", 0.1386, 0.2151, 0.1462, 0.2257, 0, false),
    (1, 16, "FR00123456789", 0.1823, 0.2149, 0.2741, 0.2256, 0, false),
    (1, 17, "(Matricule", 0.2811, 0.2149, 0.3517, 0.2256, 0, false),
    (1, 18, "Fiscal", 0.3588, 0.2149, 0.4011, 0.2256, 0, false),
    (1, 19, "non", 0.4082, 0.2149, 0.4293, 0.2256, 0, false),
    (1, 20, "tunisien)", 0.4364, 0.2149, 0.4999, 0.2256, 0, false),
    (1, 21, "Devise", 0.0630, 0.2364, 0.1068, 0.2471, 0, false),
    (1, 22, "Facture", 0.1141, 0.2364, 0.1652, 0.2471, 0, false),
    (1, 23, ":", 0.1725, 0.2364, 0.1798, 0.2471, 0, false),
    (1, 24, "EUR", 0.1823, 0.2363, 0.2142, 0.2469, 0, false),
    (1, 25, "Copie", 0.1233, 0.2903, 0.1545, 0.3004, 0, false),
    (1, 26, "de", 0.1608, 0.2903, 0.1732, 0.3004, 0, false),
    (1, 27, "la", 0.1795, 0.2903, 0.1919, 0.3004, 0, false),
    (1, 28, "facture", 0.1982, 0.2903, 0.2418, 0.3004, 0, false),
    (1, 29, "électronique", 0.2480, 0.2903, 0.3228, 0.3004, 0, false),
    (1, 30, "enregistrée", 0.3291, 0.2903, 0.3976, 0.3004, 0, false),
    (1, 31, "auprès", 0.4039, 0.2903, 0.4413, 0.3004, 0, false),
    (1, 32, "de", 0.4475, 0.2903, 0.4600, 0.3004, 0, false),
    (1, 33, "Tunisie", 0.4662, 0.2903, 0.5099, 0.3004, 0, false),
    (1, 34, "TradeNet", 0.5161, 0.2903, 0.5660, 0.3004, 0, false),
    (1, 35, "sous", 0.5722, 0.2903, 0.5971, 0.3004, 0, false),
    (1, 36, "la", 0.6034, 0.2903, 0.6158, 0.3004, 0, false),
    (1, 37, "référence", 0.6221, 0.2903, 0.6782, 0.3004, 0, false),
    (1, 38, "unique", 0.6844, 0.2903, 0.7218, 0.3004, 0, false),
    (1, 39, "n°", 0.7281, 0.2903, 0.7405, 0.3004, 0, false),
    (1, 40, "1111111111111111111111111111111111111111", 0.2659, 0.3052, 0.6022, 0.3162, 0, false),
    (1, 41, "RÉFÉRENCES", 0.0605, 0.3661, 0.1729, 0.3767, 0, false),
    (1, 42, "DU", 0.1842, 0.3661, 0.2066, 0.3767, 0, false),
    (1, 43, "DOCUMENT", 0.2179, 0.3661, 0.3078, 0.3767, 0, false),
    (1, 44, "Contrat", 0.0933, 0.4022, 0.1459, 0.4129, 0, false),
    (1, 45, "ST", 0.1534, 0.4022, 0.1684, 0.4129, 0, false),
    (1, 46, "XY0001", 0.1759, 0.4022, 0.2210, 0.4129, 0, false),
    (1, 47, "du", 0.2285, 0.4022, 0.2435, 0.4129, 0, false),
    (1, 48, "01/11/2026", 0.2510, 0.4022, 0.3261, 0.4129, 0, true),
    (1, 49, "Réf.", 0.0605, 0.4022, 0.0890, 0.4129, 0, false),
    (1, 50, "F", 0.0857, 0.4401, 0.0909, 0.4490, 0, false),
    (1, 51, "O", 0.0962, 0.4401, 0.1015, 0.4490, 0, false),
    (1, 52, "U", 0.1067, 0.4401, 0.1120, 0.4490, 0, false),
    (1, 53, "R", 0.1173, 0.4401, 0.1225, 0.4490, 0, false),
    (1, 54, "N", 0.1278, 0.4401, 0.1331, 0.4490, 0, false),
    (1, 55, "I", 0.1383, 0.4401, 0.1436, 0.4490, 0, false),
    (1, 56, "S", 0.1489, 0.4401, 0.1541, 0.4490, 0, false),
    (1, 57, "S", 0.1594, 0.4401, 0.1647, 0.4490, 0, false),
    (1, 58, "E", 0.1699, 0.4401, 0.1752, 0.4490, 0, false),
    (1, 59, "U", 0.1805, 0.4401, 0.1857, 0.4490, 0, false),
    (1, 60, "R", 0.1910, 0.4401, 0.1963, 0.4490, 0, false),
    (1, 61, "ACME", 0.0857, 0.4609, 0.1600, 0.4725, 0, false),
    (1, 62, "CONSEIL", 0.1706, 0.4609, 0.2449, 0.4725, 0, false),
    (1, 63, "RUE", 0.0857, 0.4821, 0.1127, 0.4928, 0, false),
    (1, 64, "DES", 0.1217, 0.4821, 0.1578, 0.4928, 0, false),
    (1, 65, "ORANGERS,", 0.1668, 0.4821, 0.2299, 0.4928, 0, false),
    (1, 66, "IMMEUBLE", 0.2389, 0.4821, 0.3111, 0.4928, 0, false),
    (1, 67, "LE", 0.3201, 0.4821, 0.3381, 0.4928, 0, false),
    (1, 68, "CEDRE,", 0.3471, 0.4821, 0.4553, 0.4928, 0, false),
    (1, 69, "1ER", 0.0857, 0.4992, 0.1216, 0.5099, 0, false),
    (1, 70, "ÉTAGE,", 0.1306, 0.4992, 0.1845, 0.5099, 0, false),
    (1, 71, "BUREAU", 0.1935, 0.4992, 0.2473, 0.5099, 0, false),
    (1, 72, "A1,", 0.2563, 0.4992, 0.2923, 0.5099, 0, false),
    (1, 73, "AVENUE", 0.3012, 0.4992, 0.3551, 0.5099, 0, false),
    (1, 74, "DES", 0.3641, 0.4992, 0.4629, 0.5099, 0, false),
    (1, 75, "PALMIERS,", 0.0857, 0.5163, 0.1405, 0.5270, 0, false),
    (1, 76, "CENTRE", 0.1496, 0.5163, 0.1770, 0.5270, 0, false),
    (1, 77, "VILLE", 0.1861, 0.5163, 0.2226, 0.5270, 0, false),
    (1, 78, "1000", 0.0857, 0.5335, 0.1176, 0.5441, 0, false),
    (1, 79, "TUNIS,", 0.1256, 0.5335, 0.1735, 0.5441, 0, false),
    (1, 80, "TN", 0.1815, 0.5335, 0.1974, 0.5441, 0, false),
    (1, 81, "Matricule", 0.0958, 0.5590, 0.1583, 0.5688, 0, false),
    (1, 82, "Fiscal", 0.1653, 0.5590, 0.2070, 0.5688, 0, false),
    (1, 83, "Tunisien", 0.2139, 0.5590, 0.2695, 0.5688, 0, false),
    (1, 84, ":", 0.2765, 0.5590, 0.2834, 0.5688, 0, false),
    (1, 85, "1234567RAM000", 0.2904, 0.5590, 0.3808, 0.5688, 0, false),
    (1, 86, "C", 0.5252, 0.4401, 0.5302, 0.4490, 0, false),
    (1, 87, "L", 0.5352, 0.4401, 0.5402, 0.4490, 0, false),
    (1, 88, "I", 0.5452, 0.4401, 0.5502, 0.4490, 0, false),
    (1, 89, "E", 0.5552, 0.4401, 0.5602, 0.4490, 0, false),
    (1, 90, "N", 0.5652, 0.4401, 0.5702, 0.4490, 0, false),
    (1, 91, "T", 0.5751, 0.4401, 0.5801, 0.4490, 0, false),
    (1, 92, "BETA", 0.5252, 0.4609, 0.5776, 0.4725, 0, false),
    (1, 93, "CONSEIL", 0.5881, 0.4609, 0.7034, 0.4725, 0, false),
    (1, 94, "ET", 0.7139, 0.4609, 0.7872, 0.4725, 0, false),
    (1, 95, "SAS", 0.7977, 0.4609, 0.8291, 0.4725, 0, false),
    (1, 96, "1,", 0.5252, 0.4821, 0.5456, 0.4928, 0, false),
    (1, 97, "rue", 0.5525, 0.4821, 0.5729, 0.4928, 0, false),
    (1, 98, "de", 0.5797, 0.4821, 0.5934, 0.4928, 0, false),
    (1, 99, "Neuve", 0.6002, 0.4821, 0.6479, 0.4928, 0, false),
    (1, 100, "75000", 0.5252, 0.4992, 0.5653, 0.5099, 0, false),
    (1, 101, "PARIS,", 0.5733, 0.4992, 0.6213, 0.5099, 0, false),
    (1, 102, "FR", 0.6293, 0.4992, 0.6454, 0.5099, 0, false),
    (1, 103, "Matricule", 0.5353, 0.5248, 0.5964, 0.5346, 0, false),
    (1, 104, "Fiscal", 0.6032, 0.5248, 0.6440, 0.5346, 0, false),
    (1, 105, "non", 0.6508, 0.5248, 0.6712, 0.5346, 0, false),
    (1, 106, "tunisien", 0.6780, 0.5248, 0.7323, 0.5346, 0, false),
    (1, 107, ":", 0.7391, 0.5248, 0.7459, 0.5346, 0, false),
    (1, 108, "FR00123456789", 0.7527, 0.5248, 0.8411, 0.5346, 0, false),
    (1, 167, "Total", 0.6591, 0.8884, 0.6953, 0.8991, 0, false),
    (1, 168, "HT", 0.7025, 0.8884, 0.7170, 0.8991, 0, false),
    (1, 169, "1250,00", 0.8420, 0.8886, 0.8914, 0.8992, 1250000, false),
    (1, 170, "EUR", 0.8997, 0.8886, 0.9244, 0.8992, 0, false),
    (2, 0, "Total", 0.6240, 0.0445, 0.6757, 0.0587, 0, false),
    (2, 1, "TTC", 0.6860, 0.0445, 0.7170, 0.0587, 0, false),
    (2, 2, "1250,000", 0.8033, 0.0445, 0.8803, 0.0587, 1250000, false),
    (2, 3, "EUR", 0.8913, 0.0445, 0.9243, 0.0587, 0, false),
];

fn replique() -> Vec<Value> {
    JETONS
        .iter()
        .map(|&(page, ordinal, texte, x0, y0, x1, y1, montant, date)| {
            let montants: Vec<Value> = if montant > 0 {
                vec![json!({"v": montant, "forte": true})]
            } else {
                Vec::new()
            };
            json!({"page": page, "ordinal": ordinal, "texte": texte, "x0": x0, "y0": y0,
                   "x1": x1, "y1": y1, "montants": montants,
                   "date": if date { json!("2026-12-01") } else { Value::Null }})
        })
        .collect()
}

fn lue() -> Value {
    let (g, p) = jeux::en_base();
    let connus = json!({"dossier": {"matricule": MATRICULE, "raison_sociale": "ACME CONSEIL"}});
    let (outs, _) = par_variante_selon(&replique(), &g, &p, Some(&connus), true);
    la_piece(&outs).clone()
}

#[test]
fn la_mention_d_export_se_lit_elle_meme() {
    let o = lue();
    assert_eq!(
        o["champs"]["mention_export"]["valeur"], "EXPORT",
        "{}",
        o["champs"]
    );
    assert_eq!(
        o["champs"]["mention_export"]["refs"],
        json!([{"page": 1, "ordinal": 1}])
    );
}

#[test]
fn le_numero_sous_le_titre_est_le_numero() {
    let o = lue();
    assert_eq!(
        o["champs"]["numero_facture"]["valeur"], "ACME-TN-I01-2026-000042",
        "{}",
        o["champs"]["numero_facture"]
    );
    assert_eq!(o["champs"]["numero_facture"]["statut"], "conforme");
}

/// Le sens choisi par la personne avant la lecture (« Qu'est-ce que c'est ? », une facture
/// émise) place le dossier : le client étranger, sans matricule au format du pack, n'empêche
/// plus de rendre l'émetteur.
#[test]
fn le_sens_choisi_a_l_import_rend_l_emetteur() {
    let (g, p) = jeux::en_base();
    let connus = json!({"dossier": {"matricule": MATRICULE, "raison_sociale": "ACME CONSEIL"},
                        "sens": "vente"});
    let (outs, _) = par_variante_selon(&replique(), &g, &p, Some(&connus), true);
    let o = la_piece(&outs);
    assert_eq!(o["parties"]["sens"], "vente", "{}", o["parties"]);
    assert_eq!(
        o["parties"]["emetteur"]["matricule"]["valeur"], MATRICULE,
        "{}",
        o["parties"]
    );
    assert_eq!(
        o["parties"]["emetteur"]["nom"]["valeur"], "ACME CONSEIL",
        "{}",
        o["parties"]
    );
}
