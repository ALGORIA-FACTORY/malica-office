-- Les totaux d'une facture arabe se lisent derrière leurs libellés d'usage.
--
-- ================================================================== POURQUOI
--
-- 6 décembre 2026, banc sans IA (jeu des 100 factures tunisiennes) : sur les factures
-- imprimées en arabe, HT, TVA et TTC tenaient ensemble, mais rien ne se prouvait : « le total
-- HT ne porte pas son libellé ». La grille n'avait en arabe que « المبلغ دون اعتبار الأداءات »
-- et ses voisins ; la facture tunisienne imprime « المجموع الصافي دون أداء », « قاعدة أ.ق.م »,
-- « مبلغ أ.ق.م », « الطابع الجبائي », « المجموع بإحتساب الأداءات », « الصافي للدفع ».
--
-- ================================================================== CE QUI CHANGE
--
-- Les champs de montant de la grille « facture » gagnent leurs libellés arabes d'usage.
-- Rien n'est retiré.
--
-- R10 : défaut livré, que l'expertise corrige. REJEU (R11) : aucune horloge n'écrit dans `ref`.

begin;

with ajouts (champ, reperes) as (
  values
    ('total_ht',              array['المجموع الصافي دون أداء']),
    ('total_brut_ht',         array['المجموع الخام دون أداء']),
    ('remise_globale',        array['تخفيض جملي']),
    ('montant_fodec',         array['معلوم فوداك']),
    ('base_tva_par_taux',     array['قاعدة أ.ق.م']),
    ('montant_tva_par_taux',  array['مبلغ أ.ق.م']),
    ('montant_tva_suspendue', array['أ.ق.م الموقوفة']),
    ('droit_timbre',          array['الطابع الجبائي']),
    -- une seule graphie : le moteur lit « إ » et « ا » de même (`normaliser`)
    ('total_ttc',             array['المجموع بإحتساب الأداءات']),
    ('acomptes_deduits',      array['تسبقة مدفوعة']),
    ('net_a_payer',           array['الصافي للدفع'])
)
update ref.grille_champs c
   set reperes_ar = coalesce(c.reperes_ar, '{}')
                    || array(select r from unnest(a.reperes) r
                              where not (r = any (coalesce(c.reperes_ar, '{}'))))
  from ajouts a, ref.grilles g
 where g.id = c.grille_id
   and g.code = 'facture'
   and c.code = a.champ;

do $$
begin
  if not exists (select 1 from ref.grille_champs c join ref.grilles g on g.id = c.grille_id
                  where g.code = 'facture' and c.code = 'total_ttc'
                    and 'المجموع بإحتساب الأداءات' = any (c.reperes_ar)) then
    raise exception 'grille facture : les libellés arabes des totaux manquent';
  end if;
end $$;

commit;
