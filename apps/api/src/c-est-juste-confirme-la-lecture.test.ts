/**
 * « C'est juste » : la personne confirme ce que la lecture a lu (9 décembre 2026).
 *
 * Décision du dirigeant : une case « À vérifier » se règle d'un seul geste, le crayon. Valeur
 * gardée : « C'est juste » ; valeur changée : « Enregistrer la correction ». Cette épreuve tient
 * la migration 20261231662700 :
 *
 *   - redire un montant lu inscrit une précision, et la proposition la dit CONFIRMÉE ;
 *   - une valeur changée reste une correction (`confirme` faux) ;
 *   - redire le nom de l'émetteur lu s'inscrit une fois (il était ignoré : la case restait
 *     « À vérifier » sans recours), puis ne s'écrit plus ;
 *   - aucune table de plus : la confirmation est une ligne de `capture.precisions`.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/c-est-juste-confirme-la-lecture.test.ts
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

interface Jugement {
  ferme: boolean;
  etat: string;
  devise: string | null;
  montants: {
    baseHt: string | null;
    tva: string | null;
    droits: Array<string | null>;
    ttc: string | null;
  } | null;
  aVerifier: string[];
}
interface Corrige {
  id: string | null;
  champ: string;
  valeur: string;
  jugement: Jugement;
}

describe("« C'est juste » confirme la lecture", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `juste-${Date.now()}`;
  const mdp = "MotDePasseTresLong2026!";
  const mf = matriculeDEssai("A", "M");
  let dirigeant: Utilisateur;
  let etranger: Utilisateur;
  let societe = "";
  let packId = "";
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });

  const fait = (u: () => Utilisateur, methode: string, ...args: unknown[]) => {
    const [depot, nom] = methode.split(".") as [string, string];
    return sousIdentite(u().id, (db) => executerRpc(db, { depot, methode: nom, args }));
  };
  const pmeFait = (methode: string, ...args: unknown[]) => fait(() => dirigeant, methode, ...args);

  /** La lecture de la machine, posée sur la pièce : la première fois, ou une nouvelle fois (relecture). */
  const lireLaPiece = async (
    pieceId: string,
    l: ReturnType<typeof lectureDEssai>,
    totaux: { vat: string; ttc: string },
  ) => {
    await sousIdentiteDuServeur(dirigeant.id, (db) =>
      executerRpc(
        db,
        {
          depot: "capture",
          methode: "persisterLecture",
          args: [
            {
              pieceId,
              packId,
              tokens: l.tokens,
              contract: "extract.v1",
              extract: {
                ...l.extract,
                lines: [
                  {
                    label: "Achats",
                    tax_code: "TVA19",
                    base_ht: "15000.000",
                    vat_amount: totaux.vat,
                    ttc: "17350.000",
                  },
                ],
                totals: { base_ht: "15000.000", vat: totaux.vat, ttc: totaux.ttc },
              },
              citations: l.citations,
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
  };

  let n = 0;
  /**
   * La pièce type, lue de travers : la base et le timbre sont justes, la TVA est
   * lue 2350,000 (un « 8 » pris pour un « 3 ») et le total 17351,000.
   */
  const lue = async () => {
    n += 1;
    const l = lectureDEssai({
      clientMf: mf,
      numero: `JUSTE-${n}`,
      ht: ["15", "000,000"],
      tva: "2350,000",
      ttc: ["17", "351,000"],
    });
    const p = (await pmeFait("capture.enregistrer", {
      tenantId: societe,
      source: "pdf",
      vis: "entite",
      idempotencyKey: `${marque}-${n}`,
      contentType: "application/pdf",
      pageCount: 1,
    })) as { id: string };
    await lireLaPiece(p.id, l, { vat: "2350.000", ttc: "17351.000" });
    await pmeFait("capture.analyser", p.id);
    return p.id;
  };

  const corrige = (id: string, champ: string, valeur: string) =>
    pmeFait("capture.corrigerLeChamp", id, champ, valeur) as Promise<Corrige>;

  before(async () => {
    dirigeant = (await creerCompte(`dirigeant-${marque}@essai.local`, mdp))!;
    etranger = (await creerCompte(`etranger-${marque}@essai.local`, mdp))!;
    assert.ok(dirigeant && etranger);
    societe = await sousIdentite(dirigeant.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('pme', $1, 'autonome', $2, 'TN', 'TND') as id`,
        [`PME JUSTE ${marque}`, mf],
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
          where id = $1 and archived_at is null`,
        [societe],
      );
    } finally {
      await admin.end();
      await fermerLePool();
    }
  });

  type Proposition = {
    champsCorriges?: Array<{ champ: string; parVous: boolean; confirme: boolean }>;
  };
  const proposition = (id: string) =>
    pmeFait("office.propositionDePiece", id) as Promise<Proposition>;
  const etatDe = async (id: string, champ: string) =>
    (await proposition(id)).champsCorriges?.find((c) => c.champ === champ);

  it("redire le montant lu inscrit une précision, dite confirmée", async () => {
    const id = await lue();
    // La base lue est « 15000.000 » ; la personne la redit sans les zéros.
    const juste = await corrige(id, "totals.base_ht", "15000");
    assert.ok(juste.id, "la confirmation s'inscrit");
    const base = await etatDe(id, "totals.base_ht");
    assert.ok(base, "la proposition la nomme");
    assert.equal(base.confirme, true, JSON.stringify(base));
    assert.equal(base.parVous, true);
  });

  it("une valeur changée reste une correction", async () => {
    const id = await lue();
    await corrige(id, "totals.vat", "2850.000");
    const tva = await etatDe(id, "totals.vat");
    assert.ok(tva);
    assert.equal(tva.confirme, false, JSON.stringify(tva));
  });

  it("revenir à la valeur lue après une correction, c'est la confirmer", async () => {
    const id = await lue();
    await corrige(id, "totals.vat", "2850.000");
    await corrige(id, "totals.vat", "2350.000");
    const tva = await etatDe(id, "totals.vat");
    assert.equal(tva?.confirme, true, JSON.stringify(tva));
  });

  it("le nom de l'émetteur lu, redit, s'inscrit une fois", async () => {
    const id = await lue();
    const { rows } = await admin.query<{ issuer: string }>(
      `select payload ->> 'issuer' as issuer from capture.extractions
        where piece_id = $1 order by created_at desc limit 1`,
      [id],
    );
    const lu = rows[0]?.issuer;
    assert.ok(lu, "la lecture d'essai porte un émetteur");

    const premiere = (await pmeFait("capture.preciser", id, "issuer", lu)) as { id: string | null };
    assert.ok(premiere.id, "la confirmation du nom s'inscrit");
    const nom = await etatDe(id, "issuer");
    assert.equal(nom?.confirme, true, JSON.stringify(nom));

    const seconde = (await pmeFait("capture.preciser", id, "issuer", lu)) as { id: string | null };
    assert.equal(seconde.id, null, "redire le nom déjà dit n'écrit rien");

    const { rows: n } = await admin.query<{ n: number }>(
      `select count(*)::int as n from capture.precisions where piece_id = $1 and champ = 'issuer'`,
      [id],
    );
    assert.equal(n[0]?.n, 1, "une seule ligne, aucune table de plus");
  });

  it("un autre nom reste une correction", async () => {
    const id = await lue();
    await pmeFait("capture.preciser", id, "issuer", "Un autre nom SARL");
    const nom = await etatDe(id, "issuer");
    assert.equal(nom?.confirme, false, JSON.stringify(nom));
  });

  it("le cabinet lit ce qui est confirmé, à part des corrections", async () => {
    const id = await lue();
    await corrige(id, "totals.base_ht", "15000.000");
    await corrige(id, "totals.vat", "2850.000");
    const fiche = (await pmeFait("capture.dossier", id)) as {
      corrections: Array<{ champ: string; confirme?: boolean }>;
      confirmations: Array<{ champ: string; par: string | null }>;
    };
    assert.deepEqual(
      fiche.confirmations.map((c) => c.champ),
      ["totals.base_ht"],
      JSON.stringify(fiche.confirmations),
    );
    assert.equal(fiche.corrections.find((c) => c.champ === "totals.vat")?.confirme, false);
  });

  it("la Bibliothèque compte les cases à vérifier que personne n'a réglées", async () => {
    const id = await lue();
    const compte = async () => {
      const liste = (await pmeFait("capture.listAvecLecture", societe)) as Array<{
        id: string;
        casesAVerifier?: number;
      }>;
      return liste.find((p) => p.id === id)?.casesAVerifier ?? 0;
    };
    const attendu = async () => {
      const p = (await proposition(id)) as Proposition & { champsAVerifier?: string[] };
      const regles = new Set((p.champsCorriges ?? []).map((c) => c.champ));
      return (p.champsAVerifier ?? []).filter((c) => !regles.has(c)).length;
    };
    // La même règle que l'écran de la pièce, avant et après un geste.
    assert.equal(await compte(), await attendu());
    await corrige(id, "totals.vat", "2850.000");
    assert.equal(await compte(), await attendu());
  });
});
