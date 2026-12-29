/**
 * La consigne en vigueur ne se contredit pas sur le fait qui manque.
 *
 * Une épreuve sans modèle ne prouve pas ce que Malica répond ; elle prouve que la consigne lue en base
 * porte une seule règle, et qu'aucun passage n'ordonne plus de conclure d'abord.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

const ADRESSE = process.env["DATABASE_URL_ADMIN"];

describe("la consigne de l'assistant", { skip: !ADRESSE }, () => {
  let db: pg.Client;
  let texte = "";

  before(async () => {
    db = new pg.Client({ connectionString: ADRESSE });
    await db.connect();
    const { rows } = await db.query<{ texte: string }>(
      "select texte from plateforme.assistant_consignes order by decide_le desc, id desc limit 1",
    );
    texte = rows[0]!.texte;
  });
  after(() => db.end());

  it("demande le fait qui décide avant tout oui, taux ou montant", () => {
    assert.match(texte, /\nUN FAIT MANQUE\n/);
    assert.match(texte, /ta première phrase dit que la réponse en dépend et le demande/);
  });

  it("n'ordonne plus nulle part de répondre d'abord et de demander ensuite", () => {
    assert.doesNotMatch(texte, /tu donnes d'abord ce que tu sais, puis tu poses UNE question/);
    assert.doesNotMatch(texte, /ou un fait du dossier manque/);
    assert.match(texte, /ou, si un fait qui en décide manque, la question qui le demande/);
  });

  it("apprend à lire un texte d'époque et à dire que la loi se tait", () => {
    assert.match(texte, /\nUN TEXTE D'ÉPOQUE\n/);
    assert.match(texte, /\nQUAND LA LOI SE TAIT\n/);
  });

  it("n'a aucune apostrophe doublée", () => assert.doesNotMatch(texte, /''/));
});
