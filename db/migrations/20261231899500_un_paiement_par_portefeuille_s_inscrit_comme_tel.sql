-- Un paiement fait par portefeuille s'inscrit « portefeuille », plus jamais « carte ».
--
-- CE QUI ÉTAIT FAUX. Une seule API de Flouci encaisse tous les moyens, et sa page propose ceux que le
-- compte a activés. Le client peut donc payer par portefeuille, mais Malica inscrivait sur la facture
-- le moyen choisi avant d'ouvrir la page, ou à défaut celui du prestataire : toujours « carte ».
--
-- CE QUE POSE CETTE MIGRATION. Le type que Flouci rend à la vérification (`verify_payment.type`) donne
-- le moyen inscrit. Un type absent ou inconnu garde la règle d'avant.
--
-- REJEU (R11) : chaque ligne et chaque objet se repose sans doublon.

begin;

insert into facturation.moyens_encaissement (code) values ('portefeuille') on conflict do nothing;

create table if not exists facturation.encaissement_par_type (
  prestataire        text not null references facturation.prestataires_paiement (code),
  type               text not null check (length(btrim(type)) > 0),
  moyen_encaissement text not null references facturation.moyens_encaissement (code),
  primary key (prestataire, type)
);
comment on table facturation.encaissement_par_type is
  'Le type d''un paiement, tel que le prestataire le rend, et le moyen que la facture inscrit.';
alter table facturation.encaissement_par_type enable row level security;
revoke all on table facturation.encaissement_par_type from public, anon;
grant select on table facturation.encaissement_par_type to authenticated;
drop policy if exists encaissement_par_type_lire on facturation.encaissement_par_type;
create policy encaissement_par_type_lire on facturation.encaissement_par_type
  for select to authenticated using (true);

-- docs.flouci.com, verify_payment : `card`, `wallet` (Flouci), `mpayment` (un autre portefeuille mobile).
insert into facturation.encaissement_par_type (prestataire, type, moyen_encaissement) values
  ('flouci', 'card', 'carte'),
  ('flouci', 'wallet', 'portefeuille'),
  ('flouci', 'mpayment', 'portefeuille')
on conflict do nothing;

create or replace function facturation.moyen_encaissement_du_paiement(p_paiement uuid)
returns text
language sql
stable security definer
set search_path to ''
as $function$
  select coalesce(reel.moyen_encaissement, mp.moyen_encaissement, pp.moyen_encaissement_defaut)
    from facturation.paiement_evenements e
    join facturation.prestataires_paiement pp on pp.code = e.prestataire
    left join facturation.encaissement_par_type reel
      on reel.prestataire = e.prestataire and reel.type = e.detail ->> 'type'
    left join lateral (
      select x.moyen from facturation.paiement_evenements x
       where x.paiement_id = e.paiement_id and x.moyen is not null
       order by x.le desc, x.id desc limit 1
    ) choisi on true
    left join facturation.moyens_paiement mp on mp.code = choisi.moyen
   where e.paiement_id = p_paiement and e.etat = 'paye'
   order by e.le desc, e.id desc limit 1
$function$;

commit;
