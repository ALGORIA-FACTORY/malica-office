-- Le paiement rend ses faits, que l'écran dit dans la langue de la personne (4 décembre 2026).
--
-- ================================================================== POURQUOI
--
-- Recette famille H, H-02 : sur l'écran arabe (et anglais), le paiement à régler se lisait
-- « Abonnement Basic — du 03/12/2026 au 02/01/2027 », « Recharge 10 lectures — … ». Ce libellé
-- est composé en français par la base parce qu'il devient la ligne de la FACTURE, émise en
-- français : il ne change pas. L'écran, lui, ne doit pas le recopier.
--
-- `facturation.detail_du_paiement` rend les FAITS du paiement — sa nature, l'offre, la période,
-- les lectures, le mois du relevé —, lus dans les tables qui les portent déjà (la demande et son
-- devis figé, la recharge, le relevé). L'écran compose la phrase par une clé du socle, en fr, en
-- et ar. Un paiement dont la base ne sait pas dire les faits (anciens objets `montee`, `annuel`,
-- une facture, un devis absent) rend NULL : l'écran garde le libellé, isolé du sens d'écriture.
--
-- Aucune valeur métier écrite ici : l'offre se nomme par `ref.offre_a`, la période vient du devis.
-- SECURITY INVOKER : la fonction ne lit que ce que l'appelant lit déjà (RLS des tables).
--
-- REJEU (R11) : `create or replace`, aucune donnée écrite.

begin;

create or replace function facturation.detail_du_paiement(p_paiement uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select case p.objet
    when 'montee_demandee' then
      case when d.devis is null or d.devis -> 'periode' is null then null
           else jsonb_build_object(
             'nature', case when coalesce((d.devis ->> 'annuel')::boolean, false)
                            then 'annuel' else 'abonnement' end,
             'offre', coalesce((ref.offre_a(d.devis ->> 'offre',
                                           (d.devis -> 'periode' ->> 'du')::date)).libelle,
                               d.devis ->> 'offre', d.offre_code),
             'du', (d.devis -> 'periode' ->> 'du')::date,
             'au', (d.devis -> 'periode' ->> 'au_exclu')::date - 1,
             'mois_offerts', (d.devis ->> 'mois_offerts')::integer)
      end
    when 'recharge' then
      case when r.id is null then null
           else jsonb_build_object('nature', 'recharge', 'lectures', r.lectures,
                                   'automatique', r.origine = 'automatique',
                                   'le', r.achetee_le)
      end
    when 'releve' then
      case when rc.id is null then null
           else jsonb_build_object('nature', 'releve', 'periode', rc.periode)
      end
  end
  from facturation.paiements_en_ligne p
  left join facturation.montees_demandees d on d.id = p.montee_demandee_id
  left join facturation.recharges r on r.id = p.recharge_id
  left join facturation.releves_cabinet rc on rc.id = p.releve_id
  where p.id = p_paiement
$$;

revoke all on function facturation.detail_du_paiement(uuid) from public, anon;
grant execute on function facturation.detail_du_paiement(uuid) to authenticated;

comment on function facturation.detail_du_paiement(uuid) is
  'Les faits d''un paiement (nature, offre, période, lectures, mois du relevé) que l''écran dit dans la langue de la personne ; NULL quand la base ne sait pas les dire. Le libellé, lui, reste celui de la facture (recette H-02, 4 décembre 2026).';

commit;
