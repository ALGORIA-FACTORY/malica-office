-- Un paiement reçu ne se perd jamais, ni en silence : la table de ce qui reste à régulariser
-- (lot S0 de la règle simple de facturation ; audit des silences S01 à S04, état bloqué « paiement
-- constaté, effet non produit »).
--
-- Cause. Quand l'argent est reçu mais qu'un de ses effets échoue (la période ne s'ouvre pas, la
-- facture ne naît pas, le relevé ne se règle pas, le prestataire dit un autre montant), le seul
-- témoin est aujourd'hui une ligne de journal que rien ne lit : le client est débité, le service ne
-- change pas, personne ne le sait.
--
-- Ce que pose cette migration, sans toucher au cœur de la facturation (ni `paiement_inscrire`,
-- ni l'ouverture des périodes, qui appartiennent aux lots S1 et P1) :
--   1. `facturation.effets_a_regulariser` : le vocabulaire des effets qui peuvent échouer, et pour
--      chacun la porte de la tour qui le reprend. Une donnée, pas un texte codé en dur dans une vue ;
--   2. `facturation.paiements_a_regulariser` : une ligne par effet non produit d'un paiement reçu,
--      en AJOUT SEUL (R7) ;
--   3. `facturation.paiements_regularises` : la clôture d'une ligne, aussi en ajout seul. Une ligne
--      se ferme par un acte nommé (qui, quand, pourquoi, par quelle issue), jamais par une
--      réécriture : « ouverte » veut dire « sans clôture ».
-- Les fonctions (inscrire, clore) et la lecture de la tour viennent à la migration suivante.

begin;

-- ---------------------------------------------------------------- 1. les effets et leur porte
create table facturation.effets_a_regulariser (
  code  text primary key check (code ~ '^[a-z][a-z_]*$'),
  -- Le geste de la tour qui reprend cet effet (nom qualifié). Un effet sans porte n'existe pas :
  -- chaque état bloqué a un nom, une trace et une sortie.
  porte text not null check (btrim(porte) <> '')
);
alter table facturation.effets_a_regulariser enable row level security;
revoke all on facturation.effets_a_regulariser from public, anon, authenticated;
comment on table facturation.effets_a_regulariser is
  'Les effets d''un paiement reçu qui peuvent échouer, et la porte de la tour qui reprend chacun. Un nouvel effet s''ajoute par migration, avec sa porte.';

-- La porte est celle du lot S1 (`plateforme.paiement_reprendre`, `paiement_trancher_anomalie`) : elle
-- n'existe pas encore tant que S1 n'est pas intégré ; la tour la nomme déjà pour que l'état bloqué
-- ait sa sortie écrite dès la première ligne.
insert into facturation.effets_a_regulariser (code, porte) values
  ('periode',              'plateforme.paiement_reprendre'),
  ('releve',               'plateforme.paiement_reprendre'),
  ('recharge',             'plateforme.paiement_reprendre'),
  ('facture',              'plateforme.paiement_reprendre'),
  ('anomalie_prestataire', 'plateforme.paiement_trancher_anomalie');

-- ---------------------------------------------------------------- 2. les lignes à régulariser
create table facturation.paiements_a_regulariser (
  id          uuid primary key default gen_random_uuid(),
  paiement_id uuid not null references facturation.paiements_en_ligne (id),
  effet       text not null references facturation.effets_a_regulariser (code),
  -- La clé du refus (`refus.…`), SANS son argument : jamais un identifiant, un montant de tiers
  -- ni un texte d'exception brut dans cette table.
  cle         text not null check (btrim(cle) <> '' and position('?' in cle) = 0),
  detail      jsonb not null default '{}'::jsonb check (jsonb_typeof(detail) = 'object'),
  constate_le timestamptz not null default now()
);
create index paiements_a_regulariser_paiement_idx
  on facturation.paiements_a_regulariser (paiement_id, effet);
alter table facturation.paiements_a_regulariser enable row level security;
revoke all on facturation.paiements_a_regulariser from public, anon, authenticated;
create trigger paiements_a_regulariser_ne_se_reecrivent_pas
  before update or delete on facturation.paiements_a_regulariser
  for each row execute function app.deny_mutation();
comment on table facturation.paiements_a_regulariser is
  'Un paiement reçu dont un effet n''a pas été produit (période, facture, relevé, recharge, anomalie du prestataire). Ajout seul ; ouverte = sans ligne dans paiements_regularises.';

-- ---------------------------------------------------------------- 3. la clôture
create table facturation.paiements_regularises (
  a_regulariser_id uuid primary key references facturation.paiements_a_regulariser (id),
  -- « repris » : l'effet a été produit ; « rembourse » : l'argent a été rendu (porte de la tour).
  -- Aucune issue « sans suite » : un paiement reçu se reprend ou se rend, il ne s'oublie pas.
  issue            text not null check (issue in ('repris', 'rembourse')),
  motif            text not null check (btrim(motif) <> ''),
  regularise_par   uuid not null,
  regularise_le    timestamptz not null default now()
);
alter table facturation.paiements_regularises enable row level security;
revoke all on facturation.paiements_regularises from public, anon, authenticated;
create trigger paiements_regularises_ne_se_reecrivent_pas
  before update or delete on facturation.paiements_regularises
  for each row execute function app.deny_mutation();
comment on table facturation.paiements_regularises is
  'La clôture d''une ligne à régulariser : qui, quand, pourquoi, par quelle issue. Ajout seul.';

commit;
