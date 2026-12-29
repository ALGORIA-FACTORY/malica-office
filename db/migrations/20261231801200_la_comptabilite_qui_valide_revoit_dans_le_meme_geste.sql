-- Une écriture que la comptabilité valide est revue dans le même geste.
--
-- Constat du 28 décembre 2026 : « Valider » inscrivait l'écriture proposée sans poser sa revue ;
-- la colonne de validation de l'export restait vide, comme si personne ne l'avait relue. Le geste
-- pose désormais la revue (`office.valider`, par `public.socle_ecriture_review`).
--
-- Le cabinet peut demander un second regard au-delà d'un montant : au-dessus, celui qui inscrit ne
-- se revoit pas. La règle vivait dans `socle.assert_bookable`, où elle refuse ; elle a maintenant
-- son nom, pour que le geste la lise avant d'agir et laisse la revue à une autre personne.
-- Les écritures déjà validées restent sans date : elle ne s'invente pas.

begin;

create function app.second_regard_requis(p_ecriture uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  -- Le mandat ne rend pas le double regard obligatoire : le cabinet le décide
  -- (`collab.reglages_cabinet.double_validation_au_dela`). NULL, ou aucun réglage, signifie
  -- jamais ; zéro couvre tout montant positif. Tous les mandats actifs comptent : un autre cabinet
  -- ne contourne pas le seuil d'un cabinet déjà engagé sur ce dossier.
  -- Qui ne lit pas ce dossier n'a pas de réponse : nulle, elle ne dispense jamais du second regard.
  select case when app.chaine_ouverte(d.tenant_id, null) then exists (
    select 1
      from socle.ecritures x
      join identity.organizations o on o.id = x.tenant_id and o.validation_mode = 'mandate'
      join identity.engagements e on e.pme_org_id = x.tenant_id and e.status = 'actif'
      join collab.reglages_cabinet r on r.tenant_id = e.cabinet_org_id
     where x.id = p_ecriture
       and r.double_validation_au_dela is not null
       and (select coalesce(sum(l.debit), 0)
              from socle.ecriture_lignes l where l.ecriture_id = x.id)
           > r.double_validation_au_dela) end
    from socle.ecritures d where d.id = p_ecriture
$$;
comment on function app.second_regard_requis(uuid) is
  'Le cabinet demande une seconde personne pour revoir cette écriture : son montant dépasse le '
  'seuil qu''il a réglé.';
revoke all on function app.second_regard_requis(uuid) from public, anon;
grant execute on function app.second_regard_requis(uuid) to authenticated;

create or replace function socle.assert_bookable()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'socle', 'identity', 'capture', 'ref', 'app', 'pg_catalog'
AS $function$
declare
  v_debit  numeric(38,3);
  v_credit numeric(38,3);
  v_count  integer;
  v_mode   app.validation_mode_t;
  v_kind   text;
  v_statut text;
  v_porte  boolean;
begin
  if new.status = 'booked' and (old.status is distinct from 'booked') then
    select count(*), coalesce(sum(l.debit),0), coalesce(sum(l.credit),0)
      into v_count, v_debit, v_credit
      from socle.ecriture_lignes l where l.ecriture_id = new.id;

    if v_count = 0 then
      raise exception 'refus.ecriture.sans_ligne'
        using errcode = 'check_violation';
    end if;
    if v_debit <> v_credit then
      raise exception '%', app.refus_avec_valeurs('refus.ecriture.desequilibree', 'debit', (v_debit)::text, 'credit', (v_credit)::text)
        using errcode = 'check_violation';
    end if;

    /*
     * Ce qui a été photographié doit être un document qui admet une écriture, et
     * son type doit être ÉTABLI — par le cabinet qui valide ou force
     * (`piece_type_etabli_par_le_cabinet`), ou par la personne qui l'a
     * précisé (`capture_precision_persist`).
     *
     * Une écriture sans pièce reste possible — une écriture d'à-nouveaux, une
     * régularisation. C'est le rattachement à une pièce qui est contrôlé, pas
     * son existence.
     *
     * Une photo reprise : c'est la version courante qui dit le type (un
     * règlement saisi sur l'ancienne garde son écriture sur l'ancienne).
     */
    if new.piece_id is not null then
      select p.document_kind, p.document_kind_statut
        into v_kind, v_statut
        from capture.pieces p where p.id = app.version_courante(new.piece_id);

      if v_statut is distinct from 'confirme' then
        raise exception 'refus.inscription.type_inconnu'
          using errcode = 'check_violation';
      end if;

      /*
       * Une écriture proposée (facture, avoir : `issue = 'proposee'`), ou une écriture
       * libre sur une pièce sans proposition (`issue = 'libre'`), dans le seul
       * journal que le référentiel lui donne (`journal_libre`).
       */
      select t.issue = 'proposee' or (t.issue = 'libre' and new.journal = t.journal_libre)
        into v_porte
        from ref.document_types t where t.code = v_kind;

      if coalesce(v_porte, false) = false then
        raise exception 'refus.inscription.type_sans_ecriture'
          using errcode = 'check_violation';
      end if;
    end if;

    select o.validation_mode into v_mode
      from identity.organizations o where o.id = new.tenant_id;
    new.booked_autonome := (v_mode = 'autonome');
  end if;

  if new.review_outcome = 'valide' and new.reviewed_by = new.booked_by
     and app.second_regard_requis(new.id) is not false then
    raise exception 'chk_ecr_4eyes : le seuil du cabinet exige un superviseur distinct de celui qui a comptabilise'
      using errcode = 'check_violation';
  end if;

  return new;
end
$function$;


commit;
