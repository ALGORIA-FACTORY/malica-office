-- Une demande de suppression dit pourquoi (recette v29, LEC-15).
--
-- Le cabinet conserve ce qu'il reçoit : la demande l'engage à répondre, et il ne peut répondre à
-- une demande dont il ne lit pas la raison. L'écran pose déjà la question avant d'envoyer ; il
-- manquait le motif, saisi avant l'envoi, transmis et conservé.
--
--   * `piece_demander(p_piece, p_objet, p_motif default null)` : le motif est inscrit comme `note`
--     du fait `demandee` — la colonne qui porte déjà le motif d'une réponse, bornée par la même
--     contrainte (`demandes_note_bornee`). Rien ne change de forme : l'état des demandes
--     (`app.etat_des_demandes`) et l'histoire (`demandes_sur_piece_v`) le rendent déjà ;
--   * `app.motif_d_une_demande(objet, motif)` : UNE règle — trim (espaces, tabulations, retours
--     à la ligne), vide devient null ; EXIGÉ pour
--     une suppression, facultatif pour un rappel ; borné par `app.motif_longueur_max()`, la valeur
--     que lisent déjà la contrainte et l'écran. Aucune longueur ne vit hors de la base ;
--   * la règle est appelée APRÈS les contrôles d'accès, d'étape et de règlement, juste avant
--     d'écrire : qui n'a pas le droit de demander apprend qu'il ne l'a pas, et rien sur la forme
--     attendue du motif ;
--   * un rappel garde son appel à deux arguments (le motif a une valeur par défaut) ; une
--     suppression, elle, ne part plus sans motif. Une demande déjà inscrite ne se réécrit pas :
--     la première garde son motif (R7).
--
-- Le motif n'entre pas dans la notification (R7 interdit de l'effacer) : le cabinet le lit sur la
-- demande, là où l'accès à la pièce le garde.
--
-- Corps de `piece_demander` repris tel qu'en base (20261226150000, porte du moteur pour les
-- notifications) ; seuls le paramètre, l'appel à la règle et la colonne `note` s'y ajoutent.
--
-- _Gardé par_ apps/api/src/une-suppression-demandee-dit-pourquoi.test.ts.

begin;

create or replace function app.motif_d_une_demande(p_objet text, p_motif text)
returns text
language plpgsql
immutable
set search_path to ''
as $$
declare
  -- `btrim` seul n'ôte que les espaces : un motif fait de retours à la ligne ou de tabulations
  -- passerait pour écrit.
  v_motif text := nullif(btrim(p_motif, E' \t\r\n'), '');
begin
  if p_objet = 'suppression' and v_motif is null then
    raise exception 'refus.demande.motif_requis' using errcode = 'check_violation';
  end if;
  if length(v_motif) > app.motif_longueur_max() then
    raise exception 'refus.piece.motif_trop_long' using errcode = 'check_violation';
  end if;
  return v_motif;
end
$$;
revoke all on function app.motif_d_une_demande(text, text) from public, anon, authenticated;

-- Une seule porte : l'ancienne signature disparaît, sans quoi un appel à deux arguments serait
-- ambigu entre les deux.
drop function public.piece_demander(uuid, text);

create function public.piece_demander(p_piece uuid, p_objet text, p_motif text default null)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant uuid;
  v_vis app.vis_t;
  v_status text;
  v_auteur uuid;
  v_etape text;
  v_dernier text;
  v_motif text;
begin
  select tenant_id, vis, status, created_by into v_tenant, v_vis, v_status, v_auteur
    from capture.pieces where id = p_piece for update;
  if v_tenant is null or v_tenant not in (select app.member_orgs())
     or not app.piece_lisible(p_piece) then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;

  if app.a_le_droit(v_tenant, 'envoi.cabinet') then
    v_etape := 'cabinet';
    -- Une pièce qu'on n'a pas envoyée se reprend sans demander.
    if v_vis <> 'partage'::app.vis_t then
      raise exception 'refus.piece.non_partagee'
        using errcode = 'check_violation';
    end if;
  elsif app.a_le_droit(v_tenant, 'envoi.proprietaire') and v_auteur = auth.uid() then
    v_etape := 'proprietaire';
    -- Dans la société, il ne demande que ce qui est parti chez le propriétaire.
    if v_vis = 'personnel'::app.vis_t
       or (v_vis = 'entite'::app.vis_t
           and (select fait from app.dernier_fait_du_circuit(p_piece)) is distinct from 'envoyee') then
      raise exception 'refus.piece.non_partagee'
        using errcode = 'check_violation';
    end if;
  else
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;

  -- Prise en charge, elle se demande : le comptable qui accorde contre-passe.
  -- Un règlement inscrit, lui, engage un paiement réel : il s'annule d'abord.
  if exists (select 1 from socle.ecritures e
              where e.piece_id in (select app.versions_de_la_piece(p_piece))
                and e.nature <> 'piece'
                and e.status = 'booked'
                and app.ecriture_vivante(e.id)) then
    raise exception '%', case when p_objet = 'rappel' then 'refus.rappel.inscrite'
                              else 'refus.suppression.inscrite' end
      using errcode = 'check_violation';
  end if;

  -- Le droit de demander est établi : le motif se nettoie et se borne, avant toute écriture.
  v_motif := app.motif_d_une_demande(p_objet, p_motif);

  select d.fait into v_dernier from app.derniere_demande(p_piece, p_objet, v_etape) d;
  if v_dernier = 'demandee' then
    return jsonb_build_object('piece_id', p_piece, 'objet', p_objet, 'deja', true,
                              'etape', v_etape);
  end if;

  insert into collab.demandes_sur_piece (tenant_id, piece_id, objet, fait, note, auteur, etape)
  values (v_tenant, p_piece, p_objet, 'demandee', v_motif, auth.uid(), v_etape);

  if v_etape = 'cabinet' then
    perform notif.emettre(v_tenant, 'piece.demande', jsonb_build_object('piece_id', p_piece, 'objet', p_objet));
  else
    perform app.notifier_les_receveurs(v_tenant, 'piece.demande',
                                       jsonb_build_object('piece_id', p_piece, 'objet', p_objet,
                                                          'chez', 'proprietaire'));
  end if;

  return jsonb_build_object('piece_id', p_piece, 'objet', p_objet, 'deja', false,
                            'etape', v_etape);
end
$function$;

revoke all on function public.piece_demander(uuid, text, text) from public, anon;
grant execute on function public.piece_demander(uuid, text, text) to authenticated;

commit;
