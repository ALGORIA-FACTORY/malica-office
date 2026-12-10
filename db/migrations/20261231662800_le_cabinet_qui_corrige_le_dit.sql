-- Le cabinet qui corrige la lecture le dit à la personne qui a déposé la pièce.
--
-- ================================================================== POURQUOI
--
-- Décision du dirigeant (9 décembre 2026) : le comptable a le dernier mot sur une lecture, et la
-- personne reçoit une notification dans l'application quand il corrige. Le cabinet corrige en
-- FORÇANT l'écriture (`office.forcer`) : la date, la base, la TVA, le total qu'il inscrit
-- peuvent différer de ce que la pièce portait. Rien ne le disait à la société : sa fiche montrait
-- « Prise en charge », sans dire que la valeur avait changé.
--
-- Deux fonctions :
--
--   1. `app.champs_corriges_par_le_cabinet` compare l'écriture prise en charge à la lecture telle
--      que la société la voit (la lecture, complétée de ses précisions) : une donnée, pas un
--      calcul d'écran. Un montant se compare en nombre ;
--   2. la porte `public.piece_corrections_du_cabinet_dire`, appelée après le forçage, notifie la
--      personne qui a déposé la pièce (`piece.corrigee_par_le_cabinet`), UNE fois par écriture,
--      quand un champ diffère. Seul le cabinet engagé auprès de la société l'appelle.
--
-- _Gardé par_ apps/api/src/le-cabinet-qui-corrige-le-dit.test.ts.

begin;

-- --- 1. Ce que l'écriture du cabinet change à la lecture -----------------------------------------

create or replace function app.champs_corriges_par_le_cabinet(p_piece uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  with m as (
    select app.montants_pris_en_charge(p_piece) as j
  ),
  lue as (
    select x.payload from capture.extractions x
     where x.piece_id = p_piece order by x.created_at desc limit 1
  ),
  -- Ce que la société voit : sa précision d'abord, sinon la lecture.
  vu as (
    select c.champ, coalesce(app.precision_dite(p_piece, c.champ),
                             (select l.payload #>> app.chemin_de_lecture(c.champ) from lue l)) as valeur,
           c.ecrit
      from m, lateral (values
        ('document_date', m.j ->> 'date_ecriture'),
        ('totals.base_ht', m.j -> 'totals' ->> 'base_ht'),
        ('totals.vat',     m.j -> 'totals' ->> 'vat'),
        ('totals.ttc',     m.j -> 'totals' ->> 'ttc')) as c(champ, ecrit)
     where (m.j ->> 'lisible')::boolean is true
  )
  select coalesce(array_agg(v.champ order by v.champ), '{}'::text[])
    from vu v
   where v.valeur is not null and v.ecrit is not null
     and case when v.champ = 'document_date' then v.valeur <> v.ecrit
              when v.valeur ~ '^-?[0-9]+(\.[0-9]+)?$' and v.ecrit ~ '^-?[0-9]+(\.[0-9]+)?$'
                then v.valeur::numeric <> v.ecrit::numeric
              else v.valeur <> v.ecrit end
$$;

comment on function app.champs_corriges_par_le_cabinet(uuid) is
  'Les champs (document_date, totals.*) que l''écriture forcée par le cabinet change à la lecture vue par la société. Vide : rien de changé, ou pas d''écriture forcée lisible.';

revoke all on function app.champs_corriges_par_le_cabinet(uuid) from public, anon, authenticated;

-- --- 2. La porte : le dire à la personne, une fois ------------------------------------------------

create or replace function public.piece_corrections_du_cabinet_dire(p_piece uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant   uuid;
  v_depose   uuid;
  v_ecriture text;
  v_champs   text[];
begin
  select p.tenant_id, p.created_by into v_tenant, v_depose
    from capture.pieces p where p.id = p_piece;
  if v_tenant is null then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  -- Seul le cabinet engagé auprès de la société dit ce qu'il a corrigé.
  if not exists (select 1 from app.engaged_orgs() o where o = v_tenant) then
    raise exception 'refus.piece.cabinet_seulement' using errcode = '42501';
  end if;

  v_ecriture := app.montants_pris_en_charge(p_piece) ->> 'ecriture_id';
  if v_ecriture is null then
    return 0;
  end if;
  v_champs := app.champs_corriges_par_le_cabinet(p_piece);
  if cardinality(v_champs) = 0 then
    return 0;
  end if;
  -- Une fois par écriture : un second appel ne redit rien.
  if exists (select 1 from notif.envois e
              where e.code = 'piece.corrigee_par_le_cabinet' and e.sujet_cle = v_ecriture) then
    return 0;
  end if;
  -- La personne qui a déposé la pièce, si elle est encore de la société.
  if not exists (select 1 from app.adhesions_de(v_depose) a where a.tenant_id = v_tenant) then
    return 0;
  end if;

  return notif.emettre(v_tenant, 'piece.corrigee_par_le_cabinet',
                       jsonb_build_object('piece_id', p_piece, 'ecriture_id', v_ecriture,
                                          'champs', to_jsonb(v_champs)),
                       v_depose, v_ecriture);
end
$$;

comment on function public.piece_corrections_du_cabinet_dire(uuid) is
  'Après un forçage : notifie la personne qui a déposé la pièce des champs que le cabinet a changés (une fois par écriture). Cabinet engagé seulement.';

revoke all on function public.piece_corrections_du_cabinet_dire(uuid) from public, anon;
grant execute on function public.piece_corrections_du_cabinet_dire(uuid) to authenticated;

commit;
