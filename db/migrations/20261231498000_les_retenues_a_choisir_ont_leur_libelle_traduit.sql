-- Les retenues à la source qu'on choisit au crayon ont leur libellé traduit (2 décembre 2026).
--
-- ================================================================== POURQUOI
--
-- Quand la lecture n'a pas lu la retenue d'une facture, la personne choisit un taux dans la liste
-- des retenues valables à la date de la pièce (`ref.retenues_au_reglement`), au lieu de saisir un
-- montant. La liste doit se lire en français, en anglais et en arabe : les libellés vivent donc dans
-- `ref.labels`, comme ceux des taux de TVA (`tva_rate`) — jamais dans le code de l'écran.
--
-- Ces libellés ne portent AUCUN pourcentage : le taux vient de la base (`ref.fiscal_parameters`,
-- lu par `ref.retenues_au_reglement`) et l'écran l'affiche à part. Un taux qui change au référentiel
-- ne laisse donc pas un libellé qui ment. Un code sans libellé ici retombe sur celui de la fonction,
-- puis sur le français.
--
-- Les libellés en anglais et en arabe sont une traduction de ceux du français : à faire relire par la
-- cellule réglementaire avant diffusion (aucune valeur fiscale n'en dépend).
--
-- REJEU (R11) : aucune horloge, un jeu de lignes fixe ; la contrainte unique rend le rejeu inerte.

begin;

insert into ref.labels (ns, key, locale, value) values
  ('retenue_au_reglement', 'RAS_MARCHES_ACQUISITIONS', 'fr', 'Retenue à la source sur acquisitions (marchés, art. 52-I-g)'),
  ('retenue_au_reglement', 'RAS_MARCHES_ACQUISITIONS', 'en', 'Withholding tax on purchases (public procurement, art. 52-I-g)'),
  ('retenue_au_reglement', 'RAS_MARCHES_ACQUISITIONS', 'ar', 'الخصم من المورد على الاقتناءات (الصفقات، الفصل 52)'),
  ('retenue_au_reglement', 'RAS_MARCHES_TAUX_REDUIT_1', 'fr', 'Retenue à la source sur acquisitions, taux réduit'),
  ('retenue_au_reglement', 'RAS_MARCHES_TAUX_REDUIT_1', 'en', 'Withholding tax on purchases, reduced rate'),
  ('retenue_au_reglement', 'RAS_MARCHES_TAUX_REDUIT_1', 'ar', 'الخصم من المورد على الاقتناءات، نسبة مخفضة'),
  ('retenue_au_reglement', 'RAS_MARCHES_TAUX_REDUIT_05', 'fr', 'Retenue à la source sur acquisitions, taux réduit'),
  ('retenue_au_reglement', 'RAS_MARCHES_TAUX_REDUIT_05', 'en', 'Withholding tax on purchases, reduced rate'),
  ('retenue_au_reglement', 'RAS_MARCHES_TAUX_REDUIT_05', 'ar', 'الخصم من المورد على الاقتناءات، نسبة مخفضة'),
  ('retenue_au_reglement', 'RAS_HONORAIRES_COMMISSIONS_COURTAGES_LOYERS', 'fr', 'Retenue à la source sur honoraires, commissions, courtages et loyers (art. 52-I-a)'),
  ('retenue_au_reglement', 'RAS_HONORAIRES_COMMISSIONS_COURTAGES_LOYERS', 'en', 'Withholding tax on fees, commissions, brokerage and rents (art. 52-I-a)'),
  ('retenue_au_reglement', 'RAS_HONORAIRES_COMMISSIONS_COURTAGES_LOYERS', 'ar', 'الخصم من المورد على الأتعاب والعمولات والسمسرة والإيجارات (الفصل 52)'),
  ('retenue_au_reglement', 'RAS_HONORAIRES_REEL', 'fr', 'Retenue à la source sur honoraires et loyers, régime réel'),
  ('retenue_au_reglement', 'RAS_HONORAIRES_REEL', 'en', 'Withholding tax on fees and rents, actual-profit regime'),
  ('retenue_au_reglement', 'RAS_HONORAIRES_REEL', 'ar', 'الخصم من المورد على الأتعاب والإيجارات، النظام الحقيقي'),
  ('retenue_au_reglement', 'RAS_LOYERS_HOTELS', 'fr', 'Retenue à la source sur loyers d''hôtels ou artistes (à qualifier)'),
  ('retenue_au_reglement', 'RAS_LOYERS_HOTELS', 'en', 'Withholding tax on hotel rents or artists (to be qualified)'),
  ('retenue_au_reglement', 'RAS_LOYERS_HOTELS', 'ar', 'الخصم من المورد على إيجارات النزل أو الفنانين (يتعين تحديد طبيعته)'),
  ('retenue_au_reglement', 'RAS_NON_RESIDENTS_GENERAL', 'fr', 'Retenue à la source sur non-résidents (art. 52-I-b)'),
  ('retenue_au_reglement', 'RAS_NON_RESIDENTS_GENERAL', 'en', 'Withholding tax on non-residents (art. 52-I-b)'),
  ('retenue_au_reglement', 'RAS_NON_RESIDENTS_GENERAL', 'ar', 'الخصم من المورد على غير المقيمين (الفصل 52)'),
  ('retenue_au_reglement', 'rs_tva_publique', 'fr', 'TVA retenue à la source par un payeur public (art. 19 bis CTVA)'),
  ('retenue_au_reglement', 'rs_tva_publique', 'en', 'VAT withheld at source by a public payer (art. 19 bis VAT Code)'),
  ('retenue_au_reglement', 'rs_tva_publique', 'ar', 'الأداء على القيمة المضافة المخصوم من المورد من قبل مشغّل عمومي (الفصل 19 مكرر)')
on conflict (ns, key, locale) do nothing;

do $$
declare n integer;
begin
  select count(*) into n from ref.labels where ns = 'retenue_au_reglement';
  if n < 24 then
    raise exception 'libellés de retenue : % ligne(s), au moins 24 attendues (8 codes × 3 langues)', n;
  end if;
end $$;

commit;
