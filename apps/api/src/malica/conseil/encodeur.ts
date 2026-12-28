/**
 * L'ENCODEUR DU CORPUS : un texte, son empreinte. Un seul endroit, pour les deux côtés.
 *
 * Le corpus (`db/corpus/vectoriser.mjs`) et la question (`corpus.ts`) doivent passer par le MÊME
 * modèle, dans la MÊME dimension. Deux appels écrits séparément finissent par diverger, et le
 * résultat n'est pas dégradé : il n'a plus de sens. Le modèle, la dimension, l'adresse et le délai
 * viennent de la base (`app.encodeur_du_corpus`), jamais d'ici.
 *
 * LE CÔTÉ. Une question et l'article qui y répond n'ont ni la même forme ni les mêmes mots ;
 * Google corrige cet écart si on lui dit de quel côté on est (`task_type`).
 *
 * UN TEXTE PAR APPEL : un lot refusé perdrait tous ses textes, et le coût se lit texte par texte.
 *
 * L'ACCÈS : le jeton de la machine (`acces-fournisseur.ts`), sans aucune clé. Hors de Google Cloud
 * il n'y en a pas : l'encodeur le dit, et la recherche se fait par les mots.
 */
import { coupeEnRoute } from "../lecture/depense.ts";
import { jetonDeLaMachine } from "../lecture/acces-fournisseur.ts";

/** Comment appeler l'encodeur en vigueur : la base le dit. */
export interface ReglageDeLEncodeur {
  readonly model: string;
  readonly dimensions: number;
  readonly url: string;
  readonly delaiMs: number;
}

/** Pourquoi l'encodeur a échoué : une classe par réglage ou par panne à vérifier. */
export type CauseDeLEncodeur =
  "encodeur_non_configure" | "encodeur_injoignable" | "encodeur_refus_http" | "encodeur_dimension";

/**
 * L'encodeur a échoué. `message` garde le détail pour le journal ; `diagnostic`
 * est la seule phrase qui peut sortir du serveur (vers le modèle, donc vers la
 * personne) : une cause et un réglage à vérifier, jamais le jeton, l'adresse ni
 * le corps de la réponse du fournisseur.
 */
export class EncodeurEnEchec extends Error {
  readonly diagnostic: string;
  /** La classe de cause, nommée au journal du serveur (voir `assistant/cause-de-la-panne.ts`). */
  readonly classe: CauseDeLEncodeur;
  /** Le statut HTTP du refus, seul morceau de la réponse du fournisseur que le journal garde. */
  readonly statut: number | null;
  /**
   * Le NOM de l'erreur réseau sous-jacente (`TimeoutError` pour le délai,
   * `TypeError` pour un hôte injoignable) : il sépare les deux sans rien citer.
   */
  readonly erreur: string | null;
  constructor(
    message: string,
    diagnostic: string,
    classe: CauseDeLEncodeur,
    precision: { statut?: number; erreur?: string } = {},
  ) {
    super(message);
    this.name = "EncodeurEnEchec";
    this.diagnostic = diagnostic;
    this.classe = classe;
    this.statut = precision.statut ?? null;
    this.erreur = precision.erreur ?? null;
  }
}

const COTES = { document: "RETRIEVAL_DOCUMENT", question: "RETRIEVAL_QUERY" } as const;

export async function encoderUnTexte(
  texte: string,
  cote: keyof typeof COTES,
  reglage: ReglageDeLEncodeur,
  /** Reçoit la consommation dès que la réponse est payée, qu'elle serve ou non. */
  surUsage: (
    jetons: number | null,
    latencyMs: number,
    coupe?: boolean,
  ) => Promise<void> | void = () => {},
): Promise<number[]> {
  const jeton = await jetonDeLaMachine(reglage.url);
  if (!jeton) {
    throw new EncodeurEnEchec(
      "corpus : pas de jeton Google pour l'encodeur (serveur hors de Google Cloud, ou adresse hors de Google)",
      "encodeur du corpus sans accès : le serveur n'a pas de jeton Google",
      "encodeur_non_configure",
    );
  }

  const debut = Date.now();
  let reponse: Response;
  try {
    reponse = await fetch(reglage.url, {
      method: "POST",
      headers: { authorization: `Bearer ${jeton}`, "content-type": "application/json" },
      body: JSON.stringify({
        instances: [{ content: texte, task_type: COTES[cote] }],
        parameters: {
          outputDimensionality: reglage.dimensions,
          // Une question trop longue se coupe ; un texte de loi, jamais en silence.
          autoTruncate: cote === "question",
        },
      }),
      signal: AbortSignal.timeout(reglage.delaiMs),
    });
  } catch (e) {
    const cause = e instanceof Error ? e.name : "erreur";
    if (coupeEnRoute(e)) await surUsage(null, Date.now() - debut, true);
    throw new EncodeurEnEchec(
      `corpus : encodeur injoignable (${cause})`,
      `encodeur du corpus injoignable ou trop lent (${reglage.delaiMs / 1000} s) : vérifier le réseau du serveur`,
      "encodeur_injoignable",
      { erreur: cause },
    );
  }

  if (!reponse.ok) {
    // Le corps de la réponse ne part NULLE PART : un fournisseur peut y répéter
    // la question posée (donnée client). Le statut dit l'essentiel.
    throw new EncodeurEnEchec(
      `corpus : encodage refusé (${reponse.status})`,
      `encodeur du corpus : refusé (HTTP ${reponse.status}) : vérifier l'accès du serveur à Vertex AI, ses quotas et l'adresse réglée`,
      "encodeur_refus_http",
      { statut: reponse.status },
    );
  }

  const rendu = (await reponse.json()) as {
    predictions?: Array<{
      embeddings?: { values?: unknown; statistics?: { token_count?: number } };
    }>;
  };
  const empreinte = rendu.predictions?.[0]?.embeddings;
  await surUsage(empreinte?.statistics?.token_count ?? null, Date.now() - debut);
  const vecteur = empreinte?.values;
  if (!Array.isArray(vecteur) || vecteur.length !== reglage.dimensions) {
    throw new EncodeurEnEchec(
      `corpus : empreinte de dimension ${Array.isArray(vecteur) ? vecteur.length : "?"} — ` +
        `le corpus en attend ${reglage.dimensions}`,
      "encodeur du corpus : empreinte de dimension inattendue (modèle ou dimension à vérifier en base)",
      "encodeur_dimension",
    );
  }
  return vecteur as number[];
}
