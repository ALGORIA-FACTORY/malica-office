/**
 * La nature d'un achat se choisit (24 décembre 2026).
 *
 * Une facture qu'aucune règle ne reconnaît ne se propose plus au compte du paramétrage (601) :
 * son compte est à choisir. La société l'indique, avec des propositions ou avec ses mots ; la
 * comptabilité choisit, peut le retenir pour le fournisseur, et valide. Une facture suivante du
 * même fournisseur se propose « comme la dernière fois ».
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/la-nature-d-un-achat-se-choisit.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type {
  NaturesDeLAchat,
  PropositionDePiece,
  QueueItem,
} from "@malica/socle/ports/repositories";

import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import { fermerLePool, sousIdentiteDuServeur } from "./db.ts";
import { executerRpc } from "./rpc.ts";
import { lecture } from "./scan/lecture-d-essai.ts";

describe("la nature d'un achat se choisit", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let n = 0;
  let matricule = "";

  const serveur = (qui: "amel" | "expert", nom: string, ...args: unknown[]) => {
    const [depot, methode] = nom.split(".") as [string, string];
    return sousIdentiteDuServeur(s.gens[qui].id, (db) =>
      executerRpc(db, { depot, methode, args }, "serveur"),
    );
  };

  /** Une facture d'achat envoyée au cabinet, lue avec les articles donnés. */
  const facture = async (articles: Array<{ designation: string; total_ht: string }>) => {
    n += 1;
    const l = lecture({ clientMf: matricule, numero: `NATURE-${n}` });
    const p = (await serveur("amel", "capture.enregistrer", {
      tenantId: s.pme,
      source: "pdf",
      vis: "partage",
      idempotencyKey: `nature-${s.pme}-${n}`,
      contentType: "application/pdf",
      pageCount: 1,
    })) as { id: string };
    await serveur("amel", "capture.persisterLecture", {
      pieceId: p.id,
      packId: s.pack,
      tokens: l.tokens,
      contract: "extract.v1",
      extract: l.extract,
      citations: l.citations,
      flags: [],
      articles,
      documentKind: "facture_achat",
      documentDate: l.extract.document_date,
      mode: "pdf-text",
      confianceParChamp: { "totals.ttc": 0.95 },
    });
    await serveur("amel", "capture.analyser", p.id);
    // Le sens est dit : l'épreuve porte sur la nature.
    await s.fait("expert", "office.trancherLeSens", p.id, "facture_achat");
    return p.id;
  };
  /** Ce que la file du cabinet dit de la pièce : sa nature est-elle à choisir ? */
  const aChoisirDansLaFile = async (piece: string) => {
    const file = (await s.fait("expert", "supervision.queue", s.cabinet, s.pme)) as QueueItem[];
    return file.find((q) => q.pieceId === piece)?.natureAChoisir;
  };
  const INCONNUE = [{ designation: "Prestation convenue", total_ht: "1234.560" }];
  const proposition = async (piece: string) => {
    const r = (await s.fait("expert", "office.propositionDePiece", piece)) as PropositionDePiece;
    assert.ok(r.ok, r.ok ? "" : r.raison);
    return r;
  };
  const compte = (r: Extract<PropositionDePiece, { ok: true }>) =>
    r.proposition.lignes.find((l) => l.debit === "1234.560")?.account_code;
  const natures = async (qui: "amel" | "expert", piece: string) =>
    (await s.fait(qui, "charges.naturesDeLAchat", piece, "fr")) as NaturesDeLAchat;

  before(async () => {
    s = await monterUneSociete(`nature-${Date.now()}`);
    const { rows } = await s.admin.query<{ m: string }>(
      `select legal_id as m from identity.organizations where id = $1`,
      [s.pme],
    );
    matricule = rows[0]!.m;
  });
  after(async () => {
    await s.fermer();
    await fermerLePool();
  });

  it("inconnue : ni 601, ni validation ; le comptable choisit, et valide", async () => {
    const piece = await facture(INCONNUE);
    const r = await proposition(piece);
    assert.equal(compte(r), "", "le compte est à choisir");
    await assert.rejects(
      s.fait("expert", "office.valider", piece, r.empreinte),
      /refus\.ecriture\.nature_a_choisir/,
    );

    // La file ne la dit pas prête : le lot ne promet que ce qui s'inscrit d'un geste.
    assert.equal(await aChoisirDansLaFile(piece), true);

    const avant = await natures("expert", piece);
    assert.equal(avant.lignes[0]!.source, "repli");
    assert.ok(avant.lignes[0]!.proposees.length <= 3);
    assert.equal(avant.natures.find((x) => x.code === "LOYER")?.compte, "613");

    await s.fait("expert", "charges.classer", piece, 1, "HONORAIRES");
    const apres = await proposition(piece);
    assert.equal(compte(apres), "622");
    assert.equal(await aChoisirDansLaFile(piece), false);
    assert.ok(!(apres.reserves ?? []).some((x) => x.code === "nature_de_charge"));
    const l = (await natures("expert", piece)).lignes[0]!;
    assert.deepEqual([l.source, l.origine], ["personne", "cabinet"]);
    await s.fait("expert", "office.valider", piece, apres.empreinte);
    await assert.rejects(
      s.fait("expert", "charges.classer", piece, 1, "LOYER"),
      /refus\.charge\.deja_comptabilisee/,
    );
  });

  it("sans article lu, la nature se choisit pour toute la pièce", async () => {
    const piece = await facture([]);
    const r = await proposition(piece);
    assert.equal(compte(r), "");
    assert.equal(await aChoisirDansLaFile(piece), true);
    assert.deepEqual(r.reserves?.[0], {
      code: "nature_de_charge",
      raison: "sans_article",
      articles: [],
    });
    await assert.rejects(
      s.fait("expert", "charges.classer", piece, 7, "LOYER"),
      /refus\.charge\.ligne_inconnue/,
    );
    await s.fait("expert", "charges.classer", piece, 0, "LOYER");
    assert.equal(compte(await proposition(piece)), "613");
    assert.equal(await aChoisirDansLaFile(piece), false);
  });

  it("la société indique, le cabinet a le dernier mot, et un choix se défait", async () => {
    const piece = await facture(INCONNUE);
    await s.fait("amel", "charges.classer", piece, 1, "PUBLICITE");
    assert.equal((await natures("expert", piece)).lignes[0]!.origine, "societe");
    assert.equal(compte(await proposition(piece)), "623");

    // Défait : la nature est de nouveau à choisir.
    await s.fait("amel", "charges.classer", piece, 1, "NON_CLASSE");
    assert.equal((await natures("amel", piece)).lignes[0]!.source, "repli");
    assert.equal(compte(await proposition(piece)), "");

    await s.fait("expert", "charges.classer", piece, 1, "ENTRETIEN");
    await assert.rejects(
      s.fait("amel", "charges.classer", piece, 1, "PUBLICITE"),
      /refus\.charge\.classee_par_le_cabinet/,
    );
    assert.equal(compte(await proposition(piece)), "615");
  });

  it("un choix pour toute la pièce vaut partout, et ne passe pas par-dessus le cabinet", async () => {
    const piece = await facture(INCONNUE);
    const surLesCharges = async () => {
      const { rows } = await s.admin.query<{ famille: string; source: string }>(
        `select famille_code as famille, famille_source as source
           from public.piece_articles_v where piece_id = $1`,
        [piece],
      );
      return rows[0]!;
    };
    await s.fait("amel", "charges.classer", piece, 0, "PUBLICITE");
    assert.equal(compte(await proposition(piece)), "623");
    assert.deepEqual(await surLesCharges(), { famille: "PUBLICITE", source: "personne" });

    // Défait pour toute la pièce : l'article redevient à classer, des deux côtés.
    await s.fait("amel", "charges.classer", piece, 0, "NON_CLASSE");
    assert.equal(compte(await proposition(piece)), "");
    assert.equal((await surLesCharges()).famille, "NON_CLASSE");

    // Le cabinet a choisi un article : la société ne le contourne pas par toute la pièce.
    await s.fait("expert", "charges.classer", piece, 1, "ENTRETIEN");
    await assert.rejects(
      s.fait("amel", "charges.classer", piece, 0, "PUBLICITE"),
      /refus\.charge\.classee_par_le_cabinet/,
    );
    // Le cabinet défait son choix : la société peut de nouveau indiquer.
    await s.fait("expert", "charges.classer", piece, 1, "NON_CLASSE");
    await s.fait("amel", "charges.classer", piece, 0, "PUBLICITE");
    assert.equal(compte(await proposition(piece)), "623");
  });

  it("la société écrit ses mots : ils se gardent, le compte reste à choisir", async () => {
    const piece = await facture(INCONNUE);
    await s.fait("amel", "charges.classer", piece, 1, null, { libre: "  Loyer du   dépôt " });
    const l = (await natures("expert", piece)).lignes[0]!;
    assert.equal(l.libre, "Loyer du dépôt");
    assert.equal(
      l.proposees.some((p) => p.famille === "LOYER"),
      true,
      "ses mots aident à proposer",
    );
    assert.equal(compte(await proposition(piece)), "");
    await assert.rejects(
      s.fait("amel", "charges.classer", piece, 1, null, { libre: "x" }),
      /refus\.charge\.nature_illisible/,
    );
  });

  it("retenue pour le fournisseur, elle se propose la fois suivante, et se change", async () => {
    const premiere = await facture(INCONNUE);
    await s.fait("expert", "charges.classer", premiere, 1, "LOYER", { pourLeFournisseur: true });
    const suivante = await facture(INCONNUE);
    assert.equal((await natures("expert", suivante)).lignes[0]!.source, "habitude");
    assert.equal(compte(await proposition(suivante)), "613");
    await s.fait("expert", "charges.classer", suivante, 1, "HONORAIRES");
    assert.equal(compte(await proposition(suivante)), "622");
    // Pas retenue : la facture d'après garde l'habitude d'avant.
    assert.equal(compte(await proposition(await facture(INCONNUE))), "613");
  });

  it("retenue pour le fournisseur, elle vaut aussi pour une facture lue sans article", async () => {
    const premiere = await facture([]);
    await s.fait("expert", "charges.classer", premiere, 0, "ENTRETIEN", {
      pourLeFournisseur: true,
    });
    const suivante = await facture([]);
    assert.equal((await natures("expert", suivante)).lignes[0]!.source, "habitude");
    assert.equal(compte(await proposition(suivante)), "615");
    assert.equal(await aChoisirDansLaFile(suivante), false, "elle arrive prête à valider");
  });

  it("une personne étrangère au dossier ne choisit rien", async () => {
    const piece = await facture(INCONNUE);
    const autre = await monterUneSociete(`nature-autre-${Date.now()}`);
    try {
      await assert.rejects(
        autre.fait("expert", "charges.classer", piece, 1, "LOYER"),
        /refus\.introuvable\.piece/,
      );
      await assert.rejects(
        autre.fait("amel", "charges.naturesDeLAchat", piece, "fr"),
        /refus\.introuvable\.piece/,
      );
    } finally {
      await autre.fermer();
    }
  });

  it("la liste des charges garde un ordre fixe : une pièce après l'autre, dans l'ordre de ses lignes", async () => {
    const DEUX = [
      { designation: "Premier article", total_ht: "1000.000" },
      { designation: "Second article", total_ht: "234.560" },
    ];
    const pieces = [await facture(DEUX), await facture(DEUX), await facture(DEUX)];
    const lus = (
      (await s.fait("amel", "charges.articles", s.pme, "2020-01", "2030-12")) as Array<{
        pieceId: string;
        ordinal: number;
      }>
    ).filter((a) => pieces.includes(a.pieceId));
    // Du même jour, les pièces se départagent par leur identifiant : jamais au gré de la base.
    assert.deepEqual(
      lus.map((a) => [a.pieceId, a.ordinal]),
      [...pieces].sort().flatMap((id) => [
        [id, 1],
        [id, 2],
      ]),
    );
  });
});
