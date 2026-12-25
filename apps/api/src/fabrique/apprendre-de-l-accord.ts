/**
 * Ce que la lecture apprend d'une pièce, une fois le comptable d'accord.
 *
 * ================================================================= POURQUOI
 *
 * Décision du dirigeant (9 décembre 2026) : « C'est juste » valide la case tout de suite, mais la
 * base n'apprend qu'APRÈS l'accord du comptable. L'accord, c'est la validation de l'écriture par
 * le cabinet (`office.valider`) : l'écran du cabinet le dit (« Valider vaut accord sur ces
 * lectures »). Le comptable garde le dernier mot : une case qu'il a corrigée apprend SA valeur.
 *
 * Apprendre, c'est inscrire un EXEMPLE dans la fabrique de lecteurs (`fabrique.exemples`) : pour
 * chaque champ, OÙ il est imprimé (page, ordinal), jamais sa valeur (R2). Au seuil réglé en base
 * (`fabrique.bornes_de_generation`), la fabrique propose un lecteur pour ce format ; il naît
 * candidat et ne lit qu'après évaluation. Aucun modèle n'est appelé ici, et la valeur attendue
 * n'est transmise à personne : elle sert seulement, côté moteur, à retrouver son jeton.
 *
 * ================================================== CE QU'UN CHAMP APPREND, ET QUAND
 *
 * Les champs sont ceux qu'une recette sait désigner (`CHAMPS_DE_PIECE`). Pour chacun :
 *
 *   confirmé par une personne (« C'est juste »)  → la citation de la lecture ;
 *   corrigé (par la personne ou le cabinet)      → le SEUL endroit du plan qui imprime la valeur
 *                                                   retenue ; plusieurs : rien ; aucun : la
 *                                                   citation corrigée, si le mot lu à cet endroit
 *                                                   est la valeur à UN signe près (mal lu, bien
 *                                                   placé, 25 décembre 2026), sinon rien ;
 *   laissé tel quel                              → la citation, si le jugement l'a PROUVÉ ;
 *                                                   « à vérifier » ou « cité » : rien.
 *
 * Un champ écarté n'est pas une faute : l'exemple n'affirme rien sur lui, et une attente absente
 * n'est jamais comptée comme satisfaite (`cycle-mesures.ts`). Une date corrigée ne se cherche pas
 * dans le plan : la date dite l'emporte (10 décembre 2026), elle n'est pas forcément imprimée.
 *
 * ================================================ LES DROITS HORS TVA ET LES CODES DE TAUX
 *
 * Ils viennent de l'ÉCRITURE que le comptable a validée (`ce-que-l-ecriture-valide.ts`) : un code
 * de taux se nomme, il n'est pas imprimé ; un droit (timbre, FODEC) s'apprend à la citation de la
 * lecture si elle imprime le montant validé, sinon au SEUL endroit du plan qui l'imprime.
 *
 * ================================================================ LE FORMAT
 *
 * Un exemple appartient à un format (`signature_cle`) : celui des pièces de même nature du même
 * émetteur, nommé par son matricule fiscal lu. Sans matricule lisible, ou si le jugement le dit
 * à vérifier, la pièce n'apprend rien : on ne range pas un exemple dans un format deviné. Que
 * deux pièces d'un format se ressemblent assez, c'est la fabrique qui le mesure (l'ossature
 * commune), pas cette clé.
 */
import {
  deviseDeLaPiece,
  lireUnMontantImprime,
  type DeviseLue,
} from "@malica/socle/montant-imprime";
import type { PageToken } from "@malica/socle/ports/malica";

import type { Requete } from "../db.ts";
import { TOLERANCE_DE_LIGNE } from "../malica/lecture/recoller-les-milliers.ts";
import { lireLesDevises } from "../scan/analyse.ts";
import { CHAMP_DE_LA_DEVISE } from "../scan/precisions-de-lecture.ts";
import { etatsDuDernierJugement } from "../scan/proposition.ts";

import { ceQueLEcritureValide, type EcritureValidee } from "./ce-que-l-ecriture-valide.ts";
import { CHAMPS_DE_PIECE, REFERENCES_QUI_TRANCHENT_LE_SENS } from "./recette.ts";
import { proposerUneGeneration } from "./travaux.ts";

/** Une désignation : une plage de jetons d'une page. Jamais une valeur. */
interface Designation {
  page: number;
  ordinal: number;
  ordinalEnd?: number;
}

/** Ce qu'une personne (ou le cabinet) a tranché sur un champ : la dernière précision. */
export interface Tranche {
  valeur: string | null;
  /** La précision redit la valeur lue (« C'est juste »). */
  confirme: boolean;
}

/** Une citation de la lecture qui fait foi : un jeton, ou une plage. */
interface CitationLue {
  field: string;
  page: number;
  ordinal: number;
  ordinalEnd: number | null;
}

export interface EntreeDeLAccord {
  /** Les droits et les codes de taux de l'écriture validée ; `null` : aucune écriture. */
  ecriture: EcritureValidee | null;
  /** Le code de chaque droit que la lecture porte, à son rang (`other_charges[i]`). */
  codesDesDroitsLus: readonly (string | null)[];
  documentKind: string | null;
  tokens: readonly PageToken[];
  citations: readonly CitationLue[];
  /** Les états du dernier jugement (`lecture-par-champ.ts`) ; `null` : un jugement d'avant. */
  etats: Readonly<Record<string, { etat?: unknown; preuve?: unknown }>> | null;
  tranches: ReadonlyMap<string, Tranche>;
  /** Ce que la lecture avait lu à la place d'une valeur corrigée (`capture.lectures_corrigees_v`). */
  corriges: ReadonlyMap<string, string>;
  /** Le matricule fiscal de l'émetteur, tel que lu. */
  matricule: string | null;
  /** La devise de la pièce, pour relire un montant corrigé ; `null` : aucun montant ne se cherche. */
  devise: DeviseLue | null;
}

type RaisonDEcart =
  "non_prouve" | "sans_citation" | "citation_disjointe" | "introuvable" | "ambigu" | "date_dite";

export type BilanDeLAccord =
  | { apprend: false; raison: "sans_format" | "rien_a_designer" }
  | {
      apprend: true;
      signatureCle: string;
      provenance: "validation_humaine" | "correction_humaine";
      champs: Record<string, Designation>;
      droits: Record<string, Designation>;
      codesDeTaux: readonly string[];
      ecartes: Record<string, RaisonDEcart>;
    };

const CHAMP_DE_LA_DATE = "document_date";
const CHAMP_DE_L_EMETTEUR = "issuer";
/** Les champs cités qui portent un montant : ceux où la devise de la pièce se lit. */
const MONTANT_CITE = /^(totals\.|lines\[|other_charges\[)/u;
const CHAMP_DU_MATRICULE = `references.${REFERENCES_QUI_TRANCHENT_LE_SENS[0]}`;

/** Le matricule comparé sans séparateurs ni casse, comme `public.tiers_suggeres`. */
const matriculeNormalise = (m: string | null): string | null => {
  const n = (m ?? "").replace(/[^0-9A-Za-z]/g, "").toUpperCase();
  return n.length > 0 ? n : null;
};

/** Le format d'une pièce : sa nature et le matricule de son émetteur. */
export function cleDuFormat(documentKind: string | null, matricule: string | null): string | null {
  const mf = matriculeNormalise(matricule);
  return documentKind && mf ? `${documentKind}:${mf}` : null;
}

/** La plage que les citations d'un champ couvrent, si elle est d'un seul tenant. */
function designationCitee(
  champ: string,
  citations: readonly CitationLue[],
): Designation | "sans_citation" | "citation_disjointe" {
  const siennes = citations.filter((c) => c.field === champ);
  if (siennes.length === 0) return "sans_citation";
  const pages = new Set(siennes.map((c) => c.page));
  if (pages.size !== 1) return "citation_disjointe";
  const couverts = new Set<number>();
  for (const c of siennes)
    for (let o = c.ordinal; o <= (c.ordinalEnd ?? c.ordinal); o += 1) couverts.add(o);
  const debut = Math.min(...couverts);
  const fin = Math.max(...couverts);
  if (fin - debut + 1 !== couverts.size) return "citation_disjointe";
  return {
    page: siennes[0]!.page,
    ordinal: debut,
    ...(fin > debut ? { ordinalEnd: fin } : {}),
  };
}

/** Les plages de jetons consécutifs d'une même ligne imprimée, de 1 à `longueurMax` jetons. */
function plages(tokens: readonly PageToken[], longueurMax: number): PageToken[][] {
  const ordre = [...tokens].sort((a, b) => a.page - b.page || a.ordinal - b.ordinal);
  const toutes: PageToken[][] = [];
  ordre.forEach((premier, i) => {
    const plage = [premier];
    toutes.push([...plage]);
    for (let k = i + 1; k < ordre.length && plage.length < longueurMax; k += 1) {
      const t = ordre[k]!;
      const dernier = plage[plage.length - 1]!;
      if (t.page !== premier.page || t.ordinal !== dernier.ordinal + 1) break;
      if (Math.abs(t.y0 - premier.y0) > TOLERANCE_DE_LIGNE) break;
      plage.push(t);
      toutes.push([...plage]);
    }
  });
  return toutes;
}

const enDesignation = (plage: readonly PageToken[]): Designation => {
  const premier = plage[0]!;
  const dernier = plage[plage.length - 1]!;
  return {
    page: premier.page,
    ordinal: premier.ordinal,
    ...(dernier.ordinal > premier.ordinal ? { ordinalEnd: dernier.ordinal } : {}),
  };
};

/** Une seule plage : la plus courte de celles qui se recouvrent ; plusieurs endroits : ambigu. */
function seulEndroit(trouvees: PageToken[][]): Designation | "introuvable" | "ambigu" {
  if (trouvees.length === 0) return "introuvable";
  const minimales = trouvees.filter(
    (p) =>
      !trouvees.some(
        (q) =>
          q !== p &&
          q.length < p.length &&
          q[0]!.page === p[0]!.page &&
          q[0]!.ordinal >= p[0]!.ordinal &&
          q[q.length - 1]!.ordinal <= p[p.length - 1]!.ordinal,
      ),
  );
  return minimales.length === 1 ? enDesignation(minimales[0]!) : "ambigu";
}

/** La valeur décimale retenue (« 1470.126 ») en unités mineures de la devise, ou `null`. */
function enMineur(valeur: string, devise: DeviseLue): number | null {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/u.exec(valeur.trim());
  if (!m) return null;
  const decimales = m[3] ?? "";
  if (decimales.replace(/0+$/u, "").length > devise.decimales) return null;
  const mineur = Number(`${m[2]!}${decimales.padEnd(devise.decimales, "0")}`);
  return Number.isSafeInteger(mineur) ? (m[1] ? -mineur : mineur) : null;
}

/**
 * Où le plan imprime un montant retenu : une lecture DÉCIMALE, séparateur imprimé (la lecture
 * forte du moteur). Une plage s'étend sur autant de jetons que l'espace des milliers peut couper
 * le nombre, plus la marque de la devise.
 */
function situerUnMontant(
  valeur: string,
  tokens: readonly PageToken[],
  devise: DeviseLue,
): Designation | "introuvable" | "ambigu" {
  const cible = enMineur(valeur, devise);
  if (cible === null) return "introuvable";
  const chiffres = String(Math.abs(Math.trunc(cible / 10 ** devise.decimales))).length;
  const longueurMax = Math.ceil(chiffres / 3) + 1;
  return seulEndroit(
    plages(tokens, longueurMax).filter((p) =>
      lireUnMontantImprime(p.map((t) => t.text).join(" "), devise).lectures.some(
        (l) => l.forme === "decimale" && l.separateur !== null && l.mineur === cible,
      ),
    ),
  );
}

/**
 * Où un droit validé est imprimé. La citation de la lecture ne suffit pas : elle doit imprimer le
 * montant de l'écriture. Un droit lu 7,000 et validé 1,000 ne s'apprend pas à cet endroit-là.
 */
function situerUnDroit(
  code: string,
  montant: string,
  e: EntreeDeLAccord,
): Designation | "introuvable" | "ambigu" {
  if (!e.devise) return "introuvable";
  const { devise } = e;
  const cible = enMineur(montant, devise);
  if (cible === null) return "introuvable";
  const rangs = e.codesDesDroitsLus.flatMap((c, i) => (c === code ? [i] : []));
  if (rangs.length === 1) {
    const citee = designationCitee(`other_charges[${rangs[0]!}].amount`, e.citations);
    if (typeof citee === "object") {
      const texte = e.tokens
        .filter(
          (t) =>
            t.page === citee.page &&
            t.ordinal >= citee.ordinal &&
            t.ordinal <= (citee.ordinalEnd ?? citee.ordinal),
        )
        .sort((a, b) => a.ordinal - b.ordinal)
        .map((t) => t.text)
        .join(" ");
      if (lireUnMontantImprime(texte, devise).lectures.some((l) => l.mineur === cible))
        return citee;
    }
  }
  return situerUnMontant(montant, e.tokens, devise);
}

const texteNormalise = (t: string): string =>
  t.normalize("NFKC").toLocaleLowerCase("fr").replace(/\s+/gu, " ").trim();

/** Où le plan imprime un nom retenu, mot pour mot (casse et espaces mis à part). */
function situerUnTexte(
  valeur: string,
  tokens: readonly PageToken[],
): Designation | "introuvable" | "ambigu" {
  const cible = texteNormalise(valeur);
  if (cible.length === 0) return "introuvable";
  const mots = cible.split(" ").length;
  return seulEndroit(
    plages(tokens, mots).filter((p) => texteNormalise(p.map((t) => t.text).join(" ")) === cible),
  );
}

/** Deux textes à un signe près (changé, en trop ou en moins), qui partagent le reste. Égaux : non. */
function aUnSignePres(a: string, b: string): boolean {
  const [court, long] = [[...a], [...b]].sort((x, y) => x.length - y.length) as [
    string[],
    string[],
  ];
  if (long.length - court.length > 1 || a === b) return false;
  let i = 0;
  while (i < court.length && court[i] === long[i]) i += 1;
  const reste = court.slice(court.length === long.length ? i + 1 : i);
  return i + reste.length > 0 && reste.join("") === long.slice(i + 1).join("");
}

/**
 * Où une valeur corrigée est imprimée quand le plan ne l'imprime nulle part : l'endroit que la
 * lecture avait cité, si le mot lu là est cette valeur à un signe près. L'OCR a mal lu un signe, la
 * place était bonne. Un mot plus différent peut être un autre endroit de la pièce : rien.
 */
function situerLeMotMalLu(
  champ: string,
  valeur: string,
  e: EntreeDeLAccord,
): Designation | RaisonDEcart {
  const lu = e.corriges.get(champ);
  if (lu === undefined) return "introuvable";
  const forme = champ.startsWith("totals.")
    ? (t: string) => t.replace(/\D/gu, "")
    : (t: string) => texteNormalise(t);
  return aUnSignePres(forme(lu), forme(valeur))
    ? designationCitee(champ, e.citations)
    : "introuvable";
}

/** Le calcul, sans base : ce que la pièce apprend, champ par champ. */
export function ceQueLaPieceApprend(e: EntreeDeLAccord): BilanDeLAccord {
  const etatDe = (champ: string) => e.etats?.[champ]?.etat;
  const signatureCle =
    etatDe(CHAMP_DU_MATRICULE) === "a_verifier" ? null : cleDuFormat(e.documentKind, e.matricule);
  if (signatureCle === null) return { apprend: false, raison: "sans_format" };

  const champs: Record<string, Designation> = {};
  const ecartes: Record<string, RaisonDEcart> = {};
  let corrige = false;
  for (const champ of CHAMPS_DE_PIECE) {
    const tranche = e.tranches.get(champ);
    let issue: Designation | RaisonDEcart;
    if (tranche && !tranche.confirme) {
      // Une valeur retenue par une personne : elle se cherche dans le plan, côté moteur.
      if (tranche.valeur === null) issue = "introuvable";
      else if (champ === CHAMP_DE_LA_DATE) issue = "date_dite";
      else if (champ.startsWith("totals."))
        issue = e.devise ? situerUnMontant(tranche.valeur, e.tokens, e.devise) : "introuvable";
      else if (champ === CHAMP_DE_L_EMETTEUR) issue = situerUnTexte(tranche.valeur, e.tokens);
      else issue = "introuvable";
      if (issue === "introuvable" && tranche.valeur !== null)
        issue = situerLeMotMalLu(champ, tranche.valeur, e);
      if (typeof issue === "object") corrige = true;
    } else if (tranche?.confirme || etatDe(champ) === "prouve") {
      issue = designationCitee(champ, e.citations);
    } else {
      issue = "non_prouve";
    }
    if (typeof issue === "object") champs[champ] = issue;
    else ecartes[champ] = issue;
  }
  const droits: Record<string, Designation> = {};
  for (const [code, montant] of e.ecriture?.droits ?? []) {
    const issue = situerUnDroit(code, montant, e);
    if (typeof issue === "object") droits[code] = issue;
    else ecartes[`other_charges[${code}].amount`] = issue;
  }
  if (Object.keys(champs).length === 0) return { apprend: false, raison: "rien_a_designer" };
  return {
    apprend: true,
    signatureCle,
    provenance: corrige ? "correction_humaine" : "validation_humaine",
    champs,
    droits,
    codesDeTaux: e.ecriture?.codesDeTaux ?? [],
    ecartes,
  };
}

/** Ce qui s'est passé à l'accord : l'exemple inscrit, ou pourquoi rien ne l'a été. */
export type IssueDeLAccord =
  | { inscrit: true; exempleId: string; signatureCle: string; generationProposee: string | null }
  | { inscrit: false; raison: "sans_format" | "rien_a_designer" | "deja_appris" };

/**
 * À l'accord du cabinet : lit la pièce, calcule ce qu'elle apprend, l'inscrit par la porte
 * `fabrique.exemple_de_l_accord`, puis demande à la fabrique si le format a assez d'exemples.
 * S'exécute sous l'identité du comptable qui valide, dans sa transaction.
 */
export async function apprendreDeLAccord(db: Requete, pieceId: string): Promise<IssueDeLAccord> {
  const [
    { rows: pieces },
    { rows: extractions },
    { rows: citations },
    { rows: tokens },
    tranches,
    corriges,
  ] = await Promise.all([
    db.query<{ tenant_id: string; document_kind: string | null; currency: string }>(
      `select p.tenant_id, p.document_kind, o.currency
           from pieces_v p join organizations_v o on o.id = p.tenant_id
          where p.id = $1`,
      [pieceId],
    ),
    db.query<{ payload: Record<string, unknown> | null }>(
      `select payload from extractions_v where piece_id = $1 order by created_at desc limit 1`,
      [pieceId],
    ),
    db.query<{ field: string; page: number; ordinal: number; ordinal_end: number | null }>(
      `select c.field, c.page, t.ordinal, c.ordinal_end
           from citations_v c join token_plan_v t on t.id = c.token_id
          where c.piece_id = $1`,
      [pieceId],
    ),
    db.query<{
      page: number;
      ordinal: number;
      text: string;
      x0: string;
      y0: string;
      x1: string;
      y1: string;
    }>(
      `select page, ordinal, text, x0, y0, x1, y1
           from token_plan_v where piece_id = $1 order by page, ordinal`,
      [pieceId],
    ),
    db
      .query<{ champ: string; valeur: string | null; confirme: boolean | null }>(
        `select distinct on (champ) champ, valeur,
                  app.precision_confirme_la_lecture(id) as confirme
             from precisions_v where piece_id = $1 and champ = any($2::text[])
            order by champ, decided_at desc`,
        [pieceId, [...CHAMPS_DE_PIECE]],
      )
      .then(
        ({ rows }) =>
          new Map(rows.map((r) => [r.champ, { valeur: r.valeur, confirme: r.confirme === true }])),
      ),
    // Ce que la lecture en vigueur avait lu à la place de chaque valeur corrigée : le texte de
    // ses citations, dans l'ordre du plan (un nom se cite mot par mot).
    db
      .query<{ champ: string; texte_lu: string }>(
        `select l.champ, string_agg(l.texte_lu, ' ' order by l.page, l.ordinal) as texte_lu
             from capture.lectures_corrigees_v l
            where l.piece_id = $1 and l.champ = any($2::text[]) and l.texte_lu is not null
              and l.precision_id = (select q.id from precisions_v q
                                     where q.piece_id = l.piece_id and q.champ = l.champ
                                     order by q.decided_at desc, q.id desc limit 1)
              and l.extraction_id = (select x.id from extractions_v x where x.piece_id = l.piece_id
                                      order by x.created_at desc, x.id desc limit 1)
            group by l.champ`,
        [pieceId, [...CHAMPS_DE_PIECE]],
      )
      .then(({ rows }) => new Map(rows.map((r) => [r.champ, r.texte_lu]))),
  ]);
  const piece = pieces[0];
  if (!piece) throw Object.assign(new Error("refus.introuvable.piece"), { code: "42501" });
  const payload = extractions[0]?.payload ?? {};
  const references = (payload["references"] ?? {}) as Record<string, unknown>;
  const matricule = references[REFERENCES_QUI_TRANCHENT_LE_SENS[0]];
  const plan: PageToken[] = tokens.map((t) => ({
    page: Number(t.page),
    ordinal: Number(t.ordinal),
    text: t.text,
    x0: Number(t.x0),
    y0: Number(t.y0),
    x1: Number(t.x1),
    y1: Number(t.y1),
  }));
  const lues = citations.map((c) => ({
    field: c.field,
    page: Number(c.page),
    ordinal: Number(c.ordinal),
    ordinalEnd: c.ordinal_end === null ? null : Number(c.ordinal_end),
  }));
  const droitsLus = Array.isArray(payload["other_charges"])
    ? (payload["other_charges"] as Array<{ code?: unknown; label?: unknown }>)
    : [];
  const ecriture = await ceQueLEcritureValide(
    db,
    { id: pieceId, tenantId: piece.tenant_id, documentKind: piece.document_kind },
    droitsLus,
  );
  // La devise de la pièce, par la règle unique du dépôt (`deviseDeLaPiece`), sur les montants
  // cités, comme le jugement : une marque imprimée décide, sinon la devise lue, sinon le dossier.
  const montantsCites = plan.filter((t) =>
    lues.some(
      (c) =>
        MONTANT_CITE.test(c.field) &&
        c.page === t.page &&
        t.ordinal >= c.ordinal &&
        t.ordinal <= (c.ordinalEnd ?? c.ordinal),
    ),
  );
  const devises = await lireLesDevises(db);
  // La devise qu'une personne a dite l'emporte.
  const { rows: dites } = await db.query<{ valeur: string }>(
    `select valeur from precisions_v where piece_id = $1 and champ = $2
      order by decided_at desc limit 1`,
    [pieceId, CHAMP_DE_LA_DEVISE],
  );
  const code =
    dites[0]?.valeur ??
    deviseDeLaPiece(
      typeof payload["currency"] === "string" ? payload["currency"] : null,
      montantsCites.map((t) => t.text),
      devises[0]?.marques ?? [],
      piece.currency,
    ).code;
  const bilan = ceQueLaPieceApprend({
    documentKind: piece.document_kind,
    tokens: plan,
    citations: lues,
    ecriture,
    codesDesDroitsLus: droitsLus.map((d) => (typeof d.code === "string" ? d.code : null)),
    etats: await etatsDuDernierJugement(db, pieceId),
    tranches,
    corriges,
    matricule: typeof matricule === "string" ? matricule : null,
    devise: devises.find((d) => d.code === code) ?? null,
  });
  if (!bilan.apprend) return { inscrit: false, raison: bilan.raison };
  const { rows } = await db.query<{ id: string | null }>(
    `select fabrique.exemple_de_l_accord($1, $2, $3, $4::jsonb, $5) as id`,
    [
      pieceId,
      bilan.signatureCle,
      bilan.provenance,
      // L'enveloppe des exemples (`cycle.ts`) : des champs, des droits, des codes de taux.
      JSON.stringify({
        champs: bilan.champs,
        droits: bilan.droits,
        codes_de_taux: bilan.codesDeTaux,
      }),
      Object.keys(bilan.ecartes).length > 0
        ? `écartés : ${Object.entries(bilan.ecartes)
            .map(([c, r]) => `${c} (${r})`)
            .join(", ")}`
        : null,
    ],
  );
  const exempleId = rows[0]?.id ?? null;
  if (exempleId === null) return { inscrit: false, raison: "deja_appris" };
  const generationProposee = await proposerUneGeneration(db, piece.tenant_id, bilan.signatureCle);
  return { inscrit: true, exempleId, signatureCle: bilan.signatureCle, generationProposee };
}
