/**
 * Le corpus juridique — la recherche par empreinte.
 *
 * ====================================================== CE QUE CE DÉPÔT REND
 *
 * Des fragments de texte de loi, chacun avec ce qui permet de LE PESER :
 * quel article, quelle édition, depuis quand elle vaut, où elle a été publiée,
 * quelle autorité elle a, qui elle oblige, et si elle tient encore debout.
 *
 * Citer un article sans dire s'il oblige le contribuable ou seulement
 * l'administration, c'est citer à moitié. Une note commune de la DGELF
 * n'oblige ni le contribuable ni le juge — art. 54 LFC 2012 — et une réponse
 * qui l'ignore expose celui qui la suit.
 *
 * ================================================= POURQUOI PAS DE RLS ICI
 *
 * `legal.chunks` et `legal.articles` portent une politique `using (true)` pour
 * le rôle `authenticated` : le droit tunisien n'appartient à personne. Il n'y a
 * donc rien à cloisonner, et aucun `tenant_id` ne traverse ce fichier.
 *
 * ============================================== POURQUOI L'EMPREINTE ARRIVE
 * ============================================== TOUTE FAITE
 *
 * La question est encodée par le serveur (`malica/conseil/encodeur.ts`), et arrive
 * ici en vecteur. Ce dépôt ne parle à aucun service extérieur : il interroge
 * la base, et c'est tout.
 *
 * Le modèle qui encode la question DOIT être celui qui a encodé le corpus.
 * Encoder avec un autre ne donne pas un résultat dégradé : il donne un
 * résultat dans un espace vectoriel différent, donc dénué de sens. Le nom du
 * modèle en vigueur se lit dans `agents.model_pricing` — R8, jamais en dur.
 */

import type { Requete } from "../db.ts";
import type { ReglageDeLEncodeur } from "../malica/conseil/encodeur.ts";
import { parMotsRares } from "../mots-rares.ts";
import { enDate } from "./dates.ts";

/** Une tranche de `ref.fiscal_scale_brackets` ; `max` nul : la tranche ouverte. */
interface TrancheDeBareme {
  min: number;
  max: number | null;
  taux: number;
}

/**
 * La valeur d'un paramètre, telle que Malica la lit. Un barème se dit par ses tranches, la borne
 * basse de chacune étant la borne haute de la précédente (la base la garde au millime suivant).
 */
function valeurDuParametre(
  brute: string,
  tranches: readonly TrancheDeBareme[] | null,
): { valeur: string; nombres?: string[] } {
  if (!tranches?.length) return { valeur: brute };
  const pourCent = (t: TrancheDeBareme) => String(Math.round(t.taux * 100_000) / 1000);
  const depuis = (i: number) => tranches[i - 1]?.max ?? tranches[i]!.min;
  return {
    valeur: tranches
      .map((t, i) => {
        const bornes = t.max === null ? `au-delà de ${depuis(i)}` : `de ${depuis(i)} à ${t.max}`;
        return `${bornes} : ${pourCent(t)} %`;
      })
      .join(" ; "),
    nombres: [
      ...new Set(
        tranches.flatMap((t, i) => [String(depuis(i)), String(t.max ?? depuis(i)), pourCent(t)]),
      ),
    ],
  };
}

/** Ce qu'un texte postérieur a fait à un article, relevé dans la phrase qui le dit. */
interface ChangementDUnArticle {
  corpus: string;
  numero: string;
  type: string;
  portee: string | null;
  effetLe: string | null;
  /** L'effet est postérieur au jour demandé. */
  aVenir: boolean;
  phrase: string;
  /** L'effet est de l'année de l'édition lue : elle peut l'avoir manqué. */
  memeAnnee?: boolean;
}

/** Comment lire un article : son état prouvé, ce qui l'a changé, les notes qui le commentent. */
export interface LectureDUnArticle {
  etat: string | null;
  etatDepuis: string | null;
  preuve: string | null;
  changements: ChangementDUnArticle[];
  notes: Array<{
    corpus: string;
    numero: string;
    par: string | null;
    articleChangeEnsuite: boolean;
  }>;
  /** Ce qui a changé, depuis ce texte, l'article qu'il modifiait ou commentait. */
  suites?: SuiteDUnTexte[];
}

/** L'article qu'un texte visait a changé depuis : sa règle a pu être remplacée. */
export interface SuiteDUnTexte extends ChangementDUnArticle {
  cible: { corpus: string; numero: string };
}

/** Pourquoi un texte est dans le dossier sans que la recherche l'ait trouvé. */
export interface LienDUnPassage {
  corpus: string;
  numero: string;
  /** « change » : il modifie l'article ; « commente » : note qui l'explique ; « fonde » : l'article qu'un autre passage vise. */
  sens: "change" | "commente" | "fonde";
  effetLe: string | null;
  aVenir: boolean;
}

/** Un texte ouvert en entier, partie par partie. */
export interface TexteOuvert {
  passage: PassageTrouve;
  partie: number;
  parties: number;
  /** Les passages qui portent les mots cherchés, et non une partie du texte. */
  choisis?: boolean;
}

/**
 * Un passage du corpus, tel que le conseil cité le remet à Claude : le texte
 * ENTIER du fragment (pas un extrait de 320 caractères), son en-tête, et de
 * quoi le peser. Une seule version par article, celle en vigueur au jour dit.
 */
export interface PassageTrouve {
  corpus: string;
  numero: string;
  validFrom: string | null;
  validTo: string | null;
  ordinal: number;
  langue: string;
  texte: string;
  entete: string | null;
  statut: string;
  abrogePar: string | null;
  nature: string | null;
  autorite: string | null;
  opposableA: string | null;
  jortReference: string | null;
  provenance: string;
  /** Absente quand le passage n'a été trouvé que par les mots ou par un lien. */
  distance: number | null;
  /** Trouvé aussi par les mots de la question (index lexical). */
  parLesMots: boolean;
  /**
   * L'ordre de lecture de ce texte, lu en base (`legal.sources`, ou celui du
   * corpus quand c'est un code consolidé) : le plus petit se lit d'abord.
   * Absent sur une ligne d'avant la colonne : le texte se range en dernier.
   */
  ordreDeLecture?: number | null;
  /** Le score de fusion des deux classements (RRF). */
  score: number;
  /**
   * Aucune version de cet article n'est en vigueur au jour demandé : le
   * corpus en connaît une avant et une après. `validFrom`/`validTo` sont
   * alors ceux de la dernière version connue, `reprise` le début de la
   * suivante. Un tel passage ne se remet JAMAIS au modèle.
   */
  lacune: boolean;
  reprise: string | null;
  /** Le texte remis est l'article entier ; sinon, son début et le voisinage de ce qui répond. */
  entier?: boolean;
  /** Publié, mais en vigueur seulement après le jour demandé. */
  aVenir?: boolean;
  lecture?: LectureDUnArticle | null;
  /** Ce que le corpus n'a pas établi sur cette version : une édition absente, une date retenue. */
  reserves?: string[];
  lien?: LienDUnPassage | null;
}

/**
 * La constante de la fusion par rangs réciproques. 60 est la valeur de
 * l'article qui l'a introduite (Cormack et al., 2009) : elle aplatit l'écart
 * entre les premiers rangs, pour qu'aucun des deux classements n'écrase
 * l'autre. Un réglage de recherche, pas une règle fiscale : R4 ne s'y applique
 * pas.
 */
const RRF_K = 60;
/** Assez pour une question de trois phrases ; au-delà, chaque mot de plus dilue le sujet. */
export const MOTS_DE_RECHERCHE_MAX = 24;
/** Combien de candidats chaque classement verse à la fusion. */
const CANDIDATS_PAR_CLASSEMENT = 60;
/**
 * Un fragment sans empreinte n'a pas de distance : rien ne dit qu'il parle du sujet, sinon les
 * mots. Il entre quand il porte au moins cette part des mots de la question.
 */
const PART_DES_MOTS_SANS_EMPREINTE = 0.5;
/** Si aucun texte n'atteint cette part, ceux qui approchent le mieux placé, jamais sous ce plancher. */
const PART_DU_MIEUX_PLACE = 0.8;
const PART_PLANCHER = 0.3;
/** Combien d'articles de conventions que la personne ne nomme pas entrent dans un dossier. */
const CONVENTIONS_DU_MODELE = 3;
/** L'ouverture d'un article pose sa règle ; la suite en détaille les cas. */
const POIDS_DE_L_OUVERTURE = 1.25;
/** Au-delà, la liste ne désigne plus rien. */
const TEXTES_DU_SUJET_MAX = 8;
/** Un mot que plus de noms portent est un mot ordinaire : il ne désigne aucun texte. */
const NOMS_D_UN_MOT_PRECIS = 3;
/** Assez pour lire le titre d'un article dans un sommaire. */
const DEBUT_D_UN_ARTICLE = 90;
const ARTICLES_PAR_PARTIE = 150;
/** Jusqu'où un texte déjà publié mais pas encore en vigueur entre dans la recherche. */
const HORIZON_DES_TEXTES_A_VENIR = "3 months";
/** La taille d'une partie quand un texte s'ouvre en entier. */
const CARACTERES_PAR_PARTIE = 24_000;
/** Un texte long se cherche par blocs ; chaque bloc retenu vient avec celui qui le suit. */
const CARACTERES_PAR_BLOC = 1_500;
const BLOCS_RETENUS = 4;

/** Les passages d'un texte long qui portent les mots cherchés, dans l'ordre du texte. */
function passagesQuiPortent(texte: string, cherche: string): string | null {
  const blocs: string[] = [""];
  for (const ligne of texte.split(/(?<=\n|\. )/)) {
    if (blocs.at(-1)!.length + ligne.length > CARACTERES_PAR_BLOC && blocs.at(-1)) blocs.push("");
    blocs[blocs.length - 1] += ligne;
  }
  const rangs = parMotsRares([...blocs.keys()], (i) => blocs[i]!, cherche).slice(0, BLOCS_RETENUS);
  if (rangs.length === 0) return null;
  const gardes = [...new Set(rangs.flatMap((i) => [i, i + 1]))]
    .filter((i) => i < blocs.length)
    .sort((a, b) => a - b);
  return gardes
    .map((i, k) => (k > 0 && gardes[k - 1] !== i - 1 ? "[…]\n" : "") + blocs[i]!)
    .join("")
    .slice(0, CARACTERES_PAR_PARTIE);
}

/** Les textes qui ne valent plus au jour dit ($n) : abrogés ou remplacés, preuve en base. */
const mortsAu = (jour: string) => `
  select e.jurisdiction, e.corpus, e.numero from legal.etats e
   where e.etat in ('abroge', 'remplace')
     and coalesce(e.effet_le,
                  make_date(substring(e.preuve_corpus from '\\d{4}$')::int, 1, 1),
                  '-infinity'::date) <= ${jour}::date`;

function enPassage(r: Record<string, unknown>): PassageTrouve {
  const nombre = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return {
    corpus: r["corpus"] as string,
    numero: r["numero"] as string,
    validFrom: enDate(r["valid_from"]),
    validTo: enDate(r["valid_to"]),
    ordreDeLecture: nombre(r["ordre_de_lecture"]),
    ordinal: Number(r["ordinal"]),
    langue: r["langue"] as string,
    texte: r["texte"] as string,
    entete: (r["entete"] as string | null) ?? null,
    statut: r["statut"] as string,
    abrogePar: (r["abroge_par"] as string | null) ?? null,
    nature: (r["nature"] as string | null) ?? null,
    autorite: (r["autorite"] as string | null) ?? null,
    opposableA: (r["opposable_a"] as string | null) || null,
    jortReference: (r["jort_reference"] as string | null) ?? null,
    provenance: r["extraction_confiance"] as string,
    distance: nombre(r["distance"]),
    parLesMots: Boolean(r["par_les_mots"]),
    score: Number(r["score"] ?? 0),
    lacune: Boolean(r["lacune"]),
    reprise: enDate(r["reprise"]),
  };
}

const cleDe = (t: { corpus: string; numero: string }) => `${t.corpus}|${t.numero}`;

/** pg rend une date SQL comme un Date à minuit LOCALE : `toISOString` la
 *  ramènerait en UTC et afficherait la veille. On la rend telle qu'elle est. */

export const corpus = {
  /**
   * L'encodeur en vigueur : modèle, dimension de la colonne, adresse, délai.
   *
   * Le serveur le demande AVANT d'encoder : c'est ce qui garantit que la question
   * et le corpus vivent dans le même espace. Réservé au serveur.
   */
  async encodeur(db: Requete): Promise<ReglageDeLEncodeur> {
    const { rows } = await db.query<{ e: ReglageDeLEncodeur | null }>(
      "select public.corpus_encodeur() as e",
    );
    const encodeur = rows[0]?.e;
    if (!encodeur) throw new Error("corpus.aucun_modele_empreinte_en_vigueur");
    return encodeur;
  },

  /**
   * Les paramètres fiscaux qui se rapportent à cette question.
   *
   * ================================================= POURQUOI PAS TOUS
   *
   * Il y en a 454, tous en vigueur, et cent kilo-octets de texte. Les
   * transmettre à chaque question quadruplerait le coût et noierait la
   * question sous le référentiel. Il faut choisir, et le choix doit être
   * MÉCANIQUE — un paramètre écarté par erreur, c'est un chiffre que Malica
   * n'a pas et qu'elle ira chercher dans le texte de loi, au risque de le lire
   * de travers.
   *
   * ================================================= DEUX FILETS, PAS UN
   *
   * Le premier tient à ceci : un paramètre CITE son article. La recherche
   * vectorielle vient justement de rapporter des articles. On prend donc les
   * paramètres accrochés aux textes qu'elle a sous les yeux — le chiffre et
   * l'article arrivent ensemble, et ils ne peuvent pas se contredire.
   *
   * Le second rattrape ce que le premier laisse : une question dont aucun
   * article n'est remonté peut quand même viser un paramètre par son nom.
   * « timbre », « acompte », « retenue » suffisent à le retrouver.
   *
   * =============================================================== LA DATE
   *
   * On rend le paramètre en vigueur À LA DATE DEMANDÉE, pas aujourd'hui. Un
   * taux de 2026 ne répond pas sur un exercice 2023, et la contrainte
   * d'exclusion en base garantit qu'il n'y en a jamais deux pour une période.
   */
  async parametresPour(
    db: Requete,
    input: {
      jurisdiction: string;
      /** Les articles remontés par la recherche. */
      articles?: Array<{ corpus: string; numero: string }>;
      /** Les mots de la question, déjà réduits aux plus significatifs. */
      mots?: string[];
      jour?: string | null;
      nb?: number;
    },
  ) {
    const articles = input.articles ?? [];
    const mots = (input.mots ?? []).filter((m) => m.length >= 2).slice(0, 12);
    const nb = Math.min(Math.max(input.nb ?? 25, 1), 60);

    const { rows } = await db.query<Record<string, unknown>>(
      `with vise as (
         select p.*,
                -- Un paramètre accroché à un article transmis passe devant :
                -- c'est le lien le plus sûr entre un chiffre et son fondement.
                -- Sa place est celle de son article dans la liste remise : le
                -- chiffre du texte qui répond le mieux vient d'abord.
                (select min(a.place)
                   from unnest($2::text[], $3::text[]) with ordinality as a(corpus, numero, place)
                  where a.corpus = any(string_to_array(p.corpus, '/'))
                    and p.article ~* ('(^|[^0-9])' || regexp_replace(a.numero, '\\s+', '\\\\s+', 'g') || '($|[^0-9])')
                ) as place
           from ref.fiscal_parameters p
          where p.jurisdiction = $1
            and p.valid_from <= coalesce($4::date, current_date)
            and (p.valid_to is null or p.valid_to > coalesce($4::date, current_date))
       ),
       /*
        * LE POIDS D'UN MOT : l'inverse du nombre de paramètres qu'il touche.
        * « taux » en touche des dizaines et ne désigne rien ; « honoraires » ou
        * « timbre » en touchent une poignée et désignent le sujet. Sans ce
        * poids, la coupe tombait dans l'ordre alphabétique des codes : le
        * 11 novembre 2026, « retenue sur les honoraires d'un avocat » rendait
        * vingt-cinq taux sans rapport et laissait dehors celui de l'article 52.
        */
       touche as (
         select v.code, m.mot
           from vise v
           join unnest($5::text[]) as m(mot)
             -- Un sigle (« tva », « is ») ne vaut que comme segment entier du
             -- code : « is » se trouve au milieu de la moitié des libellés.
             on case when length(m.mot) < 4
                     then lower(m.mot) = any(string_to_array(lower(v.code), '_'))
                     else v.code ilike '%' || m.mot || '%' or v.libelle ilike '%' || m.mot || '%'
                end
       ),
       poids as (
         select t.code, sum(1.0 / f.n) as poids
           from touche t
           join (select mot, count(*) as n from touche group by mot) f on f.mot = t.mot
          group by t.code
       )
       select vise.code, libelle, forme, echelle, valeur_brute, corpus, article, citation,
              autorite, confiance, valid_from, valid_to, note,
              -- Un barème se lit dans ses tranches, jamais dans sa graphie brute.
              (select jsonb_agg(jsonb_build_object('min', b.borne_min, 'max', b.borne_max,
                                                   'taux', b.taux) order by b.ordre)
                 from ref.fiscal_scale_brackets b
                where b.jurisdiction = vise.jurisdiction and b.parameter_code = vise.code
                  and b.valid_from = vise.valid_from) as tranches
         from vise
         left join poids on poids.code = vise.code
        where place is not null or poids.poids is not null
        order by place nulls last, poids.poids desc nulls last, vise.code
        limit $6`,
      [
        input.jurisdiction,
        articles.map((a) => a.corpus),
        articles.map((a) => a.numero),
        input.jour ?? null,
        mots,
        nb,
      ],
    );

    return rows.map((r) => ({
      code: r["code"] as string,
      libelle: r["libelle"] as string,
      forme: r["forme"] as string,
      echelle: r["echelle"] as string,
      ...valeurDuParametre(r["valeur_brute"] as string, r["tranches"] as TrancheDeBareme[] | null),
      corpus: r["corpus"] as string,
      article: (r["article"] as string | null) ?? null,
      citation: (r["citation"] as string | null) ?? null,
      autorite: r["autorite"] as string,
      confiance: r["confiance"] as string,
      validFrom: enDate(r["valid_from"]),
      validTo: enDate(r["valid_to"]),
      note: (r["note"] as string | null) ?? null,
    }));
  },

  /**
   * Existe-t-il, pour ces articles, une édition plus récente que celle qu'on
   * a transmise — dans une AUTRE LANGUE ?
   *
   * ============================================================== LE DÉFAUT
   *
   * La recherche rend un fragment par article, le plus proche de la question.
   * Une question posée en français ramène donc le texte français. Or les
   * éditions alternent : le code de la TVA a ses trois dernières éditions
   * françaises jusqu'en 2023, puis deux arabes, 2025 et 2026.
   *
   * Malica reçoit alors le français de 2023, constate qu'il a expiré, et
   * conclut qu'elle ne connaît pas le droit en vigueur — alors que l'arabe de
   * 2026 dit la même chose et fait foi. Mesuré : 304 articles, sur trois
   * codes, n'ont AUCUNE édition française en cours.
   *
   * Ce contrôle ne corrige pas la recherche : il dit ce qu'elle a laissé de
   * côté, pour que la réponse le mentionne au lieu de renvoyer le client
   * chercher le texte lui-même.
   */
  async editionsPlusRecentes(
    db: Requete,
    articles: Array<{ corpus: string; numero: string; validFrom: string | null }>,
  ): Promise<Array<{ corpus: string; numero: string; validFrom: string; langue: string }>> {
    if (!Array.isArray(articles) || articles.length === 0) return [];

    const { rows } = await db.query<Record<string, unknown>>(
      `select distinct on (a.corpus, a.numero)
              a.corpus, a.numero, v.valid_from, v.langue_faisant_foi as langue
         from unnest($1::text[], $2::text[], $3::date[]) as d(corpus, numero, depuis)
         join legal.articles a on a.corpus = d.corpus and a.numero = d.numero
         join legal.article_versions v on v.article_id = a.id
        where d.depuis is not null and v.valid_from > d.depuis
        order by a.corpus, a.numero, v.valid_from desc`,
      [
        articles.map((a) => a.corpus),
        articles.map((a) => a.numero),
        articles.map((a) => a.validFrom),
      ],
    );

    return rows.map((r) => ({
      corpus: r["corpus"] as string,
      numero: r["numero"] as string,
      validFrom: enDate(r["valid_from"]) ?? "",
      langue: r["langue"] as string,
    }));
  },

  /**
   * La recherche HYBRIDE du conseil cité : les vecteurs ET les mots.
   *
   * ====================================================== POURQUOI LES DEUX
   *
   * Le vecteur saisit le sens (« ce que je retiens sur un loyer » trouve la
   * retenue à la source sur les loyers) ; il dilue les signaux exacts — un
   * numéro d'article, « acompte provisionnel », « 51 ter ». L'index lexical
   * (`legal.chunks.recherche`, en-tête en poids A) fait l'inverse. On fusionne
   * les deux classements par rangs réciproques (RRF) : aucun score à
   * calibrer, seuls les rangs comptent.
   *
   * ====================================================== CE QUI NE CHANGE PAS
   *
   * La règle du temps : UNE version par article, celle en vigueur au jour
   * demandé. Deux versions d'un même article ne peuvent jamais arriver
   * ensemble — c'est la base qui le garantit, pas la consigne.
   *
   * Le seuil : un passage trouvé par le seul vecteur doit être à moins de
   * `distanceMax` ; un passage trouvé AUSSI par les mots garde sa place
   * jusqu'à `distanceMaxMots`. Au-delà, il parle d'autre chose, et il n'entre
   * pas — un article réel cité à l'appui d'une réponse fausse la rendrait
   * crédible.
   *
   * Les lois de finances et la doctrine entrent : la date fait le tri. Le
   * texte consolidé passe devant à score voisin, par un léger avantage.
   */
  async rechercherHybride(
    db: Requete,
    input: {
      /** L'empreinte de la question ; nulle quand l'encodeur ne répond pas : les mots cherchent seuls. */
      vecteur: number[] | null;
      /** Les mots de la question, déjà réduits (voir `motsDeRecherche`). */
      mots: string[];
      /** La question entière : les sujets à plusieurs mots et les textes nommés s'y lisent. */
      question?: string;
      jour: string;
      nb: number;
      distanceMax: number;
      distanceMaxMots: number;
      /** Les numéros d'article que la personne a écrits (« article 52 »). */
      numeros?: string[];
      /** La juridiction du dossier : sans elle, ni état ni lien (R4, aucun défaut). */
      jurisdiction?: string;
      /** Combien de textes liés s'ajoutent aux passages trouvés. */
      liensMax?: number;
      /** La longueur du dossier remis au modèle ; elle décide des articles rendus en entier. */
      caracteresMax?: number;
    },
  ): Promise<PassageTrouve[]> {
    const vecteur = input.vecteur;
    if (vecteur !== null && (!Array.isArray(vecteur) || vecteur.length === 0)) {
      throw new Error("corpus.empreinte_absente");
    }
    if (vecteur?.some((n) => typeof n !== "number" || !Number.isFinite(n))) {
      throw new Error("corpus.empreinte_invalide");
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.jour ?? "")) throw new Error("corpus.jour_invalide");
    const nb = Math.min(Math.max(Math.trunc(input.nb ?? 8), 1), 20);
    const mots = (Array.isArray(input.mots) ? input.mots : [])
      .filter((m) => typeof m === "string" && m.trim().length > 0)
      .map((m) => m.replace(/["'():&|!<>*]/g, " ").trim())
      .filter((m) => m.length > 0)
      .slice(0, MOTS_DE_RECHERCHE_MAX);
    const numeros = (Array.isArray(input.numeros) ? input.numeros : [])
      .filter((n) => typeof n === "string" && n.trim().length > 0)
      .slice(0, 8);

    // « l'article 13 bis » désigne un numéro, pas un sujet.
    const motsDuNumero = new Set(
      numeros.length > 0
        ? ["article", "articles", ...numeros.flatMap((n) => n.toLowerCase().split(/\s+/))]
        : [],
    );
    const motsDuSujet = mots.filter((m) => !motsDuNumero.has(m));
    const question = (input.question ?? mots.join(" ")).slice(0, 2000);

    const { rows } = await db.query<Record<string, unknown>>(
      `with derniere as (
         /*
          * Une édition par article, mais dans CHACUNE de ses langues : la loi de finances 2026 a son
          * texte arabe et sa traduction, de même date. N'en garder qu'une cacherait l'autre à la
          * question posée dans sa langue ; un_par_article n'en remet ensuite qu'une.
          */
         select distinct on (e.article_id, e.langue)
                e.id, e.article_id, e.valid_from, e.valid_to,
                e.jort_reference, e.extraction_confiance, false as lacune,
                null::date as reprise
           from (select v.*, v.texte_ar is null as langue,
                        max(v.valid_from) over (partition by v.article_id) as derniere_edition
                   from legal.article_versions v
                  where v.valid_from <= $3::date
                    and (v.valid_to is null or v.valid_to > $3::date)) e
          where e.valid_from = e.derniere_edition
          order by e.article_id, e.langue, e.version_num desc
       ),
       /*
        * LES LACUNES : un article qui a une version AVANT le jour et une
        * APRÈS, mais aucune qui le couvre. Le corpus ne sait pas ce qu'il
        * disait ce jour-là. On garde sa dernière version connue — pour la
        * classer, jamais pour la remettre au modèle : si elle est ce qui
        * répond le mieux, la réponse est « pas de version en vigueur », et
        * c'est le code qui le dit (règle du temps).
        */
       lacunes as (
         select distinct on (v.article_id)
                v.id, v.article_id, v.valid_from, v.valid_to,
                v.jort_reference, v.extraction_confiance, true as lacune,
                (select min(s.valid_from) from legal.article_versions s
                  where s.article_id = v.article_id and s.valid_from > $3::date) as reprise
           from legal.article_versions v
          where v.valid_to is not null and v.valid_to <= $3::date
            and not exists (select 1 from derniere d where d.article_id = v.article_id)
            and exists (select 1 from legal.article_versions s
                         where s.article_id = v.article_id and s.valid_from > $3::date)
          order by v.article_id, v.valid_from desc, v.version_num desc
       ),
       /*
        * LES TEXTES À VENIR : la loi de finances de l'année qui vient est votée et publiée avant
        * d'entrer en vigueur. Qui prépare janvier doit la trouver en décembre ; sa date
        * d'application l'accompagne. Seulement les articles qui n'ont rien d'autre au jour dit.
        */
       a_venir as (
         select distinct on (v.article_id, v.texte_ar is null)
                v.id, v.article_id, v.valid_from, v.valid_to,
                v.jort_reference, v.extraction_confiance, false as lacune, null::date as reprise
           from legal.article_versions v
          where v.valid_from > $3::date
            and v.valid_from <= $3::date + interval '${HORIZON_DES_TEXTES_A_VENIR}'
            and not exists (select 1 from legal.article_versions a
                             where a.article_id = v.article_id and a.valid_from <= $3::date)
          order by v.article_id, v.texte_ar is null, v.valid_from, v.version_num desc
       ),
       versions as (
         select * from derniere union all select * from lacunes union all select * from a_venir
       ),
       morts as (${mortsAu("$3")}),
       -- Les sujets de la question : chacun sous toutes ses formes, français, arabe et sigle.
       sujets as (select * from legal.sujets_de_la_question($9, $2, $8::text[])),
       fragments as (
         select c.*, d.article_id, d.valid_from, d.valid_to, d.jort_reference,
                d.extraction_confiance, d.lacune, d.reprise,
                a.jurisdiction, a.corpus, a.numero, a.statut, a.abroge_par, a.source_code
           from legal.chunks c
           join versions d on d.id = c.article_version_id
           join legal.articles a on a.id = d.article_id
          -- Un texte abrogé ou remplacé n'entre que si la personne le demande par son numéro.
          where a.numero = any($7::text[])
             or not exists (select 1 from morts m
                             where m.jurisdiction = a.jurisdiction and m.corpus = a.corpus
                               and m.numero = a.numero)
       ),
       touches as materialized (
         -- Un texte arabe porte aussi son nom en français : la question le trouve par l'un ou par l'autre.
         select f.id, m.n from sujets m join fragments f on f.recherche @@ m.fr
         union
         select f.id, m.n from sujets m join fragments f on f.recherche_ar @@ m.ar
       ),
       /*
        * LE POIDS D'UN MOT : sa rareté dans le corpus. « taux » est partout et ne désigne rien ;
        * « avocat » est dans quelques textes et désigne le sujet. Un mot introuvable ne pèse pas.
        */
       poids as (
         select n, ln(1 + (select count(*) from fragments)::numeric / count(distinct id)) as p
           from touches group by n
       ),
       /*
        * Un mot qui n'existe que dans une langue ne pénalise qu'à moitié les textes de l'autre :
        * une question en arabe doit trouver l'article qui n'a que son texte français.
        */
       par_langue as (
         select f.langue = 'ar' as arabe, sum(p.p) as total
           from (select distinct t.n, k.langue from touches t join fragments k on k.id = t.id) f
           join poids p on p.n = f.n group by f.langue = 'ar'
       ),
       par_les_mots as (
         select t.id, sum(p.p) / avg((l.total + (select sum(p) from poids)) / 2) as part
           from touches t join poids p on p.n = t.n
           join fragments f on f.id = t.id
           join par_langue l on l.arabe = (f.langue = 'ar')
          group by t.id
       ),
       seuil as (
         select greatest(least(${PART_DES_MOTS_SANS_EMPREINTE}, ${PART_DU_MIEUX_PLACE} * max(part)),
                         ${PART_PLANCHER}) as part
           from par_les_mots
       ),
       -- Deux sujets de la question écrits l'un près de l'autre : « le taux de l'impôt sur les
       -- sociétés » dit la règle, un article qui cite les deux à dix lignes d'écart ne la dit pas.
       couples as (
         select a.fr && b.fr as fr, a.ar && b.ar as ar
           from sujets a join sujets b on b.n > a.n
          where numnode(a.fr) > 0 and numnode(b.fr) > 0
       ),
       -- Le texte que la personne nomme : « le code de la TVA », « la loi de finances 2026 ».
       nommes as (
         select n.code from legal.corpus_noms n
          where to_tsvector('french'::regconfig, $2 || ' ' || coalesce((
                  select string_agg(g.terme_fr, ' ') from legal.glossaire g
                   where g.jurisdiction = $9 and g.sigle is not null
                     and to_tsvector('simple'::regconfig, lower($2))
                           @@ plainto_tsquery('simple'::regconfig, lower(g.sigle))), ''))
                @@ plainto_tsquery('french'::regconfig, n.nom_fr)
             or to_tsvector('simple'::regconfig, legal.squelette_ar($2))
                @@ plainto_tsquery('simple'::regconfig, nullif(legal.squelette_ar(n.nom_ar), ''))
             or to_tsvector('simple'::regconfig, lower($2))
                @@ plainto_tsquery('simple'::regconfig, lower(n.code))
             -- « la convention avec la France » : personne ne redit le nom de son propre pays.
             or (n.famille = 'convention'
                 and to_tsvector('french'::regconfig, $2)
                     @@ plainto_tsquery('french'::regconfig,
                          'convention ' || nullif(split_part(n.nom_fr, '–', 2), '')))
       ),
       /*
        * LES CONVENTIONS SONT ÉCRITES SUR UN MÊME MODÈLE : la question que l'une touche, quarante
        * la touchent, et la loi tunisienne n'entrait plus. Celles que la personne ne nomme pas
        * n'ont donc que quelques places à elles toutes.
        */
       du_modele as (
         select n.code from legal.corpus_noms n
          where n.famille = 'convention' and not exists (select 1 from nommes x where x.code = n.code)
       ),
       /*
        * UN SEUL ESPACE, OU LES MOTS. Une empreinte d'un autre modèle n'est pas « loin » : sa
        * distance ne veut rien dire. Et un corpus à moitié réencodé classerait devant les autres
        * les textes déjà refaits. Tant qu'il reste une empreinte d'avant, les mots cherchent seuls.
        */
       encodeur as (
         select not exists (select 1 from legal.chunks c
                             where c.pricing_id <> all (array(select app.espace_du_corpus())))
                  as meme_espace
       ),
       candidats as (
         select c.id, c.article_version_id, c.article_id, c.corpus, c.numero, c.valid_from,
                c.valid_to, c.lacune, c.reprise,
                c.statut, c.abroge_par, s.libelle as nature, s.autorite,
                array_to_string(s.opposable_a, ', ') as opposable_a,
                c.jort_reference, c.extraction_confiance,
                c.ordinal, c.langue, c.recherche, c.recherche_ar,
                coalesce(
                  n.porte_le_droit,
                  exists (select 1 from legal.ingestion_queue q
                           where q.corpus = c.corpus and q.type_document = 'CODE_CONSOLIDE')
                ) as consolide,
                -- L'ordre de lecture, en base : celui du corpus s'il en a un
                -- (un code consolidé), sinon celui de la nature du texte.
                coalesce(n.ordre_de_lecture, s.ordre_de_lecture) as ordre_de_lecture,
                -- Le numéro que la personne a écrit elle-même, et le texte qu'elle nomme.
                c.numero = any($7::text[]) as ecrit,
                exists (select 1 from nommes x where x.code = c.corpus) as nomme,
                case when (select meme_espace from encodeur)
                     then c.embedding operator(extensions.<=>) $1::extensions.vector
                end as distance
           from fragments c
           left join legal.sources s on s.code = c.source_code
           left join legal.corpus_noms n on n.code = c.corpus
       ),
       par_vecteur as (
         select id, row_number() over (order by distance) as rang
           from candidats where distance is not null order by distance limit ${CANDIDATS_PAR_CLASSEMENT}
       ),
       -- Sans distance pour départager, il faut assez de mots de la question ; ou l'article nommé.
       designes as (
         select k.id, k.ecrit and k.nomme as exact, coalesce(m.part, 0) as rang_mots,
                k.ordre_de_lecture, k.ordinal
           from candidats k left join par_les_mots m on m.id = k.id
          where (m.id is not null
                 and (k.distance is not null or k.ecrit or m.part >= (select part from seuil)))
             or (k.ecrit and k.nomme)
       ),
       -- Seuls les fragments en tête se départagent par la proximité de leurs mots.
       en_tete as (
         select d.*, d.rang_mots
                  * (1 + coalesce(case when k.langue = 'ar'
                       then (select sum(ts_rank_cd('{1,0,0,0}', k.recherche_ar, c.ar, 32)) from couples c)
                       else (select sum(ts_rank_cd('{1,0,0,0}', k.recherche, c.fr, 32)) from couples c)
                     end, 0))
                  * case when k.ordinal = 1 then ${POIDS_DE_L_OUVERTURE} else 1 end as fin
           from (select * from designes
                  order by exact desc, rang_mots desc, ordre_de_lecture, ordinal
                  limit ${CANDIDATS_PAR_CLASSEMENT * 10}) d
           join candidats k on k.id = d.id
       ),
       par_mots as (
         select id, row_number() over (order by exact desc, fin desc) as rang
           from en_tete order by exact desc, fin desc limit ${CANDIDATS_PAR_CLASSEMENT}
       ),
       /*
        * LE TROISIÈME CLASSEMENT : les textes qui se lisent d'abord. La
        * doctrine commente un sujet à la fois, la loi en règle vingt dans un
        * article : au vecteur comme aux mots, une note commune passe devant
        * l'article qu'elle commente. Le 11 novembre 2026, « la retenue sur
        * les honoraires » et « le timbre d'une facture » ne remontaient que
        * des notes communes, et le modèle répondait sans l'article du code.
        * On classe donc à part les passages du premier ordre de lecture
        * arrêté en base (le code consolidé), par distance, et ce classement
        * vote comme les deux autres. Aucun seuil n'est levé pour autant.
        * Sans distance (l'encodeur ne répond pas), les mots tiennent ce rang.
        * Une convention ne se lit d'abord que si la personne la nomme : elle déroge à la loi pour
        * qui relève de deux pays, elle ne la remplace pas.
        */
       par_ordre as (
         select k.id, row_number() over (order by k.distance, m.fin desc) as rang
           from candidats k left join en_tete m on m.id = k.id
          where (k.distance is not null or m.id is not null)
            and k.ordre_de_lecture = (select min(ordre_de_lecture) from candidats)
            and not exists (select 1 from du_modele d where d.code = k.corpus)
          order by k.distance, m.fin desc limit ${CANDIDATS_PAR_CLASSEMENT}
       ),
       fusion as (
         select k.*, pm.rang is not null as par_les_mots,
                coalesce(1.0 / (${RRF_K} + pv.rang), 0)
                  /*
                   * Les mots seuls, sans distance : une voix vaut ce que le passage couvre de la
                   * question, et le rang de lecture ne s'ajoute qu'à qui répond. Un code qui n'en
                   * portait que la moitié avait deux voix, et passait devant la loi qui la portait
                   * entière et n'en avait qu'une.
                   */
                  + c.part * (coalesce(1.0 / (${RRF_K} + pm.rang), 0)
                      + c.part * (coalesce(1.0 / (${RRF_K} + po.rang), 0)
                          + case when k.consolide then 0.002 else 0 end))
                  -- Un numéro écrit par la personne départage à score voisin.
                  + case when k.ecrit then 0.01 else 0 end
                  -- Le numéro ET son texte : « l'article 13 bis du code de la TVA » se rend d'abord.
                  + case when k.ecrit and k.nomme then 0.1 when k.nomme then 0.02 else 0 end
                  as score
           from candidats k
           left join par_vecteur pv on pv.id = k.id
           left join par_mots pm on pm.id = k.id
           left join par_ordre po on po.id = k.id
           left join par_les_mots m on m.id = k.id
          cross join lateral (
            select case when k.distance is null
                        then coalesce(m.part / (select max(part) from par_les_mots), 1)
                        else 1 end as part
          ) c
          where (pv.rang is not null or pm.rang is not null or po.rang is not null)
            and (k.distance is null
                 or k.distance <= $5
                 or (k.ecrit and k.nomme)
                 or ((pm.rang is not null or po.rang is not null or k.ecrit)
                     and k.distance <= $6))
       ),
       un_par_article as (
         select distinct on (article_id) *
           from fusion order by article_id, score desc, distance
       ),
       places as (
         select u.*, d.code is null as entre,
                row_number() over (partition by d.code is null
                                       order by u.score desc, u.distance, u.corpus, u.numero) as place
           from un_par_article u left join du_modele d on d.code = u.corpus
       ),
       retenus as (
         select * from places where entre or place <= ${CONVENTIONS_DU_MODELE}
          order by score desc, distance limit $4
       )
       /*
        * LE TEXTE REMIS : le début de l'article (son fragment 1, qui porte
        * d'ordinaire la règle et sa date) et le voisinage du fragment trouvé.
        * Un seul fragment de 1 800 caractères coupait l'article : le
        * 8 novembre 2026, « l'article 110 de la loi de finances 2026 »
        * arrivait par un fragment de fin, sans la phrase « s'appliquent à
        * compter du 1er janvier 2026 ».
        */
       select r.corpus, r.numero, r.valid_from, r.valid_to, r.ordinal, r.langue,
              (select string_agg(x.texte, E'\n' order by x.ordinal)
                 from legal.chunks x
                where x.article_version_id = r.article_version_id
                  and (x.ordinal = 1 or x.ordinal between r.ordinal - 1 and r.ordinal + 1)
              ) as texte,
              -- Le même extrait sans le voisinage : ce qui reste quand le dossier est plein.
              (select string_agg(x.texte, E'\n' order by x.ordinal)
                 from legal.chunks x
                where x.article_version_id = r.article_version_id
                  and x.ordinal in (1, r.ordinal)
              ) as texte_serre,
              (select coalesce(v.texte_ar, v.texte_fr) from legal.article_versions v
                where v.id = r.article_version_id) as texte_entier,
              (select x.entete from legal.chunks x where x.id = r.id) as entete,
              r.statut, r.abroge_par, r.nature, r.autorite, r.opposable_a, r.jort_reference,
              r.extraction_confiance, round(r.distance::numeric, 4) as distance,
              r.par_les_mots, round(r.score::numeric, 6) as score, r.lacune, r.reprise,
              r.ordre_de_lecture
         from retenus r
        order by r.score desc, r.distance`,
      [
        vecteur ? `[${vecteur.join(",")}]` : null,
        question,
        input.jour,
        nb,
        input.distanceMax,
        input.distanceMaxMots,
        numeros,
        motsDuSujet,
        input.jurisdiction ?? null,
      ],
    );

    const liensMax = Math.max(Math.trunc(input.liensMax ?? 0), 0);
    const part = partDesPassages(input.caracteresMax, nb, liensMax);
    const passages = remettreEnEntier(
      dansLeDossier(liensMax > 0 ? laisserLaPart(rows, part) : rows, input.caracteresMax),
      part,
    );
    if (!input.jurisdiction || passages.length === 0) return passages;
    return suivreLesLiens(db, {
      passages,
      jurisdiction: input.jurisdiction,
      jour: input.jour,
      question,
      mots: motsDuSujet,
      liensMax,
      caracteres: (input.caracteresMax ?? 0) - longueur(passages),
    });
  },

  /**
   * UN texte du corpus, en entier : l'article dans la version qui vaut au jour dit, avec son état,
   * ce qui l'a changé et les notes qui le commentent. Un texte trop long pour un seul message
   * s'ouvre par parties, sans rien perdre : `parties` dit combien il en reste. Avec `cherche`, un
   * texte long rend les passages qui portent ces mots, au lieu d'une partie prise au hasard.
   *
   * L'article qui n'entre en vigueur que plus tard s'ouvre aussi ; sa date le dit.
   */
  async ouvrirLeTexte(
    db: Requete,
    input: {
      jurisdiction: string;
      corpus: string;
      numero: string;
      jour: string;
      partie?: number;
      cherche?: string;
    },
  ): Promise<TexteOuvert | null> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.jour ?? "")) throw new Error("corpus.jour_invalide");
    const [ouvert] = await lireLesTextes(db, [input], input.jurisdiction, input.jour);
    if (!ouvert) return null;
    const parties = Math.max(Math.ceil(ouvert.texte.length / CARACTERES_PAR_PARTIE), 1);
    const partie = Math.min(Math.max(Math.trunc(input.partie ?? 1), 1), parties);
    const [lu] = await poserLaLecture(db, [ouvert], input.jurisdiction, input.jour);
    const passages =
      parties > 1 && input.cherche ? passagesQuiPortent(ouvert.texte, input.cherche) : null;
    const texte =
      passages ??
      ouvert.texte.slice((partie - 1) * CARACTERES_PAR_PARTIE, partie * CARACTERES_PAR_PARTIE);
    return {
      passage: { ...lu!, texte, entier: parties === 1 },
      partie,
      parties,
      ...(passages ? { choisis: true } : {}),
    };
  },

  /**
   * LES TEXTES DONT LE NOM PORTE UN SUJET DE LA QUESTION : la loi du métier, sa convention
   * collective, son cahier des charges. La recherche rend des extraits ; elle ne dit pas qu'un texte
   * entier existe. Comptent les sujets du glossaire, puis les mots de la question eux-mêmes, quand
   * peu de noms les portent : « imprimerie » désigne une convention, « société » n'en désigne aucune.
   * Les lois de finances et les notes n'y sont pas, leur nom ne dit que l'année.
   */
  async textesDuSujet(
    db: Requete,
    input: { jurisdiction: string; question: string; mots: string[] },
  ): Promise<TexteDuSujet[]> {
    const { rows } = await db.query<TexteDuSujet>(
      `with noms as (
         select n.code, n.nom_fr, n.nom_ar,
                to_tsvector('french'::regconfig, coalesce(n.nom_fr, '')) as fr,
                to_tsvector('simple'::regconfig, legal.squelette_ar(n.nom_ar)) as ar,
                (select count(*) from legal.articles a
                  where a.jurisdiction = $1 and a.corpus = n.code)::int as articles
           from legal.corpus_noms n
          where n.famille not in ('loi_finances', 'doctrine')
       ),
       sujets as (
         select 's' || s.n as n, s.fr, s.ar, true as sur
           from legal.sujets_de_la_question($1, $2, '{}'::text[]) s
         union all
         select 'm' || m.lexeme, quote_literal(m.lexeme)::tsquery, null::tsquery, false
           from unnest(to_tsvector('french'::regconfig, array_to_string($4::text[], ' '))) m
       ),
       touches as (
         select t.n, t.code from (
           select s.n, s.sur, x.code, count(*) over (partition by s.n) as noms
             from sujets s join noms x on (x.fr @@ s.fr or x.ar @@ s.ar) and x.articles > 0) t
          where t.sur or t.noms <= $5
       ),
       poids as (
         select n, ln(1 + (select count(*) from noms)::numeric / count(*)) as p from touches group by n
       )
       select x.code, coalesce(x.nom_fr, x.nom_ar) as nom, x.articles
         from touches t join poids p on p.n = t.n join noms x on x.code = t.code
        group by x.code, x.nom_fr, x.nom_ar, x.articles
        order by sum(p.p) desc, x.code limit $3`,
      [
        input.jurisdiction,
        input.question.slice(0, 2000),
        TEXTES_DU_SUJET_MAX,
        input.mots.slice(0, 40),
        NOMS_D_UN_MOT_PRECIS,
      ],
    );
    return rows;
  },

  /** LE SOMMAIRE D'UN TEXTE : ses articles, chacun avec ses premiers mots. Vide si le corpus ne l'a pas. */
  async sommaireDuTexte(
    db: Requete,
    input: { jurisdiction: string; corpus: string; jour: string; partie?: number },
  ): Promise<Sommaire> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.jour ?? "")) throw new Error("corpus.jour_invalide");
    const { rows } = await db.query<LigneDeSommaire>(
      `select a.corpus, a.numero,
              left(regexp_replace(coalesce(v.texte_fr, v.texte_ar), '[[:space:]]+', ' ', 'g'), $4) as debut
         from legal.articles a
        cross join lateral (
          select x.texte_fr, x.texte_ar from legal.article_versions x
           where x.article_id = a.id
           order by (x.valid_from <= $3::date) desc,
                    case when x.valid_from <= $3::date then x.valid_from end desc,
                    x.valid_from, x.version_num desc
           limit 1) v
        where a.jurisdiction = $1 and lower(a.corpus) = lower($2)
        order by nullif(substring(a.numero from '[0-9]+'), '')::numeric nulls last, a.numero`,
      [input.jurisdiction, input.corpus, input.jour, DEBUT_D_UN_ARTICLE],
    );
    const parties = Math.max(Math.ceil(rows.length / ARTICLES_PAR_PARTIE), 1);
    const partie = Math.min(Math.max(Math.trunc(input.partie ?? 1), 1), parties);
    return {
      total: rows.length,
      articles: rows.slice((partie - 1) * ARTICLES_PAR_PARTIE, partie * ARTICLES_PAR_PARTIE),
      partie,
      parties,
    };
  },
};

/** Un texte entier du corpus, et le nombre de ses articles. */
export interface TexteDuSujet {
  code: string;
  nom: string;
  articles: number;
}

interface LigneDeSommaire {
  corpus: string;
  numero: string;
  debut: string;
}

/** Le sommaire d'un texte, par parties : un code a plus de mille articles. */
export interface Sommaire {
  total: number;
  articles: LigneDeSommaire[];
  partie: number;
  parties: number;
}

const longueur = (passages: readonly PassageTrouve[]) =>
  passages.reduce((n, p) => n + p.texte.length, 0);

/** La part du dossier qui revient aux passages trouvés ; le reste est aux textes liés. */
const partDesPassages = (caracteresMax: number | undefined, nb: number, liensMax: number) =>
  ((caracteresMax ?? 0) * nb) / (nb + liensMax);

/**
 * Les extraits qui tiennent dans le dossier, le meilleur d'abord ; le premier entre toujours. La
 * borne est celle du dossier entier : un texte trouvé passe avant un texte lié.
 */
function dansLeDossier<R extends Record<string, unknown>>(rows: R[], max: number | undefined): R[] {
  if (max === undefined) return rows;
  let total = 0;
  const trop = rows.findIndex((r, i) => (total += String(r["texte"] ?? "").length) > max && i > 0);
  return trop < 0 ? rows : rows.slice(0, trop);
}

/**
 * LA PART DES TEXTES LIÉS EST TENUE. Dix extraits avec leur voisinage remplissaient le dossier : la
 * loi que les liens amenaient n'y gardait qu'une ligne, et le modèle répondait sans la lire. Les
 * passages les moins bien classés perdent d'abord leur voisinage, jusqu'à rendre cette part.
 */
function laisserLaPart<R extends Record<string, unknown>>(rows: R[], part: number): R[] {
  if (part <= 0) return rows;
  const longueurDe = (r: R) => String(r["texte"] ?? "").length;
  let total = rows.reduce((n, r) => n + longueurDe(r), 0);
  return rows
    .toReversed()
    .map((r) => {
      const serre = r["texte_serre"] as string | null;
      if (total <= part || serre === null) return r;
      total -= longueurDe(r) - serre.length;
      return { ...r, texte: serre };
    })
    .toReversed();
}

/**
 * L'ARTICLE ENTIER D'ABORD. Un article se lit avec ses exceptions, et l'exception est souvent dans
 * le dernier alinéa. Tant que la part du dossier le permet, le meilleur passage d'abord, on remet
 * l'article complet ; au-delà, son début et le voisinage de ce qui répond.
 */
function remettreEnEntier(rows: Array<Record<string, unknown>>, part: number): PassageTrouve[] {
  const extraits = rows.map((r) => String(r["texte"] ?? "").length);
  let reste = part - extraits.reduce((n, l) => n + l, 0);
  return rows.map((r, i) => {
    const passage = enPassage(r);
    const entier = (r["texte_entier"] as string | null) ?? "";
    const surplus = entier.length - extraits[i]!;
    if (!entier || surplus > reste) return { ...passage, entier: false };
    reste -= Math.max(surplus, 0);
    return { ...passage, texte: entier, entier: true };
  });
}

/** La version de chaque texte qui vaut au jour dit, sinon la prochaine à entrer en vigueur. */
async function lireLesTextes(
  db: Requete,
  textes: ReadonlyArray<{ corpus: string; numero: string }>,
  jurisdiction: string,
  jour: string,
): Promise<PassageTrouve[]> {
  if (textes.length === 0) return [];
  const { rows } = await db.query<Record<string, unknown>>(
    `select distinct on (d.place)
            a.corpus, a.numero, v.valid_from, v.valid_to, 1 as ordinal,
            case when v.texte_ar is null then 'fr' else 'ar' end as langue,
            coalesce(v.texte_ar, v.texte_fr) as texte, null as entete,
            a.statut, a.abroge_par, s.libelle as nature, s.autorite,
            array_to_string(s.opposable_a, ', ') as opposable_a,
            v.jort_reference, v.extraction_confiance, null as distance,
            false as par_les_mots, 0 as score, false as lacune, null::date as reprise,
            coalesce(n.ordre_de_lecture, s.ordre_de_lecture) as ordre_de_lecture
       from unnest($1::text[], $2::text[]) with ordinality as d(corpus, numero, place)
       join legal.articles a on a.jurisdiction = $3 and a.corpus = d.corpus
                            and lower(a.numero) = lower(d.numero)
       join legal.article_versions v on v.article_id = a.id
       left join legal.sources s on s.code = a.source_code
       left join legal.corpus_noms n on n.code = a.corpus
      where coalesce(v.texte_ar, v.texte_fr) is not null
        and (v.valid_to is null or v.valid_to > $4::date)
      -- En vigueur avant « à venir » ; la plus récente des premières, la plus proche des secondes.
      order by d.place, (v.valid_from > $4::date),
               case when v.valid_from > $4::date then v.valid_from - $4::date
                    else $4::date - v.valid_from end,
               v.version_num desc`,
    [textes.map((t) => t.corpus), textes.map((t) => t.numero), jurisdiction, jour],
  );
  return rows.map((r) => ({ ...enPassage(r), entier: true }));
}

const anneeDe = (date: string | null) => (date ? Number(date.slice(0, 4)) : null);

/** L'état, les changements et les notes de chaque article ; les changements depuis l'année `depuis`. */
async function lectureDesArticles(
  db: Requete,
  articles: ReadonlyArray<{ corpus: string; numero: string; depuis: number | null }>,
  jurisdiction: string,
  jour: string,
): Promise<Array<Record<string, unknown>>> {
  if (articles.length === 0) return [];
  const { rows } = await db.query<Record<string, unknown>>(
    `select corpus, numero, etat, etat_depuis, preuve, changements, notes
       from legal.lecture_des_articles($1, $2::text[], $3::text[], $4::int[], $5::date)`,
    [
      jurisdiction,
      articles.map((a) => a.corpus),
      articles.map((a) => a.numero),
      articles.map((a) => a.depuis),
      jour,
    ],
  );
  return rows;
}

/** Pose sur chaque passage son état prouvé, ses changements postérieurs et ses notes. */
async function poserLaLecture(
  db: Requete,
  passages: readonly PassageTrouve[],
  jurisdiction: string,
  jour: string,
): Promise<PassageTrouve[]> {
  if (passages.length === 0) return [];
  const rows = await lectureDesArticles(
    db,
    passages.map((p) => ({ ...p, depuis: anneeDe(p.validFrom) })),
    jurisdiction,
    jour,
  );
  const lectures = new Map(
    rows.map((r) => [
      cleDe({ corpus: r["corpus"] as string, numero: r["numero"] as string }),
      {
        etat: (r["etat"] as string | null) ?? null,
        etatDepuis: enDate(r["etat_depuis"]),
        preuve: (r["preuve"] as string | null) ?? null,
        changements: r["changements"] as ChangementDUnArticle[],
        notes: r["notes"] as LectureDUnArticle["notes"],
      } satisfies LectureDUnArticle,
    ]),
  );
  const reserves = await reservesDesVersions(db, passages, jurisdiction);
  return passages.map((p) => {
    const lecture = lectures.get(cleDe(p)) ?? null;
    const aVenir = p.validFrom !== null && p.validFrom > jour;
    return {
      ...p,
      ...statutLu(p, lecture),
      aVenir,
      lecture,
      reserves: reserves.get(`${cleDe(p)}@${p.validFrom}`) ?? [],
    };
  });
}

/**
 * LES RÉSERVES D'UNE VERSION, telles que le corpus les porte. Un texte prolongé faute de l'édition
 * de l'année peut avoir changé pour les faits de cette année-là : le modèle doit le lire avec lui.
 */
async function reservesDesVersions(
  db: Requete,
  passages: readonly PassageTrouve[],
  jurisdiction: string,
): Promise<Map<string, string[]>> {
  const { rows } = await db.query<Record<string, unknown>>(
    `select a.corpus, a.numero, v.valid_from, array_agg(distinct r.texte) as reserves
       from unnest($2::text[], $3::text[], $4::date[]) as x(corpus, numero, depuis)
       join legal.articles a on a.jurisdiction = $1 and a.corpus = x.corpus and a.numero = x.numero
       join legal.article_versions v on v.article_id = a.id and v.valid_from = x.depuis
      cross join lateral jsonb_array_elements_text(v.open_issues) as r(texte)
      group by a.corpus, a.numero, v.valid_from`,
    [
      jurisdiction,
      passages.map((p) => p.corpus),
      passages.map((p) => p.numero),
      passages.map((p) => p.validFrom),
    ],
  );
  return new Map(
    rows.map((r) => [
      `${cleDe({ corpus: r["corpus"] as string, numero: r["numero"] as string })}@${enDate(r["valid_from"])}`,
      r["reserves"] as string[],
    ]),
  );
}

/**
 * L'ÉTAT PROUVÉ L'EMPORTE SUR LE STATUT DE L'INGESTION. L'ingestion notait « abrogé » dès que le
 * mot paraissait dans le texte : l'article qui fixe le taux de l'impôt sur les sociétés l'était pour
 * un seul alinéa. L'état se prouve article par article ; à défaut de preuve, le statut reste.
 */
function statutLu(p: PassageTrouve, lecture: LectureDUnArticle | null) {
  switch (lecture?.etat) {
    case "en_vigueur":
    case "en_vigueur_partiel":
      return { statut: "en_vigueur", abrogePar: null };
    case "a_verifier":
      return p.statut === "abroge" ? { statut: "indetermine", abrogePar: null } : {};
    case "abroge":
    case "remplace":
      return { statut: "abroge" };
    default:
      return {};
  }
}

interface LienASuivre {
  cible: { corpus: string; numero: string };
  lien: LienDUnPassage;
}

/** Le premier passage pèse un peu plus que le suivant, pas dix fois plus. */
const AMORTI_DU_RANG = 4;
/** L'article du code en vigueur passe devant la loi de finances qui l'a modifié un jour. */
const POIDS_DU_CODE = 3;
/** Une note explique la règle, elle ne la fait pas : elle pèse la moitié d'un lien vers la loi. */
const POIDS_D_UNE_NOTE = 0.5;
/** Les notes les plus récentes d'un article : l'article 52 en a vingt-deux. */
const NOTES_PAR_ARTICLE = 2;
/** La loi votée se dit, mais celle qui s'applique au jour demandé se lit d'abord. */
const POIDS_A_VENIR = 0.2;
/** La part des liens qui part des passages ; le reste va aux lois qui ont changé les articles atteints. */
const PART_DU_PREMIER_PAS = 0.6;

function pousserLesChangements(
  p: PassageTrouve,
  force: number,
  pousser: (cible: LienASuivre["cible"], lien: LienDUnPassage, poids: number) => void,
) {
  // Le changement de l'année même est d'ordinaire dans l'édition : ses repères le disent, sans lui
  // donner la place d'un texte qui l'a changée depuis.
  for (const c of (p.lecture?.changements ?? []).filter((x) => !x.memeAnnee))
    pousser(
      { corpus: c.corpus, numero: c.numero },
      { corpus: p.corpus, numero: p.numero, sens: "change", effetLe: c.effetLe, aVenir: c.aVenir },
      force * (c.aVenir ? POIDS_A_VENIR : 1),
    );
}

/**
 * Parmi les lois qui ont changé depuis l'article qu'un texte visait, celle qui parle le mieux du
 * sujet de la question, et la plus récente à égalité : une par article visé, sinon un article changé
 * vingt fois prendrait la place des notes et du code.
 */
function lesSuitesDuSujet(
  suites: readonly SuiteDUnTexte[],
  parts: ReadonlyMap<string, number>,
): SuiteDUnTexte[] {
  const parArticle = new Map<string, SuiteDUnTexte>();
  const part = (s: SuiteDUnTexte) => parts.get(cleDe(s)) ?? 0;
  for (const s of suites) {
    if (s.aVenir || part(s) === 0) continue;
    const tenue = parArticle.get(cleDe(s.cible));
    if (
      !tenue ||
      part(s) > part(tenue) ||
      (part(s) === part(tenue) && anneeDuChangement(s) > anneeDuChangement(tenue))
    )
      parArticle.set(cleDe(s.cible), s);
  }
  return [...parArticle.values()];
}

/** L'année d'un changement : celle de son effet, sinon celle du texte qui change. */
const anneeDuChangement = (c: ChangementDUnArticle) =>
  anneeDe(c.effetLe) ?? Number(/\d{4}$/.exec(c.corpus)?.[0] ?? 0);

/**
 * LA SUITE D'UN TEXTE DATÉ. Une loi de 2018 ajoute un alinéa à un article du code, celle de 2025 le
 * retire. L'édition 2025 du code l'a déjà retiré : rien, sur l'article, ne dit plus qu'il a changé,
 * et la loi de 2018, qui répond mot pour mot à la question, passait pour la règle. On regarde donc,
 * pour chaque loi et chaque note trouvées, ce qui a changé DEPUIS ELLES l'article qu'elles visent.
 */
async function poserLesSuites(
  db: Requete,
  passages: readonly PassageTrouve[],
  vises: ReadonlyArray<{
    corpus: string;
    numero: string;
    cible_corpus: string;
    cible_numero: string;
  }>,
  jurisdiction: string,
  jour: string,
): Promise<PassageTrouve[]> {
  const cibles = new Map<string, { corpus: string; numero: string; depuis: number }>();
  for (const p of passages)
    for (const v of vises) {
      const annee = anneeDe(p.validFrom);
      if (annee === null || v.corpus !== p.corpus || v.numero !== p.numero) continue;
      const cible = { corpus: v.cible_corpus, numero: v.cible_numero };
      const connue = cibles.get(cleDe(cible));
      cibles.set(cleDe(cible), { ...cible, depuis: Math.min(annee, connue?.depuis ?? annee) });
    }
  const changements = new Map(
    (await lectureDesArticles(db, [...cibles.values()], jurisdiction, jour)).map((r) => [
      cleDe({ corpus: r["corpus"] as string, numero: r["numero"] as string }),
      r["changements"] as ChangementDUnArticle[],
    ]),
  );
  return passages.map((p) => {
    if (!p.lecture) return p;
    const suites = vises
      .filter((v) => v.corpus === p.corpus && v.numero === p.numero)
      .flatMap((v) => {
        const cible = { corpus: v.cible_corpus, numero: v.cible_numero };
        return (changements.get(cleDe(cible)) ?? [])
          .filter(
            (c) => cleDe(c) !== cleDe(p) && anneeDuChangement(c) > (anneeDe(p.validFrom) ?? 0),
          )
          .map((c) => ({ ...c, cible }));
      });
    return { ...p, lecture: { ...p.lecture, suites } };
  });
}

/** La part des sujets de la question que chaque texte porte, de 0 à 1. */
async function partDesSujets(
  db: Requete,
  textes: ReadonlyArray<{ corpus: string; numero: string }>,
  input: { jurisdiction: string; question: string; mots: string[] },
): Promise<Map<string, number>> {
  const uniques = [...new Map(textes.map((t) => [cleDe(t), t])).values()];
  if (uniques.length === 0) return new Map();
  const { rows } = await db.query<{ corpus: string; numero: string; part: number }>(
    `with sujets as materialized (select * from legal.sujets_de_la_question($1, $2, $3::text[]))
     select a.corpus, a.numero,
            (count(distinct s.n)::float8 / greatest((select count(*) from sujets), 1)) as part
       from unnest($4::text[], $5::text[]) as d(corpus, numero)
       join legal.articles a on a.jurisdiction = $1 and a.corpus = d.corpus and a.numero = d.numero
       join legal.article_versions v on v.article_id = a.id
       join legal.chunks c on c.article_version_id = v.id
       join sujets s on c.recherche @@ s.fr or c.recherche_ar @@ s.ar
      group by a.corpus, a.numero`,
    [
      input.jurisdiction,
      input.question,
      input.mots,
      uniques.map((t) => t.corpus),
      uniques.map((t) => t.numero),
    ],
  );
  return new Map(rows.map((r) => [cleDe(r), r.part]));
}

/**
 * SUIVRE LES LIENS, comme le fait un fiscaliste : de l'article vers la loi qui l'a changé et la
 * note qui l'explique ; de la loi de finances ou de la note vers l'article du code qu'elle vise.
 *
 * Les liens viennent de la base, chacun avec la phrase officielle qui le prouve ; `liensMax` borne
 * leur nombre. Un texte abrogé ne s'ajoute pas par un lien.
 */
async function suivreLesLiens(
  db: Requete,
  input: {
    passages: PassageTrouve[];
    jurisdiction: string;
    jour: string;
    question: string;
    mots: string[];
    liensMax: number;
    caracteres: number;
  },
): Promise<PassageTrouve[]> {
  const { jurisdiction, jour } = input;
  const lusDabord = await poserLaLecture(db, input.passages, jurisdiction, jour);
  if (input.liensMax === 0) return lusDabord;

  const { rows: vises } = await db.query<{
    corpus: string;
    numero: string;
    cible_corpus: string;
    cible_numero: string;
    consolide: boolean;
    effet_le: unknown;
  }>(
    `select d.corpus, d.numero, l.cible_corpus, l.cible_numero, l.effet_le,
            coalesce(n.porte_le_droit, false) as consolide
       from unnest($2::text[], $3::text[]) as d(corpus, numero)
       join lateral (
         select r.cible_corpus, r.cible_numero, max(r.effet_le) as effet_le
           from legal.relations r
          where r.jurisdiction = $1 and r.source_corpus = d.corpus and r.source_numero = d.numero
            and r.type <> 'cite'
          group by r.cible_corpus, r.cible_numero
         union
         select g.corpus, g.numero, null::date
           from legal.guide_de_lecture g
          where g.jurisdiction = $1 and g.note_corpus = d.corpus and g.note_numero = d.numero
       ) l on true
       left join legal.corpus_noms n on n.code = l.cible_corpus
      where not exists (select 1 from (${mortsAu("$4")}) m
                         where m.jurisdiction = $1 and m.corpus = l.cible_corpus
                           and m.numero = l.cible_numero)
      order by l.cible_corpus, l.cible_numero`,
    [jurisdiction, lusDabord.map((p) => p.corpus), lusDabord.map((p) => p.numero), jour],
  );
  const passages = await poserLesSuites(db, lusDabord, vises, jurisdiction, jour);

  /*
   * LES LIENS VOTENT. Chaque passage pousse les textes auxquels il est lié, d'autant plus fort qu'il
   * répond bien : l'article du code que trois notes trouvées commentent passe devant celui qu'une
   * seule effleure. Un passage qui vise dix textes partage sa voix entre eux. Le code consolidé,
   * qui dit le droit d'aujourd'hui, pèse plus que la loi de finances qui l'a écrit un jour. Un article
   * que vingt lois ont changé pousse d'abord celle qui parle du sujet de la question.
   */
  const candidats = new Map<string, LienASuivre & { poids: number }>();
  const presents = new Set(passages.map(cleDe));
  const pousser = (cible: LienASuivre["cible"], lien: LienDUnPassage, poids: number) => {
    const cle = cleDe(cible);
    if (presents.has(cle)) return;
    const connu = candidats.get(cle);
    if (connu) connu.poids += poids;
    else candidats.set(cle, { cible, lien, poids });
  };
  const partsDesSuites = await partDesSujets(
    db,
    passages.flatMap((p) => p.lecture?.suites ?? []),
    input,
  );
  /*
   * Le rang seul ne dit pas l'écart : l'article que la personne a désigné compte sept fois plus que
   * le suivant, et la note qui le commente cédait sa place aux textes liés à des voisins de hasard.
   */
  const meilleur = Math.max(...passages.map((p) => p.score));
  passages.forEach((p, rang) => {
    const force = p.score / meilleur / (rang + AMORTI_DU_RANG);
    const de = { corpus: p.corpus, numero: p.numero };
    pousserLesChangements(p, force, pousser);
    const suites = lesSuitesDuSujet(p.lecture?.suites ?? [], partsDesSuites);
    for (const s of suites)
      pousser(
        { corpus: s.corpus, numero: s.numero },
        { ...s.cible, sens: "change", effetLe: s.effetLe, aVenir: false },
        force / Math.sqrt(suites.length),
      );
    const siens = vises.filter((v) => v.corpus === p.corpus && v.numero === p.numero);
    for (const v of siens)
      pousser(
        { corpus: v.cible_corpus, numero: v.cible_numero },
        { ...de, sens: "fonde", effetLe: enDate(v.effet_le), aVenir: false },
        (force * (v.consolide ? POIDS_DU_CODE : 1)) / Math.sqrt(siens.length),
      );
    for (const n of (p.lecture?.notes ?? []).slice(0, NOTES_PAR_ARTICLE))
      pousser(
        { corpus: n.corpus, numero: n.numero },
        { ...de, sens: "commente", effetLe: null, aVenir: false },
        force * POIDS_D_UNE_NOTE,
      );
  });

  const lus: PassageTrouve[] = [];
  const suivre = async (combien: number) => {
    const parts = await partDesSujets(
      db,
      [...candidats.values()].map((c) => c.cible),
      input,
    );
    const pese = (c: LienASuivre & { poids: number }) =>
      c.poids * (1 + (parts.get(cleDe(c.cible)) ?? 0));
    const choisis = [...candidats.values()].sort((a, b) => pese(b) - pese(a)).slice(0, combien);
    const textes = await lireLesTextes(
      db,
      choisis.map((c) => c.cible),
      jurisdiction,
      jour,
    );
    const nouveaux = (await poserLaLecture(db, textes, jurisdiction, jour)).map((p) => ({
      ...p,
      lien: candidats.get(cleDe(p))?.lien ?? null,
    }));
    for (const c of choisis) {
      candidats.delete(cleDe(c.cible));
      presents.add(cleDe(c.cible));
    }
    lus.push(...nouveaux);
    return nouveaux;
  };
  // Un second pas : l'article atteint par une note a pu être changé depuis. Cette loi-là prime sur
  // tout autre lien, sinon la réponse s'arrêterait à une règle déjà remplacée.
  const premiers = await suivre(Math.ceil(input.liensMax * PART_DU_PREMIER_PAS));
  for (const p of premiers) pousserLesChangements(p, 1, pousser);
  await suivre(input.liensMax - lus.length);

  // Ce qui reste du dossier se partage entre les textes liés ; un texte coupé le dit (`entier`).
  let reste = Math.max(input.caracteres, 0);
  const lies = lus.map((p, i) => {
    const part = Math.floor(reste / (lus.length - i));
    const texte = p.texte.slice(0, part);
    reste -= texte.length;
    return {
      ...p,
      texte,
      entier: texte.length === p.texte.length,
    };
  });
  return [...passages, ...lies.filter((p) => p.texte.length > 0)];
}
