/**
 * Les captures du guide d'export d'un logiciel comptable (15 décembre 2026) — des images que
 * `/rpc` ne porte pas, comme le logo d'une organisation.
 *
 * **Hors du dépôt.** Le dépôt est public, et l'interface d'un logiciel tiers n'y entre pas :
 * les captures se déposent une fois sur le serveur, sous
 * `<STOCKAGE_RACINE>/guides/<logiciel>/<image>`. Sans elles, le guide garde ses étapes en
 * texte : une capture absente répond 404, rien d'autre.
 *
 * **Le chemin ne vient jamais du client.** Le logiciel est un code du référentiel, vérifié en
 * base sous l'identité de l'appelant ; le nom de l'image suit un motif fermé (lettres, chiffres,
 * tirets, une extension d'image). Seuls les membres connectés lisent.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";

import type { Request, Response } from "express";

import { sousIdentite } from "./db.ts";
import { racine } from "./stockage.ts";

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

/** `GET /guides/:logiciel/:image` : la capture, ou 404. */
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
      absente();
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
