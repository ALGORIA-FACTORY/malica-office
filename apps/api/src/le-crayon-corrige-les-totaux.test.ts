/**
 * Le crayon d'une facture lue : le pied se corrige (10 novembre 2026).
 *
 * Demande du dirigeant : un crayon à côté de chaque composante de la facture.
 * Cette épreuve tient le pied — la base HT, la TVA, les droits, le total.
 *
 *   - la correction est une précision (R7) : la lecture d'origine est intacte,
 *     et la fiche porte la valeur lue, la valeur saisie, l'auteur ;
 *   - la pièce est rejugée, et le message vient du jugement (R3) : sur la
 *     pièce type (HT 15000,000 ; TVA 2850,000 ; total 17851,000 ; timbre
 *     1,000) il ferme, et tant qu'un montant reste faux il ne ferme pas ;
 *   - la saisie est bornée par la devise du référentiel (R4), jamais arrondie ;
 *   - une personne sans droit sur la pièce est refusée, une pièce engagée aussi.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/le-crayon-corrige-les-totaux.test.ts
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

describe("le crayon corrige le pied de la facture", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `crayon-${Date.now()}`;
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
      numero: `CRAYON-${n}`,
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
        [`PME CRAYON ${marque}`, mf],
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

  it("la pièce lue de travers ne ferme pas", async () => {
    const id = await lue();
    const j = await sousIdentite(dirigeant.id, async (db) => {
      const { rows } = await db.query<{ n: string }>(
        `select normalisation ->> 'etat' as n from capture.analyses
          where piece_id = $1 order by created_at desc limit 1`,
        [id],
      );
      return rows[0]!.n;
    });
    assert.notEqual(j, "tranche");
  });

  it("sur la pièce type, la TVA puis le total saisis font fermer le jugement", async () => {
    const id = await lue();

    // La TVA corrigée ne suffit pas : le total lu 17351 ne tient pas avec 2850 + 1.
    const premiere = await corrige(id, "totals.vat", "2850.000");
    assert.ok(premiere.id, "une précision est écrite");
    assert.equal(premiere.jugement.ferme, false, JSON.stringify(premiere.jugement));
    assert.deepEqual(premiere.jugement.aVerifier, [], "sa valeur ne lui est pas redemandée");
    assert.equal(premiere.jugement.montants, null, "rien n'est retenu tant que ça ne ferme pas");

    const seconde = await corrige(id, "totals.ttc", "17851.000");
    assert.equal(seconde.jugement.ferme, true, JSON.stringify(seconde.jugement));
    assert.equal(seconde.jugement.etat, "tranche");
    assert.deepEqual(seconde.jugement.montants, {
      baseHt: "15000.000",
      tva: "2850.000",
      droits: ["1.000"],
      ttc: "17851.000",
    });
    assert.deepEqual(seconde.jugement.aVerifier, []);

    // Le message suit le jugement posé en base, pas un calcul de l'écran.
    const { rows } = await admin.query<{ etat: string; verdict: string }>(
      `select normalisation ->> 'etat' as etat, verdict from capture.analyses
        where piece_id = $1 order by created_at desc limit 1`,
      [id],
    );
    assert.equal(rows[0]?.etat, "tranche");
  });

  it("la liste ne dit plus d'écart dès qu'une personne a donné le total", async () => {
    // Décision du dirigeant, 25 décembre 2026 : la main de la personne l'emporte sur le calcul.
    const id = await lue();
    const alerte = async () => {
      const liste = (await pmeFait("capture.listAvecLecture", societe)) as Array<{
        id: string;
        alerte: { code: string } | null;
      }>;
      return liste.find((p) => p.id === id)!.alerte;
    };
    assert.ok(await alerte(), "lue de travers, elle se signale");
    await corrige(id, "totals.vat", "2850.000");
    assert.equal(
      (await alerte())?.code,
      "total_en_ecart",
      "la TVA est retenue, mais le total que personne n'a donné reste contredit",
    );
    // Un total que le calcul contredit encore : donné par la personne, il l'emporte.
    await corrige(id, "totals.ttc", "17852.000");
    assert.equal(await alerte(), null);
  });

  it("la proposition dit les champs corrigés, par qui, et le jugement dit ce qui reste à revoir", async () => {
    // 8 décembre 2026 : une TVA corrigée s'affichait « source » ou restait « à vérifier ».
    const id = await lue();
    type Proposition = {
      champsAVerifier?: string[];
      raisonsDeLecture?: Record<string, string>;
      champsCorriges?: Array<{ champ: string; par: string | null; parVous: boolean }>;
    };
    const proposition = () => pmeFait("office.propositionDePiece", id) as Promise<Proposition>;

    await corrige(id, "totals.vat", "2850.000");
    const aRevoir = await proposition();
    const tva = aRevoir.champsCorriges?.find((c) => c.champ === "totals.vat");
    assert.ok(tva, JSON.stringify(aRevoir.champsCorriges));
    assert.equal(tva.parVous, true, "corrigé par la personne qui regarde");
    assert.ok(tva.par && tva.par.length > 1, "son nom se lit en entier");
    // Règle générale du 10 décembre 2026 : la case que la personne a touchée est validée. Le
    // total ne ferme pas encore : c'est le TTC, qu'elle n'a pas touché, qui reste à revoir.
    assert.ok(!aRevoir.champsAVerifier?.includes("totals.vat"), JSON.stringify(aRevoir));
    assert.ok(aRevoir.champsAVerifier?.includes("totals.ttc"), JSON.stringify(aRevoir));
    assert.equal(aRevoir.raisonsDeLecture?.["totals.ttc"], "ne_ferme_pas");

    await corrige(id, "totals.ttc", "17851.000");
    const juste = await proposition();
    assert.deepEqual(juste.champsCorriges?.map((c) => c.champ).sort(), [
      "totals.ttc",
      "totals.vat",
    ]);
    assert.ok(!juste.champsAVerifier?.includes("totals.vat"), JSON.stringify(juste));
    assert.ok(!juste.champsAVerifier?.includes("totals.ttc"), JSON.stringify(juste));

    // Vue par une autre personne de la société, la correction n'est pas « la sienne ».
    const autre = (await sousIdentite(etranger.id, (db) =>
      executerRpc(db, { depot: "office", methode: "propositionDePiece", args: [id] }),
    ).catch(() => null)) as Proposition | null;
    assert.ok(!autre?.champsCorriges?.some((c) => c.parVous), "jamais « vous » pour un tiers");
  });

  it("la lecture d'origine est intacte, et la fiche dit lu, saisi, qui et quand", async () => {
    const id = await lue();
    await corrige(id, "totals.vat", "2850.000");

    const { rows } = await admin.query<{ n: number; vat: string }>(
      `select count(*) over ()::int as n, payload #>> '{totals,vat}' as vat
         from capture.extractions where piece_id = $1`,
      [id],
    );
    assert.equal(rows.length, 1, "aucune lecture nouvelle");
    assert.equal(rows[0]!.vat, "2350.000", "la lecture n'est jamais modifiée (R7)");

    const fiche = (await pmeFait("capture.dossier", id)) as {
      extraction: { payload: { totals: { vat: string } } };
      corrections: Array<{
        champ: string;
        valeur: string;
        lue: string | null;
        par: string | null;
        le: string;
      }>;
    };
    assert.equal(
      fiche.extraction.payload.totals.vat,
      "2850.000",
      "le pied porte la valeur retenue",
    );
    const c = fiche.corrections.find((x) => x.champ === "totals.vat");
    assert.ok(c, JSON.stringify(fiche.corrections));
    assert.equal(c.valeur, "2850.000");
    assert.equal(c.lue, "2350.000", "la valeur lue reste, à côté");
    assert.ok(c.par && c.par.length > 0, "la personne qui a saisi est nommée");
    assert.ok(!Number.isNaN(Date.parse(c.le)));

    const { rows: journal } = await admin.query<{ payload: { avant: string; valeur: string } }>(
      `select payload from audit.event_log
        where action = 'piece.precisee' and payload ->> 'piece_id' = $1::text
          and payload ->> 'champ' = 'totals.vat'`,
      [id],
    );
    assert.deepEqual(
      journal.map((j) => [j.payload.avant, j.payload.valeur]),
      [["2350.000", "2850.000"]],
    );
  });

  /*
   * Pilote, 22 novembre 2026 : une société sans comptabilité ne voyait jamais ses charges, ses
   * pièces restant « lues ». Décision du dirigeant : celle dont le jugement ferme compte, en
   * estimation. La société de ce fichier est autonome : aucun cabinet ne tient ses livres.
   */
  it("sans comptabilité, une pièce qui tient compte aux charges, en estimation", async () => {
    const id = await lue();
    const mois = async () =>
      (
        (await pmeFait("capture.dossier", id)) as {
          extraction: { payload: { document_date: string } };
        }
      ).extraction.payload.document_date.slice(0, 7);
    const charges = async () => {
      const m = await mois();
      return (
        (await pmeFait("charges.articles", societe, m, m)) as Array<{
          pieceId: string;
          totalHt: string;
        }>
      ).filter((a) => a.pieceId === id);
    };
    assert.deepEqual(await charges(), [], "lue de travers, elle ne tient pas : elle ne compte pas");
    await corrige(id, "totals.vat", "2850.000");
    await corrige(id, "totals.ttc", "17851.000");
    const { rows } = await admin.query<{ estimation: boolean }>(
      `select estimation from pieces_qui_comptent_v where id = $1`,
      [id],
    );
    assert.equal(rows[0]?.estimation, true, "elle compte, marquée estimation");
    const [ligne] = await charges();
    assert.equal(Number(ligne?.totalHt), 15000, "son HT entre au mois");
    // Et la TVA de son mois la compte aussi, sans transmission (la carte de TVA restait vide).
    const m = await mois();
    const tva = (await pmeFait("office.extraitsTransmis", societe, `${m}-01`, `${m}-28`)) as Array<{
      pieceId: string;
    }>;
    assert.ok(
      tva.some((x) => x.pieceId === id),
      "sans comptabilité, la pièce qui tient entre à la TVA de son mois",
    );
  });

  /*
   * Pilote, 23 décembre 2026 : la carte de TVA d'une société dont un comptable tient les livres
   * restait « Aucune facture comptée » tant que rien n'était envoyé. Décision du dirigeant : elle
   * n'attend pas la comptabilité, qui la corrige ensuite (pièce retournée, ignorée, supprimée, ou
   * sens changé).
   */
  it("avec un comptable, la pièce qui tient entre à la TVA du mois sans attendre, et en sort retournée", async () => {
    const id = await lue();
    await corrige(id, "totals.vat", "2850.000");
    await corrige(id, "totals.ttc", "17851.000");
    const m = (
      (await pmeFait("capture.dossier", id)) as {
        extraction: { payload: { document_date: string } };
      }
    ).extraction.payload.document_date.slice(0, 7);
    const dansLaTva = async () =>
      (
        (await pmeFait("office.extraitsTransmis", societe, `${m}-01`, `${m}-28`)) as Array<{
          pieceId: string;
        }>
      ).some((x) => x.pieceId === id);
    await admin.query(
      `insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'comptable')`,
      [societe, etranger.id],
    );
    try {
      const tenus = await admin.query<{ t: boolean }>(
        `select app.livres_tenus_par_le_cabinet($1) as t`,
        [societe],
      );
      assert.equal(tenus.rows[0]?.t, true, "un comptable tient les livres");
      assert.ok(await dansLaTva(), "rien n'est envoyé, et la pièce compte déjà à la TVA du mois");
      // Le retour du comptable la sort du mois (le geste lui-même : une-piece-retournee-ne-bloque-jamais).
      await admin.query(`update capture.pieces set status = 'retournee' where id = $1`, [id]);
      assert.equal(await dansLaTva(), false, "retournée, elle n'y est plus");
    } finally {
      await admin.query(
        `delete from identity.memberships where tenant_id = $1 and user_id = $2 and role = 'comptable'`,
        [societe, etranger.id],
      );
    }
  });

  // Pilote, 22 novembre 2026 (MAP) : la retenue à la source se dit au crayon, et le net à payer suit.
  it("la retenue se corrige au crayon : le TTC imprimé devient le net à payer", async () => {
    const id = await lue();
    await corrige(id, "totals.vat", "2850.000");
    await corrige(id, "totals.ttc", "17851.000");
    await corrige(id, "totals.withholding", "535.530");
    const net = await corrige(id, "totals.ttc", "17315.470");
    assert.equal(net.jugement.etat, "tranche", JSON.stringify(net.jugement));
    const d = (await pmeFait("capture.dossier", id)) as {
      retenue: { montant: string; totalTtc: string } | null;
    };
    assert.deepEqual(d.retenue, { montant: "535.530", totalTtc: "17851.000" });
    // La Bibliothèque suit la règle de la fiche (le dirigeant, 23 novembre 2026 : « tout doit
    // être conforme, harmonisé ») : le net à payer, avec le TTC avant retenue et la retenue.
    const [liste] = (await pmeFait("capture.listAvecLectureDesSocietes", [societe])) as Array<{
      pieces: Array<{
        id: string;
        total: string | null;
        retenue?: { montant: string; totalTtc: string } | null;
      }>;
    }>;
    const ligne = liste?.pieces.find((p) => p.id === id);
    assert.equal(ligne?.total, "17315.470");
    assert.deepEqual(ligne?.retenue, { montant: "535.530", totalTtc: "17851.000" });
    // Les charges par famille et la TVA n'en bougent pas : la charge reste au HT, la TVA
    // déductible entière — la retenue change le règlement, pas la facture.
    const m = (
      (await pmeFait("capture.dossier", id)) as {
        extraction: { payload: { document_date: string } };
      }
    ).extraction.payload.document_date.slice(0, 7);
    const articles = (
      (await pmeFait("charges.articles", societe, m, m)) as Array<{
        pieceId: string;
        totalHt: string;
      }>
    ).filter((a) => a.pieceId === id);
    assert.equal(
      articles.reduce((t, a) => t + Number(a.totalHt), 0),
      15000,
      "la charge reste au HT",
    );
    // La TVA du mois additionne la TVA corrigée au crayon, pas la TVA lue (2 350).
    const tva = (await pmeFait("office.extraitsTransmis", societe, `${m}-01`, `${m}-28`)) as Array<{
      pieceId: string;
      extract: { lines: Array<{ base_ht: string; vat_amount: string }> };
    }>;
    const sienne = tva.find((x) => x.pieceId === id);
    assert.ok(sienne, "la pièce entre à la TVA de son mois");
    assert.deepEqual(
      sienne.extract.lines.map((l) => [l.base_ht, l.vat_amount]),
      [["15000.000", "2850.000"]],
      "la TVA déductible est celle de la fiche, entière",
    );
  });

  // « Les classer » (22 novembre 2026) : une charge « Non classée » se range dans une famille du pack.
  it("sans comptabilité, une charge se classe dans une famille du pack, et seulement du pack", async () => {
    const id = await lue();
    await corrige(id, "totals.vat", "2850.000");
    await corrige(id, "totals.ttc", "17851.000");
    const m = (
      (await pmeFait("capture.dossier", id)) as {
        extraction: { payload: { document_date: string } };
      }
    ).extraction.payload.document_date.slice(0, 7);
    const ligne = async () =>
      (
        (await pmeFait("charges.articles", societe, m, m)) as Array<{
          pieceId: string;
          ordinal: number;
          familleCode: string;
          familleSource: string;
        }>
      ).find((a) => a.pieceId === id)!;
    const avant = await ligne();
    assert.equal(avant.familleSource, "fallback", "lue sans articles, elle est « à classer »");
    await assert.rejects(
      pmeFait("charges.classer", id, avant.ordinal, "PAS_UNE_FAMILLE"),
      /refus\.charge\.famille_inconnue/,
    );
    const { rows } = await admin.query<{ code: string }>(
      `select f.code from ref_charge_familles_v f
        where f.pack_version_id = $1 and not f.is_fallback order by f.ordinal limit 1`,
      [packId],
    );
    await pmeFait("charges.classer", id, avant.ordinal, rows[0]!.code);
    const apres = await ligne();
    assert.equal(apres.familleCode, rows[0]!.code);
    assert.equal(apres.familleSource, "personne");
    await assert.rejects(
      fait(() => etranger, "charges.classer", id, avant.ordinal, rows[0]!.code),
      /refus\.introuvable\.piece/,
    );
  });

  /*
   * Pilote, 22 novembre 2026 : MAP et le Phoenix de juin, jugés avant les règles du jour,
   * restaient hors des charges — personne n'ouvrait les écrans du cabinet qui rejugent.
   * L'écran des charges rejuge les jugements périmés d'une société qui tient ses livres.
   */
  it("sans comptabilité, un jugement périmé se rejuge à l'ouverture des charges", async () => {
    const id = await lue();
    await corrige(id, "totals.vat", "2850.000");
    await corrige(id, "totals.ttc", "17851.000");
    // Le dernier jugement redevient celui d'avant : périmé (règles d'autrefois), incohérent.
    await admin.query(
      `insert into capture.analyses (tenant_id, piece_id, extraction_id, pack_version_id,
                                     normalisation, controles, verdict, motifs, regles, created_at)
       select tenant_id, piece_id, extraction_id, pack_version_id,
              jsonb_build_object('etat', 'incoherent'), controles, verdict, motifs,
              'perime', clock_timestamp()
         from capture.analyses where piece_id = $1 order by created_at desc limit 1`,
      [id],
    );
    const compte = async () =>
      (
        await admin.query<{ n: number }>(
          "select count(*)::int as n from pieces_qui_comptent_v where id = $1",
          [id],
        )
      ).rows[0]!.n;
    assert.equal(await compte(), 0, "périmé et incohérent, il ne compte pas");
    const m = (
      (await pmeFait("capture.dossier", id)) as {
        extraction: { payload: { document_date: string } };
      }
    ).extraction.payload.document_date.slice(0, 7);
    const lignes = (
      (await pmeFait("charges.articles", societe, m, m)) as Array<{ pieceId: string }>
    ).filter((a) => a.pieceId === id);
    assert.equal(lignes.length, 1, "rejugé aux règles du jour, il entre aux charges");
    assert.equal(await compte(), 1);
  });

  // Pilote, 22 novembre 2026 : la fiche disait 179,500, la bibliothèque 178,900.
  it("le total corrigé vaut dans la liste comme sur la fiche", async () => {
    const id = await lue();
    await corrige(id, "totals.ttc", "17851.000");
    const [liste] = (await pmeFait("capture.listAvecLectureDesSocietes", [societe])) as Array<{
      pieces: Array<{ id: string; total: string | null }>;
    }>;
    const ligne = liste!.pieces.find((p) => p.id === id);
    assert.equal(ligne?.total, "17851.000", "la bibliothèque et le dossier lisent le total saisi");
  });

  it("une correction suivante remplace la précédente sans la défaire : la dernière fait foi", async () => {
    const id = await lue();
    await corrige(id, "totals.vat", "2850.000");
    await corrige(id, "totals.vat", "2851.000");
    const { rows } = await admin.query<{ valeur: string }>(
      `select valeur from capture.precisions where piece_id = $1 and champ = 'totals.vat'
        order by decided_at`,
      [id],
    );
    assert.deepEqual(
      rows.map((r) => r.valeur),
      ["2850.000", "2851.000"],
    );
  });

  /**
   * OCR-15 (recette v29) — « la correction est la vérité de la pièce ; jamais réécrite par la machine ».
   * La base ne laisse la machine lire une pièce qu'UNE fois (R7 : une pièce lue ne se relit pas, on la
   * rephotographie) : une seconde lecture, posée après la correction, est refusée, et la valeur saisie reste
   * celle que la fiche, le jugement et la bibliothèque portent, ses précisions toujours écrites.
   */
  it("une nouvelle lecture de la machine ne défait pas la correction de la personne", async () => {
    const id = await lue();
    await corrige(id, "totals.vat", "2850.000");
    const dernier = await corrige(id, "totals.ttc", "17851.000");
    assert.equal(dernier.jugement.ferme, true, JSON.stringify(dernier.jugement));

    // La machine relit la pièce et trouve autre chose, ailleurs que ce que la personne a posé.
    const relue = lectureDEssai({
      clientMf: mf,
      numero: `CRAYON-${n}`,
      ht: ["15", "000,000"],
      tva: "2999,000",
      ttc: ["18", "000,000"],
    });
    await assert.rejects(
      lireLaPiece(id, relue, { vat: "2999.000", ttc: "18000.000" }),
      (e: { code?: string; message?: string }) => e.code === "23001" && /R7/.test(e.message ?? ""),
      "la machine ne relit pas une pièce déjà lue",
    );
    await pmeFait("capture.analyser", id);

    const fiche = (await pmeFait("capture.dossier", id)) as {
      extraction: { payload: { totals: { vat: string; ttc: string } } };
      corrections: Array<{ champ: string; valeur: string }>;
    };
    assert.equal(fiche.extraction.payload.totals.vat, "2850.000", "la TVA saisie reste");
    assert.equal(fiche.extraction.payload.totals.ttc, "17851.000", "le total saisi reste");
    assert.deepEqual(
      fiche.corrections.map((c) => [c.champ, c.valeur]).sort(),
      [
        ["totals.ttc", "17851.000"],
        ["totals.vat", "2850.000"],
      ],
      "les deux précisions sont toujours écrites",
    );

    const { rows } = await admin.query<{ etat: string }>(
      `select normalisation ->> 'etat' as etat from capture.analyses
        where piece_id = $1 order by created_at desc limit 1`,
      [id],
    );
    assert.equal(rows[0]?.etat, "tranche", "le jugement suit toujours la correction");
  });

  it("redire la même valeur n'écrit rien", async () => {
    const id = await lue();
    await corrige(id, "totals.vat", "2850.000");
    const encore = await corrige(id, "totals.vat", "2850.000");
    assert.equal(encore.id, null);
    const { rows } = await admin.query(`select 1 from capture.precisions where piece_id = $1`, [
      id,
    ]);
    assert.equal(rows.length, 1);
  });

  it("le droit se corrige aussi, et s'écrit aux décimales de la devise", async () => {
    const id = await lue();
    // « 1 » s'inscrit 1.000 : la devise du référentiel porte trois décimales (R4).
    const r = await corrige(id, "other_charges[0].amount", "1");
    assert.equal(r.valeur, "1.000");
  });

  it("une saisie illisible, trop précise ou sur une ligne inconnue est refusée", async () => {
    const id = await lue();
    await assert.rejects(corrige(id, "totals.vat", "2 850,000"), /montant_illisible/);
    await assert.rejects(corrige(id, "totals.vat", "-5"), /montant_illisible/);
    await assert.rejects(corrige(id, "totals.vat", "2850.0001"), /montant_trop_precis/);
    await assert.rejects(corrige(id, "other_charges[7].amount", "1.000"), /ligne_inconnue/);
    await assert.rejects(corrige(id, "totals.nimporte", "1.000"), /champ/);
    const { rows } = await admin.query(`select 1 from capture.precisions where piece_id = $1`, [
      id,
    ]);
    assert.equal(rows.length, 0, "rien ne s'est écrit");
  });

  it("une personne sans droit sur la pièce est refusée", async () => {
    const id = await lue();
    await assert.rejects(
      fait(() => etranger, "capture.corrigerLeChamp", id, "totals.vat", "2850.000"),
      /introuvable|refus/,
    );
    const { rows } = await admin.query(`select 1 from capture.precisions where piece_id = $1`, [
      id,
    ]);
    assert.equal(rows.length, 0);
  });

  it("une pièce engagée ne se corrige plus : la correction passe par le cabinet", async () => {
    const id = await lue();
    await admin.query(`update capture.pieces set status = 'proposee' where id = $1`, [id]);
    await assert.rejects(corrige(id, "totals.vat", "2850.000"), /engagee/);
  });
});
