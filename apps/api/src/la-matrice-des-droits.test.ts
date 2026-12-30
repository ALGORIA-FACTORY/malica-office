/**
 * La matrice des droits, ligne par ligne (« Malica sans blocage », planche
 * « Matrice des droits » validée le 28 octobre 2026, colonnes SIÈGE ·
 * PROPRIÉTAIRE · COMPTABLE).
 *
 * Une épreuve par ligne, sous l'identité de chacun, par l'API : la base
 * décide, l'écran ne fait que montrer. La colonne « Aujourd'hui » de la
 * planche nommait les écarts relevés le 28 octobre — le siège voyait tout,
 * envoyait au comptable, pouvait « Garder », supprimait la pièce d'un autre
 * siège, ne pouvait pas rendre une pièce de la société à Mon espace —, et
 * chacun échoue ici avant ce lot.
 *
 *   node --experimental-strip-types --test src/la-matrice-des-droits.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { MonAcces, PieceLue } from "@malica/socle/ports/repositories";
import { statutCabinet, statutDuCircuit, type SuiviDEnvoi } from "@malica/socle/statut-d-envoi";

import { compteDEssai } from "./compte-d-essai.ts";
import {
  BASE_CONFIGUREE,
  monterUneSociete,
  saisirLaClotureDEssai,
  type Personne,
  type SocieteDEssai,
} from "./circuit-d-essai.ts";
import { fermerLePool, sousIdentiteDuServeur } from "./db.ts";
import { executerRpc } from "./rpc.ts";

describe("la matrice des droits", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;

  before(async () => {
    s = await monterUneSociete(`matrice-${Date.now()}`);
    await saisirLaClotureDEssai(s.admin, s.pme, s.gens.amel.id, "12-31");
  });

  after(async () => {
    try {
      await s?.fermer();
    } finally {
      await fermerLePool();
    }
  });

  /** Ce que `qui` lit de la table, sous la RLS de la base. */
  const lit = (qui: Personne, table: string, id: string, colonne = "id") =>
    sousIdentiteDuServeur(s.gens[qui].id, async (db) => {
      const { rows } = await db.query(`select 1 from ${table} where ${colonne} = $1`, [id]);
      return rows.length > 0;
    });
  const voit = (qui: Personne, id: string) => lit(qui, "capture.pieces", id);
  const qui_voit = async (id: string) => {
    const r: Record<string, boolean> = {};
    for (const p of ["sami", "sonia", "amel", "bilel", "expert"] as const) r[p] = await voit(p, id);
    return r;
  };

  const statut = async (qui: Personne, id: string) => {
    const liste = (await s.fait(qui, "capture.listAvecLecture", s.pme)) as PieceLue[];
    const p = liste.find((x) => x.id === id);
    return p ? statutDuCircuit(p) : null;
  };
  const vis = async (id: string) =>
    (
      await s.admin.query<{ vis: string }>(
        `select vis::text as vis from capture.pieces where id = $1`,
        [id],
      )
    ).rows[0]?.vis ?? null;

  /** Une pièce lue de `qui`, dans la société. */
  const lue = async (qui: Personne) => {
    const id = await s.deposer(qui, "entite");
    await s.lire(qui, id);
    return id;
  };
  /** Une pièce du siège, envoyée au propriétaire. */
  const chezLeProprietaire = async (qui: Personne = "sami") => {
    const id = await lue(qui);
    await s.fait(qui, "collab.envoyer", id);
    return id;
  };
  /** Une pièce du siège, passée par le propriétaire chez le comptable. */
  const chezLeComptable = async (qui: Personne = "sami") => {
    const id = await chezLeProprietaire(qui);
    await s.fait("amel", "collab.envoyer", id);
    return id;
  };
  const retour = (qui: Personne, pieceId: string, motif: string, note: string | null = null) =>
    s.fait(qui, "supervision.retourner", { pieceId, motifId: s.motifs[motif], note });

  /* ======================================================== 1 · VOIR */

  it("1 · Mon espace — son auteur seul, même pour le patron", async () => {
    const id = await s.deposer("sami", "personnel");
    assert.deepEqual(await qui_voit(id), {
      sami: true,
      sonia: false,
      amel: false,
      bilel: false,
      expert: false,
    });
  });

  it("1 · Pièces de la société — le siège celles qu'il a faites, le propriétaire toutes", async () => {
    const duSiege = await s.deposer("sami", "entite");
    assert.deepEqual(await qui_voit(duSiege), {
      sami: true,
      sonia: false,
      amel: true,
      bilel: true,
      expert: false,
    });
    const duProprietaire = await s.deposer("amel", "entite");
    assert.equal(await voit("sami", duProprietaire), false);
    // Et ce qui la lit avec elle : sa lecture, sa liste.
    await s.lire("amel", duProprietaire);
    assert.equal(await lit("sami", "capture.extractions", duProprietaire, "piece_id"), false);
    const liste = (await s.fait("sami", "capture.listAvecLecture", s.pme)) as PieceLue[];
    assert.ok(!liste.some((p) => p.id === duProprietaire));
  });

  it("1 · Pièces chez le comptable — le siège les siennes, le propriétaire toutes, le comptable celles reçues", async () => {
    const duSiege = await chezLeComptable("sami");
    const duProprietaire = await lue("amel");
    await s.fait("amel", "collab.envoyer", duProprietaire);
    assert.deepEqual(await qui_voit(duSiege), {
      sami: true,
      sonia: false,
      amel: true,
      bilel: true,
      expert: true,
    });
    assert.equal(await voit("sami", duProprietaire), false);
    assert.equal(await voit("expert", duProprietaire), true);
  });

  it("1 · L'écriture comptable — le comptable seul ; la PME lit « Prise en charge »", async () => {
    const id = await chezLeComptable("sami");
    const ecriture = await s.priseEnCharge(id);
    assert.equal(await lit("expert", "socle.ecritures", ecriture), true);
    for (const qui of ["amel", "sami"] as const) {
      assert.equal((await statut(qui, id))?.statut, "prise_en_charge", qui);
      const d = (await s.fait(qui, "capture.dossier", id)) as { suivi: SuiviDEnvoi | null };
      assert.equal(d.suivi?.prisePar, null, "le nom du comptable reste au cabinet");
    }
    // Un autre siège ne lit pas, par la porte de service, l'écriture d'une
    // pièce qu'il ne voit pas.
    assert.equal(await lit("sonia", "socle.ecritures", ecriture), false);
    assert.equal(await lit("sonia", "socle.ecriture_lignes", ecriture, "ecriture_id"), false);
  });

  /*
   * « La PME ne voit jamais les écritures » (décision du dirigeant ; audit de
   * sécurité du 6 novembre 2026, S2). L'épreuve ci-dessus n'interrogeait que
   * Sonia : les deux dirigeants (`societe.tout_voir`) et Sami, AUTEUR de la
   * pièce (`piece_lisible`), lisaient l'écriture en SQL et par quatre méthodes
   * RPC. Chacun des quatre est interrogé ici, par chaque chemin.
   */
  it("1 · L'écriture comptable — aucune personne de la PME ne la lit, ni en SQL ni par une méthode", async () => {
    const id = await chezLeComptable("sami");
    const ecriture = await s.priseEnCharge(id);
    const exercice = [s.pme, "2026-01-01", "2026-12-31"] as const;

    for (const qui of ["amel", "bilel", "sami", "sonia"] as const) {
      assert.equal(await lit(qui, "socle.ecritures", s.pme, "tenant_id"), false, `${qui} · SQL`);
      assert.equal(
        await lit(qui, "socle.ecriture_lignes", s.pme, "tenant_id"),
        false,
        `${qui} · SQL lignes`,
      );
      assert.deepEqual(await s.fait(qui, "office.ecrituresForPiece", id), [], `${qui} · pièce`);
      assert.deepEqual(await s.fait(qui, "office.ecrituresByIds", [ecriture]), [], `${qui} · ids`);
      assert.deepEqual(
        await s.fait(qui, "office.periodeLignes", ...exercice),
        [],
        `${qui} · lignes`,
      );
      const piste = (await s.fait(qui, "supervision.auditForPiece", id)) as { action: string }[];
      assert.deepEqual(
        piste.filter((e) => e.action.startsWith("ecriture.")).map((e) => e.action),
        [],
        `${qui} · piste`,
      );
    }

    // Le cabinet engagé, lui, lit tout : en SQL et par les mêmes méthodes.
    assert.equal(await lit("expert", "socle.ecritures", s.pme, "tenant_id"), true);
    assert.equal(await lit("expert", "socle.ecriture_lignes", ecriture, "ecriture_id"), true);
    assert.equal(((await s.fait("expert", "office.ecrituresForPiece", id)) as unknown[]).length, 1);
    assert.equal(
      ((await s.fait("expert", "office.ecrituresByIds", [ecriture])) as unknown[]).length,
      1,
    );
    assert.ok(((await s.fait("expert", "office.periodeLignes", ...exercice)) as unknown[]).length);
    const piste = (await s.fait("expert", "supervision.auditForPiece", id)) as { action: string }[];
    assert.ok(piste.some((e) => e.action === "ecriture.booked"));
  });

  it("1 · L'accueil de la PME — des totaux par classe et par mois, jamais une ligne", async () => {
    const id = await chezLeComptable("sami");
    await s.priseEnCharge(id);
    const mois = [s.pme, "2026-10-01", "2026-10-31"] as const;
    for (const qui of ["amel", "bilel"] as const) {
      const totaux = (await s.fait(qui, "office.totauxParClasse", ...mois)) as Array<
        Record<string, unknown>
      >;
      // Une ligne par classe et par mois : ni compte, ni journal, ni écriture.
      for (const t of totaux)
        assert.deepEqual(Object.keys(t).sort(), ["classe", "credit", "debit", "mois"]);
      const charges = totaux.find((t) => t["mois"] === "2026-10" && t["classe"] === "6");
      assert.ok(charges, `${qui} : ${JSON.stringify(totaux)}`);
      assert.ok(Number(charges["debit"]) >= 100, qui);
    }
    // Les totaux de la société se lisent de qui voit toute la société.
    for (const qui of ["sami", "sonia"] as const)
      assert.deepEqual(await s.fait(qui, "office.totauxParClasse", ...mois), [], qui);
  });

  /* ===================================================== 2 · DÉPOSER */

  it("2 · Scanner — le siège et le propriétaire déposent", async () => {
    for (const qui of ["sami", "amel"] as const) {
      const id = await s.deposer(qui, "entite");
      assert.equal(await voit(qui, id), true, qui);
    }
  });

  it("2 · Déplacer entre Mon espace et la société — chacun les siennes, dans les deux sens", async () => {
    const id = await s.deposer("sami", "personnel");
    await s.fait("sami", "collab.setPieceVis", id, "entite");
    assert.equal(await vis(id), "entite");
    // Le relevé du 28 octobre : « Retour vers Mon espace refusé au siège ».
    await s.fait("sami", "collab.setPieceVis", id, "personnel");
    assert.equal(await vis(id), "personnel");
    await s.fait("sami", "collab.setPieceVis", id, "entite");
    // Le propriétaire ne met pas la pièce d'un siège dans un espace privé.
    await assert.rejects(
      s.fait("amel", "collab.setPieceVis", id, "personnel"),
      /refus\.deplacer\.pas_la_sienne/,
    );
    // Partie chez le propriétaire, elle se demande.
    await s.lire("sami", id);
    await s.fait("sami", "collab.envoyer", id);
    await assert.rejects(
      s.fait("sami", "collab.setPieceVis", id, "personnel"),
      /refus\.deplacer\.chez_le_proprietaire/,
    );
    const duProprietaire = await s.deposer("amel", "entite");
    await s.fait("amel", "collab.setPieceVis", duProprietaire, "personnel");
    assert.equal(await vis(duProprietaire), "personnel");
  });

  /* ===================================================== 3 · ENVOYER */

  it("3 · Envoyer au propriétaire — le siège, les siennes", async () => {
    const id = await lue("sami");
    const r = (await s.fait("sami", "collab.envoyer", id)) as { chez: string; deja: boolean };
    assert.deepEqual({ chez: r.chez, deja: r.deja }, { chez: "proprietaire", deja: false });
    const encore = (await s.fait("sami", "collab.envoyer", id)) as { deja: boolean };
    assert.equal(encore.deja, true, "le doigt ripe : rien de nouveau");
    const deSonia = await lue("sonia");
    await assert.rejects(s.fait("sami", "collab.envoyer", deSonia), /refus\.introuvable\.piece$/);
    // Le propriétaire, lui, envoie au comptable.
    const duProprietaire = await lue("amel");
    const p = (await s.fait("amel", "collab.envoyer", duProprietaire)) as { chez: string };
    assert.equal(p.chez, "cabinet");
  });

  it("3 · Envoyer au comptable — le propriétaire seul, à l'unité ou en lot ; jamais le siège", async () => {
    const id = await lue("sami");
    await assert.rejects(
      s.fait("sami", "collab.setPieceVis", id, "partage"),
      /refus\.envoi\.reserve_au_proprietaire/,
    );
    // Le même geste en lot : chez le siège, il part au propriétaire.
    const lot = (await s.fait("sami", "collab.transmettreLesPieces", [id])) as {
      transmises: number;
    };
    assert.equal(lot.transmises, 1);
    assert.equal((await statut("sami", id))?.chez, "proprietaire");
    await assert.rejects(
      s.fait("sami", "capture.enregistrer", {
        tenantId: s.pme,
        source: "photo",
        vis: "partage",
        idempotencyKey: `matrice-partage-${Date.now()}`,
        contentType: "image/jpeg",
      }),
      /refus\.envoi\.reserve_au_proprietaire/,
    );
    assert.equal(await vis(id), "entite");
    // Le propriétaire : toutes, en lot — celle du siège aussi.
    const autre = await lue("amel");
    const r = (await s.fait("amel", "collab.transmettreLesPieces", [id, autre])) as {
      transmises: number;
    };
    assert.equal(r.transmises, 2);
    assert.equal(await vis(id), "partage");
  });

  it("3 · Garder — le propriétaire seul", async () => {
    const id = await lue("sami");
    await assert.rejects(
      s.fait("sami", "collab.garderPiece", id),
      /refus\.garder\.reserve_au_proprietaire/,
    );
    assert.deepEqual(await s.fait("amel", "collab.garderPiece", id), { changed: true });
    assert.equal((await statut("amel", id))?.statut, "gardee");
  });

  /* ===================================================== 4 · RECEVOIR */

  it("4 · « Vue » à l'ouverture — le propriétaire pour le siège, le comptable pour le client", async () => {
    const id = await chezLeProprietaire();
    // Le siège qui rouvre sa pièce ne se « voit » pas lui-même.
    assert.deepEqual(await s.fait("sami", "supervision.voir", id), { vueLe: null, deja: false });
    const v = (await s.fait("amel", "supervision.voir", id)) as { vueLe: string | null };
    assert.ok(v.vueLe);
    assert.equal((await statut("sami", id))?.statut, "vue");
    await s.fait("amel", "collab.envoyer", id);
    const c = (await s.fait("expert", "supervision.voir", id)) as { vueLe: string | null };
    assert.ok(c.vueLe);
    assert.equal((await statut("amel", id))?.statut, "vue");
  });

  it("4 · Retourner avec un motif et une note — le propriétaire au siège, le comptable au client", async () => {
    const id = await chezLeProprietaire();
    await assert.rejects(retour("sami", id, "hors_exercice"), /refus\.introuvable\.piece$/);
    await assert.rejects(
      retour("amel", id, "justificatif_manquant"),
      /refus\.motif\.note_requise$/,
    );
    await retour("amel", id, "justificatif_manquant", "Le bon de livraison");
    assert.equal((await statut("sami", id))?.statut, "retour");
    // Rien de reçu : rien à retourner.
    const pasEnvoyee = await lue("sonia");
    await assert.rejects(retour("amel", pasEnvoyee, "hors_exercice"), /refus\.retour\.rien_recu/);
    const auComptable = await chezLeComptable("sonia");
    await retour("expert", auComptable, "hors_exercice");
    assert.equal((await statut("amel", auComptable))?.statut, "retour");
  });

  it("4 · Revoir une pièce « Corrigée » après envoi — chez celui qui l'a reçue", async () => {
    const id = await chezLeProprietaire();
    await s.fait("amel", "supervision.voir", id);
    await s.fait("sami", "capture.preciser", id, "document_date", "2026-10-05");
    assert.equal((await statut("amel", id))?.statut, "corrigee");
    // Le comptable : la correction du client après l'envoi.
    await s.fait("amel", "collab.envoyer", id);
    await s.fait("expert", "supervision.voir", id);
    await s.fait("amel", "capture.preciser", id, "document_date", "2026-10-06");
    const d = (await s.fait("expert", "capture.dossier", id)) as {
      piece: { status: string };
      suivi: SuiviDEnvoi | null;
    };
    assert.equal(statutCabinet({ status: d.piece.status, suivi: d.suivi }), "corrigee");
  });

  it("4 · Valider ou forcer l'écriture — le comptable seul", async () => {
    const id = await chezLeComptable();
    for (const qui of ["sami", "amel"] as const)
      await assert.rejects(
        sousIdentiteDuServeur(s.gens[qui].id, (db) =>
          db.query(`select public.piece_type_etabli_par_le_cabinet($1)`, [id]),
        ),
        /refus\.supervision\.reservee$/,
        qui,
      );
    await s.priseEnCharge(id);
    assert.equal((await statut("amel", id))?.statut, "prise_en_charge");
  });

  /* ========================================= 5 · CORRIGER CE QUI EST LU */

  it("5 · Montants, date, type — le siège les siennes, le propriétaire toutes, avant prise en charge", async () => {
    const deSami = await lue("sami");
    await s.fait("sami", "capture.preciser", deSami, "document_date", "2026-10-07");
    await assert.rejects(
      s.fait("sonia", "capture.preciser", deSami, "document_date", "2026-10-07"),
      /refus\.introuvable\.piece$/,
    );
    await s.fait("amel", "capture.preciser", deSami, "document_date", "2026-10-08");
    const prise = await chezLeComptable("sami");
    await s.priseEnCharge(prise);
    await assert.rejects(
      s.fait("amel", "capture.preciser", prise, "document_date", "2026-10-09"),
      /refus\.precision\.engagee$/,
    );
  });

  it("5 · Reprendre la photo (remplace) — le siège les siennes, le propriétaire toutes", async () => {
    const id = await chezLeProprietaire();
    await s.fait("amel", "supervision.voir", id);
    await retour("amel", id, "piece_illisible");
    const reprendre = (qui: Personne, ancienne: string) =>
      s.fait(qui, "capture.enregistrer", {
        tenantId: s.pme,
        source: "photo",
        vis: "entite",
        idempotencyKey: `matrice-reprise-${qui}-${ancienne}`,
        contentType: "image/jpeg",
        remplace: ancienne,
      }) as Promise<{ id: string }>;
    await assert.rejects(reprendre("sonia", id), /refus\.remplacement\.introuvable/);
    const { id: nouvelle } = await reprendre("sami", id);
    assert.equal(
      ((await s.fait("sami", "capture.retourDeLaPiece", nouvelle, "fr")) as { fait: boolean }).fait,
      true,
    );
    const autre = await lue("sami");
    const { id: parLeProprietaire } = await reprendre("amel", autre);
    assert.equal(await voit("sami", parLeProprietaire), true, "elle reste la pièce du siège");
  });

  it("5 · Joindre un document — le siège aux siennes, le propriétaire à toutes", async () => {
    const facture = await lue("sami");
    const bl = await lue("sami");
    await s.fait("sami", "capture.rattacher", facture, bl);
    const deSonia = await lue("sonia");
    await assert.rejects(
      s.fait("sami", "capture.rattacher", deSonia, bl),
      /non autorisee|introuvable/,
    );
    const duProprietaire = await lue("amel");
    await s.fait("amel", "capture.rattacher", facture, duProprietaire);
  });

  it("5 · Écrire — le siège au propriétaire, le propriétaire au comptable", async () => {
    const id = await chezLeProprietaire();
    await retour("amel", id, "taux_tva_inapproprie");
    await s.fait("sami", "capture.repondreAuCabinet", id, "19 %");
    const notes = (await s.fait("amel", "collab.notifications", [s.pme])) as Array<{
      kind: string;
      payload: { piece_id?: string };
    }>;
    assert.ok(notes.some((n) => n.kind === "piece.reponse_client" && n.payload.piece_id === id));
    // Le comptable n'en lit rien : la conversation est dans la société.
    const cabinet = (await s.fait("expert", "collab.notifications", [s.pme])) as Array<{
      payload: { piece_id?: string };
    }>;
    assert.ok(!cabinet.some((n) => n.payload.piece_id === id));
    const auComptable = await chezLeComptable("bilel");
    await retour("expert", auComptable, "taux_tva_inapproprie");
    await s.fait("amel", "capture.repondreAuCabinet", auComptable, "7 %");
  });

  /* ==================================== 6 · RÉPONDRE À UN RETOUR */

  it("6 · Faire le geste demandé — le siège sur le retour du propriétaire et sur celui du comptable", async () => {
    const id = await chezLeComptable();
    await retour("expert", id, "hors_exercice");
    for (const qui of ["sami", "amel"] as const) {
      const c = (await s.fait(qui, "capture.retourDeLaPiece", id, "fr")) as {
        fait: boolean;
      } | null;
      assert.equal(c?.fait, false, qui);
    }
    await s.fait("sami", "capture.preciser", id, "document_date", "2026-10-10");
    assert.equal(
      ((await s.fait("amel", "capture.retourDeLaPiece", id, "fr")) as { fait: boolean }).fait,
      true,
    );
  });

  it("6 · Renvoyer — le siège au propriétaire, le propriétaire au comptable", async () => {
    const id = await chezLeProprietaire();
    await retour("amel", id, "doublon");
    await s.fait("sami", "capture.renvoyer", id);
    assert.equal((await statut("sami", id))?.statut, "envoyee");
    const auComptable = await chezLeComptable();
    await retour("expert", auComptable, "doublon");
    await assert.rejects(
      s.fait("sami", "capture.renvoyer", auComptable),
      /refus\.envoi\.reserve_au_proprietaire/,
    );
    await s.fait("amel", "capture.renvoyer", auComptable);
    assert.equal((await statut("amel", auComptable))?.statut, "envoyee");
  });

  it("6 · Supprimer ou garder la pièce retournée — le siège supprime, le propriétaire supprime ou garde", async () => {
    const id = await chezLeProprietaire();
    await retour("amel", id, "doublon");
    await assert.rejects(s.fait("sami", "collab.garderPiece", id), /refus\.garder/);
    assert.equal(await s.fait("sami", "capture.supprimer", id), true);
    const auComptable = await chezLeComptable();
    await retour("expert", auComptable, "doublon");
    assert.deepEqual(await s.fait("amel", "collab.garderPiece", auComptable), { changed: true });
    const { rows } = await s.admin.query(
      `select 1 from notif.envois
        where canal = 'app' and code = 'piece.gardee' and donnees ->> 'piece_id' = $1`,
      [auComptable],
    );
    assert.ok(rows.length >= 1, "le comptable est prévenu");
  });

  /* ============================================ 7 · DEMANDER */

  it("7 · Demander à récupérer — le siège au propriétaire, le propriétaire au comptable ; jamais vers un espace privé", async () => {
    const chezAmel = await chezLeProprietaire();
    const r = (await s.fait("sami", "collab.demanderSurPiece", chezAmel, "rappel")) as {
      dejaDemandee: boolean;
    };
    assert.equal(r.dejaDemandee, false);
    await s.fait("amel", "collab.repondreSurPiece", chezAmel, "rappel", true, null);
    assert.equal(await vis(chezAmel), "entite");
    // Pas envoyée : il la reprend sans demander.
    await assert.rejects(
      s.fait("sami", "collab.demanderSurPiece", chezAmel, "rappel"),
      /refus\.piece\.non_partagee$/,
    );
    const auComptable = await lue("amel");
    await s.fait("amel", "collab.envoyer", auComptable);
    await s.fait("amel", "collab.demanderSurPiece", auComptable, "rappel");
    await s.fait("expert", "collab.repondreSurPiece", auComptable, "rappel", true, null);
    assert.equal(await vis(auComptable), "entite");
  });

  it("7 · Demander à supprimer — et l'accord aboutit, même sur une pièce retournée", async () => {
    const id = await chezLeComptable();
    await retour("expert", id, "doublon");
    await s.fait("amel", "collab.demanderSurPiece", id, "suppression", "Pièce en double.");
    await s.fait("expert", "collab.repondreSurPiece", id, "suppression", true, null);
    assert.equal(await vis(id), null, "effacée");
  });

  it("7 · Accorder ou refuser (note si refus) — le propriétaire pour le siège, le comptable pour le client", async () => {
    const id = await chezLeProprietaire();
    await s.fait("sami", "collab.demanderSurPiece", id, "suppression", "Pièce en double.");
    await assert.rejects(
      s.fait("sami", "collab.repondreSurPiece", id, "suppression", true, null),
      /refus\.reserve\.proprietaire$/,
    );
    await assert.rejects(
      s.fait("expert", "collab.repondreSurPiece", id, "suppression", true, null),
      /refus\.introuvable\.piece$/,
    );
    await s.fait("bilel", "collab.repondreSurPiece", id, "suppression", false, "Non");
    assert.ok(await vis(id));
    const auComptable = await lue("amel");
    await s.fait("amel", "collab.envoyer", auComptable);
    await s.fait("amel", "collab.demanderSurPiece", auComptable, "suppression", "Pièce en double.");
    await assert.rejects(
      s.fait("expert", "collab.repondreSurPiece", auComptable, "suppression", false, null),
      /refus\.piece\.motif_requis/,
    );
    await s.fait(
      "expert",
      "collab.repondreSurPiece",
      auComptable,
      "suppression",
      false,
      "À garder",
    );
  });

  it("7 · Demande d'un siège sur une pièce chez le comptable — le propriétaire accorde, elle est transmise d'elle-même", async () => {
    const id = await chezLeComptable();
    await s.fait("sami", "collab.demanderSurPiece", id, "suppression", "Pièce en double.");
    await s.fait("amel", "collab.repondreSurPiece", id, "suppression", true, null);
    assert.ok(await vis(id), "rien n'est effacé avant la réponse du comptable");
    const d = (await s.fait("expert", "collab.demandesDUnePiece", id)) as Array<{
      fait: string;
      etape: string;
    }>;
    assert.deepEqual(
      d.map((x) => `${x.etape}:${x.fait}`),
      ["cabinet:demandee"],
    );
    await s.fait("expert", "collab.repondreSurPiece", id, "suppression", true, null);
    assert.equal(await vis(id), null);
  });

  it("7 · Avant un accord — la file dit au comptable si la pièce demandée est au journal", async () => {
    const enFile = async (id: string) =>
      (
        (await s.fait("expert", "supervision.queue", s.cabinet)) as Array<{
          pieceId: string;
          ecritureId: string | null;
          demandeEnAttente: string | null;
        }>
      ).find((p) => p.pieceId === id);
    const recue = await chezLeComptable();
    await s.fait("amel", "collab.demanderSurPiece", recue, "rappel");
    assert.equal((await enFile(recue))?.demandeEnAttente, "rappel");
    assert.equal((await enFile(recue))?.ecritureId, null, "rien au journal");

    const prise = await chezLeComptable();
    const ecriture = await s.priseEnCharge(prise);
    await s.fait("amel", "collab.demanderSurPiece", prise, "rappel");
    assert.equal((await enFile(prise))?.demandeEnAttente, "rappel");
    assert.equal((await enFile(prise))?.ecritureId, ecriture, "l'écriture qu'un accord annulerait");
  });

  it("7 · Un règlement ne s'inscrit pas sous un rappel ; inscrit sous une suppression demandée, il fait refuser l'accord et rien ne change", async () => {
    const id = await chezLeComptable();
    // Ce que l'analyse a tranché : le total que le règlement solde.
    await s.admin.query(
      `insert into capture.analyses
         (tenant_id, piece_id, extraction_id, pack_version_id, normalisation, controles, verdict, motifs)
       select x.tenant_id, x.piece_id, x.id, $2,
              '{"etat":"tranche","montants":{"ttc":100000,"tva":null}}'::jsonb,
              '[{"controle":"essai","ok":true}]'::jsonb, 'à comptabiliser', '[{"motif":"essai"}]'::jsonb
         from capture.extractions x where x.piece_id = $1`,
      [id, s.pack],
    );
    await s.priseEnCharge(id);
    const paiement = await s.fait("amel", "capture.enregistrerPaiement", {
      pieceId: id,
      packId: s.pack,
      moyenCode: "especes",
      montantMineur: 100000,
      devise: "TND",
      payeLe: "2026-10-03",
    });
    const inscrire = () => s.fait("expert", "office.inscrireLeReglement", paiement);
    await s.fait("amel", "collab.demanderSurPiece", id, "rappel");
    await assert.rejects(inscrire(), /refus\.piece\.rappelEnAttente/);
    await s.fait("expert", "collab.repondreSurPiece", id, "rappel", false, "Pièce conservée.");

    // Demandée avant que le règlement s'inscrive : après, la demande elle-même est refusée.
    await s.fait("amel", "collab.demanderSurPiece", id, "suppression", "Pièce en double.");
    await inscrire();
    const vivantes = async () =>
      (
        await s.admin.query(
          `select 1 from socle.ecritures where piece_id = $1 and app.ecriture_vivante(id)`,
          [id],
        )
      ).rows.length;
    assert.equal(await vivantes(), 2);
    await assert.rejects(
      s.fait("expert", "collab.repondreSurPiece", id, "suppression", true, null),
      /refus\.suppression\.engagee/,
    );
    assert.equal(await vivantes(), 2, "rien n'est contre-passé");
  });

  it("7 · Après un accord — récupérer : dans la société ; supprimer : effacée, ou archivée si prise en charge (contre-passation)", async () => {
    const prise = await chezLeComptable();
    const ecriture = await s.priseEnCharge(prise);
    await s.fait("amel", "collab.demanderSurPiece", prise, "suppression", "Pièce en double.");
    await s.fait("expert", "collab.repondreSurPiece", prise, "suppression", true, null);
    const { rows } = await s.admin.query<{ archivee: boolean; vivantes: string }>(
      `select p.archivee_le is not null as archivee,
              (select count(*)::text from socle.ecritures e
                where e.piece_id = p.id and e.status = 'booked' and app.ecriture_vivante(e.id))
                as vivantes
         from capture.pieces p where p.id = $1`,
      [prise],
    );
    assert.deepEqual(rows[0], { archivee: true, vivantes: "0" }, "contre-passée, archivée");
    const { rows: cp } = await s.admin.query(
      `select 1 from socle.ecritures where reverses_id = $1 and status = 'booked'`,
      [ecriture],
    );
    assert.equal(cp.length, 1, "la contre-passation est au journal");

    const rappel = await chezLeComptable();
    await s.priseEnCharge(rappel);
    await s.fait("sami", "collab.demanderSurPiece", rappel, "rappel");
    await s.fait("amel", "collab.repondreSurPiece", rappel, "rappel", true, null);
    await s.fait("expert", "collab.repondreSurPiece", rappel, "rappel", true, null);
    assert.equal(await vis(rappel), "entite", "dans la société, jamais un espace privé");
    assert.equal((await statut("sami", rappel))?.statut, "a_envoyer");
  });

  /* =========================================== 8 · SUPPRIMER DIRECTEMENT */

  it("8 · Pièce pas encore envoyée — le siège les siennes, le propriétaire toutes (le siège est prévenu)", async () => {
    const deSonia = await s.deposer("sonia", "entite");
    // Le relevé du 28 octobre : « Un siège supprime celle d'un autre ».
    // Ce qu'il ne lit pas n'existe pas pour lui : rien n'est effacé.
    await assert.rejects(
      s.fait("sami", "capture.supprimer", deSonia),
      /refus\.introuvable\.piece$/,
    );
    assert.ok(await vis(deSonia));
    const deSami = await s.deposer("sami", "entite");
    assert.equal(await s.fait("sami", "capture.supprimer", deSami), true);
    const envoyee = await chezLeProprietaire();
    await assert.rejects(
      s.fait("sami", "capture.supprimer", envoyee),
      /refus\.suppression\.chez_le_proprietaire/,
    );
    assert.equal(await s.fait("amel", "capture.supprimer", deSonia), true);
    const notes = (await s.fait("sonia", "collab.notifications", [s.pme])) as Array<{
      kind: string;
      payload: { piece_id?: string };
    }>;
    assert.ok(
      notes.some(
        (n) => n.kind === "piece.supprimee_par_le_proprietaire" && n.payload.piece_id === deSonia,
      ),
    );
    const privee = await s.deposer("sami", "personnel");
    // Mon espace d'un siège : le propriétaire ne le lit pas, il n'y efface rien.
    await assert.rejects(s.fait("amel", "capture.supprimer", privee), /refus\.introuvable\.piece$/);
    assert.ok(await vis(privee));
  });

  /* ============================================== 9 · LES PERSONNES */

  it("9 · Plusieurs propriétaires — mêmes droits ; le premier qui ouvre donne « Vue par {prénom} »", async () => {
    const id = await chezLeProprietaire();
    await s.fait("bilel", "supervision.voir", id);
    await s.fait("amel", "supervision.voir", id);
    assert.deepEqual(await statut("sami", id), {
      statut: "vue",
      chez: "proprietaire",
      qui: "Bilel",
    });
    const droits = async (qui: Personne) =>
      ((await s.fait(qui, "acces.monAcces", s.pme)) as { droits: string[] }).droits;
    assert.deepEqual(await droits("bilel"), await droits("amel"));
    assert.ok((await droits("sami"))?.includes("envoi.proprietaire"));
    assert.ok(!(await droits("sami"))?.includes("envoi.cabinet"));
    await s.fait("bilel", "collab.envoyer", id);
    assert.equal(await vis(id), "partage");
  });

  it("9 · Un siège quitte la société — son Mon espace part avec lui, la société garde ses pièces", async () => {
    const t = await monterUneSociete(`matrice-depart-${Date.now()}`);
    try {
      const societe = await t.deposer("sami", "entite");
      const privee = await t.deposer("sami", "personnel");
      // Le relevé du 28 octobre : « Non défini » — son espace privé le retenait.
      const r = (await t.fait("amel", "facturation.libererPlace", t.pme, t.gens.sami.id)) as {
        libere: boolean;
      };
      assert.equal(r.libere, true);
      const lu = (qui: Personne, id: string) =>
        sousIdentiteDuServeur(t.gens[qui].id, async (db) => {
          const { rows } = await db.query(`select 1 from capture.pieces where id = $1`, [id]);
          return rows.length === 1;
        });
      assert.deepEqual(
        [await lu("amel", societe), await lu("amel", privee), await lu("sami", privee)],
        [true, false, true],
      );
    } finally {
      await t.fermer();
    }
  });

  it("9 · Les pages du cabinet suivent les droits : le responsable les tient toutes, la société aucune", async () => {
    const droits = async (qui: Personne, org: string) =>
      ((await s.fait(qui, "acces.monAcces", org)) as { droits: string[] }).droits;
    const pages = [
      "cabinet.indicateurs",
      "cabinet.parametrer",
      "cabinet.equipe",
      "cabinet.abonnements",
    ];
    const duResponsable = await droits("expert", s.cabinet);
    for (const page of pages) assert.ok(duResponsable.includes(page), page);
    // Un siège de la société n'a aucune page du cabinet.
    const duSiege = await droits("sami", s.pme);
    for (const page of pages) assert.ok(!duSiege.includes(page), page);
  });

  /* ================================================== 10 · JOURNAL */

  it("10 · Journal du jour, export — le comptable seul", async () => {
    const j = (await s.fait("expert", "journalDuJour.lire", s.cabinet, s.pme, null, "fr")) as {
      jour: string;
    };
    assert.ok(j.jour);
    for (const qui of ["amel", "sami"] as const)
      await assert.rejects(s.fait(qui, "journalDuJour.lire", s.cabinet, s.pme, null, "fr"));
  });

  /* ======================================== 11 · LES ÉCRITURES DU CABINET */
  //
  // Vérification indépendante du 6 novembre 2026 (lot S5) : dans ce dossier —
  // `autonome`, un cabinet engagé —, le propriétaire contre-passait l'écriture
  // que le cabinet avait inscrite. Un cabinet engagé tient les livres, quel que
  // soit le mode : personne de la PME ne propose, n'inscrit, ne revoit ni ne
  // contre-passe une écriture. Le règlement reste son geste (T1 de
  // `le-cabinet-tient-seul-les-livres-qu-il-tient.test.ts`).

  const LA_PME = ["amel", "bilel", "sami", "sonia"] as const;
  const LIGNES = JSON.stringify([
    { account_code: "601", libelle: "Achat", debit: "100.000", credit: "0", tax_code: "EXO" },
    { account_code: "401", libelle: "Fournisseur", debit: "0", credit: "100.000", tax_code: null },
  ]);
  const sous = (qui: Personne, sql: string, params: unknown[]) =>
    sousIdentiteDuServeur(s.gens[qui].id, (db) => db.query(sql, params));
  const proposer = async (qui: Personne, pieceId: string) =>
    (
      await sous(
        qui,
        `select public.socle_ecriture_propose($1, 'ACH', '2026-10-02', 'Facture essai', $2,
                                              $3::jsonb, 'TND') as id`,
        [pieceId, s.pack, LIGNES],
      )
    ).rows[0]!["id"] as string;
  const inscrire = (qui: Personne, ecriture: string) =>
    sous(qui, `select public.socle_ecriture_book($1)`, [ecriture]);
  const revoir = (qui: Personne, ecriture: string, outcome: "valide" | "retourne") =>
    sous(
      qui,
      `select public.socle_ecriture_review($1, $2::app.review_outcome_t, $3, 'Erreur de saisie.')`,
      [ecriture, outcome, s.motifs["montant_incoherent"]],
    );
  const contrePasser = (qui: Personne, ecriture: string) =>
    sous(qui, `select public.socle_ecriture_contre_passer($1, $2)`, [
      ecriture,
      s.motifs["montant_incoherent"],
    ]);
  /** Ce qu'une écriture est devenue, lu sans RLS. */
  const ecriture = async (id: string) =>
    (
      await s.admin.query<{ status: string; revue: boolean; contre_passee: boolean }>(
        `select e.status, e.reviewed_at is not null as revue,
                exists (select 1 from socle.ecritures r where r.reverses_id = e.id) as contre_passee
           from socle.ecritures e where e.id = $1`,
        [id],
      )
    ).rows[0];
  const ecrituresDe = async (table: string, colonne: string, id: string) =>
    Number(
      (
        await s.admin.query<{ n: string }>(
          `select count(*)::text as n from ${table} where ${colonne} = $1`,
          [id],
        )
      ).rows[0]!.n,
    );
  /** Un bien partagé, et un article de stock, de la société. */
  const unBien = async (libelle: string) => {
    const { rows } = await s.admin.query<{ id: string }>(
      `select id from ref.immo_categories
        where pack_version_id = $1 and valid_to is null order by code limit 1`,
      [s.pack],
    );
    return (
      await sous(
        "amel",
        `select public.immo_bien_creer($1, null, 'partage', null, $2, $3, '2025-01-01',
                                       12000, 0, 'lineaire', 4::smallint, 1, 'TND', $4) as id`,
        [s.pme, rows[0]!.id, libelle, s.pack],
      )
    ).rows[0]!["id"] as string;
  };
  const unArticle = async (reference: string) => {
    const { rows } = await s.admin.query<{ id: string; stock: string; variation: string }>(
      `select id, account_stock as stock, account_variation as variation
         from ref.stock_categories where pack_version_id = $1 and code = 'marchandises'`,
      [s.pack],
    );
    const c = rows[0]!;
    return (
      await sous(
        "amel",
        `select public.stocks_article_creer($1, null, $2, $3, 'Article d''essai', 'u',
                                            'cump', $4, $5, 'TND', $6) as id`,
        [s.pme, c.id, reference, c.stock, c.variation, s.pack],
      )
    ).rows[0]!["id"] as string;
  };
  const doter = (qui: Personne, bien: string) =>
    sous(
      qui,
      `select public.immo_dotation_constater($1, 2025::smallint, 12::smallint, 3000, 3000, 9000, $2)`,
      [bien, s.pack],
    );
  const inventorier = (qui: Personne, article: string) =>
    sous(
      qui,
      `select public.stocks_inventaire_constater($1, '2025-12', 0, 100, 100, $2, '2025-12-31')`,
      [article, s.pack],
    );
  const modeDuDossier = (mode: "autonome" | "mandate") =>
    s.admin.query(
      `update identity.organizations set validation_mode = $2::app.validation_mode_t
        where id = $1`,
      [s.pme, mode],
    );

  for (const mode of ["autonome", "mandate"] as const)
    it(`11 · Dossier confié (${mode}) — personne de la PME ne propose, n'inscrit, ne revoit ni ne contre-passe ; le comptable, si`, async () => {
      await modeDuDossier(mode);
      try {
        // Une pièce dont le comptable a établi le type et PROPOSÉ l'écriture.
        const enCours = await chezLeComptable();
        await sous("expert", `select public.piece_type_etabli_par_le_cabinet($1)`, [enCours]);
        const proposee = await proposer("expert", enCours);
        // Une autre, prise en charge : son écriture est inscrite.
        const inscrite = await s.priseEnCharge(await chezLeComptable());
        const bien = await unBien(`Bien S5 ${mode}`);
        const article = await unArticle(`ART-S5-${mode}`);

        for (const qui of LA_PME) {
          await assert.rejects(
            proposer(qui, enCours),
            /refus\.(inscription\.reservee_au_cabinet|introuvable\.piece)$/,
            `${qui} propose`,
          );
          await assert.rejects(
            inscrire(qui, proposee),
            /refus\.(inscription\.reservee_au_cabinet|ecriture\.non_inscriptible)$/,
            `${qui} inscrit`,
          );
          for (const outcome of ["valide", "retourne"] as const)
            await assert.rejects(
              revoir(qui, inscrite, outcome),
              /refus\.(supervision\.reservee|introuvable\.ecriture)$/,
              `${qui} revoit (${outcome})`,
            );
          await assert.rejects(
            contrePasser(qui, inscrite),
            /refus\.(supervision\.reservee|introuvable\.ecriture)$/,
            `${qui} contre-passe`,
          );
          await assert.rejects(
            doter(qui, bien),
            /refus\.(inscription\.reservee_au_cabinet|introuvable\.immobilisation)$/,
            `${qui} dote`,
          );
          await assert.rejects(
            inventorier(qui, article),
            /refus\.(inscription\.reservee_au_cabinet|introuvable\.article)$/,
            `${qui} inventorie`,
          );
        }
        assert.deepEqual(await ecriture(proposee), {
          status: "proposee",
          revue: false,
          contre_passee: false,
        });
        assert.deepEqual(await ecriture(inscrite), {
          status: "booked",
          revue: false,
          contre_passee: false,
        });
        assert.equal(await ecrituresDe("immo.dotations", "asset_id", bien), 0);
        assert.equal(await ecrituresDe("stocks.inventaires", "item_id", article), 0);

        // Le comptable, lui, fait chacun de ces gestes.
        await inscrire("expert", proposee);
        await contrePasser("expert", inscrite);
        assert.equal((await ecriture(inscrite))?.contre_passee, true);
        await doter("expert", bien);
        await inventorier("expert", article);
        assert.equal(await ecrituresDe("immo.dotations", "asset_id", bien), 1);
        assert.equal(await ecrituresDe("stocks.inventaires", "item_id", article), 1);
      } finally {
        await modeDuDossier("autonome");
      }
    });

  it("11 · Dossier autonome sans cabinet engagé — la société tient ses livres", async () => {
    // La pièce se lit et se type pendant le mandat ; le mandat prend fin.
    const id = await lue("amel");
    const { rows } = await s.admin.query<{ id: string }>(
      `update identity.engagements set status = 'termine'
        where pme_org_id = $1 and status = 'actif' returning id`,
      [s.pme],
    );
    try {
      await s.fait("amel", "capture.preciser", id, "document_kind", "facture_achat");
      const e = await proposer("amel", id);
      await inscrire("amel", e);
      await revoir("amel", e, "retourne");
      assert.deepEqual(await ecriture(e), { status: "booked", revue: true, contre_passee: true });
      const bien = await unBien("Bien S5 sans cabinet");
      await doter("amel", bien);
      const article = await unArticle("ART-S5-SANS-CABINET");
      await inventorier("amel", article);
      assert.equal(await ecrituresDe("immo.dotations", "asset_id", bien), 1);
      assert.equal(await ecrituresDe("stocks.inventaires", "item_id", article), 1);
    } finally {
      await s.admin.query(`update identity.engagements set status = 'actif' where id = any($1)`, [
        rows.map((r) => r.id),
      ]);
    }
  });

  it("11 · Un mandat « actif » hors de ses dates ne tient pas les livres — et la société les garde", async () => {
    // Lot S5b : `livres_tenus_par_le_cabinet` lisait le statut seul, `engaged_orgs`
    // aussi les dates. Hors de ses dates, personne ne tenait les livres.
    const tenus = async () =>
      (await sous("amel", `select app.livres_tenus_par_le_cabinet($1) as v`, [s.pme])).rows[0]![
        "v"
      ] as boolean;
    const tenuParLExpert = async () =>
      (await sous("expert", `select $1::uuid in (select app.engaged_orgs()) as v`, [s.pme]))
        .rows[0]!["v"] as boolean;
    const supervise = async () =>
      (await sous("expert", `select app.supervise_le_dossier($1) as v`, [s.pme])).rows[0]![
        "v"
      ] as boolean;
    const { rows } = await s.admin.query<{ id: string; starts_on: string; ends_on: string | null }>(
      `select id, starts_on::text, ends_on::text from identity.engagements
        where pme_org_id = $1 and status = 'actif'`,
      [s.pme],
    );
    const dates = (debut: string, fin: string | null) =>
      s.admin.query(
        `update identity.engagements set starts_on = $2::date, ends_on = $3::date where id = $1`,
        [rows[0]!.id, debut, fin],
      );
    // Une pièce déjà chez le comptable, avant que le mandat ne sorte de ses dates.
    const chezLui = await chezLeComptable();
    try {
      assert.deepEqual(
        [await tenus(), await tenuParLExpert(), await supervise()],
        [true, true, true],
      );
      for (const [debut, fin, cas] of [
        ["2999-01-01", null, "il commence demain"],
        ["2020-01-01", "2020-12-31", "il a pris fin"],
      ] as const) {
        await dates(debut, fin);
        assert.deepEqual(
          [await tenus(), await tenuParLExpert(), await supervise()],
          [false, false, false],
          cas,
        );
        // Les autres lectures du mandat disent la même chose (lot S5b) : la PME
        // n'a pas de cabinet qui tienne ses livres, et le comptable n'ouvre plus
        // la pièce comme la sienne.
        assert.equal(await s.fait("amel", "identite.monCabinet", s.pme), null, cas);
        await assert.rejects(s.fait("expert", "supervision.voir", chezLui), /refus\./, cas);
        // Personne d'autre ne les tenant, la société garde la main.
        const id = await lue("amel");
        await s.fait("amel", "capture.preciser", id, "document_kind", "facture_achat");
        await inscrire("amel", await proposer("amel", id));
      }
    } finally {
      await dates(rows[0]!.starts_on, rows[0]!.ends_on);
    }
  });

  /* =================================== 12 · LE COMPTABLE INTERNE (7.2) */

  /*
   * Une colonne de plus à la matrice (décision du 12 novembre 2026) : le
   * comptable salarié de la société. Ici la société est confiée à une
   * comptabilité externe : il voit et PRÉPARE, il n'inscrit ni ne valide.
   * Le cas sans comptabilité externe, où il tient seul les livres, est
   * éprouvé de bout en bout par `le-comptable-interne-tient-les-livres`.
   */
  it("12 · Le comptable interne — voit la société et ses écritures, jamais le Privé ; sous mandat externe, ne prépare ni ne valide", async () => {
    const u = await compteDEssai(
      `matrice-comptable-${Date.now()}@essai.local`,
      "MotDePasseTresLong2026!",
    );
    assert.ok(u);
    const sous = (methode: string, ...args: unknown[]) => {
      const [depot, nom] = methode.split(".") as [string, string];
      return sousIdentiteDuServeur(u.id, (db) => executerRpc(db, { depot, methode: nom, args }));
    };
    await s.fait("amel", "facturation.inviterComptableInterne", u.email, s.pme);
    const [inv] = (await sous("collab.invitationsPourMoi")) as Array<{ id: string }>;
    await sous("collab.repondreAInvitation", inv!.id, true);

    // Ses droits, du référentiel : voir la société, tenir les livres, et les pages
    // Indicateurs et Paramétrage de l'espace comptabilité. Rien d'autre.
    const acces = (await sous("acces.monAcces", s.pme)) as MonAcces;
    assert.equal(acces.role, "comptable");
    assert.deepEqual(acces.droits, [
      "societe.tout_voir",
      "livres.tenir",
      "cabinet.indicateurs",
      "cabinet.parametrer",
    ]);

    const litIl = (table: string, id: string, colonne = "id") =>
      sousIdentiteDuServeur(u.id, async (db) => {
        const { rows } = await db.query(`select 1 from ${table} where ${colonne} = $1`, [id]);
        return rows.length > 0;
      });
    // VOIR : la société, ce qui lui est transmis, les écritures ; pas le Privé.
    assert.equal(await litIl("capture.pieces", await s.deposer("sami", "entite")), true);
    assert.equal(await litIl("capture.pieces", await s.deposer("amel", "personnel")), false);
    const transmise = await chezLeComptable("sami");
    assert.equal(await litIl("capture.pieces", transmise), true);
    const ecriture = await s.priseEnCharge(transmise);
    // Sous mandat externe, il ne lit plus les écritures de la société : ce qu'il
    // lit en (B) est une décision ouverte (propriétaire non principal, place).
    assert.equal(await litIl("socle.ecritures", ecriture), false);

    // RECEVOIR, sous mandat externe (B) : il ne prépare plus, ne propose plus,
    // n'inscrit, ne valide, ne retourne plus. La comptabilité externe fait tout.
    const aPreparer = await chezLeComptable("sami");
    await assert.rejects(
      sous("office.propose", {
        pieceId: aPreparer,
        journal: "ACH",
        date: "2026-10-02",
        libelle: "Facture essai",
        packVersionId: s.pack,
        devise: "TND",
        lignes: [
          { account_code: "601", libelle: "Achat", debit: "100.000", credit: "0", tax_code: "EXO" },
          {
            account_code: "401",
            libelle: "Fournisseur",
            debit: "0",
            credit: "100.000",
            tax_code: null,
          },
        ],
      }),
      /refus\./,
    );
    await assert.rejects(
      sous("supervision.retourner", {
        pieceId: aPreparer,
        motifId: s.motifs["piece_illisible"],
        note: null,
      }),
      /refus\.supervision\.reservee/,
    );

    // ENVOYER, l'abonnement, les places : rien.
    await assert.rejects(
      sous("facturation.inviterSiege", `x-${Date.now()}@essai.local`, s.pme),
      /refus\./,
    );
    assert.equal(await sous("facturation.mesPrixEnPlus", s.pme), null);
  });
});
