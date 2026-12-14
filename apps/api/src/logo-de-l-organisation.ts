/**
 * Le logo d'une organisation — des octets que `/rpc` ne porte pas, comme la photo de profil
 * (`photo-de-profil.ts`), dont il suit la discipline.
 *
 * **Le chemin ne vient jamais du client.** `<STOCKAGE_RACINE>/logos/<organisation>.png` :
 * l'identifiant est un uuid vérifié, et la base dit d'abord si l'appelant y a droit.
 *
 * **Écrire, c'est ré-encoder** (`fabriquerLogo`) : les octets reçus ne sont jamais gardés.
 * La porte `organisation_logo_ecrire` décide qui écrit (dirigeants, ou l'expert d'une
 * comptabilité pour la sienne) ; elle est appelée AVANT d'écrire le fichier, puis avec
 * l'empreinte une fois le fichier en place. Un refus n'écrit rien.
 *
 * **Lire, c'est un `select`** sous l'identité de l'appelant : la RLS des organisations rend
 * celles dont il est membre. Ligne absente, ou sans logo : 404.
 */

import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";

import type { Request, Response } from "express";

import { sousIdentite } from "./db.ts";
import { fabriquerLogo } from "./miniature.ts";
import { borneDeTaille, PieceTropGrosse, racine, UUID } from "./stockage.ts";

/** Ce qu'un logo pèse, avec large marge : au-delà, ce n'est pas un logo. */
const TAILLE_MAX_DU_LOGO = 8 * 1024 * 1024;

function cheminDuLogo(orgId: string): string {
  const base = racine();
  const resolu = path.resolve(base, "logos", `${orgId}.png`);
  if (!resolu.startsWith(path.join(base, "logos") + path.sep)) {
    throw new Error("chemin hors du stockage");
  }
  return resolu;
}

function organisationDe(req: Request, res: Response): string | null {
  const id = req.params["id"];
  if (typeof id !== "string" || !UUID.test(id)) {
    res.status(404).json({ erreur: "refus.introuvable.organisation" });
    return null;
  }
  return id;
}

/** La porte, sous l'identité de l'appelant : un refus de la base devient un 404. */
async function ecrireLEmpreinte(
  userId: string,
  orgId: string,
  version: string | null,
): Promise<boolean> {
  try {
    await sousIdentite(userId, (db) =>
      db.query(`select public.organisation_logo_ecrire($1, $2)`, [orgId, version]),
    );
    return true;
  } catch (erreur) {
    if ((erreur as { code?: string }).code === "42501") return false;
    throw erreur;
  }
}

async function lireLeCorps(req: Request): Promise<Buffer> {
  const morceaux: Buffer[] = [];
  await pipeline(
    req,
    borneDeTaille(TAILLE_MAX_DU_LOGO),
    new Writable({
      write(morceau: Buffer, _encodage, suite) {
        morceaux.push(morceau);
        suite();
      },
    }),
  );
  return Buffer.concat(morceaux);
}

/** `PUT /organisations/:id/logo` — poser le logo. Rend sa version (l'empreinte). */
export async function poserLeLogo(req: Request, res: Response): Promise<void> {
  const orgId = organisationDe(req, res);
  if (!orgId) return;
  const userId = req.utilisateur!.id;
  let octets: Buffer;
  try {
    octets = await lireLeCorps(req);
  } catch (erreur) {
    if (erreur instanceof PieceTropGrosse) {
      res.status(413).json({ erreur: "refus.logo.trop_gros" });
      return;
    }
    throw erreur;
  }
  let logo: Buffer | null = null;
  try {
    logo = await fabriquerLogo(octets);
  } catch {
    logo = null;
  }
  if (!logo) {
    res.status(415).json({ erreur: "refus.logo.format_refuse" });
    return;
  }
  const version = createHash("sha256").update(logo).digest("hex");
  // Le droit d'abord : la porte, rejouée avec l'empreinte en place, refuserait trop tard.
  const { rows } = await sousIdentite(userId, (db) =>
    db.query<{ ok: boolean }>(`select app.has_org_role($1, array['dirigeant', 'expert']) as ok`, [
      orgId,
    ]),
  );
  if (!rows[0]?.ok) {
    res.status(404).json({ erreur: "refus.introuvable.organisation" });
    return;
  }

  const destination = cheminDuLogo(orgId);
  await mkdir(path.dirname(destination), { recursive: true });
  const provisoire = `${destination}.${randomUUID()}.partiel`;
  try {
    await writeFile(provisoire, logo);
    await rename(provisoire, destination);
  } catch (erreur) {
    await rm(provisoire, { force: true });
    throw erreur;
  }
  if (!(await ecrireLEmpreinte(userId, orgId, version))) {
    res.status(404).json({ erreur: "refus.introuvable.organisation" });
    return;
  }
  res.status(200).json({ version });
}

/** `DELETE /organisations/:id/logo` — ôter le logo : la base d'abord, le fichier ensuite. */
export async function oterLeLogo(req: Request, res: Response): Promise<void> {
  const orgId = organisationDe(req, res);
  if (!orgId) return;
  if (!(await ecrireLEmpreinte(req.utilisateur!.id, orgId, null))) {
    res.status(404).json({ erreur: "refus.introuvable.organisation" });
    return;
  }
  await rm(cheminDuLogo(orgId), { force: true });
  res.status(204).end();
}

/** `GET /organisations/:id/logo` — le logo d'une organisation dont je suis membre. */
export async function servirLeLogo(req: Request, res: Response): Promise<void> {
  const orgId = organisationDe(req, res);
  if (!orgId) return;
  const ligne = await sousIdentite(req.utilisateur!.id, async (db) => {
    const { rows } = await db.query<{ id: string }>(
      `select id from identity.organizations where id = $1 and logo_version is not null`,
      [orgId],
    );
    return rows[0] ?? null;
  });
  if (!ligne) {
    res.status(404).json({ erreur: "refus.introuvable.organisation" });
    return;
  }
  let octets: Buffer;
  try {
    octets = await readFile(cheminDuLogo(ligne.id));
  } catch (erreur) {
    if ((erreur as NodeJS.ErrnoException).code === "ENOENT") {
      res.status(404).json({ erreur: "refus.introuvable.organisation" });
      return;
    }
    throw erreur;
  }
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Type", "image/png");
  res.setHeader("Content-Length", String(octets.length));
  res.end(octets);
}
