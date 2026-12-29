-- Un véhicule acheté prend le compte de son usage : transport de biens, ou de personnes.
--
-- Nomenclature (NC 01) : 2241 « Matériel de transport de biens », 2244 « Matériel de transport de
-- personnes ». Le pack n'avait qu'une catégorie, au 224. La question est déjà posée pour la TVA
-- (ref.usages_du_vehicule, Code de la TVA, art. 10-1) : sa réponse décide aussi du compte, et rien
-- ne se demande deux fois. Un camion ou un fourgon transporte des biens : son nom le dit.

begin;

-- --- 1. Deux catégories au lieu d'une ----------------------------------------------------------------

insert into ref.immo_categories
  (pack_version_id, code, label, method, duree_annees, coefficient, account_immo, account_amort,
   account_dotation, legal_reference, valid_from, account_deprec, account_deprec_dotation,
   account_deprec_reprise)
select c.pack_version_id, n.code, n.label, c.method, c.duree_annees, c.coefficient, n.compte,
       c.account_amort, c.account_dotation, c.legal_reference || ' ; ' || n.compte || ' (NC 01)',
       date '2026-12-29', c.account_deprec, c.account_deprec_dotation, c.account_deprec_reprise
  from ref.immo_categories c
 cross join (values
   ('transport_de_biens', '2241', 'Matériel de transport de biens'),
   ('transport_de_personnes', '2244', 'Matériel de transport de personnes')
 ) as n (code, compte, label)
 where c.code = 'vehicules' and c.valid_to is null;

-- Les biens déjà inscrits gardent leur catégorie et son compte ; elle ne s'offre plus.
update ref.immo_categories set valid_to = date '2026-12-28'
 where code = 'vehicules' and valid_to is null;

insert into ref.labels (ns, key, locale, value) values
  ('immo_categorie', 'transport_de_biens', 'fr', 'Matériel de transport de biens'),
  ('immo_categorie', 'transport_de_biens', 'en', 'Goods transport vehicles'),
  ('immo_categorie', 'transport_de_biens', 'ar', 'معدات نقل البضائع'),
  ('immo_categorie', 'transport_de_personnes', 'fr', 'Matériel de transport de personnes'),
  ('immo_categorie', 'transport_de_personnes', 'en', 'Passenger vehicles'),
  ('immo_categorie', 'transport_de_personnes', 'ar', 'معدات نقل الأشخاص');

-- --- 2. L'usage mène à la catégorie -------------------------------------------------------------------

alter table ref.usages_du_vehicule add column immo_categorie text;
-- Une voiture qui est l'objet de l'activité (loueur, taxi) reste une voiture : l'article 10-1 ne
-- vise que les véhicules de tourisme.
update ref.usages_du_vehicule
   set immo_categorie = case when code = 'utilitaire' then 'transport_de_biens'
                             else 'transport_de_personnes' end;
alter table ref.usages_du_vehicule alter column immo_categorie set not null;
comment on column ref.usages_du_vehicule.immo_categorie is
  'La catégorie d''immobilisation (ref.immo_categories.code) d''un véhicule de cet usage.';

alter table ref.charge_familles add column immo_categorie text;
comment on column ref.charge_familles.immo_categorie is
  'La catégorie d''immobilisation (ref.immo_categories.code) d''un bien de cette nature ; nul pour un '
  'véhicule : son usage la dit (ref.usages_du_vehicule).';
update ref.charge_familles f set immo_categorie = n.categorie
  from (values ('INFORMATIQUE', 'informatique'), ('MOBILIER', 'mobilier'), ('MATERIEL', 'materiel'),
               ('LOGICIEL', 'logiciels')) as n (bien, categorie)
 where f.bien = n.bien;

-- --- 3. Le nom qui dit l'usage -------------------------------------------------------------------------

alter table ref.biens_immobilisables
  add column usage_du_vehicule text references ref.usages_du_vehicule (code);
create index biens_immobilisables_usage_fk_idx on ref.biens_immobilisables (usage_du_vehicule);
comment on column ref.biens_immobilisables.usage_du_vehicule is
  'L''usage que ce nom dit déjà ; nul : la comptabilité répond.';

insert into ref.biens_immobilisables
  (pack_version_id, motif, famille, langue, incertain, source, valid_from, usage_du_vehicule)
select b.pack_version_id, v.motif, b.famille, b.langue, true,
       'Vocabulaire des véhicules, séparé : ces noms ne disent qu''un transport de biens (NC 01, 2241).',
       b.valid_from, 'utilitaire'
  from ref.biens_immobilisables b
  join (values
    ('fr', '(?<!\p{L})(camions?|camionnettes?|fourgons?|(v[ée]hicules?|voitures?)\s+utilitaires?)(?!\p{L})'),
    ('ar', 'سيار(ة|ات)\s+(ال)?نفعية')
  ) as v (langue, motif) on v.langue = b.langue
 where b.famille = 'VEHICULE' and b.valid_to is null
   and (b.motif like '%camions%' or b.motif = 'شاحن(ة|ات)');

update ref.biens_immobilisables set usage_du_vehicule = 'utilitaire'
 where famille = 'VEHICULE' and motif = 'شاحن(ة|ات)' and valid_to is null;

-- --- 4. La catégorie d'un bien acheté --------------------------------------------------------------------

-- L'usage retenu : celui que le nom du bien dit (un camion), sinon celui que la comptabilité a dit
-- pour la pièce, sinon celui que la TVA suppose tant que personne n'a répondu.
create function app.categorie_du_bien(p_piece uuid, p_pack uuid, p_famille text, p_bien jsonb)
 returns table (categorie_id uuid, compte text, suit_la_reponse boolean, usage_a_dire boolean)
 language sql
 stable
 rows 1
 set search_path to ''
as $function$
  select c.id, c.account_immo, f.immo_categorie is null and p_bien ->> 'usage' is null,
         f.immo_categorie is null and u.dit is null
    from ref.charge_familles f
   cross join lateral (
     select coalesce(p_bien ->> 'usage',
                     app.precision_dite(app.version_courante(p_piece), 'usage_du_vehicule')) as dit) u
    left join ref.usages_du_vehicule v
      on f.immo_categorie is null
     and case when u.dit is null then v.par_defaut else v.code = u.dit end
    join ref.immo_categories c
      on c.pack_version_id = f.pack_version_id
     and c.code = coalesce(f.immo_categorie, v.immo_categorie) and c.valid_to is null
   where f.pack_version_id = p_pack and f.code = p_famille and f.bien is not null
     and f.valid_to is null
$function$;
revoke all on function app.categorie_du_bien(uuid, uuid, text, jsonb) from public, anon;
grant execute on function app.categorie_du_bien(uuid, uuid, text, jsonb) to authenticated;

commit;
