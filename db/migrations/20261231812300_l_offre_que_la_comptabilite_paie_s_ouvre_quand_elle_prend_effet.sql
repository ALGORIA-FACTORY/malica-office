-- L'offre que la comptabilité paie s'ouvre le jour où sa prise en charge prend effet.
--
-- Acceptée pendant l'essai ou une période payée, la prise en charge attend la frontière. Ce jour-là, le
-- client reçoit l'offre attribuée si elle est au-dessus de la sienne, comme lorsque l'effet est immédiat.
-- Une seule fonction pour les trois chemins : la réponse, le changement d'offre, le passage du robot.

begin;

create function facturation.acces_ouvrir_son_offre(p_acces uuid, p_le date)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  a       record;
  v_rendu text := coalesce(current_setting('request.jwt.claim.sub', true), '');
begin
  -- Une descente échue s'applique d'abord : le rang se compare à l'offre de ce jour.
  perform facturation.descentes_dues_appliquer(x.licence_id, p_le)
     from facturation.acces x where x.id = p_acces;
  select x.licence_id, x.offre_code, l.titulaire, f.offre_code as courante, f.effet_du
    into a
    from facturation.acces x
    join facturation.licences l on l.id = x.licence_id
    join facturation.forfait_courant_v f on f.licence_id = x.licence_id
   where x.id = p_acces;
  -- Au-dessous, la société garde son offre et paie la différence (`periodes_v`).
  if a.licence_id is null
     or (ref.offre_a(a.offre_code, p_le)).rang <= coalesce((ref.offre_a(a.courante, p_le)).rang, 0) then
    return;
  end if;
  perform facturation.descente_annuler_pour(a.licence_id, 'montee');
  -- Le robot n'a pas d'identité : le changement s'écrit au nom du titulaire, qui l'a accepté.
  if v_rendu = '' then
    perform set_config('request.jwt.claim.sub', a.titulaire::text, true);
  end if;
  perform facturation.forfait_poser(a.licence_id, a.offre_code, greatest(p_le, a.effet_du));
  perform set_config('request.jwt.claim.sub', v_rendu, true);
end
$function$;
revoke all on function facturation.acces_ouvrir_son_offre(uuid, date) from public, anon, authenticated;

create or replace function pg_temp.corriger(p_fonction regprocedure, variadic p_textes text[])
 returns void
 language plpgsql
as $f$
declare
  v_def text := pg_get_functiondef(p_fonction);
  i     integer;
begin
  for i in 1 .. array_length(p_textes, 1) by 2 loop
    if position(p_textes[i] in v_def) = 0 then
      raise exception '% n''a pas la forme attendue : %', p_fonction, left(p_textes[i], 60);
    end if;
    v_def := replace(v_def, p_textes[i], p_textes[i + 1]);
  end loop;
  execute v_def;
end $f$;

select pg_temp.corriger('facturation.acces_prendre_effet(date)',
$a$    update facturation.acces set statut = 'actif', effet_du = v_b where id = r.id;
$a$,
$b$    update facturation.acces set statut = 'actif', effet_du = v_b where id = r.id;
    perform facturation.acces_ouvrir_son_offre(r.id, v_b);
$b$);

select pg_temp.corriger('public.acces_repondre(uuid,boolean)',
$a$      -- la société garde le sien et paie la différence (`periodes_v`). Seul l'effet immédiat le fait.
      select f.offre_code into v_offre
        from facturation.forfait_courant_v f where f.licence_id = v_lic;
      v_rang_c := (ref.offre_a(v_offre, v_jour)).rang;
      v_rang_o := (ref.offre_a(v.offre_code, v_jour)).rang;
      if v_rang_o > coalesce(v_rang_c, 0) then
        perform public.forfait_changer(v.offre_code, v.tenant_id, v_jour);
      end if;
$a$,
$b$      -- la société garde le sien et paie la différence (`periodes_v`). À la frontière, le robot le fait.
      perform facturation.acces_ouvrir_son_offre(p_acces, v_jour);
$b$,
$a$  v_rang_c smallint;
  v_rang_o smallint;
  v_offre  text;
$a$, '');

select pg_temp.corriger('public.acces_changer_offre(uuid,text)',
$a$      select f.offre_code into v_forfait
        from facturation.forfait_courant_v f where f.licence_id = v.licence_id;
      if v_rang_o > coalesce((ref.offre_a(v_forfait, v_jour)).rang, 0) then
        perform facturation.forfait_poser(v.licence_id, v_grille.code, v_jour);
      end if;
$a$,
$b$      perform facturation.acces_ouvrir_son_offre(v_id, v_jour);
$b$);

commit;
