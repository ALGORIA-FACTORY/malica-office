/**
 * Chaque lecture terminée est relue par les règles de sa grille, sous de vraies identités.
 *
 *   — une règle contredite et un champ dû manquant se signalent ; la pièce garde son état ;
 *   — un champ annoncé sur la page mais mal lu est illisible, jamais manquant ;
 *   — la pièce liée se trouve par son numéro ; tant qu'elle manque, rien n'est contredit, et son
 *     arrivée fait reprendre la pièce qui l'attendait ;
 *   — une autre société ne prête jamais ses pièces ;
 *   — le contrôle ne garde aucune valeur lue, ne s'écrit que par la porte du serveur, ne se réécrit pas ;
 *   — la tour le voit dans le parcours de la pièce, et dit quand une personne a corrigé depuis.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { ControleDansLeParcours } from "@malica/socle/ports/repositories";
import pg from "pg";

import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "../circuit-d-essai.ts";
import { sousIdentite, sousIdentiteDuServeur } from "../db.ts";
import { executerRpc } from "../rpc.ts";
import type { Constat, ControleDeGrille } from "./controler.ts";

const JOUR = "2026-09-15";
const EMETTEUR = { matricule_fiscal_emetteur: "1234567A/A/M/000" };
type Champs = Readonly<Record<string, string | readonly [string | null, string]>>;

describe(
  "chaque lecture est contrôlée par les règles de sa grille",
  { skip: !BASE_CONFIGUREE },
  () => {
    const marque = `controle-${Date.now()}`;
    let s: SocieteDEssai;
    let voisine: SocieteDEssai;
    let admin: pg.Pool;

    const serveur = <T>(qui: string, methode: string, ...args: unknown[]) =>
      sousIdentiteDuServeur(qui, (db) =>
        executerRpc(db, { depot: "capture", methode, args }, "serveur"),
      ) as Promise<T>;

    /** Dépose une pièce et y inscrit une lecture ; `[valeur, statut]` pour un statut autre que prouvé. */
    async function lire(societe: SocieteDEssai, grille: string, champs: Champs): Promise<string> {
      const piece = await societe.deposer("amel", "entite");
      await inscrire(societe, piece, grille, champs);
      return piece;
    }
    const inscrire = (societe: SocieteDEssai, pieceId: string, grille: string, champs: Champs) =>
      serveur(societe.gens.amel.id, "inscrireChampsLus", {
        pieceId,
        packId: societe.pack,
        jour: JOUR,
        grille,
        issue: "ambigue",
        champs: Object.entries(champs).map(([champ, v]) => {
          const [valeur, statut] = typeof v === "string" ? [v, "prouve"] : v;
          return {
            champ,
            rang: null,
            instance: null,
            valeur,
            statut,
            citations: valeur === null ? [] : [{ page: 1, ordinal: 1 }],
          };
        }),
      });
    const controler = (piece: string, societe = s) =>
      serveur<(ControleDeGrille & { reprises: number }) | null>(
        societe.gens.amel.id,
        "controlerLesRegles",
        piece,
      );
    const constat = (c: { constats: readonly Constat[] } | null, code: string) =>
      c?.constats.find((x) => x.code === code);
    const dernier = async (piece: string) =>
      (
        await admin.query<{ comptes: ControleDeGrille["comptes"]; constats: Constat[] }>(
          `select comptes, constats from capture.controles_de_grille
          where piece_id = $1 order by created_at desc limit 1`,
          [piece],
        )
      ).rows[0] ?? null;

    before(async () => {
      admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });
      [s, voisine] = [await monterUneSociete(marque), await monterUneSociete(`${marque}-voisine`)];
    });
    after(async () => {
      await s.fermer();
      await voisine.fermer();
      await admin.end();
    });

    it("l'avoir se compare à sa facture : absente, rien n'est contredit ; son arrivée le reprend", async () => {
      const avoir = await lire(s, "avoir", {
        ...EMETTEUR,
        numero_avoir: "AV-7",
        ref_facture_origine: "FA/2026-101",
        total_ttc: "500000",
      });
      const seul = await controler(avoir);
      assert.deepEqual(constat(seul, "P01"), {
        genre: "regle",
        code: "P01",
        issue: "non_evaluable",
        raisons: ["piece_liee_absente:facture"],
      });

      // La même facture chez une autre société ne se lie pas.
      const ailleurs = await lire(voisine, "facture", {
        ...EMETTEUR,
        numero_facture: "FA/2026-101",
        total_ttc: "100000",
      });
      await controler(ailleurs, voisine);
      assert.equal(constat(await controler(avoir), "P01")?.issue, "non_evaluable");

      const facture = await lire(s, "facture", {
        ...EMETTEUR,
        numero_facture: "FA 2026 101",
        total_ttc: "300000",
      });
      const fait = await controler(facture);
      assert.ok(fait && fait.reprises >= 1, "l'avoir est repris");
      assert.equal(constat(await dernier(avoir), "P01")?.issue, "contredite");

      // La facture relue plus haute : l'avoir reprend son dernier mot.
      await inscrire(s, facture, "facture", {
        ...EMETTEUR,
        numero_facture: "FA 2026 101",
        total_ttc: "800000",
      });
      await controler(facture);
      assert.equal(constat(await dernier(avoir), "P01")?.issue, "respectee");
    });

    it("un numéro en chiffres arabes trouve sa pièce ; un numéro voisin n'en est pas une", async () => {
      const facture = (numero_facture: string, total_ttc: string) =>
        lire(s, "facture", { ...EMETTEUR, numero_facture, total_ttc });
      await facture("٧٦٥٤٣٢١A001", "300000");
      const avoir = await lire(s, "avoir", {
        ...EMETTEUR,
        ref_facture_origine: "7654321A001",
        total_ttc: "500000",
      });
      assert.equal(constat(await controler(avoir), "P01")?.issue, "contredite");

      await facture("7654322A002", "300000");
      const voisin = await lire(s, "avoir", {
        ...EMETTEUR,
        ref_facture_origine: "7654322A001",
        total_ttc: "500000",
      });
      assert.deepEqual(constat(await controler(voisin), "P01")?.raisons, [
        "piece_liee_absente:facture",
      ]);
    });

    it("une valeur incertaine ne contredit jamais", async () => {
      await lire(s, "facture", { ...EMETTEUR, numero_facture: "FA-202", total_ttc: "100000" });
      const avoir = await lire(s, "avoir", {
        ...EMETTEUR,
        ref_facture_origine: "FA-202",
        total_ttc: ["500000", "signale"],
      });
      assert.deepEqual(constat(await controler(avoir), "P01")?.raisons, [
        "valeur_incertaine:total_ttc",
      ]);
    });

    it("deux pièces au même numéro et au même émetteur se signalent", async () => {
      const champs = { ...EMETTEUR, numero_facture: "D-1" };
      await lire(s, "facture", champs);
      const seconde = await lire(s, "facture", champs);
      assert.equal(constat(await controler(seconde), "P06")?.issue, "contredite");
      const autre = await lire(s, "facture", { ...champs, numero_facture: "D-2" });
      assert.equal(constat(await controler(autre), "P06")?.issue, "respectee");
    });

    it("un champ dû absent de la page manque ; annoncé mais mal lu, il est illisible", async () => {
      const piece = await lire(s, "facture", {
        total_ht: "100000",
        type_document: [null, "signale"],
      });
      // Sans texte gardé, personne n'a cherché le champ : rien ne se dit manquant.
      const aveugle = await controler(piece);
      assert.equal(aveugle?.comptes.champs["manquant"] ?? 0, 0);

      const { rows } = await admin.query<{ repere: string }>(
        `select c.reperes_fr[1] as repere from ref.grille_champs c join ref.grilles g on g.id = c.grille_id
        where g.code = 'facture' and c.code = 'numero_facture'`,
      );
      const mots = `ACME ${rows[0]!.repere} Total`.split(" ");
      for (const [i, m] of mots.entries())
        await admin.query(
          `insert into capture.token_plan (tenant_id, piece_id, page, ordinal, text, x0, y0, x1, y1)
         values ($1, $2, 1, $3, $4, 0, 0, 0.1, 0.1)`,
          [s.pme, piece, i + 1, m],
        );
      const vue = await controler(piece);
      assert.equal(constat(vue, "numero_facture")?.issue, "illisible");
      assert.equal(constat(vue, "type_document")?.issue, "illisible");
      assert.equal(constat(vue, "total_ht"), undefined);
      assert.ok((vue?.comptes.champs["manquant"] ?? 0) > 0, "les autres champs dus manquent");
    });

    it("la pièce garde son état, le contrôle ne garde aucune valeur, et le même ne s'inscrit pas deux fois", async () => {
      const piece = await lire(s, "facture", {
        numero_facture: "SECRET-998877",
        total_ttc: "123456789",
      });
      const etat = async () =>
        (
          await admin.query(
            `select status, document_kind, document_kind_statut, updated_at
                             from capture.pieces where id = $1`,
            [piece],
          )
        ).rows[0];
      const avant = await etat();
      await controler(piece);
      await controler(piece);
      assert.deepEqual(await etat(), avant);
      const { rows } = await admin.query<{ t: string }>(
        `select c::text as t from capture.controles_de_grille c where piece_id = $1`,
        [piece],
      );
      assert.equal(rows.length, 1);
      assert.doesNotMatch(rows[0]!.t, /998877|123456789/u);
    });

    it("seul le serveur contrôle ; rien ne se réécrit ; une autre société ne lit rien", async () => {
      const piece = await lire(s, "facture", { numero_facture: "P-1" });
      await controler(piece);
      const amel = s.gens.amel.id;
      await assert.rejects(
        sousIdentite(amel, (db) =>
          executerRpc(db, { depot: "capture", methode: "controlerLesRegles", args: [piece] }),
        ),
      );
      await assert.rejects(
        sousIdentite(amel, (db) =>
          db.query(
            `select public.capture_controle_de_grille_inscrire($1, gen_random_uuid(), $2::date, '{}', '[]')`,
            [piece, JOUR],
          ),
        ),
        /refus\.reserve\.serveur/,
      );
      await assert.rejects(
        sousIdentiteDuServeur(amel, (db) =>
          db.query(
            `select public.capture_controle_de_grille_inscrire($1, gen_random_uuid(), $2::date, '{}', '[]')`,
            [piece, JOUR],
          ),
        ),
        /refus\.introuvable\.piece/,
      );
      await assert.rejects(
        admin.query(`update capture.controles_de_grille set comptes = '{}' where piece_id = $1`, [
          piece,
        ]),
      );
      const lus = (qui: string) =>
        sousIdentite(
          qui,
          async (db) =>
            (
              await db.query(`select 1 from capture.controles_de_grille where piece_id = $1`, [
                piece,
              ])
            ).rowCount,
        );
      assert.equal(await lus(amel), 1);
      assert.equal(await lus(voisine.gens.amel.id), 0);
    });

    it("la tour voit le dernier contrôle, et sait qu'une personne a corrigé depuis", async () => {
      const champs = { ...EMETTEUR, numero_facture: "T-1", total_ttc: "777000" };
      await lire(s, "facture", champs);
      const piece = await lire(s, "facture", champs);
      await controler(piece);
      const parcours = async () => {
        const db = await admin.connect();
        try {
          await db.query("begin");
          await db.query(
            "insert into app.platform_operators (user_id, note) values ($1, 'recette') on conflict do nothing",
            [voisine.gens.expert.id],
          );
          await db.query("set local role authenticated");
          await db.query("select set_config('request.jwt.claim.sub', $1, true)", [
            voisine.gens.expert.id,
          ]);
          const { rows } = await db.query<{ r: { controle: ControleDansLeParcours } }>(
            `select plateforme.piece_parcours($1, 'Essai') as r`,
            [piece],
          );
          return rows[0]!.r.controle;
        } finally {
          await db.query("rollback");
          db.release();
        }
      };
      const vu = await parcours();
      assert.deepEqual(
        vu.regles.map((r) => r.code),
        ["P06"],
      );
      assert.ok(vu.regles[0]!.texte.length > 0);
      assert.equal(vu.comptes.regles.contredite, 1);
      assert.equal(vu.corrigee, false);
      assert.doesNotMatch(JSON.stringify(vu), /777000/u);
      await admin.query(
        `insert into capture.precisions (tenant_id, piece_id, champ, valeur, decided_by)
       values ($1, $2, 'document_date', '2026-09-15', $3)`,
        [s.pme, piece, s.gens.amel.id],
      );
      assert.equal((await parcours()).corrigee, true);
    });

    it("une pièce sans lecture ne se contrôle pas", async () => {
      assert.equal(await controler(await s.deposer("amel", "entite")), null);
    });
  },
);
