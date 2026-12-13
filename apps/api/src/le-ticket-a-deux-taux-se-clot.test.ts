/**
 * Le ticket à deux taux se clôt (pilote du 12 décembre 2026, ticket de pharmacie).
 *
 * Le ticket imprime « Total HT 101,420 », puis « TVA 7% /22,020 1,541 » et « TVA 19% /79,400
 * 15,086 », le timbre 1,000 et « NET A PAYER 119,047 », sans total de TVA. Avant :
 *
 *   - une base illisible faisait dire « le total ne correspond pas au calcul », ce qui était faux ;
 *   - la fiche disait « je n'ai pas lu » la TVA, même prouvée, faute de total imprimé ;
 *   - aucun crayon ne désignait la base d'un taux : rien ne clôturait la pièce.
 *
 * Cette épreuve tient les trois : « calcul incomplet », la TVA composée par le jugement (jamais
 * d'une base non prouvée), et le crayon du taux qui clôt la pièce.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/le-ticket-a-deux-taux-se-clot.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { creerCompte, type Utilisateur } from "./auth.ts";
import { fermerLePool, sousIdentite, sousIdentiteDuServeur } from "./db.ts";
import { matriculeDEssai } from "./matricule-d-essai.ts";
import { executerRpc } from "./rpc.ts";
import { lecture as lectureDEssai } from "./scan/lecture-d-essai.ts";

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["JWT_SECRET"] && process.env["DATABASE_URL_ADMIN"],
);

interface TvaDuJugement {
  total: string;
  origineDuTotal: string;
  parTaux: Array<{ taux: string; base: string; tva: string; origine: string }>;
}

describe("le ticket à deux taux se clôt", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `deux-taux-${Date.now()}`;
  const mdp = "MotDePasseTresLong2026!";
  const mf = matriculeDEssai("A", "M");
  let dirigeant: Utilisateur;
  let societe = "";
  let packId = "";
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });

  const pmeFait = (methode: string, ...args: unknown[]) => {
    const [depot, nom] = methode.split(".") as [string, string];
    return sousIdentite(dirigeant.id, (db) => executerRpc(db, { depot, methode: nom, args }));
  };

  let n = 0;
  /** Le ticket lu : la base du 7 % telle qu'imprimée (« 22,020 », ou collée « /22,020 »). */
  const lu = async (base7: string) => {
    n += 1;
    const l = lectureDEssai({ clientMf: mf, numero: `T-${n}` });
    // L'en-tête de la pièce d'essai (émetteur, matricules, numéro, date), puis le pied du ticket.
    const entete = l.tokens.slice(0, 7);
    const pied: Array<[string, number, string[]]> = [
      ["101,420", 0.6, ["totals.base_ht"]],
      [base7, 0.63, ["lines[0].base_ht"]],
      ["1,541", 0.63, ["lines[0].vat_amount"]],
      ["79,400", 0.66, ["lines[1].base_ht"]],
      ["15,086", 0.66, ["lines[1].vat_amount"]],
      ["1,000", 0.7, ["other_charges[0].amount"]],
      ["119,047", 0.74, ["totals.ttc"]],
    ];
    const tokens = [
      ...entete,
      ...pied.map(([text, y], i) => ({
        page: 1,
        ordinal: 7 + i,
        text,
        x0: 0.6,
        y0: y,
        x1: 0.75,
        y1: y + 0.02,
        confidence: 0.95,
      })),
    ];
    const citations = [
      ...l.citations.filter((c) => c.ordinal < 7),
      ...pied.flatMap(([, , champs], i) =>
        champs.map((field) => ({ field, page: 1, ordinal: 7 + i, zone: "totaux" })),
      ),
    ];
    const p = (await pmeFait("capture.enregistrer", {
      tenantId: societe,
      source: "pdf",
      vis: "entite",
      idempotencyKey: `${marque}-${n}`,
      contentType: "application/pdf",
      pageCount: 1,
    })) as { id: string };
    await sousIdentiteDuServeur(dirigeant.id, (db) =>
      executerRpc(
        db,
        {
          depot: "capture",
          methode: "persisterLecture",
          args: [
            {
              pieceId: p.id,
              packId,
              tokens,
              contract: "extract.v1",
              extract: {
                ...l.extract,
                lines: [
                  {
                    label: "TVA 7%",
                    tax_code: "TVA07",
                    base_ht: "22.020",
                    vat_amount: "1.541",
                    ttc: "23.561",
                  },
                  {
                    label: "TVA 19%",
                    tax_code: "TVA19",
                    base_ht: "79.400",
                    vat_amount: "15.086",
                    ttc: "94.486",
                  },
                ],
                // Aucun total de TVA imprimé : la valeur du contrat n'est citée nulle part.
                totals: { base_ht: "101.420", vat: "16.627", ttc: "119.047" },
              },
              citations,
              flags: [],
              articles: [],
              documentKind: "facture_achat",
              documentDate: l.extract.document_date,
              mode: "pdf-text",
              confianceParChamp: { "totals.ttc": 0.95 },
            },
          ],
        },
        "serveur",
      ),
    );
    await pmeFait("capture.analyser", p.id);
    return p.id;
  };

  const dossierDe = (id: string) =>
    pmeFait("capture.dossier", id) as Promise<{ tvaDuJugement: TvaDuJugement | null }>;
  const dansLaListe = async (id: string) =>
    (
      (await pmeFait("capture.listAvecLecture", societe)) as Array<{
        id: string;
        tva: string | null;
        alerte: { code: string } | null;
      }>
    ).find((p) => p.id === id)!;

  before(async () => {
    dirigeant = (await creerCompte(`dirigeant-${marque}@essai.local`, mdp))!;
    assert.ok(dirigeant);
    societe = await sousIdentite(dirigeant.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('pme', $1, 'autonome', $2, 'TN', 'TND') as id`,
        [`PME DEUX TAUX ${marque}`, mf],
      );
      return rows[0]!.id;
    });
    packId = (
      await admin.query<{ id: string }>(
        `select id from ref.jurisdiction_packs where jurisdiction = 'TN'
          order by effective_from desc limit 1`,
      )
    ).rows[0]!.id;
  });

  after(async () => {
    try {
      await admin.query(
        `update identity.organizations
            set archived_at = now(), archived_reason = 'fixture de test automatisé'
          where id = any($1::uuid[]) and archived_at is null`,
        [[societe].filter(Boolean)],
      );
    } finally {
      await admin.end();
      await fermerLePool();
    }
  });

  it("bases lues : la TVA se compose par taux, 1,541 + 15,086 = 16,627, sans alerte", async () => {
    const id = await lu("22,020");
    const { tvaDuJugement: t } = await dossierDe(id);
    assert.ok(t, "le jugement ferme");
    assert.deepEqual(
      t.parTaux.map((x) => [x.taux, x.base, x.tva, x.origine]),
      [
        ["0.070000", "22.020", "1.541", "lue"],
        ["0.190000", "79.400", "15.086", "lue"],
      ],
    );
    assert.deepEqual([t.total, t.origineDuTotal], ["16.627", "somme"]);
    const ligne = await dansLaListe(id);
    assert.equal(ligne.alerte, null);
  });

  it("une base illisible : « calcul incomplet », et aucune TVA ne se compose", async () => {
    const id = await lu("/22,020");
    const { tvaDuJugement } = await dossierDe(id);
    assert.equal(tvaDuJugement, null, "rien ne se compose d'une base non prouvée");
    const ligne = await dansLaListe(id);
    assert.deepEqual(ligne.alerte, { code: "calcul_incomplet", niveau: "confirmer" });
  });

  it("le crayon du taux clôt la pièce : la base dite, le jugement ferme", async () => {
    const id = await lu("/22,020");
    const r = (await pmeFait("capture.corrigerLeChamp", id, "lines[0].base_ht", "22.020")) as {
      jugement: { ferme: boolean; etat: string };
    };
    assert.equal(r.jugement.etat, "tranche");
    assert.equal(r.jugement.ferme, true);
    const { tvaDuJugement: t } = await dossierDe(id);
    assert.equal(t?.total, "16.627");
    assert.equal((await dansLaListe(id)).alerte, null);
  });

  /** Ce que le sudoku inscrit sous la grille de facture, en unités mineures, cité. */
  const inscrire = (id: string, champs: Array<[string, string]>) =>
    sousIdentiteDuServeur(dirigeant.id, (db) =>
      executerRpc(
        db,
        {
          depot: "capture",
          methode: "inscrireChampsLus",
          args: [
            {
              pieceId: id,
              packId,
              jour: "2026-12-11",
              grille: "facture",
              issue: "prouvee",
              champs: champs.map(([champ, valeur], i) => ({
                champ,
                rang: null,
                instance: null,
                valeur,
                statut: "prouve",
                citations: [{ page: 1, ordinal: 12 + i }],
              })),
            },
          ],
        },
        "serveur",
      ),
    );
  type Detail = {
    ttcImprime: { valeur: string; prouvee: boolean } | null;
    matricules: {
      emetteur: { valeur: string; champ: string } | null;
      client: { valeur: string; champ: string } | null;
    };
  };

  it("le TTC imprimé avant le timbre se montre, en décimales, à côté du net à payer", async () => {
    const id = await lu("22,020");
    await inscrire(id, [
      ["total_ttc", "118047"],
      ["net_a_payer", "119047"],
    ]);
    const d = (await dossierDe(id)) as unknown as Detail;
    assert.deepEqual(d.ttcImprime, { valeur: "118.047", prouvee: true });
  });

  it("sans net à payer distinct, aucun TTC de plus : le total suffit", async () => {
    const id = await lu("22,020");
    await inscrire(id, [["total_ttc", "119047"]]);
    assert.equal(((await dossierDe(id)) as unknown as Detail).ttcImprime, null);
    const egal = await lu("22,020");
    await inscrire(egal, [
      ["total_ttc", "119047"],
      ["net_a_payer", "119047"],
    ]);
    assert.equal(((await dossierDe(egal)) as unknown as Detail).ttcImprime, null);
  });

  it("les matricules lus, émetteur et client, se donnent avec le champ qui les cite", async () => {
    const id = await lu("22,020");
    const { matricules } = (await dossierDe(id)) as unknown as Detail;
    assert.deepEqual(matricules, {
      emetteur: { valeur: "1234567B/B/M/000", champ: "references.matricule_fiscal" },
      client: { valeur: mf, champ: "references.matricule_fiscal_client" },
    });
  });

  it("une ligne de TVA que la lecture n'a pas relevée ne se précise pas", async () => {
    const id = await lu("22,020");
    await assert.rejects(
      pmeFait("capture.preciser", id, "lines[5].base_ht", "1.000"),
      /ligne_inconnue/,
    );
  });
});
