/**
 * Le rejeu d'un script (`Scenario`) par les vraies portes de la base : le robot qui passe et dont
 * le dû est payé le jour même, les gestes du client (montée, descente, résiliation, annuel, place,
 * comptabilité), et le constat, après chaque geste, de l'état de chaque facture (I28). Le script
 * est le MÊME que celui que rejoue `simuler` : la base et la référence ne se parlent jamais.
 *
 * Deux façons de dater un geste, parce que la base ne remonte pas le temps : les portes de l'écran
 * (montée, résiliation, annuel…) datent du jour de la plateforme, donc d'aujourd'hui ; le robot
 * passe à n'importe quel jour. Un script place donc ses gestes de client à `aujourdhui` et ses
 * passages du robot où il veut.
 */
import {
  demander,
  enPersonne,
  jourDe,
  offreEnCours,
  payer,
  regler,
  type Pme,
  type Socle,
} from "../decor-d-avance.ts";

import {
  archiverUneSociete,
  auJourDeLaPlateforme,
  immediat,
  nombreDeFactures,
  payerCeQuiResteOuvert,
  souscrireAnnuel,
  tour,
  payerDeuxFoisUnReleve,
  payerUneSecondeFois,
  retablirUneSociete,
  retirerUnePlace,
  societesComptees,
  uneSocieteDePlus,
  unNouveauDirigeant,
  unePlace,
  uneComptabilite,
  uneComptabiliteSansAcces,
  type Comptabilite,
  type Db,
} from "./decor.ts";
import type { Execution, Point } from "./invariants.ts";
import { photographier } from "./observer.ts";
import type { Etape, Jour, Scenario } from "./reference.ts";

export class NonJouable extends Error {}

/** Un geste de la porte de l'écran, refusé par la base : le refus nomme la raison. */
async function essayer<T>(db: Db, geste: () => Promise<T>): Promise<{ ok: T } | { refus: string }> {
  await db.query("savepoint geste_de_l_ecran");
  try {
    const ok = await geste();
    await db.query("release savepoint geste_de_l_ecran");
    return { ok };
  } catch (e) {
    await db.query("rollback to savepoint geste_de_l_ecran");
    await db.query("reset role");
    return { refus: (e as Error).message.split("\n")[0]! };
  }
}

export interface Monde {
  s: Socle;
  p: Pme;
  /** Les écritures directes de comptabilité se font AVANT l'ouverture des périmètres de cabinet. */
  armerLesCabinets?: ((db: Db) => Promise<void>) | undefined;
}

/** Joue le script et rend l'exécution : de quoi juger, sans rien conclure. */
export async function jouer(
  db: Db,
  sc: Scenario,
  m: Monde,
  attributs: Execution["attributs"] = {},
): Promise<Execution> {
  const { p, s } = m;
  const points: Point[] = [];
  const photos: Array<Map<string, string>> = [];
  const etapesRefusees: number[] = [];
  let remboursementsVoulus = 0;
  let robotSansFacture = true;
  let cab: Comptabilite | undefined;
  // Le robot passe aux jours LITTÉRAUX du script, passés compris (R1) : une licence née il y a n jours
  // a payé sa première période à sa naissance, la deuxième à sa frontière, chacune par son passage.
  // Un jour ne passe qu'une fois. Ramener tous les passages passés à aujourd'hui collait plusieurs
  // paiements en un seul passage : un défaut du rejeu, pas de la base.
  const aujourdhui = await jourDe(db);
  const dejaPasses = new Set<Jour>();

  // La comptabilité inscrite par écriture directe précède l'ouverture des périmètres.
  for (const e of sc.etapes) {
    if (e.quoi === "cabinet_en_place") cab = await uneComptabilite(db, p, e.jour, e.offre);
  }
  if (m.armerLesCabinets) await m.armerLesCabinets(db);

  const photo = async () => photos.push(await photographier(db, p.licence));
  const lePointDeLOffre = async (etape: string, attendu: string): Promise<void> => {
    points.push({ invariant: "I9", etape, attendu, observe: await offreEnCours(db, p) });
  };

  // Les sociétés en plus que le script a ajoutées, dans l'ordre ; une archivée ne compte plus (SOC-05).
  const societesEnPlus: Array<{ id: string; archivee: boolean }> = [];
  const societesVivantes = (): number => 1 + societesEnPlus.filter((x) => !x.archivee).length;
  const leCompteDesSocietes = async (etape: string): Promise<void> => {
    points.push({
      invariant: "I34",
      etape,
      attendu: String(societesVivantes()),
      observe: String(await societesComptees(db, p.licence)),
    });
  };

  let gestesDecales = 0;
  for (const [i, e] of sc.etapes.entries()) {
    // T14 : la session de chaque geste lit un autre fuseau que la plateforme (au moins un jour
    // d'écart). Le constat, lui, se lit toujours au fuseau de la plateforme.
    if (sc.fuseauDeSession) {
      await db.query("select set_config('TimeZone', $1, true)", [sc.fuseauDeSession]);
      await verifierLeDecalage(sc.fuseauDeSession);
      gestesDecales += 1;
    }
    await jouerUneEtape(e, i);
    if (sc.fuseauDeSession)
      await db.query("select set_config('TimeZone', plateforme.fuseau_de_la_plateforme(), true)");
    await photo();
  }
  // Chaque geste a été joué sous la session décalée : un seul oubli rend le cas muet (T14).
  if (sc.fuseauDeSession && gestesDecales !== sc.etapes.length)
    throw new Error(
      `${gestesDecales} geste(s) sur ${sc.etapes.length} joué(s) sous le fuseau de session`,
    );
  await immediat(db);
  return {
    licence: p.licence,
    scenario: sc,
    ...(cab ? { comptabilite: cab } : {}),
    robotSansFacture,
    points,
    photos,
    etapesRefusees,
    ...(remboursementsVoulus ? { remboursementsVoulus } : {}),
    attributs,
  };

  async function jouerUneEtape(e: Etape, i: number): Promise<void> {
    switch (e.quoi) {
      case "passage": {
        const jour = e.jour;
        if (dejaPasses.has(jour)) return;
        dejaPasses.add(jour);
        const avant = await nombreDeFactures(db, p.licence, cab?.cabinet);
        robotSansFacture =
          (await tour(db, p.licence, jour, cab, e.payer !== false)) && robotSansFacture;
        if (e.payer === false)
          points.push({
            invariant: "I5",
            etape: `le passage impayé du ${jour}`,
            attendu: String(avant),
            observe: String(await nombreDeFactures(db, p.licence, cab?.cabinet)),
          });
        return;
      }
      case "monter": {
        const avant = await offreEnCours(db, p);
        const r = await essayer(db, () => demander(db, p, e.offre));
        await db.query("reset role");
        if ("refus" in r) {
          etapesRefusees.push(i);
          return;
        }
        if (!r.ok.paiement) return;
        await lePointDeLOffre(`la montée vers ${e.offre} n'est pas encore payée`, avant);
        await payer(db, p, r.ok.paiement.paiement_id);
        await lePointDeLOffre(`la montée vers ${e.offre} est payée`, e.offre);
        return;
      }
      case "descendre": {
        const avant = await nombreDeFactures(db, p.licence);
        const r = await essayer(db, () => demander(db, p, e.offre));
        await db.query("reset role");
        if ("refus" in r) etapesRefusees.push(i);
        points.push({
          invariant: "I30",
          etape: `programmer la descente vers ${e.offre}`,
          attendu: String(avant),
          observe: String(await nombreDeFactures(db, p.licence)),
        });
        return;
      }
      case "annuler_la_descente":
        await guichet("select public.descente_annuler($1)", i);
        return;
      case "resilier":
        await guichet("select public.abonnement_resilier($1)", i);
        return;
      case "annuler_la_resiliation":
        await guichet("select public.abonnement_resiliation_annuler($1)", i);
        return;
      case "reactiver":
        // La réactivation a lieu le jour dit, des mois après la fin de la période payée. Le geste
        // lit le jour de la plateforme (décalé, voir auJourDeLaPlateforme) ; la demande à payer que
        // le moteur pose « sur le champ » lit, elle, l'heure de la base : elle ne voit pas ce jour.
        // Le robot repasse donc le MÊME jour, comme il le ferait au passage suivant (le moteur écrit
        // cet échec à l'audit et laisse le robot réessayer), puis la société paie ce qui est dû.
        await auJourDeLaPlateforme(db, e.jour, () =>
          guichet("select public.abonnement_reactiver($1)", i),
        );
        robotSansFacture = (await tour(db, p.licence, e.jour, cab, true)) && robotSansFacture;
        return;
      case "annuel": {
        const refus = await souscrireAnnuel(db, p);
        if (refus) etapesRefusees.push(i);
        else await payerCeQuiResteOuvert(db, p.licence, p.titulaire);
        return;
      }
      case "place":
        await unePlace(db, p.tenant);
        await payerCeQuiResteOuvert(db, p.licence, p.titulaire);
        return;
      case "societe": {
        const avant = await compter(
          "select count(*)::int as n from facturation.licence_organisations where licence_id = $1",
          [p.licence],
        );
        const id = await uneSocieteDePlus(db, p.licence);
        societesEnPlus.push({ id, archivee: false });
        const apres = await compter(
          "select count(*)::int as n from facturation.licence_organisations where licence_id = $1",
          [p.licence],
        );
        temoin(apres === avant + 1, `la société en plus n'est pas rattachée (${avant} → ${apres})`);
        await payerCeQuiResteOuvert(db, p.licence, p.titulaire);
        await leCompteDesSocietes(`la société en plus du ${e.jour} est comptée`);
        return;
      }
      case "societe_archivee": {
        const vivante = [...societesEnPlus].reverse().find((x) => !x.archivee);
        if (!vivante) throw new Error("aucune société en plus à archiver");
        const avant = await nombreDeFactures(db, p.licence, cab?.cabinet);
        await archiverUneSociete(db, s.operateur, vivante.id);
        vivante.archivee = true;
        // Archiver ne fait rien payer : si la base demandait un paiement, il serait réglé ici et
        // la facture qui en naîtrait ferait tomber le point.
        await payerCeQuiResteOuvert(db, p.licence, p.titulaire);
        await leCompteDesSocietes(`la société archivée le ${e.jour} ne compte plus`);
        points.push({
          invariant: "I34",
          etape: `archiver la société le ${e.jour} n'écrit aucune facture`,
          attendu: String(avant),
          observe: String(await nombreDeFactures(db, p.licence, cab?.cabinet)),
        });
        return;
      }
      case "societe_retablie": {
        const archivee = [...societesEnPlus].reverse().find((x) => x.archivee);
        if (!archivee) throw new Error("aucune société archivée à rétablir");
        await retablirUneSociete(db, s.operateur, archivee.id);
        archivee.archivee = false;
        await payerCeQuiResteOuvert(db, p.licence, p.titulaire);
        await leCompteDesSocietes(`la société rétablie le ${e.jour} recompte`);
        return;
      }
      case "place_retiree": {
        const sql =
          "select count(*)::int as n from identity.memberships where tenant_id = $1 and role = 'collaborateur'";
        const avant = await compter(sql, [p.tenant]);
        await retirerUnePlace(db, p.tenant);
        const apres = await compter(sql, [p.tenant]);
        temoin(apres === avant - 1, `la place n'est pas retirée (${avant} → ${apres})`);
        return;
      }
      case "cabinet_arrive": {
        if (e.jour < "2026-10-20")
          throw new NonJouable(`la base refuse une comptabilité datée du ${e.jour}`);
        const { cabinet, expert } = await uneComptabiliteSansAcces(db, p, sc.ancre);
        await enPersonne(db, expert);
        const acces = (
          await db.query<{ id: string }>("select public.acces_proposer($1, $2, $3) as id", [
            cabinet,
            p.tenant,
            e.offre,
          ])
        ).rows[0]!.id;
        await enPersonne(db, p.titulaire);
        await db.query("select public.acces_repondre($1, true)", [acces]);
        await db.query("reset role");
        await immediat(db);
        cab = { cabinet, expert, acces };
        return;
      }
      case "cabinet_en_place":
        return;
      case "perimetre_coupe": {
        const sql = "select count(*)::int as n from plateforme.reglages_facturation_auto";
        const avant = await compter(sql, []);
        await regler(db, s, e.perimetre, false);
        const apres = await compter(sql, []);
        temoin(
          apres === avant + 1,
          `le périmètre ${e.perimetre} n'est pas coupé (${avant} → ${apres})`,
        );
        return;
      }
      case "transmettre": {
        const nouveau = await unNouveauDirigeant(db, p.tenant);
        await enPersonne(db, p.titulaire);
        const r = await essayer(db, () =>
          db.query("select public.licence_transmettre($1, $2)", [p.tenant, nouveau]),
        );
        await db.query("reset role");
        if ("refus" in r) {
          etapesRefusees.push(i);
          return;
        }
        const lu = await db.query<{ titulaire: string }>(
          "select titulaire from facturation.licences where id = $1",
          [p.licence],
        );
        temoin(lu.rows[0]?.titulaire === nouveau, "la licence n'a pas changé de titulaire");
        p.titulaire = nouveau;
        await payerCeQuiResteOuvert(db, p.licence, p.titulaire);
        return;
      }
      case "paiement_en_double": {
        await db.query("reset role");
        // Le DERNIER paiement ouvert, celui que la référence rejoue : la période payée qui commence le
        // plus tard. Les paiements d'un script naissent dans une même transaction, donc au même
        // `cree_le` : trier sur lui désignerait n'importe lequel. À début égal, le numéro de facture.
        const { rows } = await db.query<{ id: string }>(
          `select p.id from facturation.paiements_en_ligne p
             join facturation.periodes_payees pp on pp.paiement_id = p.id
             join facturation.factures f on f.id = pp.facture_id
            where p.licence_id = $1 and p.objet <> 'releve'
            order by pp.du desc, f.numero desc limit 1`,
          [p.licence],
        );
        if (!rows[0]) throw new Error("aucun paiement à payer deux fois");
        await payerUneSecondeFois(db, p.titulaire, rows[0].id);
        await immediat(db);
        return;
      }
      case "solde_rembourse": {
        await enPersonne(db, s.operateur);
        const r = await essayer(db, () =>
          db.query("select plateforme.solde_rembourser($1, null, 'REF-REMB', 'double paiement')", [
            p.licence,
          ]),
        );
        await db.query("reset role");
        if ("refus" in r) etapesRefusees.push(i);
        else remboursementsVoulus += 1;
        await immediat(db);
        return;
      }
      case "releve_repaye":
        if (!cab) throw new Error("aucun relevé à payer deux fois");
        await payerDeuxFoisUnReleve(db, cab);
        return;
      case "cabinet_change": {
        if (!cab) throw new Error("aucune comptabilité dont changer la part");
        const comptable = cab;
        await enPersonne(db, comptable.expert);
        const r = await essayer(
          db,
          async () =>
            (
              await db.query<{ r: { acces_id?: string; effet?: string } }>(
                "select public.acces_changer_offre($1, $2) as r",
                [comptable.acces, e.offre],
              )
            ).rows[0]!.r,
        );
        await db.query("reset role");
        if ("refus" in r) {
          etapesRefusees.push(i);
          return;
        }
        // Une baisse attend l'accord du dirigeant : il l'accorde sur-le-champ.
        const proposee = (
          await db.query<{ id: string }>(
            `select id from facturation.acces_descentes
              where acces_id = $1 and statut = 'propose' order by created_at desc limit 1`,
            [comptable.acces],
          )
        ).rows[0];
        if (proposee) {
          await enPersonne(db, p.titulaire);
          await db.query("select public.acces_descente_repondre($1, true)", [proposee.id]);
          await db.query("reset role");
        }
        if (r.ok.acces_id) cab = { ...comptable, acces: r.ok.acces_id };
        await immediat(db);
        return;
      }
      case "cabinet_part":
        if (!cab) throw new Error("aucune comptabilité à détacher");
        await enPersonne(db, cab.expert);
        await db.query("select public.acces_arreter($1)", [cab.acces]);
        await db.query("reset role");
        await immediat(db);
        return;
      case "suspendre":
        await enPersonne(db, s.operateur);
        await db.query("select plateforme.suspendre($1, 'recette', 'x')", [p.licence]);
        await db.query("reset role");
        return;
      case "reprendre":
        await enPersonne(db, s.operateur);
        await db.query("select plateforme.reprendre($1, 'recette')", [p.licence]);
        await db.query("reset role");
        return;
    }
  }

  /**
   * Le décalage doit être RÉEL : si la session lit un fuseau autre que celui de la plateforme, son
   * jour (`current_date`) n'est pas celui de la plateforme. Sinon le cas ne prouve rien (T14).
   */
  async function verifierLeDecalage(fuseau: string): Promise<void> {
    const { rows } = await db.query<{ memeFuseau: boolean; jourDeSession: string }>(
      'select $1 = plateforme.fuseau_de_la_plateforme() as "memeFuseau", current_date::text as "jourDeSession"',
      [fuseau],
    );
    if (!rows[0]!.memeFuseau && rows[0]!.jourDeSession === aujourdhui)
      throw new Error(
        `le fuseau de session ${fuseau} ne décale pas le jour de la plateforme (${aujourdhui})`,
      );
  }

  /** Un geste dont l'effet n'est pas constaté ne prouve rien : le cas est en erreur, jamais muet. */
  function temoin(constate: boolean, message: string): void {
    if (!constate) throw new Error(`geste sans effet : ${message}`);
  }

  async function compter(sql: string, valeurs: unknown[]): Promise<number> {
    await db.query("reset role");
    return (await db.query<{ n: number }>(sql, valeurs)).rows[0]!.n;
  }

  /** Une porte de l'écran qui prend la société (`tenant`) : un refus est noté, jamais avalé. */
  async function guichet(sql: string, i: number): Promise<void> {
    await enPersonne(db, p.titulaire);
    const r = await essayer(db, () => db.query(sql, [p.tenant]));
    await db.query("reset role");
    if ("refus" in r) etapesRefusees.push(i);
  }
}
