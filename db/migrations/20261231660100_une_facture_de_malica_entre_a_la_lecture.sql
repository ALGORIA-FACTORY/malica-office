-- Une facture de Malica entre à la lecture de la société qui la paie (6 décembre 2026).
--
-- Pour la société abonnée, la facture d'abonnement de Malica est une CHARGE : une facture
-- d'achat comme une autre. « Vos factures » (Réglages › Abonnement) l'envoie donc à la lecture
-- par le chemin ordinaire d'une pièce importée — la file de l'appareil, `capture.enregistrer`,
-- `/pieces/:id/contenu`, puis la destination et la lecture sur l'écran de capture. Aucun
-- second circuit : la lecture, le moteur déterministe et l'inscription sont ceux de toute pièce.
--
-- Ce qui manquait est une LECTURE, rendue par `public.mes_factures()` en plus de ses colonnes :
--
--   - `societe_id` : la société facturée (`facturation.societe_facturee`, la même règle que
--     l'émission), où la pièce doit entrer — nulle si l'appelant n'en est pas membre : il ne
--     pourrait pas y déposer, l'écran ne propose rien ;
--   - `cle_de_lecture` : la clé d'idempotence de la pièce que cette facture devient. Elle naît
--     ICI, une fois : l'écran la reprend telle quelle, et `capture_piece_register` rend la même
--     pièce à la même clé (`unique (tenant_id, idempotency_key)`) — la même facture envoyée deux
--     fois, de deux onglets ou après une réponse perdue, ne fait jamais deux pièces ;
--   - `piece_id` : la pièce déjà née de cette clé dans la société facturée, ou nulle. Elle dit
--     « Envoyée » à l'écran, depuis la base et non depuis la mémoire d'un onglet. Une pièce
--     archivée ou remplacée reste la sienne : la facture a bien été envoyée ;
--   - `offre_code` et `objet` : ce que la carte de la facture nomme en titre — l'offre (son
--     libellé vient du catalogue, dans la langue du lecteur), sinon la première ligne figée de
--     la facture. Rien n'est écrit dans l'écran.
--
-- Le reste est la définition de 20261023130000 : mêmes lignes, même ordre, mêmes droits. Le
-- type de retour change : la fonction se recrée.

begin;

drop function public.mes_factures();

create function public.mes_factures()
returns table (facture_id uuid, numero text, periode date, emise_le date, echeance_le date,
               montant_ttc numeric, reste_du numeric, devise text, etat text,
               societe_id uuid, cle_de_lecture text, piece_id uuid, offre_code text,
               objet text)
language sql
stable
security definer
set search_path = ''
as $$
  select f.id, f.numero, f.periode, f.emise_le, f.echeance_le,
         f.montant_ttc, e.reste_du, f.devise, e.etat,
         s.societe, k.cle, p.id, f.offre_code,
         (select l.libelle from facturation.facture_lignes l
           where l.facture_id = f.id order by l.ordinal limit 1)
    from facturation.factures f
    join facturation.encours_v e on e.facture_id = f.id
    cross join lateral (
      select case when x.id in (select app.member_orgs()) then x.id end as societe
        from (select facturation.societe_facturee(f.licence_id) as id) x
    ) s
    cross join lateral (select 'facture-malica:' || f.id::text as cle) k
    left join capture.pieces p on p.tenant_id = s.societe and p.idempotency_key = k.cle
   where f.payeur_type = 'titulaire'
     and f.licence_id in (select l.id from facturation.licences l where l.titulaire = auth.uid())
   order by f.periode desc, f.numero desc
$$;
revoke all on function public.mes_factures() from public, anon;
grant execute on function public.mes_factures() to authenticated;

commit;
