-- Corriger un règlement garde son justificatif (24 décembre 2026).
--
-- `paiement_corriger` annule l'ancien règlement et inscrit le nouveau, mais laissait la preuve sur
-- l'ancien : la revue disait « Sans justificatif » au-dessus du justificatif joint. La preuve suit
-- désormais le règlement, par les mêmes faits que `justificatif_deplacer` : détachée de l'ancien,
-- rattachée au nouveau (R7, rien ne se réécrit).

create or replace function public.paiement_corriger(p_paiement uuid, p_motif uuid, p_moyen text, p_montant bigint, p_paye_le date, p_reference text)
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_ancien  capture.paiements;
  v_preuve  uuid;
  v_nouveau uuid;
begin
  select * into v_ancien from capture.paiements where id = p_paiement;
  if v_ancien.id is null then
    raise exception 'refus.introuvable.paiement' using errcode = '42501';
  end if;
  if v_ancien.moyen_code = 'non_paye' then
    raise exception 'refus.paiement.non_paye_ne_se_corrige_pas' using errcode = 'check_violation';
  end if;
  if not coalesce((select m.remplace from ref.paiement_motifs_annulation m where m.id = p_motif), false) then
    raise exception 'refus.paiement.motif_qui_retire' using errcode = 'check_violation';
  end if;
  select v.justificatif_piece_id into v_preuve from public.paiements_v v where v.id = p_paiement;

  -- L'ancien d'abord : le total réglé est jugé sans lui, et rien n'existe
  -- entre les deux écritures pour un autre lecteur.
  perform public.paiement_annuler(p_paiement, p_motif);

  insert into capture.paiements
    (tenant_id, entity_id, vis, piece_id, moyen_code, pack_version_id,
     montant_mineur, devise, paye_le, reference)
  values
    (v_ancien.tenant_id, v_ancien.entity_id, v_ancien.vis, v_ancien.piece_id, p_moyen,
     v_ancien.pack_version_id, p_montant, v_ancien.devise, p_paye_le, nullif(trim(p_reference), ''))
  returning id into v_nouveau;

  if v_preuve is not null then
    insert into capture.paiement_justificatifs (tenant_id, paiement_id, piece_id, fait)
    values (v_ancien.tenant_id, p_paiement, null, 'detache'),
           (v_ancien.tenant_id, v_nouveau, v_preuve, 'rattache');
  end if;

  return v_nouveau;
end
$function$;

-- Les règlements déjà corrigés retrouvent leur preuve. Une correction inscrit l'annulation et le
-- nouveau règlement dans UNE transaction : même pièce, même instant (`created_at` = now()). La
-- chaîne se suit jusqu'au règlement vivant, qui n'est servi que s'il n'a aucune preuve, et si une
-- seule remonte jusqu'à lui.
with recursive correction as (
  select a.annule_paiement_id as ancien, n.id as nouveau
    from capture.paiements a
    join ref.paiement_motifs_annulation m on m.id = a.annulation_motif_id and m.remplace
    join capture.paiements n on n.piece_id = a.piece_id and n.created_at = a.created_at
                            and n.annule_paiement_id is null and n.id <> a.annule_paiement_id
),
chaine as (
  select c.ancien as porteur, c.nouveau, v.justificatif_piece_id as preuve, 1 as pas
    from correction c
    join public.paiements_v v on v.id = c.ancien and v.justificatif_piece_id is not null
  union all
  select h.porteur, c.nouveau, h.preuve, h.pas + 1
    from chaine h join correction c on c.ancien = h.nouveau
   where h.pas < 100
),
a_rendre as (
  select n.id as nouveau, n.tenant_id, min(h.porteur::text)::uuid as porteur, min(h.preuve::text)::uuid as preuve
    from chaine h
    join public.paiements_v n on n.id = h.nouveau and not n.eteint and n.justificatif_piece_id is null
   where not exists (select 1 from capture.paiement_justificatifs j where j.paiement_id = n.id)
   group by n.id, n.tenant_id
  having count(distinct h.preuve) = 1 and count(distinct h.porteur) = 1
)
insert into capture.paiement_justificatifs (tenant_id, paiement_id, piece_id, fait)
select r.tenant_id, r.porteur, null, 'detache' from a_rendre r
union all
select r.tenant_id, r.nouveau, r.preuve, 'rattache' from a_rendre r;
