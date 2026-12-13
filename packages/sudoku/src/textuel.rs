//! Les champs non numériques (date, identifiant) : candidats = jetons dont la
//! valeur respecte le format fourni en entrée — ou que le lecteur du pack y a lue
//! (`identifiants`, `date` sur plusieurs jetons) ; ancrage = un libellé repère du
//! champ sur le jeton avant la valeur, juste à gauche ou juste au-dessus.
//! Statut `conforme` si une seule valeur valide ANCRÉE, sinon `signale` ; `absent`
//! quand aucun jeton ne porte de valeur valide.

use crate::entree::{Champ, Jeton, Pack};
use crate::reperes::{reperes_de, Plan, MOTS_D_UN_LIBELLE, REPERE_COURT};
use regex::Regex;

pub struct Lecture {
    pub valeur: String,
    pub jeton: usize,
    /// Le dernier jeton de la valeur (le même, quand elle tient dans un jeton).
    pub fin: usize,
    pub ancree: bool,
    /// Ancrée par un repère qui n'est que la fin du repère d'un autre champ de date : elle reste
    /// comptée (elle rend le champ ambigu), mais elle n'est jamais rendue pour lui.
    pub revendiquee: bool,
    /// Ancrée par un repère du champ qui n'est la fin d'aucun repère d'un autre champ de date.
    pub specifique: bool,
}

/// Le dernier jeton d'une valeur portée par le jeton `i` et qui s'étend jusqu'à l'ordinal
/// `fin` sur la même page ; `i` lui-même quand elle tient dans un jeton.
pub(crate) fn jusqua(jetons: &[Jeton], i: usize, fin: Option<u32>) -> usize {
    let Some(f) = fin else { return i };
    let page = jetons[i].page;
    (i..jetons.len().min(i + 16))
        .take_while(|&k| jetons[k].page == page)
        .find(|&k| jetons[k].ordinal == f)
        .unwrap_or(i)
}

pub enum Issue {
    Conforme(Lecture),
    Signale,
    Absent,
}

pub(crate) fn iso_valide(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 10
        && b[4] == b'-'
        && b[7] == b'-'
        && b.iter()
            .enumerate()
            .all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
}

/// Les types non numériques que le moteur sait lire : la date, et l'identifiant
/// dont le format est fourni par le pack. Les autres ne sont pas émis.
pub fn traite(champ: &Champ, pack: &Pack) -> bool {
    // une cellule d'une parcelle répétée n'est pas un champ de la pièce
    if champ.repetee {
        return false;
    }
    match champ.genre.as_str() {
        "date" => true,
        "identifiant" => champ
            .format_code
            .as_ref()
            .is_some_and(|f| pack.formats.contains_key(f)),
        _ => false,
    }
}

/// `concurrents` : les repères (normalisés) de chacun des AUTRES champs de date de la grille.
///
/// Un repère d'un champ qui n'est que la fin du repère d'un autre champ de date ne désigne pas,
/// à lui seul, une date que cet autre champ revendique : « exercice clos le 31 décembre 2025 »
/// n'est pas la date de l'assemblée parce que son repère contient « le ». Banc sans IA du
/// 8 décembre 2026 (audit OCR, E-13) : la date d'assemblée d'un PV dont la vraie date n'était
/// pas lue comme date était affirmée `conforme` au 31/12, la date de clôture. La date reste
/// comptée parmi les candidates (elle ne lève jamais une ambiguïté), mais elle n'est jamais rendue
/// pour ce champ : il se tait (signalé), il n'affirme pas un autre concept.
pub fn lire(
    champ: &Champ,
    pack: &Pack,
    plan: &Plan,
    concurrents: &[Vec<String>],
) -> Result<Issue, String> {
    let reperes = reperes_de(champ);
    // Les repères du champ qui ne sont la fin d'aucun repère d'un autre champ de date.
    let propres: Vec<String> = reperes
        .iter()
        .filter(|r| {
            !concurrents
                .iter()
                .flatten()
                .any(|a| a != *r && a.ends_with(r.as_str()))
        })
        .cloned()
        .collect();
    // Les repères courts (« Le ») d'une date : ils ne l'ancrent que derrière la virgule d'un lieu.
    let (courts, longs): (Vec<String>, Vec<String>) = reperes
        .iter()
        .cloned()
        .partition(|r| r.chars().count() < REPERE_COURT);
    let mut lectures: Vec<Lecture> = Vec::new();
    // Les valeurs au format trouvées au milieu d'un texte plus long : elles ne sont jamais
    // rendues, et leur seule présence fait taire une valeur qui serait sinon affirmée.
    let mut tronquees = 0usize;
    match champ.genre.as_str() {
        "date" => {
            for (i, j) in plan.jetons.iter().enumerate() {
                if let Some(d) = &j.date {
                    if iso_valide(d) {
                        let fin = jusqua(plan.jetons, i, j.date_fin);
                        // Un repère court (« Le ») n'ancre une date que derrière la virgule d'un
                        // lieu (« Sfax, le 12/03/2026 ») ou une valeur : derrière un mot, c'est une date du corps de la
                        // pièce (« Acompte réglé le 02/05/2026 », dirigeant 100/B-12 ; « … à la
                        // demande du client le 30/06/2026. », 100/C-05), affirmée conforme, fausse,
                        // quand la vraie date n'a pas de libellé.
                        let ancree =
                            plan.ancre_valeur(i, fin, &longs, None, true, MOTS_D_UN_LIBELLE)
                                || (plan.ancre_valeur(
                                    i,
                                    fin,
                                    &courts,
                                    None,
                                    true,
                                    MOTS_D_UN_LIBELLE,
                                ) && apres_la_virgule_d_un_lieu(plan, i));
                        let specifique = ancree
                            && plan.ancre_valeur(i, fin, &propres, None, true, MOTS_D_UN_LIBELLE);
                        lectures.push(Lecture {
                            valeur: d.clone(),
                            jeton: i,
                            fin,
                            ancree,
                            revendiquee: ancree
                                && !specifique
                                && concurrents.iter().any(|autres| {
                                    plan.ancre_valeur(i, fin, autres, None, true, MOTS_D_UN_LIBELLE)
                                }),
                            specifique,
                        });
                    }
                }
            }
        }
        "identifiant" => {
            let code = champ.format_code.as_deref().unwrap_or_default();
            let motif = pack
                .formats
                .get(code)
                .ok_or_else(|| format!("format « {code} » absent du pack"))?;
            let re = Regex::new(motif).map_err(|e| format!("format « {code} » invalide : {e}"))?;
            for (i, j) in plan.jetons.iter().enumerate() {
                // Ce que le lecteur du pack a lu dans le jeton (normalisé : étiquette collée,
                // chiffres arabes, « l » pour « 1 ») l'emporte sur le motif brut.
                let normalises: Vec<_> =
                    j.identifiants.iter().filter(|x| x.format == code).collect();
                if !normalises.is_empty() {
                    for x in normalises {
                        let fin = jusqua(plan.jetons, i, Some(x.fin));
                        lectures.push(Lecture {
                            valeur: x.valeur.clone(),
                            jeton: i,
                            fin,
                            ancree: plan.ancre_valeur(
                                i,
                                fin,
                                &reperes,
                                None,
                                true,
                                MOTS_D_UN_LIBELLE,
                            ),
                            revendiquee: false,
                            specifique: false,
                        });
                    }
                    continue;
                }
                for m in re.find_iter(&j.texte) {
                    if m.as_str().is_empty() {
                        continue;
                    }
                    // Le motif trouvé DANS un texte plus long n'est pas ce que la page
                    // imprime : « 01122338/A/M/014 » (la lettre B lue 8) contient
                    // « 1122338/A/M/014 », un matricule bien formé et faux. Bordé d'un
                    // chiffre avant, ou d'une lettre ou d'un chiffre après, il est
                    // douteux : le champ se signale (OCR frais du staging, 8 novembre 2026,
                    // dirigeant 50/05).
                    let avant = j.texte[..m.start()].chars().next_back();
                    let apres = j.texte[m.end()..].chars().next();
                    if avant.is_some_and(|c| c.is_ascii_digit())
                        || apres.is_some_and(char::is_alphanumeric)
                    {
                        tronquees += 1;
                        continue;
                    }
                    let ancree = plan.ancre(i, &reperes, Some(&j.texte[..m.start()]), true);
                    lectures.push(Lecture {
                        valeur: m.as_str().to_string(),
                        jeton: i,
                        fin: i,
                        ancree,
                        revendiquee: false,
                        specifique: false,
                    });
                }
            }
        }
        _ => return Ok(Issue::Absent),
    }
    if lectures.is_empty() {
        return Ok(if tronquees > 0 {
            Issue::Signale
        } else {
            Issue::Absent
        });
    }
    let distinctes = |l: &[&Lecture]| {
        let mut v: Vec<&str> = l.iter().map(|x| x.valeur.as_str()).collect();
        v.sort();
        v.dedup();
        v.len()
    };
    // Une valeur n'est celle du champ que si un repère du champ la désigne. Une date ou un
    // identifiant sans libellé n'est à aucun champ en particulier : banc sans IA du
    // 4 novembre 2026, la seule date d'une attestation (« 1053.1.14 », une adresse lue
    // de travers) était rendue comme date d'entrée, de sortie, de naissance et de
    // signature à la fois. Sans ancre, le champ se tait (signalé : une valeur existe).
    let ancrees: Vec<&Lecture> = lectures.iter().filter(|l| l.ancree).collect();
    if ancrees.is_empty() {
        return Ok(Issue::Signale);
    }
    // L'identifiant d'une PARTIE (le champ a un rôle) quand la page en porte plusieurs : le
    // libellé « matricule fiscal » ne dit pas de qui. Banc du 4 novembre 2026, bail : le
    // matricule du preneur, seul suivi de son libellé, était rendu comme celui du bailleur.
    // La partie se décide par l'identité (anneau 2), pas par le voisin.
    if champ.genre == "identifiant"
        && champ.role.is_some()
        && distinctes(&lectures.iter().collect::<Vec<_>>()) > 1
    {
        return Ok(Issue::Signale);
    }
    // Une date qu'un autre champ revendique : seule une valeur ancrée par un repère PROPRE au
    // champ peut encore s'affirmer, et aucune autre ancrée non revendiquée ne la contredit.
    // Sans elle, le champ se tait : l'écarter ne lève jamais une ambiguïté à elle seule.
    let ancrees: Vec<&Lecture> = if ancrees.iter().any(|l| l.revendiquee) {
        let restantes: Vec<&Lecture> = ancrees.iter().copied().filter(|l| !l.revendiquee).collect();
        if !restantes.iter().any(|l| l.specifique) {
            return Ok(Issue::Signale);
        }
        restantes
    } else {
        ancrees
    };
    if distinctes(&ancrees) == 1 && tronquees == 0 {
        let l = ancrees[0];
        return Ok(Issue::Conforme(Lecture {
            valeur: l.valeur.clone(),
            jeton: l.jeton,
            fin: l.fin,
            ancree: l.ancree,
            revendiquee: false,
            specifique: l.specifique,
        }));
    }
    Ok(Issue::Signale)
}

/// Le libellé à gauche de la valeur `i` (au-delà des séparateurs, « : ») suit-il, sur sa ligne,
/// un mot qui finit par une virgule (« Tunis, le ») ou une valeur (« N° 0381 Le 03-02-2026 »,
/// dirigeant 50/04) ? Derrière un mot d'une phrase (« réglé le », « client le »), non. Une
/// règle de mise en page, aucune tournure : les repères restent ceux de la grille (R4).
fn apres_la_virgule_d_un_lieu(plan: &Plan, i: usize) -> bool {
    let mut k = plan.voisin_gauche(i);
    while let Some(x) = k.filter(|&x| !plan.jetons[x].texte.chars().any(char::is_alphanumeric)) {
        k = plan.voisin_gauche(x);
    }
    let Some(libelle) = k else { return false };
    plan.voisin_gauche(libelle).is_some_and(|l| {
        let t = plan.jetons[l].texte.trim_end();
        t.ends_with(',') || t.chars().any(|c| c.is_ascii_digit())
    })
}

/// La valeur respecte-t-elle entièrement le motif nommé ?
pub fn respecte(valeur: &str, motif: &str) -> Result<bool, String> {
    let re = Regex::new(&format!("^(?:{motif})$")).map_err(|e| format!("format invalide : {e}"))?;
    Ok(re.is_match(valeur))
}
