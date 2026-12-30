/** Ce que le jugement d'une pièce dit au cabinet, en anglais (`messages-jugement.ts`). */
import type { MessagesDuJugement } from "./messages-jugement.ts";

export const enJugement: MessagesDuJugement = {
  "jugement.constat.total": "Two printed totals contradict each other: {detail}. To be checked.",
  "jugement.constat.lettres":
    "The amount in words contradicts the total in figures: {detail}. To be checked.",
  "jugement.constat.lignes":
    "The lines read do not add up to the total before tax: {detail}. To be checked.",
  "jugement.constat.lignes_non_lues":
    "No item line was read, for a total before tax of {detail}. To be checked.",
  "jugement.constat.non_repris":
    "Amount printed below the total, not carried into the entry: {detail}. To be checked.",
  "jugement.constat.non_controle":
    "The automatic check could not run: compare each value with the document.",
  "jugement.m.base_du_pied":
    "the line's base “{ligne}” cannot be read, the one at the foot of the invoice is used",
  "jugement.m.ht_absent": "an amount before tax is missing: the invoice cannot be checked",
  "jugement.m.negatifs":
    "the amounts are printed as negative: a credit note, to be entered by the accountant",
  "jugement.m.total_non_lu": "the printed total “{total}” could not be read",
  "jugement.m.droit_non_cite": "the amount of a duty other than VAT is not quoted",
  "jugement.m.illisible": "unreadable amount “{montant}”",
  "jugement.m.chiffres_arabes":
    "amount in Arabic digits that nothing confirms “{montant}”: to be entered",
  "jugement.m.ambigu":
    "ambiguous amount and nothing to check it against: no number format can be guessed on its own",
  "jugement.m.unique_non_verifiee": "single reading, not verified",
  "jugement.m.unique_sans_total": "single reading, not verified: neither total nor VAT is printed",
  "jugement.m.timbre_compris":
    "the printed amount before tax includes the other amounts (stamp duty): the taxable base is deduced from it, and both the printed VAT and total confirm it",
  "jugement.m.timbre_compris_tva":
    "the printed amount before tax includes the other amounts (stamp duty): the taxable base is deduced from it, and the printed VAT confirms it",
  "jugement.m.ttc_avant_timbre":
    "the printed total comes before the other amounts (stamp duty): the total due adds them",
  "jugement.m.incoherent": "no reading satisfies Σ before tax × (1 + rate) + other = total",
  "jugement.m.incoherent_tva":
    "no reading satisfies Σ before tax × (1 + rate) + other = total, nor the printed VAT",
  "jugement.m.echelle":
    "the scale cannot be settled: read in dinars or in millimes, the amounts both fit the invoice; an amount of known scale is needed (stamp duty, VAT)",
  "jugement.m.plusieurs": "several different readings fit the invoice",
  "jugement.m.deduite":
    "an unreadable value is deduced from the printed amounts, and the invoice confirms it",
  "jugement.m.unique_verifiee": "single reading, confirmed by the invoice",
  "jugement.m.ancree":
    "number format settled by the invoice's arithmetic, its scale anchored by a duty set in the parameters",
  "jugement.m.tranchee": "number format settled by the invoice's arithmetic",
  "jugement.m.assiette_ajoutee": "taxable duties are part of the VAT base",
  "jugement.m.assiette_comprise":
    "the printed base is the VAT base, taxable duties included: the amount before tax is what remains",
  "jugement.m.convention":
    "decided by the currency's decimal separator convention: read the English way, the amounts also fit the invoice",
  "jugement.m.convention_echelle":
    "the scale is decided only by the currency's decimal separator convention",
  "jugement.m.devises_plusieurs": "several currencies printed: {devises}",
  "jugement.m.devise_contredite": "printed currency ({imprimee}) ≠ currency read ({lue})",
  "jugement.m.devise_inconnue": "currency “{devise}” unknown in the reference data",
  "jugement.m.taux_non_lus":
    "VAT rate to be specified: the base, the VAT and the total were not all read",
  "jugement.m.taux_aucun": "VAT rate to be specified: no rate in force on {date} fits the invoice",
  "jugement.m.taux_plusieurs": "VAT rate to be specified: {codes} or a mix of rates",
  "jugement.m.taux_dit": "rate {code} is the one the person gave",
  "jugement.m.taux_mention": "rate {code} is named by the printed mention “{mention}”",
  "jugement.m.taux_deduit": "rate {code} is deduced from the printed VAT and base",
  "jugement.m.taux_des_lignes":
    "the rates of the lines without a code are deduced from the printed VAT and total",
  "jugement.m.partage_aucun":
    "VAT rate to be specified: no distribution of the rates in force on {date} over the lines without a code fits the printed VAT and total",
  "jugement.m.partage_plusieurs":
    "VAT rate to be specified: several distributions of the rates over the lines without a code fit the printed VAT and total",
  "jugement.m.taux_inconnu": "rate “{code}” unknown in the parameters on {date}",
  "jugement.f.valeur": "{champ} = {valeur} ({formule})",
  "jugement.f.tva_du_net":
    "VAT = net + withholding − before tax − duties, confirmed by before tax × rate",
  "jugement.f.tva_du_ttc": "VAT = total − before tax − duties, confirmed by before tax × rate",
  "jugement.f.tva_nulle": "VAT = total − before tax − duties",
  "jugement.f.base_du_net": "base = net + withholding − duties (zero rate)",
  "jugement.f.base_du_ttc": "base = total − duties (zero rate)",
  "jugement.f.base_sans_droit": "base = total (zero rate, no duty)",
  "jugement.f.base_du_pied":
    "base = foot total before tax − other bases, confirmed by the VAT and the total",
  "jugement.f.droit": "duty = total − before tax − VAT, equal to the amount set in the parameters",
  "jugement.f.taux_dit":
    "rate = VAT ÷ before tax: {codes} fit the invoice on {date}; the person gave {code}",
  "jugement.f.taux_mention":
    "rate = VAT ÷ before tax: {codes} fit the invoice on {date}; the printed mention “{mention}” names {code}",
  "jugement.f.taux_seul":
    "rate = VAT ÷ before tax: the only rate in force on {date} that fits the invoice, and that no mix of the others gives",
  "jugement.f.taux_de_la_ligne":
    "line rate: the only distribution of the rates in force on {date} over the lines without a code that fits the printed VAT and total",
  "jugement.c.sans_objet": "Not applicable: the document is read as “{grille}”, not as an invoice.",
  "jugement.c.avoir_non_ventile":
    "Credit note: to be entered by the accountant (its amounts are not split by rate).",
  "jugement.c.avoir_negatif":
    "Credit note: to be entered by the accountant (amounts printed as negative).",
  "jugement.c.deduit": "Deduced, not read: {valeurs}. To be checked.",
  "jugement.c.total_en_lettres":
    "Total taken from the amount in words “{total}”: the total in figures cannot be read; the amounts kept confirm one another: {raison}. To be checked on the document.",
  "jugement.c.total_non_lu":
    "The printed total “{total}” could not be read; the amounts kept confirm one another: {raison}.",
  "jugement.c.base_du_pied":
    "Base taken from the foot of the invoice: the line “{ligne}” cannot be read. To be checked.",
  "jugement.c.droits_hors_assiette":
    "The printed VAT is not computed on {droits}, which the reference data includes in the VAT base: the invoice adds up this way: {raison}. To be checked.",
  "jugement.c.par_convention": "Decided by convention: {raison}. To be checked.",
  "jugement.c.montants_ok":
    "The amounts satisfy before tax × (1 + rate) + other = total: {raison}.",
  "jugement.c.non_verifiables":
    "The amounts can be read, but nothing makes it possible to check them: {raison}.",
  "jugement.c.incoherent": "The invoice does not add up: {raison}.",
  "jugement.c.a_saisir": "To be entered: {raison}.",
  "jugement.c.mentions_ok":
    "The mandatory mentions that can be observed are present ({n} checked).",
  "jugement.c.mentions_absentes": "Mandatory mentions missing or unreadable: {mentions}.",
  "jugement.c.avoir_declare_lie":
    "Declared credit note: the printed title does not confirm it. It is proposed as a credit note, on the side given, reversing its original invoice.",
  "jugement.c.avoir_lie":
    "Credit note (“{titre}”): it is proposed as a reversal of its original invoice, which must be linked to it.",
  "jugement.c.avoir_cote": "Declared credit note: purchase or sale? The side must be specified.",
  "jugement.c.avoir_declare":
    "Declared credit note: the printed title does not confirm it. To be entered by the accountant.",
  "jugement.c.hors_facture":
    "Document read as “{grille}”, not as an invoice: no invoice entry is proposed.",
  "jugement.c.haut_illisible":
    "The top of the document cannot be read (text with no Unicode mapping): it is not possible to tell whether it is an invoice or a credit note. The accountant decides.",
  "jugement.c.nature_inconnue":
    "The nature of the document was not determined (purchase or sale): to be confirmed.",
  "jugement.c.sans_ecriture":
    "According to the parameters, the type “{type}” carries no accounting entry.",
  "jugement.c.sans_titre":
    "Document of type “{type}”, but no title was found at the top: invoice or credit note, to be confirmed.",
  "jugement.c.nature_ok": "Document of type “{type}”, which carries an accounting entry.",
  "jugement.c.dossier_sans_mf": "The client file has no tax ID: the recipient cannot be checked.",
  "jugement.c.sens_non_confirme":
    "The direction of the document is not confirmed: it is not yet possible to say which party should be the client file.",
  "jugement.c.emetteur_sans_mf":
    "The tax ID of the issuer was not read: it is not possible to check that the document concerns {dossier}.",
  "jugement.c.emetteur_lettre":
    "The tax ID of the issuer is printed without its check letter, and the computed letter does not confirm that of {dossier}: to be checked.",
  "jugement.c.emetteur_ok": "The issuer is indeed {dossier} ({matricule}).",
  "jugement.c.destinataire_sans_mf":
    "The tax ID of the recipient was not read: it is not possible to check that the document concerns {dossier}.",
  "jugement.c.destinataire_lettre":
    "The tax ID of the recipient is printed without its check letter, and the computed letter does not confirm that of {dossier}: to be checked.",
  "jugement.c.destinataire_ok": "The recipient is indeed {dossier} ({matricule}).",
  "jugement.c.autre_partie": "The document concerns {partie}, not {dossier} ({matricule}).",
  "jugement.c.sens_inconnu":
    "The direction of the document is not determined: it remains to be confirmed.",
  "jugement.c.emetteur_non_lu":
    "The issuer's name was not read: the direction cannot be cross-checked.",
  "jugement.c.vente_ok": "Sale: the document is indeed issued by {dossier}.",
  "jugement.c.vente_ok_mf":
    "Sale: the document is indeed issued by {dossier} (tax ID {matricule}).",
  "jugement.c.achat_ok": "Purchase: the document is issued by a third party, {emetteur}.",
  "jugement.c.achat_ok_mf":
    "Purchase: the document is issued by a third party, {emetteur} (tax ID {matricule}).",
  "jugement.c.vente_confirmee":
    "Sale confirmed by the person, although the issuer read is “{emetteur}”.",
  "jugement.c.achat_confirme":
    "Purchase confirmed by the person, although the issuer read is “{emetteur}”.",
  "jugement.c.mf_contredit_nom":
    "The issuer's tax ID ({matricule}) is that of {dossier}, but the name read is “{emetteur}”: the reading contradicts itself, the direction must be confirmed.",
  "jugement.c.nom_contredit_mf":
    "The issuer's tax ID ({matricule}) is not that of {dossier}, but the name read is “{emetteur}”: the reading contradicts itself, the direction must be confirmed.",
  "jugement.c.vente_contredite":
    "The document is read as a SALE, but it is issued by {emetteur}, not by {dossier}: the direction must be confirmed.",
  "jugement.c.achat_contredit":
    "The document is read as a PURCHASE, but it is issued by {dossier}: the direction must be confirmed.",
  "jugement.c.doublon_strict":
    "Exact duplicate: the same file, byte for byte, has already been received.",
  "jugement.c.doublon_probable":
    "Same issuer and same number ({numero}) as another document: a second photo of the same invoice, or a reissued invoice; to be compared before any entry.",
  "jugement.c.doublon_aucun":
    "No other document has the same file, nor the same issuer with the same number, or the same date and total.",
  "jugement.c.date_non_lue":
    "The document date was not read: to be entered, it determines the period.",
  "jugement.c.date_future":
    "Date to be specified: {date} falls in a VAT period after the document was received ({recue}).",
  "jugement.c.date_apres":
    "The document is dated {date}, after it was received on {recue}, in the same VAT period: to be checked.",
  "jugement.c.date_aberrante":
    "Date to be specified: the document is dated {date}, {ecart} days before it was received on {recue} (over {seuil} days): a misread date, or a financial year already closed.",
  "jugement.c.date_ancienne":
    "The document is dated {date} and was only received on {recue}, {ecart} days later: to be checked before filing it under a month.",
  "jugement.c.date_ok": "Dated {date}, received on {recue}.",
  "jugement.c.pages_non_lues":
    "Pages of the document not read: {n}. Nothing on them is proven; to be read again.",
  "jugement.c.lecture_bloquante": "Reading too uncertain for {champs} (below {seuil}).",
  "jugement.c.lecture_incertaine":
    "Uncertain reading for {champs} (below {seuil}): to be read again.",
  "jugement.c.lecture_fermee": "{champs}: confirmed by the invoice's arithmetic.",
  "jugement.c.lecture_ok": "All the fields read are above the {seuil} threshold.",
  "jugement.c.lecture_sans_objet": "No per-field confidence to assess.",
  "jugement.c.change_sans_regle":
    "no exchange rule in the reference data to convert {devise} into {vers}",
  "jugement.c.change_sans_date":
    "document date to be entered: the {devise}/{vers} rate is read on that date",
  "jugement.c.change_a_saisir": "{devise}/{vers} rate of {date} to be entered",
  "jugement.c.change_ok": "exchange rate {date} {source}",
  "jugement.c.tva_exclue":
    "VAT possibly not deductible ({bases}): {articles}. The proposed entry keeps it in the cost; the accountant says what the vehicle is used for.",
  "jugement.c.immo_susceptible": "Item that may be a fixed asset: {articles}.",
  "jugement.c.immo_lot":
    "Batch of identical items: each is {seuil} or less, the total is above it: {articles}.",
  "jugement.c.immo_illisible":
    "Unreadable description (text lost): one item whose nature cannot be checked.",
  "jugement.c.immo_illisibles":
    "Unreadable description (text lost): {n} items whose nature cannot be checked.",
  "jugement.c.immo_a_trancher":
    "Its nature is not guessed: kept for the business, resold, or a service. Specify it in “Nature of the purchase”; no account is suggested before that.",
  "jugement.c.immo_actif_ht":
    "Low-value item (at most {seuil} before tax): {articles}. It is recorded as an asset and depreciated 100% in the year of use.",
  "jugement.c.immo_charge_ht":
    "Low-value item (at most {seuil} before tax): {articles}. The accountant's setting records it as an expense.",
  "jugement.c.immo_actif_ttc":
    "Low-value item (at most {seuil} tax included): {articles}. It is recorded as an asset and depreciated 100% in the year of use.",
  "jugement.c.immo_charge_ttc":
    "Low-value item (at most {seuil} tax included): {articles}. The accountant's setting records it as an expense.",
  "jugement.c.immo_charge_condition":
    "The tax authority accepts full deduction provided the item is recorded as an asset.",
  "jugement.v.comptabilisable": "to be recorded",
  "jugement.v.reserve": "to be recorded with a reservation",
  "jugement.v.rapprocher": "to be compared",
  "jugement.v.anomalie": "anomaly to report",
  "jugement.v.rejet": "to be rejected",
  "jugement.rien": "No entry is proposed: {raison}.",
  "jugement.champ.lignes": "VAT lines",
  "jugement.champ.totaux": "totals",
  "jugement.r.non_lue": "This document has not been read yet.",
  "jugement.r.hors_pack": "no tax rules are in force on {date}, the document date must be checked",
  "jugement.r.verdict": "the document is “{verdict}”",
  "jugement.r.devise_a_confirmer": "the document currency must be confirmed",
  "jugement.r.devise_non_decidee": "the document currency is not settled",
  "jugement.r.conversion_a_saisir":
    "invoice in {devise}, books kept in {vers}: converted amount to be entered",
  "jugement.r.base_non_lue": "a base was not read",
  "jugement.r.droit_non_lu": "a duty other than VAT was not read",
  "jugement.r.desequilibre": "The entry does not balance: {motifs}",
  "jugement.r.a_completer": "to be completed: {champs}",
  "jugement.r.compte_manquant": "the parameters have no account for this type of document",
  "jugement.r.cours_change":
    "the exchange rate has changed since the document was assessed; it is waiting to be assessed again",
  "jugement.r.reglage_change":
    "an accounting setting decided by the accountant has changed since the document was assessed; it is waiting to be assessed again",
  "jugement.r.devise_inconnue": "unknown currency “{devise}”",
  "jugement.r.comptes_tva":
    "Two accounting teams designate different VAT accounts for this file: settle it at file level.",
  "jugement.r.avoir_en_devise":
    "a credit note in a foreign currency takes the rate of its invoice: link the invoice, in the same currency",
  "jugement.r.avoir_sans_facture": "original invoice to be linked or recorded",
  "jugement.r.avoir_incomplet": "the reading of the credit note is incomplete",
  "jugement.r.avoir_excede_la_facture":
    "the credit note exceeds its original invoice (in total, on a rate or on a duty)",
  "jugement.r.avoir_hors_facture":
    "the credit note carries a rate or a duty that its original invoice does not have",
  "jugement.r.avoir_desequilibre": "the credit note entry would not balance",
  "jugement.r.facture_illisible": "the entry of the original invoice cannot be read as an invoice",
  "jugement.r.droit_au_cout_non_attribue":
    "the duty added to the cost of the original invoice is not found on any of its lines",
  "jugement.conversion.regle_inconnue": "unknown rule for the conversion difference: “{regle}”",
  "jugement.conversion.desequilibre":
    "the invoice does not add up in its own currency: bases, VAT and duties make {somme}, the total is {total}",
  "jugement.conversion.ecart": "conversion difference {ecart} beyond its limit {borne}",
  "jugement.conversion.signe": "the conversion would change the sign of a base",
  "jugement.pivot.OK": "entry balanced and consistent",
  "jugement.pivot.UNBALANCED": "out of balance: debit {debit}, credit {credit}",
  "jugement.pivot.MISSING_TAX_RATE": "no rate applicable on {document_date} for {tax_code}",
  "jugement.pivot.TAX_RATE_MISMATCH":
    "inconsistent VAT for {tax_code}: expected {expected}, read {actual}",
  "jugement.pivot.FISCAL_CHARGE_MISMATCH":
    "duty “{charge_code}” different from the applicable scale: read {actual}, expected {expected}",
  "jugement.pivot.LOW_CONFIDENCE":
    "reading confidence {confidence}, below the threshold {threshold}",
  "jugement.pivot.MISSING_ACCOUNT_MAPPING":
    "no account in the rules in force for the duty “{charge_code}”",
  "jugement.pivot.ROUNDING_WITHIN_TOLERANCE": "rounding difference {gap}",
  "jugement.pivot.CURRENCY_UNSUPPORTED": "currency not supported",
  "jugement.pivot.RESIDUAL_UNEXPLAINED":
    "unexplained remainder {residual} between the printed total and before tax + VAT",
  "jugement.pivot.RESIDUAL_MATCHED_PACK_CHARGE":
    "remainder equal to a duty set by the rules in force",
};
