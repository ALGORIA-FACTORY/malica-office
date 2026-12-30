/**
 * Un règlement paie, d'un geste, tout ce qu'une licence a d'ouvert, et fait naître UNE facture :
 * une ligne par opération, un seul timbre (décision du CEO du 6 décembre 2026, carte « À régler »).
 *
 * Ce que l'épreuve tient : la porte (`public.reglement_preparer`) au propriétaire principal seul, une
 * licence à la fois ; le montant chiffré par la base (HT de la somme, TVA de la somme, un timbre) ;
 * la facture unique, ses lignes et son timbre ; le rejeu sans effet ; le paiement déjà réglé qui
 * périme le règlement, avant la page de carte comme après l'argent ; le chemin d'un paiement seul,
 * inchangé.
 *
 *   cd apps/api && node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/un-reglement-paie-tout-ce-que-la-licence-doit.test.ts
 */

import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import pg from "pg";

import { facturation } from "../depots/facturation.ts";

import {
  ADMIN,
  pool,
  aBlanc,
  demander,
  enPersonne,
  socle,
  regler,
  unePme,
  jourDe,
  licencier,
  offreEnCours,
  payerLesDus,
  resteDu,
} from "./decor-d-avance.ts";
import { constaterLArgent, payerEnLigne, uneOrganisation } from "./decor-de-facture.ts";

interface Paiement {
  paiement_id: string;
  objet: string;
  etat: string;
  montant_ht: string;
  montant_tva: string;
  timbre: string;
  montant_ttc: string;
}

interface Pme {
  titulaire: string;
  tenant: string;
  licence: string;
}

/** Une PME dont l'abonnement est payé, sur une licence ouverte à la facturation. */
async function unePmeAJour(db: pg.PoolClient): Promise<Pme> {
  const s = await socle(db);
  await regler(db, s, "pme", true);
  const p = await unePme(db, await jourDe(db, -3));
  await db.query("set constraints all immediate");
  await payerLesDus(db);
  return p;
}

/** Le titulaire achète une recharge du plus petit palier et en prépare le paiement. */
async function uneRecharge(db: pg.PoolClient, p: Pme): Promise<Paiement> {
  const { rows: palier } = await db.query<{ code: string }>(
    `select code from ref.recharges where effective_from <= current_date
      order by rang, effective_from desc limit 1`,
  );
  await enPersonne(db, p.titulaire);
  const { rows: r } = await db.query<{ r: { recharge_id: string } }>(
    "select public.recharge_acheter($1, $2) as r",
    [palier[0]!.code, p.tenant],
  );
  const { rows } = await db.query<{ p: Paiement }>(
    "select public.paiement_recharge_preparer($1) as p",
    [r[0]!.r.recharge_id],
  );
  await db.query("reset role");
  return rows[0]!.p;
}

/** Les recharges de la licence telles que le titulaire les lit dans ses réglages. */
async function mesRecharges(db: pg.PoolClient, p: Pme) {
  await enPersonne(db, p.titulaire);
  const miennes = (await facturation.mesRecharges(db, p.tenant)) as {
    lectures: number;
    restantes: number;
    payee: boolean;
    utilisable: boolean;
  }[];
  await db.query("reset role");
  return miennes;
}

/** Des recharges payées servent : chacune se lit payée, et toutes ses lectures sont disponibles. */
async function jugerLesRechargesPayees(db: pg.PoolClient, p: Pme, nombre: number): Promise<void> {
  const miennes = await mesRecharges(db, p);
  assert.equal(miennes.length, nombre);
  assert.deepEqual(
    miennes.map((r) => [r.payee, r.utilisable, r.restantes]),
    miennes.map((r) => [true, true, r.lectures]),
    "chaque recharge réglée est payée et ses lectures sont disponibles",
  );
}

interface ReglementAPayer {
  licence_id: string;
  societes: string[] | null;
  membres: string[];
  montant_ttc: string;
}

/** La carte, sous `qui` : par licence, ce que le bouton fera payer. */
async function aPayer(db: pg.PoolClient, qui: string): Promise<ReglementAPayer[]> {
  await enPersonne(db, qui);
  const { rows } = await db.query<ReglementAPayer>(
    "select licence_id, societes, membres, montant_ttc::text from public.reglements_a_payer()",
  );
  await db.query("reset role");
  return rows;
}

/** La porte, sous `qui`. */
async function preparer(db: pg.PoolClient, qui: string, licence: string) {
  await enPersonne(db, qui);
  // Un refus laisse la transaction à son point de sauvegarde : c'est `refus` qui rétablit le rôle.
  const { rows } = await db.query<{ r: { paiement_id: string; groupe: boolean } }>(
    "select public.reglement_preparer($1) as r",
    [licence],
  );
  await db.query("reset role");
  return rows[0]!.r;
}

async function lu(db: pg.PoolClient, id: string): Promise<Paiement> {
  const { rows } = await db.query<Paiement>(
    `select paiement_id, objet, etat, montant_ht::text, montant_tva::text, timbre::text,
            montant_ttc::text
       from facturation.paiements_en_ligne_v where paiement_id = $1`,
    [id],
  );
  return rows[0]!;
}

/** Le refus (sa clé) que lève `geste`, sous un point de sauvegarde. */
async function refus(db: pg.PoolClient, geste: () => Promise<unknown>): Promise<string | null> {
  await db.query("savepoint refus");
  try {
    await geste();
    await db.query("release savepoint refus");
    return null;
  } catch (e) {
    await db.query("rollback to savepoint refus");
    await db.query("reset role");
    return (e as Error).message;
  }
}

/** Les factures de la licence nées après le repère (les identifiants qu'elle avait déjà). */
async function facturesDe(db: pg.PoolClient, licence: string, deja: string[]) {
  const { rows } = await db.query<{
    id: string;
    nature: string;
    montant_ht: string;
    montant_tva: string;
    timbre: string;
    montant_ttc: string;
    taux_tva: string;
  }>(
    `select f.id, f.nature, f.montant_ht::text, f.montant_tva::text, f.timbre::text,
            f.montant_ttc::text, f.taux_tva::text
       from facturation.factures f
      where f.licence_id = $1 and f.id <> all($2::uuid[])
      order by f.numero`,
    [licence, deja],
  );
  return rows;
}

async function lignes(db: pg.PoolClient, facture: string) {
  const { rows } = await db.query<{ libelle: string; montant_ht: string }>(
    `select libelle, montant_ht::text from facturation.facture_lignes
      where facture_id = $1 order by ordinal`,
    [facture],
  );
  return rows;
}

/**
 * Le repère : les factures que la licence a déjà. `created_at` vaut l'heure du début de la
 * transaction de l'épreuve, il ne sépare rien.
 */
async function repereDe(db: pg.PoolClient, licence: string): Promise<string[]> {
  const { rows } = await db.query<{ id: string }>(
    "select id from facturation.factures where licence_id = $1",
    [licence],
  );
  return rows.map((x) => x.id);
}

async function nombreDeFactures(db: pg.PoolClient, licence: string): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    "select count(*)::int as n from facturation.factures where licence_id = $1",
    [licence],
  );
  return rows[0]!.n;
}

/** Ce que la base dit du jour : taux et timbre en vigueur (rien n'est écrit ici). */
async function fiscaliteDuJour(db: pg.PoolClient) {
  const { rows } = await db.query<{ taux: string; timbre: string; exposant: number }>(
    `select t.taux::text, t.timbre::text, facturation.exposant_de_la_devise(t.devise) as exposant
       from facturation.fiscalite_en_vigueur(facturation.jour_de_la_plateforme()) t`,
  );
  return rows[0]!;
}

const arrondi = (n: number, exposant: number) => Math.round(n * 10 ** exposant) / 10 ** exposant;

describe("un règlement paie tout ce que la licence doit, sur une facture", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("deux recharges : un paiement chiffré par la base, une facture, deux lignes, un timbre", async () => {
    await aBlanc(async (db) => {
      const p = await unePmeAJour(db);
      const a = await uneRecharge(db, p);
      const b = await uneRecharge(db, p);
      const avant = await nombreDeFactures(db, p.licence);

      // La carte dit d'avance ce que le bouton fera payer, sans rien écrire.
      const carte = await aPayer(db, p.titulaire);
      assert.equal(carte.length, 1);
      // Nés dans la même transaction d'épreuve, les deux paiements ont la même heure : l'ordre
      // entre eux n'est pas un fait, l'ensemble l'est.
      assert.deepEqual([...carte[0]!.membres].sort(), [a.paiement_id, b.paiement_id].sort());
      assert.equal(carte[0]!.licence_id, p.licence);
      assert.deepEqual(carte[0]!.societes, ["PME anniversaire"]);
      const { rows: aucun } = await db.query(
        "select 1 from facturation.paiements_en_ligne where licence_id = $1 and objet = 'reglement'",
        [p.licence],
      );
      assert.equal(aucun.length, 0, "la carte n'écrit rien");

      const r = await preparer(db, p.titulaire, p.licence);
      assert.equal(r.groupe, true);
      const reglement = await lu(db, r.paiement_id);
      assert.equal(reglement.objet, "reglement");
      assert.equal(
        Number(reglement.montant_ttc),
        Number(carte[0]!.montant_ttc),
        "le total annoncé",
      );
      const f = await fiscaliteDuJour(db);
      const ht = Number(a.montant_ht) + Number(b.montant_ht);
      const tva = arrondi(ht * Number(f.taux), f.exposant);
      assert.equal(Number(reglement.montant_ht), ht, "HT : la somme");
      assert.equal(Number(reglement.montant_tva), tva, "TVA : celle de la somme");
      assert.equal(Number(reglement.timbre), Number(f.timbre), "un seul timbre");
      assert.equal(
        arrondi(Number(reglement.montant_ttc), f.exposant),
        arrondi(ht + tva + Number(f.timbre), f.exposant),
      );
      assert.ok(
        Number(reglement.montant_ttc) < Number(a.montant_ttc) + Number(b.montant_ttc),
        "moins cher que deux paiements : un timbre de moins",
      );

      // La même porte, rappelée : le même règlement, pas un second.
      assert.equal((await preparer(db, p.titulaire, p.licence)).paiement_id, r.paiement_id);

      const repere = await repereDe(db, p.licence);
      await payerEnLigne(db, p.titulaire, r.paiement_id, "REF-REGLEMENT");
      await db.query("reset role");

      assert.equal(await nombreDeFactures(db, p.licence), avant + 1, "une facture, une seule");
      const [facture] = await facturesDe(db, p.licence, repere);
      assert.equal(facture!.nature, "recharge");
      assert.equal(Number(facture!.timbre), Number(f.timbre), "un timbre sur la facture");
      assert.equal(
        Number(facture!.montant_ttc),
        Number(reglement.montant_ttc),
        "facture = paiement",
      );
      assert.equal(await resteDu(db, facture!.id), 0, "née réglée");
      const l = await lignes(db, facture!.id);
      assert.equal(l.length, 2, "une ligne par recharge");
      assert.deepEqual(
        l.map((x) => Number(x.montant_ht)).sort(),
        [Number(a.montant_ht), Number(b.montant_ht)].sort(),
      );
      const { rows: rattachees } = await db.query(
        "select 1 from facturation.facture_recharges where facture_id = $1",
        [facture!.id],
      );
      assert.equal(rattachees.length, 2);

      // Les deux paiements sont réglés : ils ne se repaient pas, et le règlement est lié à sa facture.
      assert.equal((await lu(db, a.paiement_id)).etat, "paye");
      assert.equal((await lu(db, b.paiement_id)).etat, "paye");
      const { rows: regle } = await db.query<{ facture_id: string }>(
        "select facture_id from facturation.reglements_regles where reglement_id = $1",
        [r.paiement_id],
      );
      assert.equal(regle[0]?.facture_id, facture!.id);
      const { rows: audit } = await db.query<{ action: string }>(
        `select action from audit.event_log where object_id = $1
            and action in ('paiement.reglement_prepare', 'paiement.reglement_regle') order by action`,
        [r.paiement_id],
      );
      assert.deepEqual(
        audit.map((x) => x.action),
        ["paiement.reglement_prepare", "paiement.reglement_regle"],
      );
      // Un courriel : celui de la facture, qui dit toutes les lectures ; pas de reçu en plus.
      const { rows: avis } = await db.query<{ lectures: string }>(
        `select donnees ->> 'lectures' as lectures from notif.envois
          where destinataire = $1 and code = 'facture.recharge.pme' and canal = 'email'
            and sujet_cle = 'facture:' || $2`,
        [p.titulaire, facture!.id],
      );
      const { rows: lect } = await db.query<{ n: string }>(
        `select sum(r.lectures)::text as n from facturation.facture_recharges fr
           join facturation.recharges r on r.id = fr.recharge_id where fr.facture_id = $1`,
        [facture!.id],
      );
      assert.equal(avis[0]?.lectures, lect[0]!.n);
      const { rows: recu } = await db.query(
        "select 1 from notif.envois where destinataire = $1 and sujet_cle = 'paiement:' || $2",
        [p.titulaire, r.paiement_id],
      );
      assert.equal(recu.length, 0, "la facture est le reçu");

      // Le rejeu : la notification revenue, puis la reprise appelée à la main ne font rien de plus.
      await enPersonne(db, p.titulaire);
      await constaterLArgent(db, r.paiement_id, "REF-REGLEMENT");
      await db.query("reset role");
      await db.query(
        `select facturation.reglement_paye_produire(e) from facturation.paiement_evenements e
          where e.paiement_id = $1 and e.etat = 'paye'`,
        [r.paiement_id],
      );
      assert.equal(await nombreDeFactures(db, p.licence), avant + 1, "rejouer n'émet rien");
      const { rows: arg } = await db.query(
        "select 1 from facturation.paiements_a_regulariser where paiement_id = $1",
        [r.paiement_id],
      );
      assert.equal(arg.length, 0, "rien à régulariser");
    });
  });

  it("une période due et une recharge : la période s'ouvre, sa facture porte la recharge, un timbre", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await regler(db, s, "pme", true);
      const p = await unePme(db, await jourDe(db, -3));
      await db.query("set constraints all immediate");
      // La demande due de la naissance reste ouverte : elle sera payée avec la recharge.
      const { rows: due } = await db.query<{ paiement_id: string }>(
        "select d.paiement_id from facturation.demande_due_ouverte($1) d",
        [p.licence],
      );
      const periode = await lu(db, due[0]!.paiement_id);
      assert.equal(periode.objet, "montee_demandee");
      const recharge = await uneRecharge(db, p);

      const r = await preparer(db, p.titulaire, p.licence);
      assert.equal(r.groupe, true);
      const reglement = await lu(db, r.paiement_id);
      const ht = Number(periode.montant_ht) + Number(recharge.montant_ht);
      assert.equal(Number(reglement.montant_ht), ht);
      assert.equal(
        Number(reglement.timbre),
        Number(periode.timbre),
        "le timbre du devis, une fois",
      );

      const repere = await repereDe(db, p.licence);
      await payerEnLigne(db, p.titulaire, r.paiement_id, "REF-PERIODE");
      await db.query("reset role");
      await db.query("set constraints all immediate");

      const factures = await facturesDe(db, p.licence, repere);
      assert.equal(factures.length, 1, "une facture pour la période et la recharge");
      const facture = factures[0]!;
      assert.equal(Number(facture.timbre), Number(periode.timbre), "un timbre");
      assert.equal(Number(facture.montant_ht), ht);
      assert.equal(await resteDu(db, facture.id), 0, "née réglée");
      const l = await lignes(db, facture.id);
      assert.ok(l.length >= 2, "l'abonnement, puis la recharge");
      assert.match(l.at(-1)!.libelle, /^Recharge \d+ lectures/);
      const { rows: per } = await db.query(
        "select 1 from facturation.periodes_payees where paiement_id = $1 and facture_id = $2",
        [r.paiement_id, facture.id],
      );
      assert.equal(per.length, 1, "la période payée par le règlement");
      assert.equal((await lu(db, periode.paiement_id)).etat, "paye");
      assert.equal((await lu(db, recharge.paiement_id)).etat, "paye");
    });
  });

  it("deux licences d'un même titulaire : un règlement par licence, jamais à cheval", async () => {
    await aBlanc(async (db) => {
      const p = await unePmeAJour(db);
      const seconde = await uneOrganisation(db, "pme", "Seconde société");
      const licence2 = await licencier(db, seconde, p.titulaire, await jourDe(db, -3));
      await payerLesDus(db);
      const q: Pme = { titulaire: p.titulaire, tenant: seconde, licence: licence2 };
      const a1 = await uneRecharge(db, p);
      const a2 = await uneRecharge(db, p);
      const b1 = await uneRecharge(db, q);

      const carte = await aPayer(db, p.titulaire);
      assert.deepEqual(
        carte.map((c) => c.licence_id).sort(),
        [p.licence, licence2].sort(),
        "un bloc par licence",
      );
      // Chaque bloc ne porte que les paiements de SA licence.
      for (const c of carte) {
        const { rows } = await db.query<{ licence_id: string }>(
          "select distinct licence_id from facturation.paiements_en_ligne where id = any($1::uuid[])",
          [c.membres],
        );
        assert.deepEqual(
          rows.map((x) => x.licence_id),
          [c.licence_id],
        );
      }
      assert.ok(carte.find((c) => c.licence_id === licence2)!.membres.includes(b1.paiement_id));
      assert.deepEqual(
        [...carte.find((c) => c.licence_id === p.licence)!.membres].sort(),
        [a1.paiement_id, a2.paiement_id].sort(),
      );
      const r1 = await preparer(db, p.titulaire, p.licence);
      const { rows: membres } = await db.query<{ membre_id: string }>(
        "select membre_id from facturation.reglement_membres where reglement_id = $1 order by ordinal",
        [r1.paiement_id],
      );
      assert.deepEqual(
        membres.map((m) => m.membre_id).sort(),
        [a1.paiement_id, a2.paiement_id].sort(),
      );
      const r2 = await preparer(db, p.titulaire, licence2);
      assert.notEqual(r2.paiement_id, r1.paiement_id, "deux licences, deux paiements");
      const { rows: l2 } = await db.query<{ licence_id: string }>(
        "select licence_id from facturation.paiements_en_ligne where id = $1",
        [r2.paiement_id],
      );
      assert.equal(l2[0]!.licence_id, licence2);
    });
  });

  it("un seul paiement ouvert : la porte le rend tel quel, et aucun règlement ne naît", async () => {
    await aBlanc(async (db) => {
      const p = await unePmeAJour(db);
      const a = await uneRecharge(db, p);
      const r = await preparer(db, p.titulaire, p.licence);
      assert.deepEqual(r, { paiement_id: a.paiement_id, groupe: false });
      const { rows } = await db.query(
        "select 1 from facturation.paiements_en_ligne where licence_id = $1 and objet = 'reglement'",
        [p.licence],
      );
      assert.equal(rows.length, 0);
    });
  });

  it("un paiement réglé seul entre-temps : la page de carte se refuse, puis l'argent ne facture rien deux fois", async () => {
    await aBlanc(async (db) => {
      const p = await unePmeAJour(db);
      const a = await uneRecharge(db, p);
      const b = await uneRecharge(db, p);
      const r = await preparer(db, p.titulaire, p.licence);

      // Le lien du règlement est ouvert ; la recharge A est payée seule, sur un autre onglet.
      await enPersonne(db, p.titulaire);
      await db.query(
        `with cgv as (select public.paiement_cgv_accepter($1::uuid, (plateforme.cgv_en_vigueur()).id))
         select public.paiement_inscrire($1::uuid, 'lien_cree', 'clictopay', 'REF-R',
                  'https://test.clictopay.com/pay/REF-R', '{}', 'visa') from cgv`,
        [r.paiement_id],
      );
      await db.query("reset role");
      await payerEnLigne(db, p.titulaire, a.paiement_id, "REF-A");
      await db.query("reset role");
      const factures = await nombreDeFactures(db, p.licence);

      // Une nouvelle page de carte pour ce règlement : refusée, nommée.
      assert.equal(
        await refus(db, () => db.query("select public.paiement_encore_du($1)", [r.paiement_id])),
        "refus.reglement.perime",
      );
      // La porte, rappelée, ne rend plus que B.
      assert.deepEqual(await preparer(db, p.titulaire, p.licence), {
        paiement_id: b.paiement_id,
        groupe: false,
      });

      // L'argent du premier lien arrive quand même : il ne refacture pas A, se range à régulariser,
      // et reste un solde (rien d'imputé).
      await enPersonne(db, p.titulaire);
      await constaterLArgent(db, r.paiement_id, "REF-R");
      await db.query("reset role");
      assert.equal(await nombreDeFactures(db, p.licence), factures, "aucune facture de plus");
      const { rows: arg } = await db.query<{ cle: string }>(
        `select cle from facturation.paiements_a_regulariser
          where paiement_id = $1 and effet = 'reglement'`,
        [r.paiement_id],
      );
      assert.deepEqual(
        arg.map((x) => x.cle),
        ["refus.reglement.perime"],
      );
      const { rows: reste } = await db.query<{ n: string }>(
        "select facturation.paiement_reste($1)::text as n",
        [r.paiement_id],
      );
      assert.equal(Number(reste[0]!.n), Number((await lu(db, r.paiement_id)).montant_ttc));
    });
  });

  it("seul le propriétaire principal prépare et lit un règlement", async () => {
    await aBlanc(async (db) => {
      const p = await unePmeAJour(db);
      await uneRecharge(db, p);
      await uneRecharge(db, p);
      const r = await preparer(db, p.titulaire, p.licence);

      // Le titulaire d'une autre licence : propriétaire principal ailleurs, pas ici.
      const q = await unePmeAJour(db);
      const autre = q.titulaire;
      assert.equal(
        await refus(db, () => preparer(db, autre, p.licence)),
        "refus.reserve.proprietaire_principal",
      );
      await enPersonne(db, autre);
      const { rows: vus } = await db.query(
        `select 1 from facturation.paiements_en_ligne where id = $1
         union all select 1 from facturation.reglement_membres where reglement_id = $1`,
        [r.paiement_id],
      );
      await db.query("reset role");
      assert.equal(vus.length, 0, "rien ne se lit hors du titulaire");
      // Et une licence sans rien d'ouvert : un refus nommé, pas un règlement vide.
      assert.equal(
        await refus(db, () => preparer(db, q.titulaire, q.licence)),
        "refus.reglement.rien_a_regler",
      );
    });
  });

  it("les recharges d'un règlement servent dès qu'il est payé, comme une recharge payée seule", async () => {
    await aBlanc(async (db) => {
      // Le témoin : une recharge payée seule donne ses lectures.
      const temoin = await unePmeAJour(db);
      const seule = await uneRecharge(db, temoin);
      await payerEnLigne(db, temoin.titulaire, seule.paiement_id, "REF-SEULE");
      await db.query("reset role");
      await jugerLesRechargesPayees(db, temoin, 1);

      const p = await unePmeAJour(db);
      await uneRecharge(db, p);
      await uneRecharge(db, p);
      assert.ok(
        (await mesRecharges(db, p)).every((r) => !r.utilisable),
        "avant le paiement, aucune ne sert",
      );
      const r = await preparer(db, p.titulaire, p.licence);
      assert.equal(r.groupe, true);
      await payerEnLigne(db, p.titulaire, r.paiement_id, "REF-DEUX");
      await db.query("reset role");
      assert.equal((await lu(db, r.paiement_id)).etat, "paye");
      await jugerLesRechargesPayees(db, p, 2);
    });
  });

  it("une montée réglée avec des recharges ouvre l'offre et donne les lectures des recharges", async () => {
    await aBlanc(async (db) => {
      const p = await unePmeAJour(db);
      await uneRecharge(db, p);
      await uneRecharge(db, p);
      assert.ok((await demander(db, p, "team")).paiement, "la montée se paie");
      const r = await preparer(db, p.titulaire, p.licence);
      assert.equal(r.groupe, true);
      await payerEnLigne(db, p.titulaire, r.paiement_id, "REF-MONTEE");
      await db.query("reset role");
      await db.query("set constraints all immediate");
      assert.equal(await offreEnCours(db, p), "team", "l'offre payée est ouverte");
      assert.deepEqual(await aPayer(db, p.titulaire), [], "plus rien à régler");
      await jugerLesRechargesPayees(db, p, 2);
    });
  });
});
