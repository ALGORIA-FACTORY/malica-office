/**
 * L'envoi d'une invitation que la base vient d'émettre — un seul chemin pour les quatre gestes :
 * le contact d'un dossier, la comptabilité d'une société, un membre d'équipe, un comptable interne.
 *
 * Si Brevo est configuré, le courriel part aussitôt ; sinon, ou s'il échoue, l'invitation vaut
 * quand même et le lien se transmet à la main. `courriel` dit lequel des trois s'est produit :
 * l'écran n'annonce « envoyée » que sur `envoye`.
 */
import type { InvitationEnvoyee, InvitationParLien } from "@malica/socle/ports/repositories";

import { preuveDInvitation } from "../auth.ts";
import { configurationCourriel } from "../courriel/brevo.ts";
import {
  envoyerInvitation,
  LANGUE_DES_INVITATIONS,
  type CarteDInvitation,
  type DestinataireDInvitation,
} from "../courriel/invitation.ts";
import { libelle, libellesDuCourriel } from "../courriel/libelles.ts";
import type { Requete } from "../db.ts";

/** Ce que le lien fait rejoindre, vu par qui le tient ; null pour un jeton inconnu. */
export async function lireInvitationParLien(
  db: Requete,
  jeton: string,
): Promise<InvitationParLien | null> {
  const { rows } = await db.query<{ r: InvitationParLien | null }>(
    `select public.invitation_par_lien_lire($1) as r`,
    [jeton],
  );
  return rows[0]?.r ?? null;
}

/** La carte de l'invitation que l'on vient d'émettre (maquettes E06, E07). */
async function carteDInvitation(db: Requete, jeton: string): Promise<CarteDInvitation | null> {
  const { rows } = await db.query<{ c: CarteDInvitation | null }>(
    "select notif.carte_d_invitation($1) as c",
    [jeton],
  );
  return rows[0]?.c ?? null;
}

export async function envoyerLInvitation(
  db: Requete,
  emise: { email: string; jeton: string; expiresAt: string },
  pour: DestinataireDInvitation,
): Promise<Pick<InvitationEnvoyee, "courriel" | "lien">> {
  let config: ReturnType<typeof configurationCourriel>;
  try {
    config = configurationCourriel(process.env);
  } catch (e) {
    console.error(`[invitation] configuration du courriel : ${(e as Error).message}`);
    return { courriel: "echec", lien: null };
  }
  if (!config) return { courriel: "non_configure", lien: null };
  const noms = await lireInvitationParLien(db, emise.jeton);
  const libelles = await libellesDuCourriel(db, LANGUE_DES_INVITATIONS);
  return envoyerInvitation(
    {
      cabinet: noms?.cabinet ?? libelle(libelles, "invitation.cabinetInconnu"),
      pme: noms?.pme ?? "",
      email: emise.email,
      jeton: emise.jeton,
      preuve: preuveDInvitation(emise.jeton),
      expireLe: new Date(emise.expiresAt),
      pour,
      libelles,
      carte: await carteDInvitation(db, emise.jeton),
    },
    config,
  );
}

/** Une invitation d'équipe telle que la base l'émet : le jeton n'est rendu qu'ici, une fois. */
export type InvitationDEquipeEmise = Omit<InvitationEnvoyee, "courriel" | "lien">;

/** Émet par la porte `sql` l'invitation d'un membre d'équipe, puis l'envoie. */
export async function inviterUnMembre(
  db: Requete,
  sql: string,
  args: unknown[],
): Promise<InvitationEnvoyee> {
  const { rows } = await db.query<{ r: InvitationDEquipeEmise }>(sql, args);
  const r = rows[0]?.r;
  if (!r) throw new Error("invitation.non_creee");
  return envoyerAUnMembre(db, r);
}

/** Envoie l'invitation d'équipe qu'une porte vient d'émettre. */
export async function envoyerAUnMembre(
  db: Requete,
  emise: InvitationDEquipeEmise,
): Promise<InvitationEnvoyee> {
  return {
    ...emise,
    deja: Boolean(emise.deja),
    ...(await envoyerLInvitation(db, emise, "membre")),
  };
}
