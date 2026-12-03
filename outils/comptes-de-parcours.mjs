/**
 * Lecteur UNIQUE des comptes de parcours (jeu de données, Playwright, Maestro,
 * captures, épreuves). Le mot de passe n'est jamais suivi par git :
 *
 *   0. MALICA_COMPTES_MODELE=1 : le modèle suivi seul (CI sur base jetable,
 *      tests) — choix explicite, jamais un repli silencieux ;
 *   1. MALICA_COMPTES_MOT_DE_PASSE (variable d'environnement), sinon
 *   2. outils/comptes-de-parcours.json (fichier local, ignoré par git, même
 *      forme que comptes-de-parcours.exemple.json), sinon une erreur claire.
 *
 * Les adresses et dossiers viennent du fichier local s'il existe, du modèle sinon.
 */
import { existsSync, readFileSync } from "node:fs";

const LOCAL = new URL("./comptes-de-parcours.json", import.meta.url);
const MODELE = new URL("./comptes-de-parcours.exemple.json", import.meta.url);

/** @returns {{ motDePasse: string, dirigeant: { email: string, dossier: string }, expert: { email: string, cabinet: string } }} */
export function chargerComptes(env = process.env) {
  const modele = JSON.parse(readFileSync(MODELE, "utf8"));
  if (env["MALICA_COMPTES_MODELE"] === "1") return modele; // choix explicite : le modèle seul
  const local = existsSync(LOCAL) ? JSON.parse(readFileSync(LOCAL, "utf8")) : null;
  const base = local ?? modele;
  const motDePasse = env["MALICA_COMPTES_MOT_DE_PASSE"] || local?.motDePasse;
  if (motDePasse) return { ...base, motDePasse };
  throw new Error(
    "Mot de passe des comptes de parcours introuvable : définissez MALICA_COMPTES_MOT_DE_PASSE, " +
      "ou créez outils/comptes-de-parcours.json (non suivi, voir comptes-de-parcours.exemple.json), " +
      "ou MALICA_COMPTES_MODELE=1 pour une base jetable.",
  );
}
