/**
 * Les consignes en vigueur font conclure Malica, et laissent sa forme à chaque type de question.
 *
 * Une épreuve sans modèle ne prouve pas ce que Malica répond ; elle prouve que les consignes lues en
 * base ne se contredisent pas, et que rien n'y ordonne plus de laisser la conclusion à quelqu'un d'autre.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

const ADRESSE = process.env["DATABASE_URL_ADMIN"];

describe("les consignes de Malica", { skip: !ADRESSE }, () => {
  let db: pg.Client;
  let assistant = "";
  let conseil = "";

  before(async () => {
    db = new pg.Client({ connectionString: ADRESSE });
    await db.connect();
    const lire = async (table: string) =>
      (
        await db.query<{ texte: string }>(
          `select texte from plateforme.${table} order by decide_le desc, id desc limit 1`,
        )
      ).rows[0]!.texte;
    assistant = await lire("assistant_consignes");
    conseil = await lire("conseil_consignes");
  });
  after(() => db.end());

  it("ne laissent plus la conclusion à un expert-comptable", () => {
    assert.doesNotMatch(assistant, /l'expert-comptable (devra|devrait)|le comptable doit trancher/);
    assert.match(assistant, /la lecture que tu retiens et pourquoi/);
    assert.match(assistant, /\nCONCLURE SUR LE DROIT\n/);
  });

  it("n'affichent aucun degré de certitude, et disent toujours le texte introuvable", () => {
    assert.doesNotMatch(assistant, /la personne doit pouvoir dire lequel/);
    assert.match(assistant, /Tu n'affiches aucun degré de certitude/);
    assert.match(assistant, /Un texte que tu n'as pas trouvé.*se dit toujours/);
  });

  it("font parler comme une personne, sans rubrique, selon ce qui est demandé", () => {
    assert.equal(assistant.split("L'ORDRE D'UNE RÉPONSE\n").length, 2, "une seule section d'ordre");
    assert.match(assistant, /aucun nom de partie, aucune étiquette, aucune rubrique/);
    assert.doesNotMatch(assistant, /\n4\. Ce qui reste à faire/);
    for (const type of [
      "Le droit",
      "La comptabilité",
      "L'analyse financière",
      "Le dossier",
      "Tout le reste",
    ])
      assert.ok(assistant.includes(`\n- ${type} — `), type);
  });

  it("font lire le texte entier, au jour de l'opération, même si la fiche est vide", () => {
    for (const titre of [
      "LE TAUX DU JOUR DE L'OPÉRATION",
      "PLUSIEURS TEXTES POUR UNE QUESTION",
      "UN EXTRAIT QUI MANQUE N'EST PAS UN TEXTE QUI MANQUE",
      "UNE FICHE VIDE N'EMPÊCHE PAS DE RÉPONDRE",
    ])
      assert.ok(assistant.includes(`\n${titre}\n`), titre);
  });

  it("appliquent aux faits passés la loi nouvelle qui adoucit une amende, et n'ajoutent pas de doute", () => {
    const taux = assistant.split("LE TAUX DU JOUR DE L'OPÉRATION\n")[1]!.split("\n\n")[0]!;
    assert.match(taux, /Une amende suit une autre règle/);
    assert.match(taux, /profite aux faits antérieurs qui ne sont pas jugés définitivement/);
    assert.match(taux, /article 34 de la Constitution du 25 juillet 2022/);
    assert.match(taux, /Une loi plus sévère ne vaut que pour l'avenir/);
    assert.match(taux, /tu n'ajoutes pas de doute sur une règle que tu appliques/);
  });

  it("couvrent le travail, les conventions collectives et les métiers", () => {
    assert.match(assistant, /droit tunisien, fiscal, social et des métiers/);
    assert.match(conseil, /Le droit du travail et de la sécurité sociale/);
    assert.match(conseil, /\nUN EXTRAIT N'EST PAS TOUT LE TEXTE\n/);
  });
});
