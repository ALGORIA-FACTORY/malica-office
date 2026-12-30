/**
 * La facture de Malica Office, prête à dessiner — chaque texte dans la langue du lecteur.
 *
 * ================================================================= POURQUOI
 *
 * Le PDF (`capabilities/facture-pdf.ts`) ne décide de rien : il pose des textes à leur place.
 * Ce module prépare ces textes depuis ce que la base a rendu (`factureDetail`) : les libellés
 * du dictionnaire, les montants et les dates mis en forme, le montant en toutes lettres par le
 * Socle, avec les noms de la devise lus en base (R4). Aucun chiffre n'est inventé : le seul
 * calcul est le « Total TTC hors timbre », somme exacte (Socle) du HT et de la TVA que la
 * facture porte.
 *
 * Une facture sans émetteur au jour de son émission ne s'imprime pas : on le dit, on ne met
 * pas un émetteur de repli (R4).
 *
 * La note d'honoraires d'une comptabilité (`noteDHonorairesImprimable`, recette E-02) passe par
 * la même mise en page : l'émetteur est la comptabilité, pas ALGORIA — ni monogramme, ni RIB
 * de Malica. Elle n'imprime que ce que la note porte en base : aucune mention n'est ajoutée.
 */
import type { MessageKey } from "@/i18n";
import { jourOuInstant, montant, quantite } from "@/lib/lisible";
import type { LangueDesLettres } from "@malica/socle/montant-ecrit-en-lettres";
import { ecrireLeMontantEnLettres } from "@malica/socle/montant-ecrit-en-lettres";
import type {
  EtatDeFacture,
  FactureDetaillee,
  FactureHonorairesDossier,
} from "@malica/socle/ports/repositories";
import { enUnitesExactes, estNul, sommeDecimale } from "@malica/socle/somme-decimale";

type Traduire = (cle: MessageKey, valeurs?: Record<string, string | number>) => string;

/** Le signal du point devant le numéro : la couleur fonctionnelle de l'état de la facture. */
export type SignalDeFacture = "succes" | "erreur" | "alerte" | "neutre";

interface LigneImprimable {
  libelle: string;
  quantite: string;
  prixUnitaire: string;
  montant: string;
}

export interface FactureImprimable {
  numero: string;
  signal: SignalDeFacture;
  marque: string;
  surtitre: string;
  titre: string;
  net: { libelle: string; montant: string; devise: string };
  /** DATE, ÉCHÉANCE, RÉF., DEVISE : un libellé, une valeur. */
  meta: { libelle: string; valeur: string }[];
  de: { titre: string; nom: string; lignes: string[] };
  a: { titre: string; nom: string; lignes: string[] };
  colonnes: { designation: string; quantite: string; prixUnitaire: string; montant: string };
  lignes: LigneImprimable[];
  totaux: { libelle: string; valeur: string; fort?: boolean }[];
  /** « Arrêtée la présente facture à la somme de : … » ; nul si la devise n'a pas ses noms. */
  arretee: string | null;
  objet: { titre: string; texte: string };
  conditions: { titre: string; lignes: string[] };
  banque: { titre: string; lignes: { libelle: string; valeur: string }[] } | null;
  pied: { gauche: string; droite: string };
  /** Le nom du fichier remis. */
  fichier: string;
  /** Un aperçu de la tour, jamais une facture : le filigrane le dit. */
  specimen: string | null;
}

/** Le moyen d'un encaissement, dit dans la langue du lecteur. */
const MOYEN: Record<string, MessageKey> = {
  carte: "facture.pdf.moyen.carte",
  portefeuille: "facture.pdf.moyen.portefeuille",
  virement: "facture.pdf.moyen.virement",
  cheque: "facture.pdf.moyen.cheque",
  especes: "facture.pdf.moyen.especes",
  compensation: "facture.pdf.moyen.compensation",
  autre: "facture.pdf.moyen.autre",
};

const SIGNAL: Record<EtatDeFacture, SignalDeFacture> = {
  payee: "succes",
  en_retard: "erreur",
  irrecouvrable: "erreur",
  a_echoir: "alerte",
  partielle: "alerte",
  annulee: "neutre",
};

/** « 0.190000 » → « 19 », « 0.070000 » → « 7 », « 0.185000 » → « 18.5 » : la chaîne, sans flottant. */
export function pourcentDuTaux(taux: string): string {
  const unites = enUnitesExactes(taux, 6);
  const entier = unites / 10_000n;
  const reste = (unites % 10_000n).toString().padStart(4, "0").replace(/0+$/, "");
  return reste ? `${entier}.${reste}` : `${entier}`;
}

function langueDesLettres(locale: string): LangueDesLettres {
  if (locale.startsWith("ar")) return "ar";
  if (locale.startsWith("en")) return "en";
  return "fr";
}

/** Un identifiant (« 1234567/A/M/000 ») isolé de gauche à droite dans une phrase arabe. */
const isole = (v: string): string => `⁦${v}⁩`;

const nonVides = (xs: readonly (string | null | undefined)[]): string[] =>
  xs.map((x) => (x ?? "").trim()).filter((x) => x.length > 0);

/** Une date « AAAA-MM-JJ » lue de gauche à droite, sans les marques de direction d'`Intl`. */
function jourImprimable(iso: string, locale: string): string {
  // Le canevas déplacerait les marques qu'`Intl` pose en arabe (« 232026/11/ »).
  return jourOuInstant(iso, locale, { day: "2-digit", month: "2-digit", year: "numeric" }).replace(
    /[‎‏؜]/g,
    "",
  );
}

/** Le moyen d'un encaissement ou d'un règlement, dit dans la langue du lecteur. */
const moyenDit = (t: Traduire, moyen: string) => t(MOYEN[moyen] ?? "facture.pdf.moyen.autre");

/** La facture prête à dessiner ; lève `facture.pdf.sans_emetteur` sans émetteur. */
export function factureImprimable(
  d: FactureDetaillee,
  t: Traduire,
  locale: string,
  specimen = false,
): FactureImprimable {
  const e = d.entete.emetteur;
  if (!e) throw new Error("facture.pdf.sans_emetteur");
  const exposant = d.entete.exposant ?? 3;
  const jour = (iso: string) => jourImprimable(iso, locale);
  const somme = (v: string) => montant(v, locale);

  const noms = d.entete.lettres?.[langueDesLettres(locale)];
  let lettres: string | null = null;
  if (noms) {
    try {
      // La somme d'un avoir s'écrit sans son signe : le document dit déjà qu'il est un avoir.
      lettres = ecrireLeMontantEnLettres(
        d.montant_ttc.replace(/^-/, ""),
        exposant,
        langueDesLettres(locale),
        noms,
      );
    } catch {
      lettres = null;
    }
  }

  // Réglée : chaque encaissement se dit (« Réglée le … par carte bancaire, réf. … ») et la facture
  // n'imprime pas de coordonnées bancaires — il n'y a rien à virer. À régler : l'échéance et le RIB.
  // Un avoir n'attend aucun règlement : ni échéance, ni RIB, ni « net à payer ».
  const avoir = d.entete.avoir ?? null;
  const reglee = d.etat === "payee";
  const reglements = (d.reglements ?? []).map((r) =>
    t(r.reference ? "facture.pdf.reglee.ref" : "facture.pdf.reglee", {
      date: jour(r.le),
      moyen: moyenDit(t, r.moyen),
      ...(r.reference ? { reference: r.reference } : {}),
    }),
  );
  const banque = reglee || avoir ? null : d.entete.banque;
  const ligneBanque = (libelle: MessageKey, valeur: string | null) =>
    valeur ? { libelle: t(libelle), valeur } : null;

  return {
    numero: d.numero,
    signal: d.etat ? SIGNAL[d.etat] : "neutre",
    marque: t("facture.pdf.marque"),
    surtitre: t(avoir ? "facture.pdf.note.avoir.surtitre" : "facture.pdf.surtitre"),
    titre: t(avoir ? "facture.pdf.note.avoir.titre" : "facture.pdf.titre"),
    net: {
      libelle: t(avoir ? "facture.pdf.avoir.net" : "facture.pdf.net"),
      montant: somme(d.montant_ttc),
      devise: d.devise,
    },
    meta: [
      { libelle: t("facture.pdf.date"), valeur: jour(d.emise_le) },
      ...(avoir ? [] : [{ libelle: t("facture.pdf.echeance"), valeur: jour(d.echeance_le) }]),
      { libelle: t("facture.pdf.ref"), valeur: d.reference_abonne ?? "—" },
      { libelle: t("facture.pdf.devise"), valeur: d.devise },
    ],
    de: {
      titre: t("facture.pdf.de"),
      nom: e.nom,
      lignes: [
        ...nonVides((e.adresse ?? "").split("\n")),
        ...(e.matricule ? [t("facture.pdf.mf", { mf: isole(e.matricule) })] : []),
        ...(e.rne ? [t("facture.pdf.rne", { rne: isole(e.rne) })] : []),
      ],
    },
    a: {
      titre: t("facture.pdf.a"),
      nom: d.client.nom,
      lignes: [
        ...(d.client.destinataire && d.client.destinataire !== d.client.nom
          ? [t("facture.pdf.attention", { nom: d.client.destinataire })]
          : []),
        ...nonVides((d.client.adresse ?? "").split("\n")),
        ...(d.client.matricule ? [t("facture.pdf.mf", { mf: isole(d.client.matricule) })] : []),
      ],
    },
    colonnes: {
      designation: t("facture.pdf.designation"),
      quantite: t("facture.pdf.qte"),
      prixUnitaire: t("facture.pdf.pu"),
      montant: t("facture.pdf.montantHt"),
    },
    lignes: d.lignes.map((l) => ({
      libelle: l.libelle,
      quantite: quantite(l.quantite, locale),
      prixUnitaire: somme(l.prix_unitaire),
      montant: somme(l.montant_ht),
    })),
    totaux: [
      { libelle: t("facture.pdf.totalHt"), valeur: somme(d.montant_ht) },
      {
        libelle: t("facture.pdf.tva", { taux: montant(pourcentDuTaux(d.taux_tva), locale) }),
        valeur: somme(d.montant_tva),
      },
      {
        libelle: t("facture.pdf.totalTtc"),
        valeur: somme(sommeDecimale([d.montant_ht, d.montant_tva], exposant)),
      },
      // Le timbre d'un avoir n'est pas dans son total : la mention du pied le dit.
      ...(avoir && enUnitesExactes(d.timbre, exposant) === 0n
        ? []
        : [{ libelle: t("facture.pdf.timbre"), valeur: somme(d.timbre) }]),
      {
        libelle: t(avoir ? "facture.pdf.avoir.total" : "facture.pdf.netAPayer", {
          devise: d.devise,
        }),
        valeur: somme(d.montant_ttc),
        fort: true,
      },
    ],
    arretee: lettres
      ? t(avoir ? "facture.pdf.avoir.arretee" : "facture.pdf.arretee", { lettres })
      : null,
    objet: {
      titre: t("facture.pdf.objet"),
      // La facture du mois d'une comptabilité n'a pas UNE période : chaque ligne porte la sienne.
      texte: avoir
        ? t("facture.pdf.avoir.objet", {
            numero: isole(avoir.origine_numero),
            date: jour(avoir.origine_le),
            raison: avoir.raison,
          })
        : d.couvre_du && d.couvre_au
          ? t("facture.pdf.objet.texte", {
              offre: d.offre_libelle ?? d.offre_code ?? "",
              du: jour(d.couvre_du),
              // `couvre_au` est exclu : le dernier jour couvert est la veille.
              au: jour(veille(d.couvre_au)),
            })
          : t("facture.pdf.objet.mois", {
              mois: jourOuInstant(d.periode, locale, { month: "long", year: "numeric" }),
            }),
    },
    conditions: {
      titre: t(avoir ? "facture.pdf.avoir.mentions" : "facture.pdf.conditions"),
      lignes: avoir
        ? [
            avoir.mention,
            ...(enUnitesExactes(avoir.timbre_declare, exposant) > 0n
              ? [
                  t("facture.pdf.avoir.timbre", {
                    montant: somme(avoir.timbre_declare),
                    devise: d.devise,
                  }),
                ]
              : []),
          ]
        : reglee
          ? reglements
          : [
              ...nonVides((d.entete.conditions_paiement ?? "").split("\n")),
              ...reglements,
              t("facture.pdf.conditions.echeance", { date: jour(d.echeance_le) }),
            ],
    },
    banque: banque
      ? {
          titre: t("facture.pdf.banque"),
          lignes: [
            ligneBanque("facture.pdf.banque.titulaire", banque.titulaire),
            ligneBanque("facture.pdf.banque.banque", banque.banque),
            ligneBanque("facture.pdf.banque.agence", banque.agence),
            ligneBanque("facture.pdf.banque.rib", banque.rib),
            ligneBanque("facture.pdf.banque.iban", banque.iban),
            ligneBanque("facture.pdf.banque.bic", banque.bic),
            ligneBanque("facture.pdf.banque.devise", banque.devise),
          ].filter((l): l is { libelle: string; valeur: string } => l !== null),
        }
      : null,
    pied: {
      gauche: nonVides([
        e.nom,
        e.matricule ? t("facture.pdf.mf", { mf: isole(e.matricule) }) : null,
        e.site_web,
      ]).join(" · "),
      droite: t("facture.pdf.signature"),
    },
    fichier: `${d.numero}.pdf`,
    specimen: specimen ? t("facture.pdf.specimen") : null,
  };
}

/**
 * La note d'honoraires d'une comptabilité, prête à dessiner (recette E-02).
 *
 * Seulement une note numérotée : un brouillon ne s'imprime pas. Les montants, le taux et le
 * droit fixe sont ceux que la base a figés à l'émission ; rien n'est recalculé, sinon le « Total
 * TTC hors timbre », somme exacte du HT et de la TVA, comme sur la facture de Malica.
 * `aujourdhui` (« AAAA-MM-JJ ») ne sert qu'à la couleur du point : à échoir ou en retard.
 */
export function noteDHonorairesImprimable(
  f: FactureHonorairesDossier,
  t: Traduire,
  locale: string,
  aujourdhui: string,
): FactureImprimable {
  if (!f.numero || !f.emiseLe) throw new Error("facture.pdf.note.non_emise");
  const jour = (iso: string) => jourImprimable(iso, locale);
  const somme = (v: string) => montant(v, locale);
  const avoir = f.avoirDe !== null;
  const signal: SignalDeFacture =
    f.statut === "payee"
      ? "succes"
      : f.statut === "annulee" || avoir
        ? "neutre"
        : f.echeanceLe !== null && f.echeanceLe < aujourdhui
          ? "erreur"
          : "alerte";
  const encaissements = f.encaissements.map((r) =>
    t(r.reference ? "facture.pdf.reglee.ref" : "facture.pdf.reglee", {
      date: jour(r.encaisseLe),
      moyen: moyenDit(t, r.moyen),
      ...(r.reference ? { reference: r.reference } : {}),
    }),
  );
  const identite = (p: { adresse: string | null; legalId: string | null }) => [
    ...nonVides((p.adresse ?? "").split("\n")),
    ...(p.legalId ? [t("facture.pdf.mf", { mf: isole(p.legalId) })] : []),
  ];
  // Un client non établi facturé sans TVA : la note en dit la raison.
  const exportation = f.client.statut === "non_etabli" && estNul(f.totalTva);

  return {
    numero: f.numero,
    signal,
    marque: f.cabinet.name,
    surtitre: t(avoir ? "facture.pdf.note.avoir.surtitre" : "facture.pdf.note.surtitre"),
    titre: t(avoir ? "facture.pdf.note.avoir.titre" : "facture.pdf.note.titre"),
    net: { libelle: t("facture.pdf.net"), montant: somme(f.totalTtc), devise: f.devise },
    meta: [
      { libelle: t("facture.pdf.date"), valeur: jour(f.emiseLe) },
      {
        libelle: t("facture.pdf.echeance"),
        valeur: f.echeanceLe && !avoir ? jour(f.echeanceLe) : "—",
      },
      { libelle: t("facture.pdf.devise"), valeur: f.devise },
    ],
    de: { titre: t("facture.pdf.de"), nom: f.cabinet.name, lignes: identite(f.cabinet) },
    a: { titre: t("facture.pdf.a"), nom: f.client.name, lignes: identite(f.client) },
    colonnes: {
      designation: t("facture.pdf.designation"),
      quantite: t("facture.pdf.qte"),
      prixUnitaire: t("facture.pdf.pu"),
      montant: t("facture.pdf.montantHt"),
    },
    lignes: f.lignes.map((l) => ({
      libelle: l.libelle,
      quantite: quantite(l.quantite, locale),
      prixUnitaire: somme(l.prixUnitaire),
      montant: somme(l.montantHt),
    })),
    totaux: [
      { libelle: t("facture.pdf.totalHt"), valeur: somme(f.totalHt) },
      {
        libelle: t("facture.pdf.tva", { taux: montant(pourcentDuTaux(f.tauxTva), locale) }),
        valeur: somme(f.totalTva),
      },
      {
        libelle: t("facture.pdf.totalTtc"),
        valeur: somme(sommeDecimale([f.totalHt, f.totalTva])),
      },
      { libelle: f.droitsLibelle ?? t("facture.pdf.timbre"), valeur: somme(f.droitsFixes) },
      {
        libelle: t("facture.pdf.netAPayer", { devise: f.devise }),
        valeur: somme(f.totalTtc),
        fort: true,
      },
    ],
    // Les noms de la devise ne voyagent pas avec la note : pas de montant en lettres inventé.
    arretee: null,
    objet: {
      titre: t("facture.pdf.objet"),
      texte: nonVides([
        f.origine
          ? `${t("cab.hono.avoir.origine", { numero: isole(f.origine.numero), date: jour(f.origine.emiseLe) })}.`
          : null,
        t("facture.pdf.note.objet", { du: jour(f.periodeDu), au: jour(f.periodeAu) }),
        exportation ? `${t("cab.hono.exportation")}.` : null,
      ]).join(" "),
    },
    conditions: {
      titre: t("facture.pdf.conditions"),
      lignes:
        f.statut === "emise" && !avoir && f.echeanceLe
          ? [...encaissements, t("facture.pdf.conditions.echeance", { date: jour(f.echeanceLe) })]
          : encaissements,
    },
    banque: null,
    pied: {
      gauche: nonVides([
        f.cabinet.name,
        f.cabinet.legalId ? t("facture.pdf.mf", { mf: isole(f.cabinet.legalId) }) : null,
      ]).join(" · "),
      droite: "",
    },
    fichier: `${f.numero}.pdf`,
    specimen: null,
  };
}

/** La veille d'une date du Socle (« 2026-12-20 » → « 2026-12-19 »), en UTC. */
function veille(iso: string): string {
  const jour = new Date(`${iso}T00:00:00Z`);
  jour.setUTCDate(jour.getUTCDate() - 1);
  return jour.toISOString().slice(0, 10);
}
