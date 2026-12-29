-- Une écriture ne se date pas en avance.
--
-- Constat du 28 décembre 2026 : une année mal tapée (2062, 9999) s'inscrivait sans un mot, et
-- l'écriture sortait du journal, de la TVA et de l'export du mois.
--
-- Une opération qui n'a pas eu lieu ne s'enregistre pas (NC 01, § 18 et § 29) : la date d'une
-- écriture inscrite va jusqu'au jour du dossier, dans son fuseau, sans jour d'avance. La règle est
-- posée une fois, au passage à « inscrite » : toutes les portes y passent. Une seule exception, la
-- contre-passation à la date de l'écriture qu'elle annule : une date déjà fausse doit pouvoir se
-- défaire. Les écritures en place ne bougent pas.
--
-- Le règlement suit le même jour : il admettait « demain » faute de lire le fuseau.

begin;

create function app.une_ecriture_ne_se_date_pas_en_avance() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'booked' and (tg_op = 'INSERT' or old.status <> 'booked')
     and new.date_ecriture > public.jour_du_dossier(new.tenant_id)
     and not exists (select 1 from socle.ecritures o
                      where o.id = new.reverses_id and o.date_ecriture = new.date_ecriture) then
    raise exception '%', app.refus_avec_valeurs('refus.ecriture.date_a_venir',
                                                'date', to_char(new.date_ecriture, 'DD/MM/YYYY'))
      using errcode = '22023', hint = 'ecriture.date_a_venir';
  end if;
  return new;
end
$$;
revoke all on function app.une_ecriture_ne_se_date_pas_en_avance() from public, anon, authenticated;

create trigger une_ecriture_ne_se_date_pas_en_avance
  before insert or update of status on socle.ecritures
  for each row execute function app.une_ecriture_ne_se_date_pas_en_avance();

create or replace function capture.un_reglement_dit_vrai()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ttc  bigint;
  v_paye bigint;
  v_avoirs bigint;
  v_retenue bigint;
  v_courante uuid;
  v_versions uuid[];
  v_devise text;
  v_autre_devise text;
  v_corrige capture.paiements;
begin
  -- Une annulation n'est pas un règlement : elle a ses propres gardes, et elle
  -- reste sur la pièce du règlement qu'elle annule.
  if new.annule_paiement_id is not null then
    return new;
  end if;

  -- La pièce appartient au dossier inscrit : la politique d'insertion vérifie
  -- le dossier, pas la pièce, et cette fonction lit (et éteint) au-delà de la
  -- RLS de l'appelant (revue Codex de #101).
  if not exists (select 1 from capture.pieces x
                  where x.id = new.piece_id and x.tenant_id = new.tenant_id) then
    raise exception 'piece introuvable ou non autorisee' using errcode = '42501';
  end if;

  v_courante := app.version_courante(new.piece_id);
  select array_agg(v) into v_versions from app.versions_de_la_piece(new.piece_id) v;

  -- Un règlement nouveau ne s'inscrit pas sur une version gelée : c'est la
  -- même facture, il va à sa version courante — avec son établissement et son
  -- côté. La file hors ligne peut porter un identifiant d'avant la reprise ;
  -- la refuser ferait perdre un règlement réel (« rien ne bloque »).
  if new.piece_id <> v_courante then
    select c.id, c.entity_id, c.vis into new.piece_id, new.entity_id, new.vis
      from capture.pieces c where c.id = v_courante;
  end if;

  -- Une seule inscription à la fois par pièce — toutes versions : deux appuis
  -- simultanés, sur l'ancienne et la nouvelle photo, ne passent pas tous deux
  -- la règle du dépassement.
  perform pg_advisory_xact_lock(hashtextextended(v_courante::text, 0));

  -- Les montants d'un règlement se comparent au total : même devise, mêmes décimales.
  v_devise := app.devise_de_la_piece(v_courante);

  if new.moyen_code = 'non_paye' then
    if exists (select 1 from capture.paiements p
                where p.piece_id = any (v_versions) and p.annule_paiement_id is null
                  and p.moyen_code <> 'non_paye'
                  and not exists (select 1 from capture.paiements a where a.annule_paiement_id = p.id)) then
      raise exception 'refus.paiement.deja_regle' using errcode = 'check_violation';
    end if;
    if exists (select 1 from capture.paiements p
                where p.piece_id = any (v_versions) and p.annule_paiement_id is null
                  and p.moyen_code = 'non_paye'
                  and not exists (select 1 from capture.paiements a where a.annule_paiement_id = p.id)) then
      raise exception 'refus.paiement.deja_non_paye' using errcode = 'check_violation';
    end if;
    new.montant_mineur := null;
    new.devise := v_devise;
    new.paye_le := null;
    return new;
  end if;

  -- Sans montant, la base le calcule : il est dans la devise de la pièce, quoi qu'en dise
  -- l'appelant. Avec un montant, la devise qu'il annonce dit ses décimales : une autre se refuse.
  if new.montant_mineur is null then
    new.devise := v_devise;
  elsif new.devise is distinct from v_devise then
    raise exception '%', app.refus_avec_valeurs('refus.paiement.autre_devise', 'devise', v_devise)
      using errcode = 'check_violation';
  end if;

  -- Le règlement que celui-ci remplace : `paiement_corriger` l'annule dans la même transaction,
  -- donc au même instant (`created_at` = now()).
  select p.* into v_corrige
    from capture.paiements a
    join ref.paiement_motifs_annulation m on m.id = a.annulation_motif_id and m.remplace
    join capture.paiements p on p.id = a.annule_paiement_id
   where a.piece_id = any (v_versions) and a.created_at = now()
   limit 1;

  -- Un règlement vivant dans une autre devise ne s'additionne pas : le reste dû est inconnu tant
  -- qu'il n'est pas corrigé. Sa correction, elle, passe toujours.
  if v_corrige.id is null then
    select p.devise into v_autre_devise
      from capture.paiements p
     where p.piece_id = any (v_versions) and p.annule_paiement_id is null
       and p.moyen_code <> 'non_paye' and p.devise <> v_devise
       and not exists (select 1 from capture.paiements a where a.annule_paiement_id = p.id)
     limit 1;
    if v_autre_devise is not null then
      raise exception '%', app.refus_avec_valeurs('refus.paiement.reglement_en_autre_devise', 'devise', v_autre_devise)
        using errcode = 'check_violation';
    end if;
  end if;

  -- Ce qui est dû, ce qui est DÉJÀ éteint et ce que les avoirs rattachés retranchent
  -- (`capture.solde_de_la_piece`, la source des écrans).
  select b.total_mineur, b.eteint_mineur, b.avoirs_mineur, b.retenue_mineur
    into v_ttc, v_paye, v_avoirs, v_retenue
    from capture.solde_de_la_piece(v_courante) b;

  if new.montant_mineur is null then
    if v_ttc is null then
      raise exception 'refus.paiement.montant_requis' using errcode = 'check_violation';
    end if;
    -- Le solde paie le NET : la retenue que la facture imprime et déduit
    -- reste au comptable, qui la qualifie au règlement. Ce qu'un règlement
    -- déjà qualifié en a éteint (sa dette éteinte au-delà de son montant) ne
    -- se retranche plus ; un acompte non qualifié laisse la retenue entière
    -- (revue Codex de #416 : 100,000 puis le solde rendait 377,000 au lieu de
    -- 362,720).
    new.montant_mineur := v_ttc - v_avoirs - v_paye - v_retenue;
    if new.montant_mineur <= 0 then
      raise exception 'refus.paiement.deja_solde' using errcode = 'check_violation';
    end if;
  end if;

  if new.montant_mineur <= 0 then
    raise exception 'refus.paiement.montant_positif' using errcode = 'check_violation';
  end if;

  -- Une correction qui n'augmente pas le règlement ne crée pas de dépassement : si le total a été
  -- relu plus bas depuis, la date ou le moyen se corrigent quand même.
  if v_ttc is not null and v_paye + new.montant_mineur > v_ttc - v_avoirs
     and not coalesce(v_corrige.devise = v_devise
                      and new.montant_mineur <= v_corrige.montant_mineur, false) then
    raise exception 'refus.paiement.depasse_le_total' using errcode = 'check_violation';
  end if;

  if new.paye_le is null then
    new.paye_le := public.jour_du_dossier(new.tenant_id);
  end if;
  if new.paye_le > public.jour_du_dossier(new.tenant_id) then
    raise exception 'refus.paiement.date_future' using errcode = 'check_violation';
  end if;

  if exists (select 1 from capture.paiements p
              where p.piece_id = any (v_versions) and p.annule_paiement_id is null
                and p.moyen_code = new.moyen_code
                and p.montant_mineur = new.montant_mineur
                and p.paye_le is not distinct from new.paye_le
                -- Deux virements du même montant se distinguent par leur référence.
                and nullif(btrim(p.reference), '') is not distinct from nullif(btrim(new.reference), '')
                and p.created_at > now() - interval '10 seconds'
                and not exists (select 1 from capture.paiements a where a.annule_paiement_id = p.id)) then
    raise exception 'refus.paiement.en_double' using errcode = 'check_violation';
  end if;

  return new;
end
$function$;


-- « Aujourd'hui » d'une contre-passation est le jour du dossier, comme la borne qui la juge.
create or replace function app.date_de_contre_passation(p_tenant uuid, p_date_origine date)
 RETURNS date
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when app.mois_tva_declare(p_tenant, p_date_origine) then public.jour_du_dossier(p_tenant)
    else p_date_origine
  end
$function$;

create or replace function app.contre_passation_du_confrere_au_jour()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.reverses_id is not null
     and auth.uid() is not null
     and app.ecriture_d_un_confrere(new.reverses_id) then
    new.date_ecriture := public.jour_du_dossier(new.tenant_id);
  end if;
  return new;
end
$function$;


commit;
