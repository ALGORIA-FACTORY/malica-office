-- La lecture d'une pièce typée se corrige au crayon : un relevé bancaire, un procès-verbal, une
-- déclaration, un bail (24 décembre 2026).
--
-- Un relevé dont un solde manquait restait bloqué : la porte des précisions
-- (`capture_precision_persist`) ne connaît que les champs d'une facture. Une porte à part reçoit
-- les champs de la GRILLE de la pièce (`ref.grille_champs`) : aucun code de champ n'est écrit ici.
--
-- * Une correction est une précision (R7) : une entrée nouvelle, datée et signée, jamais une
--   modification de ce que le lecteur a inscrit. Son champ s'écrit `lu.<code>` pour l'en-tête,
--   `lu.<code>[<rang>]` pour une ligne.
-- * Une valeur effacée s'inscrit « ∅ » : la case se rend vide. Retirer une ligne, c'est effacer
--   toutes ses cases ; en ajouter une, c'est écrire au rang suivant.
-- * La base borne la saisie selon le type du champ ; elle ne juge aucune somme. Le relevé corrigé
--   est rejugé par le moteur déterministe du Socle (`rejugerLeReleve`).

create or replace function app.valeur_de_champ_corrigee(p_type text, p_domaine text, p_valeur text)
returns text
language plpgsql
stable
set search_path to ''
as $function$
declare
  v_texte text := btrim(regexp_replace(coalesce(p_valeur, ''), '\s+', ' ', 'g'));
begin
  if v_texte = '' then
    return '∅';
  end if;
  if p_type = 'montant' then
    -- En unités mineures de la devise, comme le lecteur les inscrit : l'API a déjà converti la
    -- saisie, et refusé celle qui dépassait la précision de la devise.
    if v_texte !~ '^-?[0-9]{1,15}$' then
      raise exception 'refus.precision.montant_illisible' using errcode = 'check_violation';
    end if;
    return v_texte;
  end if;
  if p_type = 'date' then
    begin
      if v_texte !~ '^\d{4}-\d{2}-\d{2}$' then
        raise exception 'forme';
      end if;
      return v_texte::date::text;
    exception when others then
      raise exception '%', app.refus_avec_valeurs('refus.precision.date_illisible', 'date', left(v_texte, 40))
        using errcode = 'check_violation';
    end;
  end if;
  -- Une valeur codée est un code de son domaine, quand le référentiel nomme ce domaine.
  if p_domaine is not null
     and exists (select 1 from ref.labels l where l.ns = p_domaine)
     and not exists (select 1 from ref.labels l where l.ns = p_domaine and l.key = v_texte) then
    raise exception '%', app.refus_avec_valeurs('refus.precision.champ', 'champ', left(v_texte, 40))
      using errcode = 'check_violation';
  end if;
  if length(v_texte) > 500 then
    raise exception '%', app.refus_avec_valeurs('refus.precision.libelle_trop_long', 'max', '500')
      using errcode = 'check_violation';
  end if;
  return v_texte;
end
$function$;

revoke all on function app.valeur_de_champ_corrigee(text, text, text) from public, anon;
grant execute on function app.valeur_de_champ_corrigee(text, text, text) to authenticated;

-- Le lot d'import des lignes d'un relevé lu : celui que l'API calcule (`lotEnUuid(lotDuReleveLu)`,
-- apps/api/src/depots/banque.ts), un UUID de forme 5 tiré du SHA-256 de « malica.banque.lot:releve_lu:<pièce> ».
create or replace function app.lot_du_releve_lu(p_piece uuid)
returns uuid
language sql
immutable
set search_path to ''
as $function$
  select (substr(h, 1, 8) || '-' || substr(h, 9, 4) || '-5' || substr(h, 14, 3) || '-a'
          || substr(h, 18, 3) || '-' || substr(h, 21, 12))::uuid
    from (select encode(sha256(convert_to('malica.banque.lot:releve_lu:' || p_piece::text, 'UTF8')),
                        'hex') as h) x
$function$;

revoke all on function app.lot_du_releve_lu(uuid) from public, anon;
grant execute on function app.lot_du_releve_lu(uuid) to authenticated, portier;

-- Le verrou qu'une correction de la lecture et l'import des lignes d'un même relevé prennent tous
-- deux : l'un attend que l'autre ait fini. Sous les politiques de l'appelant : qui ne voit pas la
-- pièce ne la verrouille pas.
create or replace function app.verrouiller_le_releve_lu(p_piece uuid)
returns void
language plpgsql
set search_path to ''
as $function$
begin
  if not exists (select 1 from capture.pieces p where p.id = p_piece) then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('malica.releve_lu:' || p_piece::text, 0));
end
$function$;

revoke all on function app.verrouiller_le_releve_lu(uuid) from public, anon;
grant execute on function app.verrouiller_le_releve_lu(uuid) to authenticated, portier;

-- Les lignes d'un relevé lu sont-elles déjà à la banque ? Lu hors des politiques de l'appelant : un
-- membre du cabinet qui ne voit pas les lignes de banque ne corrige pas pour autant un relevé
-- importé. La réponse ne sert qu'à la porte de correction (portier).
create or replace function app.releve_lu_importe(p_piece uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $function$
  select exists (select 1 from banque.releve_lignes l
                   join capture.pieces p on p.id = p_piece and p.tenant_id = l.tenant_id
                  where l.import_batch = app.lot_du_releve_lu(p_piece))
$function$;

revoke all on function app.releve_lu_importe(uuid) from public, anon, authenticated;
grant execute on function app.releve_lu_importe(uuid) to portier;

create or replace function public.capture_lecture_corriger(p_piece uuid, p_grille text, p_corrections jsonb)
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_tenant uuid;
  v_status text;
  v_type   text;
  v_grille uuid;
  v_n      integer := 0;
  v_id     uuid;
  c        record;
  g        record;
  v_champ  text;
  v_valeur text;
  v_champs jsonb := '[]'::jsonb;
begin
  -- La porte s'exécute sous les politiques de son appelant : qui ne voit pas la pièce ne la
  -- corrige pas, et ne sait pas qu'elle existe.
  select p.tenant_id, p.status, p.document_kind into v_tenant, v_status, v_type
    from capture.pieces p where p.id = p_piece;
  if v_tenant is null then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  if v_status not in ('capturee', 'lue', 'retournee') then
    raise exception 'refus.precision.engagee' using errcode = 'check_violation';
  end if;
  -- Un relevé dont les lignes sont à la banque ne se corrige plus : la banque tient ses lignes, et
  -- une ligne corrigée puis réimportée changerait de clé et s'ajouterait. Le verrou est celui de
  -- l'import (R6).
  perform app.verrouiller_le_releve_lu(p_piece);
  if app.releve_lu_importe(p_piece) then
    raise exception 'refus.precision.releve_importe' using errcode = 'check_violation';
  end if;
  if jsonb_typeof(p_corrections) is distinct from 'array'
     or jsonb_array_length(p_corrections) not between 1 and 500 then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;

  -- La grille est celle de la dernière lecture, ou l'une de celles du type de la pièce.
  select x.id into v_grille
    from ref.grilles x
    join ref.jurisdiction_packs jp on jp.id = x.pack_version_id
    join identity.organizations o on o.id = v_tenant and o.jurisdiction = jp.jurisdiction
   where x.code = p_grille
     and (x.document_type = v_type
          or exists (select 1 from ref.grille_ecran e
                      where e.pack_version_id = jp.id and e.grille_code = x.code
                        and e.type_au_crayon = v_type)
          or x.code = (select l.grille_code from capture.champs_lus l
                        where l.piece_id = p_piece
                        order by l.created_at desc, l.lecture_id limit 1))
   order by jp.effective_from desc
   limit 1;
  if v_grille is null then
    raise exception '%', app.refus_avec_valeurs('refus.precision.grille_non_proposee', 'grille', left(coalesce(p_grille, ''), 60))
      using errcode = 'check_violation';
  end if;

  for c in
    select x.champ, x.rang, x.valeur
      from jsonb_to_recordset(p_corrections) as x(champ text, rang integer, valeur text)
  loop
    select f.code, f.type, f.repetee, k.domaine into g
      from ref.grille_champs f
      left join ref.concepts k on k.id = f.concept_id
     where f.grille_id = v_grille and f.code = c.champ;
    if g.code is null or g.repetee is distinct from (c.rang is not null)
       or c.rang not between 0 and 9999 then
      raise exception '%', app.refus_avec_valeurs('refus.precision.champ', 'champ', left(coalesce(c.champ, ''), 60))
        using errcode = 'check_violation';
    end if;
    v_champ := 'lu.' || g.code || case when c.rang is null then '' else '[' || c.rang || ']' end;
    v_valeur := app.valeur_de_champ_corrigee(g.type, g.domaine, c.valeur);
    -- Redire ce que la personne a déjà dit n'écrit rien. Redire ce que le LECTEUR a lu s'écrit :
    -- c'est « C'est juste », et le relevé se rejuge sur cette parole.
    if app.precision_dite(p_piece, v_champ) is distinct from v_valeur then
      insert into capture.precisions (tenant_id, piece_id, champ, valeur)
      values (v_tenant, p_piece, v_champ, v_valeur)
      returning id into v_id;
      v_n := v_n + 1;
      v_champs := v_champs || to_jsonb(v_champ);
    end if;
  end loop;

  -- Le journal dit quels champs, jamais leurs valeurs : un numéro de compte n'y a pas sa place.
  if v_n > 0 then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                                 object_id, payload)
    values (v_tenant, auth.uid(), 'piece.lecture_corrigee', 'capture', 'precisions', v_id,
            jsonb_build_object('piece_id', p_piece, 'grille', p_grille, 'champs', v_champs));
  end if;
  return v_n;
end
$function$;

alter function public.capture_lecture_corriger(uuid, text, jsonb) owner to portier;
revoke all on function public.capture_lecture_corriger(uuid, text, jsonb) from public, anon;
grant execute on function public.capture_lecture_corriger(uuid, text, jsonb) to authenticated;

comment on function public.capture_lecture_corriger(uuid, text, jsonb) is
  'Corrige des champs de la grille d''une pièce typée : des précisions datées et signées, jamais une modification de la lecture.';

-- Un rôle que seule la revue de la comptabilité montre : le titulaire du compte. L'écran de la
-- société, qui rend les groupes de la vue tels quels, ne change pas.
alter table ref.grille_vue add column if not exists revue_seule boolean not null default false;
comment on column ref.grille_vue.revue_seule is
  'Vrai : le rôle ne se montre qu''à la revue de la comptabilité, jamais à l''écran de la société.';

insert into ref.grille_vue (pack_version_id, grille_code, section, groupe, role, champ_code, ordre,
                            fondement, statut, valid_from, revue_seule)
select v.pack_version_id, v.grille_code, 'resume', v.groupe, 'titulaire', f.code, 30,
       'Le titulaire du compte, relu par le comptable avant d''envoyer le relevé au rapprochement (maquette du 24 décembre 2026).',
       'defaut_a_valider', v.valid_from, true
  from ref.grille_vue v
  join ref.grilles g on g.pack_version_id = v.pack_version_id and g.code = v.grille_code
  join ref.grille_champs f on f.grille_id = g.id and f.code = 'compte_titulaire_nom'
 where v.grille_code = 'releve_bancaire' and v.section = 'resume' and v.role = 'banque'
   and not exists (select 1 from ref.grille_vue x
                    where x.pack_version_id = v.pack_version_id and x.grille_code = v.grille_code
                      and x.role = 'titulaire');
