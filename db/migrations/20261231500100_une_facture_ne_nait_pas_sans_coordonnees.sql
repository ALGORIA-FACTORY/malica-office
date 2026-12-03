-- Une facture ne naît pas sans matricule fiscal ni adresse du client, par aucun chemin.
--
-- Défaut (revue du 24 novembre 2026, constats N1 / T7 / T9). Le paiement EN LIGNE exige les
-- coordonnées complètes du payeur : `public.paiement_cgv_accepter` refuse
-- `refus.facturation.coordonnees_incompletes` (20261231310000). Les chemins HORS LIGNE n'en
-- contrôlaient rien : `plateforme.demande_regler_hors_ligne` (20261231397800),
-- `plateforme.virement_encaisser` (20261231370000) et `plateforme.virement_constater`
-- (20261231397810) pouvaient faire naître une facture sans matricule ni adresse, par
-- `periode_ouvrir`, `facture_du_releve`, `facture_de_recharge`. Or une facture émise est figée : seul
-- un avoir la corrige (règle de facturation simple du 28 novembre 2026 : toute correction = avoir
-- manuel). Une pièce sans matricule ni adresse du client n'est pas une facture qu'on remet.
--
-- Ce que pose cette migration, au plus petit changement :
--   1. `facturation.coordonnees_completes(matricule, adresse)` : LA règle, écrite une fois. Le
--      paiement en ligne (`public.paiement_facture_a`, donc `paiement_cgv_accepter`) la lit ; la
--      naissance d'une facture la lit aussi. Aucune seconde copie du contrôle.
--   2. `facturation.une_facture_fige_son_client` (déclencheur d'insertion de TOUTE facture, là où elle
--      fige son client) refuse `refus.facturation.coordonnees_incompletes` quand le matricule ou
--      l'adresse figés sont vides. Un avoir (`avoir_de` non nul) n'est jamais refusé : il corrige une
--      facture déjà émise, dont le client est repris tel quel.
--
-- Ce que devient l'argent déjà reçu quand la facture ne peut pas naître (aucun changement de ces
-- portes : elles font déjà ce qu'il faut, la garde leur donne la cause) :
--   - règlement hors ligne d'une demande, relevé payé par un événement « payé » : l'argent est constaté
--     d'abord ; l'échec de la facture est attrapé par le déclencheur de l'événement, qui écrit
--     `facturation.a_regulariser_inscrire` (effet `periode` ou `releve`, clé
--     `refus.facturation.coordonnees_incompletes`). La tour le liste (famille `paiement_a_regulariser`,
--     porte `plateforme.paiement_reprendre`) et reprend une fois les coordonnées saisies ;
--   - virement `virement_encaisser` / `virement_constater` : rien n'est constaté avant la facture ;
--     le refus nomme la cause et défait tout le geste (ni virement, ni audit orphelin). Le virement
--     reçu à la banque se rejoue après saisie des coordonnées, et le relevé reste listé par la tour
--     (`releve_non_regle`, `releve_partiel`) d'ici là. Un virement PARTIEL, qui ne fait naître aucune
--     facture, se constate toujours.
--   - période réglée par le solde créditeur (`du_a_payer`, passage du jour) : l'argent reste au solde
--     du titulaire ; le passage attrape le refus et écrit le blocage nommé `passage_en_erreur`, rejoué
--     par le passage suivant une fois les coordonnées saisies.
--
-- Non touché, volontairement : le matricule reste facultatif à `create_organization` (choix R10,
-- décision du dirigeant) ; la garde ne porte que sur la naissance d'une facture.
-- Les factures déjà émises ne sont pas modifiées (le déclencheur ne joue qu'à l'insertion).
--
-- _Gardé par_ apps/api/src/facturation/la-facture-ne-nait-pas-sans-coordonnees.test.ts.

begin;

-- ---------------------------------------------------------------- 1. la règle, une fois
create function facturation.coordonnees_completes(p_matricule text, p_adresse text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select nullif(btrim(coalesce(p_matricule, '')), '') is not null
         and nullif(btrim(coalesce(p_adresse, '')), '') is not null
$$;
revoke all on function facturation.coordonnees_completes(text, text) from public, anon, authenticated;
comment on function facturation.coordonnees_completes(text, text) is
  'Le matricule fiscal et l''adresse du client sont-ils tous deux renseignés ? La seule règle, lue par '
  'le paiement en ligne (paiement_facture_a) et par la naissance d''une facture. 20261231500100.';

-- Le paiement en ligne lit la règle commune (dernier corps, 20261231340000 ; seul `complet` change).
CREATE OR REPLACE FUNCTION public.paiement_facture_a(p_paiement uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  p facturation.paiements_en_ligne;
  o identity.organizations;
begin
  select * into p from facturation.paiements_en_ligne where id = p_paiement;
  if p.id is null or not facturation.peut_payer(p.licence_id, p.payeur_tenant_id) then
    raise exception 'refus.introuvable.paiement' using errcode = '42501';
  end if;
  -- Le payeur : la comptabilité qui paie, sinon la société de la licence (celle que
  -- `factureDetail` imprime).
  select x.* into o from identity.organizations x
   where x.id = coalesce(p.payeur_tenant_id,
                         facturation.societe_facturee(p.licence_id));
  return jsonb_build_object(
    'tenant_id',   o.id,
    'nom',         o.name,
    'matricule',   o.legal_id,
    'adresse',     o.adresse,
    'juridiction', o.jurisdiction,
    'complet',     facturation.coordonnees_completes(o.legal_id, o.adresse));
end
$function$;

-- ---------------------------------------------------------------- 2. la naissance d'une facture
-- Reprise de 20261231340000 : le client se fige à l'insertion ; il doit être complet.
CREATE OR REPLACE FUNCTION facturation.une_facture_fige_son_client()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  o identity.organizations;
begin
  select x.* into o from identity.organizations x
   where x.id = coalesce(new.payeur_tenant_id, facturation.societe_facturee(new.licence_id));
  new.client_nom := coalesce(new.client_nom, o.name, new.destinataire_nom);
  new.client_adresse := coalesce(new.client_adresse, o.adresse);
  new.destinataire_legal_id := coalesce(new.destinataire_legal_id, o.legal_id);
  -- Une facture sans matricule ni adresse du client ne naît pas : seul un avoir pourrait la corriger.
  -- Un avoir corrige une facture déjà émise : son client est celui de l'origine, jamais refusé ici.
  if new.avoir_de is null
     and not facturation.coordonnees_completes(new.destinataire_legal_id, new.client_adresse) then
    raise exception 'refus.facturation.coordonnees_incompletes' using errcode = 'check_violation';
  end if;
  return new;
end
$function$;

commit;
