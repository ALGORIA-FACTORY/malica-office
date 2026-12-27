/**
 * Les lectures du dossier ajoutées à « Parler à Malica » : ce que chacune dit, ce qu'elle tait, et
 * ce qu'elle refuse. Sans base ni réseau : l'API est un dossier fictif, les moteurs sont les vrais.
 * Les droits réels de chaque rôle s'éprouvent sur la base (`lectures-selon-le-role.test.ts`).
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { ReglementDUneFacture } from "@malica/socle/ports/repositories";

import type { AppelApi } from "../appel-local.ts";
import { sansNumeroDeCompte } from "./outils-commun.ts";
import {
  DEFINITIONS,
  DEFINITIONS_POUR_UNE_COMPTABILITE,
  executerOutil,
  LECTURES_DES_OUTILS,
  type ContexteDesOutils,
} from "./outils.ts";

const SOCIETE = "11111111-1111-4111-8111-111111111111";
const CABINET = "99999999-9999-4999-8999-999999999999";
const AUJOURDHUI = "2026-11-10";

type Reponses = Record<string, unknown>;

/** Un dossier fictif : chaque lecture non prévue lève, chaque lecture faite doit être déclarée. */
function contexte(
  reponses: Reponses,
  options: {
    regard?: "collaborateur" | "societe_suivie" | "societe";
    kind?: "pme" | "cabinet";
  } = {},
): { ctx: ContexteDesOutils; appels: Array<{ nom: string; args: unknown[] }> } {
  const { regard = "societe", kind = "pme" } = options;
  const appels: Array<{ nom: string; args: unknown[] }> = [];
  const base: Reponses = {
    "referentiel.activePack": { id: "pack" },
    "referentiel.socleParams": { moneyDecimals: 3, stockMethode: "cump", stockQuantiteDecimals: 3 },
    "referentiel.moyensDePaiement": [{ code: "virement", libelle: "Virement" }],
    "acces.monAcces": {
      role: "essai",
      droits: regard === "collaborateur" ? [] : ["societe.tout_voir", "cabinet.abonnements"],
    },
    "conseil.contexte": {
      cabinetId: regard === "societe_suivie" ? CABINET : null,
      cabinetNom: regard === "societe_suivie" ? "Comptabilité d'essai" : null,
      appelantMembre: true,
    },
    "capture.contexteAssistant": {
      organisation: { id: SOCIETE, name: "Société d'essai", jurisdiction: "TN", currency: "TND" },
      pack: null,
      fiche: null,
      pieces: [],
      ecritures: [],
      lignes: [],
      echeances: [],
      motifs: [],
      roles: [],
      sousComptes: [],
      tiers: [],
      piece: null,
    },
  };
  const api: AppelApi = {
    async rpc<T>(depot: string, methode: string, args: unknown[] = []): Promise<T> {
      const nom = `${depot}.${methode}`;
      assert.ok(LECTURES_DES_OUTILS.has(nom), `${nom} n'est pas une lecture déclarée`);
      appels.push({ nom, args });
      const r = nom in reponses ? reponses[nom] : base[nom];
      if (r === undefined) throw new Error(`appel non prévu : ${nom}`);
      return (typeof r === "function" ? (r as (...a: unknown[]) => unknown)(...args) : r) as T;
    },
    async contenu() {
      throw new Error("le modèle ne lit jamais les octets d'une pièce (R2)");
    },
  };
  return {
    appels,
    ctx: {
      api,
      tenantId: kind === "cabinet" ? CABINET : SOCIETE,
      locale: "fr",
      organisation: { jurisdiction: "TN", currency: "TND", name: "Société d'essai", kind },
      aujourdhui: AUJOURDHUI,
      conseil: () => {
        throw new Error("le conseil ne devait pas être appelé");
      },
      idProposition: () => "p",
    },
  };
}

/** Le texte remis au modèle, espaces insécables ramenées à l'espace. */
async function lire(ctx: ContexteDesOutils, nom: string, entree: unknown = {}): Promise<string> {
  const r = await executerOutil(ctx, nom, entree);
  assert.ok(r.ok, r.ok ? "" : r.erreur);
  return r.sources
    .map((s) => `${s.titre}\n${s.texte}`)
    .join("\n\n")
    .replace(/[\u00a0\u202f]/g, " ");
}

async function refus(ctx: ContexteDesOutils, nom: string, entree: unknown = {}): Promise<string> {
  const r = await executerOutil(ctx, nom, entree);
  assert.equal(r.ok, false);
  return r.ok ? "" : r.erreur;
}

/* ---------------------------------------------------- règlements et impayés -- */

const piece = (id: string, kind: string, emetteur: string | null, autre: object = {}) => ({
  id,
  status: "lue",
  createdAt: "2026-10-05T08:00:00Z",
  vis: "entite",
  emetteur,
  dateDocument: "2026-10-05",
  kind,
  typeDeDocument: null,
  total: null,
  devise: "TND",
  ...autre,
});

const reglement = (
  pieceId: string,
  totalMineur: number | null,
  autre: Partial<ReglementDUneFacture> = {},
): ReglementDUneFacture => ({
  pieceId,
  devise: "TND",
  decimales: 3,
  totalMineur,
  avoirsMineur: 0,
  retenueMineur: 0,
  retenueAVerifier: false,
  avoir: false,
  doublon: false,
  client: null,
  echeance: null,
  reglements: [],
  ...autre,
});

const verse = (montantMineur: number, devise = "TND") => ({
  moyenCode: "virement",
  montantMineur,
  detteEteinteMineur: montantMineur,
  devise,
  payeLe: "2026-10-20",
  createdAt: "2026-10-20T08:00:00Z",
  eteint: false,
});

describe("reglements_et_impayes", () => {
  const FACTURES = {
    "capture.listAvecLecture": [
      piece("a", "facture_achat", "Alpha"),
      piece("b", "facture_achat", "Alpha"),
      piece("c", "facture_achat", "Bêta"),
      piece("d", "facture_achat", "Devise SARL"),
      piece("e", "facture_vente", "Nous"),
      piece("f", "facture_achat", "Avoir SA"),
      piece("g", "facture_achat", "Doublon SA"),
      piece("h", "facture_achat", "PRIVE SECRET", { vis: "personnel" }),
      piece("i", "facture_achat", "Sans total"),
    ],
    "capture.reglementsDesFactures": [
      reglement("a", 100_000, { echeance: "2026-11-01" }),
      reglement("b", 300_000, { reglements: [verse(120_000)], retenueMineur: 3_000 }),
      reglement("c", 50_000, { reglements: [verse(50_000)] }),
      reglement("d", 20_050, { devise: "EUR", decimales: 2 }),
      reglement("e", 700_000, { client: "Client Oméga", echeance: "2026-12-31" }),
      reglement("f", 40_000, { avoir: true }),
      reglement("g", 60_000, { doublon: true }),
      reglement("i", null),
    ],
  };

  it("dit le reste, l'avance et le retard, au millime, sans mêler deux devises", async () => {
    const { ctx, appels } = contexte(FACTURES);
    const t = await lire(ctx, "reglements_et_impayes", { limite: 20 });
    // Alpha : 100 + (300 − 3 de retenue − 120 versés) = 277.
    assert.match(t, /- Alpha : 277,000 TND \(2 factures\)/);
    assert.match(t, /- Devise SARL : 200,50 EUR \(1 facture\)/);
    assert.match(t, /réglée en partie : 1 facture, reste 177,000 TND/);
    assert.match(t, /échéance imprimée dépassée au 2026-11-10 : 1 facture, 100,000 TND/);
    assert.match(t, /FACTURES DE VENTE[^]*700,000 TND/);
    assert.match(t, /Client Oméga/);
    // Aucune somme ne réunit des dinars et des euros.
    assert.doesNotMatch(t, /477,500|297,050/);
    // La pièce personnelle n'est ni demandée ni dite.
    assert.doesNotMatch(t, /PRIVE SECRET/);
    const demandees = appels.find((a) => a.nom === "capture.reglementsDesFactures")!.args[1];
    assert.ok(!(demandees as string[]).includes("h"));
  });

  it("un avoir et un double ne sont pas des dettes ; un total non lu n'est pas zéro", async () => {
    const { ctx } = contexte(FACTURES);
    const t = await lire(ctx, "reglements_et_impayes", { etat: "toutes", limite: 20 });
    assert.match(t, /Avoirs, non comptés comme des factures à régler : 1/);
    assert.match(t, /Pièces en double, non comptées : 1/);
    assert.doesNotMatch(t, /Avoir SA|Doublon SA/);
    assert.match(t, /total non lu, hors des sommes : 1/);
  });

  it("« aucun règlement inscrit » n'est jamais dit « impayée »", async () => {
    const { ctx } = contexte(FACTURES);
    const t = await lire(ctx, "reglements_et_impayes");
    assert.match(t, /aucun règlement inscrit dans Malica/);
    assert.match(t, /Ne dis pas « impayée »/);
  });

  it("un tiers inconnu : aucun montant", async () => {
    const { ctx } = contexte(FACTURES);
    const t = await lire(ctx, "reglements_et_impayes", { tiers: "Zêta" });
    assert.match(t, /Aucune facture ne correspond/);
    assert.doesNotMatch(t, /\d,\d{3} TND/);
  });

  it("un collaborateur entend que ces nombres ne couvrent que ses pièces", async () => {
    const { ctx } = contexte(FACTURES, { regard: "collaborateur" });
    assert.match(await lire(ctx, "reglements_et_impayes"), /PÉRIMÈTRE PARTIEL/);
  });
});

/* --------------------------------------------------------------- la banque -- */

describe("releves_bancaires", () => {
  // Une suite de chiffres d'essai, sans clé valable : aucun compte réel.
  const NUMERO = "00000000000000000000";
  const COMPTES = [
    {
      id: "c1",
      label: `Banque d'essai ${NUMERO}`,
      devise: "TND",
      active: true,
      iban: `TN00${NUMERO}`,
    },
    { id: "c2", label: "Compte euros", devise: "EUR", active: true, iban: null },
  ];
  const LIGNES: Record<string, unknown[]> = {
    c1: [
      {
        id: "l1",
        at: "2026-10-02",
        label: `VIR ${NUMERO} CLIENT`,
        montant: "1000.000",
        reference: null,
        status: "rapprochee",
      },
      {
        id: "l2",
        at: "2026-10-09",
        label: "FRAIS DE TENUE",
        montant: "-12.500",
        reference: null,
        status: "ouverte",
      },
    ],
    c2: [
      {
        id: "l3",
        at: "2026-10-03",
        label: "SWIFT",
        montant: "80.00",
        reference: null,
        status: "ouverte",
      },
    ],
  };
  const BANQUE = {
    "banque.listAccounts": COMPTES,
    "banque.lines": (_t: string, c: string) => LIGNES[c],
    "banque.relevesLus": [
      {
        importable: true,
        compteId: "c1",
        entete: { banque: "BE", fin: "2026-10-31", soldeFinal: "4321.000" },
      },
      {
        importable: false,
        compteId: "c2",
        entete: { banque: "BE", fin: "2026-10-31", soldeFinal: "999.99" },
      },
    ],
  };

  it("sépare les entrées, les sorties et les devises ; le solde vient d'un relevé prouvé", async () => {
    const t = await lire(contexte(BANQUE).ctx, "releves_bancaires");
    assert.match(t, /Entrées : 1 000,000 TND \(1\)\. Sorties : 12,500 TND \(1\)/);
    assert.match(t, /dernier solde imprimé sur un relevé lu : 4 321,000 TND au 2026-10-31/);
    // Le relevé en euros ne se prouve pas : son solde n'est pas dit.
    assert.doesNotMatch(t, /999/);
    assert.match(t, /solde : inconnu/);
  });

  it("aucun numéro de compte ne part au modèle", async () => {
    const t = await lire(contexte(BANQUE).ctx, "releves_bancaires");
    assert.ok(!t.includes(NUMERO));
    assert.match(t, /\[numéro masqué\]/);
  });

  it("sans compte : aucun montant ; à un collaborateur : rien n'est lu", async () => {
    const vide = { "banque.listAccounts": [], "banque.relevesLus": [] };
    assert.match(await lire(contexte(vide).ctx, "releves_bancaires"), /Ne donne aucun montant/);
    const { ctx, appels } = contexte(BANQUE, { regard: "collaborateur" });
    assert.match(await refus(ctx, "releves_bancaires"), /pas ouvert au rôle/);
    assert.ok(!appels.some((a) => a.nom.startsWith("banque.")));
  });

  it("masque un IBAN et un RIB, laisse une date, un montant et une référence courte", () => {
    // Des numéros d'essai faits de zéros : ils ne désignent aucun compte.
    assert.equal(sansNumeroDeCompte("VIR TN00 0000 0000 0000 0000 0000"), "VIR [numéro masqué]");
    assert.equal(sansNumeroDeCompte("RIB 00 000 0000000000000 00"), "RIB [numéro masqué]");
    const garde = "CHQ 1234567 du 2026-10-05, 1250.500";
    assert.equal(sansNumeroDeCompte(garde), garde);
  });
});

/* ------------------------------------------- stock, livres, biens, retenues -- */

describe("etat_du_stock", () => {
  const ARTICLE = { designation: "Vis", unite: "kg", methode: "cump", devise: "TND", active: true };
  const STOCK = {
    "stocks.listItems": [
      { ...ARTICLE, id: "s1", reference: "V1" },
      { ...ARTICLE, id: "s2", reference: "V2" },
    ],
    "stocks.mouvements": [
      {
        itemId: "s1",
        sens: "entree",
        at: "2026-01-05",
        quantite: "10",
        coutUnitaire: "2.000",
        reference: null,
      },
      {
        itemId: "s1",
        sens: "entree",
        at: "2026-02-05",
        quantite: "10",
        coutUnitaire: "4.000",
        reference: null,
      },
      {
        itemId: "s1",
        sens: "sortie",
        at: "2026-03-05",
        quantite: "5",
        coutUnitaire: null,
        reference: null,
      },
      // Une sortie sans stock : l'article ne se calcule pas, les autres restent dits.
      {
        itemId: "s2",
        sens: "sortie",
        at: "2026-03-05",
        quantite: "5",
        coutUnitaire: null,
        reference: null,
      },
    ],
    "stocks.depreciations": [],
  };

  it("valorise au coût moyen, et dit l'article qui ne se calcule pas au lieu de le compter zéro", async () => {
    const t = await lire(contexte(STOCK).ctx, "etat_du_stock");
    assert.match(t, /V1, Vis : 15 kg, valeur 45,000 TND/);
    assert.match(t, /Valeur totale au coût, avant dépréciation : 45,000 TND/);
    assert.match(t, /V2, Vis : non calculable/);
    assert.match(t, /hors du total : 1/);
  });
});

describe("balance_comptable", () => {
  const ligne = (accountCode: string, debit: string, credit: string, dateEcriture: string) => ({
    ecritureId: "e",
    accountCode,
    libelle: "Essai",
    debit,
    credit,
    dateEcriture,
    journal: "ACH",
    taxCode: null,
  });
  const LIVRES = {
    "office.periodeLignes": [
      ligne("601", "100.000", "0", "2026-10-01"),
      ligne("401", "0", "119.000", "2026-10-01"),
      ligne("4366", "19.000", "0", "2026-10-01"),
      ligne("401", "119.000", "0", "2026-10-20"),
    ],
    "parametrage.plan": [
      { code: "401", libelle: "Fournisseurs" },
      { code: "601", libelle: "Achats" },
    ],
    "office.totauxParClasse": [
      { mois: "2026-10", classe: "6", debit: "100.000", credit: "0" },
      { mois: "2026-10", classe: "4", debit: "19.000", credit: "119.000" },
    ],
  };

  it("rend la balance, puis le grand livre du compte demandé", async () => {
    const t = await lire(contexte(LIVRES).ctx, "balance_comptable", { compte: "401" });
    assert.match(t, /401 Fournisseurs : débit 119,000 TND, crédit 119,000 TND, soldé/);
    assert.match(t, /Grand livre des comptes 401[^]*2 lignes sur 2/);
    assert.match(t, /sans report des soldes antérieurs/);
  });

  it("la société suivie n'a que des totaux par classe, et aucune écriture n'est demandée", async () => {
    const { ctx, appels } = contexte(LIVRES, { regard: "societe_suivie" });
    const t = await lire(ctx, "balance_comptable", { compte: "401" });
    assert.match(
      t,
      /classe 4 : débit 19,000 TND, crédit 119,000 TND, différence 100,000 TND au crédit/,
    );
    assert.match(t, /se demande à la comptabilité/);
    assert.ok(!appels.some((a) => a.nom === "office.periodeLignes"));
  });

  it("rien d'inscrit : aucun montant ; un collaborateur : refusé", async () => {
    const vide = { ...LIVRES, "office.periodeLignes": [] };
    assert.match(await lire(contexte(vide).ctx, "balance_comptable"), /ne donne aucun montant/);
    const { ctx } = contexte(LIVRES, { regard: "collaborateur" });
    assert.match(await refus(ctx, "balance_comptable"), /pas ouvert au rôle/);
  });
});

describe("immobilisations et retenues", () => {
  it("un bien : dotation, cumul et valeur nette sortent du moteur", async () => {
    const { ctx } = contexte({
      "immo.listAssets": [
        {
          id: "b1",
          label: "Machine d'essai",
          miseEnService: "2025-01-01",
          valeurBrute: "1000.000",
          valeurResiduelle: "0",
          method: "lineaire",
          dureeAnnees: 5,
          coefficient: "1",
          devise: "TND",
          status: "en_service",
        },
      ],
      "immo.dotations": [],
      "immo.depreciations": [],
      "immo.cessions": [],
    });
    const t = await lire(ctx, "immobilisations", { exercice: 2026 });
    assert.match(t, /amortissement 2026 200,000 TND \(prévu, pas encore constaté/);
    assert.match(t, /cumul 400,000 TND, valeur nette 600,000 TND/);
  });

  it("les retenues opérées et subies ne se mêlent pas ; aucune inscrite n'est pas « aucune due »", async () => {
    const lignes = [
      { dateEcriture: "2026-10-02", ecriture: "Loyer", sens: "operee", montant: "15.000" },
      { dateEcriture: "2026-10-09", ecriture: "Honoraires", sens: "operee", montant: "5.500" },
      { dateEcriture: "2026-10-09", ecriture: "Client", sens: "subie", montant: "7.000" },
    ];
    const t = await lire(contexte({ "office.retenuesDuMois": lignes }).ctx, "retenues_du_mois", {
      mois: "2026-10",
    });
    assert.match(t, /à verser à l'État : 20,500 TND \(2 lignes\)/);
    assert.match(t, /à récupérer : 7,000 TND \(1 ligne\)/);
    const vide = await lire(contexte({ "office.retenuesDuMois": [] }).ctx, "retenues_du_mois", {
      mois: "2026-10",
    });
    assert.match(vide, /ne prouve pas qu'il n'y en a pas/);
  });
});

/* ---------------------------------------------------- fiche, cours, documents -- */

describe("fiche_du_dossier, cours_de_change", () => {
  it("un régime inconnu se dit inconnu", async () => {
    const t = await lire(contexte({ "facturation.monForfait": null }).ctx, "fiche_du_dossier");
    assert.match(t, /ne sont pas connus\. Ne les suppose pas/);
    assert.match(t, /Comptabilité mandatée : aucune/);
  });

  it("un cours porte sa date et sa source ; sans cours, aucun taux", async () => {
    const cours = {
      cours: [
        {
          devise: "EUR",
          versDevise: "TND",
          date: "2026-11-09",
          taux: "3.4",
          unite: 1,
          source: "s",
          libelleOrigine: "essai",
        },
        {
          devise: "EUR",
          versDevise: "TND",
          date: "2026-11-01",
          taux: "3.3",
          unite: 1,
          source: "s",
          libelleOrigine: "essai",
        },
      ],
      sources: [{ code: "s", nom: "Source d'essai" }],
    };
    const t = await lire(contexte({ "office.coursDeChange": cours }).ctx, "cours_de_change");
    assert.match(t, /1 EUR = 3,4 TND, cours du 2026-11-09, source Source d'essai/);
    assert.doesNotMatch(t, /3,3 /);
    const vide = { "office.coursDeChange": { cours: [], sources: [] } };
    assert.match(await lire(contexte(vide).ctx, "cours_de_change"), /ne donne aucun taux/);
  });
});

/* -------------------------------------------------------- pour une comptabilité -- */

describe("une comptabilité interroge le dossier d'un client", () => {
  const client = (tenantId: string, name: string, autre: object = {}) => ({
    tenantId,
    name,
    jurisdiction: "TN",
    currency: "TND",
    engagementStatus: "actif",
    archive: false,
    mandatDepuis: "2026-01-01",
    mandatJusquau: null,
    aTraiter: 2,
    parStatut: { lue: 2 },
    ...autre,
  });
  const CLIENTS = [
    client("a1", "Alpha Textile"),
    client("a2", "Alpha Négoce"),
    client("b1", "Bêta"),
    client("c1", "Fini", { mandatJusquau: "2026-06-30" }),
    client("d1", "Fermé"),
  ];
  const monter = () =>
    contexte(
      {
        "supervision.listClients": CLIENTS,
        "conseil.exigerEnvoiDeTexte": (_appelants: string[], dossiers: string[]) =>
          dossiers.filter((d) => d === "d1"),
        "conseil.contexte": { cabinetId: CABINET, appelantMembre: false },
        "office.retenuesDuMois": [],
      },
      { kind: "cabinet" },
    );
  const MOIS = { mois: "2026-10" };

  it("un nom exact ouvre ce dossier-là, et chaque source dit de qui elle parle", async () => {
    const { ctx, appels } = monter();
    const r = await executerOutil(ctx, "retenues_du_mois", { ...MOIS, client: "béta" });
    assert.ok(r.ok, JSON.stringify(r));
    assert.match(r.ok ? r.sources[0]!.texte : "", /Dossier du client « Bêta »/);
    assert.match(r.ok ? r.sources[0]!.cle : "", /^malica:client:b1:/);
    assert.equal(appels.find((a) => a.nom === "office.retenuesDuMois")!.args[0], "b1");
  });

  for (const [nom, attendu] of [
    ["alpha", /Plusieurs clients portent ce nom : Alpha Textile, Alpha Négoce/],
    ["Fini", /Aucun client suivi/],
    ["Inconnu", /Aucun client suivi/],
    ["Fermé", /interdit d'envoyer ses données/],
  ] as const) {
    it(`« ${nom} » n'ouvre aucun dossier`, async () => {
      const { ctx, appels } = monter();
      assert.match(await refus(ctx, "retenues_du_mois", { ...MOIS, client: nom }), attendu);
      assert.ok(!appels.some((a) => a.nom === "office.retenuesDuMois"));
    });
  }

  it("sans client nommé, la réponse dit que c'est le dossier de la comptabilité elle-même", async () => {
    const { ctx } = contexte({ "office.retenuesDuMois": [] }, { kind: "cabinet" });
    assert.match(await lire(ctx, "retenues_du_mois", MOIS), /comptabilité ELLE-MÊME/);
  });

  it("les honoraires suivent le droit de leur écran", async () => {
    const { ctx, appels } = contexte(
      { "acces.monAcces": { role: "essai", droits: ["societe.tout_voir"] } },
      { kind: "cabinet" },
    );
    assert.match(await refus(ctx, "honoraires_de_la_comptabilite"), /pas ouverts au rôle/);
    assert.ok(!appels.some((a) => a.nom.startsWith("honoraires.")));
  });

  it("les outils d'une comptabilité ne sont offerts qu'à elle", () => {
    const noms = (l: ReadonlyArray<{ name: string }>) => new Set(l.map((d) => d.name));
    const siens = [...noms(DEFINITIONS_POUR_UNE_COMPTABILITE)].filter(
      (n) => !noms(DEFINITIONS).has(n),
    );
    assert.deepEqual(siens.sort(), ["clients_de_la_comptabilite", "honoraires_de_la_comptabilite"]);
    for (const d of DEFINITIONS)
      assert.ok(!("client" in (d.input_schema["properties"] as object)), d.name);
  });
});
