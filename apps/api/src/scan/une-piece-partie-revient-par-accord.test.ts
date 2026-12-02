/**
 * Une pièce partie ne revient que par accord du cabinet.
 *
 * ================================================================= POURQUOI
 *
 * 10 octobre 2026 : j'ai livré un rappel UNILATÉRAL, pour sortir d'un état
 * qu'on n'avait pas choisi. 11 octobre, le commanditaire : « le rappel de la
 * pièce doit être approuvé par le cabinet ».
 *
 * Il a raison, et j'avais corrigé un défaut par un autre. Le cabinet travaille
 * sur ce qu'il a reçu ; une pièce qui disparaît de sa file sans un mot est
 * pire que l'état bloqué qu'on voulait défaire.
 *
 * Et le même jour, la règle générale : « il faut toujours prévoir une action
 * de retour ; la SEULE qui demande l'autorisation du cabinet est celle d'une
 * pièce transmise ». Ces épreuves tiennent les deux faces de cette règle.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { creerCompte, type Utilisateur } from "../auth.ts";
import { fermerLePool, sousIdentite, sousIdentiteDuServeur } from "../db.ts";
import { executerRpc } from "../rpc.ts";

import { lireLaPieceDEssai } from "../lecture-d-essai.ts";
import { matriculeDEssai } from "../matricule-d-essai.ts";
const BASE_CONFIGUREE = Boolean(process.env["DATABASE_URL"] && process.env["JWT_SECRET"]);

describe("le retour d'une pièce", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `retour-${Date.now()}`;
  let u: Utilisateur;
  let org = "";
  // Le cabinet sous mandat actif : seul lui tranche une demande sur une pièce transmise.
  let expert: Utilisateur;
  let cabinet = "";

  const rpc = (depot: string, methode: string, ...args: unknown[]) =>
    sousIdentite(u.id, (db) => executerRpc(db, { depot, methode, args }));
  const rpcCab = (depot: string, methode: string, ...args: unknown[]) =>
    sousIdentite(expert.id, (db) => executerRpc(db, { depot, methode, args }));

  const admin = async <T>(f: (p: pg.Pool) => Promise<T>) => {
    const p = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });
    try {
      return await f(p);
    } finally {
      await p.end();
    }
  };

  /** Une pièce déposée, chez le dirigeant seul. */
  async function piece(cle: string) {
    const p = (await rpc("capture", "enregistrer", {
      tenantId: org,
      source: "photo",
      vis: "personnel",
      idempotencyKey: `${marque}-${cle}`,
      contentType: "image/jpeg",
      pageCount: 1,
    })) as { id: string };
    return p.id;
  }

  /** Transmet la pièce au cabinet, lue d'abord : une pièce non lue ne part pas (3 novembre 2026). */
  async function transmettre(id: string) {
    await sousIdentiteDuServeur(u.id, (db) => lireLaPieceDEssai(db, id));
    await rpc("collab", "setPieceVis", id, "partage");
  }

  const visDe = (id: string) =>
    admin(async (p) => {
      const { rows } = await p.query<{ vis: string; transmise_le: Date | null }>(
        `select vis, transmise_le from capture.pieces where id = $1`,
        [id],
      );
      return rows[0]!;
    });

  const faits = (id: string) =>
    admin(async (p) => {
      const { rows } = await p.query<{ fait: string; note: string | null }>(
        `select fait, note from collab.demandes_sur_piece
          where piece_id = $1 order by created_at`,
        [id],
      );
      return rows;
    });

  before(async () => {
    const c = await creerCompte(`${marque}@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(c);
    u = c;
    org = await sousIdentite(u.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('pme', 'ALGORIA FACTORY SUARL', 'autonome',
                                           '${matriculeDEssai("A", "M")}', 'TN', 'TND') as id`,
      );
      return rows[0]!.id;
    });
    const e = await creerCompte(`${marque}-cab@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(e);
    expert = e;
    cabinet = await sousIdentite(expert.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('cabinet', 'AUDICORP', 'autonome',
                                           '${matriculeDEssai("B", "C")}', 'TN', 'TND') as id`,
      );
      return rows[0]!.id;
    });
    await admin((p) =>
      p.query(
        `insert into identity.engagements (cabinet_org_id, pme_org_id, status, starts_on)
         values ($1, $2, 'actif', current_date - 1)`,
        [cabinet, org],
      ),
    );
  });

  after(async () => {
    await admin((p) =>
      p.query(
        `update identity.organizations set archived_at = now(),
                archived_reason = 'fixture de test automatisé' where id = any($1)`,
        [[org, cabinet]],
      ),
    );
    await fermerLePool();
  });

  /*
   * ============================= LE SENS LIBRE : DU COFFRE VERS LE CABINET
   *
   * L'exemple du commanditaire : « j'ai classé dans mon coffre, j'aurai
   * toujours la possibilité de transmettre au cabinet ». Ce sens-là ne
   * demande rien à personne, et il ne doit jamais se fermer.
   */
  it("du coffre vers le cabinet : libre, et autant de fois qu'on veut", async () => {
    const id = await piece("libre");
    assert.equal((await visDe(id)).vis, "personnel", "une pièce naît chez son dirigeant");

    await transmettre(id);
    const apres = await visDe(id);
    assert.equal(apres.vis, "partage");
    assert.ok(apres.transmise_le, "l'envoi se date, sinon aucune TVA ne peut être rangée");
  });

  it("une pièce gardée au coffre se reprend sans rien demander", async () => {
    // Elle n'est jamais partie : il n'y a personne à qui demander, et exiger
    // un accord inexistant enfermerait le dirigeant chez lui.
    const id = await piece("jamais-partie");
    await assert.rejects(
      () => rpc("collab", "demanderSurPiece", id, "rappel"),
      /refus\.piece\.non_partagee$/,
    );
  });

  /*
   * ======================= LE SENS QUI DEMANDE : DU CABINET VERS LE COFFRE
   */
  it("une pièce transmise ne revient PAS d'elle-même", async () => {
    const id = await piece("demande");
    await transmettre(id);

    const r = (await rpc("collab", "demanderSurPiece", id, "rappel")) as {
      dejaDemandee: boolean;
    };
    assert.equal(r.dejaDemandee, false);
    assert.equal(
      (await visDe(id)).vis,
      "partage",
      "demander n'est pas obtenir : la pièce reste chez le cabinet",
    );
    assert.deepEqual(
      (await faits(id)).map((f) => f.fait),
      ["demandee"],
    );
  });

  it("deux fois la même demande ne fait pas deux lignes dans la file du cabinet", async () => {
    const id = await piece("doublon");
    await transmettre(id);
    await rpc("collab", "demanderSurPiece", id, "rappel");
    const r = (await rpc("collab", "demanderSurPiece", id, "rappel")) as {
      dejaDemandee: boolean;
    };
    assert.equal(r.dejaDemandee, true);
    assert.equal((await faits(id)).length, 1);
  });

  it("l'accord REND la pièce, dans le même geste", async () => {
    // Deux gestes séparés laisseraient une demande accordée sans effet, et
    // personne ne saurait laquelle des deux vérités croire.
    const id = await piece("accord");
    await transmettre(id);
    await rpc("collab", "demanderSurPiece", id, "rappel");
    await rpcCab("collab", "repondreSurPiece", id, "rappel", true, null);

    const apres = await visDe(id);
    // À la société, jamais à un espace privé (« Malica sans blocage »).
    assert.equal(apres.vis, "entite", "accorder un rappel rend la pièce");
    assert.equal(
      apres.transmise_le,
      null,
      "une pièce revenue n'est transmise nulle part : la laisser datée la compterait dans une déclaration qu'elle n'a pas rejointe",
    );
    assert.deepEqual(
      (await faits(id)).map((f) => f.fait),
      ["demandee", "accordee"],
    );
  });

  it("le refus laisse la pièce au cabinet, et EXIGE son motif", async () => {
    const id = await piece("refus");
    await transmettre(id);
    await rpc("collab", "demanderSurPiece", id, "rappel");

    await assert.rejects(
      () => rpcCab("collab", "repondreSurPiece", id, "rappel", false, null),
      /refus\.piece\.motif_requis/,
      "un refus sans motif n'apprend rien, et la question reviendra la semaine suivante",
    );

    await rpcCab("collab", "repondreSurPiece", id, "rappel", false, "Déjà porté à la déclaration.");
    assert.equal((await visDe(id)).vis, "partage", "un refus ne bouge pas la pièce");
    const h = await faits(id);
    assert.equal(h[h.length - 1]!.fait, "refusee");
    assert.match(h[h.length - 1]!.note!, /déclaration/);
  });

  it("le motif se nettoie et se borne, et l'écran lit la limite de la base", async () => {
    // Audit du 10 novembre 2026 : 100 000 caractères étaient acceptés et
    // recopiés dans les notifications, que R7 interdit d'effacer.
    const max = await admin(async (p) => {
      const { rows } = await p.query<{ n: number }>(`select app.motif_longueur_max() as n`);
      return rows[0]!.n;
    });
    assert.equal(
      await rpc("collab", "limiteDuMotif"),
      max,
      "l'écran lit la valeur de la base : aucune copie ne vit dans le code",
    );

    const id = await piece("motif");
    await transmettre(id);
    await rpc("collab", "demanderSurPiece", id, "rappel");

    await assert.rejects(
      () => rpcCab("collab", "repondreSurPiece", id, "rappel", false, "x".repeat(max + 1)),
      /refus\.piece\.motif_trop_long/,
    );
    await assert.rejects(
      () => rpcCab("collab", "repondreSurPiece", id, "rappel", false, "   "),
      /refus\.piece\.motif_requis/,
    );
    assert.deepEqual(
      (await faits(id)).map((f) => f.fait),
      ["demandee"],
      "un refus invalide n'inscrit rien : la demande attend toujours",
    );

    await rpcCab("collab", "repondreSurPiece", id, "rappel", false, "  Déjà porté.  ");
    const h = await faits(id);
    assert.equal(h[h.length - 1]!.note, "Déjà porté.", "le motif est gardé sans ses espaces");

    // Exactement la limite passe ; une demande nouvelle reste permise après un refus.
    await rpc("collab", "demanderSurPiece", id, "rappel");
    await rpcCab("collab", "repondreSurPiece", id, "rappel", false, "x".repeat(max));
    assert.equal((await faits(id)).at(-1)!.note!.length, max);

    // Un accord n'a pas besoin de motif : un motif d'espaces devient aucun motif.
    await rpc("collab", "demanderSurPiece", id, "rappel");
    await rpcCab("collab", "repondreSurPiece", id, "rappel", true, "   ");
    const fin = (await faits(id)).at(-1)!;
    assert.deepEqual({ fait: fin.fait, note: fin.note }, { fait: "accordee", note: null });
  });

  it("le droit de trancher se juge avant le motif", async () => {
    // Qui n'a pas à trancher apprend qu'il ne tranche pas — et rien sur la
    // forme du motif. Le motif ne se juge qu'une fois le droit établi.
    const max = (await rpc("collab", "limiteDuMotif")) as number;
    const id = await piece("droit-avant-motif");
    await transmettre(id);

    // Aucune demande n'attend : c'est ce que le cabinet lit, motif fautif ou non.
    for (const motif of [null, "   ", "\n\t", "x".repeat(max + 1)]) {
      await assert.rejects(
        () => rpcCab("collab", "repondreSurPiece", id, "rappel", false, motif),
        /refus\.piece\.aucune_demande/,
      );
    }

    // La demande est faite AU CABINET : la société ne la tranche pas elle-même.
    await rpc("collab", "demanderSurPiece", id, "rappel");
    for (const motif of [null, "   ", "\n\t", "x".repeat(max + 1)]) {
      await assert.rejects(
        () => rpc("collab", "repondreSurPiece", id, "rappel", false, motif),
        /refus\.reserve\.cabinet_mandate/,
      );
    }
    assert.deepEqual(
      (await faits(id)).map((f) => f.fait),
      ["demandee"],
      "rien n'est inscrit : la demande attend toujours le cabinet",
    );
  });

  it("LA BASE refuse le retrait unilatéral, pas seulement l'écran", async () => {
    /*
     * Le point faible, trouvé le 11 octobre en inventoriant les actions sans
     * retour : jusque-là, `capture_piece_set_vis` n'interdisait le retour
     * que pour les pièces comptabilisées. Une pièce transmise mais non
     * comptabilisée pouvait être retirée du champ du cabinet sans accord —
     * et la règle ne tenait que par le filtre d'affichage du coffre.
     *
     * Un onglet « tout voir », un filtre modifié, un appel direct : elle
     * tombait. Ce que seul l'écran tient n'est pas tenu.
     */
    const id = await piece("garde-base");
    await transmettre(id);
    await assert.rejects(
      () => rpc("collab", "setPieceVis", id, "personnel"),
      /refus\.piece\.transmise_au_cabinet$/,
      "le Socle doit refuser, même si aucun écran ne propose le geste",
    );
    assert.equal((await visDe(id)).vis, "partage");
  });

  it("répondre à une demande qui n'existe pas est refusé", async () => {
    const id = await piece("sans-demande");
    await transmettre(id);
    await assert.rejects(
      () => rpcCab("collab", "repondreSurPiece", id, "rappel", true, null),
      /refus\.piece\.aucune_demande$/,
    );
  });

  it("et après un refus, on peut redemander : rien ne se ferme", async () => {
    /*
     * La règle générale du 11 octobre : « il faut TOUJOURS prévoir une action
     * de retour ». Un refus qui fermerait la porte pour de bon enfermerait le
     * dirigeant — la situation peut changer, et la demande doit pouvoir
     * revenir.
     */
    const id = await piece("redemande");
    await transmettre(id);
    await rpc("collab", "demanderSurPiece", id, "rappel");
    await rpcCab("collab", "repondreSurPiece", id, "rappel", false, "Pas maintenant.");

    const r = (await rpc("collab", "demanderSurPiece", id, "rappel")) as {
      dejaDemandee: boolean;
    };
    assert.equal(r.dejaDemandee, false, "après un refus, la demande peut revenir");
    assert.deepEqual(
      (await faits(id)).map((f) => f.fait),
      ["demandee", "refusee", "demandee"],
      "R7 : chaque fait s'ajoute, aucun n'est réécrit",
    );
  });
  /*
   * ================================================== NUL NE TRANCHE SA DEMANDE
   *
   * « Le comptable sera notifié et c'est à lui d'accepter ou décliner. » Un
   * accord que le demandeur se donne à lui-même vide le mécanisme : la
   * dérivation de l'accord protège une porte dont il tiendrait la clé. La base
   * refuse, par la politique d'écriture ET par la fonction.
   */
  for (const objet of ["rappel", "suppression"] as const) {
    it(`le dirigeant qui tranche sa propre demande de ${objet} est refusé`, async () => {
      const id = await piece(`auto-${objet}`);
      await transmettre(id);
      // Une suppression dit pourquoi ; un rappel n'y est pas tenu (LEC-15).
      await rpc("collab", "demanderSurPiece", id, objet, "Pièce en double.");

      await assert.rejects(
        () => rpc("collab", "repondreSurPiece", id, objet, true, null),
        (e: { code?: string }) => e.code === "42501",
        "la fonction refuse clairement",
      );
      await assert.rejects(
        () => rpc("collab", "repondreSurPiece", id, objet, false, "Je me refuse."),
        (e: { code?: string }) => e.code === "42501",
        "et un refus n'est pas plus à lui qu'un accord",
      );
      assert.deepEqual(
        (await faits(id)).map((f) => f.fait),
        ["demandee"],
      );
      assert.equal((await visDe(id)).vis, "partage");
    });
  }

  it("la politique d'écriture refuse au membre du dossier d'inscrire un fait qui tranche", async () => {
    const id = await piece("insertion-directe");
    await transmettre(id);
    await rpc("collab", "demanderSurPiece", id, "suppression", "Pièce en double.");
    for (const fait of ["accordee", "refusee"]) {
      await assert.rejects(
        sousIdentite(u.id, (db) =>
          db.query(
            `insert into collab.demandes_sur_piece (tenant_id, piece_id, objet, fait, note, auteur)
             values ($1, $2, 'suppression', $3, 'forge', $4)`,
            [org, id, fait, u.id],
          ),
        ),
        (e: { code?: string }) => e.code === "42501",
        `le fait « ${fait} » écrit en direct par le dirigeant`,
      );
    }
    assert.deepEqual(
      (await faits(id)).map((f) => f.fait),
      ["demandee"],
    );
    // Et le cabinet, lui, ne peut pas se faire passer pour la PME : il ne demande pas.
    await assert.rejects(
      sousIdentite(expert.id, (db) =>
        db.query(
          `insert into collab.demandes_sur_piece (tenant_id, piece_id, objet, fait, auteur)
           values ($1, $2, 'rappel', 'demandee', $3)`,
          [org, id, expert.id],
        ),
      ),
      (e: { code?: string }) => e.code === "42501",
    );
  });

  it("un cabinet dont le mandat n'est que proposé ne tranche pas", async () => {
    const autre = await creerCompte(`${marque}-propose@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(autre);
    const cabinetPropose = await sousIdentite(autre.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('cabinet', 'CABINET EN ATTENTE', 'autonome',
                                           '${matriculeDEssai("B", "C")}', 'TN', 'TND') as id`,
      );
      return rows[0]!.id;
    });
    await admin((p) =>
      p.query(
        `insert into identity.engagements (cabinet_org_id, pme_org_id, status, starts_on)
         values ($1, $2, 'propose', current_date - 1)`,
        [cabinetPropose, org],
      ),
    );
    const id = await piece("mandat-propose");
    await transmettre(id);
    await rpc("collab", "demanderSurPiece", id, "rappel");
    await assert.rejects(
      sousIdentite(autre.id, (db) =>
        executerRpc(db, {
          depot: "collab",
          methode: "repondreSurPiece",
          args: [id, "rappel", true, null],
        }),
      ),
      (e: { code?: string }) => e.code === "42501",
    );
    await admin((p) =>
      p.query(
        `update identity.organizations set archived_at = now(),
                archived_reason = 'fixture de test automatisé' where id = $1`,
        [cabinetPropose],
      ),
    );
  });

  it("le cabinet sous mandat accorde la suppression : la pièce disparaît, la trace reste", async () => {
    const id = await piece("accord-cabinet-suppression");
    await transmettre(id);
    await rpc("collab", "demanderSurPiece", id, "suppression", "Pièce en double.");
    await rpcCab("collab", "repondreSurPiece", id, "suppression", true, null);
    const reste = await admin(
      async (p) => (await p.query("select 1 from capture.pieces where id = $1", [id])).rows.length,
    );
    assert.equal(reste, 0);
    const trace = await admin(
      async (p) =>
        (
          await p.query(
            `select 1 from audit.event_log
            where object_id = $1 and action = 'piece.supprimee'`,
            [id],
          )
        ).rows.length,
    );
    assert.equal(trace, 1);
  });

  it("une pièce personnelle n'est visible d'aucun cabinet, et se supprime seule, sans accord", async () => {
    const id = await piece("privee");
    const vue = await sousIdentite(expert.id, async (db) => {
      const { rows } = await db.query("select 1 from pieces_v where id = $1", [id]);
      return rows.length;
    });
    assert.equal(vue, 0, "le cabinet ne voit pas une pièce personnelle");
    await assert.rejects(
      () => rpcCab("collab", "repondreSurPiece", id, "suppression", true, null),
      (e: { code?: string }) => e.code === "42501" || e.code === "23514",
    );
    // Son auteur la supprime comme avant : aucun accord n'est requis ni possible.
    assert.equal(await rpc("capture", "supprimer", id, false), true);
  });
});
