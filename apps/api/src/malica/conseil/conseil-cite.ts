/**
 * Le conseil cité — la question, le corpus, Claude, et des citations.
 *
 * ================================================================ LE GESTE
 *
 *   1. la base dit si le plafond du mois permet un appel (ANO-029) ;
 *   2. la configuration se lit en base : consigne, réglage, tarifs (R8, R10) ;
 *   3. la question est cherchée dans le corpus, par les vecteurs ET les mots,
 *      dans l'état du droit À LA DATE D'EFFET — une version par article ;
 *   4. les paramètres du référentiel (taux, seuils, délais) s'y ajoutent ;
 *   5. RIEN NE RÉPOND ? On s'arrête là : « je ne trouve pas cela dans les
 *      textes », sans appeler Claude — un refus qui ne coûte rien ;
 *   6. sinon Claude reçoit les passages en résultats citables, Haiku par
 *      défaut, Sonnet si la question est jugée difficile ;
 *   7. l'appel se journalise (chat, cache lu, cache écrit), réussi ou non ;
 *   8. les citations sont relues contre ce qui a été envoyé. Aucune citation
 *      valide : c'est un refus, quoi que dise le texte.
 *
 * ============================================================ CE QUI SORT
 *
 * La réponse, ses sources VERSIONNÉES, la mention « en vigueur au », et la
 * mesure de sa fidélité (phrases non citées, citations rejetées, versions
 * mélangées). L'épreuve (`epreuve-conseil.ts`) lit exactement cela.
 *
 * Ce module ne touche pas au fil de conversation de `ask.ts` ni à
 * l'arbitrage du cabinet : il est la brique « réponse citée », que la chaîne
 * Claude → DeepSeek pourra porter à la fusion.
 */

import { texte } from "@malica/socle/conseil";

import type { AppelApi } from "../appel-local.ts";
import { avantUnAppel } from "../avant-un-appel.ts";
import { journaliserClaude } from "../journal-d-un-appel.ts";
import { coupeEnRoute } from "../lecture/depense.ts";
import {
  choisirLeModele,
  construireLaRequete,
  coutDeLAppel,
  lireConfiguration,
  lireLaReponseCitee,
  resultatsCitables,
  usageDe,
  type BlocDeRecherche,
  type ReponseClaudeBrute,
  type ResultatCitable,
  type SourceCiteeVersionnee,
  type UsageDeLAppel,
} from "./cite.ts";
import { jourDeLaPlateforme } from "../../horloge.ts";
import type { ClientClaude } from "./client-claude.ts";
import { dossierDeDroit, parametresPour, type ParametreFiscal } from "./corpus.ts";

/** Le nom de l'organe au journal des agents. */
export const AGENT_CONSEIL_CITE = "malica.conseil.cite";

export interface DependancesDuConseilCite {
  client: ClientClaude;
  /** L'empreinte de la question, par le modèle du corpus. */
  empreinte: (question: string) => Promise<number[]>;
  /** Aujourd'hui à Tunis, AAAA-MM-JJ : la date d'effet par défaut. */
  aujourdhui?: () => string;
  /**
   * L'organe sous lequel l'appel se journalise. « Parler à Malica » passe le
   * sien (`malica.assistant.conseil`) : ce que coûte son outil `conseil_fiscal`
   * compte alors dans le plafond propre de l'assistant.
   */
  agent?: string;
  /**
   * Claude ne répond pas, ou refuse : rendre le dossier de droit au lieu d'échouer ou de dire que
   * le droit se tait. Le modèle qui conduit la conversation lit alors les mêmes textes, avec la
   * question entière sous les yeux, et répond à sa place.
   */
  rendreLesPassages?: boolean;
}

/** Un texte ou un paramètre du dossier de droit, tel qu'un autre modèle que Claude le lit. */
interface TexteRemis {
  corpus: string;
  numero: string | null;
  code: string | null;
  validFrom: string | null;
  titre: string;
  texte: string;
}

export interface SourceAffichee extends SourceCiteeVersionnee {
  nom: string | null;
}

export interface ResultatDuConseilCite {
  reponse: string;
  /** La ligne « En vigueur au … » composée par le code, jamais par le modèle. */
  mention: string | null;
  enVigueurAu: string;
  refus: boolean;
  /** Le corpus n'a rien rendu : Claude n'a pas été appelé. */
  horsCorpus: boolean;
  sources: SourceAffichee[];
  affirmations: Array<{
    texte: string;
    citations: Array<{
      corpus: string;
      numero: string | null;
      code: string | null;
      validFrom: string | null;
      extrait: string;
    }>;
  }>;
  passagesRetenus: Array<{ corpus: string; numero: string; validFrom: string | null }>;
  parametresRetenus: string[];
  modele: string | null;
  difficile: boolean;
  motifDifficulte: string | null;
  consigneId: string;
  usage: UsageDeLAppel;
  coutUsd: number | null;
  latencyMs: number;
  citationsRejetees: number;
  nonCitees: string[];
  chiffresNonCites: string[];
  /** Phrases retirées : un de leurs chiffres n'était porté par aucune citation. */
  chiffresRetires: string[];
  /**
   * Les articles qui répondaient mais n'ont AUCUNE version en vigueur au jour
   * dit (une version avant, une après). Ils ne sont jamais remis au modèle.
   */
  lacunes: Array<{
    corpus: string;
    numero: string;
    jusquAu: string | null;
    reprise: string | null;
  }>;
  /** Le modèle courant a rendu une réponse vide : la question est repassée au modèle difficile. */
  escalade: boolean;
  versionsMelangees: boolean;
  tronquee: boolean;
  /**
   * Les textes trouvés, à lire par le modèle qui conduit : Claude n'a pas répondu, ou l'article qui
   * répond le mieux n'a pas de version connue au jour dit (`refus`).
   */
  textesRemis?: TexteRemis[];
}

function dateLisible(iso: string | null, locale: string): string {
  if (!iso) return "?";
  const [a, m, j] = iso.split("-").map(Number);
  if (!a || !m || !j) return iso;
  return new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(
    new Date(Date.UTC(a, m - 1, j)),
  );
}

/**
 * « En vigueur au 8 novembre 2026 : CIRPPIS art. 52 (version du 1 janvier 2026). »
 *
 * Un article dont le corpus n'établit pas l'état se nomme à part : le ranger sous « en vigueur »
 * affirmerait ce que personne n'a vérifié.
 */
export function mentionDeVigueur(
  jour: string,
  sources: readonly SourceAffichee[],
  locale: string,
): string | null {
  // Un texte à venir éclaire la réponse ; il n'est pas « en vigueur au » jour dit.
  const articles = sources.filter(
    (s) => s.type === "article" && !(s.validFrom && s.validFrom > jour),
  );
  const phrase = (
    cle: "pme.conseil.cite.enVigueurAu" | "pme.conseil.cite.etatNonEtabli",
    cites: readonly SourceAffichee[],
  ) =>
    cites.length === 0
      ? []
      : [
          texte(locale, cle, {
            date: dateLisible(jour, locale),
            liste: cites
              .map((s) =>
                texte(locale, "pme.conseil.cite.version", {
                  texte: s.nom ?? s.corpus,
                  numero: s.numero ?? "",
                  date: dateLisible(s.validFrom, locale),
                }),
              )
              .join(" ; "),
          }),
        ];
  const phrases = [
    ...phrase(
      "pme.conseil.cite.enVigueurAu",
      articles.filter((s) => s.vigueurEtablie),
    ),
    ...phrase(
      "pme.conseil.cite.etatNonEtabli",
      articles.filter((s) => !s.vigueurEtablie),
    ),
  ];
  return phrases.length > 0 ? phrases.join(" ") : null;
}

/** Le message de l'erreur « le dossier n'a pas de juridiction » : la panne se reconnaît à lui. */
export const JURIDICTION_ABSENTE = "conseil.cite.juridiction_absente";

const USAGE_NUL: UsageDeLAppel = { entree: 0, sortie: 0, cacheLu: 0, cacheEcrit: 0 };

const coutArrondi = (cout: number | null) =>
  cout === null ? null : Math.round(cout * 1_000_000) / 1_000_000;

/** Un texte sans ordre de lecture en base se lit après tous les autres. */
export function dansLOrdreDeLecture<P extends { ordreDeLecture?: number | null }>(
  passages: readonly P[],
): P[] {
  const ordre = (p: P) => p.ordreDeLecture ?? Number.POSITIVE_INFINITY;
  return [...passages].sort((a, b) => ordre(a) - ordre(b));
}

const textesRemis = (
  blocs: readonly BlocDeRecherche[],
  index: readonly ResultatCitable[],
): TexteRemis[] =>
  blocs.map((b, i) => {
    const r = index[i]!;
    return {
      corpus: r.corpus,
      numero: r.type === "article" ? r.numero : r.article,
      code: r.type === "parametre" ? r.code : null,
      validFrom: r.validFrom,
      titre: b.title,
      texte: b.content.map((c) => c.text).join("\n"),
    };
  });

export async function conseilCite(
  api: AppelApi,
  input: { tenantId: string; question: string; locale: string; jour?: string | null | undefined },
  deps: DependancesDuConseilCite,
): Promise<ResultatDuConseilCite> {
  const question = input.question.trim();
  if (question.length < 3) throw new Error("conseil.cite.question_vide");

  const organisations = await api.rpc<Array<{ id: string; jurisdiction: string | null }>>(
    "identite",
    "listMyOrganizations",
    [],
  );
  const organisation = organisations.find((o) => o.id === input.tenantId);
  if (!organisation) throw new Error("organisation introuvable ou non autorisée");
  // R4 : aucune juridiction par défaut.
  if (!organisation.jurisdiction) throw new Error(JURIDICTION_ABSENTE);

  // Avant tout appel payant — l'encodeur compris.
  await avantUnAppel(api, input.tenantId);

  const configuration = lireConfiguration(
    await api.rpc<unknown>("conseil", "configurationCitee", []),
  );
  const reglage = configuration.reglage;
  const jour = input.jour ?? (deps.aujourdhui ?? jourDeLaPlateforme)();

  const trouves = await dossierDeDroit(api, {
    question,
    jour,
    jurisdiction: organisation.jurisdiction,
    reglage,
    empreinte: deps.empreinte,
  });
  /*
   * LA RÈGLE DU TEMPS, MÉCANIQUE. Un article sans version en vigueur au jour
   * dit ne se remet jamais au modèle. Et s'il est CE QUI RÉPOND LE MIEUX — le
   * premier du classement —, on s'arrête : le droit de ce jour-là n'est pas
   * dans le corpus, et une loi de finances qui l'aurait modifié ne dit pas,
   * à elle seule, quel était son état. Mieux vaut le dire que transposer.
   * Les autres textes en vigueur ce jour-là partent avec le refus (`textesRemis`) :
   * qui conduit peut y lire la règle, s'ils la fixent eux-mêmes pour cette date.
   */
  const lacunes = trouves.filter((p) => p.lacune);
  // Remis au modèle dans l'ordre de lecture arrêté en base : le code, puis la
  // loi, puis la loi de finances, puis la doctrine. À ordre égal, le classement
  // de la recherche tient (le tri est stable).
  const passages = dansLOrdreDeLecture(trouves.filter((p) => !p.lacune));
  const lacuneEnTete = trouves[0]?.lacune === true ? trouves[0] : null;

  let parametres: ParametreFiscal[] = [];
  try {
    parametres = await parametresPour(api, {
      jurisdiction: organisation.jurisdiction,
      question,
      fragments: passages,
      jour,
    });
  } catch {
    // Sans paramétrage, Claude n'a pas de chiffre du référentiel : il ne
    // pourra citer que les textes. C'est moins, ce n'est pas faux.
    parametres = [];
  }

  // Ce que la question réunit, pas ce que les liens ajoutent : eux relient toujours plusieurs textes.
  const corpusVus = [...new Set(passages.filter((p) => !p.lien).map((p) => p.corpus))];
  const corpusANommer = [...new Set(trouves.map((p) => p.corpus))];
  const noms =
    corpusANommer.length > 0
      ? await api
          .rpc<Record<string, string>>("conseil", "nomsDesCorpus", [corpusANommer])
          .catch(() => ({}) as Record<string, string>)
      : {};
  const { blocs, index } = resultatsCitables(passages, parametres, noms);

  const base = {
    enVigueurAu: jour,
    consigneId: configuration.consigne.id,
    passagesRetenus: passages.map((p) => ({
      corpus: p.corpus,
      numero: p.numero,
      validFrom: p.validFrom,
    })),
    parametresRetenus: parametres.map((p) => p.code),
    lacunes: lacunes.map((p) => ({
      corpus: p.corpus,
      numero: p.numero,
      jusquAu: p.validTo,
      reprise: p.reprise,
    })),
  };

  const sansModele = {
    ...base,
    reponse: "",
    mention: null,
    refus: false,
    horsCorpus: false,
    sources: [],
    affirmations: [],
    modele: null,
    difficile: false,
    motifDifficulte: null,
    usage: USAGE_NUL,
    coutUsd: 0,
    latencyMs: 0,
    citationsRejetees: 0,
    nonCitees: [],
    chiffresNonCites: [],
    chiffresRetires: [],
    escalade: false,
    versionsMelangees: false,
    tronquee: false,
  };

  if (blocs.length === 0 || lacuneEnTete) {
    return {
      ...sansModele,
      reponse: lacuneEnTete
        ? texte(input.locale, "pme.conseil.cite.lacune", {
            texte: noms[lacuneEnTete.corpus] ?? lacuneEnTete.corpus,
            numero: lacuneEnTete.numero,
            date: dateLisible(jour, input.locale),
            fin: dateLisible(lacuneEnTete.validTo, input.locale),
            reprise: dateLisible(lacuneEnTete.reprise, input.locale),
          })
        : texte(input.locale, "pme.conseil.cite.horsCorpus"),
      refus: true,
      horsCorpus: true,
      ...(lacuneEnTete && blocs.length > 0 ? { textesRemis: textesRemis(blocs, index) } : {}),
    };
  }

  const choix = choisirLeModele(question, corpusVus.length, reglage);
  const appeler = async (modele: string) => {
    const requete = construireLaRequete({
      modele,
      configuration,
      blocs,
      question,
      jour,
      locale: input.locale,
    });
    let envoi: Awaited<ReturnType<ClientClaude["envoyer"]>> | null = null;
    let echec: Error | null = null;
    // Un refus du modèle se paie aussi : ses jetons partent au journal avec l'erreur.
    let recue: ReponseClaudeBrute | null = null as ReponseClaudeBrute | null;
    try {
      envoi = await deps.client.envoyer(requete, { surReponse: (r) => (recue = r) });
    } catch (err) {
      echec = err instanceof Error ? err : new Error(String(err));
    }
    const lue = envoi?.reponse ?? recue;
    const usage = lue ? usageDe(lue) : USAGE_NUL;
    await journaliserClaude(api, {
      tenantId: input.tenantId,
      agent: deps.agent ?? AGENT_CONSEIL_CITE,
      modele,
      usage,
      latencyMs: envoi?.latencyMs ?? 0,
      erreur: echec?.message ?? null,
      coupe: lue === null && coupeEnRoute(echec),
    });
    if (!envoi) throw echec ?? new Error("Claude indisponible");
    return {
      envoi,
      usage,
      cout: coutDeLAppel(modele, usage, configuration.tarifs),
      lu: lireLaReponseCitee(envoi.reponse, index),
    };
  };

  let modele = choix.modele;
  let appel: Awaited<ReturnType<typeof appeler>>;
  try {
    appel = await appeler(modele);
  } catch (e) {
    if (!deps.rendreLesPassages) throw e;
    return { ...sansModele, textesRemis: textesRemis(blocs, index) };
  }
  /*
   * UNE RÉPONSE VIDE N'EST PAS UN REFUS. Le 8 novembre 2026, Haiku a épuisé
   * sa borne de sortie sans écrire un mot sur « combien d'acomptes
   * provisionnels ? » — la réponse était dans l'article 51, remis. Ce n'est
   * pas le corpus qui se tait : c'est le modèle. On repasse alors la
   * question, une fois, au modèle des questions difficiles.
   *
   * UN REFUS DEVANT DES TEXTES SE RELIT AUSSI. Mesuré le 11 novembre 2026 : le
   * modèle courant répondait parfois « je ne trouve pas cela dans les textes »
   * alors que l'article qui répond lui était remis, noyé parmi d'autres. Des
   * passages ont passé le seuil de la recherche : avant de dire à la personne
   * que le droit se tait, le modèle des questions difficiles les relit, une
   * fois. S'il refuse à son tour, le refus tient.
   */
  let escalade = false;
  let motifDEscalade: "reponse_vide" | "refus_relu" | null = null;
  let coutTotal = appel.cout;
  let latence = appel.envoi.latencyMs;
  let usage = appel.usage;
  const vide = appel.lu.affirmations.length === 0;
  // Qui conduit la conversation relit lui-même les textes : une relecture ici les paierait deux fois.
  if ((vide || appel.lu.refus) && modele !== reglage.modele_difficile && !deps.rendreLesPassages) {
    motifDEscalade = vide ? "reponse_vide" : "refus_relu";
    escalade = true;
    modele = reglage.modele_difficile;
    let second: typeof appel;
    try {
      second = await appeler(modele);
    } catch (e) {
      if (!deps.rendreLesPassages) throw e;
      // La relecture est tombée : le dossier part quand même, et le premier appel reste payé.
      return {
        ...sansModele,
        textesRemis: textesRemis(blocs, index),
        usage,
        coutUsd: coutArrondi(coutTotal),
        latencyMs: latence,
        escalade,
      };
    }
    coutTotal = coutTotal === null || second.cout === null ? null : coutTotal + second.cout;
    latence += second.envoi.latencyMs;
    usage = {
      entree: usage.entree + second.usage.entree,
      sortie: usage.sortie + second.usage.sortie,
      cacheLu: usage.cacheLu + second.usage.cacheLu,
      cacheEcrit: usage.cacheEcrit + second.usage.cacheEcrit,
    };
    appel = second;
  }
  const { envoi, lu } = appel;
  const sources: SourceAffichee[] = lu.sources.map((s) => ({ ...s, nom: noms[s.corpus] ?? null }));

  return {
    ...base,
    reponse: lu.texte,
    mention: lu.refus ? null : mentionDeVigueur(jour, sources, input.locale),
    refus: lu.refus,
    horsCorpus: false,
    ...(lu.refus && deps.rendreLesPassages ? { textesRemis: textesRemis(blocs, index) } : {}),
    sources,
    affirmations: lu.affirmations.map((a) => ({
      texte: a.texte,
      citations: a.citations.map((c) => ({
        corpus: c.resultat.corpus,
        numero: c.resultat.type === "article" ? c.resultat.numero : c.resultat.article,
        code: c.resultat.type === "parametre" ? c.resultat.code : null,
        validFrom: c.resultat.validFrom,
        extrait: c.extrait,
      })),
    })),
    modele: envoi.reponse.model || modele,
    difficile: choix.difficile || escalade,
    motifDifficulte: motifDEscalade ?? choix.motif,
    usage,
    coutUsd: coutArrondi(coutTotal),
    latencyMs: latence,
    citationsRejetees: lu.citationsRejetees,
    nonCitees: lu.nonCitees,
    chiffresNonCites: lu.chiffresNonCites,
    chiffresRetires: lu.chiffresRetires,
    escalade,
    versionsMelangees: lu.versionsMelangees,
    tronquee: lu.tronquee,
  };
}
