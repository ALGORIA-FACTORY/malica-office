/**
 * Le taux nul que la mention IMPRIMÉE nomme : EXO ou EXPORT (23 décembre 2026).
 *
 * ================================================================= POURQUOI
 *
 * Pilote, une facture de vente titrée « FACTURE EXPORT », TVA nulle : « taux de TVA à préciser :
 * EXO, EXPORT ou un mélange de taux », et aucune écriture. Les deux taux valent zéro : la TVA
 * et le total tiennent sous l'un comme sous l'autre, et l'arithmétique seule ne les sépare
 * jamais. Or le barème les distingue (EXO, Code TVA, tableau A : pas de droit à déduction ;
 * EXPORT, art. 11 : droit à déduction conservé), et la règle existe déjà :
 *
 * DÉCISION du dirigeant (5 novembre 2026, `20261205091900_le_taux_nul_suit_la_mention_imprimee`) :
 * le code suit la mention imprimée — « exonéré » → EXO ; « export », « exportation », « en
 * suspension » → EXPORT ; sans mention, rien n'est affirmé et le comptable choisit.
 *
 * Le moteur Rust l'appliquait à la part exonérée d'une ventilation (`groupe_taux`) ; le jugement
 * d'une facture à un seul taux ne la lisait pas. Les mentions et le code que chacune nomme
 * viennent de la même source que celle du moteur : les repères des champs que la preuve
 * `groupe_taux` désigne (`exoneration` → `taux_exonere`, `autres_exonerations`). Aucun mot ni
 * aucun code n'est écrit ici.
 *
 * Une mention se reconnaît mot à mot, sans accents ni casse, les plus longues d'abord : « Exonéré
 * export » est une mention d'export, pas « Exonéré » suivi d'« export ». Deux mentions de codes
 * différents (une raison sociale « Import Export » sur une facture « Exonéré de TVA ») : rien
 * n'est nommé, comme au moteur.
 */
import type { Requete } from "../db.ts";

/** Une forme de mention imprimée, et le code du taux nul qu'elle nomme. */
export interface MentionDuTauxNul {
  forme: string;
  code: string;
}

/** Les lettres et les chiffres, sans accents ni casse, séparés d'un seul blanc. */
function cle(texte: string): string {
  return texte
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * Le code que les mentions imprimées sur la pièce nomment, s'il est UNIQUE, avec la forme qui l'a
 * nommé ; sinon `null`. Une forme que le référentiel range sous deux codes ne nomme rien.
 */
export function codeNommeParLaMention(
  texte: string | null | undefined,
  mentions: readonly MentionDuTauxNul[],
): MentionDuTauxNul | null {
  if (!texte) return null;
  const codesDeLaForme = new Map<string, Set<string>>();
  for (const m of mentions) {
    const k = cle(m.forme);
    if (k === "") continue;
    codesDeLaForme.set(k, (codesDeLaForme.get(k) ?? new Set()).add(m.code));
  }
  const formes = [...codesDeLaForme]
    .filter(([, codes]) => codes.size === 1)
    .map(([k, codes]) => ({ k, code: [...codes][0]! }))
    .sort((a, b) => b.k.length - a.k.length || (a.k < b.k ? -1 : 1));
  // Le texte entre deux blancs : une forme se cherche mot à mot, jamais dans un mot.
  let reste = ` ${cle(texte)} `;
  const trouvees: MentionDuTauxNul[] = [];
  for (const { k, code } of formes) {
    const motif = ` ${k} `;
    if (!reste.includes(motif)) continue;
    trouvees.push({ forme: k, code });
    // Une forme reconnue est consommée : une plus courte ne la relit pas.
    reste = reste.split(motif).join("  ");
  }
  const codes = new Set(trouvees.map((t) => t.code));
  return codes.size === 1 ? trouvees[0]! : null;
}

/**
 * La mention qui QUALIFIE le titre imprimé de la pièce (revue de la PR 627, 23 décembre 2026),
 * s'il en est une, et elle seule : « FACTURE EXPORT », « Facture d'export ».
 *
 * Le haut de la page porte aussi la raison sociale et l'adresse : une société « ACME IMPORT
 * EXPORT » qui facture « Exonéré de TVA » n'est pas une facture d'export. Une mention ne compte
 * donc au titre que si elle SUIT un intitulé du document (`titres`, les repères du champ que le
 * référentiel range au domaine `titre_de_piece`), séparée de lui au plus par des mots d'une ou
 * deux lettres (« à l' », « de », « d' »). Ailleurs dans le haut de la page, elle se lit avec le
 * reste de la page, où deux mentions de codes différents ne nomment rien.
 */
export function codeQualifiantLeTitre(
  texte: string | null | undefined,
  titres: readonly string[],
  mentions: readonly MentionDuTauxNul[],
): MentionDuTauxNul | null {
  if (!texte) return null;
  const mots = cle(texte).split(" ");
  const longueur = Math.max(0, ...mentions.map((m) => cle(m.forme).split(" ").length));
  const qualifiants: string[] = [];
  for (const titre of new Set(titres.map(cle).filter((t) => t !== ""))) {
    const t = titre.split(" ");
    for (let i = 0; i + t.length <= mots.length; i++) {
      if (t.some((m, k) => mots[i + k] !== m)) continue;
      let j = i + t.length;
      while (j < mots.length && mots[j]!.length <= 2) j++;
      qualifiants.push(mots.slice(j, j + longueur).join(" "));
    }
  }
  // Chaque titre qualifié se lit seul : deux titres de codes différents ne nomment rien.
  const nommes = qualifiants.flatMap((q) => {
    // La mention commence le qualifiant : « FACTURE N° 12 », suivi plus loin d'« export », non.
    const m = codeNommeParLaMention(q, mentions);
    return m && ` ${q} `.startsWith(` ${m.forme} `) ? [m] : [];
  });
  return new Set(nommes.map((m) => m.code)).size === 1 ? nommes[0]! : null;
}

/**
 * Les intitulés imprimés d'un document (« FACTURE », « NOTE D'HONORAIRES », « فاتورة ») : les
 * repères des champs de grille dont le concept relève du domaine `titre_de_piece`.
 */
export async function lireLesTitresDePiece(db: Requete): Promise<string[]> {
  const { rows } = await db.query<{ forme: string }>(
    `select forme from (
       select distinct f.forme
         from ref.grille_champs c
         join ref.concepts k on k.id = c.concept_id
        cross join lateral unnest(c.reperes_fr || c.reperes_ar) as f(forme)
        where k.domaine = 'titre_de_piece'
     ) t order by forme collate "C"`,
  );
  return rows.map((r) => r.forme);
}

/**
 * Les mentions d'exonération des grilles et le code du taux nul que chacune nomme, tels que la
 * preuve `groupe_taux` les désigne : `exoneration` (champ) → `taux_exonere` (code), et chaque
 * `autres_exonerations` (champ → code). Les repères français et arabes du champ sont ses formes.
 */
export async function lireLesMentionsDuTauxNul(db: Requete): Promise<MentionDuTauxNul[]> {
  const { rows } = await db.query<MentionDuTauxNul>(
    `with nommees as (
       select p.grille_id, p.expression ->> 'exoneration' as champ,
              p.expression ->> 'taux_exonere' as code
         from ref.grille_preuves p
        where p.expression ? 'exoneration' and p.expression ? 'taux_exonere'
       union
       select p.grille_id, e.key, e.value #>> '{}'
         from ref.grille_preuves p,
              jsonb_each(p.expression -> 'autres_exonerations') e
        where jsonb_typeof(p.expression -> 'autres_exonerations') = 'object'
     )
     select forme, code from (
     select distinct f.forme, n.code
       from nommees n
       join ref.grille_champs c on c.grille_id = n.grille_id and c.code = n.champ
      cross join lateral unnest(c.reperes_fr || c.reperes_ar) as f(forme)
      where n.code is not null
     ) m
      order by forme collate "C", code collate "C"`,
  );
  return rows;
}
