/**
 * Ce que la dernière lecture d'une pièce d'un type HORS FACTURE a laissé, en quatre faits, pour
 * l'alerte de lecture (`alerteDeLecture`, @malica/socle).
 *
 * Pilote du 27 décembre 2026 : une carte d'identification fiscale dont l'adresse et l'activité
 * étaient lues se disait « Pas lue » dans « Capturer » et « Lue en partie » sur sa fiche. La liste ne
 * regardait que l'émetteur, la date et le total. Elle regarde désormais ce que regarde la fiche
 * (`etatDeLaTete`) : l'information clé de l'écran (`ref.grille_ecran.groupe_cle`) et les valeurs de la
 * vue que le moteur signale. Une valeur donnée au crayon (`lu.<champ>`) compte comme lue, et n'est
 * plus à vérifier.
 *
 * Aucun code de champ ici (R4) : la grille, sa vue et son écran sont des lignes du référentiel.
 */
import type { EtatDeLaGrille } from "@malica/socle/alerte-de-lecture";

/**
 * La colonne `etat_de_la_grille` d'une pièce ; `null` pour une facture, ou sans grille lue. `piece`
 * vient de la requête qui l'appelle (`p.id`) : aucun alias d'ici ne doit s'appeler `p`.
 * La dernière lecture se lit d'abord : une facture, la plupart des pièces, ne paie que cela.
 */
export const etatDeLaGrille = (piece: string): string => `(
  select case when d.grille_code <> 'facture' then (
  select case when min(l.grille_code) is not null then
           jsonb_build_object(
             'lu', coalesce(bool_or(l.valeur is not null or x.corrige), false)
                   or max(cardinality(q.champs)) > 0,
             'sansCle', bool_or(k.groupe_cle is not null)
                        and not coalesce(bool_or(v.cle and (l.valeur is not null or x.corrige)), false)
                        and not coalesce(bool_or(k.cle_corrigee), false),
             'signale', coalesce(bool_or(v.cle is not null and l.statut = 'signale' and not x.corrige),
                                 false),
             'sansTotal', not exists (select 1 from ref.grille_en_tete t
                                       where t.role = 'total' and t.grille_code = min(l.grille_code)))
         end
    from capture.champs_lus l
    cross join lateral (
      select coalesce(array_agg(dit.champ), '{}') as champs
        from precisions_v dit where dit.piece_id = ${piece} and dit.champ like 'lu.%') q
    left join ref.grilles g on g.id = l.grille_id
    left join lateral (
      select e.groupe_cle,
             exists (select 1 from ref.grille_vue w
                      where w.pack_version_id = g.pack_version_id and w.grille_code = g.code
                        and w.groupe = e.groupe_cle
                        and ('lu.' || w.champ_code) = any(q.champs)) as cle_corrigee
        from ref.grille_ecran e
       where e.pack_version_id = g.pack_version_id and e.grille_code = g.code
         and e.valid_from <= current_date and (e.valid_to is null or e.valid_to >= current_date)
       order by e.valid_from desc limit 1) k on true
    left join lateral (
      select bool_or(w.groupe is not distinct from k.groupe_cle and k.groupe_cle is not null) as cle
        from ref.grille_vue w
       where w.pack_version_id = g.pack_version_id and w.grille_code = g.code
         and w.champ_code = l.champ_code and not w.revue_seule
         and w.valid_from <= current_date and (w.valid_to is null or w.valid_to >= current_date)
      having count(*) > 0) v on true
    cross join lateral (
      select ('lu.' || l.champ_code || coalesce('[' || l.rang || ']', '')) = any(q.champs)
             as corrige) x
   where l.piece_id = ${piece} and l.lecture_id = d.lecture_id) end
    from capture.champs_lus d
   where d.piece_id = ${piece} order by d.created_at desc limit 1)`;

/** La ligne rendue par la base, ou rien pour une facture. */
export const versEtatDeLaGrille = (v: unknown): (EtatDeLaGrille & { sansTotal: boolean }) | null =>
  (v as (EtatDeLaGrille & { sansTotal: boolean }) | null) ?? null;
