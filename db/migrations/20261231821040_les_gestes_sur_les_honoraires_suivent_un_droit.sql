-- Les gestes sur les honoraires suivent un droit, en plus du dossier confié.
--
-- Avant : les onze portes qui écrivent le mandat, la note d'honoraires, l'encaissement et
-- l'avoir ne demandaient que le périmètre (`app.honoraires_au_perimetre`). Être affecté à un
-- dossier suffisait donc pour fixer ce que le cabinet facture au client, alors que la page
-- Honoraires se réserve au responsable.
--
-- Après : le périmètre ET un droit, lu dans le référentiel et réglé par le cabinet comme les
-- autres (`public.droit_regler`). Quatre droits, tous au responsable par défaut :
--   - honoraires.facturer  : préparer, corriger, retirer et émettre une note, dire le statut fiscal du client ; se délègue ;
--   - honoraires.encaisser : enregistrer un encaissement, un certificat de retenue ou un remboursement ; se délègue ;
--   - honoraires.mandat    : définir ou clore le mandat ; ne se délègue pas ;
--   - honoraires.avoir     : annuler une note émise ; ne se délègue pas.
-- La lecture ne change pas : elle suit le dossier confié.
--
-- Le contrôle tient dans une seule fonction, `app.honoraires_droit_requis`. Les portes la
-- reçoivent sur leur corps en vigueur, juste après leur contrôle du périmètre : rien d'autre
-- de leur corps n'est récrit ici, et une note hors du périmètre reste « introuvable ».

begin;

-- --- 1. Les droits ------------------------------------------------------------------------------

insert into ref.droits (code, sort_order, reglable) values
  ('honoraires.mandat',    130, false),
  ('honoraires.facturer',  140, true),
  ('honoraires.encaisser', 150, true),
  ('honoraires.avoir',     160, false);

insert into ref.droits_des_roles (org_kind, role, droit, valid_from) values
  ('cabinet', 'expert', 'honoraires.mandat',    date '2026-12-29'),
  ('cabinet', 'expert', 'honoraires.facturer',  date '2026-12-29'),
  ('cabinet', 'expert', 'honoraires.encaisser', date '2026-12-29'),
  ('cabinet', 'expert', 'honoraires.avoir',     date '2026-12-29');

-- --- 2. Le contrôle -----------------------------------------------------------------------------

create function app.honoraires_droit_requis(p_cabinet uuid, p_droit text)
returns void
language plpgsql
stable security definer
set search_path to ''
as $function$
begin
  if not app.a_le_droit(p_cabinet, p_droit) then
    raise exception 'refus.geste.non_permis' using errcode = '42501';
  end if;
end;
$function$;

comment on function app.honoraires_droit_requis(uuid, text) is
  'Refuse le geste si la personne ne tient pas ce droit sur les honoraires du cabinet. '
  'S''ajoute au périmètre (app.honoraires_au_perimetre), ne le remplace pas.';

revoke all on function app.honoraires_droit_requis(uuid, text) from public, anon, authenticated;

-- --- 3. Les onze portes -------------------------------------------------------------------------

do $poser$
declare
  v_porte  record;
  v_corps  text;
  v_apres  text;
  -- Le contrôle du périmètre, tel que chaque porte l'écrit : la condition, son refus, sa fin.
  v_garde  constant text :=
    '(not app\.honoraires_au_perimetre\((\w+(?:\.\w+)?), [^)]*\) then\s+raise exception [^;]+;\s+end if;)';
begin
  for v_porte in
    select * from (values
      ('public.honoraires_mandat_definir(uuid,uuid,text,text,integer,numeric,numeric,integer,text[])',
        'honoraires.mandat'),
      ('public.honoraires_mandat_clore(uuid)', 'honoraires.mandat'),
      ('public.honoraires_brouillon_creer(uuid,uuid,date,date,text,jsonb)', 'honoraires.facturer'),
      ('public.honoraires_brouillon_modifier(uuid,date,date,text,jsonb)', 'honoraires.facturer'),
      ('public.honoraires_brouillon_supprimer(uuid)', 'honoraires.facturer'),
      ('public.honoraires_facture_emettre(uuid)', 'honoraires.facturer'),
      ('public.honoraires_client_qualifier(uuid,uuid,text)', 'honoraires.facturer'),
      ('public.honoraires_encaisser(uuid,numeric,date,text,text,jsonb,text,date)', 'honoraires.encaisser'),
      ('public.honoraires_certificat_recevoir(uuid,text,date)', 'honoraires.encaisser'),
      ('public.honoraires_rendre(uuid,numeric,date,text,text)', 'honoraires.encaisser'),
      ('public.honoraires_avoir(uuid)', 'honoraires.avoir')
    ) as p(signature, droit)
  loop
    v_corps := pg_get_functiondef(v_porte.signature::regprocedure);
    if regexp_count(v_corps, v_garde) <> 1 then
      raise exception 'contrôle du périmètre introuvable dans %', v_porte.signature;
    end if;
    v_apres := regexp_replace(
      v_corps, v_garde,
      E'\\1\n  perform app.honoraires_droit_requis(\\2, ' || quote_literal(v_porte.droit) || ');');
    execute v_apres;
  end loop;
end;
$poser$;

commit;
