/**
 * Une écriture porte un numéro définitif : continu par dossier, exercice et journal, donné à son
 * inscription, jamais repris. Une date à venir se refuse, sauf pour défaire une écriture déjà datée
 * en avance ; et l'export dit ce que sa période laisse dehors.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/une-ecriture-porte-un-numero-definitif.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { ConstatsDExport } from "@malica/socle/ports/repositories";

import {
  BASE_CONFIGUREE,
  monterUneSociete,
  saisirLaClotureDEssai,
  type SocieteDEssai,
} from "./circuit-d-essai.ts";
import { fermerLePool, sousIdentiteDuServeur } from "./db.ts";
import { office } from "./depots/office.ts";

describe("une écriture porte un numéro définitif", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  /** Un second dossier, dont l'exercice se clôt au 30 juin. */
  let juin: SocieteDEssai;

  before(async () => {
    s = await monterUneSociete(`numeros-${Date.now()}`);
    juin = await monterUneSociete(`numeros-juin-${Date.now()}`);
    await saisirLaClotureDEssai(juin.admin, juin.pme, juin.gens.amel.id, "06-30");
  });
  after(async () => {
    try {
      await s?.fermer();
      await juin?.fermer();
    } finally {
      await fermerLePool();
    }
  });

  /** Une facture déposée, partagée, et prête à porter une écriture. */
  const piece = async (d: SocieteDEssai) => {
    const id = await d.deposer("amel", "entite");
    await d.lire("amel", id);
    await d.fait("amel", "collab.setPieceVis", id, "partage");
    await sousIdentiteDuServeur(d.gens.expert.id, (db) =>
      db.query(`select public.piece_type_etabli_par_le_cabinet($1)`, [id]),
    );
    return id;
  };
  const proposer = async (d: SocieteDEssai, date: string) => {
    const pieceId = await piece(d);
    return sousIdentiteDuServeur(d.gens.expert.id, (db) =>
      office.propose(db, {
        pieceId,
        journal: "ACH",
        date,
        libelle: "Facture essai",
        packVersionId: d.pack,
        devise: "TND",
        lignes: [
          { account_code: "601", libelle: "Achat", debit: "100", credit: "0", tax_code: "EXO" },
          { account_code: "401", libelle: "Tiers", debit: "0", credit: "100", tax_code: null },
        ],
      }),
    );
  };
  const inscrire = async (d: SocieteDEssai, id: string) => {
    await sousIdentiteDuServeur(d.gens.expert.id, (db) => office.book(db, id));
    return id;
  };
  const lire = async (id: string) =>
    (
      await s.admin.query<{
        exercice: number | null;
        numero: string | null;
        libelle: string;
        date: string;
      }>(
        `select exercice, numero::text, libelle, date_ecriture::text as date
           from socle.ecritures where id = $1`,
        [id],
      )
    ).rows[0]!;
  const numerote = async (d: SocieteDEssai, date: string) => {
    const e = await lire(await inscrire(d, await proposer(d, date)));
    return [e.exercice, Number(e.numero)];
  };
  const contrePasser = (id: string) =>
    sousIdentiteDuServeur(s.gens.expert.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.socle_ecriture_contre_passer($1, $2) as id`,
        [id, Object.values(s.motifs)[0]],
      );
      return rows[0]!.id;
    });
  const jour = async (decalage: number) =>
    (
      await s.admin.query<{ j: string }>(
        `select (public.jour_du_dossier($1) + $2::int)::text as j`,
        [s.pme, decalage],
      )
    ).rows[0]!.j;

  it("proposée, elle n'en a pas ; les suivantes se suivent, quelle que soit leur date", async () => {
    const id = await proposer(s, "2026-10-02");
    assert.deepEqual([(await lire(id)).exercice, (await lire(id)).numero], [null, null]);
    assert.deepEqual(await numerote(s, "2026-10-05"), [2026, 1]);
    assert.deepEqual(await numerote(s, "2026-09-01"), [2026, 2]);
    await inscrire(s, id);
    assert.equal((await lire(id)).numero, "3");
  });

  it("sans clôture saisie, chaque année civile a sa suite", async () => {
    assert.deepEqual(await numerote(s, "2025-12-31"), [2025, 1]);
  });

  it("clôturé au 30 juin, l'exercice d'une date est celui qui se clôt après elle", async () => {
    assert.deepEqual(await numerote(juin, "2026-06-30"), [2026, 1]);
    assert.deepEqual(await numerote(juin, "2026-07-01"), [2027, 1]);
    assert.deepEqual(await numerote(juin, "2025-07-01"), [2026, 2]);
  });

  it("une inscription annulée rend son numéro : la suite n'a pas de trou", async () => {
    const [, avant] = await numerote(s, "2026-10-06");
    const id = await proposer(s, "2026-10-06");
    await assert.rejects(
      sousIdentiteDuServeur(s.gens.expert.id, async (db) => {
        await office.book(db, id);
        throw new Error("panne d'essai");
      }),
      /panne d'essai/,
    );
    assert.equal((await lire(id)).numero, null);
    assert.deepEqual(await numerote(s, "2026-10-06"), [2026, avant! + 1]);
  });

  it("cinq inscriptions au même instant prennent cinq numéros qui se suivent", async () => {
    const [, avant] = await numerote(s, "2026-10-07");
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push(await proposer(s, "2026-10-07"));
    await Promise.all(ids.map((id) => inscrire(s, id)));
    const numeros = [];
    for (const id of ids) numeros.push(Number((await lire(id)).numero));
    assert.deepEqual(
      numeros.sort((a, b) => a - b),
      [1, 2, 3, 4, 5].map((i) => avant! + i),
    );
  });

  it("le numéro et l'exercice ne se changent plus", async () => {
    const id = await inscrire(s, await proposer(s, "2026-10-08"));
    for (const c of ["numero = numero + 100", "exercice = exercice + 1"]) {
      await assert.rejects(
        s.admin.query(`update socle.ecritures set ${c} where id = $1`, [id]),
        /immuable/,
      );
    }
  });

  it("une contre-passation prend le numéro suivant et cite celui qu'elle annule", async () => {
    const id = await inscrire(s, await proposer(s, "2026-10-09"));
    const origine = await lire(id);
    const annulee = await lire(await contrePasser(id));
    assert.equal(Number(annulee.numero), Number(origine.numero) + 1);
    const cite = `(ACH-2026-${origine.numero!.padStart(6, "0")})`;
    assert.ok(annulee.libelle.endsWith(cite), annulee.libelle);
    assert.deepEqual(await lire(id), origine);
  });

  describe("la date", () => {
    it("aujourd'hui passe, demain se refuse", async () => {
      await inscrire(s, await proposer(s, await jour(0)));
      const demain = await proposer(s, await jour(1));
      await assert.rejects(inscrire(s, demain), /refus\.ecriture\.date_a_venir/);
      assert.equal((await lire(demain)).numero, null);
    });

    it("une écriture déjà datée en avance se dit à l'export, puis se défait à sa date", async () => {
      const constats = () =>
        s.fait(
          "expert",
          "exports.constats",
          s.cabinet,
          s.pme,
          "2026-10-01",
          "2026-10-31",
        ) as Promise<ConstatsDExport>;
      assert.deepEqual(await constats(), {
        nonTransmises: 0,
        aVenir: 0,
        derniereDate: null,
        clotureSaisie: false,
      });
      // Inscrite avant que la base ne refuse ces dates : les gardes se lèvent pour la rejouer.
      const id = await inscrire(s, await proposer(s, "2026-10-10"));
      const c = await s.admin.connect();
      try {
        await c.query("begin; set local session_replication_role = replica");
        await c.query(`update socle.ecritures set date_ecriture = '2062-10-10' where id = $1`, [
          id,
        ]);
        await c.query("commit");
      } finally {
        c.release();
      }
      const vu = await constats();
      assert.deepEqual([vu.aVenir, vu.derniereDate], [1, "2062-10-10"]);
      assert.equal((await lire(await contrePasser(id))).date, "2062-10-10");
      assert.equal((await constats()).aVenir, 0);
    });
  });

  it("l'export compte les écritures que la société n'a pas transmises, sans en dire plus", async () => {
    const id = await inscrire(juin, await proposer(juin, "2026-08-03"));
    const constats = () =>
      juin.fait(
        "expert",
        "exports.constats",
        juin.cabinet,
        juin.pme,
        "2026-08-01",
        "2026-08-31",
      ) as Promise<ConstatsDExport>;
    assert.deepEqual(
      [(await constats()).nonTransmises, (await constats()).clotureSaisie],
      [0, true],
    );
    await juin.admin.query(`update socle.ecritures set vis = 'entite' where id = $1`, [id]);
    assert.equal((await constats()).nonTransmises, 1);
    // Une autre comptabilité ne lit rien de ce dossier.
    await assert.rejects(
      s.fait("expert", "exports.constats", s.cabinet, juin.pme, "2026-08-01", "2026-08-31"),
    );
  });
});
