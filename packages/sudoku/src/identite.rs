//! L'identité du dossier ne remplit qu'un seul rôle par pièce.
//!
//! Le moteur connaît le dossier (son matricule, sa raison sociale : `connus.dossier`) et
//! la grille dit, pour chaque champ, la partie qu'il décrit (`role` : fournisseur, client,
//! employeur, bailleur…). Une pièce est entre des parties DISTINCTES : une valeur qui porte
//! l'identité du dossier ne peut décrire qu'un rôle — celui du dossier.
//!
//! D'où l'invariant, vérifié sur tous les champs, quel que soit l'anneau qui les a lus :
//!
//!   - quand un rôle du dossier est PROUVÉ (l'anneau 2 a établi le sens de la pièce), une
//!     valeur à l'identité du dossier, posée sur un AUTRE rôle, est retirée ;
//!   - sans rôle prouvé, si l'identité du dossier se lit dans deux rôles différents, aucun
//!     des deux ne la garde : le moteur ne choisit pas, il se tait.
//!
//! Banc sans IA du 4 novembre 2026 : la raison sociale du fournisseur sortait « ALGORIA
//! FACTORY SARL » (le dossier) sur 17 achats, puis « الحريف :Laboratoire Qirwane… » (le
//! bloc du client) sur des pièces bilingues. Aucune règle propre à un champ : le rôle vient
//! de la base, l'identité du dossier aussi.

use std::collections::{BTreeMap, BTreeSet};

use crate::entree::{Entree, Jeton, Pack};
use crate::reperes::normaliser;
use crate::ChampSortie;

/// Un mot comparable : sans casse, sans accents, sans ponctuation.
fn mots(s: &str) -> Vec<String> {
    s.split(|c: char| c.is_whitespace() || ":;,/|()".contains(c))
        .map(|m| {
            normaliser(m)
                .chars()
                .filter(|c| c.is_alphanumeric())
                .collect::<String>()
        })
        .filter(|m| !m.is_empty())
        .collect()
}

/// La signature du dossier : la clé de son matricule (le noyau et sa lettre) et les mots de
/// sa raison sociale, formes juridiques ôtées.
struct Signature {
    cle: Option<String>,
    nom: Vec<String>,
}

impl Signature {
    fn porte(&self, valeur: &str) -> bool {
        let compacte: String = valeur
            .chars()
            .filter(|c| c.is_alphanumeric())
            .flat_map(|c| c.to_uppercase())
            .collect();
        if self.cle.as_deref().is_some_and(|k| compacte.contains(k)) {
            return true;
        }
        if self.nom.is_empty() {
            return false;
        }
        let m = mots(valeur);
        m.windows(self.nom.len()).any(|w| w == self.nom.as_slice())
    }
}

pub fn exclusive(entree: &Entree, champs: &mut BTreeMap<String, ChampSortie>) {
    let Some(dossier) = entree.connus.as_ref().and_then(|c| c.dossier.as_ref()) else {
        return;
    };
    let formes: BTreeSet<String> = entree
        .connus
        .as_ref()
        .map(|c| c.formes_juridiques.iter().flat_map(|f| mots(f)).collect())
        .unwrap_or_default();
    // La clé : la plus longue suite de chiffres suivie d'une lettre, en tête du matricule.
    let compact: String = dossier
        .matricule
        .chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(|c| c.to_uppercase())
        .collect();
    let chiffres = compact.chars().take_while(|c| c.is_ascii_digit()).count();
    let cle = (chiffres >= 6 && compact.len() > chiffres).then(|| compact[..=chiffres].to_string());
    let nom: Vec<String> = dossier
        .raison_sociale
        .as_deref()
        .map(|rs| {
            mots(rs)
                .into_iter()
                .filter(|m| !formes.contains(m))
                .collect()
        })
        .unwrap_or_default();
    let sig = Signature { cle, nom };

    let roles: BTreeMap<&str, &str> = entree
        .grille
        .champs
        .iter()
        .filter_map(|c| c.role.as_deref().map(|r| (c.code.as_str(), r)))
        .collect();
    let porteurs: Vec<(String, &str, bool)> = champs
        .iter()
        .filter_map(|(code, c)| {
            let role = roles.get(code.as_str())?;
            let v = c.valeur.as_deref()?;
            sig.porte(v)
                .then(|| (code.clone(), *role, c.statut == "prouve"))
        })
        .collect();
    let prouves: BTreeSet<&str> = porteurs
        .iter()
        .filter(|(_, _, p)| *p)
        .map(|(_, r, _)| *r)
        .collect();
    let tous: BTreeSet<&str> = porteurs.iter().map(|(_, r, _)| *r).collect();
    for (code, role, _) in &porteurs {
        let retirer = if prouves.is_empty() {
            tous.len() > 1
        } else {
            !prouves.contains(role)
        };
        if retirer {
            champs.insert(
                code.clone(),
                ChampSortie {
                    valeur: None,
                    refs: Vec::new(),
                    statut: "absent".into(),
                    instances: None,
                },
            );
        }
    }
}

/// Le mot le plus court qu'une seconde écriture assure.
const MOT_D_UNE_SECONDE_ECRITURE: usize = 4;
/// L'écart d'ordinaux en deçà duquel deux jetons sont la même écriture (la même ligne).
const LIGNE_D_UNE_SECONDE_ECRITURE: u32 = 8;

/// Le même mot imprimé une seconde fois sur la page, lu là avec assurance : « Medjerda »
/// de l'en-tête (un caractère à 0,53) et celui du pied de page (0,99), lus pareil (jeu des
/// factures tunisiennes du 5 décembre 2026, FACT_029). Deux lectures indépendantes qui
/// s'accordent valent l'assurance qui manquait à l'une. Un mot court (« du », « 25 ») se
/// retrouve partout : il n'est jamais assuré ainsi. La seconde lecture doit porter sa
/// confiance : un jeton qui n'en dit rien n'assure rien (jeu du dirigeant, 100/A-06 :
/// « BENAMOR » relu tel quel au pied de page, imprimé « BEN AMOR »).
pub(crate) fn seconde_ecriture(js: &[Jeton], pack: &Pack, i: usize) -> bool {
    let net = |j: &Jeton| -> String {
        j.texte
            .chars()
            .filter(|c| c.is_alphanumeric())
            .flat_map(char::to_lowercase)
            .collect()
    };
    let mot = net(&js[i]);
    mot.chars().count() >= MOT_D_UNE_SECONDE_ECRITURE
        && js.iter().any(|x| {
            x.page == js[i].page
                && x.rang_du_plan().abs_diff(js[i].rang_du_plan()) > LIGNE_D_UNE_SECONDE_ECRITURE
                && x.confiance.is_some()
                && !x.incertain(pack)
                && net(x) == mot
        })
}

/// Les jetons lus sans assurance, ou dont un mot a pu être mal lu (`Jeton::incertain`).
///
/// Un jeton fait de seule ponctuation n'en est pas : il ne change aucune valeur. Et la
/// confiance d'une LIGNE de l'OCR, moyenne de ses caractères partagée par ses jetons, ne
/// charge pas un jeton dont chaque caractère est sûr quand un autre mot de la ligne l'a
/// fait baisser (jeu des factures tunisiennes du 5 décembre 2026 : des dates et des
/// numéros justes restaient signalés pour un deux-points ou un « FACTURE » mal lu).
fn jetons_incertains(entree: &Entree) -> BTreeSet<(u32, u32)> {
    let pack = &entree.pack;
    let js = &entree.jetons;
    let ponctuation = |j: &Jeton| !j.texte.chars().any(char::is_alphanumeric);
    let caracteres_surs = |j: &Jeton| {
        !j.douteux
            && pack
                .confiance_du_caractere
                .is_some_and(|s| j.faible.is_some_and(|f| f >= s))
            && !pack
                .manque_du_caractere
                .is_some_and(|s| s > 0.0 && j.manque.is_some_and(|m| m > s))
    };
    // La ligne d'un jeton : ses voisins immédiats de même page et de même confiance.
    let ligne = |i: usize| -> Vec<usize> {
        let meme = |k: usize| js[k].page == js[i].page && js[k].confiance == js[i].confiance;
        let mut v = vec![i];
        let mut k = i;
        while k > 0 && meme(k - 1) {
            k -= 1;
            v.push(k);
        }
        let mut k = i;
        while k + 1 < js.len() && meme(k + 1) {
            k += 1;
            v.push(k);
        }
        v
    };
    // Le mot d'une date en morceaux (« 25 | جوان | 2026 ») : le lecteur ne l'a pris que
    // parce qu'il ÉGALE un nom de mois de la liste fermée du pack ; mal lu, il n'aurait
    // fait aucune date. Seules ses lettres sont dispensées : le jour et l'année restent
    // soumis au seuil.
    let mois = |i: usize| {
        js[i].texte.chars().any(char::is_alphabetic)
            && !js[i].texte.chars().any(|c| c.is_ascii_digit())
            && js[..i].iter().rev().take(4).any(|d| {
                d.page == js[i].page
                    && d.date.is_some()
                    && d.date_fin.is_some_and(|f| f > js[i].ordinal)
            })
    };
    let seconde_ecriture = |i: usize| seconde_ecriture(js, pack, i);
    js.iter()
        .enumerate()
        .filter(|(_, j)| j.incertain(pack) && !ponctuation(j))
        .filter(|&(i, j)| {
            // la seule confiance de la ligne la rend incertaine… quand un AUTRE mot de la
            // ligne y a un caractère plus faible que la ligne elle-même : c'est lui qui la fait
            // baisser, et ce mot-là reste incertain. « FACTURE (0,68) | N° | 2026-0215 (0,999) »,
            // ligne à 0,96 (FACT_069) ; « 25 | : (0,63) », ligne à 0,89 (FACT_056).
            let explique = caracteres_surs(j)
                && j.confiance.is_some_and(|ligne_c| {
                    ligne(i).into_iter().filter(|&k| k != i).any(|k| {
                        // une ponctuation sous le seuil du texte suffit : sa lecture ne
                        // se moyenne pas comme celle d'un mot (« 19 (1) | : (0,93) »,
                        // ligne à 0,88 ; FACT_075)
                        js[k].faible.is_some_and(|f| {
                            pack.confiance_du_texte.is_some_and(|s| f < s)
                                && (f < ligne_c || ponctuation(&js[k]))
                        })
                    })
                });
            // … ou quand chaque caractère de la ligne entière est lu au seuil du texte : la
            // moyenne de ces caractères ne peut pas être sous ce seuil, la confiance de la
            // ligne vient d'une autre lecture (« Date : 06/03/2026 », caractères à 0,998 et
            // plus, ligne à 0,95 ; FACT_016, 093).
            let ligne_sure = j.confiance.is_some()
                && ligne(i).into_iter().all(|k| {
                    !js[k].douteux
                        && pack
                            .confiance_du_texte
                            .is_some_and(|s| js[k].faible.is_some_and(|f| f >= s))
                        && !pack
                            .manque_du_caractere
                            .is_some_and(|m| m > 0.0 && js[k].manque.is_some_and(|x| x > m))
                });
            !explique && !ligne_sure && !mois(i) && !seconde_ecriture(i)
        })
        .map(|(_, j)| (j.page, j.ordinal))
        .collect()
}

/// Une valeur qu'aucun calcul ne prouve — une date, un identifiant, un nom, un texte — n'est
/// affirmée que si l'OCR l'a lue avec assurance : chacun de ses jetons au moins au seuil du
/// pack (`lecture.confiance_du_texte`). Sinon elle reste, SIGNALÉE : une piste, pas une
/// lecture. Banc sans IA du 4 novembre 2026 : chaque date, matricule ou registre faux non
/// prouvé avait un jeton lu à moins de 0,96 (« 4084013Z » pour « 4064013Z », « 2028 » pour
/// « 2026 »), et 1 108 justes sur 1 109 étaient lues à 0,97 ou plus.
///
/// Les champs `garantis` ne passent pas par là : un calcul, une seconde écriture ou un domaine
/// fermé les valide déjà. Une valeur qui égale l'identité du dossier non plus : la base la
/// confirme, caractère par caractère.
pub fn assurance(
    entree: &Entree,
    champs: &mut BTreeMap<String, ChampSortie>,
    garantis: &BTreeSet<&str>,
) {
    // les jetons lus sans assurance, ou dont un mot a pu être mal lu (`Jeton::incertain`)
    let incertains = jetons_incertains(entree);
    let connue = entree
        .connus
        .as_ref()
        .and_then(|c| c.dossier.as_ref())
        .map(|d| {
            let compact = |s: &str| {
                s.chars()
                    .filter(|c| c.is_alphanumeric())
                    .flat_map(|c| c.to_uppercase())
                    .collect::<String>()
            };
            (compact(&d.matricule), compact)
        });
    let compacter = |s: &str| -> String {
        s.chars()
            .filter(|c| c.is_alphanumeric())
            .flat_map(char::to_uppercase)
            .collect()
    };
    let connus_compacts: BTreeSet<String> = entree
        .connus
        .as_ref()
        .map(|c| {
            c.dossier
                .iter()
                .flat_map(|d| [Some(d.matricule.as_str()), d.raison_sociale.as_deref()])
                .chain(
                    c.tiers
                        .iter()
                        .flat_map(|t| [Some(t.matricule.as_str()), t.raison_sociale.as_deref()]),
                )
                .flatten()
                .map(compacter)
                .filter(|k| !k.is_empty())
                .collect()
        })
        .unwrap_or_default();
    for (code, c) in champs.iter_mut() {
        if garantis.contains(code.as_str()) || !matches!(c.statut.as_str(), "prouve" | "conforme") {
            continue;
        }
        let Some(v) = c.valeur.as_deref() else {
            continue;
        };
        if connue
            .as_ref()
            .is_some_and(|(m, compact)| !m.is_empty() && compact(v) == *m)
        {
            continue;
        }
        // Une valeur égale à ce que le dossier connaît — le nom ou le matricule de sa fiche,
        // celle d'un tiers — est lue DEUX fois : sur la pièce, et dans la fiche confirmée par
        // la personne. Une lecture fausse ne retombe pas exactement sur la fiche.
        if !v.trim().is_empty() && connus_compacts.contains(&compacter(v)) {
            continue;
        }
        if c.refs
            .iter()
            .any(|r| incertains.contains(&(r.page, r.ordinal)))
        {
            c.statut = "signale".into();
        }
    }
}
