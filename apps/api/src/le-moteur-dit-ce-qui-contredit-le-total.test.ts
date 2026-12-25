/**
 * Une pièce qui se contredit le dit à la comptabilité, de la page à la proposition.
 *
 * Le moteur voyait « Net à payer 126,500 » sous « Total TTC 119,000 », et l'écriture se proposait à
 * 119,000 sans un mot (25 décembre 2026). La pièce passe ici par la vraie chaîne : dépôt, lecture du
 * PDF, moteur, jugement. Seule la désignation par l'IA est simulée. Une réserve reste une réserve :
 * l'écriture se propose toujours, et la personne qui donne le montant contredit la fait taire.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/le-moteur-dit-ce-qui-contredit-le-total.test.ts
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { creerCompte, emettreJeton, type Utilisateur } from "./auth.ts";
import { fermerLePool, sousIdentite } from "./db.ts";
import { creerAppelLocal } from "./malica/appel-local.ts";
import { pdfDEssai } from "./malica/lecture/pdf-d-essai.ts";
import { readPieceFlow } from "./malica/lecture/read-flow.ts";
import { runVisionRead } from "./malica/lecture/vision.ts";
import { matriculeDEssai } from "./matricule-d-essai.ts";
import { executerRpc } from "./rpc.ts";
import { JOUR_D_ESSAI } from "./scan/lecture-d-essai.ts";

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["JWT_SECRET"] && process.env["DATABASE_URL_ADMIN"],
);

/** Un texte posé sur la page : abscisse, ordonnée depuis le haut, texte. */
type Pose = readonly [number, number, string];

const tableau = (montant: string): Pose[] => [
  [30, 130, "Designation"],
  [200, 130, "Quantite"],
  [260, 130, "PU HT"],
  [330, 130, "Montant HT"],
  [30, 146, "Papier A4"],
  [215, 146, "1"],
  [260, 146, montant],
  [340, 146, montant],
];
const pied = (...rangees: Array<[string, string]>): Pose[] =>
  rangees.flatMap(([libelle, montant], i): Pose[] => [
    [210, 300 + 16 * i, libelle],
    [340, 300 + 16 * i, montant],
  ]);

describe("le moteur dit ce qui contredit le total", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `contredit-${Date.now()}`;
  const mfClient = matriculeDEssai("A", "M");
  const mfFournisseur = matriculeDEssai("A", "M");
  const [annee, mois, jour] = JOUR_D_ESSAI.split("-");
  const datee = `${jour}/${mois}/${annee}`;
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"], max: 2 });
  let personne: Utilisateur;
  let societe = "";
  let racine = "";
  let base = "";
  let arreter = async () => {};
  let n = 0;

  before(async () => {
    personne = (await creerCompte(`${marque}@essai.local`, "MotDePasseTresLong2026!"))!;
    societe = await sousIdentite(
      personne.id,
      async (db) =>
        (
          await db.query<{ id: string }>(
            `select public.create_organization('pme', $1, 'autonome', $2, 'TN', 'TND') as id`,
            [`PME ${marque}`, mfClient],
          )
        ).rows[0]!.id,
    );
    racine = await mkdtemp(join(tmpdir(), "malica-contredit-"));
    process.env["STOCKAGE_RACINE"] = racine;
    const { app } = await import("./app.ts");
    const serveur = app.listen(0);
    await new Promise((fait) => serveur.once("listening", fait));
    base = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
    arreter = () => new Promise<void>((fait) => serveur.close(() => fait()));
  });

  after(async () => {
    try {
      await admin.query(
        `update identity.organizations
            set archived_at = now(), archived_reason = 'fixture de test automatisé'
          where id = $1 and archived_at is null`,
        [societe],
      );
      await arreter();
      await rm(racine, { recursive: true, force: true });
    } finally {
      await admin.end();
      await fermerLePool();
    }
  });

  /** L'IA simulée : elle montre les jetons qui suivent un libellé, comme la vraie, sans rien écrire. */
  const designer = (invite: { user: string }) => {
    const jetons = [...invite.user.matchAll(/^(\d+)\.(\d+)\t(.*)$/gm)].map((m) => ({
      page: Number(m[1]),
      ordinal: Number(m[2]),
      texte: m[3]!.split("\t").pop()!,
    }));
    const mot = (re: RegExp) => {
      const j = jetons.find((x) => re.test(x.texte));
      return j ? { page: j.page, ordinal: j.ordinal } : null;
    };
    const montantApres = (re: RegExp) => {
      const i = jetons.findIndex(
        (j, k) =>
          /^\d+,\d{3}$/.test(j.texte) &&
          re.test(
            jetons
              .slice(Math.max(0, k - 4), k)
              .map((x) => x.texte)
              .join(" "),
          ),
      );
      return i < 0 ? null : { page: jetons[i]!.page, ordinal: jetons[i]!.ordinal };
    };
    const ht = montantApres(/total ht$/i);
    const tva = montantApres(/tva 19%$/i);
    const timbre = montantApres(/timbre fiscal$/i);
    return {
      answer: JSON.stringify({
        document_kind: "facture_achat",
        currency: "TND",
        issuer: mot(/^SOCIETE/),
        document_date: mot(new RegExp(`^${datee}`)),
        lines: [{ label: "x", tax_code: "TVA19", base_ht: ht, vat_amount: tva, ttc: null }],
        articles: [],
        other_charges: timbre ? [{ code: "DROIT_TIMBRE", amount: timbre }] : [],
        totals: { base_ht: ht, vat: tva, ttc: montantApres(/total ttc$/i) },
        references: { numero: mot(/^CTR-/) },
        overall_confidence: 0.95,
      }),
      tokensIn: 1,
      tokensOut: 1,
      latencyMs: 1,
    };
  };
  const lecteurs = {
    secondLecteurDisponible: () => false,
    visionDisponible: () => false,
    lire: (p: Parameters<typeof runVisionRead>[0]) =>
      runVisionRead({
        ...p,
        designation: {
          chaine: async () => [
            {
              rang: 1,
              fournisseur: "deepseek",
              modele: "deepseek-chat",
              role: "chat",
              periode: "mois",
              plafond: 50,
              depense: 0,
              epuise: false,
            },
          ],
          appeler: async (_maillon: unknown, invite: { user: string }) => designer(invite),
        },
      } as Parameters<typeof runVisionRead>[0]),
  } as unknown as NonNullable<Parameters<typeof readPieceFlow>[2]>;

  const rpc = (methode: string, ...args: unknown[]) => {
    const [depot, nom] = methode.split(".") as [string, string];
    return sousIdentite(personne.id, (db) => executerRpc(db, { depot, methode: nom, args }));
  };

  /** Dépose la page et la fait lire par la vraie chaîne. */
  const lue = async (poses: Pose[]): Promise<string> => {
    n += 1;
    const page: Pose[] = [
      [30, 30, "SOCIETE ALPHA FOURNITURES SARL"],
      [30, 44, `MF : ${mfFournisseur}`],
      [250, 30, `FACTURE No CTR-${n}`],
      [250, 44, `Date : ${datee}`],
      [250, 70, `Client : PME ${marque}`],
      [250, 84, `MF : ${mfClient}`],
      ...poses,
    ];
    const pdf = pdfDEssai([
      {
        contenu: page.map(([x, y, t]) => `BT /F1 9 Tf ${x} ${500 - y} Td (${t}) Tj ET`).join("\n"),
      },
    ]);
    const { id } = (await rpc("capture.enregistrer", {
      tenantId: societe,
      source: "pdf",
      vis: "partage",
      idempotencyKey: `${marque}-${n}`,
      contentType: "application/pdf",
      pageCount: 1,
    })) as { id: string };
    const depot = await fetch(`${base}/pieces/${id}/contenu`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${emettreJeton(personne, new Date())}`,
        "Content-Type": "application/pdf",
        "x-malica-cle": `${marque}-${n}-o`,
      },
      body: new Uint8Array(pdf),
    });
    assert.equal(depot.status, 201, await depot.text());
    await readPieceFlow(
      creerAppelLocal((t) => sousIdentite(personne.id, t)),
      id,
      lecteurs,
    );
    return id;
  };

  /** Ce que le contrôle du calcul dit de la pièce, au dernier jugement. */
  const calcul = async (id: string) => {
    const { rows } = await admin.query<{
      controles: Array<{ code: string; statut: string; motif: string }>;
    }>(
      `select controles from capture.analyses where piece_id = $1 order by created_at desc limit 1`,
      [id],
    );
    const c = rows[0]!.controles.find((x) => x.code === "coherence_arithmetique")!;
    return { statut: c.statut, motif: c.motif };
  };
  const statutDuTtc = async (id: string) =>
    (
      await admin.query<{ statut: string }>(
        `select statut from capture.champs_lus where piece_id = $1 and champ_code = 'total_ttc'`,
        [id],
      )
    ).rows.map((r) => r.statut);
  const proposee = async (id: string) =>
    ((await rpc("office.propositionDePiece", id)) as { ok: boolean }).ok;

  const CENT = [...tableau("100,000")];
  const SOCLE: Array<[string, string]> = [
    ["Total HT", "100,000"],
    ["TVA 19%", "19,000"],
  ];

  it("un net à payer que rien n'explique : le TTC est signalé, les deux montants sont dits", async () => {
    const id = await lue([
      ...CENT,
      ...pied(...SOCLE, ["Total TTC", "119,000"], ["Net a payer", "126,500"]),
    ]);
    const c = await calcul(id);
    assert.equal(c.statut, "reserve");
    assert.match(c.motif, /126\.500 ≠ 119\.000/);
    assert.deepEqual(await statutDuTtc(id), ["signale"]);
    assert.equal(await proposee(id), true, "une réserve ne retient pas l'écriture");

    // La règle de la personne, des deux côtés.
    await rpc("capture.corrigerLeChamp", id, "issuer", "ALPHA FOURNITURES");
    await rpc("capture.corrigerLeChamp", id, "totals.base_ht", "100.000");
    assert.match((await calcul(id)).motif, /126\.500 ≠ 119\.000/, "le total reste contredit");
    await rpc("capture.corrigerLeChamp", id, "totals.ttc", "119.000");
    assert.doesNotMatch((await calcul(id)).motif, /126\.500/, "la personne a tranché");
    const { extraction } = (await rpc("capture.dossier", id)) as {
      extraction: { flags: Array<{ code: string }> };
    };
    assert.ok(!extraction.flags.some((f) => f.code === "TOTAL_CONTREDIT"), "l'écran se tait aussi");
  });

  it("le timbre imprimé explique l'écart : aucune réserve", async () => {
    const id = await lue([
      ...CENT,
      ...pied(
        ...SOCLE,
        ["Total TTC", "119,000"],
        ["Timbre fiscal", "1,000"],
        ["Total TTC a payer", "120,000"],
      ),
    ]);
    assert.equal((await calcul(id)).statut, "conforme");
  });

  it("une ligne de 100 pour un total HT de 300 : la somme et le total sont dits", async () => {
    const id = await lue([
      ...CENT,
      ...pied(
        ["Total HT", "300,000"],
        ["TVA 19%", "57,000"],
        ["Timbre fiscal", "1,000"],
        ["Total TTC", "358,000"],
      ),
    ]);
    const c = await calcul(id);
    assert.equal(c.statut, "reserve");
    assert.match(c.motif, /100\.000 ≠ 300\.000/);
  });

  it("un montant en lettres qui contredit le total : le TTC n'est plus prouvé", async () => {
    const id = await lue([
      ...tableau("310,000"),
      ...pied(
        ["Total HT", "310,000"],
        ["TVA 19%", "58,900"],
        ["Timbre fiscal", "1,000"],
        ["Total TTC", "369,900"],
      ),
      [30, 420, "Arretee la presente facture a la somme de :"],
      [30, 432, "Trois cent quatre-vingt-dix-neuf dinars et 900 millimes"],
    ]);
    const c = await calcul(id);
    assert.equal(c.statut, "reserve");
    assert.match(c.motif, /399\.900 ≠ 369\.900/);
    assert.ok(!(await statutDuTtc(id)).includes("prouve"));
  });

  it("des débours libellés sous le total, que rien ne reprend, sont nommés", async () => {
    const id = await lue([
      ...CENT,
      ...pied(
        ...SOCLE,
        ["Timbre fiscal", "1,000"],
        ["Total TTC", "120,000"],
        ["Debours", "845,300"],
      ),
    ]);
    const c = await calcul(id);
    assert.equal(c.statut, "reserve");
    assert.match(c.motif, /Debours 845\.300/);
  });
});
