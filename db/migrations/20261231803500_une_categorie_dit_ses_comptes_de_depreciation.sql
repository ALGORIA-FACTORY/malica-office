-- Une catégorie d'immobilisation dit aussi ses comptes de dépréciation : l'écran montre l'écriture
-- entière avant qu'elle ne se comptabilise.
begin;

create or replace view public.ref_immo_categories_v with (security_invoker = true) as
select id, pack_version_id, code, label, method, duree_annees, coefficient, account_immo,
       account_amort, account_dotation, legal_reference, valid_from, valid_to, account_deprec,
       account_deprec_dotation, account_deprec_reprise
  from ref.immo_categories;

commit;
