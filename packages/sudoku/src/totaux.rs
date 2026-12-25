//! Tout total LIBELLÉ de la pièce s'explique par la solution, ou la pièce n'est pas prouvée.
//!
//! Le centre ferme des sommes sur des montants lus ; il ne regarde pas ceux qu'il n'a pas pris.
//! Revue du 25 décembre 2026 : une rangée d'articles (100 + 19 = 119) fermait à la place du pied
//! (300 + 57 = 357, le TTC mal lu), et un « Net à payer 358,000 » bien lu restait sans effet
//! sous un total de 357,000. Ici, sur la solution unique, chaque montant que son libellé nomme
//! total de la grille est comparé à la valeur retenue :
//!
//! - l'une de ses écritures l'égale : le libellé est respecté ;
//! - l'écart est fait des parties du pied que la pièce imprime ou que la solution porte (le
//!   timbre, la retenue, l'acompte, la remise…) : le total est `explique`, la preuve tient — la
//!   variante qui respecte le libellé est préférée par l'adaptateur (`resoudreLaPiece`) ;
//! - sinon il est `contredit` : la pièce est signalée, et l'écart cité.
//!
//! Et quand le libellé d'un total est suivi d'un nombre illisible, la valeur retenue ne peut pas
//! venir d'un montant sans libellé de total ailleurs sur la page : `illisible`, signalée aussi.
//!
//! Aucun montant n'est posé ici, aucun taux : des jetons lus, comparés entre eux.

use crate::entree::{Entree, Jeton};
use crate::modele::{Contrainte, Modele};
use crate::numerique::Etat;
use crate::reperes::{normaliser, Plan, REPERE_COURT};
use crate::valeurs::Domaine;
use crate::{lettres, RefJeton};
use serde::Serialize;
use std::collections::BTreeSet;

/// Les parties du pied au plus qui expliquent un écart (timbre, retenue et acompte ensemble).
const PARTIES_D_UN_ECART: u32 = 3;

/// Les montants du pied au plus parmi lesquels un écart se cherche : au-delà, une somme juste
/// par hasard ne prouverait plus rien.
const MONTANTS_DU_PIED: usize = 12;

/// Le bloc des totaux s'arrête à un blanc de plus de tant de hauteurs de ligne.
const RANGEES_VIDES: f64 = 2.5;

/// Un montant orphelin porte un libellé : au moins tant de lettres sur sa rangée.
const LETTRES_D_UN_LIBELLE: usize = 3;

/// Le séparateur de milliers : une règle d'écriture des nombres, pas un seuil.
const MILLE: i64 = 10i64.pow(3);

/// Un total libellé que la solution ne reprend pas.
#[derive(Serialize, Clone)]
pub struct EcartDeLibelle {
    pub champ: String,
    /// Le montant imprimé sous le libellé ; absent quand il est illisible.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lu: Option<String>,
    /// La valeur que la solution retient.
    pub retenu: String,
    pub refs: Vec<RefJeton>,
    /// `explique`, `contredit`, `illisible`, ou `hors_du_noyau` : le total contredit est un champ
    /// qu'une preuve PARTIELLE ne lit pas (le net) ; elle n'en affirme rien, le noyau tient.
    /// `sans_montant` : le libellé est imprimé, son nombre perdu ; ce seul champ n'est pas affirmé.
    pub genre: &'static str,
}

/// Un montant libellé, imprimé sous les totaux, que ni la solution ni aucun champ de la grille ne
/// reprend (« Débours 845,300 », « Solde antérieur 2 310,000 »). Il n'infirme pas la preuve : il
/// se dit, pour que la comptabilité le voie.
#[derive(Serialize, Clone)]
pub struct MontantOrphelin {
    pub libelle: String,
    pub valeur: String,
    pub refs: Vec<RefJeton>,
}

/// Ce que la pièce imprime autour de ses totaux et que la solution ne reprend pas.
#[derive(Default)]
pub struct Bilan {
    pub ecarts: Vec<EcartDeLibelle>,
    pub orphelins: Vec<MontantOrphelin>,
}

impl EcartDeLibelle {
    pub fn refuse(&self) -> bool {
        matches!(self.genre, "contredit" | "illisible")
    }
}

/// Les champs qui sont un total de la grille : le total d'une équation, et ceux que la preuve
/// `lettres` nomme (`egal_a`) — le net à payer d'une variante dont aucune équation ne le lit.
fn champs_totaux(entree: &Entree, des_equations: &[usize]) -> BTreeSet<usize> {
    let grille = &entree.grille;
    let mut t: BTreeSet<usize> = des_equations.iter().copied().collect();
    for e in grille
        .preuves
        .iter()
        .filter(|p| p.statut.as_deref() != Some("a_traduire"))
        .filter_map(|p| p.expression.as_ref())
        .filter(|e| e.get("op").and_then(|o| o.as_str()) == Some(lettres::OP))
    {
        if let Ok(op) = lettres::lire_op(grille, e) {
            t.extend(op.egal_a);
        }
    }
    t
}

/// `ecart` est-il une somme signée d'une à `PARTIES_D_UN_ECART` parties ?
fn explique(ecart: i64, parties: &[i64]) -> bool {
    fn essai(reste: i64, parties: &[i64], encore: u32) -> bool {
        reste == 0
            || (encore > 0
                && parties.iter().enumerate().any(|(i, &p)| {
                    essai(reste - p, &parties[i + 1..], encore - 1)
                        || essai(reste + p, &parties[i + 1..], encore - 1)
                }))
    }
    parties.len() <= MONTANTS_DU_PIED && essai(ecart, parties, PARTIES_D_UN_ECART)
}

/// Un nombre que le lecteur n'a pas su lire (« 3S7,000 ») : des chiffres, un séparateur
/// décimal, aucune lecture forte, et ni date ni pourcentage.
fn nombre_illisible(j: &Jeton) -> bool {
    !j.montants.iter().any(|m| m.forte)
        && j.date.is_none()
        && j.identifiants.is_empty()
        && !j.texte.contains('%')
        && j.texte.chars().filter(char::is_ascii_digit).count() >= 2
        && j.texte.contains([',', '.'])
}

/// Les chiffres lisibles d'un nombre illisible sont-ils ceux de `v` ? « 90,O12 » peut être
/// 90,012, une lettre valant n'importe quel chiffre ; « 89,1O2 » ne le peut pas.
fn peut_etre(texte: &str, v: i64, decimales: u32) -> bool {
    let lu: Vec<char> = texte.chars().filter(|c| c.is_alphanumeric()).collect();
    let largeur = decimales as usize + 1;
    let voulu: Vec<char> = format!("{:0largeur$}", v.abs()).chars().collect();
    lu.len() == voulu.len()
        && lu
            .iter()
            .zip(&voulu)
            .all(|(l, v)| l == v || !l.is_ascii_digit())
}

/// Deux jetons imprimés sur la même rangée.
fn meme_rangee(a: &Jeton, b: &Jeton) -> bool {
    let (ha, hb) = (
        (a.y1 - a.y0).max(f64::EPSILON),
        (b.y1 - b.y0).max(f64::EPSILON),
    );
    b.page == a.page && (a.y1.min(b.y1) - a.y0.max(b.y0)) / ha.min(hb) > 0.5
}

/// Les mots de la rangée de `i`, sans lui, de gauche à droite.
fn libelle_de_la_rangee(jetons: &[Jeton], i: usize) -> String {
    let mut mots: Vec<&Jeton> = jetons
        .iter()
        .enumerate()
        .filter(|(k, b)| {
            *k != i && b.montants.iter().all(|m| !m.forte) && meme_rangee(&jetons[i], b)
        })
        .map(|(_, b)| b)
        .collect();
    mots.sort_by(|x, y| x.x0.total_cmp(&y.x0));
    mots.iter()
        .map(|b| b.texte.trim())
        .filter(|t| t.chars().any(char::is_alphabetic))
        .collect::<Vec<_>>()
        .join(" ")
}

/// Les repères qu'un libellé de la rangée de `i` peut porter : un repère court (« RS », « R. ») n'y
/// compte que comme un mot entier. Cherché n'importe où, « RS » se lisait dans « Débours ».
fn reperes_de_la_rangee(jetons: &[Jeton], i: usize, reperes: &[String]) -> Vec<String> {
    let a = &jetons[i];
    let ha = (a.y1 - a.y0).max(f64::EPSILON);
    let mot_entier = |r: &str| {
        jetons
            .iter()
            .filter(|b| {
                let hb = (b.y1 - b.y0).max(f64::EPSILON);
                b.page == a.page && (a.y1.min(b.y1) - a.y0.max(b.y0)) / ha.min(hb) > 0.5
            })
            .flat_map(|b| b.texte.split(|c: char| !c.is_alphanumeric()))
            .any(|m| normaliser(m) == r)
    };
    reperes
        .iter()
        .filter(|r| r.chars().count() >= REPERE_COURT || mot_entier(r))
        .cloned()
        .collect()
}

/// Le montant fort de `i`, avec les milliers que le lecteur a rendus dans un jeton à part
/// (« 2 | 310,000 »). Le millier se compte dans la précision de la devise (`decimales`).
fn montant_entier(jetons: &[Jeton], plan: &Plan, i: usize, decimales: u32) -> Option<i64> {
    let millier = MILLE * 10i64.pow(decimales);
    let j = &jetons[i];
    let v = j
        .montants
        .iter()
        .filter(|m| m.forte)
        .map(|m| m.v.abs())
        .max()?;
    let milliers = plan
        .voisin_gauche(i)
        .map(|k| &jetons[k])
        .filter(|g| j.x0 - g.x1 <= j.y1 - j.y0 && v < millier)
        .map(|g| g.texte.trim())
        .filter(|t| (1..=3).contains(&t.len()) && t.chars().all(|c| c.is_ascii_digit()))
        .and_then(|t| t.parse::<i64>().ok());
    Some(milliers.map_or(v, |m| m.saturating_mul(millier).saturating_add(v)))
}

/// Les montants libellés imprimés sous le dernier total retenu, dans sa colonne et sans
/// interruption du bloc, que rien n'explique : ni une valeur de la solution, ni leur somme, ni un
/// libellé que la grille connaît (`connu`). Un tableau commence où une rangée porte deux montants, ou
/// un titre dans la colonne : ses articles, imprimés sous les totaux, ne sont pas des orphelins.
fn orphelins(
    entree: &Entree,
    plan: &Plan,
    dernier_total: usize,
    connu: &dyn Fn(usize) -> bool,
    valeurs: &[i64],
) -> Vec<MontantOrphelin> {
    let jetons = &entree.jetons;
    let base = &jetons[dernier_total];
    let fort = |j: &Jeton| j.montants.iter().any(|m| m.forte);
    let autre_montant = |i: usize| {
        jetons
            .iter()
            .enumerate()
            .any(|(k, b)| k != i && b.origine.is_none() && fort(b) && meme_rangee(&jetons[i], b))
    };
    let lettres = |t: &str| t.chars().filter(|c| c.is_alphabetic()).count();
    let mut dessous: Vec<usize> = (0..jetons.len())
        .filter(|&i| {
            let j = &jetons[i];
            j.page == base.page
                && j.origine.is_none()
                && j.y0 >= (base.y0 + base.y1) / 2.0
                && j.x1.min(base.x1) > j.x0.max(base.x0)
                && (fort(j) || (lettres(&j.texte) >= LETTRES_D_UN_LIBELLE && !autre_montant(i)))
        })
        .collect();
    dessous.sort_by(|&x, &y| jetons[x].y0.total_cmp(&jetons[y].y0));
    let mut out = Vec::new();
    let mut avant = base;
    for i in dessous {
        let j = &jetons[i];
        if j.y0 - avant.y1 > RANGEES_VIDES * (avant.y1 - avant.y0) || !fort(j) || autre_montant(i) {
            break;
        }
        avant = j;
        let Some(v) = montant_entier(jetons, plan, i, entree.pack.decimales) else {
            continue;
        };
        let libelle = libelle_de_la_rangee(jetons, i);
        if v == 0 || connu(i) || lettres(&libelle) < LETTRES_D_UN_LIBELLE || explique(v, valeurs) {
            continue;
        }
        out.push(MontantOrphelin {
            libelle,
            valeur: v.to_string(),
            refs: vec![RefJeton {
                page: j.page,
                ordinal: j.ordinal,
            }],
        });
    }
    out
}

/// Les totaux libellés que la solution `etat` ne reprend pas, et les montants orphelins.
pub fn bilan(
    entree: &Entree,
    plan: &Plan,
    dom: &Domaine,
    modele: &Modele,
    reperes: &[Vec<String>],
    des_equations: &[usize],
    etat: &Etat,
) -> Bilan {
    let grille = &entree.grille;
    let totaux = champs_totaux(entree, des_equations);
    let retenue = |champ: usize| -> Option<i64> {
        (0..modele.vars.len())
            .filter(|&i| modele.vars[i].champ == champ)
            .find_map(|i| etat.s[i].filter(|x| !x.absent).map(|x| x.v))
    };
    // Le total d'une équation le plus haut : ce qu'un total que la variante ne lit pas (le net
    // à payer) doit égaler, à ses parties près.
    let sommes: Vec<i64> = modele
        .contraintes
        .iter()
        .filter_map(|cp| match &cp.c {
            Contrainte::Lin { termes, .. } => match termes.first() {
                Some((crate::modele::Unite::S(i), _)) => {
                    etat.s[*i].filter(|x| !x.absent).map(|x| x.v)
                }
                _ => None,
            },
            _ => None,
        })
        .collect();
    if sommes.is_empty() {
        return Bilan::default();
    }

    // Le champ qu'un libellé nomme : celui du plus long repère lu juste avant le montant
    // (« Net à payer TTC » est un net, « Acompte TTC » un acompte). À égalité, tous.
    let montants: Vec<usize> = (0..grille.champs.len())
        .filter(|&c| grille.champs[c].genre == "montant")
        .collect();
    let nommes = |i: usize| -> Vec<usize> {
        let mut long = 0;
        let mut v = Vec::new();
        for &c in &montants {
            for r in &reperes_de_la_rangee(&entree.jetons, i, &reperes[c]) {
                let n = r.chars().count();
                if n >= long && plan.libelle_avant(i, std::slice::from_ref(r)) {
                    if n > long {
                        long = n;
                        v.clear();
                    }
                    if !v.contains(&c) {
                        v.push(c);
                    }
                }
            }
        }
        v
    };
    let mut libelles: Vec<(usize, Vec<usize>)> = Vec::new();
    for (i, j) in entree.jetons.iter().enumerate() {
        if j.origine.is_none() && (j.montants.iter().any(|m| m.forte) || nombre_illisible(j)) {
            let c = nommes(i);
            if !c.is_empty() {
                libelles.push((i, c));
            }
        }
    }

    // Les parties : ce que la solution porte de facultatif, le droit fixe annoncé, et tout
    // montant imprimé sous le libellé d'un champ que cette variante ne lit pas.
    let dans_le_modele: BTreeSet<usize> = modele
        .vars
        .iter()
        .map(|v| v.champ)
        .chain(
            modele
                .groupes
                .iter()
                .flat_map(|g| [g.champ_base, g.champ_montant]),
        )
        .collect();
    let mut parties: BTreeSet<i64> = BTreeSet::new();
    for (i, v) in modele.vars.iter().enumerate() {
        if v.facultatif && !totaux.contains(&v.champ) {
            parties.extend(etat.s[i].filter(|x| !x.absent).map(|x| x.v.abs()));
        }
    }
    for cp in &modele.contraintes {
        if let Contrainte::Charge {
            m, fixe: Some(f), ..
        } = cp.c
        {
            let lue = etat.s[m].is_some_and(|x| !x.absent);
            if !lue && plan.annonce(&reperes[modele.vars[m].champ]) {
                parties.insert(f);
            }
        }
    }
    // Un champ que la variante ne lit pas s'imprime aussi au bout de sa rangée, après son taux ou
    // sa base (« Retenue à la source | 1 % | 153,153 »).
    let non_lus: Vec<usize> = montants
        .iter()
        .copied()
        .filter(|c| {
            !totaux.contains(c) && !dans_le_modele.contains(c) && !grille.champs[*c].repetee
        })
        .collect();
    for (i, j) in entree.jetons.iter().enumerate() {
        let nomme = libelles
            .iter()
            .find(|(k, _)| *k == i)
            .map(|(_, c)| c.iter().all(|c| non_lus.contains(c)));
        let sien = nomme.unwrap_or_else(|| {
            non_lus.iter().any(|&c| {
                let siens = reperes_de_la_rangee(&entree.jetons, i, &reperes[c]);
                plan.fin_de_rangee_libellee(i, &siens)
                    // un seul jeton pour le libellé et son taux (« Retenue à la source 8 % »)
                    || plan.ancre(i, &siens, None, false)
            })
        });
        if !sien || j.origine.is_some() {
            continue;
        }
        for m in j.montants.iter().filter(|m| m.forte) {
            parties.insert(m.v.abs());
            // Un montant coupé à son séparateur de milliers (« -9 | 996,000 »).
            if let Some(k) = plan.voisin_gauche(i) {
                let milliers = &entree.jetons[k];
                let entier = milliers.texte.trim().trim_start_matches(['-', '−']);
                if (1..=3).contains(&entier.len()) && entier.chars().all(|c| c.is_ascii_digit()) {
                    parties.extend(
                        milliers
                            .montants
                            .iter()
                            .map(|t| t.v.abs().saturating_mul(MILLE).saturating_add(m.v.abs())),
                    );
                }
            }
        }
    }
    parties.remove(&0);

    let valeurs_lues: BTreeSet<i64> = etat
        .s
        .iter()
        .flatten()
        .filter(|x| !x.absent)
        .map(|x| x.v)
        .chain(
            etat.g
                .iter()
                .flatten()
                .flat_map(|g| g.instances.iter().flat_map(|x| [x.m, x.b]))
                .flatten(),
        )
        .collect();

    // Sous les totaux, un montant libellé que rien ne reprend : il se dit, et il explique l'écart
    // d'un total qui le compte (« TTC 119,000 | Débours 6,500 | Total à payer 125,500 »).
    let dernier_total = libelles
        .iter()
        .filter(|(i, c)| {
            c.iter().any(|c| totaux.contains(c))
                && entree.jetons[*i]
                    .montants
                    .iter()
                    .any(|m| valeurs_lues.contains(&m.v) || valeurs_lues.contains(&-m.v))
        })
        .map(|(i, _)| *i)
        .max_by(|&x, &y| {
            let (x, y) = (&entree.jetons[x], &entree.jetons[y]);
            x.page.cmp(&y.page).then(x.y0.total_cmp(&y.y0))
        });
    let orphelins = dernier_total.map_or_else(Vec::new, |total| {
        let connu = |i: usize| {
            libelles.iter().any(|(k, _)| *k == i)
                || montants.iter().any(|&c| {
                    let siens = reperes_de_la_rangee(&entree.jetons, i, &reperes[c]);
                    plan.fin_de_rangee_libellee(i, &siens)
                })
        };
        let valeurs: BTreeSet<i64> = valeurs_lues
            .iter()
            .chain(&parties)
            .map(|v| v.abs())
            .collect();
        orphelins(
            entree,
            plan,
            total,
            &connu,
            &valeurs.into_iter().filter(|&v| v != 0).collect::<Vec<_>>(),
        )
    });
    parties.extend(
        orphelins
            .iter()
            .filter_map(|o| o.valeur.parse::<i64>().ok()),
    );
    let parties: Vec<i64> = parties.into_iter().collect();

    let partielle = grille.preuves.iter().any(|p| p.partielle);

    // Un droit ou une retenue que la solution porte se compare aussi à son libellé : « Timbre
    // fiscal 1,000 » n'est pas 2,000, pris dans la quantité d'une ligne.
    let portes: BTreeSet<usize> = modele
        .vars
        .iter()
        .enumerate()
        .filter(|(i, v)| v.facultatif && etat.s[*i].is_some_and(|x| !x.absent))
        .map(|(_, v)| v.champ)
        .collect();

    let mut sortie = Vec::new();
    for &t in totaux.union(&portes) {
        let siens: Vec<usize> = libelles
            .iter()
            .filter(|(_, c)| c.contains(&t))
            .map(|(i, _)| *i)
            .collect();
        if siens.is_empty() {
            // Son libellé est imprimé sans aucun nombre (l'OCR l'a perdu), et la valeur retenue
            // n'est que celle d'un AUTRE total : rien n'a lu ce total-ci.
            if let Some(v) = retenue(t).filter(|v| {
                let libellee = |c: usize| {
                    dom.valeurs.get(v).is_some_and(|x| {
                        x.occurrences.iter().any(|o| {
                            plan.libelle_avant_a_une_lettre(o.jeton, &reperes[c])
                                || plan.apparie(o.jeton, &reperes[c])
                                || plan.ancre(o.jeton, &reperes[c], None, true)
                        })
                    })
                };
                totaux.contains(&t)
                    && plan.annonce(&reperes[t])
                    && !libellee(t)
                    && totaux
                        .iter()
                        .any(|&c| c != t && (retenue(c) == Some(*v) || libellee(c)))
            }) {
                sortie.push(EcartDeLibelle {
                    champ: grille.champs[t].code.clone(),
                    lu: None,
                    retenu: v.to_string(),
                    refs: Vec::new(),
                    genre: "sans_montant",
                });
            }
            continue;
        }
        let voulues: Vec<i64> = match retenue(t) {
            Some(v) => vec![v],
            None => sommes.clone(),
        };
        let porte = |i: usize| {
            entree.jetons[i]
                .montants
                .iter()
                .any(|m| voulues.contains(&m.v) || voulues.contains(&-m.v))
        };
        // Un taux ou une base s'imprime entre le libellé d'un droit et son montant (« Retenue à la
        // source | 1,5 | % | 145,882 ») : le montant est la dernière valeur de la rangée.
        let au_bout = || {
            !totaux.contains(&t)
                && (0..entree.jetons.len())
                    .any(|i| porte(i) && plan.fin_de_rangee_libellee(i, &reperes[t]))
        };
        // Un total qui se redit plus bas en se contredisant : la dernière écriture compte aussi.
        let derniere = siens.iter().rposition(|&i| porte(i));
        let redits = derniere.map_or(&[][..], |k| &siens[k + 1..]);
        let siens = match derniere {
            Some(_) if totaux.contains(&t) && !redits.is_empty() => redits,
            Some(_) => continue,
            None if au_bout() => continue,
            None => &siens[..],
        };
        let cite = |i: usize| {
            vec![RefJeton {
                page: entree.jetons[i].page,
                ordinal: entree.jetons[i].ordinal,
            }]
        };
        // la dernière écriture du total : un report en tête de page n'est pas le total
        let lisible = siens
            .iter()
            .rev()
            .find(|&&i| entree.jetons[i].montants.iter().any(|m| m.forte));
        if let Some(&i) = lisible {
            let lus: Vec<i64> = entree.jetons[i]
                .montants
                .iter()
                .filter(|m| m.forte)
                .map(|m| m.v)
                .collect();
            // Sur une photo penchée, le libellé glisse d'une rangée : le montant lu est alors
            // celui d'un AUTRE champ de la solution (« TOTAL HT: | 88,063 », la TVA).
            let glisse = |l: &i64| retenue(t).is_some() && valeurs_lues.contains(l);
            // « Total avec timbre 86,294 » nomme le timbre, mais c'est une somme qui le compte.
            let somme_qui_le_compte = |l: &i64| {
                portes.contains(&t)
                    && voulues.iter().any(|v| {
                        let reste = l.abs() - v.abs();
                        reste > 0
                            && valeurs_lues
                                .iter()
                                .any(|a| reste == *a || valeurs_lues.contains(&(reste - a)))
                    })
            };
            let tenu = lus.iter().any(|l| {
                glisse(l)
                    || somme_qui_le_compte(l)
                    || totaux.contains(&t)
                        && voulues
                            .iter()
                            .any(|v| explique(l.abs() - v.abs(), &parties))
            });
            sortie.push(EcartDeLibelle {
                champ: grille.champs[t].code.clone(),
                lu: lus.first().map(|v| v.to_string()),
                retenu: voulues[0].to_string(),
                refs: cite(i),
                genre: match (tenu, partielle && retenue(t).is_none()) {
                    (true, _) => "explique",
                    (false, true) => "hors_du_noyau",
                    (false, false) => "contredit",
                },
            });
        } else if let (Some(v), Some(&i), None) = (retenue(t), siens.last(), derniere) {
            // le nombre du total est illisible : la valeur retenue porte-t-elle ailleurs son
            // libellé, ou celui d'un autre total que les chiffres lisibles ne démentent pas ?
            let texte = &entree.jetons[i].texte;
            let compatible = peut_etre(texte, v, entree.pack.decimales);
            let nommee = dom.valeurs.get(&v).is_some_and(|x| {
                x.occurrences.iter().any(|o| {
                    std::iter::once(&t)
                        .chain(totaux.iter().filter(|_| compatible))
                        .any(|&c| {
                            plan.libelle_avant_a_une_lettre(o.jeton, &reperes[c])
                                || plan.apparie(o.jeton, &reperes[c])
                        })
                        || entree.jetons[o.jeton].lettres.is_some()
                })
            });
            if !nommee {
                sortie.push(EcartDeLibelle {
                    champ: grille.champs[t].code.clone(),
                    lu: None,
                    retenu: v.to_string(),
                    refs: cite(i),
                    genre: "illisible",
                });
            }
        }
    }
    Bilan {
        ecarts: sortie,
        orphelins,
    }
}
