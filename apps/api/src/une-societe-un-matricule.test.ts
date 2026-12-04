/**
 * Un matricule, une société.
 *
 * ================================================================= POURQUOI
 *
 * Recette du 20 octobre 2026 : un second compte pouvait créer une société
 * portant le matricule d'une société existante — « Algoria Factory » existait
 * deux fois sur le staging. Une identité fiscale n'a qu'un titulaire, et un
 * mandat proposé par matricule doit savoir vers QUI il part.
 *
 * ============================================================= CE QU'ON EXIGE
 *
 * - le second compte est refusé, avec un motif qui lui dit quoi faire ;
 * - la casse et les espaces ne contournent pas la règle ;
 * - une société archivée garde son matricule : la recréer est refusé, nommément, pour
 *   la réactiver sans doublon ni historique coupé (recette famille F, F-04) ;
 * - une autre juridiction n'est pas concernée (le motif est par juridiction).
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { MESSAGES } from "@malica/socle/messages";

import { creerCompte, type Utilisateur } from "./auth.ts";
import { fermerLePool, sousIdentite } from "./db.ts";
import { matriculeDEssai } from "./matricule-d-essai.ts";
import { organisationDEssai } from "./organisation-d-essai.ts";

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["JWT_SECRET"] && process.env["DATABASE_URL_ADMIN"],
);

describe("un matricule, une société", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `um-${Date.now()}`;
  let a: Utilisateur;
  let b: Utilisateur;
  const creees: string[] = [];

  async function creer(u: Utilisateur, legalId: string, nom?: string): Promise<string> {
    const id = await sousIdentite(u.id, async (db) => {
      const { rows } = await organisationDEssai(db, `'pme', $1, 'autonome', $2, 'TN', 'TND'`, [
        nom ?? `${marque} ${u.email}`,
        legalId,
      ]);
      return rows[0]!.id;
    });
    creees.push(id);
    return id;
  }

  // Les sociétés d'essai s'archivent par l'administration : aucune porte
  // n'archive une organisation, et un client n'écrit plus une table.
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });
  async function archiver(id: string): Promise<void> {
    await admin.query(
      `update identity.organizations set archived_at = now(),
              archived_reason = 'fixture de test automatisé'
        where id = $1 and archived_at is null`,
      [id],
    );
  }

  before(async () => {
    const ca = await creerCompte(`${marque}-a@essai.local`, "MotDePasseTresLong2026!");
    const cb = await creerCompte(`${marque}-b@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(ca && cb);
    a = ca;
    b = cb;
  });

  after(async () => {
    try {
      for (const id of creees) await archiver(id);
    } finally {
      await admin.end();
      await fermerLePool();
    }
  });

  it("un second compte ne crée pas la société d'un autre, et apprend quoi faire", async () => {
    const mf = matriculeDEssai();
    await creer(a, mf);
    await assert.rejects(creer(b, mf), (e: Error & { code?: string }) => {
      assert.equal(e.code, "23505");
      assert.match(e.message, /refus\.societe\.matricule_existant$/);
      // La clé se dit dans la langue de la personne, et dit quoi faire.
      assert.match(
        MESSAGES.fr["refus.societe.matricule_existant"],
        /Demandez l’accès à son dirigeant/,
      );
      return true;
    });
  });

  it("ni la casse ni les espaces ne contournent la règle", async () => {
    const mf = matriculeDEssai();
    await creer(a, mf);
    await assert.rejects(
      creer(b, `  ${mf.toLowerCase()}  `),
      /refus\.societe\.matricule_existant$/,
    );
  });

  it("le même compte qui reprend son inscription retrouve SA société, sans doublon", async () => {
    // Recette : quitter l'inscription puis la reprendre créait une seconde société.
    const mf = matriculeDEssai();
    const premiere = await creer(a, mf);
    assert.equal(await creer(a, ` ${mf.toLowerCase()} `), premiere);
  });

  it("un nom de société fait d'espaces est refusé avec un motif, pas une erreur interne", async () => {
    await assert.rejects(
      creer(a, matriculeDEssai(), "  \t  "),
      /refus\.dossier\.raison_sociale_requise$/,
    );
  });

  it("une société archivée garde son matricule : ni son dirigeant ni un autre ne la recrée", async () => {
    const mf = matriculeDEssai();
    const id = await creer(a, mf);
    await archiver(id);
    for (const u of [a, b])
      await assert.rejects(creer(u, mf), /refus\.societe\.matricule_archive$/);
    assert.ok(MESSAGES.fr["refus.societe.matricule_archive"]);
  });
});
