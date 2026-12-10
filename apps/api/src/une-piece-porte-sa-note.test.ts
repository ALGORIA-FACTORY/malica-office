/**
 * Une pièce porte la note courte de son auteur (décision du dirigeant, 9 décembre 2026).
 *
 * La note suit la pièce : privée, son auteur seul la lit ; dans la société, la société ; transmise,
 * le comptable aussi. Elle se fige dès que la pièce est transmise. Sa longueur maximale est le
 * réglage de la Tour, jamais un nombre du code. Chaque écriture se journalise, sans le texte.
 * Aucun client n'écrit la table : seule la porte `piece_note_ecrire`. Noms fictifs.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/une-piece-porte-sa-note.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { ar } from "@malica/socle/messages-ar";
import { en } from "@malica/socle/messages-en";
import { fr } from "@malica/socle/messages-fr";

import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import { fermerLePool, sousIdentite } from "./db.ts";
import { executerRpc } from "./rpc.ts";

type Note = { texte: string | null; modifiable: boolean; longueurMax: number };

describe("une pièce porte la note de son auteur", { skip: !BASE_CONFIGUREE }, () => {
  /** Amel, la propriétaire ; Bilel, dirigeant ; Sami, collaborateur ; Kamel, le comptable. */
  let s: SocieteDEssai;
  let amel = "";
  let bilel = "";
  let sami = "";
  let expert = "";

  const rpc = (qui: string, methode: string, ...args: unknown[]) =>
    sousIdentite(qui, (db) => executerRpc(db, { depot: "capture", methode, args }));
  const note = (qui: string, piece: string) => rpc(qui, "noteDeLaPiece", piece) as Promise<Note>;
  const piece = (qui: "amel" | "sami", vis: "personnel" | "entite") => s.deposer(qui, vis);
  /** Lue, puis transmise au comptable par sa propriétaire : par les vraies portes. */
  const transmettre = async (id: string) => {
    await s.lire("amel", id);
    await s.fait("amel", "collab.envoyer", id);
  };

  before(async () => {
    s = await monterUneSociete(`note-${Date.now()}`);
    [amel, bilel, sami, expert] = [
      s.gens.amel.id,
      s.gens.bilel.id,
      s.gens.sami.id,
      s.gens.expert.id,
    ];
  });

  after(async () => {
    try {
      await s?.fermer();
    } finally {
      await fermerLePool();
    }
  });

  it("sa longueur maximale est le réglage de la Tour", async () => {
    const id = await piece("amel", "personnel");
    const n = await note(amel, id);
    const { rows } = await s.admin.query<{ n: number }>(
      `select longueur_max as n from plateforme.reglages_note_de_piece
        order by decide_le desc, id desc limit 1`,
    );
    assert.equal(n.longueurMax, rows[0]!.n);
    assert.equal(n.texte, null);
    assert.equal(n.modifiable, true);
  });

  it("privée : son auteur l'écrit et la lit, personne d'autre ne la voit", async () => {
    const id = await piece("sami", "personnel");
    const r = (await rpc(sami, "ecrireLaNote", id, "  Payé en espèces  ")) as {
      texte: string;
    };
    assert.equal(r.texte, "Payé en espèces");
    assert.equal((await note(sami, id)).texte, "Payé en espèces");
    assert.equal(
      (await note(bilel, id)).texte,
      null,
      "le dirigeant ne lit pas le privé d'un autre",
    );
    await assert.rejects(rpc(bilel, "ecrireLaNote", id, "autre"), /refus\.introuvable\.piece/);
  });

  it("dans la société : la société la lit ; transmise, le comptable aussi, et elle se fige", async () => {
    const id = await piece("amel", "entite");
    await rpc(amel, "ecrireLaNote", id, "À rapprocher du devis de mars");
    assert.equal((await note(bilel, id)).texte, "À rapprocher du devis de mars");
    assert.equal(
      (await note(expert, id)).texte,
      null,
      "le comptable ne lit pas ce qui n'est pas parti",
    );
    await transmettre(id);
    const chezLeComptable = await note(expert, id);
    assert.equal(chezLeComptable.texte, "À rapprocher du devis de mars");
    assert.equal(chezLeComptable.modifiable, false);
    assert.equal((await note(amel, id)).modifiable, false, "figée pour son auteur aussi");
    await assert.rejects(rpc(amel, "ecrireLaNote", id, "changée"), /refus\.note\.figee/);
    await assert.rejects(rpc(amel, "ecrireLaNote", id, ""), /refus\.note\.figee/);
  });

  it("trop longue, elle est refusée ; vidée, elle s'efface", async () => {
    const id = await piece("amel", "entite");
    const { longueurMax } = await note(amel, id);
    await assert.rejects(
      rpc(amel, "ecrireLaNote", id, "x".repeat(longueurMax + 1)),
      /refus\.note\.trop_longue/,
    );
    await rpc(amel, "ecrireLaNote", id, "x".repeat(longueurMax));
    await rpc(amel, "ecrireLaNote", id, "   ");
    assert.equal((await note(amel, id)).texte, null);
  });

  it("chaque écriture se journalise, sans son texte", async () => {
    const id = await piece("amel", "entite");
    await rpc(amel, "ecrireLaNote", id, "Note secrète fictive");
    await rpc(amel, "ecrireLaNote", id, "");
    const { rows } = await s.admin.query<{ action: string; actor: string; payload: unknown }>(
      `select action, actor, payload from audit.event_log
        where object_table = 'pieces' and object_id = $1 and action like 'piece.note_%'
        order by at`,
      [id],
    );
    assert.deepEqual(
      rows.map((r) => r.action),
      ["piece.note_ecrite", "piece.note_effacee"],
    );
    assert.equal(rows[0]!.actor, amel);
    assert.ok(!JSON.stringify(rows).includes("secrète"), "le texte n'entre pas au journal");
  });

  it("aucun client n'écrit la table : seule la porte", async () => {
    const id = await piece("amel", "entite");
    await assert.rejects(
      sousIdentite(amel, (db) =>
        db.query(
          `insert into capture.notes_de_piece (piece_id, tenant_id, texte) values ($1, $2, 'x')`,
          [id, s.pme],
        ),
      ),
      /permission denied|droit|refus/i,
    );
  });

  it("ses refus se disent en fr, en et ar", () => {
    for (const cle of ["refus.note.figee", "refus.note.trop_longue"])
      for (const langue of [fr, en, ar] as Array<Record<string, string>>)
        assert.ok(langue[cle]?.trim(), cle);
  });
});
