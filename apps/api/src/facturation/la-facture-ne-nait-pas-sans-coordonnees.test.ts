/**
 * Une facture ne naît pas sans matricule fiscal ni adresse du client, par AUCUN chemin
 * (défaut N1 / T7 / T9 de la revue du 24 novembre 2026 ; migration 20261231500100).
 *
 * ================================================= POURQUOI ELLE EXISTE
 *
 * Le paiement en ligne exige les coordonnées complètes du payeur (`paiement_cgv_accepter`,
 * `refus.facturation.coordonnees_incompletes`). Les chemins HORS LIGNE ne les contrôlaient pas :
 * `virement_encaisser`, `virement_constater` (et la porte d'une demande réglée hors ligne, retirée le
 * 11 décembre 2026 : une société ne paie jamais par virement) pouvaient faire naître une facture sans
 * matricule ni adresse. Or une facture émise est figée : seul un avoir la corrige.
 *
 * Désormais UNE garde, à l'endroit où toute facture fige son client (déclencheur d'insertion), qui
 * s'appuie sur la même fonction que le paiement en ligne (`facturation.coordonnees_completes`) :
 *   - le refus est nommé (`refus.facturation.coordonnees_incompletes`) ;
 *   - un argent déjà constaté (relevé payé) n'est jamais perdu :
 *     la ligne `a_regulariser` le dit à la tour, qui reprend (`paiement_reprendre`) une fois les
 *     coordonnées saisies ;
 *   - un virement pas encore constaté est refusé net, sans rien écrire : la tour le rejoue ensuite ;
 *   - un avoir (qui corrige une facture déjà émise) n'est jamais refusé pour cette cause.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/la-facture-ne-nait-pas-sans-coordonnees.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { ADRESSE_D_ESSAI, matriculeDEssai } from "../matricule-d-essai.ts";
import { ADMIN, pool } from "./decor-d-avance.ts";
import { uneFactureEmise } from "./decor-d-un-avoir.ts";
import {
  aBlanc,
  compter,
  jourDe,
  laFamille,
  porte,
  refus,
  enTour,
  unReleveAEncaisser,
  type UnReleve,
} from "./decor-des-silences.ts";

type Db = pg.PoolClient;

const CLE = "refus.facturation.coordonnees_incompletes";
const CLE_RE = /refus\.facturation\.coordonnees_incompletes/;

/** Ce qui manque à la société : rien, le matricule, l'adresse, ou les deux. */
type Manque = "rien" | "matricule" | "adresse" | "les_deux";

/** Pose (ou retire) les coordonnées d'une société, sans personne derrière. */
async function coordonnees(db: Db, tenant: string, manque: Manque): Promise<void> {
  await db.query("reset role");
  await db.query("update identity.organizations set legal_id = $2, adresse = $3 where id = $1", [
    tenant,
    manque === "matricule" || manque === "les_deux" ? null : matriculeDEssai(),
    manque === "adresse" || manque === "les_deux" ? null : ADRESSE_D_ESSAI,
  ]);
}

const reprendre = (db: Db, operateur: string, paiement: string) =>
  porte<{ effet: string }>(db, operateur, "select plateforme.paiement_reprendre($1, $2) as r", [
    paiement,
    "Coordonnées saisies, on reprend",
  ]);

const lignesARegulariser = async (db: Db, operateur: string, paiement: string) =>
  (await laFamille(db, operateur, "paiement_a_regulariser")).filter((l) => l.objet_id === paiement);

const argentConstate = (db: Db, paiement: string) =>
  compter(
    db,
    "select count(*) as n from facturation.paiement_evenements where paiement_id = $1 and etat = 'paye'",
    [paiement],
  );

const MANQUES: Array<[Manque, string]> = [
  ["les_deux", "sans matricule ni adresse"],
  ["matricule", "avec une adresse mais sans matricule"],
  ["adresse", "avec un matricule mais sans adresse"],
];

describe("une facture ne naît pas sans coordonnées complètes", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  // ------------------------------------------------------------ relevé, virement exact
  for (const [manque, dit] of MANQUES) {
    it(`virement exact d'un relevé, comptabilité ${dit} : refusé, nommé, rien n'est écrit ; saisies, il passe`, async () => {
      await aBlanc(async (db) => {
        const r = await unReleveAEncaisser(db);
        await coordonnees(db, r.c.cabinet, manque);
        const SQL = "select plateforme.virement_encaisser($1, $2::numeric, $3::date, 'VIR-EX-1')";
        const jour = await jourDe(db);

        const e = await enTour(db, r.d.operateur, () => refus(db, SQL, [r.releve, r.ttc, jour]));
        assert.match(e?.message ?? "(accepté)", CLE_RE);
        assert.equal(await facturesDuReleve(db, r), 0, "aucune facture");
        assert.equal(await encaissementsDuReleve(db, r), 0, "aucun encaissement");

        await coordonnees(db, r.c.cabinet, "rien");
        const ok = await porte<{ facture_id: string }>(
          db,
          r.d.operateur,
          "select plateforme.virement_encaisser($1, $2::numeric, $3::date, 'VIR-EX-1') as r",
          [r.releve, r.ttc, jour],
        );
        assert.ok(ok.facture_id, "la facture naît une fois les coordonnées saisies");
        assert.equal(await facturesDuReleve(db, r), 1);
      });
    });
  }

  // ------------------------------------------------------------ relevé, virement constaté
  for (const [manque, dit] of MANQUES) {
    it(`virement constaté d'un relevé, comptabilité ${dit} : le partiel se constate, le complément qui ferait naître la facture est refusé net ; saisies, il passe`, async () => {
      await aBlanc(async (db) => {
        const r = await unReleveAEncaisser(db);
        await coordonnees(db, r.c.cabinet, manque);
        const SQL = "select plateforme.virement_constater($1, $2::numeric, $3::date, $4, $5) as r";
        const jour = await jourDe(db);
        const reste = (Number(r.ttc) - 1).toFixed(3);

        // Un virement partiel ne fait naître aucune facture : il se constate, même sans coordonnées.
        const a = await porte<{ facture_id: string | null }>(db, r.d.operateur, SQL, [
          r.releve,
          "1.000",
          jour,
          "VIR-C-A",
          "Partiel",
        ]);
        assert.equal(a.facture_id, null);
        assert.equal(await virementsDuReleve(db, r), 1, "le partiel est constaté");

        // Le complément ferait naître la facture : refusé, nommé, et rien d'écrit (ni virement, ni audit).
        const auditAvant = await compter(
          db,
          "select count(*) as n from audit.event_log where object_id = $1",
          [r.releve],
        );
        const e = await enTour(db, r.d.operateur, () =>
          refus(db, SQL, [r.releve, reste, jour, "VIR-C-B", "Complément"]),
        );
        assert.match(e?.message ?? "(accepté)", CLE_RE);
        assert.equal(await virementsDuReleve(db, r), 1, "le complément refusé n'a rien écrit");
        assert.equal(await facturesDuReleve(db, r), 0, "aucune facture");
        assert.equal(
          await compter(db, "select count(*) as n from audit.event_log where object_id = $1", [
            r.releve,
          ]),
          auditAvant,
          "aucun audit orphelin",
        );
        // Le relevé reste visible de la tour : le partiel ne s'est pas perdu.
        assert.equal((await laFamille(db, r.d.operateur, "releve_partiel")).length, 1);

        await coordonnees(db, r.c.cabinet, "rien");
        const b = await porte<{ facture_id: string }>(db, r.d.operateur, SQL, [
          r.releve,
          reste,
          jour,
          "VIR-C-B",
          "Complément",
        ]);
        assert.ok(b.facture_id, "une fois les coordonnées saisies, la facture naît");
        assert.equal(await facturesDuReleve(db, r), 1);
      });
    });
  }

  // ------------------------------------------------------------ relevé payé (événement « payé »)
  it("relevé payé sans coordonnées (événement du prestataire hors ligne) : argent constaté, effet « releve » à régulariser, reprise une fois saisies", async () => {
    await aBlanc(async (db) => {
      const r = await unReleveAEncaisser(db);
      await coordonnees(db, r.c.cabinet, "matricule");
      await db.query("reset role");
      await db.query(
        `insert into facturation.paiement_evenements (paiement_id, etat, prestataire, reference, detail)
         select $1, 'paye', pp.code, 'VIR-REL-1', '{"hors_ligne": true}'::jsonb
           from facturation.prestataires_paiement pp where pp.hors_ligne and pp.fait_entrer_argent`,
        [r.paiement],
      );
      assert.equal(await argentConstate(db, r.paiement), 1, "l'argent est constaté");
      assert.equal(await facturesDuReleve(db, r), 0, "aucune facture ne naît");
      const l = await lignesARegulariser(db, r.d.operateur, r.paiement);
      assert.equal(l.length, 1);
      assert.equal(l[0]!.cle_du_refus, CLE);

      await coordonnees(db, r.c.cabinet, "rien");
      await reprendre(db, r.d.operateur, r.paiement);
      assert.equal(await facturesDuReleve(db, r), 1, "la reprise fait naître la facture");
      assert.equal((await lignesARegulariser(db, r.d.operateur, r.paiement)).length, 0);
    });
  });

  // ------------------------------------------------------------ l'avoir n'est jamais refusé
  it("un avoir corrige une facture déjà émise, même si la société a perdu ses coordonnées depuis", async () => {
    await aBlanc(async (db) => {
      const { s, pme, facture } = await uneFactureEmise(db);
      await coordonnees(db, pme.tenant, "les_deux");
      const a = await porte<{ avoir_id: string }>(
        db,
        s.operateur,
        "select plateforme.avoir_emettre($1, $2, null, true, 'geste') as r",
        [facture.id, "Erreur de facturation : la période n'a pas été servie"],
      );
      assert.ok(a.avoir_id, "l'avoir est émis");
    });
  });

  // ------------------------------------------------------------ une seule garde
  it("le paiement en ligne et la naissance d'une facture lisent LA MÊME fonction", async () => {
    await aBlanc(async (db) => {
      const { rows } = await db.query<{ oui: boolean; non: boolean; defs: string }>(
        `select facturation.coordonnees_completes('1234567A/A/M/000', 'rue') as oui,
                facturation.coordonnees_completes('1234567A/A/M/000', '  ') as non,
                (select string_agg(p.proname, ',' order by p.proname)
                   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where p.prokind = 'f' and pg_get_functiondef(p.oid) ilike '%facturation.coordonnees_completes(%'
                    and n.nspname in ('public', 'facturation')) as defs`,
      );
      assert.equal(rows[0]!.oui, true);
      assert.equal(rows[0]!.non, false);
      assert.match(rows[0]!.defs, /paiement_facture_a/);
      assert.match(rows[0]!.defs, /une_facture_fige_son_client/);
    });
  });
});

const facturesDuReleve = (db: Db, r: UnReleve) =>
  compter(db, "select count(*) as n from facturation.releve_factures where releve_id = $1", [
    r.releve,
  ]);

const virementsDuReleve = (db: Db, r: UnReleve) =>
  compter(db, "select count(*) as n from facturation.virements_de_releve where releve_id = $1", [
    r.releve,
  ]);

const encaissementsDuReleve = (db: Db, r: UnReleve) =>
  compter(
    db,
    `select count(*) as n from facturation.encaissements e
       join facturation.releve_factures rf on rf.facture_id = e.facture_id
      where rf.releve_id = $1`,
    [r.releve],
  );
