/**
 * Le prorata d'un assujetti partiel (CTVA art. 9-II et 9-III) : le pourcentage définitif de l'année,
 * ce que les livres ne classent pas, la régularisation de janvier et le prorata de l'année nouvelle.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/le-prorata-de-l-annee-se-regularise-en-janvier.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type {
  AnneeAuProrata,
  Echeance,
  ProrataDeLAnnee,
  ReponsesDuProrata,
  TvaADeclarer,
} from "@malica/socle/ports/repositories";

import type { Utilisateur } from "./auth.ts";
import { AVANT, BASE_CONFIGUREE, ouvrirLesDossiersATva } from "./dossier-a-tva-d-essai.ts";

/** Une année close, dont la régularisation est du mois de janvier suivant. */
const ANNEE = 2025;
const JANVIER = `${ANNEE + 1}-01`;

type Ligne = readonly [
  compte: string,
  debit: number,
  credit: number,
  code?: string,
  /** Une part que le prorata ne déduit pas : le code de taxe imprimé. */
  auCout?: string,
];

describe("le prorata de l'année", { skip: !BASE_CONFIGUREE }, () => {
  let essais: Awaited<ReturnType<typeof ouvrirLesDossiersATva>>;
  const compte: Record<string, string> = {};

  before(async () => {
    essais = await ouvrirLesDossiersATva("prorata");
    const { rows } = await essais.admin.query<{ role: string; compte: string }>(
      `select role_code as role, account_code as compte from ref.role_bindings
        where pack_version_id = $1 and account_code is not null
       union all
       select document_kind, main_account from ref.account_mappings
        where pack_version_id = $1 and tax_code = 'TVA19'
       union all
       select 'bien', min(c.account_immo)
         from ref.immo_categories c
         join ref.accounts a on a.pack_version_id = c.pack_version_id and a.account_code = c.account_immo
        where c.pack_version_id = $1 and c.duree_annees is not null`,
      [essais.packId],
    );
    for (const r of rows) compte[r.role] = r.compte;
  });
  after(() => essais.fermer());

  const monter = async (provisoire: number | null = 60) => {
    const s = await essais.monter();
    const { admin, packId, rpc } = essais;
    if (provisoire !== null)
      await admin.query(
        `insert into identity.fiches_fiscales
           (tenant_id, regime_tva, prorata_tva, source, valid_from, created_by)
         values ($1, 'partiel', $2, 'saisie', date '2020-01-01', $3)`,
        [s.pme, provisoire, s.dirigeant.id],
      );
    /** Une écriture inscrite ; une pièce la porte quand une part de sa TVA reste au coût. */
    const inscrire = async (libelle: string, lignes: readonly Ligne[], jour = `${ANNEE}-06-15`) => {
      const auCout = lignes.flatMap(([, , , , lu], i) => (lu ? [{ ordinal: i + 1, lu }] : []));
      const piece = auCout.length ? await s.justificatif("facture_achat") : null;
      const db = await admin.connect();
      try {
        await db.query("begin");
        const id = (
          await db.query<{ id: string }>(
            `insert into socle.ecritures (tenant_id, vis, journal, date_ecriture, devise, libelle,
                                          pack_version_id, status, created_by, piece_id)
             values ($1, 'partage', 'OD', $2, 'TND', $3, $4, 'proposee', $5, $6) returning id`,
            [s.pme, jour, libelle, packId, s.expert.id, piece],
          )
        ).rows[0]!.id;
        for (const [i, [role, debit, credit, code]] of lignes.entries())
          await db.query(
            `insert into socle.ecriture_lignes (ecriture_id, tenant_id, ordinal, account_code,
                                                libelle, debit, credit, tax_code)
             values ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [id, s.pme, i + 1, compte[role] ?? role, libelle, debit, credit, code ?? null],
          );
        await db.query(
          `update socle.ecritures set status = 'booked', booked_by = $2, booked_at = now()
            where id = $1`,
          [id, s.expert.id],
        );
        if (auCout.length)
          await db.query(
            `insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                                          object_id, payload)
             values ($1, $2, 'ecriture.tva_non_deductible', 'socle', 'ecritures', $3, $4)`,
            [
              s.pme,
              s.expert.id,
              id,
              JSON.stringify({
                lignes: auCout.map((l) => ({
                  ordinal: l.ordinal,
                  motif: "PRORATA",
                  taxe: true,
                  code_lu: l.lu,
                })),
              }),
            ],
          );
        await db.query("commit");
        return id;
      } finally {
        db.release();
      }
    };
    /** 40 000 taxés (47 600 TVA comprise) et 52 400 exonérés : 47,60 %. */
    const ventes = async () => {
      await inscrire("Vente taxée", [
        ["CLIENT_COLLECTIF", 47600, 0],
        ["facture_vente", 0, 40000, "TVA19"],
        ["TVA_COLLECTEE", 0, 7600, "TVA19"],
      ]);
      await inscrire("Vente exonérée", [
        ["CLIENT_COLLECTIF", 52400, 0],
        ["facture_vente", 0, 52400, "EXO"],
      ]);
    };
    /** 1 900 de TVA à 60 % : 1 140 déduits, 760 au coût. */
    const charge = () =>
      inscrire("Fournitures", [
        ["facture_achat", 10000, 0, "TVA19"],
        ["facture_achat", 760, 0, "TVAND", "TVA19"],
        ["TVA_DEDUCTIBLE_AUTRES_BIENS", 1140, 0, "TVA19"],
        ["FOURNISSEUR_COLLECTIF", 0, 11900],
      ]);
    const bien = () =>
      inscrire("Machine", [
        ["bien", 20000, 0, "TVA19"],
        ["bien", 1520, 0, "TVAND", "TVA19"],
        ["TVA_DEDUCTIBLE_IMMOBILISATIONS", 2280, 0, "TVA19"],
        ["FOURNISSEUR_COLLECTIF", 0, 23800],
      ]);
    const lire = (reponses: ReponsesDuProrata = {}, qui: Utilisateur = s.expert, annee = ANNEE) =>
      rpc(qui, "office.prorataDeLAnnee", s.pme, annee, reponses, "fr") as Promise<ProrataDeLAnnee>;
    const confirmer = async (
      reste: Partial<{
        charges: boolean;
        biens: boolean;
        reporter: boolean;
        qui: Utilisateur;
      }> = {},
      reponses: ReponsesDuProrata = {},
      vu?: ProrataDeLAnnee,
    ) => {
      const c = vu ?? (await lire(reponses));
      const { qui = s.expert, ...choix } = reste;
      await rpc(qui, "office.confirmerLeProrata", s.pme, c.annee, {
        reponses,
        prorata: c.prorata,
        achats: c.achats,
        charges: true,
        biens: true,
        reporter: false,
        ...choix,
      });
    };
    const ecritures = async () =>
      (
        await admin.query<{ jour: string; compte: string; solde: string; code: string | null }>(
          `select e.date_ecriture::text as jour, l.account_code as compte,
                  (l.debit::numeric - l.credit::numeric)::text as solde, l.tax_code as code
             from schedule.proratas_de_l_annee p
             join socle.ecritures e on e.id = p.ecriture_id
             join socle.ecriture_lignes l on l.ecriture_id = e.id
            where p.tenant_id = $1 and app.ecriture_vivante(e.id)
            order by l.ordinal`,
          [s.pme],
        )
      ).rows;
    const janvier = async () => {
      const t = (await rpc(s.expert, "office.tvaADeclarer", s.pme, JANVIER)) as TvaADeclarer;
      return [t.deductible, t.horsDuCalcul];
    };
    return { ...s, inscrire, ventes, charge, bien, lire, confirmer, ecritures, janvier };
  };
  const ecarts = (c: ProrataDeLAnnee) =>
    c.achats.map((a) => [a.biens, a.supportee, a.deduite, a.due, a.ecart, a.regularisable]);

  it("les recettes taxées, TVA comprise, sur toutes les recettes : le pourcentage de l'année même", async () => {
    const s = await monter();
    await s.ventes();
    await s.charge();
    await s.bien();
    // Une vente d'une autre année n'y entre pas.
    await s.inscrire(
      "Vente d'après",
      [
        ["CLIENT_COLLECTIF", 900, 0],
        ["facture_vente", 0, 900, "EXO"],
      ],
      `${JANVIER}-10`,
    );
    const c = await s.lire();
    assert.deepEqual(
      [c.numerateur, c.denominateur, c.prorata, c.provisoires, c.aDire],
      ["47600.000", "100000.000", "47.60", ["60.00"], 0],
    );
    assert.deepEqual(ecarts(c), [
      [true, "3800.000", "2280.000", "1808.800", "-471.200", true],
      [false, "1900.000", "1140.000", "904.400", "-235.600", true],
    ]);
    assert.deepEqual([c.regularisation, c.ouvert, c.confirme], [`${JANVIER}-01`, true, null]);
  });

  it("un bien amortissable ne se régularise qu'au-delà de cinq centièmes", async () => {
    for (const [provisoire, attendu] of [
      [52.6, false],
      [52.61, true],
      [42.6, false],
      [42.59, true],
    ] as const) {
      const s = await monter(provisoire);
      await s.ventes();
      await s.bien();
      const c = await s.lire();
      assert.equal(c.achats[0]!.regularisable, attendu, `${provisoire} %`);
      assert.equal(c.lignes.length, attendu ? 2 : 0);
    }
  });

  it("ce que les livres ne classent pas attend une réponse : aucun pourcentage sans elle", async () => {
    const s = await monter();
    await s.ventes();
    await s.inscrire("Produit sans taux", [
      ["CLIENT_COLLECTIF", 5000, 0],
      ["facture_vente", 0, 5000],
    ]);
    await s.inscrire("Exportation", [
      ["CLIENT_COLLECTIF", 10000, 0],
      ["facture_vente", 0, 10000, "EXPORT"],
    ]);
    const c = await s.lire();
    assert.deepEqual([c.prorata, c.numerateur, c.aDire], [null, null, 2]);
    const cle = `compte:${compte["facture_vente"]}`;
    const attendent = c.recettes.filter((r) => r.aDire).map((r) => [r.cle, r.recette]);
    assert.deepEqual(attendent, [
      ["code:EXPORT", "EXPORT"],
      [cle, null],
    ]);
    await assert.rejects(s.confirmer({}, {}, { ...c, prorata: "50.00" }), /refus\.prorata\.a_dire/);

    // L'exportation compte avec la TVA qui n'est pas exigée ; l'autre produit n'est pas une recette.
    const reponses = { "code:EXPORT": { taux: "TVA19" }, [cle]: { recette: "AUCUNE" } };
    const dit = await s.lire(reponses);
    assert.deepEqual(
      [dit.numerateur, dit.denominateur, dit.prorata, dit.aDire],
      ["59500.000", "111900.000", "53.17", 0],
    );
    const hors = await s.lire({ ...reponses, [cle]: { recette: "HORS_CHAMP" } });
    assert.deepEqual([hors.numerateur, hors.denominateur], ["59500.000", "116900.000"]);
    // Un code qui dit déjà la recette ne se rediscute pas.
    const force = await s.lire({ ...reponses, "code:EXO": { recette: "TAXEE" } });
    assert.equal(force.prorata, dit.prorata);
  });

  it("une TVA déduite en entier hors du prorata se montre à part", async () => {
    const s = await monter();
    await s.ventes();
    await s.charge();
    await s.inscrire("Déduite en entier", [
      ["facture_achat", 100, 0, "TVA19"],
      ["TVA_DEDUCTIBLE_AUTRES_BIENS", 19, 0, "TVA19"],
      ["FOURNISSEUR_COLLECTIF", 0, 119],
    ]);
    const c = await s.lire();
    assert.deepEqual(c.aPart, [{ raison: "en_entier", ecritures: 1, tva: "19.000" }]);
    assert.deepEqual(ecarts(c), [[false, "1900.000", "1140.000", "904.400", "-235.600", true]]);
  });

  it("confirmé : une écriture de janvier, comptée une fois dans sa déclaration, et une seule", async () => {
    const s = await monter();
    await s.ventes();
    await s.charge();
    await s.bien();
    await assert.rejects(
      s.confirmer({ qui: s.dirigeant }),
      /refus\.supervision\.reservee/,
      "la société ne confirme pas",
    );
    await s.confirmer({ reporter: true });
    const immo = compte["TVA_DEDUCTIBLE_IMMOBILISATIONS"]!;
    const autres = compte["TVA_DEDUCTIBLE_AUTRES_BIENS"]!;
    const taxes = compte["TVA_NON_RECUPERABLE_CHARGE"]!;
    const jour = `${JANVIER}-31`;
    assert.deepEqual(
      (await s.ecritures()).map((l) => [l.jour, l.compte, Number(l.solde), l.code]),
      [
        [jour, immo, -471.2, "TVA19"],
        [jour, taxes, 471.2, null],
        [jour, autres, -235.6, "TVA19"],
        [jour, taxes, 235.6, null],
      ],
    );
    assert.deepEqual(await s.janvier(), ["-706.800", 0]);
    const c = await s.lire();
    assert.equal(c.prorata, "47.60");
    assert.equal(c.lignes.length, 4);
    assert.ok(c.confirme?.ecritureId);
    await assert.rejects(s.confirmer({}, {}, c), /refus\.prorata\.deja/);
    const annees = (await essais.rpc(
      s.expert,
      "office.anneesAuProrata",
      s.pme,
      ANNEE + 1,
    )) as AnneeAuProrata[];
    assert.deepEqual(annees, [
      { annee: ANNEE, prorata: "47.60" },
      { annee: ANNEE + 1, prorata: null },
    ]);
    // Le définitif est le provisoire de l'année nouvelle ; l'année close garde le sien.
    const { rows: fiches } = await essais.admin.query(
      `select prorata_tva::text as p, valid_from::text as du, valid_to::text as au
         from identity.fiches_fiscales where tenant_id = $1 order by valid_from`,
      [s.pme],
    );
    assert.deepEqual(fiches, [
      { p: "60.00", du: "2020-01-01", au: `${ANNEE + 1}-01-01` },
      { p: "47.60", du: `${ANNEE + 1}-01-01`, au: null },
    ]);

    await essais.rpc(s.expert, "office.annulerLeProrata", s.pme, ANNEE);
    assert.deepEqual(await s.janvier(), ["0.000", 0], "annulée, elle ne compte plus");
    assert.equal((await s.lire()).confirme, null);
    await s.confirmer({ charges: false });
    assert.deepEqual(await s.janvier(), ["-471.200", 0], "les biens seuls");
  });

  it("un pourcentage qui monte donne une déduction complémentaire", async () => {
    const s = await monter(40);
    await s.ventes();
    await s.inscrire("Machine", [
      ["bien", 10000, 0, "TVA19"],
      ["bien", 1140, 0, "TVAND", "TVA19"],
      ["TVA_DEDUCTIBLE_IMMOBILISATIONS", 760, 0, "TVA19"],
      ["FOURNISSEUR_COLLECTIF", 0, 11900],
    ]);
    await s.confirmer();
    assert.deepEqual(
      (await s.ecritures()).map((l) => Number(l.solde)),
      [144.4, -144.4],
    );
    assert.deepEqual(await s.janvier(), ["144.400", 0]);
  });

  it("les livres ont changé depuis l'écran, ou janvier n'est pas arrivé : la base refuse", async () => {
    const s = await monter();
    await s.ventes();
    await s.charge();
    const vu = await s.lire();
    await s.inscrire("Vente tardive", [
      ["CLIENT_COLLECTIF", 500, 0],
      ["facture_vente", 0, 500, "EXO"],
    ]);
    await assert.rejects(s.confirmer({}, {}, vu), /refus\.livres\.calcul_perime/);

    const cetteAnnee = new Date().getFullYear();
    await s.inscrire(
      "Vente de l'année en cours",
      [
        ["CLIENT_COLLECTIF", 500, 0],
        ["facture_vente", 0, 500, "EXO"],
      ],
      `${cetteAnnee}-01-02`,
    );
    const enCours = await s.lire({}, s.expert, cetteAnnee);
    assert.equal(enCours.ouvert, false);
    await assert.rejects(s.confirmer({}, {}, enCours), /refus\.prorata\.trop_tot/);
  });

  it("une facture inscrite par la proposition porte sa part ; une vente à inscrire se compte", async () => {
    const s = await monter();
    const achat = await s.piece("facture_achat", "Fournitures de bureau", AVANT.le);
    await s.valider(achat);
    await s.piece("facture_vente", "Prestation de maintenance", AVANT.le);
    const c = await s.lire({}, s.expert, Number(AVANT.le.slice(0, 4)));
    assert.deepEqual(ecarts(c), [[false, "234.566", "140.740", null, null, null]]);
    assert.deepEqual([c.prorata, c.ventesNonInscrites, c.lignes], [null, 1, []]);
  });

  it("confirmée après le dépôt de janvier, elle appelle une rectificative", async () => {
    const s = await monter();
    await s.ventes();
    await s.charge();
    const { rows } = await essais.admin.query<{ id: string }>(
      `insert into schedule.echeances
         (tenant_id, kind, label, period, due_date, pack_version_id, status, fait_le, fait_par)
       select $1, code, 'TVA', $2, (to_date($2 || '-20', 'YYYY-MM-DD') + interval '1 month')::date,
              $3, 'fait', current_date - 1, $4
         from ref.fiscal_obligations
        where jurisdiction = 'TN' and exige_assujettissement_tva and document_type is not null
        order by code limit 1
       returning id`,
      [s.pme, JANVIER, essais.packId, s.expert.id],
    );
    const aRevoir = async () =>
      ((await essais.rpc(s.expert, "collab.echeances", [s.pme])) as Echeance[]).find(
        (e) => e.id === rows[0]!.id,
      )!.tvaARevoir;
    assert.equal(await aRevoir(), null);
    await s.confirmer();
    assert.equal(await aRevoir(), "rectificative");
    assert.deepEqual(await s.janvier(), ["-235.600", 0], "elle reste au mois que la loi dit");
  });

  it("une autre comptabilité ne lit ni ne confirme rien", async () => {
    const [s, autre] = [await monter(), await monter()];
    await s.ventes();
    await assert.rejects(s.lire({}, autre.expert), /refus\.introuvable\.dossier/);
    await assert.rejects(s.confirmer({ qui: autre.expert }), /refus\.supervision\.reservee/);
  });

  it("une société qui n'est pas au prorata n'a aucune année à montrer", async () => {
    const s = await monter(null);
    assert.deepEqual(await essais.rpc(s.expert, "office.anneesAuProrata", s.pme, ANNEE + 1), []);
  });
});
