/**
 * Bascule de juridiction : les taux et les formes d'un pays, aucune valeur d'un autre.
 *
 * ================================================================= POURQUOI
 *
 * SOC-12 (matrice de recette v28) : « taux et formes du pays ; aucune valeur
 * d'un autre pays ». Le moteur n'a qu'un pack en base (TN) ; un deuxième pays
 * (le Sénégal, pour la succursale de Dakar) arrivera par une migration de
 * données, pas par du code. Cette épreuve garde la porte : le jour où ce pack
 * arrive — ou n'arrive pas —, le moteur ne doit ni prêter les valeurs de TN à
 * un autre pays, ni en deviner.
 *
 * Elle pose un pays FICTIF, `ZZ` (devise `ZZD`, taux et format de matricule
 * inventés pour l'épreuve — aucune donnée réglementaire réelle), et vérifie :
 *
 *   1. un pays sans pack est REFUSÉ à l'inscription (`pack_absent`), il ne se
 *      rabat pas sur la Tunisie ;
 *   2. la devise d'un dossier vient du pack de SON pays ;
 *   3. un même code de taux (`TVA19`) porte, dans chaque pack, le taux de ce
 *      pack — ni l'un ni l'autre ne voit celui de l'autre ;
 *   4. le format du matricule est celui du pays : une valeur tunisienne est
 *      refusée sous ZZ, une valeur ZZ sous TN ;
 *   5. `juridictions()` liste chaque pays avec sa devise, et rien d'autre.
 *
 * Les lignes de ZZ sont retirées à la fin : le référentiel de la base de test
 * reste celui des migrations.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/le-pack-d-un-pays-ne-prete-rien-a-l-autre.test.ts
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { creerCompte, type Utilisateur } from "./auth.ts";
import { referentiel } from "./depots/referentiel.ts";
import { fermerLePool, sousIdentiteDuServeur } from "./db.ts";
import { matriculeDEssai } from "./matricule-d-essai.ts";

const BASE_CONFIGUREE = Boolean(process.env["DATABASE_URL"] && process.env["JWT_SECRET"]);

/** Le pays fictif de l'épreuve : sept chiffres et `ZZ` — aucun autre pays n'a cette forme. */
const PAYS = "ZZ";
const FORMAT_ZZ = "[0-9]{7}ZZ";
const MATRICULE_ZZ = "1234567ZZ";

describe("la bascule de juridiction", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `pack-${Date.now()}`;
  let u: Utilisateur;
  let packTn = "";
  let packZz = "";
  let tauxTn = new Map<string, string>();

  const admin = async <T>(f: (p: pg.Pool) => Promise<T>) => {
    const p = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });
    try {
      return await f(p);
    } finally {
      await p.end();
    }
  };

  const lu = <T>(
    f: (db: Parameters<Parameters<typeof sousIdentiteDuServeur<T>>[1]>[0]) => Promise<T>,
  ) => sousIdentiteDuServeur(u.id, f);

  before(async () => {
    const c = await creerCompte(`${marque}@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(c);
    u = c;
    await admin(async (p) => {
      const { rows } = await p.query<{ id: string }>(
        `select id from ref.jurisdiction_packs where jurisdiction = 'TN' order by effective_from desc limit 1`,
      );
      packTn = rows[0]!.id;
      const { rows: zz } = await p.query<{ id: string }>(
        `insert into ref.jurisdiction_packs (jurisdiction, version, effective_from, source, currency)
         values ($1, 'essai.1', date '2026-01-01', 'fixture de test automatisé', 'ZZD')
         returning id`,
        [PAYS],
      );
      packZz = zz[0]!.id;
      // Le même code que la Tunisie, un taux d'un autre pays : si une lecture
      // mêle les packs, le taux lu n'est plus celui du pack demandé.
      await p.query(
        `insert into ref.tva_rates (pack_version_id, code, label, rate, valid_from)
         values ($1, 'TVA19', 'Taux normal fictif', 0.080000, date '2026-01-01'),
                ($1, 'TVA05', 'Taux réduit fictif', 0.050000, date '2026-01-01')`,
        [packZz],
      );
      await p.query(
        `insert into ref.identifiant_formats
           (pack_version_id, jurisdiction, kind, label, pattern, exemple, valid_from)
         values ($1, $2, 'matricule_fiscal', 'Matricule fictif', $3, $4, date '2026-01-01')`,
        [packZz, PAYS, FORMAT_ZZ, MATRICULE_ZZ],
      );
    });
    tauxTn = new Map(
      (await lu((db) => referentiel.taxRates(db, packTn, "TN"))).map((t) => [t.code, t.rate]),
    );
  });

  after(async () => {
    await admin(async (p) => {
      await p.query(`delete from ref.identifiant_formats where pack_version_id = $1`, [packZz]);
      await p.query(`delete from ref.tva_rates where pack_version_id = $1`, [packZz]);
      await p.query(`delete from ref.jurisdiction_packs where id = $1`, [packZz]);
    });
    await fermerLePool();
  });

  /** Une société par compte : l'offre d'essai n'en porte qu'une. */
  const creer = async (juridiction: string, mf: string | null, devise: string | null = null) => {
    const c = await creerCompte(
      `${marque}-${juridiction.toLowerCase()}@essai.local`,
      "MotDePasseTresLong2026!",
    );
    assert.ok(c);
    return sousIdentiteDuServeur(c.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('pme', $1, 'autonome', $2, $3, $4) as id`,
        [`${marque} ${juridiction}`.toUpperCase(), mf, juridiction, devise],
      );
      return rows[0]!.id;
    });
  };

  const devise = (org: string) =>
    admin(async (p) => {
      const { rows } = await p.query<{ currency: string; jurisdiction: string }>(
        `select currency, jurisdiction from identity.organizations where id = $1`,
        [org],
      );
      return rows[0]!;
    });

  const archiver = (org: string) =>
    admin((p) =>
      p.query(
        `update identity.organizations set archived_at = now(),
                archived_reason = 'fixture de test automatisé' where id = $1`,
        [org],
      ),
    );

  it("l'épreuve a bien deux packs, et les taux de TN sont ceux des migrations", () => {
    assert.notEqual(packTn, packZz);
    assert.equal(tauxTn.get("TVA19"), "0.1900");
  });

  it("un pays sans pack est refusé : il ne se rabat pas sur la Tunisie", async () => {
    await assert.rejects(
      creer("SN", null),
      (e: Error) => /refus\.referentiel\.pack_absent/.test(e.message),
      "SN n'a pas de pack : l'inscription doit le dire, pas ouvrir un dossier tunisien",
    );
    assert.equal(await lu((db) => referentiel.activePack(db, "SN")), null);
  });

  it("la devise d'un dossier vient du pack de son pays", async () => {
    const tn = await creer("TN", matriculeDEssai());
    const zz = await creer(PAYS, MATRICULE_ZZ);
    try {
      assert.deepEqual(await devise(tn), { currency: "TND", jurisdiction: "TN" });
      assert.deepEqual(await devise(zz), { currency: "ZZD", jurisdiction: PAYS });
    } finally {
      await archiver(tn);
      await archiver(zz);
    }
  });

  it("un même code de taux porte, dans chaque pack, le taux de ce pack", async () => {
    const [rTn, rZz] = await lu(async (db) => [
      await referentiel.taxRates(db, packTn, "TN"),
      await referentiel.taxRates(db, packZz, PAYS),
    ]);
    const parCode = (l: Array<{ code: string; rate: string; jurisdiction: string }>) =>
      Object.fromEntries(l.map((t) => [t.code, t.rate]));
    assert.deepEqual(parCode(rZz!), { TVA19: "0.0800", TVA05: "0.0500" });
    assert.equal(parCode(rTn!)["TVA19"], "0.1900");
    assert.equal(parCode(rTn!)["TVA05"], undefined, "un taux de ZZ est apparu dans le pack de TN");
    assert.ok(rZz!.every((t) => t.jurisdiction === PAYS));
    assert.ok(rTn!.every((t) => t.jurisdiction === "TN"));
    // Rien de la Tunisie sous ZZ : ni son taux 0,19 ni ses codes propres.
    assert.ok(!rZz!.some((t) => ["0.1900", "0.1300", "0.0700"].includes(t.rate)));
    assert.ok(!rZz!.some((t) => ["TVA13", "TVA07", "EXO", "EXPORT"].includes(t.code)));
  });

  it("le format du matricule est celui du pays : aucun format d'un autre pays", async () => {
    const verifier = (pays: string, valeur: string) =>
      lu(async (db) => {
        const { rows } = await db.query<{ r: string | null }>(
          `select public.identifiant_verifier($1, 'matricule_fiscal', $2) as r`,
          [pays, valeur],
        );
        return rows[0]!.r;
      });
    assert.equal(await verifier(PAYS, MATRICULE_ZZ), null);
    assert.equal(await verifier("TN", matriculeDEssai()), null);
    assert.match((await verifier(PAYS, matriculeDEssai())) ?? "", /refus\.identifiant\.invalide/);
    assert.match((await verifier("TN", MATRICULE_ZZ)) ?? "", /refus\.identifiant\.invalide/);
  });

  it("juridictions() liste chaque pays avec sa propre devise", async () => {
    const l = await lu((db) => referentiel.juridictions(db));
    const parPays = Object.fromEntries(l.map((j) => [j.jurisdiction, j.currency]));
    assert.equal(parPays["TN"], "TND");
    assert.equal(parPays[PAYS], "ZZD");
    assert.equal(parPays["SN"], undefined, "un pays sans pack ne se liste pas");
  });
});
