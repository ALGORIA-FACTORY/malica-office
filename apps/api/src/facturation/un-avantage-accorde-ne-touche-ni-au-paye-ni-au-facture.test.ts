/**
 * Un avantage accordé par la tour (26 décembre 2026) : une durée offerte, un délai de paiement, des
 * lectures en plus, à une licence ou à plusieurs.
 *
 * ================================================= LA RÈGLE
 *
 * Payer reste la règle. Une durée offerte est une exception datée, motivée et signée :
 *   - elle s'ajoute après ce qui est déjà payé, et ne touche ni une facture ni une période payée ;
 *   - pendant qu'elle court, rien n'est dû et rien ne se facture ;
 *   - à son terme, la période suivante redevient due, au prix de l'offre du client ;
 *   - une période payée entre-temps passe d'abord, les jours offerts restants viennent ensuite ;
 *   - les jours offerts sortent du relevé de la comptabilité qui paie l'abonnement.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/un-avantage-accorde-ne-touche-ni-au-paye-ni-au-facture.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { personnesDEssai } from "../personne-d-essai.ts";

import {
  ADMIN,
  auJourDeLaPlateforme,
  demander,
  facturesDuTitulaire,
  offreEnCours,
  payer,
  payerLesDus,
  pool,
  prix,
  type Pme,
} from "./decor-d-avance.ts";
import { decor, releveDuCabinet, uneComptabilite, uneOrganisation } from "./decor-de-facture.ts";
import {
  aBlanc,
  compter,
  dossierOuvert,
  enTour,
  jourDe,
  passer,
  porte,
  refuser,
  regler,
  reglerLAbonnement,
  socle,
  unePme,
  unePmeFermeePourImpaye,
} from "./decor-des-silences.ts";

interface Effet {
  du: string;
  au: string;
  lectures: number | null;
  comptabilite: string | null;
  essai: boolean;
  retiree: { ttc: string; devise: string } | null;
}
interface Ligne {
  licence: string;
  ok: boolean;
  effet?: Effet & { avant?: string | number; apres?: string | number };
  refus?: string;
}

const accorder = (
  db: pg.PoolClient,
  qui: string,
  licences: string[],
  geste: string,
  valeurs: Record<string, unknown>,
  essai = false,
  motif = "Geste commercial",
  envoi: string = randomUUID(),
) =>
  porte<Ligne[]>(
    db,
    qui,
    "select plateforme.avantages_accorder($1::uuid[], $2, $3::jsonb, $4, $5, $6) as r",
    [licences, geste, JSON.stringify(valeurs), motif, essai, envoi],
  );

const offrir = async (
  db: pg.PoolClient,
  qui: string,
  licence: string,
  valeurs: Record<string, unknown>,
): Promise<Effet> => {
  const [l] = await accorder(db, qui, [licence], "offrir", valeurs);
  assert.equal(l?.ok, true, `accordé (${l?.refus})`);
  return l!.effet!;
};

const due = async (db: pg.PoolClient, licence: string) => {
  await db.query("reset role");
  const { rows } = await db.query<{ ttc: string; due_depuis: string; du: string; offre: string }>(
    `select d.montant_ttc::text as ttc, d.due_depuis::text, m.devis -> 'periode' ->> 'du' as du,
            m.devis ->> 'offre' as offre
       from facturation.demande_due_ouverte($1) d
       join facturation.montees_demandees m on m.id = d.demande_id`,
    [licence],
  );
  return rows[0] ?? null;
};

const plus = async (db: pg.PoolClient, jour: string, intervalle: string) =>
  (
    await db.query<{ j: string }>("select ($1::date + $2::interval)::date::text as j", [
      jour,
      intervalle,
    ])
  ).rows[0]!.j;

/** Le passage du robot, la plateforme étant à ce jour. */
const passerLe = (db: pg.PoolClient, jour: string) =>
  auJourDeLaPlateforme(db, jour, () => passer(db, jour));

const ouvertLe = (db: pg.PoolClient, tenant: string, jour: string) =>
  auJourDeLaPlateforme(db, jour, () => dossierOuvert(db, tenant));

const droits = async (db: pg.PoolClient, p: Pme): Promise<number> => {
  const r = await enTour(db, p.titulaire, () =>
    db.query<{ n: number }>("select lectures_droit as n from public.mon_forfait($1)", [p.tenant]),
  );
  return r.rows[0]!.n;
};

/** Une PME dont la période d'aujourd'hui est payée : rend la fin (exclue) de cette période. */
async function unePmeAJour(db: pg.PoolClient, offre = "solo") {
  const s = await socle(db);
  await regler(db, s, "pme", true);
  await reglerLAbonnement(db, s);
  const jour = await jourDe(db);
  const pme = await unePme(db, jour, offre);
  await passer(db, jour);
  await payerLesDus(db);
  await db.query("reset role");
  const { rows } = await db.query<{ fin: string }>(
    "select max(au_exclu)::text as fin from facturation.periodes_payees where licence_id = $1",
    [pme.licence],
  );
  return { s, pme, jour, fin: rows[0]!.fin };
}

const etatPaye = async (db: pg.PoolClient, licence: string) =>
  JSON.stringify(
    (
      await db.query(
        `select (select jsonb_agg(to_jsonb(f) order by f.id) from facturation.factures f where f.licence_id = $1) as f,
                (select jsonb_agg(to_jsonb(p) order by p.id) from facturation.periodes_payees p where p.licence_id = $1) as p`,
        [licence],
      )
    ).rows[0],
  );

describe("un avantage accordé par la tour", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("impayé, puis offert : le dossier rouvre, rien ne se facture, et payer redevient la règle au terme", async () => {
    await aBlanc(async (db) => {
      const f = await unePmeFermeePourImpaye(db);
      const jour = await jourDe(db);
      const e = await offrir(db, f.s.operateur, f.pme.licence, { mois: 1 });
      const terme = await plus(db, jour, "1 month");
      assert.equal(e.du, jour, "sans rien de payé, la durée part d'aujourd'hui");
      assert.equal(e.au, await plus(db, terme, "-1 day"));
      assert.equal(Number(e.retiree?.ttc), Number(f.ttc), "la demande retirée est dite");
      assert.equal(await due(db, f.pme.licence), null);
      assert.equal(await dossierOuvert(db, f.pme.tenant), true);

      for (const j of [jour, await plus(db, jour, "15 days"), e.au]) {
        await passerLe(db, j);
        assert.equal(await due(db, f.pme.licence), null, `rien n'est dû le ${j}`);
        assert.equal(await ouvertLe(db, f.pme.tenant, j), true, `ouvert le ${j}`);
      }
      assert.deepEqual(await facturesDuTitulaire(db, f.pme.licence), [], "aucune facture offerte");

      await passerLe(db, terme);
      const d = await due(db, f.pme.licence);
      assert.equal(d?.du, terme, "la période payante commence au terme");
      assert.equal(d?.offre, "solo", "à l'offre du client");
      assert.equal(d?.due_depuis, terme, "son délai de paiement est entier");
      assert.equal(Number(d?.ttc), Number(f.ttc), "au prix de son offre");
      assert.equal(await ouvertLe(db, f.pme.tenant, await plus(db, terme, "13 days")), true);
      assert.equal(await ouvertLe(db, f.pme.tenant, await plus(db, terme, "14 days")), false);
    });
  });

  it("à jour, puis offert : la durée suit la période payée, qui ne change pas", async () => {
    await aBlanc(async (db) => {
      const { s, pme, fin } = await unePmeAJour(db);
      const avant = await etatPaye(db, pme.licence);
      const e = await offrir(db, s.operateur, pme.licence, { mois: 3 });
      const terme = await plus(db, fin, "3 months");
      assert.equal(e.du, fin);
      assert.equal(e.au, await plus(db, terme, "-1 day"));
      await passerLe(db, fin);
      assert.equal(await due(db, pme.licence), null, "l'échéance d'origine est offerte");
      assert.equal(await etatPaye(db, pme.licence), avant, "ni facture ni période payée touchée");
      await passerLe(db, terme);
      assert.equal((await due(db, pme.licence))?.du, terme);

      // Deux durées se suivent, elles ne se recouvrent pas.
      const suite = await offrir(db, s.operateur, pme.licence, { jours: 15 });
      assert.equal(suite.du, terme);
    });
  });

  it("payer pendant la durée offerte : la période payée passe d'abord, les jours restants suivent", async () => {
    await aBlanc(async (db) => {
      const f = await unePmeFermeePourImpaye(db);
      const jour = await jourDe(db);
      await offrir(db, f.s.operateur, f.pme.licence, { jours: 40 });
      const montee = await demander(db, f.pme, "premium");
      assert.equal(montee.change, false, "une montée se paie, même pendant une durée offerte");
      assert.ok(montee.paiement);
      assert.equal(await offreEnCours(db, f.pme), "solo");
      await payer(db, f.pme, montee.paiement!.paiement_id);
      assert.equal(await offreEnCours(db, f.pme), "premium");
      const [facture] = await facturesDuTitulaire(db, f.pme.licence);
      assert.equal(Number(facture!.montant_ht), await prix(db, "premium", jour), "au plein prix");

      const payeJusque = await plus(db, jour, "1 month");
      const terme = await plus(db, payeJusque, "40 days");
      await passerLe(db, payeJusque);
      assert.equal(await due(db, f.pme.licence), null, "les 40 jours offerts restent");
      await passerLe(db, await plus(db, terme, "-1 day"));
      assert.equal(await due(db, f.pme.licence), null);
      await passerLe(db, terme);
      const d = await due(db, f.pme.licence);
      assert.equal(d?.du, terme);
      assert.equal(d?.offre, "premium");
    });
  });

  it("en essai : l'essai va jusqu'au terme offert, puis se ferme comme un essai", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await regler(db, s, "pme", true);
      await enTour(db, s.operateur, () =>
        db.query(
          "select plateforme.abonnement_regler(1::smallint, true, 2::smallint, 14::smallint, 14::smallint, 14::smallint, 30::smallint, 'Essai')",
        ),
      );
      const jour = await jourDe(db);
      const titulaire = randomUUID();
      await personnesDEssai(db, titulaire);
      await db.query("insert into identity.profiles (user_id, display_name) values ($1, 'Amira')", [
        titulaire,
      ]);
      const tenant = await uneOrganisation(db, "pme", "Nouvelle entrée");
      await db.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
        [tenant, titulaire],
      );
      const { rows } = await db.query<{ l: string }>(
        "select facturation.licence_naitre($1, $2, null, $3::date) as l",
        [tenant, titulaire, jour],
      );
      const licence = rows[0]!.l;
      const e = await offrir(db, s.operateur, licence, { mois: 2 });
      const finDEssai = await plus(db, jour, "14 days");
      const terme = await plus(db, finDEssai, "2 months");
      assert.equal(e.essai, true);
      assert.equal(e.du, finDEssai, "la durée suit l'essai");
      assert.equal(await ouvertLe(db, tenant, await plus(db, terme, "-1 day")), true);
      assert.equal(await ouvertLe(db, tenant, terme), false, "au terme, payer rouvre");
      await refuser(
        db,
        s.operateur,
        "select plateforme.offert_arreter($1, 'm')",
        [licence],
        /refus\.avantage\.essai_ne_se_raccourcit_pas/,
      );
    });
  });

  it("payé par une comptabilité : les jours offerts sortent de son relevé", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo", "2026-11-01");
      const c = await uneComptabilite(db, d);
      await db.query(
        `insert into facturation.acces
           (tenant_id, licence_id, canal, cabinet_tenant_id, offre_code, offre_depuis, statut,
            propose_le, propose_par, repondu_le, repondu_par, effet_du)
         values ($1, $2, 'cabinet', $3, 'solo', (ref.offre_a('solo', '2026-11-01'::date)).effective_from,
                 'actif', '2026-11-01', $4, '2026-11-01', $5, '2026-11-01')`,
        [d.tenant, d.licence, c.cabinet, c.expert, d.titulaire],
      );
      const plein = await prix(db, "solo", "2026-11-01");
      const e = await auJourDeLaPlateforme(db, "2027-02-11", () =>
        offrir(db, d.operateur, d.licence, { jusqu_au: "2027-02-20" }),
      );
      assert.ok(e.comptabilite, "l'effet nomme la comptabilité");
      const ht = async (mois: string) => {
        const r = await auJourDeLaPlateforme(db, "2027-04-01", () =>
          releveDuCabinet(db, c.cabinet, mois, d.operateur),
        );
        const { rows } = await db.query<{ ht: string }>(
          "select montant_ht::text as ht from facturation.releves_cabinet where id = $1",
          [r.releve_id],
        );
        return Number(rows[0]!.ht);
      };
      assert.equal(await ht("2027-01-01"), plein, "le mois d'avant ne change pas");
      assert.ok(
        Math.abs((await ht("2027-02-01")) - (plein * 18) / 28) < 0.002,
        "18 jours payants sur 28",
      );
      assert.equal(await ht("2027-03-01"), plein, "le mois d'après reprend au plein prix");
    });
  });

  it("une offre plus haute offerte : ses lectures seulement le temps offert, l'offre et le prix restent", async () => {
    await aBlanc(async (db) => {
      const f = await unePmeFermeePourImpaye(db);
      const jour = await jourDe(db);
      const propre = await droits(db, f.pme);
      const e = await offrir(db, f.s.operateur, f.pme.licence, { mois: 1, offre: "premium" });
      assert.ok(e.lectures! > propre);
      assert.equal(await droits(db, f.pme), e.lectures);
      assert.equal(await offreEnCours(db, f.pme), "solo");
      const terme = await plus(db, jour, "1 month");
      assert.equal(await auJourDeLaPlateforme(db, terme, () => droits(db, f.pme)), propre);
      await passerLe(db, terme);
      assert.equal(Number((await due(db, f.pme.licence))?.ttc), Number(f.ttc));

      // Une offre qui n'est pas au-dessus de la sienne : c'est la sienne qui est offerte.
      const [basse] = await accorder(db, f.s.operateur, [f.pme.licence], "offrir", {
        mois: 1,
        offre: "basic",
      });
      assert.equal(basse!.effet!.lectures, null);
    });
  });

  it("résilier pendant la durée offerte : l'abonnement va jusqu'à son terme", async () => {
    await aBlanc(async (db) => {
      const f = await unePmeFermeePourImpaye(db);
      const e = await offrir(db, f.s.operateur, f.pme.licence, { mois: 1 });
      await enTour(db, f.pme.titulaire, () =>
        db.query("select public.abonnement_resilier($1)", [f.pme.tenant]),
      );
      const { rows } = await db.query<{ j: string; statut: string }>(
        "select effet_le::text as j, statut from facturation.resiliations where licence_id = $1",
        [f.pme.licence],
      );
      assert.deepEqual(rows, [{ j: await plus(db, e.au, "1 day"), statut: "programmee" }]);
      const [l] = await accorder(db, f.s.operateur, [f.pme.licence], "offrir", { mois: 1 });
      assert.equal(l!.refus, "refus.avantage.resiliation_programmee");
    });
  });

  it("la tour arrête une durée offerte : payer reprend ce jour-là, la trace reste", async () => {
    await aBlanc(async (db) => {
      const f = await unePmeFermeePourImpaye(db);
      const jour = await jourDe(db);
      await offrir(db, f.s.operateur, f.pme.licence, { mois: 6 });
      const dans10 = await plus(db, jour, "10 days");
      await auJourDeLaPlateforme(db, dans10, async () => {
        await porte(db, f.s.operateur, "select plateforme.offert_arreter($1, $2) as r", [
          f.pme.licence,
          "Fin du partenariat",
        ]);
        await passer(db, dans10);
      });
      const d = await due(db, f.pme.licence);
      assert.equal(d?.du, dans10);
      assert.equal(d?.due_depuis, dans10, "avec son délai de paiement entier");
      const actes = await db.query<{ acte: string; operateur: string }>(
        "select acte, operateur from plateforme.interventions where licence_id = $1 order by acte",
        [f.pme.licence],
      );
      assert.deepEqual(
        actes.rows.map((a) => a.acte),
        ["periode_offerte", "periode_offerte_arretee"],
      );
      assert.ok(actes.rows.every((a) => a.operateur === f.s.operateur));
      assert.equal(
        await compter(
          db,
          `select count(*) as n from audit.event_log
            where actor = $1 and action in ('abonnement.offert', 'abonnement.offert_arrete')`,
          [f.s.operateur],
        ),
        2,
      );
      await refuser(db, null, "delete from facturation.periodes_offertes", [], /DELETE interdit/);
    });
  });

  it("seul un opérateur accorde, avec un motif, dans la durée permise, à un abonnement en cours", async () => {
    await aBlanc(async (db) => {
      const f = await unePmeFermeePourImpaye(db);
      const SQL =
        "select plateforme.avantages_accorder($1::uuid[], 'offrir', $2::jsonb, $3, $4, gen_random_uuid())";
      await refuser(
        db,
        f.pme.titulaire,
        SQL,
        [[f.pme.licence], '{"mois":1}', "m", false],
        /refus\.reserve\.plateforme/,
      );
      await refuser(
        db,
        f.s.operateur,
        SQL,
        [[f.pme.licence], '{"mois":1}', " ", false],
        /refus\.saisie\.incomplete/,
      );
      const un = async (v: Record<string, unknown>, geste = "offrir") =>
        (await accorder(db, f.s.operateur, [f.pme.licence], geste, v))[0]!.refus;
      assert.equal(await un({ mois: 13 }), "refus.avantage.duree");
      assert.equal(await un({ mois: 0 }), "refus.avantage.duree");
      assert.equal(await un({ mois: 1, jours: 3 }), "refus.saisie.mal_formee");
      assert.equal(await un({ mois: 1, offre: "inconnue" }), "refus.saisie.mal_formee");
      assert.equal(await un({ jusqu_au: await jourDe(db, -1) }), "refus.avantage.deja_couvert");
      assert.equal(await un({}, "autre"), "refus.saisie.mal_formee");
      await porte(db, f.s.operateur, "select plateforme.suspendre($1, 'm') as r", [f.pme.licence]);
      assert.equal(await un({ mois: 1 }), "refus.avantage.abonnement_suspendu");
      assert.equal(
        await un({ jusqu_au: await jourDe(db, 30) }, "delai"),
        "refus.avantage.abonnement_suspendu",
      );
    });
  });

  it("un envoi rejoué après une coupure n'accorde rien une seconde fois", async () => {
    await aBlanc(async (db) => {
      const f = await unePmeFermeePourImpaye(db);
      const envois: [string, Record<string, unknown>][] = [
        ["offrir", { mois: 1 }],
        ["lectures", { nombre: 10, mois: (await jourDe(db)).slice(0, 7) }],
      ];
      for (const [geste, valeurs] of envois) {
        const envoi = randomUUID();
        const envoyer = (essai = false) =>
          accorder(db, f.s.operateur, [f.pme.licence], geste, valeurs, essai, "Geste", envoi);
        const [premier] = await envoyer();
        assert.equal(premier!.ok, true, premier!.refus);
        const gestes = () =>
          compter(db, "select count(*) as n from plateforme.interventions where licence_id = $1", [
            f.pme.licence,
          ]);
        const avant = await gestes();
        assert.deepEqual(await envoyer(true), [premier], "l'aperçu relit ce qui est accordé");
        assert.deepEqual(await envoyer(), [premier], "le même envoi rend le même effet");
        assert.equal(await gestes(), avant, geste);
        // Un autre envoi est un autre geste : il s'ajoute.
        const [autre] = await accorder(db, f.s.operateur, [f.pme.licence], geste, valeurs);
        assert.equal(autre!.ok, true);
        assert.equal(await gestes(), avant + 1, geste);
      }
    });
  });

  it("en lot : l'aperçu n'écrit rien, chaque licence a son résultat, une licence ne compte qu'une fois", async () => {
    await aBlanc(async (db) => {
      const f = await unePmeFermeePourImpaye(db);
      const ajour = await unePme(db, await jourDe(db), "solo");
      await passer(db, await jourDe(db, 1));
      await payerLesDus(db).catch(() => undefined);
      const ecrits = () =>
        compter(
          db,
          `select (select count(*) from facturation.periodes_offertes)
                + (select count(*) from facturation.delais_prolonges)
                + (select count(*) from plateforme.interventions)
                + (select count(*) from facturation.demandes_retirees)
                + (select count(*) from audit.event_log) as n`,
        );
      const avant = await ecrits();
      const ids = [f.pme.licence, ajour.licence, f.pme.licence, randomUUID()];
      const apercu = await accorder(db, f.s.operateur, ids, "offrir", { mois: 1 }, true, "");
      assert.equal(await ecrits(), avant, "l'aperçu n'écrit rien");
      assert.equal(apercu.length, 3);
      assert.equal(apercu.filter((l) => l.ok).length, 2);
      const fait = await accorder(db, f.s.operateur, ids, "offrir", { mois: 1 });
      assert.deepEqual(fait, apercu, "l'aperçu disait vrai");
      assert.equal(
        await compter(
          db,
          "select count(*) as n from facturation.periodes_offertes where licence_id = any($1)",
          [ids],
        ),
        2,
      );
    });
  });

  it("délai et lectures : les deux autres avantages passent par les portes d'origine", async () => {
    await aBlanc(async (db) => {
      const f = await unePmeFermeePourImpaye(db);
      const terme = await jourDe(db, 30);
      const [l] = await accorder(db, f.s.operateur, [f.pme.licence], "delai", { jusqu_au: terme });
      assert.equal(l!.ok, true);
      assert.equal(l!.effet!.avant, await plus(db, f.fermeLe, "-1 day"));
      assert.equal(l!.effet!.apres, terme);
      assert.equal(await dossierOuvert(db, f.pme.tenant), true);
      assert.equal(
        Number((await due(db, f.pme.licence))?.ttc),
        Number(f.ttc),
        "la somme reste due",
      );
      const [encore] = await accorder(db, f.s.operateur, [f.pme.licence], "delai", {
        jusqu_au: terme,
      });
      assert.equal(encore!.refus, "refus.demande.prolongation_inutile");

      const propre = await droits(db, f.pme);
      const [lu] = await accorder(db, f.s.operateur, [f.pme.licence], "lectures", {
        nombre: 25,
        mois: (await jourDe(db)).slice(0, 7),
      });
      assert.deepEqual([lu!.effet!.avant, lu!.effet!.apres], [propre, propre + 25]);
      assert.equal(await droits(db, f.pme), propre + 25);

      await offrir(db, f.s.operateur, f.pme.licence, { mois: 1 });
      const [rien] = await accorder(db, f.s.operateur, [f.pme.licence], "delai", {
        jusqu_au: await jourDe(db, 60),
      });
      assert.equal(rien!.refus, "refus.avantage.rien_a_payer");
    });
  });

  it("demander une autre offre sans la payer ne rouvre pas un dossier fermé, et ne remet pas le délai à zéro", async () => {
    await aBlanc(async (db) => {
      const f = await unePmeFermeePourImpaye(db);
      const depuis = (await due(db, f.pme.licence))!.due_depuis;
      const montee = await demander(db, f.pme, "premium");
      assert.ok(montee.paiement, "l'autre offre reste à payer");
      assert.equal(await dossierOuvert(db, f.pme.tenant), false, "le dossier reste fermé");
      await passer(db, await jourDe(db, 1));
      assert.equal((await due(db, f.pme.licence))?.due_depuis, depuis, "le même délai");
      assert.equal(await dossierOuvert(db, f.pme.tenant), false);
      const autre = await demander(db, f.pme, "premium");
      await payer(db, f.pme, autre.paiement!.paiement_id);
      assert.equal(await dossierOuvert(db, f.pme.tenant), true, "payer rouvre");
    });
  });
});
