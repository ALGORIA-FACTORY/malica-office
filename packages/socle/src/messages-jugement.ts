/**
 * Ce que le jugement d'une pièce dit au cabinet, en français — la source des clés.
 *
 * Les réserves du moteur de lecture, les motifs des contrôles et la raison d'une pièce sans
 * écriture. Le serveur range la clé et ses valeurs (`phrase.ts`) ; l'écran les dit dans la langue
 * de la personne. Le français rangé à côté (`motif`, `raison`) se compose ici aussi : une seule
 * source, et un jugement d'avant ces clés reste lisible.
 */
export const frJugement = {
  /* Les réserves que le moteur de lecture pose sur les montants. */
  "jugement.constat.total": "Deux totaux imprimés se contredisent : {detail}. À vérifier.",
  "jugement.constat.lettres":
    "Le montant en lettres contredit le total en chiffres : {detail}. À vérifier.",
  "jugement.constat.lignes":
    "La somme des lignes lues ne fait pas le total HT : {detail}. À vérifier.",
  "jugement.constat.lignes_non_lues":
    "Aucune ligne d'article n'a été lue, pour un total HT de {detail}. À vérifier.",
  "jugement.constat.non_repris":
    "Montant imprimé sous le total, non repris dans l'écriture : {detail}. À vérifier.",
  "jugement.constat.non_controle":
    "Le contrôle automatique n'a pas pu se faire : chaque valeur se compare à la pièce.",

  /* Pourquoi les montants tiennent, ou ne tiennent pas (`normaliser-montants.ts`, `analyse.ts`). */
  "jugement.m.base_du_pied":
    "la base de la ligne « {ligne} » ne se lit pas, celle du pied de facture est retenue",
  "jugement.m.ht_absent": "un HT est absent : la facture ne peut pas être vérifiée",
  "jugement.m.negatifs":
    "les montants s'impriment en négatif : un avoir, à saisir par la comptabilité",
  "jugement.m.total_non_lu": "le total imprimé « {total} » n'a pas pu être lu",
  "jugement.m.droit_non_cite": "le montant d'un droit hors TVA n'est pas cité",
  "jugement.m.illisible": "montant illisible « {montant} »",
  "jugement.m.chiffres_arabes":
    "montant en chiffres arabes que rien ne vérifie « {montant} » : à saisir",
  "jugement.m.ambigu":
    "montant ambigu et rien pour le vérifier : aucune convention ne se devine seule",
  "jugement.m.unique_non_verifiee": "lecture unique, non vérifiée",
  "jugement.m.unique_sans_total": "lecture unique, non vérifiée : ni TTC ni TVA imprimés",
  "jugement.m.timbre_compris":
    "le HT imprimé comprend les autres montants (timbre) : la base taxable en est déduite, et la TVA comme le total imprimés la vérifient",
  "jugement.m.timbre_compris_tva":
    "le HT imprimé comprend les autres montants (timbre) : la base taxable en est déduite, et la TVA imprimée la vérifie",
  "jugement.m.ttc_avant_timbre":
    "le TTC imprimé précède les autres montants (timbre) : le total dû les y ajoute",
  "jugement.m.incoherent": "aucune lecture ne vérifie Σ HT × (1 + taux) + autres = TTC",
  "jugement.m.incoherent_tva":
    "aucune lecture ne vérifie Σ HT × (1 + taux) + autres = TTC ni la TVA imprimée",
  "jugement.m.echelle":
    "l'échelle ne se tranche pas : lus en dinars ou en millimes, les montants vérifient tous deux la facture — il faut un montant d'échelle connue (timbre, TVA)",
  "jugement.m.plusieurs": "plusieurs lectures distinctes vérifient la facture",
  "jugement.m.deduite":
    "une valeur illisible est déduite des montants imprimés, que la facture vérifie",
  "jugement.m.unique_verifiee": "lecture unique, vérifiée par la facture",
  "jugement.m.ancree":
    "convention tranchée par l'arithmétique de la facture, l'échelle ancrée par un droit que fixe le paramétrage",
  "jugement.m.tranchee": "convention tranchée par l'arithmétique de la facture",
  "jugement.m.assiette_ajoutee": "les droits taxables entrent dans la base de la TVA",
  "jugement.m.assiette_comprise":
    "la base imprimée est celle de la TVA, droits taxables compris : le HT en est le reste",
  "jugement.m.convention":
    "décidé par la convention du séparateur décimal de la devise : lus à l'anglaise, les montants vérifient aussi la facture",
  "jugement.m.convention_echelle":
    "l'échelle n'est décidée que par la convention du séparateur décimal de la devise",
  "jugement.m.devises_plusieurs": "plusieurs devises imprimées : {devises}",
  "jugement.m.devise_contredite": "devise imprimée ({imprimee}) ≠ devise lue ({lue})",
  "jugement.m.devise_inconnue": "devise « {devise} » inconnue du référentiel",
  "jugement.m.taux_non_lus":
    "taux de TVA à préciser : la base, la TVA et le total ne sont pas tous lus",
  "jugement.m.taux_aucun":
    "taux de TVA à préciser : aucun taux du paramétrage au {date} ne fait tenir la facture",
  "jugement.m.taux_plusieurs": "taux de TVA à préciser : {codes} ou un mélange de taux",
  "jugement.m.taux_dit": "le taux {code} est celui que la personne a donné",
  "jugement.m.taux_mention": "le taux {code} est nommé par la mention imprimée « {mention} »",
  "jugement.m.taux_deduit": "le taux {code} est déduit de la TVA et de la base imprimées",
  "jugement.m.taux_des_lignes":
    "les taux des lignes sans code sont déduits de la TVA et du total imprimés",
  "jugement.m.partage_aucun":
    "taux de TVA à préciser : aucun partage des taux du paramétrage au {date} entre les lignes sans code ne fait tenir la TVA et le total imprimés",
  "jugement.m.partage_plusieurs":
    "taux de TVA à préciser : plusieurs répartitions des taux entre les lignes sans code font tenir la TVA et le total imprimés",
  "jugement.m.taux_inconnu": "taux « {code} » inconnu du paramétrage au {date}",

  /* La formule d'une valeur déduite. */
  "jugement.f.valeur": "{champ} = {valeur} ({formule})",
  "jugement.f.tva_du_net": "TVA = net + retenue − HT − droits, vérifiée par HT × taux",
  "jugement.f.tva_du_ttc": "TVA = TTC − HT − droits, vérifiée par HT × taux",
  "jugement.f.tva_nulle": "TVA = TTC − HT − droits",
  "jugement.f.base_du_net": "base = net + retenue − droits (taux nul)",
  "jugement.f.base_du_ttc": "base = TTC − droits (taux nul)",
  "jugement.f.base_sans_droit": "base = TTC (taux nul, aucun droit)",
  "jugement.f.base_du_pied": "base = HT du pied − autres bases, vérifiée par la TVA et le TTC",
  "jugement.f.droit": "droit = TTC − HT − TVA, égal au montant que fixe le paramétrage",
  "jugement.f.taux_dit":
    "taux = TVA ÷ HT : {codes} font tenir la facture au {date} ; la personne a donné {code}",
  "jugement.f.taux_mention":
    "taux = TVA ÷ HT : {codes} font tenir la facture au {date} ; la mention imprimée « {mention} » nomme {code}",
  "jugement.f.taux_seul":
    "taux = TVA ÷ HT : seul taux du paramétrage au {date} qui fait tenir la facture, et qu'aucun mélange des autres ne donne",
  "jugement.f.taux_de_la_ligne":
    "taux de la ligne : seul partage des taux du paramétrage au {date} entre les lignes sans code qui fait tenir la TVA et le total imprimés",

  /* Les contrôles d'une pièce (`controles.ts`). */
  "jugement.c.sans_objet":
    "Sans objet : la pièce est lue comme « {grille} », pas comme une facture.",
  "jugement.c.avoir_non_ventile":
    "Avoir : à saisir par la comptabilité (ses montants ne sont pas ventilés par taux).",
  "jugement.c.avoir_negatif":
    "Avoir : à saisir par la comptabilité (montants imprimés en négatif).",
  "jugement.c.deduit": "Déduit, non lu : {valeurs}. À vérifier.",
  "jugement.c.total_en_lettres":
    "Total retenu d'après le montant en lettres « {total} » : le total en chiffres ne se lit pas ; les montants retenus se vérifient entre eux — {raison}. À vérifier sur la pièce.",
  "jugement.c.total_non_lu":
    "Le total imprimé « {total} » n'a pas pu être lu ; les montants retenus se vérifient entre eux — {raison}.",
  "jugement.c.base_du_pied":
    "Base retenue depuis le pied de facture : la ligne « {ligne} » ne se lit pas. À vérifier.",
  "jugement.c.droits_hors_assiette":
    "La TVA imprimée n'est pas assise sur {droits}, que le référentiel fait entrer dans la base de la TVA : la facture tient ainsi — {raison}. À vérifier.",
  "jugement.c.par_convention": "Décidé par la convention : {raison}. À vérifier.",
  "jugement.c.montants_ok": "Les montants vérifient HT × (1 + taux) + autres = TTC — {raison}.",
  "jugement.c.non_verifiables":
    "Les montants se lisent, mais rien ne permet de les vérifier : {raison}.",
  "jugement.c.incoherent": "La facture ne tient pas : {raison}.",
  "jugement.c.a_saisir": "À saisir : {raison}.",
  "jugement.c.mentions_ok": "Les mentions obligatoires observables sont présentes ({n} vérifiées).",
  "jugement.c.mentions_absentes": "Mentions obligatoires absentes ou illisibles : {mentions}.",
  "jugement.c.avoir_declare_lie":
    "Avoir déclaré : le titre imprimé ne le confirme pas. Il se propose comme un avoir, au côté dit, en contre-passation de sa facture d'origine.",
  "jugement.c.avoir_lie":
    "Avoir (« {titre} ») : il se propose en contre-passation de sa facture d'origine, qui doit lui être rattachée.",
  "jugement.c.avoir_cote": "Avoir déclaré : achat ou vente ? Le côté est à préciser.",
  "jugement.c.avoir_declare":
    "Avoir déclaré : le titre imprimé ne le confirme pas. À saisir par la comptabilité.",
  "jugement.c.hors_facture":
    "Pièce lue comme « {grille} », pas comme une facture : aucune écriture de facture ne se propose.",
  "jugement.c.haut_illisible":
    "Le haut de la pièce ne se lit pas (texte sans correspondance Unicode) : on ne peut pas dire si c'est une facture ou un avoir. La comptabilité tranche.",
  "jugement.c.nature_inconnue":
    "La nature de la pièce n'a pas été déterminée (achat ou vente) : à confirmer.",
  "jugement.c.sans_ecriture":
    "Le type « {type} » ne porte pas d'écriture comptable selon le paramétrage.",
  "jugement.c.sans_titre":
    "Pièce de type « {type} », mais aucun titre n'a été relevé en haut de la pièce : facture ou avoir, à confirmer.",
  "jugement.c.nature_ok": "Pièce de type « {type} », qui porte une écriture comptable.",
  "jugement.c.dossier_sans_mf":
    "Le dossier n'a pas de matricule fiscal : le destinataire ne peut pas être vérifié.",
  "jugement.c.sens_non_confirme":
    "Le sens de la pièce n'est pas confirmé : on ne peut pas encore dire quelle partie devrait être le dossier.",
  "jugement.c.emetteur_sans_mf":
    "Le matricule fiscal de l'émetteur n'a pas été lu : impossible de vérifier que la pièce concerne {dossier}.",
  "jugement.c.emetteur_lettre":
    "Le matricule de l'émetteur est imprimé sans sa lettre de contrôle, et la lettre calculée ne confirme pas celle de {dossier} : à vérifier.",
  "jugement.c.emetteur_ok": "L'émetteur est bien {dossier} ({matricule}).",
  "jugement.c.destinataire_sans_mf":
    "Le matricule fiscal du destinataire n'a pas été lu : impossible de vérifier que la pièce concerne {dossier}.",
  "jugement.c.destinataire_lettre":
    "Le matricule du destinataire est imprimé sans sa lettre de contrôle, et la lettre calculée ne confirme pas celle de {dossier} : à vérifier.",
  "jugement.c.destinataire_ok": "Le destinataire est bien {dossier} ({matricule}).",
  "jugement.c.autre_partie": "La pièce concerne {partie}, pas {dossier} ({matricule}).",
  "jugement.c.sens_inconnu": "Le sens de la pièce n'est pas déterminé : il reste à confirmer.",
  "jugement.c.emetteur_non_lu":
    "Le nom de l'émetteur n'a pas été lu : le sens ne peut pas être confronté.",
  "jugement.c.vente_ok": "Vente : la pièce est bien émise par {dossier}.",
  "jugement.c.vente_ok_mf":
    "Vente : la pièce est bien émise par {dossier} (matricule {matricule}).",
  "jugement.c.achat_ok": "Achat : la pièce est émise par un tiers, {emetteur}.",
  "jugement.c.achat_ok_mf":
    "Achat : la pièce est émise par un tiers, {emetteur} (matricule {matricule}).",
  "jugement.c.vente_confirmee":
    "Vente confirmée par la personne, bien que l'émetteur lu soit « {emetteur} ».",
  "jugement.c.achat_confirme":
    "Achat confirmé par la personne, bien que l'émetteur lu soit « {emetteur} ».",
  "jugement.c.mf_contredit_nom":
    "Le matricule de l'émetteur ({matricule}) est celui de {dossier}, mais son nom lu est « {emetteur} » : la lecture se contredit, le sens est à confirmer.",
  "jugement.c.nom_contredit_mf":
    "Le matricule de l'émetteur ({matricule}) n'est pas celui de {dossier}, mais son nom lu est « {emetteur} » : la lecture se contredit, le sens est à confirmer.",
  "jugement.c.vente_contredite":
    "La pièce est lue comme une VENTE, mais elle est émise par {emetteur}, et non par {dossier} : le sens est à confirmer.",
  "jugement.c.achat_contredit":
    "La pièce est lue comme un ACHAT, mais elle est émise par {dossier} : le sens est à confirmer.",
  "jugement.c.doublon_strict": "Doublon strict : le même fichier, à l'octet près, a déjà été reçu.",
  "jugement.c.doublon_probable":
    "Même émetteur et même numéro ({numero}) qu'une autre pièce : une seconde photo de la même facture, ou une facture rééditée — à rapprocher avant toute écriture.",
  "jugement.c.doublon_aucun":
    "Aucune autre pièce n'a le même fichier, ni le même émetteur avec le même numéro, ou la même date et le même total.",
  "jugement.c.date_non_lue":
    "La date de la pièce n'a pas été lue : à saisir, elle décide de la période.",
  "jugement.c.date_future":
    "Date à préciser : le {date} tombe dans une période de TVA postérieure à la réception ({recue}).",
  "jugement.c.date_apres":
    "La pièce est datée du {date}, après sa réception le {recue}, dans la même période de TVA : à vérifier.",
  "jugement.c.date_aberrante":
    "Date à préciser : la pièce est datée du {date}, {ecart} jours avant sa réception le {recue} (au-delà de {seuil} jours) — une date mal lue, ou un exercice déjà clos.",
  "jugement.c.date_ancienne":
    "La pièce est datée du {date} et n'a été reçue que le {recue}, soit {ecart} jours plus tard : à vérifier avant de la ranger dans un mois.",
  "jugement.c.date_ok": "Datée du {date}, reçue le {recue}.",
  "jugement.c.pages_non_lues": "Pages de la pièce non lues : {n}. Rien n'y est prouvé ; à relire.",
  "jugement.c.lecture_bloquante": "Lecture trop incertaine pour {champs} (sous {seuil}).",
  "jugement.c.lecture_incertaine": "Lecture incertaine pour {champs} (sous {seuil}) : à relire.",
  "jugement.c.lecture_fermee": "{champs} : vérifié par l'arithmétique de la facture.",
  "jugement.c.lecture_ok": "Tous les champs lus sont au-dessus du seuil de {seuil}.",
  "jugement.c.lecture_sans_objet": "Aucune confiance par champ à évaluer.",
  "jugement.c.change_sans_regle":
    "aucune règle de change au référentiel pour convertir {devise} en {vers}",
  "jugement.c.change_sans_date":
    "date de la pièce à saisir : le taux {devise}/{vers} se lit à cette date",
  "jugement.c.change_a_saisir": "taux {devise}/{vers} du {date} à saisir",
  "jugement.c.change_ok": "taux de change {date} {source}",
  "jugement.c.tva_exclue":
    "TVA peut-être non déductible ({bases}) : {articles}. L'écriture proposée la garde au coût ; la comptabilité dit à quoi sert le véhicule.",
  "jugement.c.immo_susceptible": "Bien susceptible d'être immobilisé : {articles}.",
  "jugement.c.immo_lot":
    "Lot de biens identiques : chacun est au plus à {seuil}, le total le dépasse : {articles}.",
  "jugement.c.immo_illisible":
    "Désignation illisible (texte perdu) : un article dont la nature ne se vérifie pas.",
  "jugement.c.immo_illisibles":
    "Désignation illisible (texte perdu) : {n} articles dont la nature ne se vérifie pas.",
  "jugement.c.immo_a_trancher":
    "La nature ne se devine pas : gardé par la société, revendu ou service. À préciser dans « Nature de l'achat » ; aucun compte n'est proposé avant.",
  "jugement.c.immo_actif_ht":
    "Bien de faible valeur (au plus {seuil} HT) : {articles}. Il s'inscrit à l'actif et s'amortit à 100 % l'année d'utilisation.",
  "jugement.c.immo_charge_ht":
    "Bien de faible valeur (au plus {seuil} HT) : {articles}. Le réglage de la comptabilité le passe en charge.",
  "jugement.c.immo_actif_ttc":
    "Bien de faible valeur (au plus {seuil} TTC) : {articles}. Il s'inscrit à l'actif et s'amortit à 100 % l'année d'utilisation.",
  "jugement.c.immo_charge_ttc":
    "Bien de faible valeur (au plus {seuil} TTC) : {articles}. Le réglage de la comptabilité le passe en charge.",
  "jugement.c.immo_charge_condition":
    "L'administration admet la déduction totale à condition que le bien soit inscrit à l'actif.",

  /* Le verdict, tel qu'une phrase le cite. */
  "jugement.v.comptabilisable": "à comptabiliser",
  "jugement.v.reserve": "à comptabiliser avec réserve",
  "jugement.v.rapprocher": "à rapprocher",
  "jugement.v.anomalie": "anomalie à signaler",
  "jugement.v.rejet": "à rejeter",

  /* Pourquoi aucune écriture ne se propose (`proposition.ts`). */
  "jugement.rien": "Aucune écriture ne se propose : {raison}.",
  "jugement.champ.lignes": "lignes de TVA",
  "jugement.champ.totaux": "totaux",
  "jugement.r.non_lue": "Cette pièce n'a pas encore été lue.",
  "jugement.r.hors_pack":
    "aucune règle fiscale n'est en vigueur au {date}, la date de la pièce est à vérifier",
  "jugement.r.verdict": "la pièce est « {verdict} »",
  "jugement.r.devise_a_confirmer": "la devise de la pièce est à confirmer",
  "jugement.r.devise_non_decidee": "la devise de la pièce n'est pas décidée",
  "jugement.r.conversion_a_saisir":
    "facture en {devise}, dossier tenu en {vers} — montant converti à saisir",
  "jugement.r.base_non_lue": "une base n'a pas été lue",
  "jugement.r.droit_non_lu": "un droit hors TVA n'a pas été lu",
  "jugement.r.desequilibre": "L'écriture ne s'équilibre pas : {motifs}",
  "jugement.r.a_completer": "à compléter — {champs}",
  "jugement.r.compte_manquant": "le paramétrage n'a pas de compte pour ce type de pièce",
  "jugement.r.cours_change":
    "le cours de change a changé depuis le jugement de la pièce, qui attend d'être rejugée",
  "jugement.r.reglage_change":
    "un réglage comptable arrêté par la comptabilité a changé depuis le jugement de la pièce, qui attend d'être rejugée",
  "jugement.r.devise_inconnue": "devise « {devise} » inconnue",
  "jugement.r.comptes_tva":
    "Deux comptabilités désignent des comptes de TVA différents pour ce dossier : arrêtez-le au niveau du dossier.",
  "jugement.r.avoir_en_devise":
    "un avoir en devise prend le cours de sa facture : rattachez-la, dans la même devise",
  "jugement.r.avoir_sans_facture": "facture d'origine à rattacher ou à comptabiliser",
  "jugement.r.avoir_incomplet": "la lecture de l'avoir est incomplète",
  "jugement.r.avoir_excede_la_facture":
    "l'avoir excède sa facture d'origine (au total, sur un taux ou sur un droit)",
  "jugement.r.avoir_hors_facture":
    "l'avoir porte un taux ou un droit que sa facture d'origine n'a pas",
  "jugement.r.avoir_desequilibre": "l'écriture de l'avoir ne s'équilibrerait pas",
  "jugement.r.facture_illisible":
    "l'écriture de la facture d'origine ne se lit pas comme une facture",
  "jugement.r.droit_au_cout_non_attribue":
    "le droit porté au coût de la facture d'origine ne se retrouve sur aucune de ses lignes",

  /* Une conversion que le Socle refuse (`RaisonDuRefusDeConversion`). */
  "jugement.conversion.regle_inconnue": "règle d'écart de conversion inconnue : « {regle} »",
  "jugement.conversion.desequilibre":
    "la facture ne tient pas dans sa devise : bases, TVA et droits font {somme}, le total {total}",
  "jugement.conversion.ecart": "écart de conversion {ecart} au-delà de sa borne {borne}",
  "jugement.conversion.signe": "la conversion changerait le signe d'une base",

  /* Un déséquilibre, par le code du moteur (`MotifCode`). */
  "jugement.pivot.OK": "écriture équilibrée et cohérente",
  "jugement.pivot.UNBALANCED": "déséquilibre : débit {debit}, crédit {credit}",
  "jugement.pivot.MISSING_TAX_RATE":
    "aucun taux applicable à la date {document_date} pour {tax_code}",
  "jugement.pivot.TAX_RATE_MISMATCH":
    "TVA incohérente pour {tax_code} : attendu {expected}, lu {actual}",
  "jugement.pivot.FISCAL_CHARGE_MISMATCH":
    "droit « {charge_code} » différent du barème applicable : lu {actual}, attendu {expected}",
  "jugement.pivot.LOW_CONFIDENCE": "Confiance d'extraction {confidence}, sous le seuil {threshold}",
  "jugement.pivot.MISSING_ACCOUNT_MAPPING":
    "aucun compte prévu dans les règles en vigueur pour le droit « {charge_code} »",
  "jugement.pivot.ROUNDING_WITHIN_TOLERANCE": "écart d'arrondi {gap}",
  "jugement.pivot.CURRENCY_UNSUPPORTED": "devise non prise en charge",
  "jugement.pivot.RESIDUAL_UNEXPLAINED":
    "résidu inexpliqué {residual} entre le TTC imprimé et HT + TVA",
  "jugement.pivot.RESIDUAL_MATCHED_PACK_CHARGE":
    "résidu égal à un droit prévu par les règles en vigueur",
} as const;

export type MessagesDuJugement = Record<keyof typeof frJugement, string>;
