/**
 * Qui fait un geste ne reçoit pas le courriel qui l'annonce ; et un envoi de plusieurs pièces
 * n'écrit pas plusieurs fois la même chose à la même personne.
 *
 * Tout passe par les vraies portes, sous l'identité de chacun (`circuit-d-essai.ts`) ; ce qui est
 * jugé est ce que le moteur a décidé d'envoyer (`notif.envois`, canal « email »), rien ne part.
 *
 *   node --experimental-strip-types --test src/un-geste-ne-s-annonce-pas-a-son-auteur.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import { fermerLePool, sousIdentiteDuServeur } from "./db.ts";
import { lireLaPieceDEssai } from "./lecture-d-essai.ts";

describe("les courriels d'un geste", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;

  before(async () => {
    s = await monterUneSociete(`geste-${Date.now()}`);
  });

  after(async () => {
    try {
      await s?.fermer();
    } finally {
      await fermerLePool();
    }
  });

  /** Une facture d'achat lue, avec son numéro et son fournisseur, prête à partir. */
  const pieceLue = async (rang: number) => {
    const id = await s.deposer("amel", "entite");
    await sousIdentiteDuServeur(s.gens.amel.id, (db) =>
      lireLaPieceDEssai(db, id, {
        document_kind: "facture_achat",
        references: { invoice_no: `F-ESSAI-${rang}` },
        issuer: { name: `Fournisseur d'essai ${rang}` },
      }),
    );
    return id;
  };

  /** Les courriels décidés pour ces pièces, sous ces genres : qui les reçoit, et ce qu'ils disent. */
  const courriels = async (genres: string[], pieces: string[]) =>
    (
      await s.admin.query<{ qui: string; texte: string }>(
        `select destinataire as qui, titre_rendu || ' | ' || corps_rendu as texte
           from notif.envois
          where canal = 'email' and code = any($1::text[]) and decision = 'a_remettre' and tenant_id = $2
            and cree_le >= (select min(created_at) from capture.pieces where id = any($3::uuid[]))`,
        [genres, s.pme, pieces],
      )
    ).rows;

  it("le cabinet retourne une pièce : la société est prévenue, l'expert qui l'a retournée ne l'est pas", async () => {
    const id = await pieceLue(1);
    await s.fait("amel", "collab.envoyer", id);
    await s.fait("expert", "supervision.retourner", {
      pieceId: id,
      motifId: Object.values(s.motifs)[0]!,
      note: "Il manque la seconde page.",
    });
    const recus = await courriels(["piece.retournee"], [id]);
    assert.ok(
      recus.some((c) => c.qui === s.gens.amel.id),
      "la société reçoit son courriel",
    );
    assert.deepEqual(
      recus.filter((c) => c.qui === s.gens.expert.id).map((c) => c.texte),
      [],
      "l'auteur du retour n'a rien à apprendre de son propre geste",
    );
  });

  it("quatre pièces envoyées d'un geste : l'expert ne reçoit pas deux fois le même courriel", async () => {
    const pieces: string[] = [];
    for (const rang of [11, 12, 13, 14]) pieces.push(await pieceLue(rang));
    const { transmises } = (await s.fait("amel", "collab.transmettreLesPieces", pieces)) as {
      transmises: number;
    };
    assert.equal(transmises, 4);
    const textes = (await courriels(["piece.partagee", "piece.partagees"], pieces))
      .filter((c) => c.qui === s.gens.expert.id)
      .map((c) => c.texte);
    assert.ok(textes.length > 0, "l'expert est prévenu");
    assert.equal(
      textes.length,
      new Set(textes).size,
      `${textes.length} courriels, et le même texte : « ${textes[0]} »`,
    );
    assert.equal(textes.length, 1, "un geste, un courriel");
    const societe = await s.admin.query<{ name: string }>(
      "select name from identity.organizations where id = $1",
      [s.pme],
    );
    assert.ok(textes[0]!.includes(societe.rows[0]!.name), "le courriel dit la société");
    assert.match(textes[0]!, /4 pièces/, "et le nombre de pièces");
    const lignes = await s.admin.query<{ n: number }>(
      `select count(*)::int as n from notif.envois
        where canal = 'app' and code = 'piece.partagee' and destinataire = $1
          and donnees ->> 'piece_id' = any($2::text[])`,
      [s.gens.expert.id, pieces],
    );
    assert.equal(lignes.rows[0]!.n, 4, "le centre garde une ligne par pièce");
  });

  it("une seule pièce envoyée par la liste : le courriel ordinaire, avec son numéro", async () => {
    const id = await pieceLue(21);
    await s.fait("amel", "collab.transmettreLesPieces", [id]);
    const { rows } = await s.admin.query<{ numero: string | null }>(
      `select donnees ->> 'piece_numero' as numero from notif.envois
        where canal = 'email' and code = 'piece.partagee' and destinataire = $1
          and donnees ->> 'piece_id' = $2`,
      [s.gens.expert.id, id],
    );
    assert.deepEqual(rows, [{ numero: "F-ESSAI-21" }]);
  });
});
