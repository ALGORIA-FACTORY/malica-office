-- La carte de la DGI relit en grand les quatre cases de son matricule.
--
-- ================================================================== POURQUOI
--
-- Pilote, 19 décembre 2026 : la carte d'identification fiscale imprime son matricule en
-- tableau de quatre cases (« N° établissement secondaire | Code catégorie | Code TVA |
-- Matricule fiscal »), et la clé (le noyau et sa lettre) s'imprime petite, à cheval sur le
-- filet ou sur son intitulé. Lue à 2339 px, la case se fond dans son intitulé : « Pas trouvé
-- sur la carte ». Décision du dirigeant (19 décembre 2026, PR C1) : quand la grille est
-- reconnue et que le matricule manque ou que sa lettre est discordante, chaque case se situe
-- par son EN-TÊTE imprimé (français ou arabe), s'attache par son intervalle horizontal, et se
-- relit seule à la borne de relecture (`lecture.cote_de_relecture`), filets effacés.
--
-- Ce qui est en base, et rien dans le code (R4) :
--
--   ref.grille_cases         les cases d'une grille imprimées en tableau : le champ, la place
--                            de sa valeur dans l'identifiant composé (0 : le noyau et sa
--                            lettre ; n : le n-ième groupe de `ref.identifiant_formats.groupes`)
--                            et les en-têtes qui la situent, en français et en arabe ;
--   ref.grilles.cadrer_la_feuille
--                            la feuille cadrée avant la borne (`/lire?cadrer=1`) : une carte
--                            photographiée sur un fond sombre garde ses pixels ;
--   lecture.case_fenetre_*   la fenêtre relue autour d'un en-tête, en hauteurs d'en-tête ;
--   lecture.case_ligne_de_base
--                            la ligne de base de l'en-tête, d'où part la sous-bande relue.
--
-- ============================================================ CE QUI EST INCERTAIN
--
-- Les en-têtes français sont ceux d'une carte relevée le 11 décembre 2026 (la mise en page
-- du test `la-carte-de-la-dgi-se-lit-telle-qu-elle-s-imprime`). Les en-têtes ARABES des cases
-- « Code TVA », « Code catégorie » et « N° établissement secondaire » ne sont pas relevés :
-- ils ne sont PAS écrits ici (rien n'est inventé). Seul celui du matricule l'est, déjà porté
-- par la base (`المعرف الجبائي`, repère de `matricule_fiscal_complet` et étiquette du
-- format). À compléter sur une vraie carte, par migration, sans changer le code.
--
-- _Gardé par_ apps/api/src/malica/lecture/la-carte-relit-les-cases-de-son-matricule.test.ts

begin;

create table ref.grille_cases (
  id uuid primary key default gen_random_uuid(),
  grille_id uuid not null,
  champ_code text not null,
  -- La place de la valeur de la case dans l'identifiant composé : 0, le noyau et sa lettre ;
  -- n >= 1, le n-ième groupe du format (`ref.identifiant_formats.groupes`).
  groupe smallint not null check (groupe >= 0),
  -- Le format de l'identifiant composé (`ref.identifiant_formats.kind`).
  identifiant text not null check (length(btrim(identifiant)) > 0),
  entetes_fr text[] not null default '{}',
  entetes_ar text[] not null default '{}',
  fondement text not null check (length(btrim(fondement)) > 0),
  source_fondement text not null check (source_fondement in ('texte', 'pratique', 'incertain')),
  constraint grille_cases_grille_groupe_key unique (grille_id, identifiant, groupe),
  constraint grille_cases_grille_champ_fkey foreign key (grille_id, champ_code)
    references ref.grille_champs (grille_id, code) on delete cascade,
  -- Une case sans en-tête ne se situe pas : elle n'a rien à faire ici.
  check (cardinality(entetes_fr) + cardinality(entetes_ar) > 0)
);

-- La clé étrangère qui efface en cascade a son index, mené par ses colonnes.
create index grille_cases_grille_champ_idx on ref.grille_cases (grille_id, champ_code);

comment on table ref.grille_cases is
  'Les cases d''une grille imprimées en tableau (la carte d''identification fiscale) : le champ, '
  'la place de sa valeur dans l''identifiant composé et les en-têtes, français et arabes, qui la '
  'situent sur la page. Lue par `lire-carte.ts` pour relire chaque case seule, en grand.';

insert into ref.grille_cases (grille_id, champ_code, groupe, identifiant, entetes_fr, entetes_ar,
                              fondement, source_fondement)
select g.id, v.champ, v.groupe, 'matricule_fiscal', v.fr, v.ar,
       'Mise en page de la carte d''identification fiscale relevée le 11 décembre 2026 : quatre '
       'cases en tableau, la clé à droite ; les en-têtes arabes non relevés ne sont pas écrits.',
       'pratique'
  from ref.grilles g
  join ref.jurisdiction_packs p on p.id = g.pack_version_id
 cross join (values
   ('identifiant_unique', 0, array['Matricule fiscal', 'Identifiant fiscal', 'Identifiant unique'],
                             array['المعرف الجبائي', 'المعرف الوحيد']),
   ('code_tva', 1, array['Code TVA'], array[]::text[]),
   ('code_categorie', 2, array['Code catégorie'], array[]::text[]),
   ('numero_etablissement', 3, array['N° établissement secondaire', 'Établissement secondaire'],
                               array[]::text[])
 ) as v (champ, groupe, fr, ar)
 where p.jurisdiction = 'TN' and p.version = '2026.1'
   and g.code = 'carte_identification_fiscale';

do $$
begin
  if (select count(*) from ref.grille_cases c join ref.grilles g on g.id = c.grille_id
       where g.code = 'carte_identification_fiscale') <> 4 then
    raise exception 'les quatre cases du matricule de la carte fiscale ne se posent pas';
  end if;
end $$;

alter table ref.grille_cases enable row level security;
alter table ref.grille_cases force row level security;
revoke all on table ref.grille_cases from public, anon;
grant select on table ref.grille_cases to authenticated;
create policy ref_grille_cases_sel on ref.grille_cases
  for select to authenticated using (true);

-- La feuille cadrée avant la borne, par grille : la carte d'abord (son type est connu avant la
-- lecture). Les autres pièces attendent la mesure du banc (PR R1).
alter table ref.grilles
  add column cadrer_la_feuille boolean not null default false;

comment on column ref.grilles.cadrer_la_feuille is
  'La feuille cadrée dans la photo avant la borne de lecture (`/lire?cadrer=1`, service OCR) '
  'quand le type est connu avant la lecture : une feuille sur un fond sombre garde ses pixels.';

update ref.grilles g
   set cadrer_la_feuille = true
  from ref.jurisdiction_packs p
 where g.pack_version_id = p.id
   and p.jurisdiction = 'TN' and p.version = '2026.1'
   and g.code = 'carte_identification_fiscale';

-- La vue rend la colonne À LA FIN : `create or replace view` refuse tout autre changement.
create or replace view public.ref_grilles_v with (security_invoker = true) as
  select id, pack_version_id, code, famille, nom, document_type, statut, valid_from, valid_to,
         cote_de_lecture, cadrer_la_feuille
    from ref.grilles;

-- La fenêtre relue autour de l'en-tête d'une case, en hauteurs de cet en-tête : au-dessus
-- (la valeur peut chevaucher son intitulé), au-dessous (la valeur sous son intitulé), et la
-- part de la largeur de l'en-tête ajoutée de chaque côté quand aucune case voisine ne borne
-- la colonne.
insert into ref.socle_params (pack_version_id, code, value_num, legal_reference, valid_from)
select p.id, v.code, v.valeur, v.fondement, date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('lecture.case_fenetre_dessus', 1.0,
    'Convention technique de lecture (19 décembre 2026) — hauteurs d''en-tête relues au-dessus '
    'de l''en-tête d''une case : la valeur imprimée à cheval sur son intitulé.'),
   ('lecture.case_fenetre_dessous', 2.5,
    'Convention technique de lecture (19 décembre 2026) — hauteurs d''en-tête relues au-dessous '
    'de l''en-tête d''une case : la valeur décalée sous son intitulé, jusqu''au filet.'),
   ('lecture.case_fenetre_cotes', 0.25,
    'Convention technique de lecture (19 décembre 2026) — part de la largeur d''un en-tête '
    'ajoutée de chaque côté quand aucune case voisine ne borne la colonne.'),
   ('lecture.case_ligne_de_base', 0.2,
    'Convention technique de lecture (19 décembre 2026) — hauteur, en part de la boîte de '
    'l''en-tête, entre sa ligne de base et le bas de sa boîte (les jambages) : la sous-bande '
    'relue commence à la ligne de base.')
 ) as v(code, valeur, fondement)
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, code, valid_from) do nothing;

commit;
