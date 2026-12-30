/**
 * La fabrique de lecteurs, côté dépôt — strictement ce que le BRANCHEMENT lit.
 *
 * ================================================================= POURQUOI
 *
 * `malica/lecture/par-recette.ts` est le point d'insertion entre le plan de
 * jetons et la désignation. Il ne parle à la base que par l'interface `rpc`
 * de `AppelApi` — comme tout le reste de la chaîne de lecture, qui s'exécute
 * HORS transaction parce qu'un appel de modèle dure des minutes.
 *
 * Ce dépôt est la frontière de cet usage, et depuis le 20 octobre 2026 de
 * celui du CYCLE DE VIE : qualifier un exemple, proposer une recette à partir
 * de plusieurs exemples, l'évaluer, la promouvoir, la surveiller, la
 * suspendre. Les écrans (tâche 9) et les droits fins (tâche 8) s'ajouteront
 * par-dessus ; rien ici n'est deviné d'avance.
 *
 * ========================================================== CE QU'IL NE FAIT PAS
 *
 * Il ne décide rien. Les treize réglages et les cinq bornes viennent de
 * `fabrique.reglages_de_signature` et `fabrique.bornes_de_recette`, qui LÈVENT
 * si l'une manque (R4, R10) ; l'état d'une version vient de
 * `fabrique.etat_des_recettes_v`, qui est le DERNIER fait inscrit. Aucun
 * seuil, aucun état, aucun nom de format n'est écrit dans ce fichier.
 */
import { z } from "zod";

import type { Requete } from "../db.ts";
import {
  droitDeDecider,
  etatCourant,
  evaluerUneVersion,
  inscrireUneCandidate,
  ISSUES_D_UN_CHAMP,
  promouvoir,
  qualifierUnExemple,
  surveiller,
  type EtatDeRecette,
} from "../fabrique/cycle.ts";
import { EXEMPLES_MINIMUM_POUR_UNE_OSSATURE } from "../fabrique/interprete-reconnaissance.ts";
import { lireLesBornesDeRecette, lireLesReglages } from "../fabrique/interprete-reglages.ts";
import { enregistrerTravail, etatDuTravail, proposerUneGeneration } from "../fabrique/travaux.ts";
import type { PageToken } from "../malica/lecture/token-plan.ts";

import { referentiel } from "./referentiel.ts";
import { lireLaSaisie, refusMetier } from "./refus-metier.ts";

/**
 * Les états sous lesquels une version S'EXÉCUTE.
 *
 * Ce ne sont pas des seuils — ce sont les deux états du cycle de vie
 * (`fabrique.etat_t`) où la recette tourne : `active`, qui seule DÉSIGNE, et
 * `observation`, qui se compare dans l'ombre — « elle s'exécute, on compare,
 * on ne la croit pas ». Le tri se fait sur l'`etat` que chaque version porte,
 * dans `par-recette.ts`. `candidate`, `evaluee`, `suspendue` et `retiree`
 * ne tournent pas, et leur place dans le cycle est tenue par la base.
 */
const ETATS_QUI_S_EXECUTENT = ["observation", "active"] as const;

interface LigneDeVersion {
  recette_version_id: string;
  recette_id: string;
  rang: number;
  libelle: string;
  etat: string;
  definition: unknown;
}

interface LigneDeJeton {
  recette_version_id: string;
  piece_id: string;
  page: number;
  ordinal: number;
  text: string;
  x0: string | number;
  y0: string | number;
  x1: string | number;
  y1: string | number;
}

/**
 * Une désignation attendue : `page` / `ordinal`, et rien d'autre.
 *
 * `.strict()` n'est pas décoratif. C'est la dernière porte de R2 sur le
 * chemin des exemples : un `attendu` est un `jsonb`, et un `jsonb` accepte
 * n'importe quelle clé — y compris « valeur », qu'aucun type n'interdit une
 * fois la donnée écrite. Une facture arabe est sortie à 650 000 D là où le
 * papier portait 5 650 000 D parce qu'une valeur avait été recopiée au lieu
 * d'être relue ; un exemple qui PORTERAIT le montant attendu rouvrirait ce
 * chemin, et c'est la recette tout entière qui l'apprendrait.
 */
const Designation = z
  .object({
    page: z.number().int().min(1),
    ordinal: z.number().int().min(0),
    ordinalEnd: z.number().int().min(0).optional(),
  })
  .strict();

const Attendu = z.record(z.string().min(1).max(64), Designation);

const ExempleQualifie = z.object({
  tenantId: z.string().guid(),
  pieceId: z.string().guid(),
  signatureCle: z.string().min(1).max(200),
  provenance: z.enum(["validation_humaine", "correction_humaine", "import_expert", "observation"]),
  qualification: z.enum([
    "reconnaissance_ocr",
    "designation_champ",
    "normalisation",
    "document_incomplet",
    "decision_comptable",
  ]),
  usage: z.enum(["apprentissage", "evaluation"]),
  attendu: Attendu,
  /**
   * Les droits hors TVA attendus, par code du référentiel.
   *
   * Même schéma, donc même `.strict()`, donc la même dernière porte de R2 :
   * un exemple ne porte pas plus le MONTANT d'un timbre qu'il ne porte celui
   * d'un total. Le code, lui, est une clé — il vient de `ref.fiscal_charges`
   * et aucun code n'est écrit ici (R4).
   *
   * Défaut vide, et ce n'est pas un repli : un exemple qui n'affirme rien sur
   * les droits n'en fait rien réussir. Voir `ExempleAQualifier.droits`.
   */
  droits: Attendu.default({}),
  /**
   * Les codes de taux de cette pièce, nommés et sans désignation.
   *
   * Une facture imprime « 19 % », pas un code : il n'y a aucun jeton à
   * pointer. La longueur est bornée comme celle d'un code du langage ; aucun
   * code n'est écrit ici (R4).
   */
  codesDeTaux: z.array(z.string().min(1).max(64)).default([]),
  note: z.string().max(2000).optional(),
});

const Candidate = z.object({
  tenantId: z.string().guid(),
  libelle: z.string().min(1).max(200),
  signatureCle: z.string().min(1).max(200),
  portee: z.enum(["organisation", "mutualisee"]),
  definition: z.record(z.string(), z.unknown()),
  empreinte: z.string().regex(/^[0-9a-f]{64}$/),
  provenance: z.record(z.string(), z.unknown()),
  exemples: z.array(z.string().guid()).min(1),
  motif: z.string().min(1).max(2000),
});

const Decision = z.object({
  tenantId: z.string().guid(),
  recetteVersionId: z.string().guid(),
  etat: z.enum(["candidate", "evaluee", "observation", "active", "suspendue", "retiree"]),
  evaluationId: z.string().guid().optional(),
  motif: z.string().min(1).max(2000),
});

const Generation = z.object({
  tenantId: z.string().guid(),
  modele: z.string().min(1).max(200),
  role: z.string().min(1).max(50),
  statut: z.string().min(1).max(50),
  latenceMs: z.number().int().min(0),
  tokensIn: z.number().int().min(0).nullish(),
  tokensOut: z.number().int().min(0).nullish(),
  erreur: z.string().max(2000).nullish(),
});

/**
 * Un lot de pièces à qualifier. Borné : la file du cabinet en rend deux cents,
 * et une liste non bornée est une lecture qu'un appelant peut faire exploser.
 */
const Pieces = z.array(z.string().guid()).max(500);

const Execution = z.object({
  tenantId: z.string().guid(),
  recetteVersionId: z.string().guid(),
  pieceId: z.string().guid(),
  issue: z.enum(["designation", "abstention", "echec"]),
  motif: z.string().max(2000).nullish(),
  champsDesignes: z.number().int().min(0).nullish(),
  dureeMs: z.number().int().min(0).nullish(),
  /** Une exécution d'ombre : l'issue de chaque champ, jamais une valeur (R2). */
  comparaison: z.record(z.string().min(1).max(200), z.enum(ISSUES_D_UN_CHAMP)).nullish(),
});

export const fabrique = {
  /**
   * Tout ce qu'une désignation par recette exige, en UN aller-retour.
   *
   * Un aller-retour, parce que ceci s'exécute au milieu d'une lecture : trois
   * appels seraient trois transactions, et la chaîne en ouvre déjà une par
   * RPC.
   *
   * ======================================= POURQUOI DES PLANS, ET PAS DES SIGNATURES
   *
   * La reconnaissance compare des SIGNATURES, et rien en base n'en stocke :
   * `signerLePlan` est pur et bon marché, et la signature a une version de
   * FORME qui rend incomparables deux signatures calculées par deux versions.
   * Les recalculer depuis les plans de jetons déjà persistés, c'est la
   * garantie qu'elles sont toutes de la même forme — une colonne de
   * signatures figées, elle, vieillirait en silence.
   *
   * Les plans rendus sont ceux des exemples d'APPRENTISSAGE, et seulement
   * eux : la jointure passe par `fabrique.recette_version_exemples`, dont la
   * clé étrangère refuse par construction un exemple d'évaluation. La
   * frontière n'est donc pas tenue par cette requête — elle est tenue par la
   * base, et cette requête ne peut pas la contourner.
   *
   * Réservée au serveur : elle rend les réglages de la reconnaissance, que l'écran
   * de l'expert ne lit pas (il lit `recettes`). La base le vérifie d'abord.
   */
  async contexteDeDesignation(db: Requete, tenantId: string) {
    await db.query("select app.exiger_le_serveur()");
    const [reglages, bornes] = await Promise.all([
      lireLesReglages(db, tenantId),
      lireLesBornesDeRecette(db, tenantId),
    ]);

    const { rows: versions } = await db.query<LigneDeVersion>(
      `select e.recette_version_id, e.recette_id, e.rang, e.libelle, e.etat::text as etat,
              v.definition
         from fabrique.etat_des_recettes_v e
         join fabrique.recette_versions v on v.id = e.recette_version_id
        where e.tenant_id = $1 and e.etat::text = any($2)
        order by e.recette_id, e.rang desc`,
      [tenantId, [...ETATS_QUI_S_EXECUTENT]],
    );
    if (versions.length === 0) {
      return { ...reglages, bornes, versions: [] };
    }

    const ids = versions.map((v) => v.recette_version_id);
    const { rows: jetons } = await db.query<LigneDeJeton>(
      `select rve.recette_version_id, e.piece_id,
              t.page, t.ordinal, t.text, t.x0, t.y0, t.x1, t.y1
         from fabrique.recette_version_exemples rve
         join fabrique.exemples e on e.id = rve.exemple_id
         join token_plan_v t on t.piece_id = e.piece_id
        where rve.recette_version_id = any($1)
        order by rve.recette_version_id, e.piece_id, t.page, t.ordinal`,
      [ids],
    );

    const parVersion = new Map<string, Map<string, PageToken[]>>();
    for (const j of jetons) {
      let pieces = parVersion.get(j.recette_version_id);
      if (!pieces) {
        pieces = new Map<string, PageToken[]>();
        parVersion.set(j.recette_version_id, pieces);
      }
      const plan = pieces.get(j.piece_id) ?? [];
      plan.push({
        page: Number(j.page),
        ordinal: Number(j.ordinal),
        text: j.text,
        x0: Number(j.x0),
        y0: Number(j.y0),
        x1: Number(j.x1),
        y1: Number(j.y1),
      });
      pieces.set(j.piece_id, plan);
    }

    return {
      ...reglages,
      bornes,
      versions: versions.map((v) => ({
        versionId: v.recette_version_id,
        recetteId: v.recette_id,
        rang: Number(v.rang),
        libelle: v.libelle,
        etat: v.etat,
        definition: v.definition,
        plansDApprentissage: [...(parVersion.get(v.recette_version_id)?.values() ?? [])],
      })),
    };
  },

  /* ============================ CE QUE L'ÉCRAN DE L'EXPERT LIT ============ */

  /**
   * TOUTES les recettes d'un dossier, dans tous leurs états.
   *
   * Ce n'est pas `contexteDeDesignation` élargi, et ce ne doit pas le
   * devenir : celle-là est sur le chemin de la DÉSIGNATION, elle ne rend que
   * `observation` et `active`, et c'est ce qui fait qu'une suspension suffit
   * à rétablir le chemin du modèle. Y ajouter un état la casserait.
   *
   * Celle-ci est sur le chemin du REGARD. Une recette suspendue par la
   * surveillance doit rester visible — c'est le pire moment pour la perdre de
   * vue : l'expert voit le verdict une fois, et sans cette lecture la carte
   * s'en va. `retiree` et `candidate` paraissent pour la même raison.
   *
   * Rien n'est décidé ici : l'état est celui de `fabrique.etat_des_recettes_v`
   * (le dernier fait inscrit), la portée et la clé de signature sont celles de
   * `fabrique.recettes`, et les deux comptes sont des dénombrements.
   */
  async recettes(db: Requete, tenantId: string) {
    const { rows } = await db.query<{
      version_id: string;
      recette_id: string;
      rang: number;
      libelle: string;
      signature_cle: string;
      portee: string;
      etat: string | null;
      motif: string | null;
      decide_le: string | null;
      exemples: number;
      champs: number | null;
      peut_decider: boolean;
    }>(
      `select v.id as version_id, v.recette_id, v.rang,
              r.libelle, r.signature_cle, r.portee::text as portee,
              e.etat::text as etat, e.motif, e.decide_le,
              (select count(*)
                 from fabrique.recette_version_exemples rve
                where rve.recette_version_id = v.id)::int as exemples,
              case when jsonb_typeof(v.definition -> 'champs') = 'object'
                   then (select count(*) from jsonb_object_keys(v.definition -> 'champs'))::int
              end as champs,
              ${droitDeDecider("v.tenant_id")} as peut_decider
         from fabrique.recette_versions v
         join fabrique.recettes r on r.id = v.recette_id
         left join fabrique.etat_des_recettes_v e on e.recette_version_id = v.id
        where v.tenant_id = $1
        order by r.libelle, v.rang desc`,
      [tenantId],
    );

    return rows.map((r) => ({
      versionId: r.version_id,
      recetteId: r.recette_id,
      rang: Number(r.rang),
      libelle: r.libelle,
      signatureCle: r.signature_cle,
      portee: r.portee,
      etat: r.etat,
      motif: r.motif,
      decideLe: r.decide_le,
      exemples: Number(r.exemples),
      champs: r.champs === null ? null : Number(r.champs),
      peutDecider: r.peut_decider,
    }));
  },

  /**
   * TOUTES les décisions prises sur une version, la dernière en tête.
   *
   * `etatDUneVersion` rend le dernier fait ; celle-ci rend la suite. Une
   * correction est une écriture nouvelle (R7) : la seule façon de répondre à
   * « qui a suspendu cette recette, quand, et pourquoi » est de les lire
   * toutes. L'ordre est celui de `ordre`, monotone — deux décisions prises
   * dans la même transaction partagent `decide_le`, et une date les
   * départagerait au hasard.
   */
  async decisions(db: Requete, recetteVersionId: string) {
    const { rows } = await db.query<{
      etat: string;
      motif: string;
      evaluation_id: string | null;
      decide_le: string;
    }>(
      `select p.etat::text as etat, p.motif, p.evaluation_id, p.decide_le
         from fabrique.promotions p
        where p.recette_version_id = $1
        order by p.ordre desc`,
      [recetteVersionId],
    );
    return rows.map((r) => ({
      etat: r.etat,
      motif: r.motif,
      evaluationId: r.evaluation_id,
      decideLe: r.decide_le,
    }));
  },

  /**
   * Les dérives constatées sur les recettes d'un dossier.
   *
   * Une dérive est un FAIT daté, et il survit à la suspension qu'il a
   * provoquée. L'écran qui ne montrerait que l'état courant dirait
   * « suspendue » sans jamais dire par quoi.
   */
  async derives(db: Requete, tenantId: string) {
    const { rows } = await db.query<{
      recette_version_id: string;
      libelle: string;
      rang: number;
      piece_id: string | null;
      nature: string;
      mesure: unknown;
      constatee_le: string;
    }>(
      `select d.recette_version_id, r.libelle, v.rang, d.piece_id,
              d.nature::text as nature, d.mesure, d.constatee_le
         from fabrique.derives d
         join fabrique.recette_versions v on v.id = d.recette_version_id
         join fabrique.recettes r on r.id = v.recette_id
        where d.tenant_id = $1
        order by d.constatee_le desc`,
      [tenantId],
    );
    return rows.map((r) => ({
      versionId: r.recette_version_id,
      libelle: r.libelle,
      rang: Number(r.rang),
      pieceId: r.piece_id,
      nature: r.nature,
      mesure: r.mesure,
      constateeLe: r.constatee_le,
    }));
  },

  /**
   * Les formats d'un dossier, leurs exemples un par un, et ce qui manque.
   *
   * ============================================= POURQUOI « CE QUI MANQUE »
   *
   * Sans cette lecture, un écran ne peut qu'ÉNONCER la règle — « deux exemples
   * distincts au moins » — et laisser l'expert compter lui-même. Il peut
   * désormais dire « il vous manque un exemple », et le compte est celui de la
   * base.
   *
   * `manque` est calculé ICI, pas à l'écran, et ce n'est pas un seuil de
   * référentiel : `EXEMPLES_MINIMUM_POUR_UNE_OSSATURE` est une borne de forme
   * — à un seul exemple l'ossature commune n'existe pas —, et c'est le même
   * nombre que celui dont `interprete-reconnaissance` se sert pour refuser.
   * Un second exemplaire du même nombre à l'écran serait une seconde vérité.
   *
   * Seuls les exemples qui NOURRISSENT une recette entrent dans ce compte :
   * la colonne est calculée en base, une décision comptable n'y est pas.
   */
  async signatures(db: Requete, tenantId: string) {
    const [{ rows: exemples }, { rows: recettes }] = await Promise.all([
      db.query<{
        id: string;
        signature_cle: string;
        piece_id: string;
        provenance: string;
        qualification: string;
        usage: string;
        nourrit_une_recette: boolean;
        champs: number | null;
        note: string | null;
        qualifie_le: string;
      }>(
        `select e.id, e.signature_cle, e.piece_id,
                e.provenance::text as provenance,
                e.qualification::text as qualification,
                e.usage::text as usage,
                e.nourrit_une_recette,
                (select count(*) from jsonb_object_keys(e.attendu))::int as champs,
                e.note, e.qualifie_le
           from fabrique.exemples e
          where e.tenant_id = $1
          order by e.signature_cle, e.qualifie_le desc`,
        [tenantId],
      ),
      db.query<{ signature_cle: string; id: string; libelle: string; portee: string }>(
        `select r.signature_cle, r.id, r.libelle, r.portee::text as portee
           from fabrique.recettes r
          where r.tenant_id = $1`,
        [tenantId],
      ),
    ]);

    const recetteDe = new Map(recettes.map((r) => [r.signature_cle, r]));
    const cles = [...new Set([...exemples.map((e) => e.signature_cle), ...recetteDe.keys()])].sort(
      (a, b) => a.localeCompare(b),
    );

    return {
      minimumPourUneOssature: EXEMPLES_MINIMUM_POUR_UNE_OSSATURE,
      formats: cles.map((cle) => {
        const siens = exemples.filter((e) => e.signature_cle === cle);
        const nourrissants = siens.filter(
          (e) => e.nourrit_une_recette && e.usage === "apprentissage",
        );
        const recette = recetteDe.get(cle) ?? null;
        return {
          signatureCle: cle,
          recetteId: recette?.id ?? null,
          libelle: recette?.libelle ?? null,
          portee: recette?.portee ?? null,
          apprentissage: nourrissants.length,
          evaluation: siens.filter((e) => e.usage === "evaluation").length,
          manque: Math.max(0, EXEMPLES_MINIMUM_POUR_UNE_OSSATURE - nourrissants.length),
          exemples: siens.map((e) => ({
            exempleId: e.id,
            pieceId: e.piece_id,
            provenance: e.provenance,
            qualification: e.qualification,
            usage: e.usage,
            nourritUneRecette: e.nourrit_une_recette,
            champs: e.champs === null ? null : Number(e.champs),
            note: e.note,
            qualifieLe: e.qualifie_le,
          })),
        };
      }),
    };
  },

  /**
   * Parmi ces pièces, lesquelles une RECETTE a-t-elle lues — et laquelle.
   *
   * ================================================= LE DÉFAUT QUE CECI FERME
   *
   * Une pièce lue par une recette porte `overall_confidence = 1`, parce qu'une
   * recette ne produit AUCUN score : le neutre du minimum est passé
   * explicitement au point d'appel, par honnêteté. Sans cette lecture, la file
   * du cabinet ne distingue pas ce neutre d'une mesure, et l'écran affichait
   * « 100 % » sous « Confiance min. » puis rangeait la pièce dans les
   * validables d'un geste. Un score non calibré ne s'affiche jamais comme une
   * probabilité de justesse ; une absence de score encore moins.
   *
   * Le plus étroit qui réponde : l'issue `designation` — une abstention ou un
   * échec rendent la main à la chaîne, et la pièce est alors lue par le
   * modèle, donc mesurée comme avant. Une exécution d'ombre (recette en
   * observation) n'a rien lu non plus : sa `comparaison` l'écarte. La dernière exécution décide, parce
   * qu'une pièce corrigée se relit.
   */
  async piecesLuesParRecette(db: Requete, saisie: unknown) {
    const ids = lireLaSaisie(Pieces, saisie);
    if (ids.length === 0) return [];
    const { rows } = await db.query<{
      piece_id: string;
      recette_version_id: string;
      libelle: string;
      rang: number;
      executee_le: string;
    }>(
      `select distinct on (x.piece_id)
              x.piece_id, x.recette_version_id, r.libelle, v.rang, x.executee_le
         from fabrique.executions x
         join fabrique.recette_versions v on v.id = x.recette_version_id
         join fabrique.recettes r on r.id = v.recette_id
        where x.piece_id = any($1) and x.issue = 'designation' and x.comparaison is null
        order by x.piece_id, x.executee_le desc`,
      [ids],
    );
    return rows.map((r) => ({
      pieceId: r.piece_id,
      versionId: r.recette_version_id,
      libelle: r.libelle,
      rang: Number(r.rang),
      executeeLe: r.executee_le,
    }));
  },

  /**
   * Inscrire ce qu'une exécution de recette a donné.
   *
   * C'est la seule réponse à « cette pièce a-t-elle été lue par une recette
   * ou par le modèle ? laquelle, dans quelle version, et si abstention pour
   * quel motif ? ». La table est en ajout seul (R7) et le `check` de la base
   * exige un motif dès que l'issue n'est pas une désignation — on ne le
   * redouble pas ici.
   */
  async inscrireExecution(db: Requete, saisie: unknown): Promise<void> {
    const e = Execution.parse(saisie);
    await db.query(`select fabrique.execution_inscrire($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`, [
      e.tenantId,
      e.recetteVersionId,
      e.pieceId,
      e.issue,
      e.motif ?? null,
      e.champsDesignes ?? null,
      e.dureeMs ?? null,
      e.comparaison ? JSON.stringify(e.comparaison) : null,
    ]);
  },

  /**
   * Enregistrer le travail de lecture d'une pièce — DURABLEMENT.
   *
   * L'accusé que la route renvoie au téléphone part APRÈS ce retour, jamais
   * avant : aujourd'hui elle répond `{enCours:true}` sur une promesse en
   * mémoire, et un refus s'est déjà perdu de cette façon.
   *
   * L'organisation n'est pas un argument : elle se LIT sur la pièce, sous la
   * RLS. Un appelant qui la passerait pourrait nommer celle d'un autre, et
   * `pieces_v` est précisément ce qui refuse une pièce qu'on ne voit pas.
   *
   * La clé d'idempotence est la pièce elle-même : une pièce ne se lit qu'une
   * fois (R7), et la file hors ligne du téléphone rejoue.
   */
  async enregistrerLecture(
    db: Requete,
    pieceId: string,
  ): Promise<{ travailId: string; deja: boolean }> {
    const { rows } = await db.query<{ tenant_id: string }>(
      `select tenant_id from pieces_v where id = $1`,
      [pieceId],
    );
    const tenantId = rows[0]?.tenant_id;
    if (!tenantId) throw new Error("piece.not_found");

    /*
     * ============================== RELIRE APRÈS UN ÉCHEC CRÉE UN NOUVEAU TRAVAIL
     *
     * La clé était `lecture_piece:<pièce>`, une fois pour toutes : après un
     * échec définitif (essais épuisés, erreur, refus), « Relire » retombait
     * par idempotence sur le travail mort, que personne ne reprend jamais.
     * Le bouton ne pouvait rien faire (audit du 24 octobre 2026).
     *
     * La clé compte donc les travaux finis en échec : tant qu'un travail vit,
     * la même clé le retrouve (le rejeu de la file hors ligne ne double rien) ;
     * après un échec, la demande suivante en ouvre un nouveau. Une relecture
     * ne coûte rien de plus : seule une lecture rendue se décompte.
     *
     * Une lecture TERMINÉE mais vide (ni émetteur, ni date, ni total) compte de même
     * (25 décembre 2026) : l'écran la dit « Pas lue » et propose « Relire », et la demande
     * retombait sur le travail terminé. La base dit si elle est vide et encore relisible
     * (`app.lecture_sans_valeur`), la même règle que son autorisation. Elle dit aussi quand la
     * pièce a été relue assez de fois dans la journée, échecs compris : la demande se refuse ici,
     * avec sa raison.
     */
    const { rows: echecs } = await db.query<{ n: string }>(
      `select count(*) as n
         from fabrique.etat_des_travaux_v
        where tenant_id = $1 and piece_id = $2 and nature = 'lecture_piece'
          and (etat in ('epuise', 'en_erreur', 'refuse')
               or (etat = 'termine' and app.lecture_sans_valeur($2)))`,
      [tenantId, pieceId],
    );
    const n = Number(echecs[0]?.n ?? 0);
    const { rows: borne } = await db.query<{ atteinte: boolean }>(
      `select (app.lecture_sans_valeur($1)
               or not exists (select 1 from capture.extractions where piece_id = $1))
              and app.relectures_du_jour_atteintes($1) as atteinte`,
      [pieceId],
    );
    if (borne[0]?.atteinte) throw refusMetier("refus.lecture.relectures_du_jour");
    return enregistrerTravail(db, {
      tenantId,
      pieceId,
      nature: "lecture_piece",
      cleIdempotence: n === 0 ? `lecture_piece:${pieceId}` : `lecture_piece:${pieceId}:${n}`,
    });
  },

  /**
   * Où en est le travail qu'on a accusé — ce que l'écran lit au lieu de se
   * taire.
   *
   * C'est l'autre moitié de l'accusé : répondre « en cours » n'a de sens que
   * si l'on peut ensuite demander ce qu'il est devenu. L'état est DÉRIVÉ du
   * dernier fait inscrit (`fabrique.etat_des_travaux_v`), rien n'est stocké,
   * et la vue est `security_invoker` — c'est la RLS qui répond `null`.
   */
  async etatDeLaLecture(db: Requete, travailId: string) {
    return etatDuTravail(db, travailId);
  },

  /* ================================================ LE CYCLE DE VIE ====== */

  /**
   * Qualifier un exemple. Ce fait N'AUTORISE AUCUNE PROMOTION.
   *
   * Une validation humaine FOURNIT un exemple ; elle ne prouve rien de la
   * qualité d'une recette. Les deux faits sont distincts en base — tout
   * passage à `evaluee`, `observation` ou `active` exige une évaluation — et
   * ils le restent ici : cette méthode n'écrit jamais dans
   * `fabrique.promotions`.
   */
  async qualifierUnExemple(
    db: Requete,
    saisie: unknown,
  ): Promise<{ exempleId: string; generationProposee: string | null }> {
    const e = lireLaSaisie(ExempleQualifie, saisie);
    const exempleId = await qualifierUnExemple(db, e);
    /*
     * ET C'EST ICI QUE LA FABRIQUE SE MET EN MARCHE.
     *
     * Rien ne déclenchait une génération en production : le générateur ne
     * s'appelait qu'à la main. L'exemple qualifié est le seul fait qui change
     * le compte d'un format, donc le seul moment où la question « assez
     * d'exemples ? » a une réponse nouvelle. On la POSE à la base, qui porte
     * le seuil, l'unicité et le reste ; elle rend l'identifiant du travail
     * mis en file, ou `null`.
     *
     * `null` est la réponse ordinaire, et ce n'est pas une erreur : le seuil
     * n'est pas atteint, la génération est déjà en file, ou ce format a déjà
     * son lecteur. Aucun appel payant n'a lieu ici — la génération est un
     * travail de la file, et elle dure des dizaines de secondes.
     */
    const generationProposee = await proposerUneGeneration(db, e.tenantId, e.signatureCle);
    return { exempleId, generationProposee };
  },

  /**
   * Les CODES que le pack de l'organisation autorise à nommer dans une recette.
   *
   * ================================================================= POURQUOI
   *
   * Le générateur les donne au modèle, exactement comme l'invite du
   * désignateur le fait déjà : `vision.ts` écrit `"tax_code":"<un code de la
   * liste fournie>"`. Sans cette lecture, le générateur ne pouvait pas
   * proposer de section `droits`, donc une recette à timbre devait s'écrire à
   * la main — et la quasi-totalité des factures tunisiennes portent un timbre.
   *
   * ============================================================= R4, COROLLAIRE
   *
   * Aucun code n'est écrit ici, et aucune juridiction par défaut. Une
   * organisation dont la juridiction manque, ou dont aucun pack n'est en
   * vigueur, LÈVE. Un `?? 'TN'` aurait choisi le pack tunisien pour un dossier
   * qui n'en relève pas, et le produit aurait proposé des codes plausibles et
   * faux — la pire forme d'erreur de ce dépôt.
   *
   * ================================================= CE QUE CETTE LISTE N'EST PAS
   *
   * Elle n'autorise rien. Le générateur borne les codes d'une proposition par
   * ce que les EXEMPLES déclarent, pas par ce que le pack porte ; et le juge
   * du code au pack est en aval, là où la date de la pièce existe
   * (`MISSING_ACCOUNT_MAPPING`, `MISSING_TAX_RATE`). Elle dit seulement au
   * modèle dans quel ensemble fermé ces codes vivent.
   */
  async codesDuReferentiel(
    db: Requete,
    tenantId: string,
  ): Promise<{ droits: string[]; taux: string[] }> {
    const { rows: orgs } = await db.query<{ jurisdiction: string | null }>(
      `select jurisdiction from organizations_v where id = $1`,
      [tenantId],
    );
    if (!orgs[0]) throw new Error("refus.introuvable.dossier");
    const juridiction = orgs[0].jurisdiction;
    if (!juridiction) {
      throw new Error(
        `fabrique : organisation sans juridiction (${tenantId}) — aucun pack ne s'en déduit, ` +
          "et un pack choisi par défaut proposerait des codes plausibles et faux",
      );
    }
    const pack = await referentiel.activePack(db, juridiction);
    if (!pack) {
      throw new Error(
        `fabrique : aucun pack en vigueur pour « ${juridiction} » — ` +
          "les codes de droit et de taux n'ont pas de source",
      );
    }
    const [{ rows: droits }, { rows: taux }] = await Promise.all([
      db.query<{ code: string }>(
        `select distinct code from ref_fiscal_charges_v where pack_version_id = $1 order by code`,
        [pack.id],
      ),
      db.query<{ code: string }>(
        `select distinct code from ref_tva_rates_v
          where pack_version_id = $1 and sens = 'tous' order by code`,
        [pack.id],
      ),
    ]);
    return { droits: droits.map((r) => r.code), taux: taux.map((r) => r.code) };
  },

  /**
   * Les exemples d'APPRENTISSAGE d'une signature, avec leur plan de jetons.
   *
   * C'est ce que le générateur reçoit. La clause `usage = 'apprentissage'`
   * n'est pas une précaution d'écriture : c'est la séparation que la base
   * tient par clé étrangère, et la respecter ici évite d'avoir à la
   * découvrir par un refus.
   */
  async exemplesDApprentissage(db: Requete, tenantId: string, signatureCle: string) {
    const { rows } = await db.query<LigneDeJeton & { exemple_id: string; attendu: unknown }>(
      `select e.id as exemple_id, e.piece_id, e.attendu,
              t.page, t.ordinal, t.text, t.x0, t.y0, t.x1, t.y1
         from fabrique.exemples e
         join token_plan_v t on t.piece_id = e.piece_id
        where e.tenant_id = $1
          and e.signature_cle = $2
          and e.usage = 'apprentissage'
          and e.nourrit_une_recette
        order by e.id, t.page, t.ordinal`,
      [tenantId, signatureCle],
    );

    const par = new Map<
      string,
      { exempleId: string; pieceId: string; attendu: unknown; plan: PageToken[] }
    >();
    for (const j of rows) {
      let vu = par.get(j.exemple_id);
      if (!vu) {
        vu = { exempleId: j.exemple_id, pieceId: j.piece_id, attendu: j.attendu, plan: [] };
        par.set(j.exemple_id, vu);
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
    return [...par.values()];
  },

  /**
   * Journaliser un appel du GÉNÉRATEUR — R8, et sans échappatoire.
   *
   * `public.agents_run_log` cherche un tarif par le COUPLE (modèle, rôle) et
   * LÈVE quand il n'en trouve pas. On ne rattrape pas cette levée : une
   * génération qui ne se journalise pas est une dépense qui disparaît, et
   * c'est exactement ce qui est arrivé quatre fois dans ce dépôt — dix jours
   * de désignations non mesurées la première.
   *
   * Elle s'appelle AUSSI quand la proposition est refusée : un appel refusé a
   * coûté autant qu'un appel retenu, et le plan demande le coût total par
   * document, génération comprise.
   */
  async journaliserUneGeneration(db: Requete, saisie: unknown): Promise<string | null> {
    const g = Generation.parse(saisie);
    const { rows } = await db.query<{ id: string | null }>(
      `select public.agents_run_log($1, $2, $3, $4, $5, $6::integer,
                                    $7::integer, $8::integer, null, $9) as id`,
      [
        g.tenantId,
        "fabrique.generateur",
        g.modele,
        g.role,
        g.statut,
        g.latenceMs,
        g.tokensIn ?? null,
        g.tokensOut ?? null,
        g.erreur ?? null,
      ],
    );
    return rows[0]?.id ?? null;
  },

  /** Inscrire une recette candidate : version, exemples, décision de naissance. */
  async inscrireUneCandidate(db: Requete, saisie: unknown) {
    const c = Candidate.parse(saisie);
    return inscrireUneCandidate(db, c);
  },

  /**
   * Évaluer une version contre son jeu d'ÉVALUATION, et inscrire la mesure.
   *
   * Quand les données manquent, l'évaluation s'écrit quand même, sans la
   * mesure qu'on n'a pas pu calculer : la recette peut alors passer en
   * observation — elle s'exécute, on compare, on ne la croit pas — et la base
   * refuse l'activation, parce qu'une mesure absente reste absente.
   */
  async evaluerUneVersion(db: Requete, tenantId: string, recetteVersionId: string) {
    return evaluerUneVersion(db, tenantId, recetteVersionId);
  },

  /**
   * Inscrire une décision de cycle.
   *
   * Sans `if` : la transition permise, l'évaluation exigée, les seuils du
   * référentiel et le droit de décider (dirigeant ou expert) sont tenus par
   * `fabrique.verifier_promotion()` et par la politique d'écriture. Une règle
   * recopiée ici serait une seconde vérité, et c'est celle de l'application
   * qui se contourne.
   */
  async promouvoir(db: Requete, saisie: unknown): Promise<void> {
    const d = lireLaSaisie(Decision, saisie);
    await promouvoir(db, d);
  },

  /** L'état COURANT d'une version : le dernier fait inscrit, jamais un stock. */
  async etatDUneVersion(
    db: Requete,
    recetteVersionId: string,
  ): Promise<{ etat: EtatDeRecette; motif: string; evaluationId: string | null } | null> {
    return etatCourant(db, recetteVersionId);
  },

  /**
   * Surveiller une version qui tourne, et la SUSPENDRE si elle dérive.
   *
   * Suspendre suffit à rétablir le chemin existant : `contexteDeDesignation`
   * ne rend que les versions `observation` et `active`. Rien n'est perdu — ni
   * les pièces, ni les exécutions, ni les décisions — et la reprise
   * (`suspendue → observation`) est une transition que la base permet.
   */
  async surveillerUneVersion(db: Requete, tenantId: string, recetteVersionId: string) {
    return surveiller(db, tenantId, recetteVersionId);
  },
};
