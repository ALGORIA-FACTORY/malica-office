/**
 * Lire une carte d'identification fiscale.
 *
 * ================================================== LA MÊME DISCIPLINE
 *
 * Deux passes, comme pour une facture. La première relève ce qui est écrit et
 * où — elle ne sait pas ce qu'elle lit, et c'est très bien : un plan de tokens
 * ne dépend pas du type de document. La seconde DÉSIGNE : elle rend
 * l'emplacement du mot qui porte chaque champ, jamais le mot lui-même.
 *
 * Aucune valeur ne vient donc du modèle. Le matricule affiché à l'écran est
 * relu dans le plan, à l'emplacement désigné, et il pointe la zone de la carte
 * où l'expert peut le vérifier de l'œil.
 *
 * ============================================ LE RÉGIME EST UN CODE, PAS UN MOT
 *
 * La carte imprime « RÉEL » ou « FORFAITAIRE » de vingt façons. Le modèle ne
 * recopie pas ce mot : il choisit un CODE dans la liste que la base lui donne,
 * comme il choisit un code de taux sur une facture. Un code hors liste n'est
 * pas retenu — et la base le refuserait de toute façon.
 *
 * ================================================== POURQUOI CE DOCUMENT-CI
 *
 * Le référentiel porte déjà : « Condition d'application du taux 3 % aux
 * personnes physiques : présentation de la CARTE D'IDENTIFICATION FISCALE
 * régime réel » — Article 52-I-a. Le droit désigne lui-même cette carte comme
 * la preuve du régime. La lire est plus sûr que de le demander : un dirigeant
 * se trompe sur son régime, la carte non.
 */

import { CarteFiscaleV1 } from "@malica/socle/contracts/carte-fiscale.v1";

import { callDeepSeek, type DeepSeekResult } from "../conseil/deepseek.ts";
import {
  resolveFromTokenPlan,
  type ConventionDeDate,
  type FieldCitation,
  type ReadFlag,
} from "./token-plan.ts";
import { parseJsonLoose, relever, toRef } from "./vision.ts";

import type { CarteLue, LectureDeCarte, TokenRef } from "@malica/socle/ports/malica";

/** Les champs que le désignateur DÉSIGNE par un emplacement du plan. */
const CHAMPS_DESIGNES = [
  "raison_sociale",
  "matricule_fiscal",
  "adresse",
  "activite",
  "debut_activite",
  "etablissement",
] as const;
type ChampDesigne = (typeof CHAMPS_DESIGNES)[number];

/**
 * Ce que le désignateur rend : des emplacements, et deux codes choisis — lus
 * comme une PROPOSITION, jamais comme une saisie.
 *
 * ============================================ 6 DÉCEMBRE 2026, « L'IMPORT ÉCHOUE »
 *
 * La réponse passait par un schéma strict. Le désignateur rend l'absence d'un
 * champ sous la forme de son gabarit — `{"page":null,"ordinal":null}` — ou un
 * régime vide : le schéma levait, et la route rendait `refus.saisie.mal_formee`,
 * « les données envoyées sont mal formées », à quelqu'un qui n'avait rien saisi.
 * Pire, un `ordinal` nul était COERCÉ en 0 : le premier token du plan était cité.
 * Et la plage `ordinal_end` n'atteignait jamais le plan, qui la lit sous le nom
 * `ordinalEnd` : une raison sociale se réduisait à son premier mot, une date en
 * toutes lettres à son jour — et ne se lisait donc pas.
 *
 * L'emplacement passe maintenant par `toRef`, la même conversion que celle des
 * pièces : ce qui ne désigne pas un token vaut `null`, et la plage arrive au
 * plan. Les régimes ne sont que des candidats : `codeConnu`, plus bas, ne garde
 * qu'un code de la liste que la base a donnée — le modèle propose, la liste
 * décide, et la base le revalide à l'enregistrement de la fiche.
 */
function designationDeLaCarte(reponse: unknown): {
  refs: Record<ChampDesigne, TokenRef | null>;
  regime_imposition: string | null;
  regime_tva: string | null;
} {
  const brut =
    typeof reponse === "object" && reponse !== null ? (reponse as Record<string, unknown>) : {};
  const code = (v: unknown) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);
  return {
    refs: Object.fromEntries(CHAMPS_DESIGNES.map((c) => [c, toRef(brut[c])])) as Record<
      ChampDesigne,
      TokenRef | null
    >,
    regime_imposition: code(brut["regime_imposition"]),
    regime_tva: code(brut["regime_tva"]),
  };
}

export const SYSTEM_CARTE = `Tu es un désignateur. On te donne le plan de tokens relevé sur une CARTE
D'IDENTIFICATION FISCALE tunisienne.

Tu ne transcris JAMAIS une valeur : tu renvoies uniquement l'emplacement du token qui la porte,
sous la forme {"page":n,"ordinal":n}. Si un élément est absent de la carte, renvoie null — ne
devine jamais, ne complète jamais depuis ce que tu crois savoir d'une carte tunisienne.

Réponds STRICTEMENT en JSON :
{"raison_sociale":{"page":1,"ordinal":3,"ordinal_end":5},
 "matricule_fiscal":{"page":1,"ordinal":12},
 "adresse":{"page":1,"ordinal":20,"ordinal_end":26},
 "activite":{"page":1,"ordinal":30,"ordinal_end":33},
 "debut_activite":{"page":1,"ordinal":40},
 "etablissement":{"page":1,"ordinal":45,"ordinal_end":47},
 "regime_imposition":"<un code de la liste des régimes d'imposition, ou null>",
 "regime_tva":"<un code de la liste des régimes de TVA, ou null>"}

Le plan est découpé sur les ESPACES : une valeur peut donc occuper plusieurs tokens contigus. Dans
ce cas, ajoute "ordinal_end" pour couvrir tous ses tokens — une raison sociale, une adresse, une
activité, et aussi une date écrite en toutes lettres (« 1 septembre 2026 » est TROIS tokens).
Le MATRICULE FISCAL fait exception : désigne un seul token. Un matricule tunisien s'écrit sous la
forme 1234567A/A/M/000 ; s'il est éclaté sur plusieurs tokens, désigne celui qui porte le numéro à
sept chiffres.

LES DEUX RÉGIMES sont les seuls champs où tu ne désignes pas un token : tu CHOISIS un code dans
les listes fournies, d'après ce que la carte imprime. Si la carte ne le dit pas clairement, ou si
aucun code ne correspond, renvoie null. Ne choisis jamais « le plus fréquent ».

N'invente aucun champ. Une carte illisible se rend entièrement à null : c'est une réponse.`;

export async function lireCarteFiscale(params: {
  dataUrl: string;
  mime?: string;
  bytes?: Uint8Array;
  /** Les régimes que la juridiction connaît, tels que la base les porte. */
  regimes: ReadonlyArray<{ axe: "imposition" | "tva"; code: string; libelle: string }>;
  /** La convention de date du pack (`ref.conventions_de_date`). */
  dates: ConventionDeDate;
  /**
   * Reçoit l'appel au modèle désignateur, réussi ou non, pour le journal des
   * agents. Absent, rien n'est journalisé (la carte d'une personne sans dossier).
   */
  noter?: (resultat: DeepSeekResult | null, erreur?: unknown) => Promise<void>;
}): Promise<LectureDeCarte> {
  const cle = process.env["DEEPSEEK_API_KEY"];
  if (!cle) throw new Error("DEEPSEEK_API_KEY absente : la carte ne peut pas être désignée");
  const debut = Date.now();

  const releve = await relever({
    dataUrl: params.dataUrl,
    mime: params.mime ?? "image/jpeg",
    ...(params.bytes ? { bytes: params.bytes } : {}),
  });
  const tokens = releve.tokens;
  // Rien de lisible sur la carte : un code que l'écran dit, pas une panne anonyme.
  if (tokens.length === 0) throw new Error("lecture.vide");

  const plan = tokens
    .map(
      (t) =>
        `${t.page}.${t.ordinal}\t${t.x0.toFixed(3)},${t.y0.toFixed(3)},${t.x1.toFixed(3)},${t.y1.toFixed(3)}\t${t.text}`,
    )
    .join("\n")
    .slice(0, 60_000);

  const listeCodes = (axe: "imposition" | "tva") =>
    params.regimes
      .filter((r) => r.axe === axe)
      .map((r) => `${r.code} — ${r.libelle}`)
      .join("\n") || "(aucun)";

  let passe: DeepSeekResult;
  try {
    passe = await callDeepSeek({
      apiKey: cle,
      role: "reasoner",
      messages: [
        { role: "system", content: SYSTEM_CARTE },
        {
          role: "user",
          content:
            `Codes de régime d'imposition autorisés :\n${listeCodes("imposition")}\n\n` +
            `Codes de régime de TVA autorisés :\n${listeCodes("tva")}\n\n` +
            `Plan de tokens — une ligne par mot, colonnes séparées par une tabulation :\n` +
            `page.ordinal\tx0,y0,x1,y1\ttexte\n` +
            `Les coordonnées sont normalisées entre 0 et 1, l'origine en haut à gauche : deux mots ` +
            `de même y appartiennent à la même ligne imprimée, et x croît de gauche à droite.\n\n${plan}`,
        },
      ],
    });
  } catch (erreur) {
    await params.noter?.(null, erreur);
    throw erreur;
  }
  await params.noter?.(passe);

  /*
   * Une réponse qui n'est pas du JSON est une lecture qui n'a rien rendu : un
   * code, que l'écran dit dans la langue de la personne — pas une panne anonyme.
   */
  let reponse: unknown;
  try {
    reponse = parseJsonLoose(passe.answer);
  } catch {
    throw new Error("lecture.illisible");
  }
  const design = designationDeLaCarte(reponse);

  const citations: FieldCitation[] = [];
  const flags: ReadFlag[] = [];
  const prendre = (champ: ChampDesigne, genre: "text" | "date", zone: string): string | null => {
    const lu = genre === "date" ? { date: params.dates } : "text";
    const r = resolveFromTokenPlan(tokens, champ, design.refs[champ], lu, zone, {
      zone,
      uiField: `carte.${champ}`,
    });
    if (r.citation) citations.push(r.citation);
    if (r.flag) flags.push(r.flag);
    return r.value;
  };

  /*
   * Un code hors liste n'est pas retenu.
   *
   * Le modèle peut inventer « micro » ou « simplifié » : ces mots existent
   * ailleurs, pas ici. On écarte plutôt que de laisser la base refuser plus
   * tard — l'écran doit montrer un champ vide à compléter, pas une erreur.
   */
  const codeConnu = (axe: "imposition" | "tva", code: string | null) =>
    code && params.regimes.some((r) => r.axe === axe && r.code === code) ? code : null;

  const candidat: CarteLue = {
    contract: "carte_fiscale.v1",
    raison_sociale: prendre("raison_sociale", "text", "entete"),
    matricule_fiscal: prendre("matricule_fiscal", "text", "entete"),
    adresse: prendre("adresse", "text", "entete"),
    activite: prendre("activite", "text", "corps"),
    debut_activite: prendre("debut_activite", "date", "corps"),
    etablissement: prendre("etablissement", "text", "corps"),
    regime_imposition: codeConnu("imposition", design.regime_imposition),
    regime_tva: codeConnu("tva", design.regime_tva),
    // La carte ne porte pas la clôture d'exercice : l'expert la renseigne.
    cloture_exercice: null,
    field_confidence: {},
  };

  const parsed = CarteFiscaleV1.safeParse(candidat);
  return {
    contract: parsed.success ? "carte_fiscale.v1" : "carte_fiscale.v1.partiel",
    carte: candidat,
    citations,
    flags,
    valid: parsed.success,
    model: passe.model,
    latencyMs: Date.now() - debut,
    tokensIn: passe.tokensIn,
    tokensOut: passe.tokensOut,
  };
}
