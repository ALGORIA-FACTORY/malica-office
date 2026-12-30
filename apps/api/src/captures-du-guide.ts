/**
 * Les captures du guide d'export d'un logiciel comptable (15 décembre 2026) — des images que
 * `/rpc` ne porte pas, comme le logo d'une organisation.
 *
 * **Hors du dépôt.** Le dépôt est public, et l'interface d'un logiciel tiers n'y entre pas :
 * les captures se déposent une fois sur le serveur, sous
 * `<STOCKAGE_RACINE>/guides/<logiciel>/<image>`. Sans elles, le guide garde ses étapes en
 * texte : une étape connue sans capture répond 204, un logiciel ou un nom inconnus 404.
 *
 * **Le chemin ne vient jamais du client.** Le logiciel est un code du référentiel, vérifié en
 * base sous l'identité de l'appelant ; le nom de l'image suit un motif fermé (lettres, chiffres,
 * tirets, une extension d'image). Seuls les membres connectés lisent.
 *
 * **Déposer** (16 décembre 2026) : un opérateur de la tour pose une capture depuis la tour
 * (`PUT`). La porte `plateforme.capture_du_guide_deposer` dit d'abord s'il le peut, puis inscrit
 * le dépôt au journal de la plateforme avec l'empreinte du fichier écrit. Écrire, c'est
 * ré-encoder (`fabriquerCapture`) : les octets reçus ne sont jamais gardés.
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";

import type { Request, Response } from "express";

import { sousIdentite } from "./db.ts";
import { fabriquerCapture } from "./miniature.ts";
import { borneDeTaille, PieceTropGrosse, racine } from "./stockage.ts";

/** Ce qu'une capture d'écran pèse, avec large marge. */
const TAILLE_MAX_DE_LA_CAPTURE = 12 * 1024 * 1024;

const NOM_D_IMAGE = /^[a-z0-9][a-z0-9-]{0,39}\.(jpg|png|webp)$/;
const TYPES: Readonly<Record<string, string>> = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

function cheminDeLaCapture(logiciel: string, image: string): string {
  const base = path.join(racine(), "guides");
  const resolu = path.resolve(base, logiciel, image);
  if (!resolu.startsWith(base + path.sep)) throw new Error("chemin hors du stockage");
  return resolu;
}

/** `GET /guides/:logiciel/:image` : la capture, 204 si elle n'est pas déposée, 404 si l'adresse n'existe pas. */
export async function servirUneCapture(req: Request, res: Response): Promise<void> {
  const logiciel = req.params["logiciel"] ?? "";
  const image = req.params["image"] ?? "";
  const absente = () => res.status(404).json({ erreur: "refus.introuvable" });
  if (!NOM_D_IMAGE.test(image)) {
    absente();
    return;
  }
  const connu = await sousIdentite(req.utilisateur!.id, async (db) => {
    const { rows } = await db.query(`select 1 from logiciels_comptables_v where code = $1`, [
      logiciel,
    ]);
    return rows.length > 0;
  });
  if (!connu) {
    absente();
    return;
  }
  let octets: Buffer;
  try {
    octets = await readFile(cheminDeLaCapture(logiciel, image));
  } catch (erreur) {
    if ((erreur as NodeJS.ErrnoException).code === "ENOENT") {
      res.setHeader("Cache-Control", "no-store");
      res.status(204).end();
      return;
    }
    throw erreur;
  }
  res.setHeader("Cache-Control", "private, max-age=86400");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Type", TYPES[path.extname(image).slice(1)]!);
  res.setHeader("Content-Length", String(octets.length));
  res.end(octets);
}

/** La porte, sous l'identité de l'appelant : `false` si la base refuse (pas de la tour, inconnu). */
async function laPorte(
  userId: string,
  logiciel: string,
  image: string,
  empreinte: string | null,
): Promise<boolean> {
  try {
    await sousIdentite(userId, (db) =>
      db.query(`select plateforme.capture_du_guide_deposer($1, $2, $3)`, [
        logiciel,
        image,
        empreinte,
      ]),
    );
    return true;
  } catch (erreur) {
    const code = (erreur as { code?: string }).code;
    if (code === "42501" || code === "P0002" || code === "22023") return false;
    throw erreur;
  }
}

/** `PUT /guides/:logiciel/:image` : la tour dépose une capture. Rend son empreinte. */
export async function deposerUneCapture(req: Request, res: Response): Promise<void> {
  const logiciel = req.params["logiciel"] ?? "";
  const image = req.params["image"] ?? "";
  const userId = req.utilisateur!.id;
  const refus = () => res.status(404).json({ erreur: "refus.introuvable" });
  // Le droit d'abord, avant de lire le corps.
  if (!NOM_D_IMAGE.test(image) || !(await laPorte(userId, logiciel, image, null))) {
    req.resume();
    refus();
    return;
  }
  const morceaux: Buffer[] = [];
  try {
    await pipeline(
      req,
      borneDeTaille(TAILLE_MAX_DE_LA_CAPTURE),
      new Writable({
        write(morceau: Buffer, _encodage, suite) {
          morceaux.push(morceau);
          suite();
        },
      }),
    );
  } catch (erreur) {
    if (erreur instanceof PieceTropGrosse) {
      res.status(413).json({ erreur: "refus.capture.trop_grosse" });
      return;
    }
    throw erreur;
  }
  const extension = path.extname(image).slice(1) as "jpg" | "png" | "webp";
  let capture: Buffer | null = null;
  try {
    capture = await fabriquerCapture(Buffer.concat(morceaux), extension);
  } catch {
    capture = null;
  }
  if (!capture) {
    res.status(415).json({ erreur: "refus.capture.format_refuse" });
    return;
  }
  const empreinte = createHash("sha256").update(capture).digest("hex");
  const destination = cheminDeLaCapture(logiciel, image);
  await mkdir(path.dirname(destination), { recursive: true });
  const provisoire = `${destination}.${randomUUID()}.partiel`;
  try {
    await writeFile(provisoire, capture);
    await rename(provisoire, destination);
  } catch (erreur) {
    await rm(provisoire, { force: true });
    throw erreur;
  }
  if (!(await laPorte(userId, logiciel, image, empreinte))) {
    refus();
    return;
  }
  res.status(200).json({ empreinte });
}
