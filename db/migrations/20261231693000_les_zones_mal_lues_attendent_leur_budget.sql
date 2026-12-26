-- Les zones que ni l'OCR ni sa relecture n'ont su lire : prêtes, éteintes, un seul geste à la tour
-- (26 décembre 2026).
--
-- Jusqu'ici chaque cabinet devait activer `lecture.zones_ia`. L'interrupteur devient le budget de la
-- chaîne des zones (`plateforme.reglages_zones`) : le défaut du pack passe à « active », et les
-- maillons en vigueur reçoivent un plafond de 0 $. À 0 $ un maillon est épuisé : rien ne part, rien
-- ne se dépense. ALLUMER : la tour pose un plafond (`plateforme.zones_regler`), sans livraison.
-- Le plafond d'avant est rappelé dans le motif.
--
-- UNE DÉCISION HUMAINE L'EMPORTE : si un cabinet a déjà activé ces zones, sa dépense est acceptée.
-- Rien ne change alors, ni son budget, ni le défaut des autres.

do $$
begin
  -- En vigueur au jour de cette migration, ou programmée après : une coupure à venir ne vaut pas
  -- encore, une activation à venir est déjà choisie. Le jour est ÉCRIT, jamais lu à l'horloge : la
  -- réponse décide d'une ligne du référentiel, qui doit être la même quel que soit le jour où l'on
  -- joue ceci (R11).
  if exists (
    select 1
      from (select distinct on (r.tenant_id, r.portee, r.portee_id, greatest(r.valid_from, date '2026-12-26'))
                   r.valeur
              from parametrage.reglages_comptables r
             where r.code = 'lecture.zones_ia'
             order by r.tenant_id, r.portee, r.portee_id, greatest(r.valid_from, date '2026-12-26'),
                      r.valid_from desc, r.decide_le desc) d
     where d.valeur = 'active') then
    raise notice 'zones par IA : un cabinet les a activées, le défaut et les plafonds restent';
    return;
  end if;

  insert into plateforme.reglages_zones (rang, fournisseur, modele, periode, plafond_usd, motif)
  select z.rang, z.fournisseur, z.modele, z.periode, 0,
         format('Éteint à la livraison, en attente d''un budget. Plafond d''avant : %s $ par %s.',
                trim_scale(z.plafond_usd), z.periode)
    from (select distinct on (r.rang) r.*
            from plateforme.reglages_zones r
           order by r.rang, r.decide_le desc, r.id desc) z
   where z.plafond_usd > 0;

  update ref.socle_params s
     set value_text = 'active',
         legal_reference = 'Défaut livré par Malica (pas une règle fiscale). Les cellules que ni '
           'la page ni le second lecteur n''ont su lire sont découpées seules et lues par le '
           'modèle de vision de la chaîne, dans le budget que la tour lui donne ; la lecture n''est '
           'retenue que si le calcul de la pièce la prouve. Les découpes partent chez le '
           'fournisseur du modèle : un cabinet peut couper ce réglage.'
    from ref.jurisdiction_packs p
   where p.id = s.pack_version_id
     and p.jurisdiction = 'TN'
     and s.code = 'lecture.zones_ia';
end $$;
