/**
 * La retenue à la source que la lecture n'a pas lue se CHOISIT dans la liste du référentiel
 * (décision du dirigeant, 2 décembre 2026).
 *
 * ================================================================== POURQUOI
 *
 * Quand la lecture ne reconnaît pas la retenue (le net ne ferme avec aucun taux du référentiel),
 * le crayon demandait un MONTANT libre : la personne retapait un chiffre, et la base le jugeait.
 * Désormais elle désigne un TAUX dans la liste des retenues valables à la date de la pièce
 * (`ref.retenues_au_reglement`), ou « aucune retenue » ; le montant est CALCULÉ à partir du taux
 * choisi (HT + TVA, ou la TVA, selon la base du référentiel ; seuil du référentiel respecté) et
 * jugé par le moteur. Le client n'envoie jamais un montant : seulement un code.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/la-retenue-se-choisit-dans-la-liste.test.ts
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

interface Choix {
  code: string;
  taux: string;
  libelle: string;
  seuil: string | null;
  base: string;
  famille: string;
  sens: string;
}
interface Corrige {
  id: string | null;
  champ: string;
  valeur: string;
  jugement: {
    ferme: boolean;
    montants: { ttc: string | null; retenue: string | null } | null;
    aVerifier: string[];
  };
}

describe("la retenue se choisit dans la liste du référentiel", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `retenue-liste-${Date.now()}`;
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

  let n = 0;
  /** Une facture lue : base 15000,000 ; TVA 2850,000 ; timbre 1,000 ; le total imprimé est `ttc`. */
  const lue = async (
    o: {
      ht?: [string, string];
      tva?: string;
      ttc: [string, string];
      jour?: string;
      kind?: string;
      /** Une pièce datée avant le référentiel ne se juge pas : on ne la rejuge pas. */
      sansJugement?: boolean;
    } = { ttc: ["17", "851,000"] },
  ) => {
    n += 1;
    const ht = o.ht ?? ["15", "000,000"];
    const tva = o.tva ?? "2850,000";
    const l = lectureDEssai({ clientMf: mf, numero: `RETENUE-${n}`, ht, tva, ttc: o.ttc });
    const p = (await pmeFait("capture.enregistrer", {
      tenantId: societe,
      source: "pdf",
      vis: "entite",
      idempotencyKey: `${marque}-${n}`,
      contentType: "application/pdf",
      pageCount: 1,
    })) as { id: string };
    const point = (v: string) => v.replace(",", ".");
    const baseHt = point(ht.join("").replace(/\s/g, ""));
    const total = point(o.ttc.join("").replace(/\s/g, ""));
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
              tokens: l.tokens,
              contract: "extract.v1",
              extract: {
                ...l.extract,
                ...(o.jour ? { document_date: o.jour } : {}),
                document_kind: o.kind ?? "facture_achat",
                lines: [
                  {
                    label: "Achats",
                    tax_code: "TVA19",
                    base_ht: baseHt,
                    vat_amount: point(tva),
                    ttc: total,
                  },
                ],
                totals: { base_ht: baseHt, vat: point(tva), ttc: total },
              },
              citations: l.citations,
              flags: [],
              articles: [],
              documentKind: o.kind ?? "facture_achat",
              documentDate: o.jour ?? l.extract.document_date,
              mode: "pdf-text",
              confianceParChamp: { "totals.ttc": 0.95 },
            },
          ],
        },
        "serveur",
      ),
    );
    if (!o.sansJugement) await pmeFait("capture.analyser", p.id);
    return p.id;
  };

  const liste = (id: string) => pmeFait("capture.retenuesAChoisir", id, "fr") as Promise<Choix[]>;
  const choisit = (id: string, code: string | null) =>
    pmeFait("capture.corrigerLaRetenue", id, code) as Promise<Corrige>;
  const precisions = async (id: string) =>
    (
      await admin.query<{ champ: string; valeur: string }>(
        `select champ, valeur from capture.precisions where piece_id = $1 order by decided_at`,
        [id],
      )
    ).rows;

  before(async () => {
    dirigeant = (await creerCompte(`dirigeant-${marque}@essai.local`, mdp))!;
    etranger = (await creerCompte(`etranger-${marque}@essai.local`, mdp))!;
    assert.ok(dirigeant && etranger);
    societe = await sousIdentite(dirigeant.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('pme', $1, 'autonome', $2, 'TN', 'TND') as id`,
        [`PME RETENUE ${marque}`, mf],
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

  it("la liste vient du référentiel, à la date de la pièce, avec libellé, famille, base et taux", async () => {
    const id = await lue();
    const choix = await liste(id);
    const attendu = (
      await admin.query<{ code: string }>(
        `select code from ref.retenues_au_reglement('TN', $1::date)
          where sens in ('tous', 'achat') order by rang`,
        [
          (
            (await pmeFait("capture.dossier", id)) as {
              extraction: { payload: { document_date: string } };
            }
          ).extraction.payload.document_date.slice(0, 10),
        ],
      )
    ).rows.map((r) => r.code);
    assert.ok(attendu.length > 0, "le référentiel porte des retenues");
    assert.deepEqual(
      choix.map((c) => c.code),
      attendu,
    );
    const acquisitions = choix.find((c) => c.code === "RAS_MARCHES_ACQUISITIONS");
    assert.ok(acquisitions, JSON.stringify(choix));
    assert.equal(acquisitions.taux, "0.015");
    assert.equal(acquisitions.famille, "ir");
    assert.equal(acquisitions.base, "ttc");
    assert.ok(acquisitions.libelle.length > 0);
    assert.ok(acquisitions.seuil !== null, "le seuil du référentiel accompagne le taux");
  });

  it("la TVA retenue par un payeur public ne se propose qu'à la vente", async () => {
    const achat = await liste(await lue());
    assert.equal(
      achat.some((c) => c.code === "rs_tva_publique"),
      false,
    );
    const vente = await liste(await lue({ ttc: ["17", "851,000"], kind: "facture_vente" }));
    assert.equal(
      vente.some((c) => c.code === "rs_tva_publique"),
      true,
    );
  });

  it("une pièce datée avant le référentiel n'offre aucun taux, et aucun taux ne s'y choisit", async () => {
    const id = await lue({ ttc: ["17", "851,000"], jour: "2025-06-15", sansJugement: true });
    assert.deepEqual(await liste(id), []);
    await assert.rejects(choisit(id, "RAS_MARCHES_ACQUISITIONS"), /taux_inconnu/);
    assert.deepEqual(await precisions(id), []);
  });

  it("choisir un taux CALCULE la retenue, et le moteur juge le net : la facture tombe juste", async () => {
    // 1,5 % de (15000,000 + 2850,000) = 267,750 ; net = 17850 + 1 - 267,75 = 17583,250.
    const id = await lue({ ttc: ["17", "583,250"] });
    const r = await choisit(id, "RAS_MARCHES_ACQUISITIONS");
    assert.equal(r.champ, "totals.withholding");
    assert.equal(r.valeur, "267.750", "le montant est calculé, pas saisi");
    assert.equal(r.jugement.ferme, true, JSON.stringify(r.jugement));
    assert.equal(r.jugement.montants?.retenue, "267.750");
    assert.equal(r.jugement.montants?.ttc, "17851.000");
    assert.deepEqual(await precisions(id), [{ champ: "totals.withholding", valeur: "267.750" }]);
  });

  it("le statut de la marge de la retenue de TVA ne change aucune retenue calculée", async () => {
    // `rs_tva_exclusion_marge` est « à confirmer » (6 % ou 7 % selon les éditions) : le statut ne doit
    // changer ni la TVA retenue sur une vente, ni la retenue sur une acquisition.
    const calcule = async () => {
      const achat = await choisit(
        await lue({ ttc: ["17", "583,250"] }),
        "RAS_MARCHES_ACQUISITIONS",
      );
      const vente = await choisit(
        await lue({ ttc: ["17", "138,500"], kind: "facture_vente" }),
        "rs_tva_publique",
      );
      return [achat, vente].map(({ champ, valeur, jugement }) => ({ champ, valeur, jugement }));
    };
    const statut = async () =>
      (
        await admin.query<{ confiance: string }>(
          `select confiance from ref.fiscal_parameters where code = 'rs_tva_exclusion_marge'`,
        )
      ).rows[0]!.confiance;
    const initial = await statut();
    assert.equal(initial, "a_confirmer");
    const tel = await calcule();
    assert.equal(tel[1]!.valeur, "712.500", "25 % de la TVA de 2850,000");
    assert.equal(tel[1]!.jugement.ferme, true, JSON.stringify(tel[1]!.jugement));
    try {
      await admin.query(
        `update ref.fiscal_parameters set confiance = 'confirme' where code = 'rs_tva_exclusion_marge'`,
      );
      assert.deepEqual(await calcule(), tel);
    } finally {
      await admin.query(
        `update ref.fiscal_parameters set confiance = $1 where code = 'rs_tva_exclusion_marge'`,
        [initial],
      );
    }
    assert.equal(await statut(), "a_confirmer");
  });

  it("un taux dont le net ne ferme pas se dit, sans bloquer : la précision reste écrite", async () => {
    const id = await lue({ ttc: ["17", "583,250"] });
    const r = await choisit(id, "RAS_HONORAIRES_REEL");
    assert.equal(r.valeur, "535.500");
    assert.equal(r.jugement.ferme, false);
    assert.ok(!r.jugement.aVerifier.includes("totals.withholding"), "la personne l'a choisie");
  });

  it("« aucune retenue » s'inscrit comme une décision (montant nul) et la facture sans retenue ferme", async () => {
    const id = await lue();
    const r = await choisit(id, null);
    assert.equal(r.champ, "totals.withholding");
    assert.equal(r.valeur, "0.000");
    assert.equal(r.jugement.ferme, true, JSON.stringify(r.jugement));
    assert.equal(
      r.jugement.montants?.retenue ?? null,
      null,
      "une retenue nulle n'est pas une retenue",
    );
    assert.deepEqual(await precisions(id), [{ champ: "totals.withholding", valeur: "0.000" }]);
  });

  it("sous le seuil du référentiel, le taux n'est pas appliqué", async () => {
    const id = await lue({ ht: ["500", "000"], tva: "95,000", ttc: ["596", "000"] });
    await assert.rejects(choisit(id, "RAS_MARCHES_ACQUISITIONS"), /sous_le_seuil/);
    assert.deepEqual(await precisions(id), []);
  });

  it("un code que le référentiel ne connaît pas est refusé : jamais deviné, jamais écrit", async () => {
    const id = await lue();
    await assert.rejects(choisit(id, "TAUX_INVENTE"), /taux_inconnu/);
    await assert.rejects(choisit(id, "rs_tva_publique"), /taux_inconnu/, "vente seulement");
    assert.deepEqual(await precisions(id), []);
  });

  it("une personne sans droit sur la pièce est refusée, pour la liste comme pour le choix", async () => {
    const id = await lue();
    await assert.rejects(
      fait(() => etranger, "capture.retenuesAChoisir", id, "fr"),
      /not_found|introuvable|refus/,
    );
    await assert.rejects(
      fait(() => etranger, "capture.corrigerLaRetenue", id, "RAS_MARCHES_ACQUISITIONS"),
      /not_found|introuvable|refus/,
    );
    assert.deepEqual(await precisions(id), []);
  });

  it("une pièce engagée ne se corrige plus : la correction passe par le cabinet", async () => {
    const id = await lue({ ttc: ["17", "583,250"] });
    await admin.query(`update capture.pieces set status = 'proposee' where id = $1`, [id]);
    await assert.rejects(choisit(id, "RAS_MARCHES_ACQUISITIONS"), /engagee/);
  });

  it("le libellé se dit dans la langue demandée, à défaut en français", async () => {
    const id = await lue();
    const fr = await liste(id);
    const ar = (await pmeFait("capture.retenuesAChoisir", id, "ar")) as Choix[];
    assert.equal(ar.length, fr.length);
    assert.ok(ar.every((c) => c.libelle.length > 0));
  });
});
