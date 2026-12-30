-- Le livre d'une banque ne montre que ce qui peut encore se rapprocher d'elle.
--
-- 1. Une écriture annulée, et celle qui l'annule, ne sont plus « déjà au journal » : elles sortent
--    du livre, et aucune ligne du relevé ne se lettre à elles. `app.ecriture_vivante` le dit déjà
--    partout ailleurs.
-- 2. Un compte 532 garde ses sous-comptes, mais pas ceux d'une autre banque du dossier : 5321,
--    ouvert à part, a son propre livre.

CREATE OR REPLACE FUNCTION public.banque_book_lignes(p_tenant uuid, p_prefix text, p_from date, p_to date)
 RETURNS TABLE(ecriture_id uuid, piece_id uuid, date_ecriture date, journal text, libelle text, montant numeric, reference text, lettree boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select e.id, e.piece_id, e.date_ecriture, e.journal, e.libelle,
         sum(l.debit - l.credit) as montant,
         -- La référence relevée sur le document — un numéro de facture d'abord —, ou rien.
         (select r.valeur
            from capture.extractions x
            cross join lateral jsonb_each_text(coalesce(x.payload -> 'references', '{}'::jsonb))
                 as r(cle, valeur)
           where x.piece_id = app.version_courante(e.piece_id) and x.contract = 'extract.v1'
             and length(btrim(r.valeur)) > 0
           order by x.created_at desc,
                    (r.cle ~* 'invoice|facture|numero|number') desc,
                    r.cle
           limit 1) as reference,
         exists (select 1 from banque.lettrage_etat t
                  where t.ecriture_id = e.id and t.active) as lettree
    from socle.ecritures e
    join socle.ecriture_lignes l on l.ecriture_id = e.id
   where e.tenant_id = p_tenant
     and app.ecriture_vivante(e.id)
     and e.date_ecriture between p_from and p_to
     and l.account_code like p_prefix || '%'
     -- Une autre banque du dossier, au numéro plus long, garde ses écritures pour elle.
     and not exists (select 1 from banque.comptes c
                      where c.tenant_id = p_tenant and c.account_code <> p_prefix
                        and c.account_code like p_prefix || '%'
                        and l.account_code like c.account_code || '%')
   group by e.id, e.piece_id, e.date_ecriture, e.journal, e.libelle
   order by e.date_ecriture, e.id
$function$;

CREATE OR REPLACE FUNCTION app.lettrage_consigner(p_tenant uuid, p_ligne uuid, p_ecriture uuid, p_score smallint, p_ecart_montant numeric, p_ecart_jours smallint, p_reference_exacte boolean, p_pack_version uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_seq integer;
  v_id uuid;
begin
  if not exists (select 1 from socle.ecritures e
                  where e.id = p_ecriture and e.tenant_id = p_tenant)
     or not app.ecriture_vivante(p_ecriture) then
    raise exception 'refus.banque.ecriture_non_lettrable'
      using errcode = 'check_violation';
  end if;
  if exists (select 1 from banque.lettrage_etat t
              where t.tenant_id = p_tenant and t.ecriture_id = p_ecriture and t.active) then
    raise exception 'refus.banque.ecriture_deja_lettree' using errcode = 'unique_violation';
  end if;

  select coalesce(max(seq), 0) + 1 into v_seq
    from banque.lettrages where ligne_id = p_ligne and ecriture_id = p_ecriture;

  insert into banque.lettrages (tenant_id, ligne_id, ecriture_id, action, seq, score,
                                ecart_montant, ecart_jours, reference_exacte,
                                pack_version_id, decided_by)
  values (p_tenant, p_ligne, p_ecriture, 'lettre', v_seq, coalesce(p_score, 0),
          coalesce(p_ecart_montant, 0), coalesce(p_ecart_jours, 0),
          coalesce(p_reference_exacte, false), p_pack_version, auth.uid())
  returning id into v_id;

  insert into banque.lettrage_etat (ligne_id, tenant_id, ecriture_id, active, score,
                                    ecart_montant, ecart_jours, reference_exacte,
                                    pack_version_id)
  values (p_ligne, p_tenant, p_ecriture, true, coalesce(p_score, 0),
          coalesce(p_ecart_montant, 0), coalesce(p_ecart_jours, 0),
          coalesce(p_reference_exacte, false), p_pack_version)
  on conflict (ligne_id, ecriture_id) do update
    set active = true,
        score = excluded.score,
        ecart_montant = excluded.ecart_montant,
        ecart_jours = excluded.ecart_jours,
        reference_exacte = excluded.reference_exacte,
        pack_version_id = excluded.pack_version_id,
        updated_at = now();

  update banque.releve_lignes
     set status = 'rapprochee', updated_at = now()
   where id = p_ligne;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, pack_version_id, payload)
  values (p_tenant, auth.uid(), 'banque.lettre', 'banque', 'lettrages', v_id,
          p_pack_version,
          jsonb_build_object('ligne_id', p_ligne, 'ecriture_id', p_ecriture,
                             'score', p_score, 'ecart_montant', p_ecart_montant,
                             'ecart_jours', p_ecart_jours, 'seq', v_seq));

  return jsonb_build_object('lettrage_id', v_id, 'seq', v_seq);
end $function$;
