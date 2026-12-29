/** Ce que chaque ligne du relevé attend : validée d'un geste, à répondre, ou terminée. */
import type { FactureOuverte } from "@malica/socle/engines/banque/reglement-de-ligne";
import type {
  BankStatementLine,
  EcritureDeLigne,
  FamilleBancaire,
  NatureDEcriture,
} from "@malica/socle/ports/repositories";
import { describe, expect, it } from "vitest";

import {
  choixParCode,
  facturesACocher,
  lignesARapprocher,
  type PaireProposee,
} from "../releve-a-rapprocher";
import { lignesReglees } from "../valider-une-ligne";

const ligne = (id: string, montant: string, reste: Partial<BankStatementLine> = {}) =>
  ({
    id,
    compteId: "c1",
    at: "2026-12-10",
    label: id,
    montant,
    reference: null,
    status: "ouverte",
    ...reste,
  }) as BankStatementLine;
const nature = (code: string, compte = "627"): NatureDEcriture => ({
  code,
  taxe: null,
  lignes: [
    {
      ligneId: "x",
      account_code: compte,
      libelle: code,
      tax_code: null,
      debit: "12.000",
      credit: "",
    },
  ],
  variantes: [],
});
const ecriture = (
  ligneId: string,
  n: NatureDEcriture | null,
  mariee: EcritureDeLigne["mariee"] = null,
): EcritureDeLigne => ({
  ligneId,
  sens: "debit",
  mariee,
  packVersionId: "p1",
  decimales: 3,
  banque: { compte: "532", libelle: "Banque" },
  compteDeTva: "4366",
  nature: n,
  operation: null,
  cle: null,
  appris: null,
});
const facture = (id: string, p: Partial<FactureOuverte> = {}): FactureOuverte => ({
  pieceId: id,
  paiementId: null,
  reference: id,
  tiers: "Tiers",
  sens: "facture_achat",
  date: "2026-12-01",
  devise: "TND",
  reste: "100.000",
  compteTiers: "401",
  retenueAConfirmer: false,
  comptes: [],
  ...p,
});
const FAMILLES = [
  {
    code: "frais_bancaires",
    axe: "motif",
    libelle: "Frais bancaires",
    icone: "landmark",
    mots: null,
    choix: [
      {
        code: "tenue",
        libelle: "Tenue de compte",
        sens: "debit",
        mots: null,
        frequentePour: null,
        regleFactures: false,
      },
      {
        code: "fournisseur_facture",
        libelle: "Facture",
        sens: "debit",
        mots: null,
        frequentePour: "debit",
        regleFactures: true,
      },
    ],
  },
] as FamilleBancaire[];
const motifs = choixParCode(FAMILLES, "motif");
const paire = (bank_id: string): PaireProposee => ({
  bank_id,
  book_id: "e1",
  score: 100,
  ecart_montant: "0.000",
  ecart_jours: 0,
  reference_exacte: true,
});
const trier = (entree: Partial<Parameters<typeof lignesARapprocher>[0]>) =>
  lignesARapprocher({
    lignes: [],
    paires: [],
    ambigues: [],
    auJournal: new Map(),
    factures: [],
    propositions: [],
    motifs,
    devise: "TND",
    decimales: 3,
    ...entree,
  });

describe("ce qu'une ligne du relevé attend", () => {
  it("montre l'écriture déjà au journal avant celle qui s'inscrirait", () => {
    const [vue] = trier({
      lignes: [ligne("a", "-12.000")],
      paires: [paire("a")],
      propositions: [ecriture("a", nature("tenue"))],
    });
    expect(vue).toMatchObject({ groupe: "trouvee", reponse: { type: "livre" } });
    expect(vue!.ecriture?.nature?.code).toBe("tenue");
  });

  it("valide une écriture complète, pas celle dont le compte manque", () => {
    const vues = trier({
      lignes: [ligne("a", "-12.000"), ligne("b", "-12.000"), ligne("c", "-12.000")],
      propositions: [
        ecriture("a", nature("tenue")),
        ecriture("b", nature("tenue", "")),
        ecriture("c", null),
      ],
    });
    expect(vues.map((v) => v.groupe)).toEqual(["trouvee", "question", "question"]);
  });

  it("demande la facture d'une sous-famille qui en règle", () => {
    const [vue] = trier({
      lignes: [ligne("a", "-12.000")],
      propositions: [ecriture("a", nature("fournisseur_facture"))],
    });
    expect(vue!.groupe).toBe("question");
  });

  it("valide la commission et sa TVA ensemble", () => {
    const vues = trier({
      lignes: [ligne("com", "-12.000"), ligne("tva", "-2.280")],
      propositions: [ecriture("com", nature("tenue"), { ligneId: "tva", montant: "2.280" })],
    });
    expect(vues[1]).toMatchObject({ groupe: "trouvee", porteuse: "com", reponse: null });
    expect(lignesReglees(vues[0]!)).toEqual(["com", "tva"]);
  });

  it("range ce qui est fait, ignoré compris", () => {
    const vues = trier({
      lignes: [
        ligne("a", "-1.000", { status: "rapprochee" }),
        ligne("b", "-1.000", { status: "ignoree" }),
      ],
    });
    expect(vues.map((v) => v.groupe)).toEqual(["terminee", "terminee"]);
  });

  it("pose la question de la retenue avant de régler une facture au-dessus du seuil", () => {
    const [vue] = trier({
      lignes: [ligne("a", "-100.000", { label: "VIR F-77" })],
      factures: [facture("F-77", { retenueAConfirmer: true })],
    });
    expect(vue).toMatchObject({ groupe: "question", reponse: { type: "facture" } });
  });

  it("ne règle pas d'ici une facture dans une autre devise", () => {
    const lignes = [ligne("a", "-100.000", { label: "VIR F-77", reference: "F-77" })];
    const [ici] = trier({ lignes, factures: [facture("F-77")] });
    expect(ici).toMatchObject({ groupe: "trouvee", reponse: { type: "facture" } });
    const [ailleurs] = trier({ lignes, factures: [facture("F-77")], devise: "EUR" });
    expect(ailleurs).toMatchObject({ groupe: "question", reponse: { reglements: [] } });
  });

  it("un écart avec le journal est une question, jamais « trouvé »", () => {
    const [vue] = trier({
      lignes: [ligne("a", "-700.900")],
      paires: [{ ...paire("a"), ecart_montant: "-0.900" }],
    });
    expect(vue).toMatchObject({ groupe: "question", doute: "ecart", reponse: { type: "livre" } });
  });

  it("plusieurs écritures aussi probables : la personne choisit, rien ne se propose", () => {
    const [vue] = trier({
      lignes: [ligne("a", "-12.000")],
      ambigues: [{ bank_id: "a", book_ids: ["e1", "e2"] }],
      propositions: [ecriture("a", nature("tenue"))],
    });
    expect(vue).toMatchObject({ groupe: "question", doute: "ambigue", reponse: null });
  });

  it("une écriture du même montant à une autre date passe avant une nouvelle écriture", () => {
    const entree = {
      lignes: [ligne("a", "-12.000")],
      propositions: [ecriture("a", nature("tenue"))],
      auJournal: new Map([["a", [paire("a")]]]),
    };
    expect(trier(entree)[0]).toMatchObject({ groupe: "question", doute: "au_journal" });
    // Déjà promise à une autre ligne, elle n'explique plus celle-ci.
    const [vue] = trier({
      ...entree,
      lignes: [...entree.lignes, ligne("b", "-12.000")],
      paires: [paire("b")],
    });
    expect(vue).toMatchObject({ groupe: "trouvee", doute: null });
  });

  it("une commission dont la TVA est déjà au journal ne s'inscrit pas d'un geste", () => {
    const commission = ecriture("a", nature("tenue"));
    const vues = trier({
      lignes: [ligne("a", "-10.000"), ligne("tva", "-1.900")],
      propositions: [{ ...commission, mariee: { ligneId: "tva", montant: "1.900" } }],
      paires: [paire("tva")],
    });
    expect(vues.map((v) => [v.ligne.id, v.groupe, v.doute])).toEqual([
      ["a", "question", "au_journal"],
      ["tva", "trouvee", null],
    ]);
  });
});

describe("les factures à cocher", () => {
  it("sont du sens de l'argent et de la devise du compte, celle que la ligne nomme puis celle du montant d'abord", () => {
    const choix = facturesACocher(
      ligne("a", "-100.000", { label: "VIR F-77" }),
      [
        facture("F-77", { reste: "101.523" }),
        facture("autre", { reste: "40.000", date: "2026-12-09" }),
        facture("vente", { sens: "facture_vente" }),
        facture("euro", { devise: "EUR" }),
        facture("juste"),
      ],
      "TND",
      3,
    );
    expect(choix.map((f) => f.pieceId)).toEqual(["F-77", "juste", "autre"]);
  });
});
