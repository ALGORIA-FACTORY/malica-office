/**
 * Le CYCLE DE VIE d'une recette — ce qui la fait avancer, et ce qui l'arrête.
 *
 * ================================================================= POURQUOI
 *
 * Le socle de données porte les neuf tables et le déclencheur qui tient les
 * transitions, retour arrière compris. Rien ne les fait AVANCER : une recette
 * naît candidate et y reste, parce qu'aucun code n'évalue, ne promeut, ne
 * surveille ni ne suspend. C'est ce que ce module écrit.
 *
 *   exemples qualifiés → candidate → évaluation → observation → active
 *                                         ↑            ↓
 *                                         └──── suspendue ────→ retirée
 *
 * ============================================ CE QUE LA BASE TIENT, ET PAS LUI
 *
 * Les transitions permises, l'exigence d'une évaluation, les seuils du
 * référentiel, le droit de promouvoir (dirigeant ou expert), l'ajout seul :
 * tout cela est dans `fabrique.verifier_promotion()` et dans les politiques.
 * Ce module ne les redouble PAS. Il appelle, et il laisse la base refuser —
 * une règle recopiée dans l'application est une règle qui dérive, et un écran
 * se contourne là où un déclencheur ne se contourne pas.
 *
 * Conséquence pratique : `promouvoir` n'a pas de `if`. Ce qu'il fait de plus
 * qu'un `insert`, c'est de ne jamais inventer l'évaluation.
 *
 * ================================== UNE VALIDATION HUMAINE N'EST PAS UNE PREUVE
 *
 * Elle FOURNIT un exemple ; elle n'autorise aucune promotion. Les deux faits
 * sont distincts et le restent ici : `qualifierUnExemple` écrit un exemple et
 * ne touche jamais `fabrique.promotions`.
 *
 * ========================================================== R4 — AUCUN SEUIL
 *
 * Aucun nombre qui décide n'est écrit dans ce fichier. La surveillance
 * compare un taux d'abstention mesuré au seuil `taux_abstention` du
 * référentiel, lu par `fabrique.seuils_exiges` — le même que celui de
 * l'activation, et pas un quatrième jeu.
 */
import type { PageToken, TokenRef } from "@malica/socle/ports/malica";

import type { Requete } from "../db.ts";

import { mesurer, type ComparaisonDUnExemple, type EcartMesure } from "./cycle-mesures.ts";
import { lireLesBornesDeRecette, lireLesReglages } from "./interprete-reglages.ts";
import { interpreter } from "./interprete.ts";
import type { CodeDAbstention } from "./recette.ts";
import { validerRecette } from "./recette-validateur.ts";

/**
 * Le code qui dit « un format a peut-être changé ».
 *
 * Il est ANNOTÉ, pas deviné : `CodeDAbstention` est l'ensemble fermé que
 * `recette.ts` dérive de `ReadFlag`, et le compilateur refuse ici un code qui
 * n'en ferait pas partie. Un index dans le tableau aurait tenu le même rôle
 * en silence, jusqu'au jour où quelqu'un insère un code avant lui.
 */
const AMBIGUE: CodeDAbstention = "DESIGNATION_AMBIGUE";

/**
 * Une désignation attendue par un exemple.
 *
 * C'est un `TokenRef`, à ceci près que `ordinalEnd` s'y écrit « absent ou
 * nombre » plutôt que « nombre » : le dépôt le reçoit d'un JSON, où une plage
 * non dite arrive `undefined`, et `exactOptionalPropertyTypes` distingue les
 * deux. Rien d'autre n'y est admis — ni texte, ni montant, ni date.
 */
interface DesignationAttendue {
  readonly page: number;
  readonly ordinal: number;
  readonly ordinalEnd?: number | undefined;
}

/**
 * Ce qu'une recette en observation et la lecture retenue disent d'un même champ
 * (`fabrique.executions.comparaison`). Les deux « muettes » ne sont pas un désaccord : l'un des deux
 * n'a rien désigné.
 */
export const ISSUES_D_UN_CHAMP = ["accord", "ecart", "recette_muette", "lecture_muette"] as const;
export type IssueDUnChamp = (typeof ISSUES_D_UN_CHAMP)[number];

/** Les états du cycle, tels que `fabrique.etat_t` les nomme. */
export type EtatDeRecette =
  "candidate" | "evaluee" | "observation" | "active" | "suspendue" | "retiree";

/* ====================================== ① LA NAISSANCE D'UNE CANDIDATE === */

export interface NaissanceDeRecette {
  readonly tenantId: string;
  readonly libelle: string;
  readonly signatureCle: string;
  /** Pas de défaut : un partage ne naît pas d'un oubli (la base l'exige aussi). */
  readonly portee: "organisation" | "mutualisee";
  readonly definition: unknown;
  readonly empreinte: string;
  /** La provenance : qui a produit cette recette, avec quoi, sur quoi (⑤). */
  readonly provenance: unknown;
  /** Les exemples d'APPRENTISSAGE. La base refuse ceux d'évaluation. */
  readonly exemples: readonly string[];
  readonly motif: string;
}

/**
 * Inscrit une recette candidate, sa première version, ses exemples et sa
 * décision de naissance — en une transaction.
 *
 * La recette est retrouvée par sa `signature_cle` quand elle existe déjà :
 * une nouvelle version d'un format connu n'en crée pas un second, elle prend
 * le rang suivant. Le rang se calcule en base, pas ici — deux naissances
 * simultanées se départagent par la contrainte d'unicité, et l'une des deux
 * échoue au lieu d'écraser l'autre.
 */
export async function inscrireUneCandidate(
  db: Requete,
  n: NaissanceDeRecette,
): Promise<{ recetteId: string; versionId: string; rang: number }> {
  // La porte prend la recette existante de cette signature ou la crée, puis
  // la version au rang suivant, ses exemples et le fait « candidate ».
  const { rows } = await db.query<{
    r: { recette_id: string; version_id: string; rang: number };
  }>(
    `select fabrique.candidate_inscrire($1, $2, $3, $4, $5::jsonb, $6, $7::jsonb, $8::uuid[], $9) as r`,
    [
      n.tenantId,
      n.libelle,
      n.signatureCle,
      n.portee,
      JSON.stringify(n.definition),
      n.empreinte,
      JSON.stringify(n.provenance),
      n.exemples,
      n.motif,
    ],
  );
  const r = rows[0]!.r;
  return { recetteId: r.recette_id, versionId: r.version_id, rang: Number(r.rang) };
}

/* ============================================ ② L'EXEMPLE QUALIFIÉ ======= */

export interface ExempleAQualifier {
  readonly tenantId: string;
  readonly pieceId: string;
  readonly signatureCle: string;
  readonly provenance:
    "validation_humaine" | "correction_humaine" | "import_expert" | "observation";
  readonly qualification:
    | "reconnaissance_ocr"
    | "designation_champ"
    | "normalisation"
    | "document_incomplet"
    | "decision_comptable";
  readonly usage: "apprentissage" | "evaluation";
  /** Des désignations, jamais des valeurs : la relecture reste à la chaîne. */
  readonly attendu: Readonly<Record<string, DesignationAttendue>>;
  /**
   * Les DROITS hors TVA attendus, par code du référentiel.
   *
   * Un exemple de facture à timbre dit ici où le timbre est imprimé. Sans
   * cela, deux choses deviennent impossibles, et ce sont les deux moitiés de
   * la fabrique : le générateur ne peut pas PROPOSER de section `droits` — il
   * n'a rien à apprendre —, et l'évaluation ne peut pas MESURER celle qu'une
   * recette porte, donc une recette qui désigne mal son timbre passerait la
   * promotion.
   *
   * Facultatif, et il faut savoir ce que l'absence veut dire : « cet exemple
   * n'affirme rien sur les droits », pas « cette pièce n'en porte pas ». Une
   * attente absente n'est jamais comptée comme satisfaite — `cycle-mesures.ts`
   * ne compte que ce qu'un exemple affirme —, mais elle n'apprend rien non
   * plus. Un format à timbre dont aucun exemple ne déclare le timbre n'aura
   * pas de recette à timbre, et c'est juste : rien ne l'a dit.
   */
  readonly droits?: Readonly<Record<string, DesignationAttendue>> | undefined;
  /**
   * Les CODES DE TAUX que les lignes de cette pièce portent, nommés.
   *
   * Pas de désignation, et c'est la différence avec un droit : une facture
   * n'imprime pas un code de taux, elle imprime un TAUX — « 19 % ». Il n'y a
   * donc aucun jeton à pointer, seulement un code à nommer, et il vient de
   * `ref.tva_rates`.
   *
   * Ils sont ici parce que le générateur ne peut pas les deviner et qu'on ne
   * veut pas qu'il essaie : il ne voit pas la pièce, et le vocabulaire qu'on
   * lui donne exclut tout mot portant un chiffre. Un code de taux choisi par
   * un modèle serait un taux deviné, c'est-à-dire une valeur liante — R3.
   */
  readonly codesDeTaux?: readonly string[] | undefined;
  readonly note?: string | undefined;
}

/**
 * Qualifie un exemple. Ce fait N'AUTORISE AUCUNE PROMOTION.
 *
 * Une décision comptable passe ici comme les autres : elle s'inscrit, elle
 * est lisible, et la colonne calculée `nourrit_une_recette` la met hors de
 * portée de l'apprentissage. On ne la refuse pas — un expert qui requalifie
 * une imputation doit pouvoir le dire —, on l'empêche de devenir une règle
 * de lecture, ce qui n'est pas la même chose.
 */
export async function qualifierUnExemple(db: Requete, e: ExempleAQualifier): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `select fabrique.exemple_qualifier($1, $2, $3, $4, $5, $6, $7::jsonb, $8) as id`,
    [
      e.tenantId,
      e.pieceId,
      e.signatureCle,
      e.provenance,
      e.qualification,
      e.usage,
      // L'enveloppe porte TROIS sections, et les deux nouvelles s'écrivent
      // même vides : un lecteur qui trouve `droits: {}` sait que l'exemple a
      // été écrit par ce chemin et n'affirme rien ; un lecteur qui ne trouve
      // pas la clé lit un exemple d'avant le 20 octobre. Les deux se lisent
      // pareil, et c'est mieux que de ne pas pouvoir les distinguer.
      JSON.stringify({
        champs: e.attendu,
        droits: e.droits ?? {},
        codes_de_taux: e.codesDeTaux ?? [],
      }),
      e.note ?? null,
    ],
  );
  return rows[0]!.id;
}

/* ================================================= ③ L'ÉVALUATION ======== */

export interface ResultatDEvaluation {
  readonly evaluationId: string;
  readonly mesures: Readonly<Record<string, number>>;
  readonly absentes: readonly string[];
  readonly exemplesComptes: number;
  readonly ecarts: readonly EcartMesure[];
  /**
   * Pourquoi cette évaluation ne suffit pas à activer, quand c'est le cas.
   * `null` ne promet rien : c'est la base qui tranche, contre ses seuils.
   */
  readonly reserve: string | null;
}

interface LigneDeJeton {
  exemple_id: string;
  piece_id: string;
  attendu: unknown;
  usage: string;
  page: number;
  ordinal: number;
  text: string;
  x0: string | number;
  y0: string | number;
  x1: string | number;
  y1: string | number;
}

/**
 * Les désignations attendues d'un `attendu` stocké, sous une de ses clés.
 *
 * L'enveloppe porte deux sections depuis le 20 octobre 2026 : `champs`, et
 * `droits` par code du référentiel. Elle en portait déjà une seule — c'est
 * `qualifierUnExemple` qui l'écrit —, et c'est pour cela que la seconde entre
 * sans migration : un `jsonb` accepte une clé de plus, et un exemple écrit
 * hier n'en porte pas, ce qui se lit comme « cet exemple n'affirme rien sur
 * les droits ». Ce n'est pas un défaut implicite : une attente absente n'est
 * pas une attente satisfaite, et `mesurer` ne compte que ce qu'un exemple
 * affirme.
 *
 * Rien d'autre n'en sort qu'une `page` / un `ordinal` : ni texte, ni montant.
 */
function designationsDe(brut: unknown, section: "champs" | "droits"): Record<string, TokenRef> {
  if (typeof brut !== "object" || brut === null) return {};
  const champs = (brut as Record<string, unknown>)[section];
  if (typeof champs !== "object" || champs === null) return {};
  const sortie: Record<string, TokenRef> = {};
  for (const [nom, v] of Object.entries(champs as Record<string, unknown>)) {
    if (typeof v !== "object" || v === null) continue;
    const r = v as { page?: unknown; ordinal?: unknown; ordinalEnd?: unknown };
    if (typeof r.page !== "number" || typeof r.ordinal !== "number") continue;
    sortie[nom] =
      typeof r.ordinalEnd === "number"
        ? { page: r.page, ordinal: r.ordinal, ordinalEnd: r.ordinalEnd }
        : { page: r.page, ordinal: r.ordinal };
  }
  return sortie;
}

/**
 * Évalue une version contre son jeu d'ÉVALUATION, et inscrit la mesure.
 *
 * ================================ POURQUOI ON NE COMPLÈTE PAS AVEC L'APPRENTISSAGE
 *
 * Jamais, même « parce qu'il y en a peu ». Une recette mesurée sur ce qui l'a
 * produite rend toujours 1,00, et ce 1,00 franchit tous les seuils. La
 * requête ci-dessous ne peut d'ailleurs pas le faire : la jointure passe par
 * `usage = 'evaluation'`, et `fabrique.evaluation_exemples` refuserait l'autre
 * par clé étrangère.
 *
 * Quand les données manquent, l'évaluation s'écrit QUAND MÊME, avec ses
 * mesures absentes et sa réserve en clair. La recette peut alors passer en
 * observation — elle s'exécute, on compare, on ne la croit pas — et la base
 * refuse l'activation parce que la mesure exigée n'est pas là.
 *
 * ============================================= CE QUE L'OBSERVATION APPORTE (EC-06)
 *
 * Une pièce que cette version a lue DANS L'OMBRE, puis que le cabinet a validée, mesure aussi la
 * version : la vérité y est l'accord du comptable, pas la lecture du modèle. Ce n'est pas de
 * l'apprentissage déguisé : la pièce est arrivée après la naissance de la version, et toute pièce
 * qui a servi à la produire est écartée. L'exemple d'accord peut nourrir une version SUIVANTE ;
 * celle-là ne sera pas mesurée dessus.
 */
export async function evaluerUneVersion(
  db: Requete,
  tenantId: string,
  recetteVersionId: string,
): Promise<ResultatDEvaluation> {
  const { rows: versions } = await db.query<{ definition: unknown; signature_cle: string }>(
    `select v.definition, r.signature_cle
       from fabrique.recette_versions v
       join fabrique.recettes r on r.id = v.recette_id
      where v.id = $1 and v.tenant_id = $2`,
    [recetteVersionId, tenantId],
  );
  const version = versions[0];
  if (!version) throw new Error(`recette_version introuvable ou non lisible : ${recetteVersionId}`);

  const [reglages, bornes] = await Promise.all([
    lireLesReglages(db, tenantId),
    lireLesBornesDeRecette(db, tenantId),
  ]);

  /* Le validateur strict, à l'évaluation aussi. Une recette stockée peut
     avoir été écrite par un autre chemin que le générateur, et les bornes du
     cabinet ont pu changer depuis. On ne mesure pas ce qu'on refuserait. */
  const validee = validerRecette(version.definition, bornes);
  if (!validee.ok) {
    throw new Error(
      "recette refusée par le validateur à l'évaluation : " +
        validee.refus.map((r) => `${r.code} (${r.ou})`).join(", "),
    );
  }

  const { rows: jetons } = await db.query<LigneDeJeton>(
    `select e.id as exemple_id, e.piece_id, e.attendu, e.usage::text as usage,
            t.page, t.ordinal, t.text, t.x0, t.y0, t.x1, t.y1
       from fabrique.exemples e
       join token_plan_v t on t.piece_id = e.piece_id
      where e.tenant_id = $1
        and e.nourrit_une_recette
        and ((e.signature_cle = $2 and e.usage = 'evaluation')
          or (e.ecriture_d_accord_id is not null
              and exists (select 1 from fabrique.executions x
                           where x.recette_version_id = $3 and x.piece_id = e.piece_id
                             and x.comparaison is not null)
              and not exists (select 1
                                from fabrique.recette_version_exemples r
                                join fabrique.exemples a on a.id = r.exemple_id
                               where r.recette_version_id = $3 and a.piece_id = e.piece_id)))
      order by e.id, t.page, t.ordinal`,
    [tenantId, version.signature_cle, recetteVersionId],
  );

  const parExemple = new Map<
    string,
    { pieceId: string; attendu: unknown; usage: string; plan: PageToken[] }
  >();
  for (const j of jetons) {
    let vu = parExemple.get(j.exemple_id);
    if (!vu) {
      vu = { pieceId: j.piece_id, attendu: j.attendu, usage: j.usage, plan: [] };
      parExemple.set(j.exemple_id, vu);
    }
    vu.plan.push({
      page: Number(j.page),
      ordinal: Number(j.ordinal),
      text: j.text,
      x0: Number(j.x0),
      y0: Number(j.y0),
      x1: Number(j.x1),
      y1: Number(j.y1),
    });
  }

  const comparaisons: ComparaisonDUnExemple[] = [...parExemple.values()].map((e) => ({
    pieceId: e.pieceId,
    attendu: designationsDe(e.attendu, "champs"),
    droitsAttendus: designationsDe(e.attendu, "droits"),
    obtenu: interpreter(validee.recette, e.plan, reglages.signature),
  }));

  const mesure = mesurer(comparaisons);
  const reserve =
    mesure.absentes.length === 0
      ? null
      : "données d'évaluation insuffisantes — " + mesure.absentes.join(" ; ");

  // Les mesures viennent d'être calculées ici, aucune n'est reçue.
  const { rows } = await sousLOrigineDuServeur(db, () =>
    db.query<{ id: string }>(
      `select fabrique.evaluation_inscrire($1, $2, $3::jsonb, $4, $5::uuid[]) as id`,
      [
        tenantId,
        recetteVersionId,
        JSON.stringify(mesure.mesures),
        mesure.exemplesComptes,
        // Les exemples d'accord observés comptent dans la mesure ; la base ne rattache à une
        // évaluation que ceux d'usage « evaluation », et `fabrique.executions` garde les autres.
        [...parExemple].filter(([, e]) => e.usage === "evaluation").map(([id]) => id),
      ],
    ),
  );
  const evaluationId = rows[0]!.id;

  return {
    evaluationId,
    mesures: mesure.mesures,
    absentes: mesure.absentes,
    exemplesComptes: mesure.exemplesComptes,
    ecarts: mesure.ecarts,
    reserve,
  };
}

/**
 * Joue une écriture que la base réserve à l'origine serveur, pour un fait que ce module vient de
 * calculer. La marque ne couvre que cette écriture, puis l'appel reprend la sienne.
 */
async function sousLOrigineDuServeur<T>(db: Requete, ecrire: () => Promise<T>): Promise<T> {
  const { rows } = await db.query<{ avant: string | null }>(
    "select current_setting('malica.origine', true) as avant",
  );
  await db.query("select set_config('malica.origine', 'serveur', true)");
  const ecrit = await ecrire();
  await db.query("select set_config('malica.origine', $1, true)", [rows[0]?.avant ?? ""]);
  return ecrit;
}

/* ================================================== ④ LA PROMOTION ====== */

/**
 * Inscrit une décision de cycle. Sans `if`, et c'est voulu.
 *
 * La transition, l'évaluation exigée, les seuils et le droit de décider sont
 * tenus par `fabrique.verifier_promotion()` et par la politique d'écriture.
 * Les redoubler ici produirait deux vérités : celle de l'application, qu'on
 * peut contourner, et celle de la base, qui est la seule à tenir.
 */
export async function promouvoir(
  db: Requete,
  p: {
    tenantId: string;
    recetteVersionId: string;
    etat: EtatDeRecette;
    evaluationId?: string | undefined;
    motif: string;
  },
): Promise<void> {
  await db.query(`select fabrique.promotion_inscrire($1, $2, $3, $4, $5)`, [
    p.tenantId,
    p.recetteVersionId,
    p.etat,
    p.evaluationId ?? null,
    p.motif,
  ]);
}

/** L'état COURANT d'une version : le dernier fait inscrit, jamais un stock. */
export async function etatCourant(
  db: Requete,
  recetteVersionId: string,
): Promise<{ etat: EtatDeRecette; motif: string; evaluationId: string | null } | null> {
  const { rows } = await db.query<{
    etat: EtatDeRecette;
    motif: string;
    evaluation_id: string | null;
  }>(
    `select etat::text as etat, motif, evaluation_id
       from fabrique.etat_des_recettes_v where recette_version_id = $1`,
    [recetteVersionId],
  );
  const r = rows[0];
  return r ? { etat: r.etat, motif: r.motif, evaluationId: r.evaluation_id } : null;
}

/* ================================================= ⑤ LA SURVEILLANCE ==== */

/** Ce qu'une surveillance a constaté, et ce qu'elle en a fait. */
export interface Surveillance {
  readonly etatAvant: EtatDeRecette | null;
  readonly executions: number;
  readonly abstentions: number;
  /** `null` quand rien ne s'est exécuté : un taux sur zéro n'est pas un taux. */
  readonly tauxAbstention: number | null;
  readonly tolere: number | null;
  readonly derive: "abstention_en_hausse" | "signature_changee" | "desaccord_avec_le_modele" | null;
  readonly suspendue: boolean;
}

/**
 * Qui décide du cycle d'un dossier, tel que la politique d'écriture des promotions le tient.
 * `tenant` est une expression SQL de ce dépôt, jamais une saisie.
 */
export const droitDeDecider = (tenant: string): string =>
  `(${tenant} in (select app.member_orgs())
    and app.has_org_role(${tenant}, array['dirigeant', 'expert']))`;

async function peutDecider(db: Requete, tenantId: string): Promise<boolean> {
  const { rows } = await db.query<{ oui: boolean }>(`select ${droitDeDecider("$1::uuid")} as oui`, [
    tenantId,
  ]);
  return rows[0]!.oui;
}

/**
 * Surveille une version qui tourne, et la SUSPEND si elle dérive.
 *
 * ================================================= CE QUI REND LA MAIN, ET COMMENT
 *
 * Suspendre suffit à rétablir le chemin existant : `contexteDeDesignation`
 * ne rend que les versions qui s'exécutent, donc une version suspendue cesse d'être candidate à la reconnaissance et la pièce suivante
 * repart vers le modèle. Rien n'est perdu — ni les pièces, ni les exécutions,
 * ni les décisions : `fabrique.promotions` est en ajout seul, et la reprise
 * (`suspendue → observation`) est une transition que la base permet.
 *
 * ============================================= POURQUOI « DESIGNATION_AMBIGUE »
 *
 * Ce code dit qu'il y avait PLUSIEURS candidats là où la recette en attendait
 * un : c'est la signature d'un format qui a changé, pas d'une règle trop
 * étroite. La dérive porte alors ce nom-là, et pas « abstention en hausse » —
 * les deux appellent des suites différentes, et les confondre ferait
 * ressaisir une recette correcte au lieu d'en écrire une nouvelle version.
 */
export async function surveiller(
  db: Requete,
  tenantId: string,
  recetteVersionId: string,
): Promise<Surveillance> {
  const etat = await etatCourant(db, recetteVersionId);
  const etatAvant = etat?.etat ?? null;

  /* Les exécutions DEPUIS la dernière décision. Une recette remise en
     observation après correction ne traîne pas les abstentions de sa vie
     précédente : ce serait la condamner sur un passé qu'on a déjà traité. */
  const { rows } = await db.query<{
    issue: string;
    motif: string | null;
    comparaison: Record<string, IssueDUnChamp> | null;
  }>(
    `select x.issue::text as issue, x.motif, x.comparaison
       from fabrique.executions x
      where x.recette_version_id = $1
        and x.executee_le >= coalesce(
              (select max(p.decide_le) from fabrique.promotions p
                where p.recette_version_id = $1), x.executee_le)`,
    [recetteVersionId],
  );

  const issues = rows.flatMap((r) => Object.values(r.comparaison ?? {}));
  const accords = issues.filter((i) => i === "accord").length;
  const compares = accords + issues.filter((i) => i === "ecart").length;

  const executions = rows.length;
  const abstentions = rows.filter((r) => r.issue === "abstention").length;
  const ambigue = rows.some((r) => r.motif?.includes(AMBIGUE) === true);
  const taux = executions === 0 ? null : abstentions / executions;

  const { rows: seuils } = await db.query<{ mesure: string; sens: string; exigence: string }>(
    `select mesure, sens, exigence from fabrique.seuils_exiges($1)`,
    [tenantId],
  );
  const seuil = (mesure: string, sens: string) => {
    const s = seuils.find((x) => x.mesure === mesure && x.sens === sens);
    return s === undefined ? null : Number(s.exigence);
  };
  const tolere = seuil("taux_abstention", "max");
  const accordExige = seuil("exactitude_champs_critiques", "min");

  /* L'accord avec la lecture normale, dans l'ombre, contre l'exactitude que l'activation exige. */
  const enDesaccord = compares > 0 && accordExige !== null && accords / compares < accordExige;
  const depasse = taux !== null && tolere !== null && taux > tolere;
  const derive = depasse
    ? ambigue
      ? "signature_changee"
      : "abstention_en_hausse"
    : enDesaccord
      ? "desaccord_avec_le_modele"
      : null;

  if (derive === null) {
    return {
      etatAvant,
      executions,
      abstentions,
      tauxAbstention: taux,
      tolere,
      derive: null,
      suspendue: false,
    };
  }

  // La mesure vient d'être calculée ici, aucune n'est reçue.
  await sousLOrigineDuServeur(db, () =>
    db.query(`select fabrique.derive_inscrire($1, $2, $3, $4::jsonb)`, [
      tenantId,
      recetteVersionId,
      derive,
      JSON.stringify({
        executions,
        abstentions,
        taux_abstention: taux,
        tolere,
        ...(compares > 0
          ? { champs_compares: compares, champs_en_accord: accords, accord_exige: accordExige }
          : {}),
      }),
    ]),
  );

  /* On ne suspend que ce qui tourne. Une version déjà suspendue ou retirée
     n'a pas à recevoir une transition que la base refuserait de toute façon —
     et la dérive, elle, reste inscrite : le constat n'est pas perdu.
     Un désaccord avec la lecture normale ne suspend pas : la recette observée ne désigne rien, et
     c'est peut-être la lecture qui se trompe. L'accord du comptable tranche, à l'évaluation.
     Suspendre est une décision, réservée à qui décide du dossier : l'expert engagé laisse la
     dérive inscrite et rend `suspendue: false`, au lieu de tout perdre sur un refus. */
  const suspendable =
    derive !== "desaccord_avec_le_modele" &&
    (etatAvant === "observation" || etatAvant === "active") &&
    (await peutDecider(db, tenantId));
  if (suspendable) {
    await promouvoir(db, {
      tenantId,
      recetteVersionId,
      etat: "suspendue",
      motif:
        `dérive ${derive} : ${String(abstentions)} abstention(s) sur ${String(executions)} ` +
        `exécution(s), au-delà de ${String(tolere)} toléré`,
    });
  }

  return {
    etatAvant,
    executions,
    abstentions,
    tauxAbstention: taux,
    tolere,
    derive,
    suspendue: suspendable,
  };
}
