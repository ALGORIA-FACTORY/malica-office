-- Le compte des pièces d'un client suit ce que la file montre (29 décembre 2026).
--
-- Constat : un dépôt de la comptabilité dont le fichier n'est pas encore enregistré n'est ni dans
-- la file, ni dans la bibliothèque, ni chez le client ; `cabinet_stats_v` le comptait encore, à la
-- personne qui le dépose. Le chiffre et la liste ne disaient pas la même chose.
--
-- Ce que ce fichier pose : la vue écarte ces dépôts comme le font les listes. La visibilité se
-- regarde d'abord : seule une pièce restée à son auteur paie l'appel de la fonction.

begin;

create or replace view public.cabinet_stats_v with (security_invoker = true) as
select p.tenant_id,
       count(*) as pieces,
       count(*) filter (where p.status = 'capturee') as capturees,
       count(*) filter (where p.status = 'lue') as lues,
       count(*) filter (where p.status = 'proposee') as proposees,
       count(*) filter (where p.status = 'comptabilisee') as comptabilisees,
       count(*) filter (where p.status = 'supervisee') as supervisees,
       count(*) filter (where p.status = 'retournee') as retournees,
       coalesce(avg(extract(epoch from p.updated_at - p.created_at) / 3600.0)
                  filter (where p.status in ('comptabilisee', 'supervisee')), 0::numeric) as heures_moyennes,
       max(p.created_at) as derniere_piece
  from capture.pieces p
 where not exists (select 1 from capture.remplacements r where r.piece_id = p.id)
   and p.archivee_le is null
   and not (case when p.vis = 'personnel'::app.vis_t
                 then app.depot_sans_fichier(p.id) else false end)
 group by p.tenant_id;

commit;
