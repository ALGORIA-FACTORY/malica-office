/**
 * Les lectures du dossier ajoutées à « Parler à Malica » : ce que chacune dit, ce qu'elle tait, et
 * ce qu'elle refuse. Sans base ni réseau : l'API est un dossier fictif, les moteurs sont les vrais.
 * Les droits réels de chaque rôle s'éprouvent sur la base (`lectures-selon-le-role.test.ts`).
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { ReglementDUneFacture } from "@malica/socle/ports/repositories";

import type { AppelApi } from "../appel-local.ts";
import { clientsDuFil, sansCesClients } from "./clients-du-fil.ts";
import {
  lisibleParLaPersonne,
  sansDonneePersonnelle,
  sansNumeroDeCompte,
} from "./outils-commun.ts";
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
  numero: null,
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
      reglement("e", 700_000, { client: "Client Oméga", numero: "V-77", echeance: "2026-12-31" }),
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
    assert.match(t, /Consigne : ne dis pas « impayée »/);
  });

  it("le total est celui de l'écran, retenue comprise, et le retard se compte en jours", async () => {
    const { ctx } = contexte({
      "capture.listAvecLecture": [
        // La correction d'une personne l'emporte sur le total que la base avait prouvé.
        piece("a", "facture_achat", "Alpha", { total: "120.000" }),
        // Retenue tranchée : `total` est le net, le TTC est à part.
        piece("b", "facture_achat", "Bêta", {
          total: "97.000",
          retenue: { montant: "3.000", totalTtc: "100.000" },
        }),
      ],
      "capture.reglementsDesFactures": [
        reglement("a", 100_000, { echeance: "2026-11-01" }),
        reglement("b", 100_000, { retenueMineur: 3_000 }),
      ],
    });
    const t = await lire(ctx, "reglements_et_impayes");
    assert.match(t, /- Alpha : 120,000 TND/);
    assert.match(t, /- Bêta : 97,000 TND/);
    assert.match(t, /DÉPASSÉE de 9 jours/);
  });

  it("une facture se demande par son numéro ou son identifiant ; une autre pièce n'en est pas une", async () => {
    const ID = "aaaaaaaa-0000-4000-8000-000000000001";
    const PV = "aaaaaaaa-0000-4000-8000-000000000002";
    const { ctx } = contexte({
      ...FACTURES,
      "capture.listAvecLecture": [
        ...FACTURES["capture.listAvecLecture"],
        piece(ID, "facture_achat", "Réglée SA"),
        piece(PV, "proces_verbal", "Nous"),
      ],
      "capture.reglementsDesFactures": (_t: string, ids: string[]) =>
        [
          ...FACTURES["capture.reglementsDesFactures"],
          reglement(ID, 9_000, { reglements: [verse(9_000)] }),
        ].filter((r) => ids.includes(r.pieceId)),
    });
    assert.match(await lire(ctx, "reglements_et_impayes", { tiers: "v-77" }), /Numéro : V-77/);
    const une = await lire(ctx, "reglements_et_impayes", { piece_id: ID });
    // Réglée, elle se dit quand même : la personne l'a désignée.
    assert.match(une, /Règlement inscrit : Virement, payé le 2026-10-20, 9,000 TND/);
    assert.doesNotMatch(une, /Alpha/);
    assert.match(
      await refus(ctx, "reglements_et_impayes", { piece_id: PV }),
      /n'est pas une facture/,
    );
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
    "capture.listAvecLecture": [piece("perso", "releve_bancaire", null, { vis: "personnel" })],
    "banque.listAccounts": COMPTES,
    "banque.lines": (_t: string, c: string) => LIGNES[c],
    "banque.relevesLus": [
      {
        pieceId: "r1",
        importees: [],
        importable: true,
        compteId: "c1",
        entete: { banque: "BE", fin: "2026-10-31", soldeFinal: "4321.000" },
      },
      {
        pieceId: "r2",
        importees: [],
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

  it("un relevé sans RIB lu suit ses lignes importées ; un relevé personnel ne dit rien", async () => {
    const releve = (pieceId: string, soldeFinal: string, fin: string) => ({
      pieceId,
      importees: [{ compteId: "c1" }],
      importable: true,
      compteId: null,
      entete: { banque: "BE", fin, soldeFinal },
    });
    const t = await lire(
      contexte({
        ...BANQUE,
        "banque.relevesLus": [
          releve("r1", "55.000", "2026-10-31"),
          releve("perso", "77777.000", "2026-11-05"),
        ],
      }).ctx,
      "releves_bancaires",
    );
    assert.match(t, /dernier solde imprimé sur un relevé lu : 55,000 TND au 2026-10-31/);
    assert.doesNotMatch(t, /77 777/);
  });

  it("aucun numéro de compte ne part au modèle", async () => {
    const t = await lire(contexte(BANQUE).ctx, "releves_bancaires");
    assert.ok(!t.includes(NUMERO));
    assert.match(t, /\[numéro masqué\]/);
  });

  it("sans compte : aucun montant ; à un collaborateur : rien n'est lu", async () => {
    const vide = {
      "capture.listAvecLecture": [],
      "banque.listAccounts": [],
      "banque.relevesLus": [],
    };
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

describe("ce qui identifie une personne ne part pas au modèle", () => {
  // Des numéros d'essai : ils ne désignent ni une personne ni un compte.
  it("masque l'adresse, le téléphone, la carte d'identité et le compte", () => {
    assert.equal(
      sansDonneePersonnelle("Écrire à essai.nom@exemple.test, tél : 00 000 000"),
      "Écrire à [adresse masquée], tél : [numéro masqué]",
    );
    assert.equal(sansDonneePersonnelle("CIN n° 00000000"), "CIN n° [numéro masqué]");
    assert.equal(sansDonneePersonnelle("+000 00 000 000"), "[numéro masqué]");
    assert.equal(
      sansDonneePersonnelle("00/000/0000000000000/00"),
      sansNumeroDeCompte("00/000/0000000000000/00"),
    );
  });

  it("masque un numéro annoncé autrement, espacé, ou écrit en arabe", () => {
    for (const t of [
      "Portable du gérant : 00.000.000",
      "WhatsApp 00-000-000",
      "هاتف : 00 000 000",
      "CNI 00 00 00 00",
      "بطاقة التعريف الوطنية 00000000",
      "(+000) 00 000 000",
    ]) {
      const rendu = sansDonneePersonnelle(t);
      assert.match(rendu, /\[numéro masqué\]/, t);
      assert.doesNotMatch(rendu, /\d{2}/, t);
    }
  });

  it("ne coupe ni un identifiant, ni un numéro de facture à zéros, ni un montant annoncé", () => {
    for (const t of [
      "piece_id : 0a1b2c3d-0061-4045-8123-000000000001",
      "Facture 0001234567",
      "Mobile : 12.345.678 XOF",
      "Téléphone : 12 345 678,500 TND",
    ])
      assert.equal(sansDonneePersonnelle(t), t);
  });

  it("laisse les montants, les dates, les identifiants et les numéros de facture", () => {
    for (const t of [
      "12345678-1234-4123-8123-123456789012",
      "HT 100.000, TVA 19.000, TTC 119.000",
      "Total 1 234 567 890,500 TND du 2026-10-01 au 2026-10-31",
      "01/10/2026 - 31/10/2026",
      "Référence : 2026100001234",
      "compte 411100, débit 1 000,000",
    ])
      assert.equal(sansDonneePersonnelle(t), t);
  });

  it("les consignes et les identifiants restent hors de l'écran", async () => {
    const t = await lire(
      contexte({
        "capture.listAvecLecture": [piece("a", "facture_achat", "Alpha")],
        "capture.reglementsDesFactures": [reglement("a", 100_000)],
      }).ctx,
      "reglements_et_impayes",
    );
    assert.match(t, /Consigne : /);
    assert.doesNotMatch(lisibleParLaPersonne(t), /Consigne|pour les outils/);
  });

  it("une pièce ouverte dit de quoi son TTC est fait, et ne laisse aucun écart à deviner", async () => {
    const ID = "aaaaaaaa-0000-4000-8000-000000000004";
    const ouvrir = (ttc: string) =>
      lire(
        contexte({
          "capture.dossier": {
            piece: { id: ID, tenantId: SOCIETE, status: "lue", documentKind: null, vis: "entite" },
            extraction: {
              contract: "extract.v1",
              payload: {
                totals: { base_ht: "200.000", vat: "38.000", ttc },
                other_charges: [{ code: "DROIT", label: "Droit d'essai", amount: "1.000" }],
              },
              flags: null,
            },
          },
        }).ctx,
        "piece_ouvrir",
        { piece_id: ID },
      );
    const juste = await ouvrir("239.000");
    assert.match(juste, /« Droit d'essai » : 1\.000/);
    assert.match(juste, /HT \+ TVA \+ autres montants = TTC, sans écart/);
    assert.match(await ouvrir("241.500"), /écart de 2\.5 entre le TTC/);
  });

  it("un mot introuvable parmi les pièces renvoie aux écritures avant de conclure", async () => {
    const { ctx } = contexte({
      "capture.listAvecLecture": [piece("a", "facture_achat", "Alpha")],
      "capture.reglementsDesFactures": [],
    });
    const rien = await lire(ctx, "pieces_chercher", { texte: "gardiennage" });
    assert.match(rien, /lis ecritures_proposees avant de dire/);
    assert.doesNotMatch(lisibleParLaPersonne(rien), /ecritures_proposees/);
    assert.doesNotMatch(await lire(ctx, "pieces_chercher", { texte: "alpha" }), /ecritures_pro/);
  });

  it("une pièce de l'espace personnel ne s'ouvre pas, même par son propriétaire", async () => {
    const ID = "aaaaaaaa-0000-4000-8000-000000000003";
    const { ctx, appels } = contexte({
      "capture.dossier": {
        piece: { id: ID, tenantId: SOCIETE, status: "lue", documentKind: null, vis: "personnel" },
        extraction: { contract: "x", payload: { issuer: "PRIVE SECRET" }, flags: null },
      },
      "office.ecrituresForPiece": [],
    });
    for (const [nom, entree] of [
      ["piece_ouvrir", { piece_id: ID }],
      ["ecritures_proposees", { piece_id: ID }],
      ["action_proposer", { action: "envoyer_au_cabinet", piece_id: ID, raison: "x" }],
    ] as const) {
      const r = await refus(ctx, nom, entree);
      assert.match(r, /espace personnel/, nom);
      assert.doesNotMatch(r, /SECRET/, nom);
    }
    assert.ok(!appels.some((a) => a.nom === "office.ecrituresForPiece"));
  });
});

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

  it("le mois en cours s'arrête aujourd'hui, et la réponse dit la date", async () => {
    const { ctx, appels } = contexte(LIVRES);
    const t = await lire(ctx, "balance_comptable", { du: "2026-10", au: "2026-11" });
    assert.match(t, new RegExp(`arrêtée au ${AUJOURDHUI}`));
    const lu = appels.find((a) => a.nom === "office.periodeLignes")!;
    assert.deepEqual(lu.args.slice(1), ["2026-10-01", AUJOURDHUI]);
  });

  it("rien d'inscrit : aucun montant ; un collaborateur : refusé", async () => {
    const vide = { ...LIVRES, "office.periodeLignes": [] };
    assert.match(await lire(contexte(vide).ctx, "balance_comptable"), /ne donne aucun montant/);
    const { ctx } = contexte(LIVRES, { regard: "collaborateur" });
    assert.match(await refus(ctx, "balance_comptable"), /pas ouvert au rôle/);
  });
});

describe("plan_comptable", () => {
  const compte = (code: string, libelle: string, officiel = true, ferme = false) => ({
    code,
    libelle,
    officiel,
    ferme,
  });
  const PLAN = {
    "parametrage.plan": [
      compte("2282", "Équipement de bureau"),
      compte("404", "Fournisseurs d'immobilisations"),
      compte("4011", "Fournisseurs d'exploitation"),
      compte("40119", "Fournisseurs - compte de la maison", false),
      compte("4012", "Fournisseurs - ancien compte", true, true),
      compte("43662", "TVA sur immobilisations"),
    ],
  };

  it("une demande rend le compte de chaque ligne, le mot le plus rare d'abord", async () => {
    const t = await lire(contexte(PLAN).ctx, "plan_comptable", {
      recherches: ["equipement de bureau", "TVA sur immobilisation", "fournisseur immobilisation"],
    });
    assert.match(t, /« equipement de bureau » :\n- 2282 Équipement de bureau/);
    assert.match(t, /« TVA sur immobilisation » :\n- 43662/);
    assert.match(t, /« fournisseur immobilisation » :\n- 404 /);
  });

  it("un début de numéro ouvre la classe, sans les comptes fermés ; des mots inconnus le disent", async () => {
    const t = await lire(contexte(PLAN).ctx, "plan_comptable", { recherches: ["401", "loyer"] });
    assert.match(t, /- 4011 Fournisseurs d'exploitation\n- 40119 /);
    assert.doesNotMatch(t, /ancien compte/);
    assert.match(t, /« loyer » : aucun compte/);
  });

  it("un collaborateur n'a que le plan officiel", async () => {
    const { ctx } = contexte(PLAN, { regard: "collaborateur" });
    const t = await lire(ctx, "plan_comptable", { recherches: ["401"] });
    assert.match(t, /4011/);
    assert.doesNotMatch(t, /maison/);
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

  it("un exercice clos en juin : l'amortissement suit l'exercice, et la réponse le nomme", async () => {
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
          cloture: "06-30",
          cloturesDotees: [],
        },
      ],
      "immo.dotations": [],
      "immo.depreciations": [],
      "immo.cessions": [],
    });
    const t = await lire(ctx, "immobilisations", { exercice: 2026 });
    assert.match(t, /exercice 2025\/26 clos le 2026-06-30/);
    assert.match(t, /cumul 300,000 TND, valeur nette 700,000 TND/);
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

  it("un versement à l'État ne se retranche pas de ce qui est retenu ; plusieurs mois se cumulent", async () => {
    const parMois: Record<string, unknown[]> = {
      "2026-09-01": [
        { dateEcriture: "2026-09-02", ecriture: "Loyer", sens: "operee", montant: "15.000" },
      ],
      "2026-10-01": [
        { dateEcriture: "2026-10-02", ecriture: "Loyer", sens: "operee", montant: "20.000" },
        { dateEcriture: "2026-10-15", ecriture: "Versement", sens: "operee", montant: "-15.000" },
      ],
    };
    const { ctx } = contexte({ "office.retenuesDuMois": (_t: string, m: string) => parMois[m] });
    const t = await lire(ctx, "retenues_du_mois", { mois: "2026-09", jusqua: "2026-10" });
    assert.match(t, /à verser à l'État : 35,000 TND \(2 lignes\)/);
    assert.match(t, /Versements à l'État[^:]*, à part : 15,000 TND \(1 ligne\)/);
    assert.match(
      await refus(ctx, "retenues_du_mois", { mois: "2025-01", jusqua: "2026-10" }),
      /12 mois au plus/,
    );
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
    const cours = [
      {
        devise: "EUR",
        versDevise: "TND",
        date: "2026-11-09",
        taux: "3.4",
        unite: 1,
        source: "Source d'essai",
        origine: "essai",
        ceJourSeul: true,
      },
    ];
    const { ctx, appels } = contexte({ "office.derniersCours": cours });
    const t = await lire(ctx, "cours_de_change");
    assert.match(t, /1 EUR = 3,4 TND, cours du 2026-11-09, source Source d'essai/);
    assert.match(t, /pour ce jour seulement/);
    await lire(ctx, "cours_de_change", { devise: "EUR", date: "2026-03-15" });
    // Un jour à venir n'a pas de cours : on lit celui d'aujourd'hui, et on le dit.
    assert.match(
      await lire(ctx, "cours_de_change", { date: "2027-01-01" }),
      /n'est pas encore arrivé/,
    );
    assert.deepEqual(
      appels.map((a) => a.args.slice(1, 3)),
      [
        [AUJOURDHUI, null],
        ["2026-03-15", "EUR"],
        [AUJOURDHUI, null],
      ],
    );
    const vide = { "office.derniersCours": [] };
    assert.match(await lire(contexte(vide).ctx, "cours_de_change"), /ne donne aucun taux/);
  });
});

/* ------------------------------------------------------- charges et ventes -- */

describe("charges_par_famille", () => {
  const article = (period: string, familleCode: string, totalHt: string, autre: object = {}) => ({
    pieceId: "p",
    ordinal: 1,
    designation: "Abonnement",
    quantity: null,
    unitPriceHt: null,
    totalHt,
    familleCode,
    familleSource: "pack",
    natureLibre: null,
    period,
    documentDate: `${period}-05`,
    ...autre,
  });
  const CHARGES = {
    "charges.familles": [
      { code: "telecom", label: "Télécom", isFallback: false, ordinal: 1 },
      { code: "autres", label: "Non classée", isFallback: true, ordinal: 9 },
    ],
    "charges.articles": [
      article("2026-10", "telecom", "30.000"),
      article("2026-09", "telecom", "20.000"),
      article("2026-10", "autres", "50.000", {
        natureLibre: "Gardiennage",
        designation: "Ronde de nuit",
      }),
    ],
    "charges.enAttenteDeDate": { pieces: 2 },
    "charges.enAttenteDeCours": { pieces: 1, devises: ["EUR"] },
  };
  const PERIODE = { du: "2026-09", au: "2026-10" };

  it("somme par famille et par mois, nomme comme l'écran, et dit ce qui n'est pas compté", async () => {
    const t = await lire(contexte(CHARGES).ctx, "charges_par_famille", PERIODE);
    assert.match(t, /HORS TAXES/);
    assert.match(t, /Total : 100,000 TND, 3 articles/);
    assert.match(t, /- Télécom : 50,000 TND, soit 50 % des charges \(2 articles\)/);
    assert.match(t, /- Gardiennage : 50,000 TND/);
    assert.match(t, /- 2026-09 : 20,000 TND\n- 2026-10 : 80,000 TND/);
    assert.match(t, /sans date lue[^\n]*: 2/);
    assert.match(t, /Pièces en EUR sans cours de change[^\n]*: 1/);
  });

  it("une famille, ou ce qui a été acheté, se détaille ; un mot inconnu ne donne aucun montant", async () => {
    const { ctx } = contexte(CHARGES);
    const une = await lire(ctx, "charges_par_famille", { ...PERIODE, famille: "telecom" });
    assert.match(une, /Total : 50,000 TND/);
    assert.match(une, /- 2026-10-05, Abonnement : 30,000 TND/);
    const achat = await lire(ctx, "charges_par_famille", { ...PERIODE, famille: "ronde" });
    assert.match(achat, /Aucune famille ne porte ce nom[^\n]*PARTIEL[^\n]*Télécom/);
    assert.match(achat, /Total : 50,000 TND/);
    const rien = await lire(ctx, "charges_par_famille", { ...PERIODE, famille: "zêta" });
    assert.match(rien, /ne donne aucun montant/);
    assert.doesNotMatch(rien, /\d,\d{3} TND/);
    // Un mot se cherche à son début : « de » n'est pas dans « Ronde », « onde » non plus.
    assert.match(
      await lire(ctx, "charges_par_famille", { ...PERIODE, famille: "onde" }),
      /ne donne aucun montant/,
    );
  });

  it("un collaborateur entend que ce sont ses pièces ; treize mois sont refusés", async () => {
    const { ctx } = contexte(CHARGES, { regard: "collaborateur" });
    assert.match(await lire(ctx, "charges_par_famille", PERIODE), /PÉRIMÈTRE PARTIEL/);
    assert.match(
      await refus(ctx, "charges_par_famille", { du: "2025-10", au: "2026-10" }),
      /12 mois au plus/,
    );
  });
});

describe("ventes_par_client", () => {
  const VENTES = {
    "capture.listAvecLecture": [
      piece("a", "facture_vente", "Nous", { total: "100.000" }),
      piece("b", "facture_vente", "Nous", {
        total: "297.000",
        retenue: { montant: "3.000", totalTtc: "300.000" },
        dateDocument: "2026-09-05",
      }),
      piece("c", "facture_vente", "Nous", { total: "40.000" }),
      piece("d", "facture_vente", "Nous", { total: "60.000" }),
      piece("e", "facture_vente", "Nous", { total: "10.00", devise: "EUR" }),
      piece("f", "facture_achat", "Fournisseur", { total: "5.000" }),
      piece("g", "facture_vente", "Nous", { total: "999.000", vis: "personnel" }),
      piece("h", "facture_vente", "Nous", { total: "1.000", dateDocument: null }),
    ],
    "capture.reglementsDesFactures": (_t: string, ids: string[]) =>
      [
        reglement("a", 100_000, { client: "Oméga" }),
        reglement("b", 300_000, { client: "OMEGA" }),
        reglement("c", 40_000, { client: "Oméga", avoir: true }),
        reglement("d", 60_000, { client: "Oméga", doublon: true }),
        reglement("e", 1_000, { client: "Sigma", devise: "EUR", decimales: 2 }),
        reglement("h", 1_000),
      ].filter((r) => ids.includes(r.pieceId)),
  };

  it("réunit un client, sans l'avoir, le double ni la pièce personnelle, et dit chaque écart", async () => {
    const { ctx, appels } = contexte(VENTES);
    const t = await lire(ctx, "ventes_par_client");
    assert.match(t, /Factures comptées : 3\. Clients : 1\. Total : 401,000 TND/);
    assert.match(t, /Client non lu : 1,000 TND/);
    assert.match(t, /- 1\. Oméga : 400,000 TND \(2 factures\)/);
    assert.match(t, /Avoirs, ni comptés ni retranchés ici : 1/);
    assert.match(t, /Pièces en double, non comptées : 1/);
    assert.match(t, /autre devise que TND, non comptées : 1/);
    const demandees = appels.find((a) => a.nom === "capture.reglementsDesFactures")!.args[1];
    assert.ok(!(demandees as string[]).some((id) => id === "f" || id === "g"));
  });

  it("une période écarte le reste et dit les factures sans date ; un client inconnu, aucun montant", async () => {
    const { ctx } = contexte(VENTES);
    const t = await lire(ctx, "ventes_par_client", { du: "2026-10" });
    assert.match(t, /Total : 100,000 TND/);
    assert.match(t, /sans date lue, hors de cette période : 1/);
    const rien = await lire(ctx, "ventes_par_client", { client_facture: "Zêta" });
    assert.match(rien, /ne donne aucun montant/);
    assert.doesNotMatch(rien, /\d,\d{3} TND/);
  });

  it("pieces_chercher trouve une vente par son client", async () => {
    const t = await lire(contexte(VENTES).ctx, "pieces_chercher", { texte: "sigma" });
    assert.match(t, /Pièces trouvées : 1/);
    assert.match(t, /Client : Sigma/);
  });

  it("pieces_chercher classe toutes les pièces par montant et ne garde que les envoyées", async () => {
    const envoyee = { transmiseLe: "2026-10-06T08:00:00Z" };
    const { ctx } = contexte({
      "capture.listAvecLecture": [
        piece("a", "facture_achat", "Petit", { total: "900.000", ...envoyee }),
        piece("b", "facture_achat", "Gros", { total: "4999.000", ...envoyee }),
        piece("c", "facture_achat", "Non lue", envoyee),
        piece("d", "facture_achat", "Restée ici", { total: "9999.000" }),
      ],
    });
    const t = await lire(ctx, "pieces_chercher", { envoyees: true, tri: "montant", limite: 1 });
    assert.match(t, /Pièces trouvées : 3/);
    assert.match(t, /3 envoyées au cabinet, 0 pas envoyées, 1 sans total lu/);
    assert.match(t, /Émetteur : Gros/);
    assert.doesNotMatch(t, /Petit|Restée ici/);
    const reste = await lire(ctx, "pieces_chercher", { envoyees: false });
    assert.match(reste, /Pièces trouvées : 1/);
    assert.match(reste, /Restée ici/);
  });
});

/* -------------------------------------------------------- pour une comptabilité -- */

describe("un fil ne survit pas au droit de lire le client", () => {
  const m = (role: "user" | "assistant", ...clients: string[]) => ({ role, clients });
  const FIL = [
    m("user"),
    m("assistant", "A1"),
    m("user"),
    m("assistant"),
    m("user"),
    m("assistant", "b1"),
  ];

  it("retire la question avec sa réponse, et rien d'autre", () => {
    assert.deepEqual(clientsDuFil(FIL), ["a1", "b1"]);
    assert.deepEqual(sansCesClients(FIL, new Set(["a1"])), FIL.slice(2));
    assert.deepEqual(sansCesClients(FIL, new Set(["a1", "b1"])), FIL.slice(2, 4));
    assert.deepEqual(sansCesClients(FIL, new Set()), FIL);
  });
});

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
        "collab.echeances": (ids: string[]) =>
          [
            {
              tenantId: "a1",
              label: "TVA",
              period: "2026-09",
              dueDate: "2026-10-28",
              enRetardApres: "2026-10-28",
              status: "a_venir",
            },
            {
              tenantId: "b1",
              label: "TVA",
              period: "2026-10",
              dueDate: "2026-11-28",
              enRetardApres: "2026-11-28",
              status: "a_venir",
            },
            {
              tenantId: "b1",
              label: "CNSS",
              period: "2026-T4",
              dueDate: "2027-01-28",
              enRetardApres: "2027-01-28",
              status: "a_venir",
            },
            {
              tenantId: "b1",
              label: "Déposée",
              period: null,
              dueDate: "2026-10-15",
              enRetardApres: "2026-10-15",
              status: "fait",
            },
          ].filter((e) => ids.includes(e.tenantId)),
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
    assert.deepEqual(r.ok ? r.sources[0]!.clients : null, ["b1"]);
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

  it("un client fermé à l'IA n'est nommé nulle part : ni dans la liste, ni parmi les homonymes", async () => {
    const { ctx } = monter();
    const t = await lire(ctx, "clients_de_la_comptabilite");
    assert.doesNotMatch(t, /Fermé/);
    assert.match(t, /interdit l'envoi à l'IA[^\n]*: 1/);
  });

  it("une liste de clients porte la marque de chacun de ceux qu'elle dit, et d'eux seuls", async () => {
    for (const nom of ["clients_de_la_comptabilite", "echeances_des_clients"]) {
      const r = await executerOutil(monter().ctx, nom, {});
      assert.ok(r.ok, JSON.stringify(r));
      const marques = clientsDuFil(r.ok ? r.sources : []);
      assert.ok(
        ["a1", "a2", "b1"].every((c) => marques.includes(c)),
        nom,
      );
      assert.ok(!marques.includes("d1"), nom);
    }
  });

  it("les échéances de tous les clients suivis, sans le mandat fini ni le client fermé", async () => {
    const { ctx, appels } = monter();
    const t = await lire(ctx, "echeances_des_clients");
    assert.match(t, /Clients regardés, mandat en vigueur : 3/);
    assert.match(t, /En retard : 1, chez 1 client/);
    assert.match(t, /À déposer :\n- Bêta : TVA \(période 2026-10\), date limite 2026-11-28/);
    assert.match(t, /- Alpha Textile : TVA \(période 2026-09\), date limite 2026-10-28/);
    assert.match(t, /sans aucune échéance au calendrier \(1\)[^\n]*Alpha Négoce/);
    assert.doesNotMatch(t, /CNSS|Déposée|Fermé|Fini/);
    assert.deepEqual(appels.find((a) => a.nom === "collab.echeances")!.args[0], ["a1", "a2", "b1"]);
  });

  it("ces outils refusent une société, même si le modèle écrit leur nom", async () => {
    for (const nom of [
      "clients_de_la_comptabilite",
      "honoraires_de_la_comptabilite",
      "echeances_des_clients",
    ]) {
      const { ctx, appels } = contexte({});
      assert.match(await refus(ctx, nom), /n'existe que pour une comptabilité/, nom);
      assert.equal(appels.length, 0, nom);
    }
  });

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

  it("les honoraires se lisent aussi par qui l'expert a chargé de facturer", async () => {
    const { ctx } = contexte(
      {
        "acces.monAcces": { role: "essai", droits: ["honoraires.facturer"] },
        "honoraires.notesOuvertes": false,
      },
      { kind: "cabinet" },
    );
    // Le droit passe : la réponse suivante vient des notes elles-mêmes, pas du rôle.
    assert.match(await refus(ctx, "honoraires_de_la_comptabilite"), /ne sont pas ouvertes/);
  });

  it("les outils d'une comptabilité ne sont offerts qu'à elle", () => {
    const noms = (l: ReadonlyArray<{ name: string }>) => new Set(l.map((d) => d.name));
    const siens = [...noms(DEFINITIONS_POUR_UNE_COMPTABILITE)].filter(
      (n) => !noms(DEFINITIONS).has(n),
    );
    assert.deepEqual(siens.sort(), [
      "clients_de_la_comptabilite",
      "echeances_des_clients",
      "honoraires_de_la_comptabilite",
    ]);
    for (const d of DEFINITIONS)
      assert.ok(!("client" in (d.input_schema["properties"] as object)), d.name);
  });
});
