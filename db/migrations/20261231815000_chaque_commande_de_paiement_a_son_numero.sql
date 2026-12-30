-- Chaque commande envoyée à un prestataire de paiement porte son propre numéro.
--
-- Le numéro de commande était celui du paiement : une nouvelle tentative le répétait, alors qu'un
-- prestataire peut exiger un numéro neuf à chaque commande.
--
-- 1. `facturation.commandes_prestataire` garde chaque commande : son paiement, son rang, son numéro (un
--    identifiant neuf, sans tiret : 32 caractères) et la référence que le prestataire a rendue. Le numéro
--    retrouve le paiement dans le relevé marchand.
-- 2. `public.paiement_liens_ouverts` rend, avec chaque lien, le numéro de SA commande : c'est lui que l'on
--    compare à la réponse du prestataire. Un lien d'avant cette table garde le numéro de son paiement.
-- 3. Un prestataire peut borner la durée de sa page : `prestataires_paiement.session_max_minutes`.

begin;

create table facturation.commandes_prestataire (
  id          uuid primary key default gen_random_uuid(),
  paiement_id uuid not null references facturation.paiements_en_ligne(id),
  prestataire text not null references facturation.prestataires_paiement(code),
  tentative   integer not null check (tentative > 0),
  numero      text not null check (numero ~ '^[0-9a-f]{32}$'),
  reference   text,
  cree_le     timestamptz not null default now(),
  constraint commandes_prestataire_un_rang unique (paiement_id, prestataire, tentative),
  constraint commandes_prestataire_un_numero unique (prestataire, numero)
);
create index commandes_prestataire_reference_idx
  on facturation.commandes_prestataire (prestataire, reference) where reference is not null;
comment on table facturation.commandes_prestataire is
  'Les commandes ouvertes chez un prestataire qui exige un numéro par commande. Ajout seul ; la référence '
  'rendue s''inscrit une fois.';
alter table facturation.commandes_prestataire enable row level security;
alter table facturation.commandes_prestataire force row level security;
revoke all on facturation.commandes_prestataire from public, anon, authenticated;

create function facturation.une_commande_ne_recoit_que_sa_reference()
returns trigger
language plpgsql
set search_path to ''
as $function$
begin
  if old.reference is null and new.reference is not null
     and to_jsonb(old) - 'reference' = to_jsonb(new) - 'reference' then
    return new;
  end if;
  raise exception 'refus.saisie.mal_formee' using errcode = 'restrict_violation';
end
$function$;
revoke all on function facturation.une_commande_ne_recoit_que_sa_reference() from public, anon, authenticated;

create trigger une_commande_ne_recoit_que_sa_reference
  before update on facturation.commandes_prestataire
  for each row execute function facturation.une_commande_ne_recoit_que_sa_reference();
create trigger commandes_prestataire_ne_s_efface_pas
  before delete on facturation.commandes_prestataire
  for each row execute function app.deny_mutation();

create function public.paiement_commande_ouvrir(p_paiement uuid, p_prestataire text)
returns text
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_id     uuid := gen_random_uuid();
  v_numero text := replace(v_id::text, '-', '');
begin
  -- Le payeur seul, et une commande à la fois pour un paiement : le rang ne se répète pas.
  perform public.paiement_verrouiller(p_paiement);
  insert into facturation.commandes_prestataire (id, paiement_id, prestataire, tentative, numero)
  select v_id, p_paiement, p_prestataire, coalesce(max(c.tentative), 0) + 1, v_numero
    from facturation.commandes_prestataire c
   where c.paiement_id = p_paiement and c.prestataire = p_prestataire;
  return v_numero;
end
$function$;
revoke all on function public.paiement_commande_ouvrir(uuid, text) from public, anon, authenticated;
grant execute on function public.paiement_commande_ouvrir(uuid, text) to malica_api;
comment on function public.paiement_commande_ouvrir(uuid, text) is
  'Le numéro neuf de la commande qui va partir chez ce prestataire. Réservée à l''API.';

create function public.paiement_commande_rendue(p_paiement uuid, p_numero text, p_reference text)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
begin
  perform public.paiement_verrouiller(p_paiement);
  update facturation.commandes_prestataire c
     set reference = p_reference
   where c.paiement_id = p_paiement and c.numero = p_numero;
  if not found then
    raise exception 'refus.introuvable.paiement' using errcode = '42501';
  end if;
end
$function$;
revoke all on function public.paiement_commande_rendue(uuid, text, text) from public, anon, authenticated;
grant execute on function public.paiement_commande_rendue(uuid, text, text) to malica_api;
comment on function public.paiement_commande_rendue(uuid, text, text) is
  'La référence que le prestataire a rendue pour cette commande. Réservée à l''API.';

alter table facturation.prestataires_paiement
  add column session_max_minutes integer check (session_max_minutes > 0);
comment on column facturation.prestataires_paiement.session_max_minutes is
  'La durée la plus longue que ce prestataire accepte pour sa page de paiement, en minutes ; null : aucune.';
-- docs.flouci.com, generate_payment : `session_timeout_secs` au plus 7 200 secondes.
update facturation.prestataires_paiement set session_max_minutes = 120 where code = 'flouci';

drop function public.paiement_liens_ouverts(uuid);
create function public.paiement_liens_ouverts(p_paiement uuid)
returns table(prestataire text, reference text, dernier boolean, adaptateur text, url_api text,
              langue text, unites_attendues numeric, exposant integer, fait_entrer_argent boolean,
              numero text)
language plpgsql
stable security definer
set search_path to ''
as $function$
declare
  v_licence uuid;
  v_payeur  uuid;
begin
  select p.licence_id, p.payeur_tenant_id into v_licence, v_payeur
    from facturation.paiements_en_ligne p where p.id = p_paiement;
  if not found or not facturation.peut_payer(v_licence, v_payeur) then
    raise exception 'refus.introuvable.paiement' using errcode = '42501';
  end if;
  return query
  with dernier as (
    select e.id from facturation.paiement_evenements e
     where e.paiement_id = p_paiement
     order by e.le desc, e.id desc limit 1)
  select e.prestataire, e.reference, e.id = (select id from dernier),
         pp.adaptateur,
         (select r.url_api from plateforme.reglages_paiement r
           where r.prestataire = e.prestataire and r.url_api is not null
           order by r.decide_le desc, r.id desc limit 1),
         pp.langue,
         p.montant_ttc * power(10::numeric, d.exposant),
         d.exposant::integer,
         pp.fait_entrer_argent,
         -- Un lien ouvert avant que chaque commande ait son numéro porte celui de son paiement.
         coalesce((select c.numero from facturation.commandes_prestataire c
                    where c.paiement_id = e.paiement_id and c.prestataire = e.prestataire
                      and c.reference = e.reference
                    order by c.tentative desc limit 1),
                  replace(e.paiement_id::text, '-', ''))
    from facturation.paiement_evenements e
    join facturation.paiements_en_ligne p on p.id = e.paiement_id
    join ref.devises d on d.code = p.devise
    join facturation.prestataires_paiement pp on pp.code = e.prestataire
   where e.paiement_id = p_paiement and e.etat = 'lien_cree' and e.reference is not null
     and not exists (select 1 from facturation.paiement_evenements f
                      where f.paiement_id = e.paiement_id and f.etat in ('paye', 'refuse')
                        and f.prestataire = e.prestataire and f.reference = e.reference)
   order by e.le desc, e.id desc;
end
$function$;
revoke all on function public.paiement_liens_ouverts(uuid) from public, anon;
grant execute on function public.paiement_liens_ouverts(uuid) to authenticated;

commit;
