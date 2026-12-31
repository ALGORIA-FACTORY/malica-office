/**
 * Une fonction de la base répond à qui lit le dossier.
 *
 * Certaines fonctions rendent un fait d'une société, d'une pièce ou d'une licence sans passer par
 * une politique de lecture : elles sont `security definer`. Chacune vérifie donc qui demande
 * (`app.dossier_ouvert`, `app.piece_ouverte`, `facturation.licence_ouverte`), ou ne s'appelle que
 * d'une autre fonction de la base. Trois preuves, sous l'identité de chacun :
 *
 *   1. pour un compte sans société, un dossier existant a la réponse d'un identifiant inconnu ;
 *   2. la société et sa comptabilité gardent exactement la réponse que la base se donne ;
 *   3. les fonctions internes ne s'appellent pas d'une session de personne.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/une-fonction-repond-a-qui-lit-le-dossier.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";

import { creerCompte } from "./auth.ts";
import {
  BASE_CONFIGUREE,
  monterUneSociete,
  saisirLaClotureDEssai,
  type SocieteDEssai,
} from "./circuit-d-essai.ts";
import { fermerLePool, sousIdentite } from "./db.ts";

/** Une lecture : ce qu'on demande, et l'identifiant qu'elle reçoit. */
interface Lecture {
  dit: string;
  sql: string;
  sur: "societe" | "piece" | "reprise" | "archivee" | "retournee" | "licence" | "facture";
}

const LECTURES: readonly Lecture[] = [
  { dit: "le mois où la TVA est prise", sql: "app.tva_mois_pris($1)", sur: "piece" },
  {
    dit: "le jour où un mois est déclaré",
    sql: "app.tva_declaree_le($1, '2026-10-05')",
    sur: "societe",
  },
  {
    dit: "le mois d'imputation d'une pièce arrivée après la déclaration",
    sql: `(select jsonb_agg(h.jour order by h.exigibilite) from app.jour_de_tva_calcule($1, gen_random_uuid(),
            '2026-10-05', '2026-12-20', null) h)`,
    sur: "societe",
  },
  { dit: "qui tient les livres", sql: "app.livres_tenus_par_le_cabinet($1)", sur: "societe" },
  { dit: "le jour du dossier", sql: "public.jour_du_dossier($1)", sur: "societe" },
  { dit: "la pièce connue du cabinet", sql: "app.piece_connue_du_cabinet($1)", sur: "archivee" },
  { dit: "la pièce reprise", sql: "app.piece_remplacee($1)", sur: "reprise" },
  { dit: "le client lu", sql: "app.champ_client_lu($1)", sur: "piece" },
  { dit: "la facture vivante", sql: "facturation.facture_vivante($1)", sur: "facture" },
];

/** Ce que seules d'autres fonctions de la base appellent. */
const INTERNES: ReadonlyArray<readonly [string, string]> = [
  ["app.derniere_cloture($1)", "la dernière clôture"],
  ["app.mois_tva_declare($1, '2026-10-05')", "le mois déclaré"],
  ["app.date_de_contre_passation($1, '2026-10-05')", "le jour d'une contre-passation"],
  ["app.tva_a_prendre_des($1)", "le jour où la case de TVA s'est ouverte"],
  ["app.mandat_externe_en_vigueur($1)", "le mandat en vigueur"],
  ["app.a_un_comptable_interne($1)", "le comptable interne"],
  ["app.autre_mandat_en_vigueur($1, gen_random_uuid())", "un autre mandat"],
  ["facturation.licence_de($1)", "la licence d'une société"],
  ["facturation.places_occupees($1)", "les places occupées"],
  ["facturation.reference_abonne($1, 1, null, '2026-10-05')", "la référence de l'abonné"],
  ["app.ecriture_non_contre_passee($1)", "l'écriture encore en vigueur"],
  ["app.rang_de_la_reponse($1, '2026-10', 'essai')", "le rang d'une réponse sur une charge"],
  ["app.ecriture_rapprochee($1)", "l'écriture retrouvée sur le relevé"],
  ["app.ecriture_du_registre_des_biens($1)", "l'écriture d'un bien"],
  ["app.cours_de_la_ligne_conforme($1, 'EUR', 'TND', 3.4)", "le cours d'une ligne"],
];

describe("une fonction de la base répond à qui lit le dossier", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `repond-${Date.now()}`;
  let s: SocieteDEssai;
  let etranger = "";
  let assistant = "";
  const cible = {} as Record<Lecture["sur"], string>;

  const sous = async (qui: string, sql: string, valeurs: unknown[]) =>
    sousIdentite(qui, async (db) => {
      try {
        const { rows } = await db.query<{ v: unknown }>(`select ${sql} as v`, valeurs);
        return JSON.stringify(rows[0]!.v);
      } catch (e) {
        const { code, message } = e as { code?: string; message: string };
        // Une transaction en échec se défait d'elle-même : rien d'autre ne s'y lit.
        return `refus ${code} ${message}`;
      }
    }).catch((e: Error) => `refus ${e.message}`);
  /** La réponse que la base se donne, hors de toute session de personne. */
  const parLaBase = async (sql: string, id: string) =>
    JSON.stringify((await s.admin.query<{ v: unknown }>(`select ${sql} as v`, [id])).rows[0]!.v);

  before(async () => {
    s = await monterUneSociete(marque);
    const intrus = await creerCompte(`${marque}-etranger@essai.local`, "MotDePasseTresLong2026!");
    const aide = await creerCompte(`${marque}-assistant@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(intrus && aide);
    etranger = intrus.id;
    // Une assistante affectée au dossier : elle le lit sans le superviser.
    assistant = aide.id;
    await s.admin.query(
      "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'assistant')",
      [s.cabinet, assistant],
    );
    await s.admin.query(
      `insert into collab.assignments (cabinet_tenant_id, client_tenant_id, collaborator_id)
       values ($1, $2, $3)`,
      [s.cabinet, s.pme, assistant],
    );

    const chezLeComptable = async () => {
      const id = await s.deposer("amel", "entite");
      await s.lire("amel", id);
      await s.fait("amel", "collab.envoyer", id);
      return id;
    };
    cible.societe = s.pme;
    cible.piece = await chezLeComptable();
    cible.archivee = await chezLeComptable();
    cible.reprise = await chezLeComptable();
    cible.retournee = await chezLeComptable();
    await s.fait("expert", "supervision.retourner", {
      pieceId: cible.retournee,
      motifId: s.motifs["montant_incoherent"],
      note: "À reprendre.",
    });
    await saisirLaClotureDEssai(s.admin, s.pme, s.gens.expert.id, "12-31");

    // Les faits qu'une fonction rend, posés tels que leurs portes les laissent.
    const c = await s.admin.connect();
    try {
      await c.query("begin");
      await c.query("set local session_replication_role = replica");
      await c.query("update capture.pieces set archivee_le = now() where id = $1", [
        cible.archivee,
      ]);
      await c.query(
        `insert into capture.remplacements (tenant_id, piece_id, remplacee_par, auteur)
         values ($1, $2, $3, $4)`,
        [s.pme, cible.reprise, cible.piece, s.gens.amel.id],
      );
      await c.query(
        `insert into schedule.tva_choix (tenant_id, piece_id, mois, mois_du, par)
         values ($1, $2, '2026-11', '2026-10', $3)`,
        [s.pme, cible.piece, s.gens.expert.id],
      );
      const { rowCount } = await c.query(
        `insert into schedule.echeances (tenant_id, kind, label, period, due_date, pack_version_id, status, fait_le)
         select $1, o.code, 'TVA', '2026-10', '2026-11-28', $2, 'fait', '2026-11-20'
           from ref.fiscal_obligations o
          where o.jurisdiction = 'TN' and o.exige_assujettissement_tva and o.document_type is not null
          limit 1
         on conflict (tenant_id, kind, period) do update set fait_le = excluded.fait_le`,
        [s.pme, s.pack],
      );
      assert.equal(rowCount, 1, "une échéance de TVA déclarée");
      const { rowCount: lus } = await c.query(
        `insert into capture.champs_lus (tenant_id, piece_id, lecture_id, grille_id, grille_champ_id,
                                         grille_code, champ_code, valeur, statut, citations)
         select $1, $2, gen_random_uuid(), gc.grille_id, gc.id, gp.grille_code, gp.champ_code,
                'Client Essai', 'prouve', '[{"page": 1, "ordinal": 0}]'
           from ref.grille_parties gp
           join ref.grilles g on g.pack_version_id = gp.pack_version_id and g.code = gp.grille_code
           join ref.grille_champs gc on gc.grille_id = g.id and gc.code = gp.champ_code and gc.role = 'client'
          where gp.pack_version_id = $3 and gp.nature = 'nom'
          limit 1`,
        [s.pme, cible.piece, s.pack],
      );
      assert.equal(lus, 1, "un nom de client lu");
      cible.licence = (
        await c.query<{ id: string }>("select facturation.licence_de($1) as id", [s.pme])
      ).rows[0]!.id;
      cible.facture = randomUUID();
      await c.query(
        `insert into facturation.factures
           (id, licence_id, offre_code, numero, periode, emise_le, echeance_le, organisations, sieges_payants,
            montant_ht, taux_tva, montant_tva, timbre, montant_ttc, devise, payeur_type,
            payeur_personne, destinataire_nom, client_nom, couvre_du, couvre_au)
         values ($1, $2, 'solo', $3, '2026-10-01', '2026-10-01', '2026-10-31', 1, 0,
                 100, 0, 0, 0, 100, 'TND', 'titulaire', $4, 'Essai', 'Essai', '2026-10-01', '2026-11-01')`,
        [cible.facture, cible.licence, `ESSAI-${marque}`, s.gens.amel.id],
      );
      await c.query("commit");
    } finally {
      c.release();
    }
  });

  after(async () => {
    await s?.fermer();
    await fermerLePool();
  });

  for (const l of LECTURES) {
    it(`${l.dit} : un compte sans société a la réponse d'un identifiant inconnu`, async () => {
      const dite = await parLaBase(l.sql, cible[l.sur]);
      const inconnue = await sous(etranger, l.sql, [randomUUID()]);
      // Sans cela, l'épreuve ne prouverait rien : la base a bien une réponse à elle.
      assert.notEqual(dite, inconnue, "la base distingue cet identifiant");
      assert.equal(await sous(etranger, l.sql, [cible[l.sur]]), inconnue);
    });

    it(`${l.dit} : la société et sa comptabilité gardent leur réponse`, async () => {
      const dite = await parLaBase(l.sql, cible[l.sur]);
      assert.equal(await sous(s.gens.amel.id, l.sql, [cible[l.sur]]), dite, "la société");
      if (l.sur === "facture") return; // Une facture de l'abonnement se lit par qui la paie.
      assert.equal(await sous(s.gens.expert.id, l.sql, [cible[l.sur]]), dite, "l'expert");
      assert.equal(await sous(assistant, l.sql, [cible[l.sur]]), dite, "l'assistante affectée");
    });
  }

  it("le retour d'une pièce dit quel cabinet l'a demandé à la comptabilité, à elle seule", async () => {
    const sql = "app.retour_du_cabinet($1, $2)";
    const autre = randomUUID();
    assert.equal(await sous(s.gens.expert.id, sql, [cible.retournee, s.cabinet]), "true");
    assert.equal(await sous(s.gens.expert.id, sql, [cible.retournee, autre]), "false");
    assert.equal(
      await sous(etranger, sql, [cible.retournee, autre]),
      await sous(etranger, sql, [randomUUID(), autre]),
    );
  });

  it("la nature d'un compte suit le réglage du dossier pour qui le lit, le référentiel pour les autres", async () => {
    const c = await s.admin.connect();
    // Un compte que seul le réglage de ce dossier, puis de son cabinet, range chez les tiers.
    const [duDossier, duCabinet] = ["5999001", "5999002"];
    try {
      await c.query("begin");
      await c.query("set local session_replication_role = replica");
      for (const [portee, id, compte, role] of [
        ["dossier", s.pme, duDossier, "FOURNISSEUR_COLLECTIF"],
        ["cabinet", s.cabinet, duCabinet, "CLIENT_COLLECTIF"],
      ])
        await c.query(
          `insert into parametrage.role_bindings (tenant_id, portee, portee_id, role_code, account_code, decide_par)
           values ($1, $2, $3, $4, $5, $6)`,
          [s.cabinet, portee, id, role, compte, s.gens.expert.id],
        );
      await c.query("commit");
    } finally {
      c.release();
    }
    const sql = `(select jsonb_object_agg(n.account_code, n.nature)
                    from app.nature_des_comptes($1, $2, '${s.pack}', 'facture_achat', '2026-10-05',
                                                array['${duDossier}', '${duCabinet}']) n)`;
    const reglee = `{"${duDossier}":"tiers","${duCabinet}":"tiers"}`;
    for (const qui of [s.gens.expert.id, assistant, s.gens.amel.id])
      assert.equal(await sous(qui, sql, [s.cabinet, s.pme]), reglee);
    const inconnue = await sous(etranger, sql, [randomUUID(), randomUUID()]);
    assert.notEqual(inconnue, reglee);
    assert.equal(await sous(etranger, sql, [s.cabinet, s.pme]), inconnue, "ce dossier");
    // Une société ne lit pas le réglage d'un cabinet qui ne tient pas son dossier.
    const sien = await sousIdentite(etranger, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('pme', $1, 'autonome', null, 'TN', 'TND') as id`,
        [`AUTRE ${marque}`],
      );
      return rows[0]!.id;
    });
    assert.equal(await sous(etranger, sql, [s.cabinet, sien]), inconnue, "ce cabinet");
    await s.admin.query(
      `update identity.organizations set archived_at = now(), archived_reason = 'fixture de test automatisé'
        where id = $1`,
      [sien],
    );
  });

  it("l'abonnement que la comptabilité a choisi se lit par le titulaire de la licence", async () => {
    const c = await s.admin.connect();
    try {
      await c.query("begin");
      await c.query("set local session_replication_role = replica");
      await c.query("delete from facturation.acces where tenant_id = $1", [s.pme]);
      await c.query(
        `insert into facturation.acces (tenant_id, licence_id, canal, cabinet_tenant_id, offre_code,
                                        offre_depuis, statut, propose_le, propose_par, effet_du)
         select $1, $2, 'cabinet', $3, f.offre_code, f.offre_depuis, 'actif', '2026-10-01', $4, '2026-10-01'
           from facturation.forfait_courant_v f where f.licence_id = $2`,
        [s.pme, cible.licence, s.cabinet, s.gens.expert.id],
      );
      await c.query("commit");
    } finally {
      c.release();
    }
    const sql = "(select p.comptabilite from facturation.prise_en_charge_de($1) p)";
    assert.equal(
      await sous(s.gens.amel.id, sql, [cible.licence]),
      JSON.stringify(s.nomDuCabinet),
      "la titulaire",
    );
    assert.equal(await sous(etranger, sql, [cible.licence]), "null");
  });

  for (const [sql, dit] of INTERNES) {
    it(`${dit} ne se demande pas d'une session`, async () => {
      for (const qui of [etranger, s.gens.amel.id, s.gens.expert.id])
        assert.match(await sous(qui, sql, [s.pme]), /^refus .*permission denied for function/);
    });
  }
});
