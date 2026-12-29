-- Un bien se reconnaît à son nom ; sa nature, jamais.
--
-- « Fauteuil » ou « chaise » suffisait à classer un achat en petit équipement. Le même objet peut
-- être gardé par l'entreprise, revendu, loué ou réparé. Le nom reconnaît désormais le bien
-- (ref.biens_immobilisables) ; le jugement compare sa valeur au seuil, et la base en tire la nature,
-- une fois, pour l'écriture, les charges et la TVA. Ce que le document ne dit pas se demande.

begin;

-- --- 1. Le référentiel ------------------------------------------------------------------------------

-- Des biens qui ne fonctionnent qu'ensemble font un seul bien. L'accessoire, seul, est un consommable.
alter table ref.biens_immobilisables
  add column ensemble text,
  add column role_dans_l_ensemble text
    check (role_dans_l_ensemble in ('principal', 'element', 'accessoire')),
  add constraint biens_immobilisables_ensemble_ck
    check ((ensemble is null) = (role_dans_l_ensemble is null));
comment on column ref.biens_immobilisables.ensemble is
  'Les biens de cet ensemble vendus avec son élément principal n''en font qu''un : leurs valeurs s''additionnent.';

insert into ref.biens_immobilisables
  (pack_version_id, motif, famille, langue, incertain, source, valid_from, ensemble,
   role_dans_l_ensemble)
select p.id, v.motif, v.famille, v.langue, v.incertain, v.source, v.valid_from, v.ensemble, v.role_dans_l_ensemble
  from ref.jurisdiction_packs p
 cross join (values
      ('(?<!\p{L})(unit[ée]s?\s+centrales?|pc\s+(de\s+)?bureau)(?!\p{L})', 'INFORMATIQUE', 'fr', true, 'Vocabulaire du petit équipement, porté ici : le nom reconnaît le bien, sa valeur ou une personne dit sa nature (NC 05 § 7 b).', date '2026-01-01', 'POSTE', 'principal'),
      ('(?<!\p{L})([ée]crans?|moniteurs?)(?!\p{L})', 'INFORMATIQUE', 'fr', true, 'Vocabulaire du petit équipement, porté ici : le nom reconnaît le bien, sa valeur ou une personne dit sa nature (NC 05 § 7 b).', date '2026-01-01', 'POSTE', 'element'),
      ('(?<!\p{L})(claviers?|souris)(?!\p{L})', 'INFORMATIQUE', 'fr', true, 'Vocabulaire du petit équipement, porté ici : le nom reconnaît le bien, sa valeur ou une personne dit sa nature (NC 05 § 7 b). Seul, c''est un consommable.', date '2026-01-01', 'POSTE', 'accessoire'),
      ('(?<!\p{L})(imprimantes?|multifonctions?|scanners?|onduleurs?|disques?\s+durs?|ssd|stations?\s+d.accueil|dock(ing)?|webcams?|casques?|routeurs?|switch|bornes?\s+wifi|t[ée]l[ée]phones?\s+(portables?|fixes?|ip)|tablettes?|vid[ée]oprojecteurs?)(?!\p{L})', 'INFORMATIQUE', 'fr', true, 'Vocabulaire du petit équipement, porté ici : le nom reconnaît le bien, sa valeur ou une personne dit sa nature (NC 05 § 7 b).', date '2026-01-01', null, null),
      ('(?<!\p{L})(chaises?|fauteuils?|si[èe]ges?(?!\s+(social|sociaux))|bureaux?\s+(op[ée]rateurs?|de\s+direction|droits?|d.angle|individuels?)|tables?\s+(de\s+r[ée]union|basses?|de\s+bureau)|armoires?|caissons?|rayonnages?|[ée]tag[èe]res?|vestiaires?|coffres?[-\s]?forts?|tableaux?\s+blancs?|paperboards?)(?!\p{L})', 'MOBILIER', 'fr', true, 'Vocabulaire du petit équipement, porté ici : le nom reconnaît le bien, sa valeur ou une personne dit sa nature (NC 05 § 7 b).', date '2026-01-01', null, null),
      ('(?<!\p{L})(climatiseurs?|ventilateurs?|chauffages?\s+d.appoint|r[ée]frig[ée]rateurs?|micro[-\s]?ondes)(?!\p{L})', 'MOBILIER', 'fr', true, 'Vocabulaire du petit équipement, porté ici : le nom reconnaît le bien, sa valeur ou une personne dit sa nature (NC 05 § 7 b).', date '2026-01-01', null, null),
      ('(?<!\p{L})(perceuses?|meuleuses?|visseuses?|[ée]chelles?|escabeaux?|aspirateurs?)(?!\p{L})', 'MATERIEL', 'fr', true, 'Vocabulaire du petit équipement, porté ici : le nom reconnaît le bien, sa valeur ou une personne dit sa nature (NC 05 § 7 b).', date '2026-01-01', null, null),
      ('(كرسي|كراسي|مكاتب|خزان(ة|ات)\s+(ملفات|مكتب))', 'MOBILIER', 'ar', true, 'Équivalents arabes du même vocabulaire.', date '2026-01-01', null, null),
      ('(طابع(ة|ات)|شاش(ة|ات)|لوح(ة|ات)\s+رقمية)', 'INFORMATIQUE', 'ar', true, 'Équivalents arabes du même vocabulaire.', date '2026-01-01', null, null)
      ) as v (motif, famille, langue, incertain, source, valid_from, ensemble, role_dans_l_ensemble)
 where p.jurisdiction = 'TN' and p.version = '2026.1';

-- Les natures qu'un bien peut avoir : immobilisé (une famille par catégorie), revendu, un service,
-- ou en charge.
alter table ref.charge_familles
  add column bien text,
  add column nature_d_un_bien text
    check (nature_d_un_bien in ('immobilisation', 'revente', 'service', 'charge')),
  add constraint charge_familles_bien_ck
    check ((bien is not null) = (nature_d_un_bien is not distinct from 'immobilisation'));
comment on column ref.charge_familles.bien is
  'La famille de biens (ref.biens_immobilisables.famille) que cette nature inscrit à l''actif.';

update ref.charge_familles f set nature_d_un_bien = n.nature
  from (values ('MARCHANDISES', 'revente'), ('ENTRETIEN', 'service'), ('PETIT_EQUIPEMENT', 'charge'))
       as n (code, nature)
 where f.code = n.code and f.valid_to is null;

-- Le compte est celui de la catégorie d'immobilisation du pack.
insert into ref.charge_familles
  (pack_version_id, code, label, ordinal, is_fallback, valid_from, main_account, bien,
   nature_d_un_bien)
select c.pack_version_id, n.code, n.label, n.ordinal, false, date '2026-01-01', c.account_immo,
       n.bien, 'immobilisation'
  from (values
        ('IMMO_INFORMATIQUE', 'INFORMATIQUE', 'informatique', 131, 'Matériel informatique (immobilisation)'),
        ('IMMO_MOBILIER', 'MOBILIER', 'mobilier', 132, 'Mobilier et équipement de bureau (immobilisation)'),
        ('IMMO_MATERIEL', 'MATERIEL', 'materiel', 133, 'Matériel et outillage (immobilisation)'),
        ('IMMO_VEHICULE', 'VEHICULE', 'vehicules', 134, 'Véhicule (immobilisation)'),
        ('IMMO_LOGICIEL', 'LOGICIEL', 'logiciels', 135, 'Logiciel acheté (immobilisation)')
       ) as n (code, bien, categorie, ordinal, label)
  join ref.immo_categories c on c.code = n.categorie and c.valid_to is null;

insert into ref.labels (ns, key, locale, value) values
  ('charge_famille', 'IMMO_INFORMATIQUE', 'fr', 'Matériel informatique (immobilisation)'),
  ('charge_famille', 'IMMO_INFORMATIQUE', 'en', 'IT equipment (fixed asset)'),
  ('charge_famille', 'IMMO_INFORMATIQUE', 'ar', 'معدات إعلامية (أصل ثابت)'),
  ('charge_famille', 'IMMO_MOBILIER', 'fr', 'Mobilier et équipement de bureau (immobilisation)'),
  ('charge_famille', 'IMMO_MOBILIER', 'en', 'Furniture and office equipment (fixed asset)'),
  ('charge_famille', 'IMMO_MOBILIER', 'ar', 'أثاث ومعدات مكتب (أصل ثابت)'),
  ('charge_famille', 'IMMO_MATERIEL', 'fr', 'Matériel et outillage (immobilisation)'),
  ('charge_famille', 'IMMO_MATERIEL', 'en', 'Machinery and tools (fixed asset)'),
  ('charge_famille', 'IMMO_MATERIEL', 'ar', 'معدات وأدوات (أصل ثابت)'),
  ('charge_famille', 'IMMO_VEHICULE', 'fr', 'Véhicule (immobilisation)'),
  ('charge_famille', 'IMMO_VEHICULE', 'en', 'Vehicle (fixed asset)'),
  ('charge_famille', 'IMMO_VEHICULE', 'ar', 'وسيلة نقل (أصل ثابت)'),
  ('charge_famille', 'IMMO_LOGICIEL', 'fr', 'Logiciel acheté (immobilisation)'),
  ('charge_famille', 'IMMO_LOGICIEL', 'en', 'Purchased software (fixed asset)'),
  ('charge_famille', 'IMMO_LOGICIEL', 'ar', 'برمجية مشتراة (أصل ثابت)');

-- Les mots d'un service, et ceux d'un service qui entre dans le coût du bien livré avec lui.
alter table ref.charge_famille_rules
  add column service text check (service in ('prestation', 'accessoire'));
comment on column ref.charge_famille_rules.service is
  'Le motif nomme un service, jamais un bien ; accessoire : son prix s''ajoute au coût du bien de la même facture (NC 05).';
update ref.charge_famille_rules set service = 'prestation'
 where match_kind = 'designation_pattern' and valid_to is null
   and (famille_code in ('ENTRETIEN', 'LOYER') or pattern like '%leasing%');
update ref.charge_famille_rules set service = 'accessoire'
 where match_kind = 'designation_pattern' and valid_to is null and famille_code = 'TRANSPORT'
   and pattern like '%d[eé]douanement%';

-- Le nom d'un meuble ou d'un appareil ne dit plus « petit équipement » ; un consommable, si.
update ref.charge_famille_rules set valid_to = valid_from
 where famille_code = 'PETIT_EQUIPEMENT' and match_kind = 'designation_pattern' and valid_to is null;
insert into ref.charge_famille_rules
  (pack_version_id, famille_code, match_kind, pattern, priority, valid_from, service)
select p.id, v.famille_code, v.match_kind, v.pattern, v.priority, v.valid_from, v.service
  from ref.jurisdiction_packs p
 cross join (values
      ('PETIT_EQUIPEMENT', 'designation_pattern', '(clavier|souris)', 5, date '2026-01-01', null),
      ('LOYER', 'designation_pattern', '(location)', 6, date '2026-01-01', 'prestation'),
      ('ENTRETIEN', 'designation_pattern', '(garantie +(constructeur|fabricant|pi[eè]ces|sur +site|de +[0-9]+ +(an|mois)|[0-9]+ +(an|mois)))', 6, date '2026-01-01', 'prestation'),
      ('ENTRETIEN', 'designation_pattern', '(montage|pose +(de|du|des|d.))', 6, date '2026-01-01', 'accessoire'),
      ('NON_CLASSE', 'designation_pattern', '(installation|mise +en +service)', 7, date '2026-01-01', 'accessoire')
      ) as v (famille_code, match_kind, pattern, priority, valid_from, service)
 where p.jurisdiction = 'TN' and p.version = '2026.1';

-- Le fournisseur d'une immobilisation se crédite au sous-compte des achats ; le compte 404 et tous
-- ses sous-comptes gardent leur sens.
update ref.role_bindings set account_code = '4041', perimetre = '404'
 where role_code = 'FOURNISSEUR_IMMOBILISATIONS' and account_code = '404';

create or replace view public.ref_charge_familles_v with (security_invoker = true) as
 SELECT id,
    pack_version_id,
    code,
    label,
    ordinal,
    is_fallback,
    valid_from,
    valid_to,
    main_account,
    bien,
    nature_d_un_bien
   FROM ref.charge_familles;

-- --- 2. Le bien d'une ligne --------------------------------------------------------------------------

-- Ce que le dernier jugement dit du bien que nomme une désignation : sa famille, et si sa nature se
-- propose ou se demande. Deux lignes du même nom : la question l'emporte. Nul : aucun bien.
create or replace function app.bien_du_jugement(p_piece uuid, p_designation text)
 returns jsonb
 language sql
 stable
 set search_path to ''
as $function$
  select b
    from (select y.controles from capture.analyses y
           where y.piece_id = p_piece order by y.created_at desc limit 1) j
   cross join lateral jsonb_array_elements(j.controles) c
   cross join lateral jsonb_array_elements(
           case when jsonb_typeof(c -> 'preuves' -> 'biens') = 'array'
                then c -> 'preuves' -> 'biens' else '[]'::jsonb end) b
   where btrim(b ->> 'designation') = btrim(p_designation)
   order by (b ->> 'nature' = 'a_trancher') desc, (b ->> 'auDessus')::boolean desc nulls last
   limit 1
$function$;
revoke all on function app.bien_du_jugement(uuid, text) from public, anon;
grant execute on function app.bien_du_jugement(uuid, text) to authenticated;

-- Le dossier vend-il ce genre de bien, ou l'a-t-il déjà acheté pour le revendre ? Les mots du
-- référentiel, dans ses propres pièces. En plpgsql : son plan se garde d'une ligne à l'autre.
create or replace function app.dossier_revend_ce_bien(p_piece uuid, p_pack uuid, p_famille text,
                                                      p_jour date)
 returns boolean
 language plpgsql
 stable
 set search_path to ''
as $function$
begin
  return (
  -- Une seule expression par famille, dans l'écriture que PostgreSQL connaît : il n'en garde que
  -- quelques-unes compilées.
  with mots as (
    select string_agg(replace(replace(b.motif, '(?<!\p{L})', '\y'), '(?!\p{L})', '\y'), '|'
                      order by b.motif collate "C") as motif
      from ref.biens_immobilisables b
     where b.pack_version_id = p_pack and b.famille = p_famille
       and b.valid_from <= p_jour and (b.valid_to is null or b.valid_to >= p_jour)
       and b.role_dans_l_ensemble is distinct from 'accessoire'
  )
  select exists (
    select 1
      from mots m
      join capture.pieces ici on ici.id = p_piece
      join capture.piece_articles a on a.tenant_id = ici.tenant_id and a.piece_id <> ici.id
      join capture.pieces p on p.id = a.piece_id
     where (p.document_kind = 'facture_vente'
            or exists (
              select 1
                from ref.charge_familles f
               where f.pack_version_id = p_pack and f.nature_d_un_bien = 'revente'
                 and f.valid_from <= p_jour and (f.valid_to is null or f.valid_to >= p_jour)
                 and (f.code = (select c.famille_code from capture.familles_choisies c
                                 where c.piece_id = a.piece_id and c.ordinal in (0, a.ordinal)
                                 order by c.decided_at desc limit 1)
                      or exists (select 1 from socle.ecritures e
                                   join socle.ecriture_lignes l on l.ecriture_id = e.id
                                  where e.piece_id = a.piece_id and e.nature = 'piece'
                                    and app.ecriture_vivante(e.id) and l.debit > 0
                                    and l.account_code like f.main_account || '%'))))
       and a.designation ~* m.motif));
end
$function$;
revoke all on function app.dossier_revend_ce_bien(uuid, uuid, text, date) from public, anon;
grant execute on function app.dossier_revend_ce_bien(uuid, uuid, text, date) to authenticated;

-- La nature d'un article qui nomme un bien : l'immobilisation de sa catégorie, la charge que la
-- comptabilité a choisie sous le seuil, ou à demander (la famille de repli). Aucune ligne : pas un
-- bien.
create or replace function app.bien_de_l_article(p_piece uuid, p_pack uuid, p_designation text,
                                                 p_jour date)
 returns table(famille_code text, famille_source text, bien jsonb)
 language sql
 stable
 rows 1
 set search_path to ''
as $function$
  -- « materialized » : sans lui, la nature se recalcule pour chaque famille comparée.
  with juge as materialized (
    select app.bien_du_jugement(p_piece, p_designation) as b
  ), d as materialized (
    select j.b,
           case when j.b ->> 'nature' <> 'a_trancher'
                 and app.dossier_revend_ce_bien(p_piece, p_pack, j.b ->> 'famille', p_jour)
                then 'a_trancher' else j.b ->> 'nature' end as nature
      from juge j
     where j.b is not null
  )
  select coalesce(f.code, app.famille_de_repli(p_pack, p_jour)),
         case when f.code is null then 'fallback' else 'designation_pattern' end,
         d.b || jsonb_build_object('nature', d.nature)
    from d
    left join lateral (
      select x.code from ref.charge_familles x
       where x.pack_version_id = p_pack and x.nature_d_un_bien = d.nature
         and (x.bien is null or x.bien = d.b ->> 'famille')
         and x.valid_from <= p_jour and (x.valid_to is null or x.valid_to > p_jour)
       order by x.ordinal limit 1) f on true
$function$;
revoke all on function app.bien_de_l_article(uuid, uuid, text, date) from public, anon;
grant execute on function app.bien_de_l_article(uuid, uuid, text, date) to authenticated;

create or replace view public.piece_articles_v with (security_invoker = true) as
 SELECT a.id,
    a.tenant_id,
    a.piece_id,
    a.ordinal,
    a.designation,
    a.quantity,
    a.unit_price_ht,
    a.unit_price_ttc,
    a.total_ht,
    COALESCE(c.famille_code, b.famille_code, r.famille_code, a.famille_code) AS famille_code,
        CASE
            WHEN c.famille_code IS NOT NULL THEN 'personne'::text
            ELSE COALESCE(b.famille_source, r.famille_source, a.famille_source)
        END AS famille_source,
    a.famille_code AS famille_code_projete,
    a.famille_source AS famille_source_projete,
    a.period,
    a.document_date,
    a.citation_field,
    a.citation_quantity,
    a.citation_unit_price_ht,
    a.citation_unit_price_ttc,
    a.citation_total_ht,
    a.pack_version_id,
    a.vis,
    a.created_at,
    c.nature_libre,
    b.bien
   FROM capture.piece_articles a
     LEFT JOIN capture.pieces p ON p.id = a.piece_id
     LEFT JOIN LATERAL ( SELECT mm.main_account
           FROM ref_account_mappings_v mm
          WHERE mm.pack_version_id = a.pack_version_id AND mm.document_kind = p.document_kind
          ORDER BY mm.main_account
         LIMIT 1) m ON true
     LEFT JOIN LATERAL charge_famille_resolve(a.pack_version_id, m.main_account, a.designation, COALESCE(a.document_date, p.created_at::date)) r(famille_code, famille_source) ON true
     -- Un bien reconnu par le jugement : sa valeur décide, ou une personne ; jamais son seul nom.
     LEFT JOIN LATERAL app.bien_de_l_article(a.piece_id, a.pack_version_id, a.designation,
                                             COALESCE(a.document_date, p.created_at::date)) b ON true
     LEFT JOIN LATERAL ( SELECT d.famille_code,
            d.nature_libre
           FROM ( SELECT fc.famille_code,
                    fc.nature_libre
                   FROM capture.familles_choisies fc
                  WHERE fc.piece_id = a.piece_id AND (fc.ordinal = ANY (ARRAY[0, a.ordinal::integer]))
                  ORDER BY fc.decided_at DESC
                 LIMIT 1) d
          WHERE NOT app.choix_defait(a.pack_version_id, d.famille_code, d.nature_libre)) c ON true;

-- --- 3. La nature se choisit ------------------------------------------------------------------------

alter table capture.familles_choisies add column motif text
  constraint familles_choisies_motif_ck
  check (motif is null or length(btrim(motif)) between 5 and 300);
comment on column capture.familles_choisies.motif is
  'Pourquoi un bien au-dessus du seuil passe en charge : exigé (public.charge_classer).';

drop function public.natures_de_l_achat(uuid);
CREATE OR REPLACE FUNCTION public.natures_de_l_achat(p_piece uuid)
 RETURNS TABLE(ordinal smallint, designation text, total_ht numeric, pack_version_id uuid, famille_code text, source text, origine text, nature_libre text, pour_le_fournisseur boolean, bien jsonb, motif text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with lignes as (
    select a.ordinal, a.designation, a.total_ht, a.pack_version_id, a.famille_code, a.bien
      from public.piece_articles_v a where a.piece_id = p_piece
    union all
    select 0::smallint, null, null, app.pack_de_la_piece(p_piece), null, null
     where not exists (select 1 from public.piece_articles_v a where a.piece_id = p_piece)),
  jour as (select app.jour_de_la_nature(p_piece) as j)
  select l.ordinal, l.designation, l.total_ht, l.pack_version_id,
         coalesce(c.famille_code, n.famille_code, h.famille_code, r.code),
         case when c.famille_code is not null then 'personne'
              when n.famille_code is not null then 'regle'
              when h.famille_code is not null then 'habitude'
              else 'repli' end,
         c.origine, c.nature_libre, coalesce(c.pour_le_fournisseur, false), l.bien, c.motif
    from lignes l
    cross join jour
    cross join lateral (select app.famille_de_repli(l.pack_version_id, jour.j) as code) r
    left join lateral (
      select fc.famille_code, fc.origine, fc.nature_libre, fc.pour_le_fournisseur, fc.motif
        from capture.familles_choisies fc
       where fc.piece_id = p_piece and fc.ordinal in (0, l.ordinal)
       order by fc.decided_at desc limit 1) d on true
    -- Un choix défait (la famille de repli, sans un mot) ne retient plus rien.
    left join lateral (
      select d.famille_code, d.origine, d.nature_libre, d.pour_le_fournisseur, d.motif
       where d.famille_code is distinct from r.code or d.nature_libre is not null) c on true
    -- Pour un bien, ce qu'une personne a retenu pour ce fournisseur passe avant ce que sa valeur
    -- propose ; pour le reste, l'habitude ne parle que si aucune règle ne reconnaît la ligne.
    left join lateral (
      select x.code as famille_code
        from (select app.nature_du_fournisseur(p_piece, l.designation, true) as code
               where c.famille_code is null
                 and (l.bien is not null or coalesce(l.famille_code, r.code) is not distinct from r.code)) x
       -- Au-dessus du seuil, la charge exige son motif à chaque fois : elle ne s'hérite pas.
       where not (coalesce((l.bien ->> 'auDessus')::boolean, false)
                  and exists (select 1 from ref.charge_familles f
                               where f.pack_version_id = l.pack_version_id and f.code = x.code
                                 and f.nature_d_un_bien = 'charge'))) h on true
    left join lateral (
      select l.famille_code
       where l.famille_code is distinct from r.code and h.famille_code is null) n on true
   order by l.ordinal
$function$;
revoke all on function public.natures_de_l_achat(uuid) from public, anon;
grant execute on function public.natures_de_l_achat(uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.natures_proposees(p_piece uuid, p_designation text)
 RETURNS TABLE(famille_code text, raison text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with ici as (select p.tenant_id, app.pack_de_la_piece(p.id) as pack,
                      app.jour_de_la_nature(p.id) as jour,
                      concat_ws(' ', p_designation, app.emetteur_avant(p.id)) as mots,
                      app.bien_du_jugement(p.id, p_designation) as bien
                 from capture.pieces p where p.id = p_piece),
  familles as (select f.code, f.ordinal from ici i
                 join ref.charge_familles f on f.pack_version_id = i.pack
                where not f.is_fallback
                  and f.valid_from <= i.jour and (f.valid_to is null or f.valid_to > i.jour)),
  candidates as (
    select app.nature_du_fournisseur(p_piece, p_designation, false) as code,
           'fournisseur'::text as raison, 1 as rang, 0::bigint as second
    union all
    -- Un bien : les quatre natures qu'il peut avoir, l'immobilisation de sa catégorie d'abord.
    select f.code, 'bien', 2, f.ordinal - case when f.bien is null then 0 else 1000 end
      from ici i join ref.charge_familles f on f.pack_version_id = i.pack
     where f.nature_d_un_bien is not null
       and (f.bien is null or f.bien = i.bien ->> 'famille') and i.bien is not null
    union all
    select r.famille_code, 'mots', 3, min(r.priority)
      from ici i join ref.charge_famille_rules r on r.pack_version_id = i.pack
     where r.match_kind = 'designation_pattern'
       and r.valid_from <= i.jour and (r.valid_to is null or r.valid_to > i.jour)
       and i.mots ~* ('\y' || r.pattern)
     group by r.famille_code
    union all
    select a.famille_code, 'dossier', 4, -count(*)
      from ici i join capture.piece_articles a on a.tenant_id = i.tenant_id
     group by a.famille_code
    union all
    select c.famille_code, 'dossier', 4, -count(*)
      from ici i join capture.familles_choisies c on c.tenant_id = i.tenant_id
     group by c.famille_code),
  uniques as (
    select distinct on (c.code) c.code, c.raison, c.rang, c.second, f.ordinal
      from candidates c join familles f on f.code = c.code
     order by c.code, c.rang, c.second)
  select u.code, u.raison from uniques u order by u.rang, u.second, u.ordinal
   limit case when (select i.bien from ici i) is null then 3 else 4 end
$function$;

drop function public.charge_classer(uuid, integer, text, text, boolean);
CREATE OR REPLACE FUNCTION public.charge_classer(p_piece uuid, p_ordinal integer, p_famille text, p_libre text DEFAULT NULL::text, p_pour_le_fournisseur boolean DEFAULT false, p_motif text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant  uuid;
  v_vis     app.vis_t;
  v_cabinet boolean;
  v_libre   text := nullif(btrim(regexp_replace(coalesce(p_libre, ''), '\s+', ' ', 'g')), '');
  v_motif   text := nullif(btrim(regexp_replace(coalesce(p_motif, ''), '\s+', ' ', 'g')), '');
  v_famille text := p_famille;
  v_charge  boolean;
  v_repli   boolean;
  v_jour    date;
  v_id      uuid;
begin
  select p.tenant_id, p.vis into v_tenant, v_vis
    from capture.pieces p where p.id = p_piece for update;
  if v_tenant is null or not app.piece_lisible(p_piece) then
    raise exception 'refus.introuvable.piece' using errcode = 'insufficient_privilege';
  end if;
  v_cabinet := app.prepare_le_dossier(v_tenant) and v_vis = 'partage'::app.vis_t;
  if not v_cabinet and v_tenant not in (select app.member_orgs()) then
    raise exception 'refus.introuvable.piece' using errcode = 'insufficient_privilege';
  end if;
  if app.ecriture_prise_en_charge_lue(p_piece) is not null then
    raise exception 'refus.charge.deja_comptabilisee' using errcode = 'check_violation';
  end if;
  -- La société indique ; ce que la comptabilité a choisi ne se défait que par elle. Un choix
  -- pour toute la pièce (ordinal 0) toucherait chaque article : aucun ne doit être choisi.
  if not v_cabinet and app.livres_tenus_par_le_cabinet(v_tenant)
     and exists (
       select 1
         from (select p_ordinal as ordinal
               union
               select c.ordinal from capture.familles_choisies c
                where c.piece_id = p_piece and p_ordinal = 0) o
         cross join lateral (
           select c.origine, c.famille_code, c.nature_libre from capture.familles_choisies c
            where c.piece_id = p_piece and c.ordinal in (0, o.ordinal)
            order by c.decided_at desc limit 1) d
        where d.origine = 'cabinet'
          and not app.choix_defait(app.pack_de_la_piece(p_piece), d.famille_code, d.nature_libre)
     ) then
    raise exception 'refus.charge.classee_par_le_cabinet' using errcode = 'insufficient_privilege';
  end if;
  if p_ordinal is null or p_ordinal < 0
     or (p_ordinal > 0 and not exists (select 1 from capture.piece_articles a
                                        where a.piece_id = p_piece and a.ordinal = p_ordinal)) then
    raise exception 'refus.charge.ligne_inconnue' using errcode = 'check_violation';
  end if;
  if v_libre is not null and length(v_libre) not between 2 and 80 then
    raise exception 'refus.charge.nature_illisible' using errcode = 'check_violation';
  end if;

  v_jour := app.jour_de_la_nature(p_piece);
  if v_libre is not null then
    v_famille := app.famille_de_repli(app.pack_de_la_piece(p_piece), v_jour);
  end if;
  select f.is_fallback, coalesce(f.nature_d_un_bien = 'charge', false) into v_repli, v_charge
    from ref.charge_familles f
   where f.pack_version_id = app.pack_de_la_piece(p_piece)
     and f.code = v_famille
     and f.valid_from <= v_jour and (f.valid_to is null or f.valid_to > v_jour)
   limit 1;
  if v_repli is null then
    raise exception '%', app.refus_avec_valeurs('refus.charge.famille_inconnue', 'famille',
                                                coalesce(p_famille, ''))
      using errcode = 'check_violation';
  end if;

  if v_motif is not null and length(v_motif) not between 5 and 300 then
    raise exception 'refus.charge.motif_illisible' using errcode = 'check_violation';
  end if;
  -- Un bien au-dessus du seuil passe en charge avec un motif écrit, jamais sans.
  if v_charge and v_libre is null and v_motif is null and exists (
       select 1 from capture.piece_articles a
        where a.piece_id = p_piece and p_ordinal in (0, a.ordinal)
          and coalesce((app.bien_du_jugement(p_piece, a.designation) ->> 'auDessus')::boolean,
                       false)) then
    raise exception 'refus.charge.motif_exige' using errcode = 'check_violation';
  end if;

  insert into capture.familles_choisies
    (tenant_id, piece_id, ordinal, famille_code, origine, nature_libre, pour_le_fournisseur, motif)
  values (v_tenant, p_piece, p_ordinal, v_famille,
          case when v_cabinet then 'cabinet' else 'societe' end, v_libre,
          v_cabinet and not v_repli and coalesce(p_pour_le_fournisseur, false),
          case when v_charge then v_motif end)
  returning id into v_id;
  return v_id;
end
$function$;
revoke all on function public.charge_classer(uuid, integer, text, text, boolean, text) from public, anon;
grant execute on function public.charge_classer(uuid, integer, text, text, boolean, text) to authenticated;

commit;
