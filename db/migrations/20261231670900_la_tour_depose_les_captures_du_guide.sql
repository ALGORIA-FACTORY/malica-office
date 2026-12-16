-- La tour dépose les captures du guide d'un logiciel comptable (16 décembre 2026).
--
-- Constat : le pas-à-pas d'export vers Odoo affiche ses étapes en images, lues sous
-- `<STOCKAGE_RACINE>/guides/<logiciel>/<image>`. Ces captures ne vont pas dans le dépôt, qui est
-- public : elles se déposaient à la main sur le serveur, et le pilote ne les a jamais reçues. Le
-- guide restait en texte seul.
--
-- Décision : un opérateur de la tour les dépose depuis la tour (`PUT /guides/:logiciel/:image`).
-- Cette porte dit si l'appelant le peut, et inscrit chaque dépôt au journal de la plateforme,
-- avec l'empreinte du fichier écrit. Les octets ne passent pas par la base.

begin;

create function plateforme.capture_du_guide_deposer(
  p_logiciel text, p_image text, p_empreinte text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_operateur text;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if p_image is null or p_image !~ '^[a-z0-9][a-z0-9-]{0,39}\.(jpg|png|webp)$'
     or (p_empreinte is not null and p_empreinte !~ '^[0-9a-f]{64}$') then
    raise exception 'refus.saisie.mal_formee' using errcode = '22023';
  end if;
  if not exists (select 1 from ref.logiciels_comptables l where l.code = p_logiciel) then
    raise exception 'refus.introuvable' using errcode = 'no_data_found';
  end if;
  -- Appelée deux fois : sans empreinte, pour savoir si l'appelant peut déposer, avant d'écrire ;
  -- avec, une fois le fichier en place. Seul le second appel laisse une trace.
  if p_empreinte is null then
    return;
  end if;
  select coalesce(u.email::text, auth.uid()::text) into v_operateur
    from auth.users u where u.id = auth.uid();
  insert into audit.journal_plateforme (acte, utilisateur_poste, detail)
  values ('guide.capture_deposee', coalesce(v_operateur, 'inconnu'),
          jsonb_build_object('logiciel', p_logiciel, 'image', p_image,
                             'empreinte', p_empreinte, 'operateur', auth.uid()));
end
$$;

comment on function plateforme.capture_du_guide_deposer(text, text, text) is
  'Dit si un opérateur de la tour peut déposer une capture du guide d''un logiciel comptable '
  '(sans empreinte), et inscrit le dépôt au journal de la plateforme (avec l''empreinte).';

revoke all on function plateforme.capture_du_guide_deposer(text, text, text) from public, anon;
grant execute on function plateforme.capture_du_guide_deposer(text, text, text) to authenticated;

commit;
