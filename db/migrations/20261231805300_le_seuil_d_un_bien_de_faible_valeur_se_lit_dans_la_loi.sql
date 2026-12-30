-- Le seuil d'un bien de faible valeur se lit dans la loi.
--
-- Le défaut du pack portait 200, l'ancien seuil du décret. Le seuil en vigueur est au référentiel
-- fiscal (AMORT_ACTIFS_FAIBLE_VALEUR, 500, CIRPPIS art. 12 bis-I). Le réglage le lit désormais à la
-- date de la pièce : une valeur, un endroit. Un cabinet peut choisir plus bas, jamais plus haut.
-- Une décision plus haute déjà prise n'est pas effacée : elle ne s'applique plus.

begin;

alter table ref.reglages_comptables add column parametre_fiscal text;
comment on column ref.reglages_comptables.parametre_fiscal is
  'Le paramètre fiscal (ref.fiscal_parameters.code) qui donne le défaut de ce réglage et son plafond. Nul : le défaut vient de ref.socle_params.';
update ref.reglages_comptables set parametre_fiscal = 'AMORT_ACTIFS_FAIBLE_VALEUR'
 where code = 'immobilisation.seuil';

-- L'ancien défaut se clôt.
update ref.socle_params set valid_to = valid_from
 where code = 'immobilisation.seuil' and valid_to is null;

-- Ce que la loi admet au plus pour un réglage, à un jour ; nul quand elle ne le borne pas.
create or replace function app.plafond_fiscal(p_code text, p_pack uuid, p_jour date)
 returns numeric
 language sql
 stable
 set search_path to ''
as $function$
  select f.valeur_num
    from ref.reglages_comptables r
    join ref.jurisdiction_packs j on j.id = p_pack
    join ref.fiscal_parameters f on f.code = r.parametre_fiscal and f.jurisdiction = j.jurisdiction
     and f.valid_from <= p_jour and (f.valid_to is null or f.valid_to > p_jour)
   where r.code = p_code
$function$;
revoke all on function app.plafond_fiscal(text, uuid, date) from public, anon, authenticated;
grant execute on function app.plafond_fiscal(text, uuid, date) to portier;

CREATE OR REPLACE FUNCTION app.reglages_du_pack(p_pack uuid, p_jour date)
 RETURNS TABLE(code text, valeur text, reference text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  (select distinct on (s.code) s.code,
         case when app.retenu_par_la_tour(s.code) then 'coupee'
              else coalesce(s.value_text, trim_scale(s.value_num)::text) end,
         s.legal_reference
    from ref.socle_params s
    join ref.reglages_comptables g on g.code = s.code and g.porte = 'reglages_comptables'
   where s.pack_version_id = p_pack and g.parametre_fiscal is null
     and s.valid_from <= p_jour and (s.valid_to is null or s.valid_to >= p_jour)
   order by s.code, s.valid_from desc)
  union all
  -- Un réglage que la loi borne : son défaut est le paramètre fiscal du jour, jamais une copie.
  select g.code, trim_scale(app.plafond_fiscal(g.code, p_pack, p_jour))::text,
         concat_ws(', ', f.texte_source, f.article)
    from ref.reglages_comptables g
    join ref.jurisdiction_packs j on j.id = p_pack
    join ref.fiscal_parameters f on f.code = g.parametre_fiscal and f.jurisdiction = j.jurisdiction
     and f.valid_from <= p_jour and (f.valid_to is null or f.valid_to > p_jour)
   where f.valeur_num is not null
$function$;

drop function app.valeur_de_reglage_valide(text, text);
CREATE OR REPLACE FUNCTION app.valeur_de_reglage_valide(p_code text, p_valeur text, p_pack uuid, p_jour date)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((
    select case r.nature
      when 'option' then exists (select 1 from ref.reglages_comptables_options o
                                  where o.reglage = r.code and o.code = p_valeur)
      when 'nombre' then coalesce(p_valeur ~ '^[0-9]{1,12}(\.[0-9]{1,6})?$'
                                  and p_valeur::numeric > 0
                                  -- Plus bas que la loi se respecte ; plus haut, jamais.
                                  and p_valeur::numeric
                                      <= coalesce(app.plafond_fiscal(r.code, p_pack, p_jour),
                                                  p_valeur::numeric), false)
      else false
    end
      from ref.reglages_comptables r
     where r.code = p_code and r.porte = 'reglages_comptables'), false)
$function$;
revoke all on function app.valeur_de_reglage_valide(text, text, uuid, date) from public, anon, authenticated;
grant execute on function app.valeur_de_reglage_valide(text, text, uuid, date) to portier;

CREATE OR REPLACE FUNCTION app.reglages_comptables_arreter(p_cabinet uuid, p_portee text, p_portee_id uuid, p_pack uuid, p_valid_from date, p_valeurs jsonb, p_motif text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_n integer;
  v_plafond numeric;
  v_change jsonb;
begin
  if p_portee is null or p_portee not in ('cabinet', 'dossier') then
    raise exception 'refus.reglage_comptable.saisie' using errcode = '22023';
  end if;
  if not app.peut_arreter_le_parametrage(p_cabinet, p_portee, p_portee_id) then
    raise exception 'refus.reglage_comptable.droits' using errcode = '42501';
  end if;
  -- Au-dessus de ce que la loi admet : le refus le dit, avec la valeur.
  select min(app.plafond_fiscal(e ->> 'code', p_pack, p_valid_from)) into v_plafond
    from jsonb_array_elements(case when jsonb_typeof(p_valeurs) = 'array'
                                   then p_valeurs else '[]'::jsonb end) e
   where case when e ->> 'valeur' ~ '^[0-9]{1,12}(\.[0-9]{1,6})?$'
              then (e ->> 'valeur')::numeric end
         > app.plafond_fiscal(e ->> 'code', p_pack, p_valid_from);
  if v_plafond is not null then
    raise exception '%', app.refus_avec_valeurs('refus.reglage_comptable.plafond', 'plafond',
                                                trim_scale(v_plafond)::text)
      using errcode = '22023';
  end if;
  if p_valeurs is null or jsonb_typeof(p_valeurs) <> 'array'
     or jsonb_array_length(p_valeurs) = 0
     or p_valid_from is null
     -- Le pack de la juridiction de la portée, jamais celui d'une autre.
     or not exists (select 1 from ref.jurisdiction_packs j
                      join identity.organizations o on o.id = p_portee_id
                     where j.id = p_pack and j.jurisdiction = o.jurisdiction)
     -- Un code connu, une fois ; une valeur que le référentiel connaît.
     or (select count(*) from jsonb_array_elements(p_valeurs))
        <> (select count(distinct e ->> 'code') from jsonb_array_elements(p_valeurs) e)
     or exists (
       select 1
         from jsonb_array_elements(p_valeurs) e
         left join ref.reglages_comptables r on r.code = e ->> 'code'
        where r.code is null
           or (e ->> 'valeur' is not null and r.porte = 'reglages_comptables'
               and not app.valeur_de_reglage_valide(r.code, e ->> 'valeur', p_pack, p_valid_from))
           or (e ->> 'valeur' is not null and r.porte = 'regles_de_change'
               and not app.valeur_de_change_valide(r.code, e ->> 'valeur'))) then
    raise exception 'refus.reglage_comptable.saisie' using errcode = '22023';
  end if;

  insert into parametrage.reglages_comptables
    (tenant_id, portee, portee_id, pack_version_id, code, valeur, valid_from, motif)
  select p_cabinet, p_portee, p_portee_id, p_pack, r.code, e ->> 'valeur', p_valid_from,
         nullif(btrim(coalesce(p_motif, '')), '')
    from jsonb_array_elements(p_valeurs) e
    join ref.reglages_comptables r on r.code = e ->> 'code' and r.porte = 'reglages_comptables';
  get diagnostics v_n = row_count;

  if v_n > 0 then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                                 object_id, pack_version_id, payload)
    values (p_cabinet, auth.uid(), 'reglage_comptable.arrete', 'parametrage',
            'reglages_comptables', p_portee_id, p_pack,
            jsonb_build_object('portee', p_portee, 'valid_from', p_valid_from,
                               'valeurs', p_valeurs, 'motif', p_motif));
  end if;

  select jsonb_agg(e) into v_change
    from jsonb_array_elements(p_valeurs) e
    join ref.reglages_comptables r on r.code = e ->> 'code' and r.porte = 'regles_de_change';
  if v_change is not null then
    v_n := v_n + app.regle_de_change_arreter(p_cabinet, p_portee, p_portee_id, p_pack,
                                             p_valid_from, v_change, p_motif);
  end if;
  return v_n;
end
$function$;

CREATE OR REPLACE FUNCTION app.decisions_en_vigueur(p_dossier uuid, p_pack uuid, p_jour date, p_porte text)
 RETURNS TABLE(portee text, code text, valeur text, decide_le timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with toutes as (
    select r.tenant_id, r.portee, r.portee_id, r.code, r.valeur, r.valid_from, r.decide_le
      from parametrage.reglages_comptables r
     where p_porte = 'reglages_comptables' and r.pack_version_id = p_pack
    union all
    select r.tenant_id, r.portee, r.portee_id, r.code, r.valeur, r.valid_from, r.decide_le
      from parametrage.regles_de_change r
     where p_porte = 'regles_de_change' and r.pack_version_id = p_pack
  ),
  dernieres as (
    select distinct on (t.portee, t.code) t.portee, t.code, t.valeur, t.decide_le
      from toutes t
     where t.valid_from <= p_jour
       and t.tenant_id = app.cabinet_du_parametrage(p_dossier)
       and ((t.portee = 'dossier' and t.portee_id = p_dossier)
            or (t.portee = 'cabinet' and t.portee_id = t.tenant_id))
     order by t.portee, t.code, t.valid_from desc, t.decide_le desc
  )
  select d.portee, d.code, d.valeur, d.decide_le
    from dernieres d
   where d.valeur is not null
     and case p_porte
           when 'reglages_comptables' then app.valeur_de_reglage_valide(d.code, d.valeur, p_pack, p_jour)
           else app.valeur_de_change_valide(d.code, d.valeur)
         end
$function$;

-- L'option « à l'actif » s'applique désormais à l'écriture proposée.
update ref.reglages_comptables_options set applique = true
 where reglage = 'immobilisation.traitement' and code = 'actif_amorti';

insert into ref.labels (ns, key, locale, value) values
  ('reglage_sujet_texte', 'immobilisation', 'fr', 'CIRPPIS, art. 12 bis-I (loi 2018-56 du 27/12/2018, art. 25) : un bien de 500 D au plus s''amortit en entier l''année d''utilisation. Note commune DGI 22/2008 : à condition de l''inscrire à l''actif. Taux maximaux du décret 2008-492 : informatique 33,33 %, mobilier et bureau 20 %, transport 20 %, machines 15 %, constructions 5 %.'),
  ('reglage_sujet_texte', 'immobilisation', 'en', 'IRPP/IS Code, art. 12 bis-I (Law 2018-56 of 27/12/2018, art. 25): an asset of TND 500 or less is fully depreciated in the year of use. DGI common note 22/2008: provided it is recorded as an asset. Maximum rates in Decree 2008-492: IT 33.33%, furniture and office 20%, transport 20%, machinery 15%, buildings 5%.'),
  ('reglage_sujet_texte', 'immobilisation', 'ar', 'مجلة الضريبة على الدخل والضريبة على الشركات، الفصل 12 مكرر-I (القانون عدد 2018-56 المؤرخ في 27/12/2018، الفصل 25): الأصل الذي لا تتجاوز قيمته 500 د يُستهلك كليا في سنة الاستعمال. المذكرة العامة 22/2008: شريطة تسجيله بالأصول. النسب القصوى للأمر عدد 2008-492: الإعلامية 33,33 %، الأثاث والمكتب 20 %، النقل 20 %، الآلات 15 %، البناءات 5 %.'),
  ('reglage_sujet_risque', 'immobilisation', 'fr', 'Au-dessus du seuil, un achat passé en charge est réintégré ; une dotation au-delà du taux maximal aussi. Sous le seuil, l''administration admet la déduction totale à condition que le bien soit inscrit à l''actif (NC 22/2008).'),
  ('reglage_sujet_risque', 'immobilisation', 'en', 'Above the threshold, an expensed purchase is added back; so is depreciation above the maximum rate. Below it, the tax authority accepts full deduction provided the item is recorded as an asset (NC 22/2008).'),
  ('reglage_sujet_risque', 'immobilisation', 'ar', 'فوق العتبة، يُعاد إدماج الشراء المسجل في الأعباء، وكذلك الاستهلاك الذي يتجاوز النسبة القصوى. تحت العتبة، تقبل الإدارة الطرح الكلي شريطة تسجيل الأصل بالأصول (المذكرة 22/2008).'),
  ('reglage_sujet_incertain', 'immobilisation', 'fr', 'L''article ne dit pas si le seuil se compare HT ou TTC. Lecture retenue : hors TVA récupérable, donc TTC quand la TVA ne se déduit pas. À valider par votre expert-comptable.'),
  ('reglage_sujet_incertain', 'immobilisation', 'en', 'The article does not say whether the threshold is compared excluding or including VAT. Reading applied: excluding recoverable VAT, so including VAT when it cannot be deducted. To be validated by your chartered accountant.'),
  ('reglage_sujet_incertain', 'immobilisation', 'ar', 'لا يحدد الفصل هل تُقارن العتبة دون أداء أم بكامل الأداء. القراءة المعتمدة: دون الأداء القابل للطرح، أي بكامل الأداء إذا كان غير قابل للطرح. للمصادقة من خبيركم المحاسب.'),
  ('reglage_comptable_option', 'immobilisation.traitement:charge', 'fr', 'Passé directement en charge'),
  ('reglage_comptable_option', 'immobilisation.traitement:charge', 'en', 'Expensed directly'),
  ('reglage_comptable_option', 'immobilisation.traitement:charge', 'ar', 'يُسجل مباشرة في الأعباء'),
  ('reglage_comptable', 'immobilisation.seuil', 'fr', 'Seuil d''immobilisation (hors TVA récupérable)'),
  ('reglage_comptable', 'immobilisation.seuil', 'en', 'Capitalisation threshold (excluding recoverable VAT)'),
  ('reglage_comptable', 'immobilisation.seuil', 'ar', 'عتبة التثبيت (دون الأداء القابل للطرح)')
on conflict (ns, key, locale) do update set value = excluded.value;

commit;
