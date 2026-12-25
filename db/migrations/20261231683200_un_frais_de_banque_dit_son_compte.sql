-- Un frais de banque dit son compte, selon ce que son libellé désigne (25 décembre 2026).
--
-- NC 01 range les frais de banque par nature : effets, émission d'emprunts, titres, location de
-- coffres, et le reste. Le relevé le dit souvent (« COMMISSION SUR EFFETS »). Un motif de
-- `ref.libelles_de_frais_bancaires` peut donc nommer le rôle du frais ; sans lui, c'est celui du
-- modèle, les autres frais et commissions.
--
-- Rien de plus n'est reconnu qu'hier : les motifs nouveaux commencent comme celui des frais, et le
-- précisent. Ils passent avant lui. Le compte reste une proposition, que le comptable change sur
-- chaque écriture. Les motifs sont un point de départ, à relire par la comptabilité.
--
-- REJEU (R11) : `if not exists`, rangs posés en littéral, `on conflict do nothing`.

begin;

alter table ref.libelles_de_frais_bancaires
  add column if not exists role_code text references ref.account_roles (code);
create index if not exists libelles_de_frais_bancaires_role_idx
  on ref.libelles_de_frais_bancaires (role_code);
comment on column ref.libelles_de_frais_bancaires.role_code is
  'Le rôle du frais quand le libellé dit sa nature ; nul : celui de la ligne du modèle.';

update ref.libelles_de_frais_bancaires set rang = 7 where code = 'agios' and rang <> 7;
update ref.libelles_de_frais_bancaires set rang = 6 where code = 'frais_et_commissions' and rang <> 6;

insert into ref.libelles_de_frais_bancaires (code, rang, motif, template_code, grandeur, role_code) values
  ('frais_sur_effets', 2,
   '^\s*(FRAIS\b|COMM?\.|COMMISSIONS?\b).*\b(EFFETS?|TRAITES?|ESCOMPTE)\b',
   'FRAIS_BANCAIRES', 'commission', 'FRAIS_SUR_EFFETS'),
  ('frais_sur_emprunts', 3,
   '^\s*(FRAIS\b|COMM?\.|COMMISSIONS?\b).*\b(DOSSIER|DEBLOCAGE|MISE\s+EN\s+PLACE)\b.*\b(PRETS?|CREDITS?|EMPRUNTS?)\b',
   'FRAIS_BANCAIRES', 'commission', 'FRAIS_SUR_EMPRUNTS'),
  ('frais_sur_titres', 4,
   '^\s*(FRAIS\b|COMM?\.|COMMISSIONS?\b).*\b(TITRES|VALEURS\s+MOBILIERES)\b',
   'FRAIS_BANCAIRES', 'commission', 'FRAIS_SUR_TITRES'),
  ('location_de_coffre', 5,
   '^\s*(FRAIS\b|COMM?\.|COMMISSIONS?\b).*\bCOFFRES?\b',
   'FRAIS_BANCAIRES', 'commission', 'LOCATION_DE_COFFRES')
on conflict (code) do nothing;

commit;
