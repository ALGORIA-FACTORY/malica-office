/**
 * La profondeur d'un corps JSON — bornée à la porte, avant toute route.
 *
 * Aucun geste de l'application n'imbrique au-delà de quelques niveaux : au-delà, la saisie est mal
 * formée. Le parcours n'est pas récursif, et s'arrête au premier excès.
 */
import type { NextFunction, Request, Response } from "express";

/** Un invariant du transport, pas un réglage : très au-dessus de toute saisie de l'application. */
const PROFONDEUR_MAX = 64;

export function tropProfond(valeur: unknown, max = PROFONDEUR_MAX): boolean {
  let niveau: unknown[] = [valeur];
  for (let profondeur = 0; niveau.length > 0; profondeur++) {
    const suivant: unknown[] = [];
    for (const v of niveau) {
      if (typeof v !== "object" || v === null) continue;
      if (profondeur >= max) return true;
      for (const enfant of Object.values(v)) suivant.push(enfant);
    }
    niveau = suivant;
  }
  return false;
}

export function refuserUnCorpsTropProfond(req: Request, res: Response, next: NextFunction): void {
  if (!tropProfond(req.body)) return next();
  res.status(400).json({ erreur: "refus.saisie.mal_formee" });
}
