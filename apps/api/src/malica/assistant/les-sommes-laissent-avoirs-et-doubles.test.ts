/**
 * Ce que « Parler à Malica » somme, sur la vraie base et sous l'identité de la personne : une
 * facture comptée une fois, son double, son avoir et son reçu joint dits mais hors des sommes.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "../../circuit-d-essai.ts";
import { fermerLePool, sousIdentite, sousIdentiteDuServeur } from "../../db.ts";
import { lireLaPieceDEssai } from "../../lecture-d-essai.ts";
import { executerRpc } from "../../rpc.ts";
import { creerAppelLocal } from "../appel-local.ts";
import { executerOutil } from "./outils.ts";

const JOUR = "2026-11-15";
const ECARTS =
  /1 avoir, ni compté ni retranché ici ; 1 en double ; 1 qui accompagne une autre pièce/;

describe(
  "les sommes de Malica laissent l'avoir, le double et le reçu",
  { skip: !BASE_CONFIGUREE },
  () => {
    let s: SocieteDEssai;
    const ids: Record<string, string> = {};

    async function lue(nom: string, ttc: string, kind = "facture_achat"): Promise<string> {
      const id = await s.deposer("amel", "entite");
      ids[nom] = id;
      await sousIdentiteDuServeur(s.gens.amel.id, (db) =>
        lireLaPieceDEssai(db, id, {
          document_kind: kind,
          issuer: "ALPHA",
          document_date: JOUR,
          currency: "TND",
          totals: { ttc, base_ht: ttc },
        }),
      );
      return id;
    }

    const sceller = (id: string, empreinte: string) =>
      sousIdentiteDuServeur(s.gens.amel.id, (db) =>
        db.query("select public.capture_sceller_empreinte($1, $2)", [id, empreinte.repeat(64)]),
      );

    async function dire(outil: string, entree: unknown): Promise<string> {
      const r = await executerOutil(
        {
          api: creerAppelLocal((t) => sousIdentite(s.gens.amel.id, t)),
          tenantId: s.pme,
          locale: "fr",
          organisation: { jurisdiction: "TN", currency: "TND", kind: "pme" },
          aujourdhui: "2026-11-30",
          conseil: () => Promise.reject(new Error("aucun conseil ici")),
          idProposition: () => "p",
        },
        outil,
        entree,
      );
      assert.ok(r.ok, r.ok ? "" : r.erreur);
      return r.ok ? r.sources[0]!.texte.replace(/\s/g, " ") : "";
    }

    before(async () => {
      s = await monterUneSociete(`sommes-de-malica-${Date.now()}`);
      await sceller(await lue("facture", "1190.000"), "a");
      await sceller(await lue("double", "1190.000"), "a");
      await s.fait(
        "amel",
        "capture.preciser",
        await lue("avoir", "119.000"),
        "document_kind",
        "avoir",
      );
      await s.admin.query("update capture.pieces set source_piece_id = $2 where id = $1", [
        await lue("recu", "1190.000"),
        ids["facture"],
      ]);
    });
    after(async () => {
      await s.fermer();
      await fermerLePool();
    });

    it("par fournisseur : la facture seule", async () => {
      const t = await dire("achats_par_fournisseur", { mois: "2026-11" });
      assert.match(t, /Total des achats comptés : 1 190,000 TND/);
      assert.match(t, /ALPHA : 1 190,000 TND \(1 pièce\)/);
      assert.match(t, ECARTS);
    });

    it("le double d'une pièce rangée en personnel est la seule comptée", async () => {
      const prive = await s.deposer("amel", "personnel");
      await sceller(prive, "b");
      await sceller(await lue("copie", "250.000"), "b");
      await sceller(await lue("recopie", "250.000"), "b");
      try {
        const t = await dire("achats_par_fournisseur", { mois: "2026-11" });
        assert.match(t, /Total des achats comptés : 1 440,000 TND/);
        assert.match(t, /2 en double/);
      } finally {
        await s.admin.query("update capture.pieces set archivee_le = now() where id = $1", [
          ids["copie"],
        ]);
        delete ids["copie"];
        await s.admin.query("update capture.pieces set archivee_le = now() where id = $1", [
          ids["recopie"],
        ]);
        delete ids["recopie"];
      }
    });

    it("par mois : la facture seule", async () => {
      const t = await dire("evolution_mensuelle", { mois: 3 });
      assert.match(t, /Total des achats : 1 190,000 TND/);
      assert.match(t, ECARTS);
    });

    it("la base dit avoir et double comme la lecture des règlements, et rien à qui ne voit pas la société", async () => {
      const lire = (methode: string, args: unknown[], qui = s.gens.amel.id) =>
        sousIdentiteDuServeur(qui, (db) =>
          executerRpc(db, { depot: "capture", methode, args }, "serveur"),
        ) as Promise<Array<{ id?: string; pieceId?: string; avoir: boolean; doublon: boolean }>>;
      const parId = (l: Array<{ id: string; avoir: boolean; doublon: boolean }>) =>
        l
          .map(({ id, avoir, doublon }) => ({ id, avoir, doublon }))
          .sort((a, b) => a.id.localeCompare(b.id));
      const hors = await lire("piecesHorsDesSommes", [[s.pme]]);
      const regles = await lire("reglementsDesFactures", [s.pme, Object.values(ids)]);
      assert.deepEqual(
        parId(hors.map((h) => ({ ...h, id: h.id! }))),
        parId(regles.filter((r) => r.avoir || r.doublon).map((r) => ({ ...r, id: r.pieceId! }))),
      );
      assert.equal(hors.length, 2);

      const autre = await monterUneSociete(`sommes-ailleurs-${Date.now()}`);
      try {
        assert.deepEqual(await lire("piecesHorsDesSommes", [[s.pme]], autre.gens.amel.id), []);
      } finally {
        await autre.fermer();
      }
    });
  },
);
