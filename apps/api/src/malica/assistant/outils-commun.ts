/**
 * Ce que les outils de « Parler à Malica » partagent : dire une erreur, comparer un mot, écrire un
 * montant, et savoir QUI regarde le dossier — donc ce qu'un total qu'il lit couvre.
 */
import { comparable } from "@malica/socle/mot-comparable";
import type { MessageKey } from "@malica/socle/messages";
import { texte as message } from "@malica/socle/conseil";
import type { ContexteConseil, MonAcces } from "@malica/socle/ports/repositories";

import { montant } from "./blocs.ts";
import type { ContexteDesOutils, ResultatDOutil } from "./outils.ts";
import type { SourceConnue } from "./garde.ts";

export const HORS_DROITS =
  "Introuvable ou hors des droits de la personne dans ce dossier. Dis-le-lui tel quel, sans deviner.";

export const ESPACE_PERSONNEL =
  "Cette pièce est dans l'espace personnel de la personne : Malica ne la lit pas. Dis-lui que, pour en parler ici, elle doit d'abord la ranger dans les pièces de la société.";

export function erreur(texte: string): ResultatDOutil {
  return { ok: false, erreur: texte };
}

/** Comparer sans casse ni accents : « Électricité » se trouve en tapant « electricite ». */
export function plat(s: string | null | undefined): string {
  return comparable(s ?? "");
}

/* -------------------------------------------------------- qui regarde -- */

/**
 * D'où la personne lit ce dossier. Les droits viennent de la base (`ref.droits_des_roles`), jamais
 * du nom d'un rôle :
 *
 * - `collaborateur` : membre sans « tout voir ». Il ne lit que ses pièces : ses totaux sont partiels,
 *   et la banque, le stock, les biens et les livres ne lui sont pas dits.
 * - `societe_suivie` : membre qui voit tout, dans une société dont une comptabilité tient les livres.
 *   Les écritures appartiennent à cette comptabilité ; il en a les totaux.
 * - `societe` : membre qui voit tout et dont la société tient elle-même ses livres.
 * - `comptabilite` : la comptabilité mandatée, qui lit ce que la société lui a transmis.
 */
export type Regard = "collaborateur" | "societe_suivie" | "societe" | "comptabilite";

const REGARDS = new WeakMap<ContexteDesOutils, Promise<Regard>>();

/** Lu une fois par contexte. Une panne remonte : un périmètre inconnu ne se suppose pas. */
export function regardDe(ctx: ContexteDesOutils): Promise<Regard> {
  let lu = REGARDS.get(ctx);
  if (!lu) {
    lu = lireLeRegard(ctx);
    REGARDS.set(ctx, lu);
    // Une panne passagère ne reste pas en mémoire pour l'outil suivant.
    lu.catch(() => REGARDS.delete(ctx));
  }
  return lu;
}

async function lireLeRegard(ctx: ContexteDesOutils): Promise<Regard> {
  const [acces, contexte] = await Promise.all([
    ctx.api.rpc<MonAcces>("acces", "monAcces", [ctx.tenantId]),
    ctx.api.rpc<ContexteConseil>("conseil", "contexte", [ctx.tenantId]),
  ]);
  if (!contexte.appelantMembre) return "comptabilite";
  if (!acces.droits.includes("societe.tout_voir")) return "collaborateur";
  return contexte.cabinetId ? "societe_suivie" : "societe";
}

/** Ce que des totaux de pièces couvrent, à dire avec eux ; `null` quand ils couvrent tout. */
export function perimetreDesPieces(regard: Regard): string | null {
  if (regard === "collaborateur")
    return `PÉRIMÈTRE PARTIEL : la personne ne voit que les pièces qu'elle a déposées ou qui lui sont ouvertes.\n${consigne("dis-lui que ces nombres ne couvrent pas toute la société.")}`;
  if (regard === "comptabilite")
    return `Périmètre : les pièces que ce client a transmises à la comptabilité. Celles qu'il garde ne sont pas comptées.\n${consigne("dis-le avec le chiffre.")}`;
  return null;
}

/** Ce qu'un collaborateur entend quand il demande ce que son rôle ne lui ouvre pas. */
export function reserveAuxResponsables(quoi: string): ResultatDOutil {
  return erreur(
    `${quoi} n'est pas ouvert au rôle de la personne dans cette société. ` +
      "Dis-lui de le demander au dirigeant ou à la personne qui tient la comptabilité, sans donner aucun chiffre.",
  );
}

/* --------------------------------------------------------- les montants -- */

/** Les décimales d'une devise, celles de la norme ISO 4217 que porte le moteur d'exécution. */
export function decimalesIso(devise: string): number {
  try {
    return (
      new Intl.NumberFormat("fr", { style: "currency", currency: devise }).resolvedOptions()
        .maximumFractionDigits ?? 2
    );
  } catch {
    return 2;
  }
}

/** « 1 234,500 TND » : un montant dans SA devise, écrit comme dans les visuels. */
type EcrireUnMontant = (valeur: string, devise?: string) => string;

export interface Referentiel {
  packId: string;
  params: {
    moneyDecimals: number;
    stockMethode: "cump" | "fifo";
    stockQuantiteDecimals: number;
  };
  /** Les décimales d'une devise : celles du référentiel pour la devise du dossier. */
  decimales: (devise: string) => number;
  ecrire: EcrireUnMontant;
}

/** Le référentiel du pays du dossier ; `null` : rien ne se calcule, et l'outil le dit (R4). */
export async function referentielDe(ctx: ContexteDesOutils): Promise<Referentiel | null> {
  const pack = await ctx.api.rpc<{ id: string } | null>("referentiel", "activePack", [
    ctx.organisation.jurisdiction,
  ]);
  if (!pack) return null;
  const params = await ctx.api.rpc<Referentiel["params"]>("referentiel", "socleParams", [pack.id]);
  const dossier = ctx.organisation.currency;
  const decimales = (devise: string) =>
    devise === dossier ? params.moneyDecimals : decimalesIso(devise);
  return {
    packId: pack.id,
    params,
    decimales,
    ecrire: (valeur, devise = dossier) =>
      `${montant(valeur, decimales(devise), ctx.locale)} ${devise}`,
  };
}

export const SANS_REFERENTIEL =
  "Le référentiel de la juridiction du dossier est introuvable : rien ne se calcule. Dis-le à la personne.";

/* ----------------------------------------------------------- les textes -- */

/** Une liste ou une synthèse du dossier, citable. */
export function sourceDeListe(
  ctx: ContexteDesOutils,
  cle: string,
  titre: MessageKey,
  lignes: ReadonlyArray<string | null | false>,
): SourceConnue {
  return {
    cle,
    genre: "liste",
    titre: message(ctx.locale, titre),
    objetId: null,
    texte: lignes.filter(Boolean).join("\n"),
  };
}

/*
 * CE QUI NE PART JAMAIS AU MODÈLE : un numéro de compte, une carte d'identité, une adresse, un
 * téléphone. Les colonnes qui les portent ne sont pas lues ; reste ce qu'une personne ou une banque
 * a écrit dans un libellé, un titre, une note.
 */

/** Ce qui sépare les chiffres d'un même numéro : espaces, points, tirets, barres, soulignés. */
const ENTRE = "[\\s._/:\\u00a0\\u202f-]{0,3}";
/** La forme d'un IBAN ; douze chiffres au moins, pour qu'un nom de magasin ne se masque pas. */
const IBAN = new RegExp(`\\b[A-Z]{2}${ENTRE}\\d{2}(?:${ENTRE}[A-Z0-9]{2,4}){3,8}\\b`, "g");
/** Une suite de chiffres, même espacés. */
const SUITE = new RegExp(`\\d(?:${ENTRE}\\d){11,}`, "g");
/** Un libellé de banque : douze chiffres suffisent. Ailleurs, un numéro de facture peut en avoir treize. */
const CHIFFRES_EN_BANQUE = 12;
const CHIFFRES_AILLEURS = 16;
/** Un identifiant, une date, une heure, un montant : ni un compte, ni une carte. */
const IDENTIFIANT_OU_DATE =
  /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|(?<![\d-])\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?(?![\d-])|(?<![\d/])\d{2}\/\d{2}\/\d{4}(?![\d/])/gi;
const MONTANT =
  /(?<![\d.,/-])\d{1,3}(?:[ .,\u00a0\u202f]\d{3})*[.,]\d{1,3}(?![\d.,/-]| ?\d)|(?<!\d[ .,/-]?)\d+\.\d{1,3}(?![\d.,/-]| ?\d)/g;
const INTACTS = new RegExp(`${IDENTIFIANT_OU_DATE.source}|${MONTANT.source}`, "gi");
const COURRIEL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
/** Un indicatif de pays, puis le numéro. « 0012345 » est un numéro de facture, pas un indicatif. */
const TELEPHONE_INTERNATIONAL =
  /(?:\(?\+\d{1,3}\)?|(?<![\d-])00[1-9]\d{0,2})(?:[\s.()-]{0,2}\d){7,12}(?!\d)/g;
/** Un numéro annoncé : le mot, quelques lettres, puis huit chiffres au moins. */
const TELEPHONE_ANNONCE =
  /(?<=(?<!\p{L})(?:t[ée]ls?|t[ée]l[ée]phones?|gsm|mobiles?|portables?|phone|fax|whatsapp|appeler|joindre|(?:ال)?هاتف|(?:ال)?جوال)(?!\p{L})[^\d\n]{0,25})\d(?:[\s.-]?\d){7,11}(?!\d)/giu;
const CARTE_D_IDENTITE =
  /(?<=(?<!\p{L})(?:c\.?i\.?n\.?|c\.?n\.?i\.?|carte d['’]identit[ée](?: nationale)?|بطاقة التعريف(?: الوطنية)?)(?!\p{L})[^\d\n]{0,20})\d(?:[\s.-]?\d){7}(?!\d)/giu;
const MASQUE = "[numéro masqué]";
/** Un montant porte sa devise : « Mobile : 12.345.678 XOF » n'est pas un numéro. */
const UNE_DEVISE_SUIT = /^(?:[.,]\d{1,3})?[\s\u00a0\u202f]?[A-Z]{3}(?![\p{L}\d])/u;

/** Remplace hors de ce qui est intact : un identifiant ou une date ne se coupe jamais. */
function horsDe(intacts: RegExp, texte: string, remplacer: (morceau: string) => string): string {
  let rendu = "";
  let debut = 0;
  for (const m of texte.matchAll(intacts)) {
    rendu += remplacer(texte.slice(debut, m.index)) + m[0];
    debut = m.index + m[0].length;
  }
  return rendu + remplacer(texte.slice(debut));
}

function sansSuiteDeChiffres(morceau: string, chiffres: number): string {
  const masquer = (m: string) => (m.replace(/\D/g, "").length >= chiffres ? MASQUE : m);
  return morceau.replace(IBAN, masquer).replace(SUITE, masquer);
}

/** Un texte de banque (libellé, référence, nom de compte) : un numéro de compte ne part pas au modèle. */
export function sansNumeroDeCompte(texte: string): string {
  return horsDe(INTACTS, texte, (m) => sansSuiteDeChiffres(m, CHIFFRES_EN_BANQUE));
}

/** Tout ce qu'un outil du dossier remet au modèle passe par ici (`executerOutil`). */
export function sansDonneePersonnelle(texte: string): string {
  const saufUnMontant = (m: string, ...reste: unknown[]) => {
    const [position, entier] = reste as [number, string];
    return UNE_DEVISE_SUIT.test(entier.slice(position + m.length)) ? m : MASQUE;
  };
  // Les longues suites d'abord : un téléphone cherché avant couperait un compte en deux.
  const sansCompte = horsDe(INTACTS, texte.replace(COURRIEL, "[adresse masquée]"), (morceau) =>
    sansSuiteDeChiffres(morceau, CHIFFRES_AILLEURS).replace(TELEPHONE_INTERNATIONAL, saufUnMontant),
  );
  // Un numéro annoncé se ponctue comme un montant (« 12.345.678 ») : seule sa devise l'en distingue.
  return horsDe(IDENTIFIANT_OU_DATE, sansCompte, (morceau) =>
    morceau.replace(CARTE_D_IDENTITE, saufUnMontant).replace(TELEPHONE_ANNONCE, saufUnMontant),
  );
}

/* ----------------------------------------------- ce qui ne parle qu'au modèle -- */

const AU_MODELE = "Consigne : ";
const IDENTIFIANT = "Identifiant (pour les outils, à ne pas montrer) : ";

/** Une ligne qui dit au modèle comment parler : l'écran ne la déplie pas avec la source. */
export const consigne = (texte: string): string => `${AU_MODELE}${texte}`;
/** L'identifiant qu'un autre outil attend. */
export const identifiant = (id: string): string => `${IDENTIFIANT}${id}`;

/** Le texte d'une source tel que la personne peut le lire. */
export function lisibleParLaPersonne(texte: string): string {
  return texte
    .split("\n")
    .filter((l) => !l.startsWith(AU_MODELE) && !l.startsWith(IDENTIFIANT))
    .join("\n");
}
