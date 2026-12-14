-- Les pages du cabinet suivent les droits du référentiel.
--
-- Constat (13 décembre 2026, refonte de l'espace comptabilité validée par le dirigeant) : la
-- coquille montrait chaque page à chaque membre. L'assistant voyait Pilotage, Plan comptable,
-- Lecteurs et Réglages, où toutes ses actions étaient refusées par les portes ; rien ne disait
-- qui pouvait quoi avant le refus.
--
-- La décision : quatre droits de PAGE, au référentiel comme les autres (`ref.droits`,
-- `ref.droits_des_roles`), datés. L'écran les lit par `acces.monAcces` (app.droits_dans) et ne
-- montre que ce qu'ils ouvrent ; une page ouverte sans le droit dit « hors de votre rôle ».
-- Les portes gardent leurs propres contrôles : un droit de page ne donne aucun geste.
--
--   cabinet.indicateurs   la page Indicateurs (charge et rendement du cabinet)
--   cabinet.parametrer    le plan comptable, les lecteurs, les réglages du cabinet
--   cabinet.equipe        l'équipe et ses rôles
--   cabinet.abonnements   les abonnements des clients et la facture Malica
--
-- Qui les tient au 13 décembre 2026 : le responsable (expert) tous ; le collaborateur les
-- indicateurs et le paramétrage ; l'assistant aucun. Une comptabilité interne (société) : le
-- dirigeant tous, le comptable interne les indicateurs et le paramétrage. Additif : des lignes
-- de référentiel, aucune donnée de tenant touchée.

insert into ref.droits (code, sort_order) values
  ('cabinet.indicateurs', 80),
  ('cabinet.parametrer',  90),
  ('cabinet.equipe',      100),
  ('cabinet.abonnements', 110);

insert into ref.droits_des_roles (org_kind, role, droit, valid_from) values
  ('cabinet', 'expert',        'cabinet.indicateurs', date '2026-12-13'),
  ('cabinet', 'expert',        'cabinet.parametrer',  date '2026-12-13'),
  ('cabinet', 'expert',        'cabinet.equipe',      date '2026-12-13'),
  ('cabinet', 'expert',        'cabinet.abonnements', date '2026-12-13'),
  ('cabinet', 'collaborateur', 'cabinet.indicateurs', date '2026-12-13'),
  ('cabinet', 'collaborateur', 'cabinet.parametrer',  date '2026-12-13'),
  ('pme',     'dirigeant',     'cabinet.indicateurs', date '2026-12-13'),
  ('pme',     'dirigeant',     'cabinet.parametrer',  date '2026-12-13'),
  ('pme',     'dirigeant',     'cabinet.equipe',      date '2026-12-13'),
  ('pme',     'dirigeant',     'cabinet.abonnements', date '2026-12-13'),
  ('pme',     'comptable',     'cabinet.indicateurs', date '2026-12-13'),
  ('pme',     'comptable',     'cabinet.parametrer',  date '2026-12-13');
