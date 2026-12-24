-- Le côté d'un avoir, d'un bon de livraison ou d'un bon de commande se dit à l'import
-- (24 décembre 2026).
--
-- POURQUOI. À l'import, « Achats » et « Ventes » proposent désormais leurs types précis :
-- facture, avoir, bon de livraison, bon de commande. Une facture porte son côté dans son type
-- (`facture_achat`, `facture_vente`) ; un avoir ou un bon est rangé des deux côtés
-- (`ref.document_types.dossier_si_vente`). Sans ce fait, « Ventes → Avoir » se rangeait aux achats.
--
-- LA RÈGLE est celle du type déclaré (décision du CEO, 23 décembre 2026) : le moteur lit d'abord
-- seul et, s'il prouve le côté, il fait foi ; sinon le côté déclaré sert ; la comptabilité garde
-- le dernier mot. Ce n'est donc PAS une précision (`sens`, `sens_propose`), qui l'emporterait
-- sur la lecture.
--
-- Additif : une colonne, une porte, et la colonne en fin de vue.

alter table capture.pieces
  add column if not exists cote_declare text
    check (cote_declare in ('facture_achat', 'facture_vente'));

comment on column capture.pieces.cote_declare is
  'Côté (achat ou vente) déclaré à l''import pour un type rangé des deux côtés. Jamais écrasé par une lecture.';

grant select (cote_declare) on capture.pieces to authenticated;
grant update (cote_declare) on capture.pieces to portier;

create or replace function public.capture_piece_declarer_le_cote(p_piece uuid, p_cote text)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  -- Le côté se déclare par l'auteur de la pièce, à son import : la même garde que le chemin.
  if not app.piece_modifiable(p_piece)
     or not exists (select 1 from capture.pieces p
                     where p.id = p_piece and p.created_by is not distinct from auth.uid()) then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  if p_cote is null or p_cote not in ('facture_achat', 'facture_vente') then
    raise exception '%', app.refus_avec_valeurs('refus.precision.sens_inconnu', 'sens', p_cote)
      using errcode = 'check_violation';
  end if;
  -- Une fois, et seulement pour le type déclaré qui se range selon le côté : un renvoi de la
  -- même capture n'écrase rien, une facture garde le côté de son type.
  update capture.pieces p
     set cote_declare = p_cote
    from ref.document_types d
   where p.id = p_piece and p.cote_declare is null
     and d.code = p.type_declare and d.dossier_si_vente is not null;
end
$function$;

comment on function public.capture_piece_declarer_le_cote(uuid, text) is
  'Inscrit, à l''import, le côté déclaré d''une pièce dont le type se range selon le côté.';

alter function public.capture_piece_declarer_le_cote(uuid, text) owner to portier;
revoke all on function public.capture_piece_declarer_le_cote(uuid, text) from public, anon;
grant execute on function public.capture_piece_declarer_le_cote(uuid, text) to authenticated;

create or replace view public.pieces_v with (security_invoker = true) as
select p.id, p.tenant_id, p.entity_id, p.vis, p.source, p.storage_path, p.sha256,
       p.page_count, p.status, p.idempotency_key, p.created_by, p.created_at,
       p.updated_at, p.content_type, p.document_kind, p.document_kind_statut,
       p.transmise_le,
       case when p.gardee_le is null then null
            else app.garde_en_vigueur(p.id, p.gardee_le) end as gardee_le,
       p.source_piece_id, p.archivee_le,
       (select r.remplacee_par from capture.remplacements r where r.piece_id = p.id) as remplacee_par,
       (select r.piece_id from capture.remplacements r where r.remplacee_par = p.id) as remplace,
       -- La photo qui fait foi : elle-même, ou la dernière de sa chaîne. Un lien
       -- vers une version précédente mène là en un geste, même au bout de A → B → C.
       case when exists (select 1 from capture.remplacements r where r.piece_id = p.id)
            then app.version_courante(p.id) else p.id end as version_courante,
       -- Le jour de réception, au fuseau du dossier.
       (p.created_at at time zone app.fuseau_defini(
          (select coalesce(o.fuseau, c.fuseau)
             from identity.organizations o
             left join ref.calendrier_juridiction c on c.jurisdiction = o.jurisdiction
            where o.id = p.tenant_id)))::date as recue_le,
       -- Le type déclaré à l'import (23 décembre 2026).
       p.type_declare,
       -- Le côté déclaré à l'import, pour un type rangé des deux côtés (24 décembre 2026).
       p.cote_declare
  from capture.pieces p;
