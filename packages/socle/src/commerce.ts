/**
 * LES MÉTHODES QUI VENDENT — refusées à l'application installée depuis un
 * store (règles de Google Play sur les biens numériques, décision du
 * 22 octobre 2026). Le paiement, les prix, les offres, les recharges et
 * l'acceptation d'un abonnement se font sur le web et la PWA. UNE liste,
 * lue par le serveur (refus 403 à une coque, `apps/api/src/app.ts`) et par la
 * CI (`outils/coque-sans-commerce.mjs` : aucun de ces noms dans le bundle de
 * la coque). Une méthode commerciale ajoutée au dépôt `facturation` s'ajoute
 * ici ; `la-coque-ne-vend-rien.test.ts` vérifie que chaque nom existe.
 */
export const METHODES_COMMERCIALES: ReadonlySet<string> = new Set([
  "mesOffres",
  "monteeDevis",
  "prixTtc",
  "mesPrixEnPlus",
  "societeEnPlusDevis",
  "monReport",
  "monEssai",
  "monEcheance",
  "maPause",
  "monSolde",
  "monAnnuel",
  "souscrireAnnuel",
  "changerForfait",
  "mesPaiements",
  "payerEnLigne",
  "moyensDePaiementEnLigne",
  "payerFacture",
  "payerLaLicence",
  "reglementsAPayer",
  "mesFactures",
  "verifierPaiement",
  "simulerPaiement",
  "paliersDeRecharge",
  "mesRecharges",
  "acheterRecharge",
  "retirerRecharge",
  "maRechargeAutomatique",
  "reglerRechargeAutomatique",
  "abonnementsPourMoi",
  "repondreAbonnement",
  "offresDuCabinet",
  "proposerAbonnement",
  "abonnementsDuCabinet",
  "facturesDuCabinet",
  "relevesDuCabinet",
  "lignesDeFacture",
  "changerOffreAbonnement",
  "arreterAbonnement",
  "descentePourMoi",
  "repondreDescente",
  "maDescente",
  "annulerDescente",
  "resilierAbonnement",
  "maResiliation",
  "annulerResiliation",
  "reactiverAbonnement",
  "payeurDuPaiement",
]);
