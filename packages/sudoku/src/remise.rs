//! La remise globale, prouvée par le seul bloc des totaux.
//!
//! Les lignes d'articles ferment la remise globale quand elles se lisent (`lignes::milieu`) :
//! Σ montants − remise = total HT. Quand elles ne se lisent pas (une cellule perdue, un tableau
//! sans colonnes nettes), la remise imprimée restait muette alors que le bloc des totaux la
//! prouve à lui seul (banc du 4 décembre 2026, dirigeant 100/A-15) :
//!
//! ```text
//! Total HT      545,000
//! Remise 5%     -27,250
//! Net HT        517,750      ← le total HT que le centre a PROUVÉ (TVA, TTC)
//! ```
//!
//! Règle, déterministe et sans IA : le total HT est PROUVÉ par le centre ; une rangée qui porte
//! un repère de la remise globale porte un montant fort R ; une rangée qui porte un repère du
//! total brut (ou du total HT) porte un montant fort B ≠ HT ; B − R = HT exactement. Si la
//! rangée de la remise imprime un pourcentage, il doit le confirmer : arrondi(B × taux) = R.
//! Une seule paire (B, R) en valeurs : la remise et le brut sont prouvés ; aucune ou plusieurs :
//! rien n'est rendu. Les valeurs du centre ne sont jamais modifiées.

use crate::entree::{Entree, Jeton};
use crate::lignes::{rangees_selon, OpLignes};
use crate::reperes::{normaliser, reperes_de};
use crate::{ChampSortie, RefJeton};
use std::collections::{BTreeMap, BTreeSet};

/// Un pourcentage s'exprime sur cent.
const CENT: i128 = 100;

/// La remise et le brut prouvés : (code du champ, valeur, jeton) pour chacun.
pub struct RemiseDesTotaux {
    pub remise: (String, i64, usize),
    pub brut: Option<(String, i64, usize)>,
}

/// Les repères d'un champ de la grille, par son code.
fn reperes(entree: &Entree, code: &str) -> Vec<String> {
    entree
        .grille
        .champs
        .iter()
        .find(|c| c.code == code)
        .map(reperes_de)
        .unwrap_or_default()
}

/// Le pourcentage imprimé par un jeton, en unités mineures du pourcentage (« 5% » → 5 × unité).
/// Le jeton porte le « % », ou le jeton suivant de la rangée commence par lui.
fn pourcentage(j: &Jeton, suivant: Option<&Jeton>, unite: i128) -> Option<i128> {
    let marque =
        j.texte.contains('%') || suivant.is_some_and(|s| s.texte.trim_start().starts_with('%'));
    if !marque {
        return None;
    }
    let t: String = j
        .texte
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '%')
        .map(|c| if c == ',' { '.' } else { c })
        .collect();
    let (ent, dec) = t.split_once('.').unwrap_or((t.as_str(), ""));
    if ent.is_empty()
        || !ent.chars().all(|c| c.is_ascii_digit())
        || !dec.chars().all(|c| c.is_ascii_digit())
    {
        return None;
    }
    let echelle = 10i128.checked_pow(dec.len() as u32)?;
    if unite % echelle != 0 {
        return None;
    }
    let e: i128 = ent.parse().ok()?;
    let d: i128 = if dec.is_empty() { 0 } else { dec.parse().ok()? };
    Some(e * unite + d * (unite / echelle))
}

/// arrondi(b × p / (100 × unité)), au plus proche, la moitié vers le haut.
fn part(b: i64, p: i128, unite: i128) -> i128 {
    let num = b as i128 * p;
    let den = CENT * unite;
    (2 * num + den).div_euclid(2 * den)
}

pub fn prouver(
    entree: &Entree,
    op: &OpLignes,
    champs: &BTreeMap<String, ChampSortie>,
) -> Option<RemiseDesTotaux> {
    let code_remise = op.remise_globale.as_deref()?;
    if champs
        .get(code_remise)
        .is_some_and(|c| c.statut != "absent")
    {
        return None;
    }
    let ht = champs
        .get(&op.montant_total)
        .filter(|c| c.statut == "prouve")
        .and_then(|c| c.valeur.as_deref())
        .and_then(|v| v.parse::<i64>().ok())?;
    let de_la_remise = reperes(entree, code_remise);
    let mut du_brut = reperes(entree, &op.montant_total);
    if let Some(b) = op.total_brut.as_deref() {
        du_brut.extend(reperes(entree, b));
    }
    if de_la_remise.is_empty() || du_brut.is_empty() {
        return None;
    }
    let jetons = &entree.jetons;
    let unite = 10i128.pow(entree.pack.decimales);
    let porte = |rang: &[usize], r: &[String]| {
        let t: String = rang.iter().map(|&k| normaliser(&jetons[k].texte)).collect();
        r.iter().any(|x| t.contains(x.as_str()))
    };
    // Les montants forts d'une rangée, hors des jetons qui impriment un pourcentage.
    let montants = |rang: &[usize]| -> Vec<(usize, i64)> {
        rang.iter()
            .enumerate()
            .filter(|(n, &k)| {
                // un morceau d'un jeton collé (Lot 3) n'est jamais un montant du pied
                jetons[k].origine.is_none()
                    && pourcentage(&jetons[k], rang.get(n + 1).map(|&s| &jetons[s]), unite)
                        .is_none()
            })
            .flat_map(|(_, &k)| {
                jetons[k]
                    .montants
                    .iter()
                    .filter(|l| l.forte && l.v != 0)
                    .map(move |l| (k, l.v))
            })
            .collect()
    };
    let rangs = rangees_selon(jetons, f64::min);
    let mut remises: Vec<(i64, usize, u32, Vec<i128>)> = Vec::new();
    let mut bruts: Vec<(i64, usize, u32)> = Vec::new();
    for rang in &rangs {
        let page = jetons[rang[0]].page;
        if porte(rang, &de_la_remise) {
            let taux: Vec<i128> = rang
                .iter()
                .enumerate()
                .filter_map(|(n, &k)| {
                    pourcentage(&jetons[k], rang.get(n + 1).map(|&s| &jetons[s]), unite)
                })
                .filter(|p| *p > 0)
                .collect();
            remises.extend(
                montants(rang)
                    .into_iter()
                    .map(|(k, v)| (v.abs(), k, page, taux.clone())),
            );
        } else if porte(rang, &du_brut) {
            bruts.extend(
                montants(rang)
                    .into_iter()
                    .filter(|(_, v)| *v != ht)
                    .map(|(k, v)| (v, k, page)),
            );
        }
    }
    let mut solutions: BTreeSet<(i64, i64)> = BTreeSet::new();
    let mut retenue = None;
    for (r, kr, pr, taux) in &remises {
        for (b, kb, pb) in &bruts {
            if pr != pb || b.checked_sub(*r) != Some(ht) {
                continue;
            }
            if !taux.is_empty() && !taux.iter().any(|p| part(*b, *p, unite) == *r as i128) {
                continue;
            }
            if solutions.insert((*b, *r)) {
                retenue = Some((*b, *kb, *r, *kr));
            }
        }
    }
    if solutions.len() != 1 {
        return None;
    }
    let (b, kb, r, kr) = retenue?;
    Some(RemiseDesTotaux {
        remise: (code_remise.to_string(), r, kr),
        brut: op
            .total_brut
            .as_ref()
            .filter(|c| champs.get(c.as_str()).is_none_or(|x| x.statut == "absent"))
            .map(|c| (c.clone(), b, kb)),
    })
}

/// Les remises globales imprimées sous leur libellé (Lot 7) : les montants forts des rangées
/// qui portent un repère de la remise globale, hors des pourcentages. Une rangée qui imprime un
/// pourcentage le fait tenir : arrondi(somme des lignes × taux) = la remise. Jamais une valeur
/// posée pour fermer : seulement ce qui est lu sous le libellé, strictement entre 0 et la somme.
pub fn remises_libellees(entree: &Entree, op: &OpLignes, somme: i64) -> Vec<i64> {
    let Some(code_remise) = op.remise_globale.as_deref() else {
        return Vec::new();
    };
    let de_la_remise = reperes(entree, code_remise);
    if de_la_remise.is_empty() {
        return Vec::new();
    }
    let jetons = &entree.jetons;
    let unite = 10i128.pow(entree.pack.decimales);
    let mut remises: BTreeSet<i64> = BTreeSet::new();
    for rang in rangees_selon(jetons, f64::min) {
        let t: String = rang.iter().map(|&k| normaliser(&jetons[k].texte)).collect();
        if !de_la_remise.iter().any(|x| t.contains(x.as_str())) {
            continue;
        }
        let suivant = |n: usize| rang.get(n + 1).map(|&s| &jetons[s]);
        let taux: Vec<i128> = rang
            .iter()
            .enumerate()
            .filter_map(|(n, &k)| pourcentage(&jetons[k], suivant(n), unite))
            .filter(|p| *p > 0)
            .collect();
        for (n, &k) in rang.iter().enumerate() {
            if jetons[k].origine.is_some() || pourcentage(&jetons[k], suivant(n), unite).is_some() {
                continue;
            }
            for l in jetons[k].montants.iter().filter(|l| l.forte) {
                let r = l.v.abs();
                if r > 0
                    && r < somme
                    && (taux.is_empty() || taux.iter().any(|p| part(somme, *p, unite) == r as i128))
                {
                    remises.insert(r);
                }
            }
        }
    }
    remises.into_iter().collect()
}

/// La référence d'un jeton.
pub fn cite(entree: &Entree, k: usize) -> RefJeton {
    RefJeton {
        page: entree.jetons[k].page,
        ordinal: entree.jetons[k].ordinal,
    }
}

/// La zone d'une remise globale imprimée sans total brut (signal FHD, Lot 8 du
/// 15 décembre 2026) : les jetons des rangées qui portent un repère de la remise globale et un
/// montant fort, quand aucune rangée ne porte un repère du total brut avec un montant fort.
/// Sans le brut, B − R = HT ne se pose pas : le moteur s'abstient (zéro fausse preuve) et ne
/// rend que la zone, pour qu'une relecture en haute définition la recadre. Vide sinon.
/// Une trace : elle ne change aucune décision.
pub fn zone_d_une_remise_sans_brut(entree: &Entree, op: &OpLignes) -> Vec<RefJeton> {
    let Some(code_remise) = op.remise_globale.as_deref() else {
        return Vec::new();
    };
    let de_la_remise = reperes(entree, code_remise);
    if de_la_remise.is_empty() {
        return Vec::new();
    }
    let du_brut = op
        .total_brut
        .as_deref()
        .map(|b| reperes(entree, b))
        .unwrap_or_default();
    let jetons = &entree.jetons;
    let unite = 10i128.pow(entree.pack.decimales);
    let mut zone: Vec<usize> = Vec::new();
    for rang in rangees_selon(jetons, f64::min) {
        let t: String = rang.iter().map(|&k| normaliser(&jetons[k].texte)).collect();
        let suivant = |n: usize| rang.get(n + 1).map(|&s| &jetons[s]);
        let fort = rang.iter().enumerate().any(|(n, &k)| {
            jetons[k].origine.is_none()
                && pourcentage(&jetons[k], suivant(n), unite).is_none()
                && jetons[k].montants.iter().any(|l| l.forte && l.v != 0)
        });
        if !fort {
            continue;
        }
        if du_brut.iter().any(|x| t.contains(x.as_str())) {
            // le brut est imprimé : ce n'est pas le cas d'une remise sans brut
            return Vec::new();
        }
        if de_la_remise.iter().any(|x| t.contains(x.as_str())) {
            zone.extend(rang.iter().copied());
        }
    }
    zone.into_iter().map(|k| cite(entree, k)).collect()
}
