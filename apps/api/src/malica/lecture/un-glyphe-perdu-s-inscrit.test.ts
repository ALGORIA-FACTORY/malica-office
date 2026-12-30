/**
 * Un glyphe perdu s'inscrit comme un glyphe perdu : aucun U+0000 n'atteint la base.
 *
 * Pilote du 9 décembre 2026 : la déclaration CNSS `144.pdf` (le cas 144 du jeu d'ALGORIA, rendu
 * par Chromium) porte son en-tête arabe en U+0000 dans sa couche de texte. La page gardait sa
 * couche, à bon droit — 27 mots perdus sur 187, sous les pertes admises du pack —, puis
 * `capture_read_persist` refusait le plan (« \u0000 cannot be converted to text ») et la personne
 * lisait `refus.moteur.caractere_illisible`. Le mot perdu se dit désormais U+FFFD dès le
 * découpage (`decouperEnMots`) : il reste perdu, compté page par page, et il s'inscrit.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/malica/lecture/un-glyphe-perdu-s-inscrit.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { texteSansUnicode } from "@malica/socle/texte-sans-unicode";

import { ClientEnFile } from "../../client-en-file.ts";
import { creerCompte, type Utilisateur } from "../../auth.ts";
import { fermerLePool, sousIdentite, sousIdentiteDuServeur } from "../../db.ts";
import { executerRpc } from "../../rpc.ts";
import { matriculeDEssai } from "../../matricule-d-essai.ts";

import { decouperEnMots } from "./mots.ts";
import { readPdfTextLayer, type PdfTextLayer } from "./pdf-text.ts";
import { lireLesReglesDeLecture } from "./regles-de-lecture.ts";
import { laCoucheSeCroit } from "./vision.ts";

const CNSS_144 = new URL("../../../../../outils/jeu-algoria/rendus/144.pdf", import.meta.url);
const NUL = "\u0000";

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["JWT_SECRET"] && process.env["DATABASE_URL_ADMIN"],
);

describe("un glyphe perdu", () => {
  it("se dit U+FFFD au découpage, et reste perdu", () => {
    const mots = decouperEnMots(
      `${NUL}${NUL} ab${NUL}c Total`,
      { x0: 0, y0: 0, x1: 1, y1: 0.1 },
      1,
      0,
    );
    assert.deepEqual(
      mots.map((m) => m.text),
      ["��", "ab�c", "Total"],
    );
    assert.deepEqual(
      mots.map((m) => texteSansUnicode(m.text)),
      [true, true, false],
    );
  });

  it("la CNSS 144 : aucun U+0000 au plan, ses mots perdus comptés sur leur page", async () => {
    const couche = await readPdfTextLayer(new Uint8Array(readFileSync(CNSS_144)));
    assert.ok(!couche.tokens.some((t) => t.text.includes(NUL)));
    assert.deepEqual(couche.pagesSansUnicode, [1]);
    // Le glyphe nul est l'un des mots perdus : sans pertes admises, la page ne se croit pas.
    assert.ok(couche.tokens.some((t) => t.text.includes("�")));
    assert.equal(laCoucheSeCroit(couche), false);
    // Le reste du texte est exact.
    assert.ok(couche.tokens.some((t) => t.text === "47"));
    assert.ok(couche.tokens.some((t) => t.text === "12/10/2026"));
  });
});

describe("la CNSS 144 s'inscrit", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `glyphe-perdu-${Date.now()}`;
  const admin = new pg.Pool({
    Client: ClientEnFile,
    connectionString: process.env["DATABASE_URL_ADMIN"],
    max: 1,
  });
  let client: Utilisateur;
  let org = "";
  let couche: PdfTextLayer;

  before(async () => {
    couche = await readPdfTextLayer(new Uint8Array(readFileSync(CNSS_144)));
    const c = await creerCompte(`${marque}@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(c);
    client = c;
    org = await sousIdentite(client.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('pme', 'GLYPHE PERDU SARL', 'autonome', $1, 'TN', 'TND') as id`,
        [matriculeDEssai("A", "M")],
      );
      return rows[0]!.id;
    });
  });

  after(async () => {
    await admin.query(
      `update identity.organizations set archived_at = now(),
              archived_reason = 'fixture de test automatisé' where id = $1`,
      [org],
    );
    await admin.end();
    await fermerLePool();
  });

  it("la page garde sa couche selon les pertes admises du pack", async () => {
    const { rows } = await admin.query<{ id: string }>(
      `select id from ref_packs_v where jurisdiction = 'TN' order by effective_from desc limit 1`,
    );
    const client = await admin.connect();
    const regles = await lireLesReglesDeLecture(client, rows[0]!.id, "2026-10-12").finally(() =>
      client.release(),
    );
    assert.equal(laCoucheSeCroit(couche, regles.couche), true);
  });

  it("le plan s'inscrit par la vraie porte, sans U+0000", async () => {
    const piece = (await sousIdentite(client.id, (db) =>
      executerRpc(db, {
        depot: "capture",
        methode: "enregistrer",
        args: [
          {
            tenantId: org,
            source: "photo",
            vis: "personnel",
            idempotencyKey: `${marque}-144`,
            contentType: "application/pdf",
            pageCount: 1,
          },
        ],
      }),
    )) as { id: string };
    const inscrire = (plan: string) =>
      sousIdentiteDuServeur(client.id, (db) =>
        db.query(
          `select public.capture_read_persist($1, $2::jsonb, 'extract.v1', $3::jsonb,
                                               '[]'::jsonb, '[]'::jsonb)`,
          [piece.id, plan, JSON.stringify({ document_kind: "declaration_cnss" })],
        ),
      );
    // Le plan d'avant : un seul U+0000 et PostgreSQL le refuse (22P05).
    await assert.rejects(
      inscrire(JSON.stringify([{ ...couche.tokens[0]!, text: NUL }])),
      (e: { code?: string }) => e.code === "22P05",
    );
    await inscrire(JSON.stringify(couche.tokens));
    const { rows } = await admin.query<{ n: number }>(
      `select count(*)::int as n from capture.extractions where piece_id = $1`,
      [piece.id],
    );
    assert.equal(rows[0]!.n, 1);
  });
});
