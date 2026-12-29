/**
 * Chaque gabarit et chaque libellé de courriel en vigueur existe en fr, en et ar, avec les mêmes
 * jetons (29 décembre 2026).
 *
 * `notif.libelles_du_courriel` se replie sur le français clé par clé : une clé arabe manquante
 * partirait en français, au milieu d'un courriel arabe, sans que personne ne le voie. C'est ici que
 * le manque échoue, pas chez le destinataire.
 *
 *   npm run test --workspace @malica/api -- src/relances/les-textes-existent-en-trois-langues.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import { LOCALES, MESSAGES } from "@malica/socle/messages";
import pg from "pg";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

after(async () => {
  await pool?.end();
});

/** Les textes en vigueur : un gabarit (code et canal) ou un libellé, par langue. */
async function textesEnVigueur(): Promise<Map<string, Map<string, string>>> {
  const { rows } = await pool!.query<{ ou: string; locale: string; texte: string }>(
    `select * from (
       select distinct on (code, canal, locale) code || '/' || canal as ou, locale,
              concat_ws(' | ', sujet, titre, corps, action_libelle) as texte
         from notif.gabarits where effective_from <= current_date
        order by code, canal, locale, effective_from desc) g
     union all
     select * from (
       select distinct on (cle, locale) cle, locale, texte
         from notif.libelles_courriel where effective_from <= current_date
        order by cle, locale, effective_from desc) l`,
  );
  const par = new Map<string, Map<string, string>>();
  for (const r of rows) {
    if (!par.has(r.ou)) par.set(r.ou, new Map());
    par.get(r.ou)!.set(r.locale, r.texte);
  }
  return par;
}

/** `{{jours_compte}}` est le pendant accordé de `{{jours}}` (arabe) : le même jeton. */
const jetons = (texte: string) =>
  [...new Set([...texte.matchAll(/\{\{(\w+?)(?:_compte)?\}\}/g)].map((m) => m[1]!))].sort();

describe("les textes de notification et de courriel", { skip: !ADMIN }, () => {
  it("aucun ne manque dans une langue", async () => {
    const manques = [...(await textesEnVigueur())].flatMap(([ou, langues]) =>
      LOCALES.filter((l) => !langues.has(l)).map((l) => `${ou} : ${l}`),
    );
    assert.deepEqual(manques, []);
  });

  it("chaque traduction de l'invitation et des quatre gabarits porte les jetons du français", async () => {
    const textes = await textesEnVigueur();
    const suivis = [...textes].filter(([ou]) =>
      /^(invitation\.|mandat\.|piece\.recue_du_siege|cabinet\.a_repondu\/push|echeance\.approche\/push|piece\.a_valider\/push)/.test(
        ou,
      ),
    );
    assert.ok(suivis.length > 20);
    for (const [ou, langues] of suivis)
      for (const l of LOCALES)
        assert.deepEqual(jetons(langues.get(l)!), jetons(langues.get("fr")!), `${ou} (${l})`);
  });

  it("l'arabe nomme le mandat « تكليف », comme l'application, jamais « عقد »", async () => {
    const fautes = [...(await textesEnVigueur())]
      .filter(([, langues]) => /عقد/.test(langues.get("ar") ?? ""))
      .map(([ou]) => ou);
    assert.deepEqual(fautes, []);
  });

  it("le mandat est « ساري المفعول » dès l'accord", async () => {
    const textes = await textesEnVigueur();
    assert.equal(textes.get("mandat.actifDesAccord")!.get("ar"), "ساري المفعول فور موافقتكم");
  });

  it("une pièce reçue dit la phrase de l'écran", async () => {
    const gabarit = (await textesEnVigueur()).get("piece.recue_du_siege/email")!;
    for (const l of LOCALES)
      assert.ok(
        gabarit.get(l)!.includes(MESSAGES[l]["cab.notif.kind.piece.recue_du_siege"]),
        `${l} : ${gabarit.get(l)}`,
      );
  });
});
