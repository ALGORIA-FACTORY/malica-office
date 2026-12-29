/**
 * L'espace privé a ses rayons — planche 10, approuvée le 7 novembre 2026.
 *
 * Un papier gardé pour soi reçoit un rayon et un nom, donnés par son auteur.
 * Personne d'autre ne les lit ni ne les écrit — pas même le dirigeant — et
 * on ne range qu'un papier PRIVÉ dont on est l'auteur.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";

import { ar } from "@malica/socle/messages-ar";
import { en } from "@malica/socle/messages-en";
import { fr } from "@malica/socle/messages-fr";
import pg from "pg";

import { fermerLePool, sousIdentite } from "./db.ts";
import { executerRpc } from "./rpc.ts";
import { personnesDEssai } from "./personne-d-essai.ts";
import { refusLisible } from "./refus.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const BASE_CONFIGUREE = Boolean(process.env["DATABASE_URL"] && ADMIN);

describe("l'espace privé a ses rayons", { skip: !BASE_CONFIGUREE }, () => {
  const admin = new pg.Pool({ connectionString: ADMIN, max: 2 });
  const marque = `rayons-${Date.now()}`;
  const amel = randomUUID();
  const patron = randomUUID();
  let tenant = "";
  let privee = "";
  let societe = "";
  let duPatron = "";

  const rpc = (qui: string, methode: string, ...args: unknown[]) =>
    sousIdentite(qui, (db) => executerRpc(db, { depot: "capture", methode, args }));

  const piece = async (auteur: string, vis: string) => {
    const r = await admin.query<{ id: string }>(
      `insert into capture.pieces (tenant_id, vis, source, storage_path, idempotency_key, created_by)
       values ($1, $2::app.vis_t, 'photo', 'essai/rien', $3, $4) returning id`,
      [tenant, vis, `${marque}-${randomUUID()}`, auteur],
    );
    return r.rows[0]!.id;
  };

  before(async () => {
    const org = await admin.query<{ id: string }>(
      `insert into identity.organizations (kind, name, jurisdiction, currency)
       values ('pme', $1, 'TN', 'TND') returning id`,
      [`Rayons ${marque}`],
    );
    tenant = org.rows[0]!.id;
    await personnesDEssai(admin, amel, patron);
    await admin.query(
      `insert into identity.memberships (tenant_id, user_id, role)
       values ($1, $2, 'collaborateur'), ($1, $3, 'dirigeant')`,
      [tenant, amel, patron],
    );
    privee = await piece(amel, "personnel");
    societe = await piece(amel, "entite");
    duPatron = await piece(patron, "personnel");
  });

  after(async () => {
    await admin.query(
      `update identity.organizations
          set archived_at = now(), archived_reason = 'fixture de test automatisé'
        where id = $1`,
      [tenant],
    );
    await admin.end();
    await fermerLePool();
  });

  it("son auteur range un papier privé : un rayon, un nom", async () => {
    const r = (await rpc(amel, "rangerPrive", privee, "sante", " Ordonnance juin ")) as {
      rayon: string;
      nom: string;
    };
    assert.equal(r.rayon, "sante");
    assert.equal(r.nom, "Ordonnance juin");
    const miens = (await rpc(amel, "mesRangementsPrives", tenant)) as Array<{ pieceId: string }>;
    assert.deepEqual(
      miens.map((x) => x.pieceId),
      [privee],
    );
  });

  it("un nouveau rangement remplace l'ancien ; un nom vide s'efface", async () => {
    const r = (await rpc(amel, "rangerPrive", privee, "Voyage", "")) as {
      rayon: string;
      nom: string | null;
    };
    assert.equal(r.rayon, "Voyage");
    assert.equal(r.nom, null);
  });

  it("le dirigeant ne lit pas les rayons d'un autre", async () => {
    const siens = (await rpc(patron, "mesRangementsPrives", tenant)) as unknown[];
    assert.equal(siens.length, 0);
  });

  it("on ne range ni le papier d'un autre, ni un papier de la société", async () => {
    await assert.rejects(rpc(patron, "rangerPrive", privee, "maison", null));
    await assert.rejects(rpc(amel, "rangerPrive", duPatron, "maison", null));
    await assert.rejects(rpc(amel, "rangerPrive", societe, "maison", null));
  });

  it("un rayon vide ou trop long est refusé", async () => {
    await assert.rejects(rpc(amel, "rangerPrive", privee, "   ", null));
    await assert.rejects(rpc(amel, "rangerPrive", privee, "x".repeat(41), null));
  });

  /*
   * Renommer un rayon (UX-15, recette du 27 novembre 2026 : « aucun moyen de
   * renommer un rayon »). Un rayon n'a pas de fiche : c'est le mot que portent
   * les rangements de la personne. Renommer, c'est changer ce mot sur TOUS ses
   * rangements de la société — les siens, jamais ceux d'un autre.
   */
  describe("renommer un rayon", () => {
    let deuxieme = "";
    let troisieme = "";
    let patronRange = "";

    before(async () => {
      deuxieme = await piece(amel, "personnel");
      troisieme = await piece(amel, "personnel");
      patronRange = await piece(patron, "personnel");
      await rpc(amel, "rangerPrive", privee, "Voyage", "Billets");
      await rpc(amel, "rangerPrive", deuxieme, "Voyage", null);
      await rpc(amel, "rangerPrive", troisieme, "sante", null);
      await rpc(patron, "rangerPrive", patronRange, "Voyage", null);
    });

    const rayons = async (qui: string) =>
      Object.fromEntries(
        (
          (await rpc(qui, "mesRangementsPrives", tenant)) as Array<{
            pieceId: string;
            rayon: string;
          }>
        ).map((r) => [r.pieceId, r.rayon]),
      );

    it("change le mot sur tous ses rangements de ce rayon, et dit combien", async () => {
      const r = (await rpc(amel, "renommerRayon", tenant, "Voyage", " Vacances ")) as {
        renommes: number;
      };
      assert.equal(r.renommes, 2);
      const miens = await rayons(amel);
      assert.equal(miens[privee], "Vacances");
      assert.equal(miens[deuxieme], "Vacances");
      assert.equal(miens[troisieme], "sante", "un autre rayon ne bouge pas");
    });

    it("garde le nom que la personne a donné à chaque papier", async () => {
      const r = (await rpc(amel, "mesRangementsPrives", tenant)) as Array<{
        pieceId: string;
        nom: string | null;
      }>;
      assert.equal(r.find((x) => x.pieceId === privee)?.nom, "Billets");
    });

    it("ne touche jamais le rayon d'un autre, même de même nom", async () => {
      assert.equal((await rayons(patron))[patronRange], "Voyage");
      const r = (await rpc(patron, "renommerRayon", tenant, "Vacances", "Autre")) as {
        renommes: number;
      };
      assert.equal(r.renommes, 0, "le dirigeant n'a pas de rayon « Vacances »");
      assert.equal((await rayons(amel))[privee], "Vacances");
    });

    it("peut renommer un rayon proposé (son code) en un mot à soi", async () => {
      const r = (await rpc(amel, "renommerRayon", tenant, "sante", "Médecin")) as {
        renommes: number;
      };
      assert.equal(r.renommes, 1);
      assert.equal((await rayons(amel))[troisieme], "Médecin");
    });

    it("refuse un mot vide, trop long, ou identique ; un rayon absent renomme zéro", async () => {
      await assert.rejects(rpc(amel, "renommerRayon", tenant, "Vacances", "   "));
      await assert.rejects(rpc(amel, "renommerRayon", tenant, "Vacances", "x".repeat(41)));
      await assert.rejects(rpc(amel, "renommerRayon", tenant, "Vacances", "Vacances"));
      const r = (await rpc(amel, "renommerRayon", tenant, "Inexistant", "Autre")) as {
        renommes: number;
      };
      assert.equal(r.renommes, 0);
    });

    it("sans société dont on est membre, rien ne se renomme", async () => {
      const etranger = randomUUID();
      await personnesDEssai(admin, etranger);
      const r = (await rpc(etranger, "renommerRayon", tenant, "Vacances", "Autre")) as {
        renommes: number;
      };
      assert.equal(r.renommes, 0);
      assert.equal((await rayons(amel))[privee], "Vacances");
    });
  });

  /*
   * Une saisie que le rangement ne prend pas est un refus, pas une panne : le client reçoit une clé
   * que l'écran dit dans la langue de la personne, jamais « erreur interne » ni un code à lire.
   */
  describe("une saisie refusée se dit dans la langue de la personne", () => {
    const LONG = "x".repeat(41);
    const refusees: Array<[string, () => Promise<unknown>]> = [
      ["un rayon vide", () => rpc(amel, "rangerPrive", privee, "   ", null)],
      ["un rayon trop long", () => rpc(amel, "rangerPrive", privee, LONG, null)],
      ["un nom trop long", () => rpc(amel, "rangerPrive", privee, "maison", "x".repeat(81))],
      ["un nouveau mot vide", () => rpc(amel, "renommerRayon", tenant, "Vacances", "   ")],
      ["un nouveau mot trop long", () => rpc(amel, "renommerRayon", tenant, "Vacances", LONG)],
      ["un mot identique", () => rpc(amel, "renommerRayon", tenant, "Vacances", "Vacances")],
    ];
    for (const [cas, appel] of refusees)
      it(cas, async () => {
        await assert.rejects(appel(), (e: unknown) => {
          const cle = refusLisible(e);
          assert.ok(cle, `un refus lisible, pas une panne : ${String(e)}`);
          for (const [langue, dico] of Object.entries({ fr, en, ar }))
            assert.ok((dico as Record<string, string>)[cle], `${cle} se dit en ${langue}`);
          assert.equal((e as { code?: string }).code, "22023");
          return true;
        });
      });
  });
});
