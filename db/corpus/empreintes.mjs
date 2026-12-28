/**
 * L'encodeur du corpus, pour les scripts : le modele en vigueur, et l'encodage par lots.
 *
 * L'appel lui-meme est celui du serveur (`apps/api/src/malica/conseil/encodeur.ts`) : le corpus et
 * les questions passent par le meme code, le meme modele, la meme dimension. Les scripts payants
 * ne tournent donc que sur une machine de Google Cloud, qui a le jeton (`infra/deployer.sh --corpus`).
 */
import { encoderUnTexte } from "../../apps/api/src/malica/conseil/encodeur.ts";

/** Les textes encodes en meme temps. Chacun est un appel. */
export const LOT = 10;

/** Les refus passagers : trop d'appels, ou un service occupe. */
const PASSAGERS = new Set([429, 500, 502, 503, 504]);
const ESSAIS = 6;

/** Le modele, son tarif et son adresse viennent de la base. Jamais d'une constante. R8. */
export async function modeleEnVigueur(client) {
  const { rows } = await client.query("select * from app.encodeur_du_corpus()");
  if (rows.length === 0) {
    throw new Error(
      "aucun modele d'empreinte en vigueur dans agents.model_pricing (role='embedding'). " +
        "Ajoutez-en un par migration : le modele ne se choisit pas dans le code.",
    );
  }
  return rows[0];
}

async function encoderUn(texte, cote, reglage, attendre) {
  for (let essai = 1; ; essai += 1) {
    let jetons = null;
    try {
      const vecteur = await encoderUnTexte(texte, cote, reglage, (n) => {
        jetons = n;
      });
      // Sans compte de jetons, aucun plafond ne mordrait.
      if (!(jetons > 0)) throw new Error("le fournisseur n'a pas dit combien de jetons il facture");
      return { vecteur, jetons };
    } catch (e) {
      if (essai === ESSAIS || !PASSAGERS.has(e?.statut)) throw e;
      await attendre(1000 * 2 ** essai);
    }
  }
}

/**
 * Encode les textes d'un lot, cote « document » ou « question ». Rend un resultat PAR texte :
 * `{ vecteur, jetons }`, ou `{ erreur }`. Un texte refuse ne perd pas ceux qui sont deja payes.
 */
export async function encoder(
  textes,
  cote,
  modele,
  attendre = (ms) => new Promise((fini) => setTimeout(fini, ms)),
) {
  const reglage = {
    model: modele.model,
    dimensions: modele.dimensions,
    url: modele.url,
    delaiMs: modele.delai_ms,
  };
  const rendus = await Promise.allSettled(
    textes.map((texte) => encoderUn(texte, cote, reglage, attendre)),
  );
  return rendus.map((r) => (r.status === "fulfilled" ? r.value : { erreur: r.reason }));
}

/** L'empreinte d'une question, ou l'erreur. */
export async function empreinteDe(question, modele) {
  const [r] = await encoder([question], "question", modele);
  if (r.erreur) throw r.erreur;
  return r.vecteur;
}
