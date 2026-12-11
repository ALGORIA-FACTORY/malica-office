/**
 * Des personnes d'essai qui existent.
 *
 * Une adhésion, un rôle d'opérateur, un profil, des préférences nomment une
 * personne de `auth.users` : depuis l'audit d'intégrité du 1er novembre 2026,
 * une clé étrangère le tient (`20261109090000_une_reference_nomme_ce_qui_existe`).
 * Les épreuves qui inventaient un identifiant (`randomUUID()`) pour un
 * dirigeant ou un opérateur créaient donc, sans le dire, des orphelins — la
 * base les refuse désormais. Elles créent d'abord la personne, ici.
 */
import type pg from "pg";

/** Crée, si elles n'existent pas, les personnes de ces identifiants. */
export async function personnesDEssai(
  db: Pick<pg.ClientBase, "query">,
  ...ids: string[]
): Promise<void> {
  await db.query(
    // Une personne d'essai a une adresse prouvée : les épreuves qui l'invitent
    // éprouvent l'invitation, pas la confirmation (`auth.confirmations_adresse`).
    `insert into auth.users (id, email, adresse_confirmee_le)
     select id, 'essai-' || id || '@essai.local', now() from unnest($1::uuid[]) as id
     on conflict (id) do nothing`,
    [ids],
  );
}

/**
 * La comptabilité a invité le dirigeant de la société dans Malica : une invitation acceptée,
 * envoyée par un membre de la comptabilité. C'est ce qui lui donne le droit d'attribuer un
 * abonnement à son client (`facturation.comptabilite_a_invite`, 20261231250000) ; une société
 * venue seule ne l'a pas.
 */
export async function inviteeParLaComptabilite(
  db: Pick<pg.ClientBase, "query">,
  pme: string,
  membreDeLaComptabilite: string,
): Promise<void> {
  await db.query(
    // Invitée POUR la comptabilité dont la personne est membre et qui suit la société : le fait
    // de l'arrivée (`identity.invitations.pour_cabinet`, 20261231600400).
    `insert into identity.invitations
       (tenant_id, email, role, token_hash, invited_by, expires_at, accepted_at, pour_cabinet)
     values ($1::uuid, 'dirigeant-' || $1::text || '@essai.local', 'dirigeant',
             encode(sha256(gen_random_uuid()::text::bytea), 'hex'), $2::uuid,
             now() + interval '7 days', now(),
             (select e.cabinet_org_id from identity.engagements e
                join identity.memberships m on m.tenant_id = e.cabinet_org_id and m.user_id = $2::uuid
               where e.pme_org_id = $1::uuid
               order by (e.status = 'actif') desc, e.created_at desc limit 1))`,
    [pme, membreDeLaComptabilite],
  );
}

/**
 * La société que le décor crée seule avant de la dire amenée par sa comptabilité : sa licence ne
 * garde pas d'essai. Une vraie arrivée par la comptabilité n'en ouvre pas (`facturation.licence_naitre`) ;
 * depuis que toute base neuve porte l'essai de 14 jours (20261231667300), le décor le clôt, avec le
 * motif que la base connaît pour une prise en charge.
 */
export async function sansEssai(db: Pick<pg.ClientBase, "query">, pme: string): Promise<void> {
  await db.query(
    `select facturation.essai_clore(lo.licence_id, current_date, 'prise_en_charge')
       from facturation.licence_organisations lo where lo.tenant_id = $1::uuid`,
    [pme],
  );
}
