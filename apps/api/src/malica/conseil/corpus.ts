/**
 * Le droit que Malica a sous les yeux quand elle répond.
 *
 * ================================================================ LE PRINCIPE
 *
 * Malica ne connaît pas le droit tunisien : elle le LIT. La question est
 * encodée, les fragments les plus proches sont rapportés du corpus, et c'est
 * sur eux — et rien d'autre — qu'elle s'appuie. Un modèle qui répond de
 * mémoire produit une réponse fluide, plausible, sans date, invérifiable, et
 * n'a aucun moyen de dire si elle est juste.
 *
 * ============================================== LE MÊME MODÈLE, OU RIEN
 *
 * La question DOIT être encodée par le modèle qui a encodé le corpus. Encoder
 * avec un autre ne donne pas un résultat dégradé : il donne un résultat dans
 * un espace vectoriel différent, donc dénué de sens — des voisins tirés au
 * hasard, présentés comme du droit. Le nom du modèle vient de la base (R8),
 * jamais d'ici, et la dimension de la colonne elle-même.
 *
 * ============================================================== L'ÉCHEC PARLE
 *
 * Si l'encodeur est injoignable et que les mots ne trouvent rien, la recherche
 * ÉCHOUE. Elle ne rend pas un tableau vide : un tableau vide se confondrait avec « le corpus ne dit rien
 * là-dessus », et Malica répondrait « je ne trouve pas » alors que la vérité
 * est « je n'ai pas pu chercher ». Ces deux phrases n'engagent pas la même
 * chose, et la seconde n'est pas la faute du corpus.
 */

import { origineQwen } from "@malica/socle/origine-qwen";
import type { LectureDUnArticle, LienDUnPassage, PassageTrouve } from "../../depots/corpus.ts";
import type { AppelApi } from "../appel-local.ts";
import { journaliserLEmpreinte } from "../journal-d-un-appel.ts";
import { coupeEnRoute } from "../lecture/depense.ts";
import { lireConfiguration, motsDeRecherche, type ReglageDuConseil } from "./cite.ts";
import { etatEnClair, reperesDe } from "./reperes.ts";

/**
 * L'encodeur a échoué. `message` garde le détail pour le journal ; `diagnostic`
 * est la seule phrase qui peut sortir du serveur (vers le modèle, donc vers la
 * personne) : une cause et un réglage à vérifier, jamais la clé, l'adresse ni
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

/** Pourquoi l'encodeur a échoué : une classe par réglage ou par panne à vérifier. */
export type CauseDeLEncodeur =
  "encodeur_non_configure" | "encodeur_injoignable" | "encodeur_refus_http" | "encodeur_dimension";

/** Un fragment de texte de loi, avec ce qui permet de le peser. */
export interface FragmentDeDroit {
  corpus: string;
  numero: string;
  validFrom: string | null;
  validTo: string | null;
  ordinal: number;
  langue: string;
  extrait: string;
  statut: string;
  abrogePar: string | null;
  nature: string | null;
  autorite: string | null;
  opposableA: string | null;
  jortReference: string | null;
  provenance: string;
  distance: number | null;
  entier?: boolean | undefined;
  aVenir?: boolean | undefined;
  lecture?: LectureDUnArticle | null | undefined;
  lien?: LienDUnPassage | null | undefined;
}

/** Chez qui, et sous quel organe, se compte l'empreinte d'une question. */
export interface PayeurDeLaQuestion {
  readonly tenantId: string;
  readonly agent: string;
}

interface ModeleEmpreinte {
  model: string;
  dimensions: number;
}

/**
 * L'empreinte de la question, par le modèle que la base désigne.
 *
 * On passe par le mode compatible du fournisseur — le même point d'entrée que
 * `db/corpus/vectoriser.mjs` a employé pour encoder les 22 762 fragments.
 */
async function encoder(
  question: string,
  modele: ModeleEmpreinte,
  surUsage: (jetons: number | null, latencyMs: number, coupe?: boolean) => Promise<void>,
): Promise<number[]> {
  const base = process.env["QWEN_BASE_URL"];
  const cle = process.env["QWEN_API_KEY"];
  if (!base || !cle) {
    throw new EncodeurEnEchec(
      "corpus : l'encodeur n'est pas configuré (QWEN_BASE_URL, QWEN_API_KEY) — " +
        "je ne peux pas chercher dans le droit",
      "encodeur du corpus non configuré : QWEN_BASE_URL ou QWEN_API_KEY absente du serveur",
      "encodeur_non_configure",
    );
  }

  const debut = Date.now();
  let reponse: Response;
  try {
    reponse = await fetch(`${origineQwen(base)}/compatible-mode/v1/embeddings`, {
      method: "POST",
      headers: { Authorization: `Bearer ${cle}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: modele.model,
        input: [question],
        dimensions: modele.dimensions,
      }),
      // Une question de conversation ne peut pas attendre trente secondes. Passé
      // ce délai, mieux vaut le dire que faire patienter.
      signal: AbortSignal.timeout(12_000),
    });
  } catch (e) {
    const cause = e instanceof Error ? e.name : "erreur";
    if (coupeEnRoute(e)) await surUsage(null, Date.now() - debut, true);
    throw new EncodeurEnEchec(
      `corpus : encodeur injoignable (${cause})`,
      "encodeur du corpus injoignable ou trop lent (12 s) : vérifier QWEN_BASE_URL et le réseau du serveur",
      "encodeur_injoignable",
      { erreur: cause },
    );
  }

  if (!reponse.ok) {
    // Le corps de la réponse ne part NULLE PART : un fournisseur peut y répéter
    // la question posée (donnée client). Le statut dit l'essentiel.
    throw new EncodeurEnEchec(
      `corpus : encodage refusé (${reponse.status})`,
      `encodeur du corpus : refusé (HTTP ${reponse.status}) : vérifier QWEN_BASE_URL (origine ou …/compatible-mode/v1) et QWEN_API_KEY`,
      "encodeur_refus_http",
      { statut: reponse.status },
    );
  }

  const rendu = (await reponse.json()) as {
    data?: Array<{ embedding?: unknown }>;
    usage?: { prompt_tokens?: number; total_tokens?: number };
  };
  // Payée dès qu'elle est rendue, qu'elle serve ou non.
  await surUsage(
    rendu.usage?.prompt_tokens ?? rendu.usage?.total_tokens ?? null,
    Date.now() - debut,
  );
  const vecteur = rendu.data?.[0]?.embedding;
  if (!Array.isArray(vecteur) || vecteur.length !== modele.dimensions) {
    throw new EncodeurEnEchec(
      `corpus : empreinte de dimension ${Array.isArray(vecteur) ? vecteur.length : "?"} — ` +
        `le corpus en attend ${modele.dimensions}`,
      "encodeur du corpus : empreinte de dimension inattendue (modèle ou dimension à vérifier en base)",
      "encodeur_dimension",
    );
  }
  return vecteur as number[];
}

/**
 * L'empreinte d'une question, par le modèle que la base désigne pour le
 * corpus. Partagée par la recherche vectorielle et la recherche hybride du
 * conseil cité : une seule façon d'encoder une question. La dépense s'inscrit chez
 * qui pose la question, sous l'organe qui la pose ; un journal qui refuse se crie et
 * ne prive jamais la personne de sa réponse.
 */
export async function empreinteDeLaQuestion(
  api: AppelApi,
  payeur: PayeurDeLaQuestion,
  question: string,
): Promise<number[]> {
  const modele = await api.rpc<ModeleEmpreinte>("corpus", "modeleEmpreinte", []);
  return encoder(question, modele, (jetons, latencyMs, coupe = false) =>
    journaliserLEmpreinte(api, { ...payeur, modele: modele.model, jetons, latencyMs, coupe }),
  );
}

/** Aujourd'hui à Tunis, AAAA-MM-JJ : la date d'effet par défaut. */
export function aujourdhuiATunis(maintenant: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Tunis",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(maintenant);
}

/**
 * LE DOSSIER DE DROIT d'une question : les passages trouvés par le sens et par les mots, l'article
 * entier quand il tient, et les textes que leurs liens désignent. Une seule recherche pour tous les
 * chemins : le modèle qui répond change, le droit qu'il lit ne change pas.
 *
 * L'ENCODEUR EST UN SERVICE EXTÉRIEUR. S'il échoue, les mots et les liens cherchent seuls, et le
 * journal le dit. S'ils ne trouvent rien non plus, l'échec REMONTE : « je n'ai pas pu chercher »
 * n'est pas « le corpus ne dit rien », et les confondre ferait refuser à tort.
 */
export async function dossierDeDroit(
  api: AppelApi,
  input: {
    question: string;
    jour: string;
    jurisdiction: string;
    reglage: ReglageDuConseil;
    empreinte: (question: string) => Promise<number[]>;
  },
): Promise<PassageTrouve[]> {
  const { question, jour, jurisdiction, reglage } = input;
  let vecteur: number[] | null = null;
  let panne: unknown = null;
  try {
    vecteur = await input.empreinte(question);
  } catch (e) {
    panne = e;
    // La classe, le statut et le nom de l'erreur ; jamais le message, qui peut citer la question.
    const cause =
      e instanceof EncodeurEnEchec
        ? [e.classe, e.statut && `http=${e.statut}`, e.erreur].filter(Boolean).join(" ")
        : "erreur";
    console.error(
      `[conseil] encodeur du corpus en échec (${cause}) : recherche par les mots seuls`,
    );
  }
  const trouves = await api.rpc<PassageTrouve[]>("corpus", "rechercherHybride", [
    {
      vecteur,
      mots: motsDeRecherche(question),
      question,
      jour,
      nb: reglage.passages_max,
      distanceMax: reglage.distance_max,
      distanceMaxMots: reglage.distance_max_mots,
      numeros: numerosEcrits(question),
      jurisdiction,
      liensMax: reglage.liens_max,
      caracteresMax: reglage.caracteres_max,
    },
  ]);
  if (panne !== null && trouves.length === 0) throw panne;
  return trouves;
}

/** Ce que le droit dit sur cette question, aujourd'hui, pour une réponse sans citations d'API. */
export async function chercherDansLeDroit(
  api: AppelApi,
  payeur: PayeurDeLaQuestion,
  question: string,
  jurisdiction: string,
): Promise<FragmentDeDroit[]> {
  const propre = question.trim();
  if (propre.length < 3) return [];
  const { reglage } = lireConfiguration(
    await api.rpc<unknown>("conseil", "configurationCitee", []),
  );
  const passages = await dossierDeDroit(api, {
    question: propre,
    jour: aujourdhuiATunis(),
    jurisdiction,
    reglage,
    empreinte: (q) => empreinteDeLaQuestion(api, payeur, q),
  });
  // Un article sans version en vigueur ce jour-là ne se remet jamais au modèle.
  return passages.filter((p) => !p.lacune).map(({ texte, ...p }) => ({ ...p, extrait: texte }));
}

/** Un paramètre fiscal, tel que le référentiel le porte. */
export interface ParametreFiscal {
  code: string;
  libelle: string;
  forme: string;
  echelle: string;
  valeur: string;
  /** Un barème : les nombres de ses tranches (bornes et taux en pour cent), tels que `valeur` les dit. */
  nombres?: string[];
  corpus: string;
  article: string | null;
  citation: string | null;
  autorite: string;
  confiance: string;
  validFrom: string | null;
  validTo: string | null;
  note: string | null;
}

/**
 * Les mots d'une question qui peuvent désigner un paramètre.
 *
 * On écarte les mots courts et les mots-outils : « quel », « pour », « dans »
 * ramèneraient la moitié du référentiel. Ce qui reste — « timbre »,
 * « acompte », « retenue » — porte le sujet.
 */
function motsSignificatifs(question: string): string[] {
  const OUTILS = new Set([
    "quel",
    "quelle",
    "quels",
    "quelles",
    "pour",
    "dans",
    "avec",
    "sans",
    "mon",
    "mes",
    "votre",
    "vos",
    "cette",
    "cet",
    "ces",
    "est",
    "sont",
    "être",
    "avoir",
    "combien",
    "comment",
    "pourquoi",
    "quand",
    "aujourd",
    "hui",
    "entreprise",
    "société",
    "societe",
    "faut",
    "dois",
    "peut",
    "puis",
    "plus",
    "moins",
  ]);
  const sansAccent = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "");
  // Un sigle écrit en capitales (« TVA », « IS », « RAS ») porte le sujet malgré
  // sa longueur ; en minuscules, un mot de trois lettres est un mot-outil.
  const sigles = sansAccent(question).match(/\b[A-Z]{2,3}\b/g) ?? [];
  return [
    ...new Set([
      ...sansAccent(question.toLowerCase())
        .split(/[^a-z0-9]+/)
        .filter((m) => m.length >= 4 && !OUTILS.has(m)),
      ...sigles.map((m) => m.toLowerCase()),
    ]),
  ];
}

/**
 * Le chiffre, avec son fondement — jamais l'un sans l'autre.
 *
 * Malica ne va PAS chercher un taux dans le texte de loi : elle le lit ici,
 * où il est daté, cité et confirmé. Lire « 19% » dans un article et le
 * recopier serait une lecture, donc une interprétation ; lire le paramètre
 * `tva_taux_normal` est une consultation.
 */
export async function parametresPour(
  api: AppelApi,
  input: {
    jurisdiction: string;
    question: string;
    fragments: ReadonlyArray<Pick<FragmentDeDroit, "corpus" | "numero">>;
    jour?: string | null;
  },
): Promise<ParametreFiscal[]> {
  return api.rpc<ParametreFiscal[]>("corpus", "parametresPour", [
    {
      jurisdiction: input.jurisdiction,
      articles: input.fragments.map((f) => ({ corpus: f.corpus, numero: f.numero })),
      mots: motsSignificatifs(input.question),
      jour: input.jour ?? null,
    },
  ]);
}

/** Un numéro d'article, y compris inséré par un tiret (« 6-4 » du code du travail). */
const NUMERO = "\\d{1,4}(?:-\\d{1,2}(?!\\d))?";
const RANG_LATIN = "bis|ter|quater|quinquies|sexies|septies|octies|nonies|decies";

/** Le rang d'un article inséré, tel que l'arabe l'écrit : « الفصل 13 مكرر » est l'article 13 bis. */
const RANG_ARABE: Readonly<Record<string, string>> = {
  مكرر: "bis",
  ثالثا: "ter",
  رابعا: "quater",
  خامسا: "quinquies",
  سادسا: "sexies",
};

/**
 * Les numéros d'article que la personne a écrits : « l'article 52 », « art. 51
 * ter », « الفصل 13 مكرر ». Ils départagent des passages voisins ; avec le nom du texte (« du code
 * de la TVA »), ils font entrer l'article.
 */
export function numerosEcrits(question: string): string[] {
  const trouves = new Set<string>();
  const motif = new RegExp(`\\bart(?:icle)?s?\\.?\\s*(${NUMERO})(?:\\s+(${RANG_LATIN})\\b)?`, "gi");
  for (const m of question.matchAll(motif)) {
    trouves.add(m[2] ? `${m[1]} ${m[2].toLowerCase()}` : m[1]!);
  }
  const chiffres = question.replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660));
  const rangs = Object.keys(RANG_ARABE).join("|");
  const enArabe = new RegExp(`(?:فصل|فصول)\\s+(?:عدد\\s+)?(${NUMERO})(?:\\s+(${rangs}))?`, "g");
  for (const m of chiffres.matchAll(enArabe)) {
    trouves.add(m[2] ? `${m[1]} ${RANG_ARABE[m[2]]}` : m[1]!);
  }
  return [...trouves];
}

export function parametresEnTexte(parametres: readonly ParametreFiscal[]): string {
  if (parametres.length === 0) return "";
  return parametres
    .map((p) => {
      const validite = p.validTo ? `du ${p.validFrom} au ${p.validTo}` : `depuis le ${p.validFrom}`;
      const fondement = p.article ? `${p.corpus} ${p.article}` : p.corpus;
      // Une valeur non confirmée se dit comme telle : « NON TROUVÉ » est une
      // information, et la donner pour un chiffre serait une faute.
      const reserve = p.confiance === "confirme" ? "" : ` — VALEUR ${p.confiance.toUpperCase()}`;
      return (
        `${p.code} = ${p.valeur} (${p.forme}, ${p.echelle}) — ${p.libelle}\n` +
        `  fondement : ${fondement} · ${p.autorite} · en vigueur ${validite}${reserve}` +
        (p.note ? `\n  note : ${p.note}` : "")
      );
    })
    .join("\n\n");
}

/**
 * Les fragments, tels que Malica les reçoit.
 *
 * Ce n'est pas de la mise en forme d'écran : c'est ce que le modèle lit. Chaque
 * ligne porte de quoi peser le texte — sinon elle citerait une note commune
 * comme elle citerait la loi.
 */
export function enTexte(fragments: readonly FragmentDeDroit[]): string {
  if (fragments.length === 0) return "";
  return fragments
    .map((f) => {
      const validite = f.validTo
        ? `en vigueur du ${f.validFrom} au ${f.validTo}`
        : `en vigueur ${f.aVenir ? "à compter du" : "depuis"} ${f.validFrom}`;
      const portee = f.opposableA ? `opposable à : ${f.opposableA}` : "opposable à personne";
      const connu = etatEnClair(f.lecture) ?? f.statut;
      const etat = connu === "en_vigueur" ? "" : ` — STATUT : ${connu}`;
      const abroge = f.abrogePar ? ` (abrogé par ${f.abrogePar})` : "";
      const jort = f.jortReference ? ` — publié : ${f.jortReference}` : "";
      const nature = f.nature ?? "nature non déterminée";
      return [
        `${f.corpus} art. ${f.numero} (${f.langue}, ${validite})${etat}${abroge}`,
        `  ${nature}${f.autorite ? ` — ${f.autorite}` : ""} — ${portee}${jort}`,
        `  provenance de la lecture : ${f.provenance}`,
        `  « ${f.extrait.replace(/\s+/g, " ").trim()} »`,
        ...reperesDe(f).map((ligne) => `  ${ligne}`),
      ].join("\n");
    })
    .join("\n\n");
}
