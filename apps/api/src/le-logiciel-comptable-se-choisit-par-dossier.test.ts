/**
 * Le logiciel comptable se choisit par dossier, et ses codes se traduisent (14 décembre 2026).
 *
 * Le Responsable choisit un plan pour tous les clients, ou un plan par client. Le plan du
 * logiciel (comptes, journaux) s'importe d'un fichier exporté du logiciel : chaque import est
 * une version. Chaque code de Malica se traduit : le même code, l'unique code qui le prolonge,
 * l'unique journal de même nature, ou le choix de l'équipe. Un lot au format du logiciel
 * refuse un code non traduit, sort dans les codes du logiciel avec un numéro stable, fige ses
 * traductions, et se retélécharge identique.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/le-logiciel-comptable-se-choisit-par-dossier.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { strFromU8, unzipSync } from "fflate";

import type {
  ApercuDeLot,
  ExportGenere,
  LotDEcritures,
  PlanDuLogiciel,
  PlanImporte,
} from "@malica/socle/ports/repositories";

import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import { fermerLePool } from "./db.ts";
import { lirePlan } from "./lire-un-plan.ts";
import { classeurXlsx } from "./xlsx.ts";

const DU = "2026-01-01";
const AU = "2026-12-31";

const base64 = (v: string | Uint8Array) =>
  Buffer.from(typeof v === "string" ? Buffer.from(v, "utf8") : v).toString("base64");

const COMPTES_ODOO =
  "Code;Nom;Type\n601000;Achats de marchandises;Charges\n401100;Fournisseurs;Payable\n401200;Fournisseurs étrangers;Payable\n";

const journauxOdoo = () =>
  classeurXlsx(
    {
      nom: "Journaux",
      entete: ["Nom", "Code court", "Type"],
      lignes: [
        ["Factures clients", "INV", "Ventes"],
        ["Factures fournisseurs", "BILL", "Achats"],
        ["Banque", "BNK1", "Banque"],
        ["Opérations diverses", "MISC", "Divers"],
        ["Différence de change", "EXCH", "Divers"],
      ].map((l) => l.map((texte) => ({ texte }))),
    },
    new Date("2026-12-14T00:00:00Z"),
  );

describe("lire le plan exporté d'un logiciel", () => {
  it("reconnaît les colonnes à leur en-tête, en CSV comme en classeur", () => {
    assert.deepEqual(lirePlan("plan.csv", Buffer.from(COMPTES_ODOO))[2], {
      code: "401200",
      libelle: "Fournisseurs étrangers",
      type: "Payable",
    });
    assert.deepEqual(lirePlan("journaux.xlsx", journauxOdoo())[1], {
      code: "BILL",
      libelle: "Factures fournisseurs",
      type: "Achats",
    });
  });

  it("refuse un fichier sans code", () => {
    assert.throws(
      () => lirePlan("vide.csv", Buffer.from("Code;Nom\n")),
      /refus\.referentiel\.fichier/,
    );
    assert.throws(
      () => lirePlan("faux.xlsx", Buffer.from("pas un classeur")),
      /refus\.referentiel\.fichier/,
    );
  });
});

describe("le logiciel comptable se choisit par dossier", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let ecriture: string;
  let versionDeux: string;

  before(async () => {
    s = await monterUneSociete(`logiciel-${Date.now()}`);
    const piece = await s.deposer("amel", "entite");
    await s.lire("amel", piece);
    await s.fait("amel", "collab.envoyer", piece);
    ecriture = await s.priseEnCharge(piece);
  });
  after(async () => {
    await s.fermer();
    await fermerLePool();
  });

  const plan = (client: string | null) =>
    s.fait("expert", "exports.planDuLogiciel", s.cabinet, client, AU) as Promise<PlanDuLogiciel>;
  const importer = (client: string | null, nature: string | null, nom: string, contenu: string) =>
    s.fait(
      "expert",
      "exports.importerLePlan",
      s.cabinet,
      client,
      nature,
      nom,
      contenu,
    ) as Promise<PlanImporte>;
  const genererLot = (format: string) =>
    s.fait(
      "expert",
      "exports.genererLot",
      s.cabinet,
      s.pme,
      DU,
      AU,
      "format_d_import",
      [ecriture],
      format,
    ) as Promise<ExportGenere & { numero: number; lot: string }>;
  const apercu = (format: string) =>
    s.fait(
      "expert",
      "exports.apercuDuLot",
      s.cabinet,
      s.pme,
      DU,
      AU,
      "format_d_import",
      [ecriture],
      format,
    ) as Promise<ApercuDeLot>;
  const formatOdoo = (
    logiciel: "odoo" | "sage",
    colonnesDesContacts: Array<{ entete: string; champ: string }> | null = null,
  ) =>
    s.fait("expert", "exports.enregistrerFormatDImport", s.cabinet, {
      id: null,
      colonnesDesContacts,
      libelle: `Import ${logiciel}${colonnesDesContacts ? " et contacts" : ""}`,
      logiciel,
      separateur: ",",
      decimale: ".",
      formatDate: "AAAA-MM-JJ",
      entete: true,
      ecritureUneFois: true,
      colonnes: [
        { entete: "journal_id", champ: "journal" },
        { entete: "ref", champ: "numero" },
        { entete: "date", champ: "date" },
        { entete: "line_ids/account_id", champ: "compte" },
        { entete: "line_ids/name", champ: "libelle_ligne" },
        { entete: "line_ids/debit", champ: "debit" },
        { entete: "line_ids/credit", champ: "credit" },
      ],
    }) as Promise<string>;

  it("le Responsable choisit le mode ; l'équipe du dossier choisit son logiciel et importe son plan", async () => {
    assert.equal((await plan(null)).mode, null, "personne n'a encore choisi");
    await assert.rejects(
      s.fait("sami", "exports.choisirLeLogiciel", s.cabinet, null, "odoo", DU),
      /refus\.(logiciel\.reserve|introuvable)/,
    );
    await assert.rejects(
      importer(s.pme, "compte", "plan.csv", base64(COMPTES_ODOO)),
      /refus\.logiciel\.absent/,
    );

    await s.fait("expert", "exports.choisirLeLogiciel", s.cabinet, null, null, DU);
    await s.fait("expert", "exports.choisirLeLogiciel", s.cabinet, s.pme, "odoo", DU);

    const v1 = await importer(s.pme, "compte", "plan.csv", base64(COMPTES_ODOO));
    assert.deepEqual([v1.version, v1.comptes, v1.journaux], [1, 3, 0]);
    const v2 = await importer(s.pme, null, "journaux.xlsx", base64(journauxOdoo()));
    assert.deepEqual([v2.version, v2.comptes, v2.journaux], [2, 3, 5], "les comptes repris");

    const dossiers = (await s.fait(
      "expert",
      "exports.logicielsDesDossiers",
      s.cabinet,
      AU,
    )) as Array<{ client: string; logiciel: string | null }>;
    assert.equal(
      dossiers.find((d) => d.client === s.pme)?.logiciel,
      "odoo",
      "la pastille du client montre son logiciel",
    );

    const p = await plan(s.pme);
    assert.equal(p.mode, "par_client");
    assert.equal(p.logiciel, "odoo");
    assert.equal(p.referentiel?.version, 2);
    const code = (nature: string, c: string) =>
      p.codes.find((x) => x.nature === nature && x.code === c);
    assert.deepEqual(
      [code("journal", "ACH")?.traduit, code("journal", "ACH")?.origine],
      ["BILL", "unique"],
      "l'unique journal d'achats",
    );
    assert.equal(code("journal", "OD")?.traduit, null, "deux journaux divers : on choisit");
    assert.deepEqual(
      code("journal", "OD")?.candidats.map((c) => c.code),
      ["EXCH", "MISC"],
    );
    assert.equal(code("compte", "601")?.traduit, "601000");
    assert.equal(code("compte", "401")?.traduit, null);
    assert.deepEqual(
      code("compte", "401")?.candidats.map((c) => c.code),
      ["401100", "401200"],
    );
  });

  it("un lot refuse un code non traduit, puis sort dans les codes du logiciel et se fige", async () => {
    const odoo = await formatOdoo("odoo");
    const sage = await formatOdoo("sage");
    await assert.rejects(genererLot(sage), /refus\.lot\.format_du_logiciel/);
    await assert.rejects(genererLot(odoo), /refus\.lot\.code_non_traduit/);
    // L'aperçu ne refuse pas : il compte le code à choisir, et le lot reste à faire.
    const avant = await apercu(odoo);
    assert.equal(avant.controles.codesManquants, 1);
    assert.equal(avant.controles.equilibre, true);
    assert.equal(avant.ecritures, 1);

    const ref = (await plan(s.pme)).referentiel!.id;
    versionDeux = ref;
    await assert.rejects(
      s.fait("expert", "exports.choisirUnCode", ref, "compte", "401", "999999"),
      /refus\.introuvable\.code_du_logiciel/,
    );
    await s.fait("expert", "exports.choisirUnCode", ref, "compte", "401", "401100");
    assert.equal((await plan(s.pme)).codes.find((c) => c.code === "401")?.origine, "choisi");

    const pret = await apercu(odoo);
    assert.equal(pret.controles.codesManquants, 0);
    assert.equal(pret.controles.uniques, true);
    assert.equal(pret.apercu[0]!.journal, "BILL", "l'aperçu est dans les codes du logiciel");
    assert.deepEqual(pret.contacts?.entete, ["name", "vat", "is_company"]);
    const lot = await genererLot(odoo);
    assert.equal(lot.numero, pret.numero, "le lot prend le numéro annoncé");
    assert.equal(pret.apercu[0]!.reference, `${String(lot.numero).padStart(3, "0")}-0001`);
    const [entete, ...lignes] = lot.contenu.trimEnd().split("\r\n");
    assert.equal(
      entete,
      "journal_id,ref,date,line_ids/account_id,line_ids/name,line_ids/debit,line_ids/credit",
    );
    const numero = `${String(lot.numero).padStart(3, "0")}-0001`;
    assert.match(lignes[0]!, new RegExp(`^BILL,${numero},`), "journal traduit, numéro stable");
    assert.deepEqual(
      lignes.map((l) => l.split(",")[3]).sort(),
      ["401100", "601000"],
      "comptes traduits",
    );

    const lots = (await s.fait("expert", "exports.lots", s.cabinet, s.pme)) as LotDEcritures[];
    assert.deepEqual([lots[0]!.logiciel, lots[0]!.versionDuPlan], ["odoo", 2]);

    // Un autre choix après coup ne change pas le lot sorti.
    await s.fait("expert", "exports.choisirUnCode", ref, "compte", "401", "401200");
    const encore = (await s.fait("expert", "exports.retelechargerLot", s.cabinet, lots[0]!.id)) as {
      identique: boolean;
    };
    assert.equal(encore.identique, true);

    const contacts = (await s.fait(
      "expert",
      "exports.contactsDuLot",
      s.cabinet,
      lots[0]!.id,
    )) as ExportGenere;
    assert.equal(contacts.contenu.split("\r\n")[0], "name,vat,is_company");

    // Le même lot en classeur Excel : les mêmes rangées, des montants en nombres, et il se
    // retélécharge identique, contacts compris.
    const xlsx = (await s.fait(
      "expert",
      "exports.genererLot",
      s.cabinet,
      s.pme,
      DU,
      AU,
      "format_d_import",
      [ecriture],
      odoo,
      true,
    )) as ExportGenere & { numero: number; lot: string };
    assert.equal(xlsx.base64, true);
    assert.match(xlsx.nomDeFichier, /-lot-\d{3}\.xlsx$/);
    const feuille = strFromU8(
      unzipSync(new Uint8Array(Buffer.from(xlsx.contenu, "base64")))["xl/worksheets/sheet1.xml"]!,
    );
    assert.match(feuille, />journal_id</);
    assert.match(feuille, />BILL</);
    assert.match(feuille, />401200</, "le nouveau choix vaut pour le lot suivant");
    assert.match(feuille, /<c r="F2" s="\d+"><v>[\d.]+<\/v><\/c>/, "le débit est un nombre");
    const refait = (await s.fait("expert", "exports.retelechargerLot", s.cabinet, xlsx.lot)) as {
      identique: boolean;
      base64?: true;
    };
    assert.deepEqual([refait.identique, refait.base64], [true, true]);
    const contactsXlsx = (await s.fait(
      "expert",
      "exports.contactsDuLot",
      s.cabinet,
      xlsx.lot,
    )) as ExportGenere;
    assert.equal(contactsXlsx.base64, true);
    assert.match(contactsXlsx.nomDeFichier, /\.xlsx$/);

    // Les contacts que l'équipe décrit dans son format (pour Sage, rien n'est supposé) : des
    // champs du tiers seulement ; ses colonnes, et le compte du tiers dans les codes du logiciel.
    await assert.rejects(
      formatOdoo("odoo", [{ entete: "Montant", champ: "debit" }]),
      /refus\.format_d_import\.contacts/,
    );
    await assert.rejects(
      formatOdoo("odoo", [{ entete: "Compte", champ: "compte" }]),
      /refus\.format_d_import\.contacts/,
      "au moins le numéro ou le nom du tiers",
    );
    const decrit = await formatOdoo("odoo", [
      { entete: "Numéro", champ: "tiers_num" },
      { entete: "Intitulé", champ: "tiers_lib" },
      { entete: "Compte collectif", champ: "compte" },
    ]);
    const vu = await apercu(decrit);
    assert.deepEqual(vu.contacts?.entete, ["Numéro", "Intitulé", "Compte collectif"]);
    const avecSesContacts = await genererLot(decrit);
    const leLot = (
      (await s.fait("expert", "exports.lots", s.cabinet, s.pme)) as LotDEcritures[]
    ).find((l) => l.id === avecSesContacts.lot)!;
    assert.equal(leLot.contacts, true);
    const sesContacts = (await s.fait(
      "expert",
      "exports.contactsDuLot",
      s.cabinet,
      avecSesContacts.lot,
    )) as ExportGenere;
    assert.equal(sesContacts.contenu.split("\r\n")[0], "Numéro,Intitulé,Compte collectif");
  });

  it("une nouvelle version du plan garde les codes choisis qui existent encore", async () => {
    const v3 = await importer(s.pme, "compte", "plan.csv", base64(COMPTES_ODOO));
    assert.equal(v3.version, 3);
    const p = await plan(s.pme);
    const c = p.codes.find((x) => x.nature === "compte" && x.code === "401")!;
    assert.deepEqual([c.traduit, c.origine], ["401200", "choisi"]);
    await assert.rejects(
      s.fait("expert", "exports.choisirUnCode", versionDeux, "compte", "401", "401100"),
      /refus\.referentiel\.ancien/,
      "on ne choisit que dans la version courante",
    );
  });

  it("un seul plan pour tous : le dossier ne choisit plus son logiciel", async () => {
    await s.fait("expert", "exports.choisirLeLogiciel", s.cabinet, null, "odoo", DU);
    await assert.rejects(
      s.fait("expert", "exports.choisirLeLogiciel", s.cabinet, s.pme, "sage", DU),
      /refus\.logiciel\.plan_unique/,
    );
    const p = await plan(s.pme);
    assert.deepEqual([p.mode, p.logiciel, p.portee, p.referentiel], ["un", "odoo", null, null]);
    await assert.rejects(
      genererLot(await formatOdoo("odoo")),
      /refus\.lot\.plan_absent/,
      "le plan de tous les clients n'est pas encore importé",
    );
    await assert.rejects(
      s.fait("bilel", "exports.planDuLogiciel", s.cabinet, null, AU),
      /refus\.introuvable\.cabinet/,
      "la société ne lit pas le plan du cabinet",
    );
  });
});
