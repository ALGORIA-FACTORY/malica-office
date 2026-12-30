-- Un contrôle juge sur tous les faits de la société, pas sur ceux que la personne lit.
--
--   - Le rang d'une réponse sur une charge suit toutes les réponses, lisibles ou non.
--   - Un règlement retrouvé sur le relevé ne s'annule pas tant que le rapprochement tient, sauf par
--     qui tient la banque : les deux se défont alors ensemble.
--   - Une écriture du registre des biens s'annule avec son constat, jamais seule.
-- Chaque fait se lit par une fonction interne, qui rend un nombre ou un oui, et qu'aucune session de
-- personne n'appelle. Les politiques de lecture ne changent pas.

begin;

create function app.rang_de_la_reponse(p_tenant uuid, p_period text, p_famille text)
returns integer
language sql
stable security definer
set search_path to ''
as $function$
  select coalesce(max(q.seq), 0) + 1
    from collab.charge_questions q
   where q.tenant_id = p_tenant and q.period = p_period and q.famille_code = p_famille
$function$;

comment on function app.rang_de_la_reponse(uuid, text, text) is
  'Le rang de la prochaine réponse sur une charge, parmi toutes celles de la société. Interne.';

create function app.ecriture_rapprochee(p_ecriture uuid)
returns boolean
language sql
stable security definer
set search_path to ''
as $function$
  select exists (select 1 from banque.lettrage_etat t
                  where t.ecriture_id = p_ecriture and t.active)
$function$;

comment on function app.ecriture_rapprochee(uuid) is
  'Une ligne du relevé de la banque porte cette écriture. Interne.';

create function app.ecriture_du_registre_des_biens(p_ecriture uuid)
returns boolean
language sql
stable security definer
set search_path to ''
as $function$
  select exists (select 1 from public.immo_dotations_v d where d.ecriture_id = p_ecriture)
      or exists (select 1 from public.immo_depreciations_v x where x.ecriture_id = p_ecriture)
      or exists (select 1 from public.immo_cessions_v c
                  where p_ecriture in (c.ecriture_id, c.ecriture_prix_id))
$function$;

comment on function app.ecriture_du_registre_des_biens(uuid) is
  'Un constat du registre des immobilisations porte cette écriture. Interne.';

revoke all on function app.rang_de_la_reponse(uuid, text, text),
                       app.ecriture_rapprochee(uuid),
                       app.ecriture_du_registre_des_biens(uuid)
  from public, anon, authenticated;
grant execute on function app.rang_de_la_reponse(uuid, text, text),
                          app.ecriture_rapprochee(uuid),
                          app.ecriture_du_registre_des_biens(uuid)
  to portier;

do $portes$
declare
  v_porte text;
  v_avant text;
  v_apres text;
  v_corps text;
begin
  for v_porte, v_avant, v_apres in values
    ('public.charge_question_answer(uuid,text,text,numeric,numeric,numeric,text,uuid,text)',
     $a$  select coalesce(max(seq), 0) + 1 into v_seq
    from collab.charge_questions
   where tenant_id = p_tenant and period = p_period and famille_code = p_famille;$a$,
     $b$  v_seq := app.rang_de_la_reponse(p_tenant, p_period, p_famille);$b$),
    ('app.annulation_contre_passe_le_reglement()',
     $a$   if exists (select 1 from banque.lettrage_etat t
               where t.ecriture_id = v_original.id and t.active)
      and exists$a$,
     $b$   if app.ecriture_rapprochee(v_original.id)
      and exists$b$),
    ('app.une_ecriture_annulee_rend_sa_ligne()',
     $a$  end loop;
  return null;$a$,
     $b$  end loop;
  -- La ligne tient encore : la personne n'a pas la banque. L'écriture ne s'annule pas sans elle.
  if app.ecriture_rapprochee(new.reverses_id) then
    raise exception 'refus.paiement.passe_en_banque' using errcode = 'check_violation';
  end if;
  return null;$b$),
    ('public.socle_ecriture_contre_passer(uuid,uuid)',
     $a$  if exists (select 1 from public.immo_dotations_v d where d.ecriture_id = p_ecriture)
     or exists (select 1 from public.immo_depreciations_v x where x.ecriture_id = p_ecriture)
     or exists (select 1 from public.immo_cessions_v c
                 where p_ecriture in (c.ecriture_id, c.ecriture_prix_id)) then$a$,
     $b$  if app.ecriture_du_registre_des_biens(p_ecriture) then$b$)
  loop
    v_corps := pg_get_functiondef(v_porte::regprocedure);
    if (length(v_corps) - length(replace(v_corps, v_avant, ''))) <> length(v_avant) then
      raise exception 'contrôle introuvable dans %', v_porte;
    end if;
    execute replace(v_corps, v_avant, v_apres);
  end loop;
end;
$portes$;

commit;
