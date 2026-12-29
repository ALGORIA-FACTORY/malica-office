-- Un avis « à payer » cesse d'attendre un geste dès que la somme est réglée, ou n'est plus due.
--
-- L'avis restait non lu, donc compté par la cloche, après le paiement. Il se tranche maintenant comme une
-- proposition qui a sa réponse (`notif.suites`, nature « tranchee ») : `notif.centre` le rend lu.
--
-- 1. Société : une période s'ouvre, ou une demande se retire. Tant qu'il reste une somme due
--    (`facturation.demande_due_ouverte`), les avis attendent toujours. Le contrôle se fait à la fin de la
--    transaction : une demande remplacée est retirée juste avant que la suivante soit posée.
-- 2. Comptabilité : son relevé reçoit sa facture, née du paiement.
-- 3. Les avis déjà posés pour un dû réglé sont tranchés ici.

begin;

create table notif.codes_du_paiement (
  code    text primary key,
  payeur  text not null check (payeur in ('societe', 'comptabilite'))
);
comment on table notif.codes_du_paiement is
  'Les avis qui demandent un paiement : ils cessent d''attendre une fois la somme réglée.';
alter table notif.codes_du_paiement enable row level security;
alter table notif.codes_du_paiement force row level security;
revoke all on notif.codes_du_paiement from public, anon, authenticated;

insert into notif.codes_du_paiement (code, payeur) values
  ('abonnement.a_payer', 'societe'),
  ('abonnement.fermeture_proche', 'societe'),
  ('abonnement.ferme', 'societe'),
  ('releve.cabinet', 'comptabilite'),
  ('releve.bloque', 'comptabilite'),
  ('releve.suspension_proche', 'comptabilite'),
  ('releve.suspendu', 'comptabilite');

create index envois_du_paiement_idx on notif.envois ((donnees ->> 'paiement_id'))
  where canal = 'app' and donnees ? 'paiement_id';
create index envois_du_releve_idx on notif.envois ((donnees ->> 'releve_id'))
  where canal = 'app' and donnees ? 'releve_id';

create function notif.avis_de_paiement_trancher(p_licence uuid, p_releve uuid)
returns void
language sql
security definer
set search_path to ''
as $function$
  insert into notif.suites (envoi_id, tenant_id, destinataire, nature, issue)
  select e.id, e.tenant_id, e.destinataire, 'tranchee', 'regle'
    from notif.envois e
    join notif.codes_du_paiement c on c.code = e.code
   where e.canal = 'app' and e.tenant_id is not null
     and ((c.payeur = 'comptabilite' and p_releve is not null
           and e.donnees ? 'releve_id' and e.donnees ->> 'releve_id' = p_releve::text)
       or (c.payeur = 'societe' and p_licence is not null
           and e.donnees ? 'paiement_id'
           and e.donnees ->> 'paiement_id' in (select p.id::text from facturation.paiements_en_ligne p
                                                where p.licence_id = p_licence)
           and not exists (select 1 from facturation.demande_due_ouverte(p_licence))))
  on conflict do nothing
$function$;
revoke all on function notif.avis_de_paiement_trancher(uuid, uuid) from public, anon, authenticated;

create function notif.le_du_est_regle()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  -- Un avis qui reste à lire ne défait jamais un paiement.
  begin
    if tg_table_name = 'releve_factures' then
      perform notif.avis_de_paiement_trancher(null, new.releve_id);
    elsif tg_table_name = 'demandes_retirees' then
      perform notif.avis_de_paiement_trancher(
        (select d.licence_id from facturation.montees_demandees d where d.id = new.demande_id), null);
    else
      perform notif.avis_de_paiement_trancher(new.licence_id, null);
    end if;
  exception when others then
    raise warning 'notif.le_du_est_regle : % (%)', sqlerrm, sqlstate;
  end;
  return null;
end
$function$;
revoke all on function notif.le_du_est_regle() from public, anon, authenticated;

create constraint trigger zz_le_du_est_regle after insert on facturation.periodes_payees
  deferrable initially deferred for each row execute function notif.le_du_est_regle();
create constraint trigger zz_le_du_est_regle after insert on facturation.demandes_retirees
  deferrable initially deferred for each row execute function notif.le_du_est_regle();
create constraint trigger zz_le_du_est_regle after insert on facturation.releve_factures
  deferrable initially deferred for each row execute function notif.le_du_est_regle();

select notif.avis_de_paiement_trancher(l.id, null) from facturation.licences l
 where exists (select 1 from facturation.paiements_en_ligne p where p.licence_id = l.id);
select notif.avis_de_paiement_trancher(null, r.releve_id)
  from (select distinct releve_id from facturation.releve_factures) r;

commit;
