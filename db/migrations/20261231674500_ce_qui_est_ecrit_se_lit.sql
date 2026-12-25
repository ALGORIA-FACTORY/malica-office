-- Ce qui est écrit se lit : les doutes d'un mot, les corrections d'une personne et les contrôles
-- d'écriture ont chacun un lecteur en production.
--
-- ================================================================== POURQUOI
--
-- Revue du moteur de lecture, 25 décembre 2026, lot 2. La base gardait trois choses que rien ne
-- relisait :
--
--   1. LES DOUTES D'UN MOT (`capture.token_plan.faible`, `.manque`). Une pièce relue sous un
--      autre type (« Changer le type ») rejoue son plan gardé, mais sans eux : un mot que la
--      première lecture savait mal lu redevenait sûr. La vue du plan les rend désormais.
--
--   2. LES CORRECTIONS D'UNE PERSONNE (`capture.lectures_corrigees_v`). Une valeur corrigée que
--      l'OCR avait mal lue n'apprenait rien à la fabrique : la valeur juste n'est imprimée nulle
--      part dans le plan. La vue dit ce qui était lu à cet endroit
--      (`apps/api/src/fabrique/apprendre-de-l-accord.ts`).
--
--   3. LES CONTRÔLES D'ÉCRITURE (`ref.entry_controls`). Des modèles d'écriture les nommaient sans
--      clé étrangère, et aucun ne s'exécutait. Ceux qui se vérifient sur un modèle ou sur un rôle
--      disent maintenant leurs paramètres (R4), et un déclencheur les exécute.
--
-- _Gardé par_ apps/api/src/ce-qui-est-ecrit-se-lit.test.ts.

-- ------------------------------------------------------- 1. Les doutes suivent le plan

create or replace view public.token_plan_v with (security_invoker = true) as
select t.id, t.tenant_id, t.piece_id, t.page, t.ordinal, t.text, t.x0, t.y0, t.x1, t.y1,
       t.confidence, t.created_at, t.extraction_id, t.faible, t.manque
  from capture.token_plan t
 where t.extraction_id is null
    or t.extraction_id = (select x.id from capture.extractions x
                           where x.piece_id = t.piece_id
                           order by x.created_at desc, x.id desc limit 1);

-- ------------------------------------------------------- 2. Les corrections se lisent

-- Le même corps, plus `ordinal` : le premier jeton de la citation. Un nom se cite mot par mot, et
-- ses mots se remettent dans l'ordre du plan.
create or replace view capture.lectures_corrigees_v with (security_invoker = true) as
select q.id as precision_id,
       q.tenant_id,
       q.piece_id,
       q.extraction_id,
       q.champ,
       q.valeur,
       q.decided_at,
       c.page,
       coalesce(c.bbox_page_px, app.cadre_dans_la_photo(c.bbox, pl.vers_la_photo)) as bbox,
       c.bbox as bbox_page_lue,
       (select string_agg(t.text, ' ' order by t.ordinal)
          from capture.token_plan t
         where t.extraction_id = c.extraction_id
           and t.page = c.page
           and t.ordinal between tc.ordinal and coalesce(c.ordinal_end, tc.ordinal)) as texte_lu,
       (select min(t.faible)
          from capture.token_plan t
         where t.extraction_id = c.extraction_id
           and t.page = c.page
           and t.ordinal between tc.ordinal and coalesce(c.ordinal_end, tc.ordinal)) as faible_lu,
       tc.ordinal
  from capture.precisions q
  join capture.citations c on c.extraction_id = q.extraction_id and c.field = q.champ
  join capture.token_plan tc on tc.id = c.token_id
  left join capture.pages_lues pl on pl.extraction_id = c.extraction_id and pl.page = c.page;

-- La vue s'exécute sous les droits de l'appelant (`security_invoker`) : il n'y voit que les pièces
-- que la sécurité par ligne lui ouvre déjà. Son lecteur est l'accord du cabinet, sous l'identité
-- du comptable qui valide.
grant select on capture.lectures_corrigees_v to authenticated;
grant execute on function app.cadre_dans_la_photo(jsonb, double precision[]) to authenticated;

comment on view capture.lectures_corrigees_v is
  'Chaque précision, en face de la lecture qu''elle corrige : boîte citée (bbox dans l''image '
  'reçue, bbox_page_lue dans la page lue), page, texte et doute lus. Lue à l''accord du cabinet '
  '(apprendre-de-l-accord.ts), sous la sécurité par ligne de l''appelant.';

-- ------------------------------------------------------- 3. Les contrôles s'exécutent

alter table ref.entry_controls
  add column familles_interdites text[],
  add column sens_interdits text[]
    check (sens_interdits <@ array['debit', 'credit', 'debit_ou_credit']),
  add column roles_admis text[],
  add column roles_vises text[],
  add column classes_admises integer[],
  add constraint entry_controls_roles_et_classes
    check ((roles_vises is null) = (classes_admises is null)),
  add constraint entry_controls_familles_et_sens
    check ((familles_interdites is null) = (sens_interdits is null));

comment on table ref.entry_controls is
  'Les contrôles normatifs d''une écriture. Un contrôle qui porte `familles_interdites` s''exécute '
  'sur chaque ligne des modèles qui le nomment ; un contrôle qui porte `roles_vises`, sur chaque '
  'rôle visé. Un contrôle sans paramètre dit la norme et ne s''exécute pas ici.';
comment on column ref.entry_controls.familles_interdites is
  'Les familles de rôles qu''une ligne du modèle ne peut pas toucher, dans un des `sens_interdits`.';
comment on column ref.entry_controls.sens_interdits is
  'Les sens où l''interdiction vaut. « debit_ou_credit » : une ligne dont le sens reste ouvert.';
comment on column ref.entry_controls.roles_admis is
  'Les rôles que l''interdiction épargne, que la norme nomme.';
comment on column ref.entry_controls.roles_vises is
  'Les rôles dont les classes admises se limitent à `classes_admises`.';

update ref.entry_controls
   set familles_interdites = array['charge'],
       sens_interdits = array['debit', 'debit_ou_credit'],
       roles_admis = array['INTERETS_EMPRUNTS', 'DOTATION_AMORTISSEMENTS']
 where code = 'LOCATION_FINANCEMENT_SANS_CHARGE_DE_LOYER';
update ref.entry_controls
   set familles_interdites = array['produit', 'charge'],
       sens_interdits = array['debit', 'credit', 'debit_ou_credit']
 where code = 'CORRECTION_HORS_RESULTAT';
update ref.entry_controls
   set roles_vises = array['TVA_COLLECTEE', 'TIMBRE_COLLECTE', 'RETENUE_SOURCE_OPEREE'],
       classes_admises = array[4]
 where code = 'TAXE_COLLECTEE_JAMAIS_UN_REVENU';

alter table ref.entry_templates
  add constraint entry_templates_controle_fkey
    foreign key (controle) references ref.entry_controls (code);
create index entry_templates_controle_fk_idx on ref.entry_templates (controle);

-- Une ligne d'un modèle respecte le contrôle que son modèle nomme. Le même corps sert à la ligne
-- écrite et au modèle qui change de contrôle.
create function ref.verifier_le_controle_du_modele()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  v_modele text := case when tg_table_name = 'entry_templates' then to_jsonb(new) ->> 'code'
                        else to_jsonb(new) ->> 'template_code' end;
  v record;
begin
  select l.ordre, l.role_code, k.code as controle into v
    from ref.entry_templates t
    join ref.entry_controls k on k.code = t.controle
    join ref.entry_template_lines l on l.template_code = t.code
    join ref.account_roles r on r.code = l.role_code
   where t.code = v_modele
     and r.famille = any(k.familles_interdites)
     and l.sens = any(k.sens_interdits)
     and not (l.role_code = any(coalesce(k.roles_admis, '{}')))
   order by l.ordre
   limit 1;
  if found then
    raise exception '%', app.refus_avec_valeurs('refus.plan.controle_du_modele',
      'modele', v_modele, 'role', v.role_code::text, 'controle', v.controle::text)
      using errcode = 'check_violation';
  end if;
  return null;
end
$function$;

create function ref.verifier_le_controle_du_role()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  v_controle text;
begin
  select k.code into v_controle
    from ref.entry_controls k
   where new.code = any(k.roles_vises)
     and not (new.classes_admises <@ k.classes_admises)
   order by k.code
   limit 1;
  if found then
    raise exception '%', app.refus_avec_valeurs('refus.plan.controle_du_role',
      'role', new.code::text, 'controle', v_controle) using errcode = 'check_violation';
  end if;
  return null;
end
$function$;

revoke all on function ref.verifier_le_controle_du_modele() from public, anon;
revoke all on function ref.verifier_le_controle_du_role() from public, anon;

create trigger une_ligne_respecte_le_controle_de_son_modele
  after insert or update on ref.entry_template_lines
  for each row execute function ref.verifier_le_controle_du_modele();
create trigger un_modele_respecte_son_controle
  after insert or update of controle on ref.entry_templates
  for each row execute function ref.verifier_le_controle_du_modele();
create trigger un_role_respecte_son_controle
  after insert or update of classes_admises on ref.account_roles
  for each row execute function ref.verifier_le_controle_du_role();

-- L'existant passe par les mêmes corps : une écriture sans effet les déclenche.
update ref.entry_templates set controle = controle where controle is not null;
update ref.account_roles set classes_admises = classes_admises;
