/**
 * Un monde d'essai pour les notes d'honoraires : une comptabilité, son expert,
 * un client sous mandat actif, un opérateur de la tour, et le taux du pack en
 * vigueur du cabinet (lu, jamais écrit — R4).
 *
 * Tout passe par `/rpc` tel que le serveur le résout (`executerRpc`), sous
 * `authenticated` avec le `sub` de la personne. Partagé par les épreuves qui
 * jouent une note de bout en bout, pour que le monde ne s'écrive qu'une fois.
 */
import { randomUUID } from "node:crypto";

import type pg from "pg";

import type { Requete } from "./db.ts";
import { matriculeDEssai } from "./matricule-d-essai.ts";
import { personnesDEssai } from "./personne-d-essai.ts";
import { refusLisible } from "./refus.ts";
import { executerRpc } from "./rpc.ts";

/** L'interrupteur de la tour qui allume les notes d'honoraires. */
export const FONCTION_NOTES = "notes_honoraires";

export interface MondeDesNotes {
  operateur: string;
  expert: string;
  intrus: string;
  cabinet: string;
  client: string;
  taux: string;
}

export async function enPersonne(db: pg.PoolClient, id: string): Promise<void> {
  await db.query("reset role");
  await db.query("set local role authenticated");
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [id]);
}

export const rpc = <T = unknown>(
  db: pg.PoolClient,
  depot: string,
  methode: string,
  args: unknown[] = [],
) => executerRpc(db, { depot, methode, args }) as Promise<T>;

/**
 * Le matricule (fictif) et l'adresse d'une organisation du décor : une note ne se numérote pas
 * sans eux.
 */
export async function identifierPourUneNote(db: pg.PoolClient, ...ids: string[]): Promise<void> {
  for (const id of ids) {
    await db.query("update identity.organizations set legal_id = $2, adresse = $3 where id = $1", [
      id,
      matriculeDEssai(),
      "1 rue de l'Essai, Tunis",
    ]);
  }
}

/** Le fichier d'un dépôt arrive : son empreinte, propre à la pièce, est scellée. */
export const sceller = (db: Requete, piece: string) =>
  db.query("select public.capture_sceller_empreinte($1, $2)", [
    piece,
    piece.replaceAll("-", "").padEnd(64, "0"),
  ]);

export async function monterLeMondeDesNotes(db: pg.PoolClient): Promise<MondeDesNotes> {
  const [operateur, expert, intrus] = [1, 2, 3].map(() => randomUUID()) as [string, string, string];
  await personnesDEssai(db, operateur, expert, intrus);
  await db.query("insert into app.platform_operators (user_id) values ($1)", [operateur]);
  const org = async (kind: string, nom: string) =>
    (
      await db.query<{ id: string }>(
        `insert into identity.organizations (kind, name, jurisdiction, currency)
         select $1, $2, o.jurisdiction, o.currency
           from (select p.jurisdiction, p.currency from ref.jurisdiction_packs p
                  where p.effective_from <= current_date
                    and (p.effective_to is null or p.effective_to > current_date)
                  order by p.jurisdiction limit 1) o
         returning id`,
        [kind, nom],
      )
    ).rows[0]!.id;
  const cabinet = await org("cabinet", "Comptabilité aux notes d'essai");
  const client = await org("pme", "Cliente aux notes d'essai");
  await identifierPourUneNote(db, cabinet, client);
  // Le jour de la plateforme se lit chez l'émetteur désigné : une note naît ce jour-là (R4, I2).
  const { rows: designe } = await db.query(
    "select 1 from facturation.emetteurs where valide_des = date '2026-01-01'",
  );
  if (designe.length === 0) {
    await db.query(
      `insert into facturation.emetteurs (organisation_id, valide_des, designe_par)
       values ($1, date '2026-01-01', $2)`,
      [await org("pme", "Emetteur d'essai"), operateur],
    );
  }
  await db.query(
    "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'expert')",
    [cabinet, expert],
  );
  await db.query(
    `insert into identity.engagements (pme_org_id, cabinet_org_id, status, starts_on)
     values ($1, $2, 'actif', current_date)`,
    [client, cabinet],
  );
  // Un taux du pack en vigueur du cabinet : lu, jamais écrit ici (R4).
  const { rows } = await db.query<{ code: string }>(
    `select t.code
       from identity.organizations o
       join ref.jurisdiction_packs p on p.jurisdiction = o.jurisdiction
        and p.effective_from <= current_date
        and (p.effective_to is null or p.effective_to > current_date)
       join ref.tva_rates t on t.pack_version_id = p.id
        and t.valid_from <= current_date and (t.valid_to is null or t.valid_to >= current_date)
      where o.id = $1
      order by t.rate desc limit 1`,
    [cabinet],
  );
  return { operateur, expert, intrus, cabinet, client, taux: rows[0]!.code };
}

/** La tour allume ou éteint les notes, sous l'opérateur. */
export async function reglerLesNotes(
  db: pg.PoolClient,
  m: MondeDesNotes,
  actif: boolean,
): Promise<unknown> {
  await enPersonne(db, m.operateur);
  return rpc(db, "tour", "reglerFonction", [
    FONCTION_NOTES,
    actif,
    actif ? "Essai : rallumage sur une base de test" : "Essai : extinction",
  ]);
}

export function brouillonDEssai(m: MondeDesNotes) {
  return {
    cabinetTenantId: m.cabinet,
    clientTenantId: m.client,
    periodeDu: "2026-11-01",
    periodeAu: "2026-11-30",
    tauxTvaCode: m.taux,
    lignes: [{ libelle: "Forfait mensuel", quantite: "1", prixUnitaire: "250" }],
  };
}

/** Le refus tel que la frontière de l'API le dit : la clé, rien d'autre. */
export async function refusDuGeste(
  db: pg.PoolClient,
  geste: () => Promise<unknown>,
): Promise<string | null> {
  await db.query("savepoint geste");
  try {
    await geste();
    await db.query("release savepoint geste");
    return null;
  } catch (erreur) {
    await db.query("rollback to savepoint geste");
    return refusLisible(erreur) ?? `non dit : ${(erreur as Error).message}`;
  }
}
