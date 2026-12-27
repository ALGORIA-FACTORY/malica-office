-- ============================================================================
-- Le glossaire fiscal : un même sujet, en français, en arabe et en sigle.
-- ============================================================================
--
-- Les éditions 2025 et 2026 de plusieurs codes et la loi de finances 2027 n'existent qu'en arabe :
-- une question posée en français ne les trouvait pas par ses mots, et inversement. Chaque ligne
-- réunit les façons d'écrire un sujet ; la recherche en fait un seul mot.
--
-- Ce sont des équivalences d'usage pour CHERCHER, pas des traductions officielles : le texte remis
-- reste celui du corpus, et rien d'ici ne s'affiche. Une ligne s'ajoute sans toucher au code.

begin;

create table if not exists legal.glossaire (
  jurisdiction text not null,
  terme_fr text not null check (btrim(terme_fr) <> ''),
  sigle text check (btrim(sigle) <> ''),
  termes_ar text[] not null default '{}',
  primary key (jurisdiction, terme_fr)
);
comment on table legal.glossaire is
  'Les façons d''écrire un même sujet fiscal (français, sigle, arabe), pour la recherche seulement. Pas une traduction officielle.';

alter table legal.glossaire enable row level security;
drop policy if exists glossaire_lecture on legal.glossaire;
create policy glossaire_lecture on legal.glossaire for select to authenticated using (true);
revoke all on legal.glossaire from anon, authenticated;
grant select on legal.glossaire to authenticated;

insert into legal.glossaire (jurisdiction, terme_fr, sigle, termes_ar) values
  ('TN', 'taxe sur la valeur ajoutée', 'TVA', array['الأداء على القيمة المضافة']),
  ('TN', 'impôt sur les sociétés', 'IS', array['الضريبة على الشركات']),
  ('TN', 'impôt sur le revenu', 'IRPP', array['الضريبة على الدخل', 'الضريبة على دخل الأشخاص الطبيعيين']),
  ('TN', 'retenue à la source', 'RAS', array['الخصم من المورد']),
  ('TN', 'acomptes provisionnels', null, array['الأقساط الاحتياطية']),
  ('TN', 'droit de timbre', null, array['معلوم الطابع الجبائي', 'الطابع الجبائي']),
  ('TN', 'droits d''enregistrement', null, array['معاليم التسجيل']),
  ('TN', 'plus-value', null, array['القيمة الزائدة']),
  ('TN', 'facture électronique', null, array['الفاتورة الإلكترونية', 'الفوترة الإلكترونية', 'فاتورة إلكترونية', 'الفواتير الإلكترونية']),
  ('TN', 'facture', null, array['فاتورة', 'الفواتير']),
  ('TN', 'avocat', null, array['المحامين', 'المحامون', 'المحامي']),
  ('TN', 'notaire', null, array['عدول الإشهاد', 'عدل الإشهاد']),
  ('TN', 'huissier', null, array['العدول المنفذين', 'عدول التنفيذ', 'العدول المنفذون']),
  ('TN', 'expert judiciaire', null, array['الخبراء العدليين', 'الخبراء العدليون']),
  ('TN', 'honoraires', null, array['الأتعاب', 'أتعاب']),
  ('TN', 'exonération', null, array['الإعفاء', 'إعفاء', 'تعفى']),
  ('TN', 'suspension', null, array['توقيف العمل', 'توقيف']),
  ('TN', 'exportation', null, array['التصدير', 'تصدير']),
  ('TN', 'exportateur', null, array['المصدرين', 'المصدرة', 'المؤسسات المصدرة كليا']),
  ('TN', 'restitution', null, array['الاسترجاع', 'استرجاع', 'إرجاع']),
  ('TN', 'crédit d''impôt', null, array['فائض الأداء', 'فائض الضريبة']),
  ('TN', 'déduction', null, array['الطرح', 'طرح']),
  ('TN', 'sanction', null, array['عقوبة', 'العقوبات', 'خطية']),
  ('TN', 'amende', null, array['خطية', 'الخطايا']),
  ('TN', 'pénalité', null, array['خطية', 'خطايا التأخير', 'العقوبات']),
  ('TN', 'pénalité de retard', null, array['خطايا التأخير', 'خطية التأخير']),
  ('TN', 'prescription', null, array['التقادم', 'تقادم', 'التدارك']),
  ('TN', 'droit de reprise', null, array['حق التدارك', 'التدارك']),
  ('TN', 'contrôle fiscal', null, array['المراقبة الجبائية']),
  ('TN', 'vérification approfondie', null, array['المراجعة المعمقة']),
  ('TN', 'taxation d''office', null, array['التوظيف الإجباري']),
  ('TN', 'transaction', null, array['الصلح', 'صلح']),
  ('TN', 'convention', null, array['اتفاقية', 'الاتفاقية', 'الاتفاقيات']),
  ('TN', 'double imposition', null, array['الازدواج الضريبي', 'تفادي الازدواج الضريبي']),
  ('TN', 'non-résident', null, array['غير المقيمين', 'غير مقيمين', 'غير المقيم']),
  ('TN', 'établissement stable', null, array['منشأة دائمة', 'المنشأة الدائمة']),
  ('TN', 'salaire', null, array['الأجور', 'المرتبات', 'الأجر']),
  ('TN', 'loyer', null, array['الكراء', 'أكرية', 'الأكرية']),
  ('TN', 'dividendes', null, array['الأرباح الموزعة', 'توزيع الأرباح']),
  ('TN', 'immeubles bâtis', 'TIB', array['العقارات المبنية']),
  ('TN', 'terrains non bâtis', null, array['الأراضي غير المبنية']),
  ('TN', 'établissements industriels commerciaux ou professionnels', 'TCL', array['المؤسسات ذات الصبغة الصناعية أو التجارية أو المهنية']),
  ('TN', 'collectivités locales', null, array['الجماعات المحلية']),
  ('TN', 'formation professionnelle', 'TFP', array['التكوين المهني']),
  ('TN', 'assurance vie', null, array['التأمين على الحياة']),
  ('TN', 'don', null, array['الهبات', 'هبة', 'الهبة']),
  ('TN', 'coopération internationale', null, array['التعاون الدولي']),
  ('TN', 'auto-entrepreneur', null, array['المبادر الذاتي']),
  ('TN', 'régime forfaitaire', null, array['النظام التقديري']),
  ('TN', 'déclaration', null, array['التصريح', 'تصريح']),
  ('TN', 'délai', null, array['أجل', 'الآجال']),
  ('TN', 'taux', null, array['نسبة', 'النسبة']),
  ('TN', 'barème', null, array['جدول الضريبة']),
  ('TN', 'amortissement', null, array['الاستهلاك', 'الاستهلاكات']),
  ('TN', 'investissement', null, array['الاستثمار', 'الاستثمارات']),
  ('TN', 'développement régional', null, array['التنمية الجهوية']),
  ('TN', 'énergies renouvelables', null, array['الطاقات المتجددة']),
  ('TN', 'véhicules électriques', null, array['السيارات الكهربائية', 'محركات كهربائية']),
  ('TN', 'donation', null, array['الهبات', 'هبة']),
  ('TN', 'inscription foncière', null, array['الترسيم العقاري', 'الترسيم بإدارة الملكية العقارية']),
  ('TN', 'sécurité sociale', null, array['الضمان الاجتماعي']),
  ('TN', 'loi de finances', null, array['قانون المالية']),
  ('TN', 'entrée en vigueur', null, array['حيز التنفيذ', 'تطبق أحكام']),
  ('TN', 'prestations de services', null, array['إسداء الخدمات', 'الخدمات']),
  ('TN', 'douane', null, array['الديوانة', 'ديوانية']),
  ('TN', 'commerce électronique', null, array['التجارة الإلكترونية']),
  ('TN', 'revenus de source étrangère', null, array['المداخيل من مصدر أجنبي']),
  ('TN', 'paiement électronique', null, array['الدفع الإلكتروني']),
  ('TN', 'caisse enregistreuse', null, array['آلات تسجيل', 'أجهزة تسجيل']),
  ('TN', 'note commune', null, array['مذكرة عامة', 'مذكرة مشتركة'])
on conflict (jurisdiction, terme_fr) do nothing;

/*
 * Les mots d'une question, en requêtes de recherche : un sujet du glossaire vaut un seul mot, trouvé
 * sous toutes ses formes ; les autres mots restent tels quels. `fr` s'applique aux textes français,
 * `ar` aux textes arabes (sur leur squelette).
 */
create or replace function legal.sujets_de_la_question(
  p_jurisdiction text, p_question text, p_mots text[])
returns table (n bigint, fr tsquery, ar tsquery)
language sql
stable
set search_path = ''
as $$
  with question as (
    select to_tsvector('french'::regconfig, p_question) as fr,
           to_tsvector('simple'::regconfig, lower(p_question)) as brut,
           to_tsvector('simple'::regconfig, legal.squelette_ar(p_question)) as ar
  ),
  formes as (
    select g.terme_fr, g.sigle, g.termes_ar,
           phraseto_tsquery('french'::regconfig, g.terme_fr) as fr
      from legal.glossaire g where g.jurisdiction = p_jurisdiction
  ),
  reconnus as (
    select f.* from formes f, question q
     where q.fr @@ f.fr
        or (f.sigle is not null and q.brut @@ plainto_tsquery('simple'::regconfig, lower(f.sigle)))
        or exists (select 1 from unnest(f.termes_ar) as t
                    where q.ar @@ phraseto_tsquery('simple'::regconfig, legal.squelette_ar(t)))
  ),
  -- « retenue à la source sur la facture électronique » : le terme le plus long l'emporte.
  sujets as (
    select r.* from reconnus r
     where not exists (select 1 from reconnus p
                        where p.terme_fr <> r.terme_fr
                          and to_tsvector('french'::regconfig, p.terme_fr) @@ r.fr)
  ),
  en_requete as (
    select case when s.sigle is null then s.fr
                else s.fr || plainto_tsquery('french'::regconfig, s.sigle) end as fr,
           (select string_agg('(' || x.q || ')', ' | ')::tsquery
              from (select phraseto_tsquery('simple'::regconfig, legal.squelette_ar(t))::text as q
                      from unnest(s.termes_ar) as t) x
             where x.q <> '') as ar
      from sujets s
    union all
    select websearch_to_tsquery('french'::regconfig, m),
           websearch_to_tsquery('simple'::regconfig, legal.squelette_ar(m))
      from unnest(p_mots) as m
     where not exists (
       select 1 from sujets s
        where to_tsvector('french'::regconfig, s.terme_fr || ' ' || coalesce(s.sigle, ''))
                @@ plainto_tsquery('french'::regconfig, m)
           or to_tsvector('simple'::regconfig,
                legal.squelette_ar(array_to_string(s.termes_ar, ' ')))
                @@ plainto_tsquery('simple'::regconfig, legal.squelette_ar(m)))
  )
  select row_number() over (), e.fr, coalesce(e.ar, ''::tsquery)
    from en_requete e
   where numnode(e.fr) > 0 or numnode(e.ar) > 0
$$;
revoke all on function legal.sujets_de_la_question(text, text, text[]) from public, anon;
grant execute on function legal.sujets_de_la_question(text, text, text[]) to authenticated;

commit;
