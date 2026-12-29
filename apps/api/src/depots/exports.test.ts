/**
 * La mise en forme des exports, prouvée sans base ni réseau.
 *
 * Ce qui se casse en silence : une colonne de plus ou de moins dans le FEC,
 * une date qui garde ses tirets, une barre dans un libellé qui décale toute
 * la ligne. Rien de tout cela n'est un chiffre : les montants et comptes
 * d'essai sont des valeurs de forme, pas des données comptables.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { dateSelon, FORMATS_DE_DATE } from "@malica/socle/date-d-import";

import type { Requete } from "../db.ts";
import {
  COLONNES_CSV_ECRITURES,
  contactsDesLignes,
  COLONNES_FEC,
  dateFec,
  empreinte,
  formaterCsv,
  formaterCsvEcritures,
  formaterFec,
  formaterSelonLeFormat,
  tableauSelonLeFormat,
  tailleEnOctets,
  type LigneExport,
} from "./exports.ts";

const DEVISE_DU_PACK = "XXX";

function ligne(partiel: Partial<LigneExport> = {}): LigneExport {
  return {
    clientTenantId: "00000000-0000-4000-8000-000000000001",
    clientNom: "Dossier d'essai",
    clientLegalId: null,
    ecritureId: "00000000-0000-4000-8000-000000000002",
    numero: "J-2026-000001",
    journal: "J",
    journalLibelle: "Journal d'essai",
    dateEcriture: "2026-03-05",
    ordinal: 1,
    compte: "A",
    compteLibelle: "Compte A",
    pieceRef: "piece-1",
    pieceDate: "2026-03-01",
    ecritureLibelle: "Écriture d'essai",
    ligneLibelle: "Ligne d'essai",
    debit: "10.5",
    credit: "0",
    taxCode: null,
    valideLe: "2026-03-06",
    comptabiliseeLe: "2026-03-05",
    devise: DEVISE_DU_PACK,
    ...partiel,
  };
}

describe("le FEC", () => {
  it("aligne dix-huit colonnes, en-tête compris", () => {
    const texte = formaterFec([ligne()], 3, DEVISE_DU_PACK);
    const lignes = texte.trimEnd().split("\r\n");
    assert.equal(lignes.length, 2);
    assert.equal(COLONNES_FEC.length, 18);
    for (const l of lignes) assert.equal(l.split("|").length, 18, l);
    assert.equal(lignes[0], COLONNES_FEC.join("|"));
  });

  it("écrit les dates en AAAAMMJJ et les montants à la précision demandée", () => {
    assert.equal(dateFec("2026-03-05"), "20260305");
    const champs = formaterFec([ligne()], 3, DEVISE_DU_PACK).split("\r\n")[1]!.split("|");
    assert.equal(champs[2], "J-2026-000001");
    assert.equal(champs[3], "20260305");
    assert.equal(champs[9], "20260301");
    assert.equal(champs[15], "20260306");
    assert.equal(champs[11], "10.500");
    assert.equal(champs[12], "0.000");
    // La précision vient du pack : deux décimales donnent deux décimales.
    const deux = formaterFec([ligne()], 2, DEVISE_DU_PACK).split("\r\n")[1]!.split("|");
    assert.equal(deux[11], "10.50");
  });

  it("laisse la devise vide quand l'écriture est tenue dans celle du pack", () => {
    const champs = formaterFec([ligne()], 3, DEVISE_DU_PACK).split("\r\n")[1]!.split("|");
    assert.equal(champs[16], "");
    assert.equal(champs[17], "");
    const autre = formaterFec([ligne({ devise: "YYY" })], 3, DEVISE_DU_PACK)
      .split("\r\n")[1]!
      .split("|");
    assert.equal(autre[16], "10.500");
    assert.equal(autre[17], "YYY");
  });

  it("porte la devise de la pièce et le montant qu'elle imprime, à ses décimales", () => {
    const convertie = ligne({ deviseOrigine: "EUR", montantOrigine: "100.00", debit: "340.5" });
    const champs = formaterFec([convertie], 3, DEVISE_DU_PACK).split("\r\n")[1]!.split("|");
    assert.equal(champs[11], "340.500");
    assert.equal(champs[16], "100.00");
    assert.equal(champs[17], "EUR");
  });

  it("ne laisse jamais une barre dans un champ décaler la ligne", () => {
    const champs = formaterFec([ligne({ ecritureLibelle: "a | b\nc" })], 3, DEVISE_DU_PACK)
      .split("\r\n")[1]!
      .split("|");
    assert.equal(champs.length, 18);
    assert.equal(champs[10], "a b c");
  });

  it("nomme l'écriture dans EcritureLib, et ne retombe sur la ligne qu'à défaut", () => {
    const nommee = formaterFec([ligne()], 3, DEVISE_DU_PACK).split("\r\n")[1]!.split("|");
    assert.equal(nommee[10], "Écriture d'essai");
    const sansNom = formaterFec([ligne({ ecritureLibelle: "" })], 3, DEVISE_DU_PACK)
      .split("\r\n")[1]!
      .split("|");
    assert.equal(sansNom[10], "Ligne d'essai");
  });

  it("porte le tiers sur la ligne de contrepartie, et rien quand il n'est pas lu", () => {
    // Recette du 20 octobre 2026 : CompAuxNum et CompAuxLib vides sur les 401.
    const fournisseur = formaterFec(
      [ligne({ compte: "401", tiersNum: "0914089J/A/M/000", tiersLib: "PAPETERIE NOUR" })],
      3,
      DEVISE_DU_PACK,
    )
      .split("\r\n")[1]!
      .split("|");
    assert.equal(fournisseur[6], "0914089J/A/M/000");
    assert.equal(fournisseur[7], "PAPETERIE NOUR");
    // Un client lu sans nom : la colonne reste vide, un matricule n'est pas un nom.
    const client = formaterFec(
      [ligne({ compte: "411", tiersNum: "1234567A/A/M/000" })],
      3,
      DEVISE_DU_PACK,
    )
      .split("\r\n")[1]!
      .split("|");
    assert.equal(client[6], "1234567A/A/M/000");
    assert.equal(client[7], "");
    const charge = formaterFec([ligne()], 3, DEVISE_DU_PACK).split("\r\n")[1]!.split("|");
    assert.equal(charge[6], "");
    assert.equal(charge[7], "");
  });
});

describe("le CSV des écritures", () => {
  it("commence par la marque d'ordre d'octets et protège les séparateurs", () => {
    const texte = formaterCsvEcritures([ligne({ ecritureLibelle: 'a;b "c"' })], 3);
    assert.ok(texte.startsWith("\uFEFF"));
    const lignes = texte.trimEnd().split("\r\n");
    assert.equal(lignes[0], "\uFEFF" + COLONNES_CSV_ECRITURES.join(";"));
    assert.ok(lignes[1]!.includes('"a;b ""c"""'));
  });
});

describe("le CSV dit chaque date sous son nom", () => {
  it("« comptabilisee_le » est le jour de l'inscription, rempli même avant la revue", () => {
    // Recette du 11 novembre 2026 : la colonne portait la date de supervision, vide.
    const [entete, corps] = formaterCsvEcritures([ligne({ valideLe: null })], 3)
      .replace("\uFEFF", "")
      .trimEnd()
      .split("\r\n");
    const champs = Object.fromEntries(
      entete!.split(";").map((c, i) => [c, corps!.split(";")[i]] as const),
    );
    assert.equal(champs["comptabilisee_le"], "2026-03-05");
    assert.equal(champs["validee_le"], "");
  });
});

describe("le CSV ne porte pas de formule", () => {
  it("désarme un texte qui commence comme une formule, et laisse un nombre nombre", () => {
    // Relecture du 29 octobre 2026 : un libellé lu sur une pièce s'exécutait
    // dans le tableur qui ouvrait le fichier.
    for (const piege of ['=HYPERLINK("x","y")', "+1+1", "-2+3", "@SOMME(A1)", "\tcmd", "\rcmd"]) {
      const champs = formaterCsvEcritures([ligne({ ecritureLibelle: piege })], 3)
        .trimEnd()
        .split("\r\n")[1]!;
      assert.ok(!champs.includes(`;${piege}`), piege);
      assert.ok(champs.includes(`'${piege.replaceAll('"', '""')}`), piege);
    }
    const negatif = formaterCsv(["montant"], [["-12.500"]])
      .trimEnd()
      .split("\r\n")[1];
    assert.equal(negatif, "-12.500");
  });
});

describe("la mesure", () => {
  it("compte les octets, pas les caractères, et empreint en SHA-256", () => {
    assert.equal(tailleEnOctets("é"), 2);
    assert.match(empreinte("x"), /^[0-9a-f]{64}$/);
    assert.notEqual(empreinte("x"), empreinte("y"));
  });
});

describe("le format d'import décrit par le cabinet", () => {
  const niveaux = new Map([
    ["journal", "ecriture" as const],
    ["libelle_ligne", "ligne" as const],
    ["debit", "ligne" as const],
    ["vide", "aucun" as const],
  ]);
  const definition = {
    colonnesDesContacts: null,
    libelle: "Essai",
    logiciel: "autre" as const,
    separateur: "," as const,
    decimale: "," as const,
    formatDate: "AAAAMMJJ" as const,
    entete: false,
    ecritureUneFois: true,
    colonnes: [
      { entete: "", champ: "journal" },
      { entete: "", champ: "libelle_ligne" },
      { entete: "", champ: "debit" },
      { entete: "", champ: "vide" },
    ],
  };

  it("écrit chaque date dans le format choisi", () => {
    assert.deepEqual(
      FORMATS_DE_DATE.map((f) => dateSelon("2026-03-05", f)),
      ["20260305", "05032026", "05/03/2026", "2026-03-05", "05/03/26"],
    );
  });

  it("met entre guillemets ce qui porte le séparateur, et n'écrit l'écriture qu'une fois", () => {
    const texte = formaterSelonLeFormat(
      [ligne({ ligneLibelle: 'Dit "net", payé' }), ligne({ ordinal: 2, debit: "2" })],
      definition,
      3,
      niveaux,
    );
    assert.equal(texte, 'J,"Dit ""net"", payé","10,500",\r\n,Ligne d\'essai,"2,000",\r\n');
  });

  it("garde le journal à chaque ligne quand le logiciel le demande, avec l'en-tête", () => {
    const texte = formaterSelonLeFormat(
      [ligne(), ligne({ ordinal: 2 })],
      {
        ...definition,
        separateur: "tab",
        decimale: ".",
        entete: true,
        ecritureUneFois: false,
        colonnes: definition.colonnes.map((c, i) => ({ ...c, entete: `C${i}` })),
      },
      3,
      niveaux,
    );
    assert.deepEqual(texte.split("\r\n"), [
      "C0\tC1\tC2\tC3",
      "J\tLigne d'essai\t10.500\t",
      "J\tLigne d'essai\t10.500\t",
      "",
    ]);
  });

  it("laisse le texte tel quel : le fichier va au logiciel, pas au tableur", () => {
    const texte = formaterSelonLeFormat([ligne({ ligneLibelle: "=1+1" })], definition, 3, niveaux);
    assert.match(texte, /^J,=1\+1,/);
  });

  it("rend le même tableau au classeur : les montants en nombres à point", () => {
    const { entete, lignes } = tableauSelonLeFormat(
      [ligne(), ligne({ ordinal: 2, debit: "2" })],
      { ...definition, entete: true },
      3,
      niveaux,
    );
    assert.equal(entete.length, definition.colonnes.length);
    assert.deepEqual(lignes[0]![2], { montant: "10.500" }, "le classeur ignore la décimale");
    assert.deepEqual(lignes[1]![0], { texte: "" }, "l'écriture ne s'écrit qu'une fois");
  });

  it("sort les contacts dans les colonnes que l'équipe a décrites, sans lire la base", async () => {
    const sansBase = {
      query: () => {
        throw new Error("la base n'a pas à être lue");
      },
    } as unknown as Requete;
    const tableau = await contactsDesLignes(
      sansBase,
      "sage",
      {
        ...definition,
        entete: true,
        colonnesDesContacts: [
          { entete: "Numéro", champ: "tiers_num" },
          { entete: "Intitulé", champ: "tiers_lib" },
          { entete: "Compte collectif", champ: "compte" },
          { entete: "", champ: "vide" },
        ],
      },
      [
        ligne({ compte: "601000" }),
        ligne({ ordinal: 2, compte: "401100", tiersNum: "1234567A", tiersLib: "Zitouna SA" }),
        ligne({ ordinal: 3, compte: "401100", tiersNum: "1234567A", tiersLib: "Zitouna SA" }),
        ligne({ ordinal: 4, compte: "401200", tiersNum: "7654321B", tiersLib: "" }),
        // Le nom que la première pièce d'un tiers taisait, une autre le dit.
        ligne({ ordinal: 5, compte: "401300", tiersNum: "5555555C", tiersLib: null }),
        ligne({ ordinal: 6, compte: "401300", tiersNum: "5555555C", tiersLib: "Carthage SARL" }),
      ],
    );
    assert.deepEqual(tableau, {
      entete: ["Numéro", "Intitulé", "Compte collectif", ""],
      lignes: [
        ["7654321B", "", "401200", ""],
        ["5555555C", "Carthage SARL", "401300", ""],
        ["1234567A", "Zitouna SA", "401100", ""],
      ],
    });
  });
});
