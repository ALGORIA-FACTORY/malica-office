-- ============================================================================
-- Le glossaire connaît les métiers et le droit du travail.
-- ============================================================================
--
-- Le corpus porte maintenant les lois des métiers et les conventions collectives ; le glossaire, lui,
-- n'avait que des mots d'impôt. « Mon café », « ma pharmacie », « la période d'essai » n'étaient
-- donc pas reconnus : la recherche ne savait ni les traduire (la plupart des conventions n'ont que
-- leur texte arabe), ni les rapprocher du mot de la loi (« services de consommation sur place »).
--
-- Les métiers et les sujets du travail entrent au glossaire, dans les deux langues. Des équivalences
-- pour CHERCHER, jamais affichées ; une ligne s'ajoute sans toucher au code.

begin;

insert into legal.glossaire (jurisdiction, terme_fr, termes_fr, termes_ar) values
  -- Les métiers
  ('TN', 'hôtel', array['hôtelier', 'hôtelière', 'hôtellerie', 'établissement d''hébergement', 'hébergement touristique'], array['النزل', 'الفنادق', 'الإيواء السياحي']),
  ('TN', 'restaurant', array['restaurateur', 'restauration', 'café', 'salon de thé', 'consommation sur place'], array['المطاعم', 'المطعم', 'المقاهي', 'المقهى', 'الاستهلاك على عين المكان']),
  ('TN', 'boulangerie', array['boulanger', 'pâtisserie', 'pâtissier'], array['المخابز', 'المخبزة', 'الخبازين']),
  ('TN', 'crèche', array['jardin d''enfants', 'garderie', 'garde d''enfants'], array['المحاضن', 'محضنة', 'رياض الأطفال', 'روضة أطفال']),
  ('TN', 'établissement d''enseignement', array['école', 'établissement éducatif', 'établissement scolaire', 'enseignement privé'], array['المؤسسات التربوية', 'مؤسسات التعليم', 'التعليم الخاص', 'المدارس']),
  ('TN', 'pharmacie', array['pharmacien', 'pharmaceutique', 'officine'], array['الصيدليات', 'صيدلية', 'الصيدلي', 'الصيادلة']),
  ('TN', 'médecin', array['médecine', 'cabinet médical', 'dentiste'], array['الأطباء', 'الطبيب', 'أطباء الأسنان']),
  ('TN', 'clinique', array['polyclinique', 'établissement sanitaire privé'], array['المصحات', 'مصحة']),
  ('TN', 'transport', array['transporteur', 'camion', 'camionnage'], array['النقل', 'الناقل', 'الناقلين']),
  ('TN', 'agence de voyages', array['agent de voyages', 'voyagiste'], array['وكالات الأسفار', 'وكالة أسفار']),
  ('TN', 'location de voitures', array['location de véhicules', 'loueur de voitures', 'louer des voitures', 'loue des voitures', 'voiture de location'], array['كراء السيارات']),
  ('TN', 'bâtiment et travaux publics', array['bâtiment', 'travaux publics', 'entreprise de construction', 'génie civil'], array['البناء والأشغال العمومية', 'الأشغال العمومية', 'البناء']),
  ('TN', 'textile', array['tissage', 'filature', 'bonneterie'], array['النسيج']),
  ('TN', 'habillement', array['confection', 'vêtement', 'prêt-à-porter'], array['الملابس', 'الخياطة']),
  ('TN', 'banque', array['bancaire', 'établissement financier', 'établissement de crédit'], array['البنوك', 'البنك', 'المؤسسات المالية']),
  ('TN', 'assurance', array['assureur', 'compagnie d''assurance'], array['التأمين', 'مؤسسات التأمين']),
  ('TN', 'commerce de détail', array['détaillant', 'vente au détail', 'commerçant détaillant', 'magasin'], array['تجارة التفصيل', 'البيع بالتفصيل', 'تجار التفصيل']),
  ('TN', 'commerce de gros', array['grossiste', 'vente en gros'], array['تجارة الجملة', 'البيع بالجملة', 'تجار الجملة']),
  ('TN', 'artisanat', array['artisan', 'artisanal'], array['الصناعات التقليدية', 'الحرفيين']),
  ('TN', 'pêche', array['pêcheur', 'aquaculture'], array['الصيد البحري', 'تربية الأحياء المائية']),
  ('TN', 'startup', array['start-up', 'jeune pousse', 'label startup'], array['المؤسسات الناشئة', 'مؤسسة ناشئة']),
  ('TN', 'informatique', array['logiciel', 'services informatiques', 'numérique'], array['الإعلامية', 'البرمجيات']),
  ('TN', 'industrie', array['usine', 'industriel', 'industrielle', 'manufacture'], array['الصناعة', 'المصانع', 'الصناعية']),
  ('TN', 'gardiennage', array['société de sécurité', 'agent de sécurité'], array['الحراسة']),
  ('TN', 'savonnerie', array['savon', 'fabrique de savon'], array['الصابون', 'مصانع الصابون']),
  ('TN', 'crowdfunding', array['financement participatif', 'plateforme de financement'], array['التمويل التشاركي']),
  ('TN', 'commerce de distribution', array['franchise', 'franchisé', 'franchiseur', 'grande surface', 'soldes', 'vente en solde'], array['تجارة التوزيع', 'الاستغلال تحت التسمية الأصلية', 'المساحات التجارية الكبرى']),
  ('TN', 'commerçant étranger', array['activités commerciales', 'carte de commerçant'], array['بطاقة تاجر', 'النشاط التجاري']),
  -- Ouvrir et exercer
  ('TN', 'autorisation', array['agrément', 'licence'], array['ترخيص', 'الترخيص', 'التراخيص']),
  ('TN', 'cahier des charges', '{}', array['كراس شروط', 'كراس الشروط', 'كراسات الشروط']),
  ('TN', 'acquéreur', array['acheteur'], array['المشتري', 'المقتني']),
  ('TN', 'vente', array['vendre', 'vendu', 'vendeur'], array['البيع', 'بيع']),
  ('TN', 'caution bancaire', array['garantie bancaire', 'cautionnement', 'garantie'], array['ضمان بنكي', 'الضمان البنكي', 'كفالة بنكية']),
  -- Le travail
  ('TN', 'convention collective', array['convention sectorielle', 'convention collective sectorielle'], array['الاتفاقية المشتركة', 'اتفاقية مشتركة', 'الاتفاقيات المشتركة']),
  ('TN', 'contrat de travail', array['contrat à durée déterminée', 'contrat à durée indéterminée', 'embauche', 'recrutement'], array['عقد الشغل', 'عقود الشغل', 'الانتداب']),
  ('TN', 'période d''essai', array['durée d''essai', 'stage probatoire'], array['فترة التجربة', 'مدة التجربة']),
  ('TN', 'préavis', array['délai-congé', 'délai de congé'], array['الإعلام المسبق', 'أجل الإعلام', 'مهلة الإعلام']),
  ('TN', 'licenciement', array['congédiement', 'rupture du contrat de travail', 'renvoi du salarié'], array['الطرد', 'الإعفاء من العمل', 'قطع عقد الشغل']),
  ('TN', 'maternité', array['accouchement', 'congé de naissance', 'grossesse', 'congé maternité'], array['الولادة', 'الأمومة']),
  ('TN', 'congé annuel', array['congés payés', 'congé payé', 'vacances annuelles'], array['الراحة السنوية', 'الرخصة السنوية', 'العطلة السنوية', 'الرخص السنوية']),
  ('TN', 'congé de maladie', array['arrêt maladie', 'absence pour maladie'], array['رخصة المرض', 'رخص المرض', 'عطلة المرض']),
  ('TN', 'heures supplémentaires', '{}', array['الساعات الإضافية', 'ساعات إضافية', 'الساعات الزائدة']),
  ('TN', 'travail de nuit', array['travail nocturne', 'heures de nuit'], array['العمل الليلي', 'العمل ليلا', 'العمل بالليل']),
  ('TN', 'repos hebdomadaire', '{}', array['الراحة الأسبوعية']),
  ('TN', 'jours fériés', array['jour férié', 'jours chômés'], array['أيام العطل', 'أيام الأعياد']),
  ('TN', 'prime', array['indemnité', 'gratification'], array['منحة', 'المنح', 'غرامة']),
  ('TN', 'prime de caisse', array['indemnité de caisse'], array['منحة الصندوق', 'غرامة أخطاء الصندوق']),
  ('TN', 'prime de transport', array['indemnité de transport'], array['منحة النقل']),
  ('TN', 'prime de panier', array['indemnité de panier'], array['منحة القفة', 'منحة السلة']),
  ('TN', 'accident du travail', array['accidents du travail', 'maladie professionnelle'], array['حوادث الشغل', 'حادث شغل', 'الأمراض المهنية'])
on conflict (jurisdiction, terme_fr) do nothing;

-- Les sujets déjà connus reçoivent les mots de ceux qui les vivent, sans perdre les leurs.
update legal.glossaire g
   set termes_fr = (select array_agg(distinct t order by t) from unnest(g.termes_fr || x.termes_fr) as t)
  from (values
    ('agriculteur', array['exploitation agricole', 'activité agricole', 'entreprise agricole']),
    ('exportateur', array['entreprise exportatrice', 'totalement exportatrice', 'totalement exportateur']),
    ('exportation', array['exporter']),
    ('logement', array['logement neuf', 'appartement neuf', 'maison', 'villa']),
    ('promoteur immobilier', array['promoteur']),
    ('médicaments', array['produits pharmaceutiques'])
  ) as x(terme_fr, termes_fr)
 where g.jurisdiction = 'TN' and g.terme_fr = x.terme_fr;

commit;
