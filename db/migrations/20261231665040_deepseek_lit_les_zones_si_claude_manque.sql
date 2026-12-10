-- DeepSeek lit les zones quand Claude manque (9 décembre 2026).
--
-- LA DÉCISION. Le dirigeant, le 9 décembre 2026 : la lecture des zones que le moteur n'a pas su
-- lire (`20261231665030`) a un repli, comme la désignation : Claude d'abord, DeepSeek ensuite,
-- dans l'ordre et les budgets de la chaîne réglée par la tour (`plateforme.reglages_designation`).
--
-- LE MODÈLE DE VISION D'UN MAILLON. La chaîne nomme le modèle qui DÉSIGNE (`deepseek-chat` ne lit
-- pas d'image). Celui qui LIT une image se déduit du tarif, sans constante (R8) : le modèle du
-- maillon s'il est tarifé en `vision`, sinon le seul modèle de son fournisseur tarifé en
-- `vision` à la date du jour. Plusieurs, ou aucun : `null`, et le maillon ne lit pas d'image —
-- jamais un choix au hasard. La chaîne le rend sous `modele_vision`.
--
-- LE TARIF. `deepseek-flash` (DeepSeek-V4.1-Flash, seul modèle DeepSeek qui accepte des images,
-- page « Models & Pricing » relue le 9 décembre 2026) : 0,30 $ / 1,20 $ le million de jetons
-- d'entrée / de sortie, sans cache, au tarif des heures PLEINES. Les heures creuses coûtent la
-- moitié : le journal surestime alors la dépense, et le plafond mord plus tôt, jamais plus tard.
--
-- REJEU (R11) : dates en littéral ; aucune horloge n'écrit dans `ref` ni dans le tarif.

insert into agents.model_pricing
  (provider, model, role, price_in_per_mtok, price_out_per_mtok, currency, sovereign, effective_from)
values
  ('deepseek', 'deepseek-flash', 'vision', 0.30, 1.20, 'USD', false, date '2026-12-09')
on conflict do nothing;

create or replace function app.chaine_de_designation()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with en_vigueur as (
    select distinct on (r.rang) r.rang, r.fournisseur, r.modele, r.role, r.periode,
           r.plafond_usd, r.motif, r.decide_le
      from plateforme.reglages_designation r
     order by r.rang, r.decide_le desc, r.id desc
  ),
  -- Les modèles tarifés en lecture d'image, à la date du jour.
  vision as (
    select distinct p.provider, p.model
      from agents.model_pricing p
     where p.role = 'vision'
       and p.effective_from <= current_date
       and (p.effective_to is null or p.effective_to > current_date)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'rang', e.rang,
           'fournisseur', e.fournisseur,
           'modele', e.modele,
           'role', e.role,
           'periode', e.periode,
           'plafond', e.plafond_usd,
           'depense', d.depense,
           'epuise', d.depense >= e.plafond_usd,
           'motif', e.motif,
           'decide_le', e.decide_le,
           'modele_vision', coalesce(
             (select v.model from vision v
               where v.provider = e.fournisseur and v.model = e.modele),
             (select min(v.model) from vision v
               where v.provider = e.fournisseur
              having count(*) = 1))) order by e.rang), '[]'::jsonb)
    from en_vigueur e
    cross join lateral (select app.depense_du_fournisseur(e.fournisseur, e.periode) as depense) d
$$;
