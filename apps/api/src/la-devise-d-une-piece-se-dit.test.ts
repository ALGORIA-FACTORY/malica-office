/**
 * La devise d'une pièce ne se prend plus en silence : elle se lit, ou elle se dit
 * (25 décembre 2026).
 *
 * Une pièce dont aucune devise n'était lue prenait celle du dossier, et une facture en euros sans
 * marque à côté de ses montants s'inscrivait en dinars à sa valeur faciale. De bout en bout, en
 * base, sous de vrais comptes : rien ne se propose tant que la devise n'est pas prouvée ; la
 * personne la dit (une précision, R7) ; le Socle rejuge dans cette devise.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/la-devise-d-une-piece-se-dit.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { PropositionDePiece } from "@malica/socle/ports/repositories";
import pg from "pg";

import { creerCompte, type Utilisateur } from "./auth.ts";
import { fermerLePool, sousIdentite, sousIdentiteDuServeur } from "./db.ts";
import { identite } from "./depots/identite.ts";
import { matriculeDEssai } from "./matricule-d-essai.ts";
import { executerRpc } from "./rpc.ts";
import { JOUR_D_ESSAI, lecture as lectureDEssai } from "./scan/lecture-d-essai.ts";

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["JWT_SECRET"] && process.env["DATABASE_URL_ADMIN"],
);

type Ok = Extract<PropositionDePiece, { ok: true }>;
type Refus = Extract<PropositionDePiece, { ok: false }>;

describe("la devise d'une pièce se dit", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `devise-dite-${Date.now()}`;
  const mfDossier = matriculeDEssai("A", "M");
  const mdp = "MotDePasseTresLong2026!";
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });
  let dirigeant: Utilisateur;
  let expert: Utilisateur;
  let pme = "";
  let cabinet = "";
  let packId = "";

  const rpc = (u: Utilisateur, methode: string, ...args: unknown[]) => {
    const [depot, nom] = methode.split(".") as [string, string];
    return sousIdentite(u.id, (db) => executerRpc(db, { depot, methode: nom, args }));
  };
  /** La comptabilité agit ; un cours qu'elle saisit se retape, comme l'écran le demande. */
  const cabinetFait = (methode: string, ...args: unknown[]) => {
    if (!methode.startsWith("office.saisirLeCours")) return rpc(expert, methode, ...args);
    const [cible, taux, unite, derogation = null] = args;
    return rpc(expert, methode, cible, taux, unite, derogation, taux);
  };

  let n = 0;
  /** Une facture d'achat sans timbre : 1 000 HT, 190 de TVA, 1 190 TTC, tels qu'imprimés. */
  const transmise = async (
    o: {
      ht?: [string, string];
      tva?: string;
      ttc?: [string, string];
      /** Une ligne de texte de la page, loin des montants. */
      mention?: string;
      /** La lecture n'a trouvé aucune devise (son drapeau), sinon elle a lu celle-ci. */
      lue?: string;
    } = {},
  ) => {
    n += 1;
    const l = lectureDEssai({
      ht: o.ht ?? ["1", "000,00"],
      tva: o.tva ?? "190,00",
      ttc: o.ttc ?? ["1", "190,00"],
      clientMf: mfDossier,
      numero: `DIT-${marque}-${n}`,
    });
    // Le timbre de la lecture d'essai ne figure pas sur cette facture : son jeton devient la mention.
    const tokens = l.tokens.map((t) =>
      t.ordinal === 10 ? { ...t, text: o.mention ?? "Merci" } : t,
    );
    const p = (await rpc(dirigeant, "capture.enregistrer", {
      tenantId: pme,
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
                currency: o.lue ?? "TND",
                lines: [
                  {
                    label: "Matières",
                    tax_code: "TVA19",
                    base_ht: "1000.000",
                    vat_amount: "190.000",
                    ttc: "1190.000",
                  },
                ],
                other_charges: [],
                totals: { base_ht: "1000.000", vat: "190.000", ttc: "1190.000" },
              },
              citations: l.citations.filter((c) => !c.field.startsWith("other_charges")),
              flags: o.lue ? [] : [{ field: "currency", code: "DEVISE_PAR_DEFAUT" }],
              articles: [
                {
                  designation: "Matière première",
                  quantity: "1",
                  unit_price_ht: "1000.000",
                  unit_price_ttc: null,
                  total_ht: "1000.000",
                  tax_code: "TVA19",
                },
              ],
              documentKind: "facture_achat",
              documentDate: JOUR_D_ESSAI,
              mode: "pdf-text",
              confianceParChamp: { "totals.ttc": 0.95 },
            },
          ],
        },
        "serveur",
      ),
    );
    await rpc(dirigeant, "capture.analyser", p.id);
    await rpc(dirigeant, "collab.setPieceVis", p.id, "partage");
    return p.id;
  };
  const proposition = (id: string) =>
    cabinetFait("office.propositionDePiece", id) as Promise<PropositionDePiece>;
  const dire = (id: string, devise: string) =>
    cabinetFait("office.reglerUnDouteDeLecture", id, "currency", devise);
  const enFile = async (id: string) =>
    (
      (await cabinetFait("supervision.queue", cabinet, pme)) as Array<{
        pieceId: string;
        deviseAConfirmer?: boolean;
      }>
    ).find((p) => p.pieceId === id);

  before(async () => {
    const d = await creerCompte(`dirigeant-${marque}@essai.local`, mdp);
    const e = await creerCompte(`expert-${marque}@essai.local`, mdp);
    assert.ok(d && e);
    dirigeant = d;
    expert = e;
    const creer = (u: Utilisateur, kind: string, nom: string, mf: string | null) =>
      sousIdentite(u.id, async (db) => {
        const { rows } = await db.query<{ id: string }>(
          `select public.create_organization($1, $2, 'mandate', $3, 'TN', 'TND') as id`,
          [kind, nom, mf],
        );
        return rows[0]!.id;
      });
    pme = await creer(dirigeant, "pme", `PME D'ESSAI ${marque}`, mfDossier);
    cabinet = await creer(expert, "cabinet", `CABINET D'ESSAI ${marque}`, null);
    await sousIdentite(expert.id, (db) => identite.proposerMandat(db, cabinet, mfDossier));
    const [propose] = await sousIdentite(dirigeant.id, (db) => identite.mandatsProposes(db, pme));
    await sousIdentite(dirigeant.id, (db) => identite.repondreAuMandat(db, propose!.id, true));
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
        [[pme, cabinet].filter(Boolean)],
      );
    } finally {
      await admin.end();
      await fermerLePool();
    }
  });

  it("aucune devise sur la pièce : rien ne se propose, et la file ne la dit pas prête", async () => {
    const id = await transmise();
    const r = (await proposition(id)) as Refus;
    assert.equal(r.ok, false);
    assert.equal(r.raisonCode, "devise_a_confirmer", JSON.stringify(r));
    assert.deepEqual(r.devise, {
      code: null,
      origine: null,
      dossier: "TND",
      imprimees: [],
      choix: ["TND", "EUR", "USD", "XOF"],
    });
    assert.equal((await enFile(id))?.deviseAConfirmer, true);
  });

  it("la devise du dossier confirmée : l'écriture se propose, et la précision porte un nom", async () => {
    const id = await transmise();
    await dire(id, "TND");
    const r = (await proposition(id)) as Ok;
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual([r.devise?.code, r.devise?.origine], ["TND", "dite"]);
    assert.equal(r.proposition.lignes.at(-1)!.credit, "1190.000");
    assert.equal((await enFile(id))?.deviseAConfirmer, false);
    const { rows } = await admin.query(
      `select valeur, decided_by from capture.precisions where piece_id = $1 and champ = 'currency'`,
      [id],
    );
    assert.deepEqual(rows, [{ valeur: "TND", decided_by: expert.id }]);
  });

  it("une autre devise choisie : le cours se demande, puis l'écriture est convertie", async () => {
    const id = await transmise({ lue: "TND", mention: "Montants exprimés en euros" });
    // Mal lue : la lecture dit dinars, la pièce dit euros. La personne corrige.
    await dire(id, "EUR");
    const attend = (await proposition(id)) as Refus;
    assert.equal(attend.raisonCode, "taux_de_change", JSON.stringify(attend));
    assert.equal(attend.devise?.code, "EUR");
    const r = (await cabinetFait("office.saisirLeCoursDeLaPiece", id, "3.4", 1)) as Ok;
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(
      r.proposition.lignes.map((l) => [l.debit, l.credit, l.devise_origine, l.montant_origine]),
      [
        ["3400.000", "0", "EUR", "1000.00"],
        ["646.000", "0", "EUR", "190.00"],
        ["0", "4046.000", "EUR", "1190.00"],
      ],
    );
    // La liste de la société suit la même devise.
    const liste = (await rpc(dirigeant, "capture.listAvecLecture", pme)) as Array<{
      id: string;
      devise: string;
    }>;
    assert.equal(liste.find((p) => p.id === id)?.devise, "EUR");
    // La TVA du mois aussi : ses montants comptent convertis.
    const mois = `${JOUR_D_ESSAI.slice(0, 7)}-01`;
    const transmis = (await rpc(
      dirigeant,
      "office.extraitsTransmis",
      pme,
      mois,
      new Date().toISOString().slice(0, 10),
    )) as Array<{ pieceId: string; extract: { currency: string; totals: { ttc: string } } }>;
    const extrait = transmis.find((x) => x.pieceId === id)?.extract;
    assert.deepEqual([extrait?.currency, extrait?.totals.ttc], ["TND", "4046.000"]);
  });

  it("la page imprime la devise du dossier loin des montants : rien à confirmer", async () => {
    const id = await transmise({ mention: "arrêtée à la somme de mille cent dinars" });
    const r = (await proposition(id)) as Ok;
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual([r.devise?.code, r.devise?.origine], ["TND", "lue"]);
  });

  it("le capital social de l'émetteur ne dit pas la devise de la facture", async () => {
    const id = await transmise({ mention: "SARL au capital de 10 000 DT" });
    assert.equal(((await proposition(id)) as Refus).raisonCode, "devise_a_confirmer");
  });

  it("une devise étrangère citée ailleurs sur la page ne se prend pas seule", async () => {
    const id = await transmise({ mention: "Montants exprimés en euros" });
    const r = (await proposition(id)) as Refus;
    assert.equal(r.raisonCode, "devise_a_confirmer");
    assert.deepEqual(r.devise?.imprimees, [{ code: "EUR", total: null }]);
  });

  it("la devise du dossier lue, quand la page n'en imprime qu'une autre : à confirmer", async () => {
    const id = await transmise({ lue: "TND", mention: "Montants exprimés en euros" });
    const r = (await proposition(id)) as Refus;
    assert.equal(r.raisonCode, "devise_a_confirmer");
    assert.deepEqual(r.devise?.imprimees, [{ code: "EUR", total: null }]);
  });

  it("la devise du dossier lue, aucune imprimée : l'écriture se propose, au nom du dossier", async () => {
    const r = (await proposition(await transmise({ lue: "TND" }))) as Ok;
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual([r.devise?.code, r.devise?.origine], ["TND", "dossier"]);
  });

  it("deux devises imprimées : elles se départagent, et l'autre n'est jamais lue à sa valeur faciale", async () => {
    const id = await transmise({
      ht: ["1", "000,00 €"],
      tva: "190,00 €",
      ttc: ["4", "046,000 TND"],
    });
    const r = (await proposition(id)) as Refus;
    assert.equal(r.ok, false);
    assert.deepEqual(r.devise?.imprimees, [
      { code: "EUR", total: null },
      { code: "TND", total: "4 046,000 TND" },
    ]);
    await dire(id, "EUR");
    const { rows } = await admin.query<{ n: { devise: string; montants: { ttc: number } } }>(
      `select normalisation as n from capture.analyses where piece_id = $1
        order by created_at desc limit 1`,
      [id],
    );
    assert.equal(rows[0]!.n.devise, "EUR");
    // 1 190,00 € prouvés par la base et la TVA, jamais 4 046 euros.
    assert.notEqual(rows[0]!.n.montants.ttc, 404600);
  });

  it("la devise dite l'emporte sur celle que tous les montants portent, même rejugée", async () => {
    const id = await transmise({
      ht: ["1", "000,00 €"],
      tva: "190,00 €",
      ttc: ["1", "190,00 €"],
      lue: "EUR",
    });
    await dire(id, "TND");
    const attendu = async () => {
      const r = (await proposition(id)) as Ok;
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.deepEqual([r.devise?.code, r.devise?.origine], ["TND", "dite"]);
      assert.deepEqual(
        r.proposition.lignes.map((l) => [l.debit, l.credit]),
        [
          ["1000.000", "0"],
          ["190.000", "0"],
          ["0", "1190.000"],
        ],
      );
    };
    await attendu();
    await cabinetFait("capture.analyser", id);
    await attendu();
  });

  it("une devise que le référentiel ne connaît pas est refusée", async () => {
    const id = await transmise();
    await assert.rejects(dire(id, "ZZZ"), /refus\.precision\.devise_inconnue/);
  });

  it("un montant dit dans une devise ne perd pas ses décimales quand la devise change", async () => {
    const id = await transmise();
    await dire(id, "TND");
    await cabinetFait("office.reglerUnDouteDeLecture", id, "totals.ttc", "1190.555");
    await dire(id, "EUR");
    const { rows } = await admin.query<{ ttc: string | null }>(
      `select normalisation -> 'montants' ->> 'ttc' as ttc from capture.analyses
        where piece_id = $1 order by created_at desc limit 1`,
      [id],
    );
    // Illisible en euros, le total dit est à redire : jamais 1 190,55.
    assert.equal(rows[0]!.ttc, null);
  });
});
