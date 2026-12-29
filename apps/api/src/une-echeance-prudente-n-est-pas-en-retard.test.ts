/**
 * Une échéance datée par prudence n'est pas en retard tant que la date fixe n'est pas passée : le
 * calendrier, le geste qui la rouvre et « Parler à Malica » lisent la même date.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/une-echeance-prudente-n-est-pas-en-retard.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { Echeance } from "@malica/socle/ports/repositories";

import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import { fermerLePool, sousIdentite } from "./db.ts";
import { creerAppelLocal } from "./malica/appel-local.ts";
import { executerOutil } from "./malica/assistant/outils.ts";

const dansJours = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const AUJOURDHUI = dansJours(0);

describe("une échéance prudente", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  /** Deux dates passées : la première attend encore sa date fixe, la seconde n'en a pas. */
  let prudente: string;
  let passee: string;

  const inscrire = async (periode: string, retardDes: string | null) => {
    const { rows } = await s.admin.query<{ id: string }>(
      `insert into schedule.echeances (tenant_id, kind, label, period, due_date, pack_version_id,
                                       date_legale, retard_des, status)
       values ($1, 'IRPP_NONCAL', 'Revenus', $2, $3, $4, $3, $5, $6) returning id`,
      [s.pme, periode, dansJours(-5), s.pack, retardDes, retardDes ? "a_venir" : "en_retard"],
    );
    return rows[0]!.id;
  };
  const demander = async (outil: string, comptabilite: boolean) => {
    const r = await executerOutil(
      {
        api: creerAppelLocal((t) => sousIdentite(s.gens.expert.id, t)),
        tenantId: comptabilite ? s.cabinet : s.pme,
        locale: "fr",
        organisation: {
          jurisdiction: "TN",
          currency: "TND",
          kind: comptabilite ? "cabinet" : "pme",
        },
        aujourdhui: AUJOURDHUI,
        conseil: async () => {
          throw new Error("le conseil ne devait pas être appelé");
        },
        idProposition: () => "00000000-0000-4000-8000-0000000000aa",
      },
      outil,
      {},
    );
    assert.ok(r.ok);
    return r;
  };

  before(async () => {
    s = await monterUneSociete(`prudente-${Date.now()}`);
    await s.admin.query(`delete from schedule.echeances where tenant_id = $1`, [s.pme]);
    prudente = await inscrire("2024", dansJours(20));
    passee = await inscrire("2025", null);
  });
  after(async () => {
    await s?.fermer();
    await fermerLePool();
  });

  it("le calendrier dit jusqu'à quel jour elle n'est pas en retard", async () => {
    const lues = (await s.fait("expert", "collab.echeances", [s.pme], "fr")) as Echeance[];
    assert.deepEqual(
      [prudente, passee].map((id) => lues.find((e) => e.id === id)?.enRetardApres),
      [dansJours(20), dansJours(-5)],
    );
  });

  it("rouverte, elle est à venir ; celle dont la date est passée est en retard", async () => {
    for (const [id, attendu] of [
      [prudente, "a_venir"],
      [passee, "en_retard"],
    ] as const) {
      await s.admin.query(`update schedule.echeances set status = 'fait' where id = $1`, [id]);
      assert.deepEqual(await s.fait("expert", "collab.marquerEcheance", id, false), {
        status: attendu,
      });
    }
  });

  it("Malica ne compte qu'un retard, pour le dossier et pour tous les clients", async () => {
    const dossier = await demander("echeances_fiscales", false);
    assert.match(dossier.sources[0]!.texte, /En retard : 1\. À venir : 1\./u);
    assert.equal(dossier.sources[0]!.texte.match(/EN RETARD/gu)?.length, 1);
    const bloc = dossier.visuels?.[0]?.bloc;
    assert.ok(bloc?.type === "tableau");
    assert.equal(new Set(bloc.lignes.map((l) => l["etat"])).size, 2, "un retard, une à faire");
    const clients = await demander("echeances_des_clients", true);
    assert.match(clients.sources[0]!.texte, /En retard : 1, chez 1 client/u);
    assert.match(clients.sources[0]!.texte, /À déposer d'ici le [^:]+ : 1\./u);
  });
});
