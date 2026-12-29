/**
 * Les calculs d'un dossier (prorata de l'année, amende des espèces, second regard) répondent à qui
 * le tient ; une autre comptabilité reçoit la réponse d'un identifiant inconnu.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/un-calcul-du-dossier-repond-a-qui-le-tient.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";

import type { Utilisateur } from "./auth.ts";
import { sousIdentite } from "./db.ts";
import { BASE_CONFIGUREE, ouvrirLesDossiersATva } from "./dossier-a-tva-d-essai.ts";

describe("un calcul du dossier", { skip: !BASE_CONFIGUREE }, () => {
  let essais: Awaited<ReturnType<typeof ouvrirLesDossiersATva>>;
  let s: Awaited<ReturnType<typeof essais.monter>>;
  let etranger: Utilisateur;

  before(async () => {
    essais = await ouvrirLesDossiersATva("qui-tient");
    s = await essais.monter();
    etranger = (await essais.monter()).expert;
  });
  after(() => essais.fermer());

  /** Ce que rend une requête sous l'identité de quelqu'un. */
  const lire = (qui: Utilisateur, sql: string, ...valeurs: unknown[]) =>
    sousIdentite(qui.id, async (db) => (await db.query<{ r: unknown }>(sql, valeurs)).rows);

  it("le prorata de l'année ne se calcule que pour qui tient les livres", async () => {
    const annee = `select app.prorata_de_l_annee($1, 2025, '{}') ->> 'annee' as r`;
    assert.equal((await lire(s.expert, annee, s.pme)).length, 1);
    await assert.rejects(lire(etranger, annee, s.pme), /refus\.introuvable\.dossier/);
    await assert.rejects(lire(etranger, annee, randomUUID()), /refus\.introuvable\.dossier/);

    const calcul = JSON.stringify({
      regularisation: "2026-01-01",
      achats: [{ biens: false, code: "TVA19", ecart: "100", regularisable: true }],
    });
    const ecriture = `select compte as r from app.ecriture_du_prorata($1, $2, true, true)`;
    assert.equal((await lire(s.expert, ecriture, s.pme, calcul)).length, 2);
    assert.deepEqual(await lire(etranger, ecriture, s.pme, calcul), []);
  });

  it("l'amende des espèces suit la devise d'une société qu'on lit", async () => {
    const amende = `select amende as r from app.amende_pour_especes($1, 12000, date '2026-05-04')`;
    assert.equal((await lire(s.expert, amende, s.pme)).length, 1);
    assert.equal((await lire(s.dirigeant, amende, s.pme)).length, 1);
    assert.deepEqual(await lire(etranger, amende, s.pme), []);
  });

  it("le second regard se dit au cabinet du dossier ; sans réponse, il n'est jamais levé", async () => {
    const { rows } = await essais.admin.query<{ id: string }>(
      `insert into socle.ecritures (tenant_id, vis, journal, date_ecriture, devise, libelle,
                                    pack_version_id, status, created_by)
       values ($1, 'partage', 'OD', date '2026-05-04', 'TND', 'Essai', $2, 'proposee', $3)
       returning id`,
      [s.pme, essais.packId, s.expert.id],
    );
    const regard = `select app.second_regard_requis($1) as r`;
    assert.deepEqual(await lire(s.expert, regard, rows[0]!.id), [{ r: false }]);
    assert.deepEqual(await lire(etranger, regard, rows[0]!.id), [{ r: null }]);
    assert.deepEqual(await lire(etranger, regard, randomUUID()), [{ r: null }]);
  });

  it("ce que seule la base se demande ne s'appelle pas d'une session", async () => {
    for (const appel of [
      `select app.est_une_regularisation_du_prorata($1) as r`,
      `select app.cours_de_la_facture_de_l_avoir($1) as r`,
    ])
      await assert.rejects(lire(s.expert, appel, randomUUID()), /permission denied for function/);
  });
});
