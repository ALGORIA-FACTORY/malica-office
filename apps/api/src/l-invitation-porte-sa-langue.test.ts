/**
 * L'invitation porte la langue de son courriel (29 décembre 2026).
 *
 * Bilingue (`fr_ar`) par défaut, anglais au choix ; un renvoi à la même adresse reprend la langue
 * enregistrée. Les deux portes qui émettent un lien suivent la même règle.
 *
 *   npm run test --workspace @malica/api -- src/l-invitation-porte-sa-langue.test.ts
 */
import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, describe, it, mock } from "node:test";

import pg from "pg";

import { type Utilisateur } from "./auth.ts";
import { compteDEssai } from "./compte-d-essai.ts";
import { fermerLePool, sousIdentiteDuServeur } from "./db.ts";
import { matriculeDEssai } from "./matricule-d-essai.ts";
import { organisationDEssai } from "./organisation-d-essai.ts";
import { executerRpc } from "./rpc.ts";

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["DATABASE_URL_ADMIN"] && process.env["JWT_SECRET"],
);

describe("la langue d'une invitation", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `langue-${Date.now()}`;
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"], max: 1 });
  let dirigeant: Utilisateur;
  let expert: Utilisateur;
  let pme = "";
  let cabinet = "";
  let dossier = "";

  before(async () => {
    const compte = async (qui: string) => {
      const u = await compteDEssai(`${marque}-${qui}@essai.local`, "MotDePasseTresLong2026!");
      assert.ok(u, qui);
      return u;
    };
    dirigeant = await compte("dirigeant");
    expert = await compte("expert");
    const creer = (u: Utilisateur, kind: string, mf: string | null) =>
      sousIdentiteDuServeur(u.id, async (db) => {
        const { rows } = await organisationDEssai(db, `$1, $2, 'mandate', $3, 'TN', 'TND'`, [
          kind,
          `${kind} ${marque}`,
          mf,
        ]);
        return rows[0]!.id;
      });
    pme = await creer(dirigeant, "pme", matriculeDEssai());
    cabinet = await creer(expert, "cabinet", null);
    dossier = await sousIdentiteDuServeur(expert.id, async (db) => {
      const { rows } = await db.query<{ r: { id: string } }>(
        "select public.cabinet_ouvrir_dossier($1, $2, $3, null) as r",
        [cabinet, `Dossier ${marque}`, matriculeDEssai()],
      );
      return rows[0]!.r.id;
    });
  });

  after(async () => {
    try {
      await admin.query(
        `update identity.organizations
            set archived_at = now(), archived_reason = 'fixture de test automatisé'
          where id = any($1::uuid[]) and archived_at is null`,
        [[pme, cabinet, dossier]],
      );
    } finally {
      await admin.end();
      await fermerLePool();
    }
  });

  describe("le courriel qui part", () => {
    /** Ce que le prestataire aurait reçu : aucun courriel ne part d'une épreuve. */
    let recus: Array<{ subject: string; htmlContent: string; textContent: string }> = [];
    const reglages = {
      BREVO_API_KEY: "cle-d-essai",
      MALICA_COURRIEL_EXPEDITEUR: "essai@essai.local",
      MALICA_URL_PUBLIQUE: "https://app.essai.local",
    };
    const avant = new Map(Object.keys(reglages).map((k) => [k, process.env[k]]));
    beforeEach(() => {
      recus = [];
      Object.assign(process.env, reglages);
      mock.method(globalThis, "fetch", async (_u: unknown, init?: RequestInit) => {
        recus.push(JSON.parse(String(init?.body)));
        return new Response("{}", { status: 201 });
      });
    });
    afterEach(() => {
      mock.restoreAll();
      for (const [k, v] of avant)
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    });

    for (const [methode, qui, ou] of [
      ["inviterMaComptabilite", () => dirigeant, () => pme],
      ["inviterContact", () => expert, () => dossier],
    ] as const) {
      it(`${methode} : bilingue sans choix, en anglais au choix, et le renvoi reprend l'anglais`, async () => {
        const email = `${marque}-courriel-${methode}@essai.local`;
        const inviter = async (...langue: string[]) => {
          const r = (await sousIdentiteDuServeur(qui().id, (db) =>
            executerRpc(db, { depot: "identite", methode, args: [ou(), email, ...langue] }),
          )) as { courriel: string };
          assert.equal(r.courriel, "envoye");
          return recus.at(-1)!;
        };
        const bilingue = await inviter();
        assert.match(bilingue.htmlContent, /<td lang="fr" dir="ltr">[^]*<td lang="ar" dir="rtl">/);
        for (const anglais of [await inviter("en"), await inviter()]) {
          assert.match(anglais.htmlContent, /<html lang="en" dir="ltr">/);
          assert.doesNotMatch(anglais.htmlContent, /dir="rtl"/);
        }
        assert.equal(recus.length, 3);
      });
    }
  });

  for (const [porte, qui, ou] of [
    ["public.comptabilite_inviter", () => dirigeant, () => pme],
    ["public.dossier_inviter_contact", () => expert, () => dossier],
  ] as const) {
    describe(porte, () => {
      const email = `${marque}-${porte.split(".")[1]}@essai.local`;
      /** Ce que la porte rend et ce que la ligne garde : la même langue. */
      const inviter = async (adresse: string, ...langue: Array<string | null>) => {
        const r = await sousIdentiteDuServeur(qui().id, async (db) => {
          const { rows } = await db.query<{ r: { id: string; langue: string } }>(
            `select ${porte}($1, $2${langue.length ? ", $3" : ""}) as r`,
            [ou(), adresse, ...langue],
          );
          return rows[0]!.r;
        });
        const { rows } = await admin.query<{ langue: string }>(
          "select langue from identity.invitations where id = $1",
          [r.id],
        );
        assert.equal(rows[0]!.langue, r.langue);
        return r.langue;
      };

      it("sans choix, elle est bilingue", async () => {
        assert.equal(await inviter(email), "fr_ar");
        assert.equal(await inviter(email, null), "fr_ar");
      });

      it("l'anglais choisi s'enregistre, et un renvoi le reprend", async () => {
        assert.equal(await inviter(email, "en"), "en");
        assert.equal(await inviter(email.toUpperCase()), "en");
      });

      it("une autre adresse ne l'hérite pas ; un nouveau choix l'emporte", async () => {
        assert.equal(await inviter(`autre-${email}`), "fr_ar");
        assert.equal(await inviter(email, "fr_ar"), "fr_ar");
        assert.equal(await inviter(email), "fr_ar");
      });

      it("une langue inconnue est refusée", async () => {
        await assert.rejects(inviter(email, "de"), /invitations_langue_check/);
      });
    });
  }
});
