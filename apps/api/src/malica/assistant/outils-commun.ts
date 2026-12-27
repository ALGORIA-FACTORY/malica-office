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
    return "PÉRIMÈTRE PARTIEL : la personne ne voit que les pièces qu'elle a déposées ou qui lui sont ouvertes. Dis-lui que ces nombres ne couvrent pas toute la société.";
  if (regard === "comptabilite")
    return "Périmètre : les pièces que ce client a transmises à la comptabilité. Celles qu'il garde ne sont pas comptées : dis-le.";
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
function decimalesIso(devise: string): number {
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

/** La forme d'un IBAN ; douze chiffres au moins, pour qu'un nom de magasin ne se masque pas. */
const IBAN = /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{2,4}){3,8}\b/g;
/** Douze chiffres et plus, même espacés : un numéro de compte (RIB). */
const LONGUE_SUITE = /\d(?:[ .-]?\d){11,}/g;
const CHIFFRES_D_UN_IBAN = 12;
const MASQUE = "[numéro masqué]";

/** Un texte de banque (libellé, référence, nom de compte) : un numéro de compte ne part pas au modèle. */
export function sansNumeroDeCompte(texte: string): string {
  return texte
    .replace(IBAN, (m) => (m.replace(/\D/g, "").length >= CHIFFRES_D_UN_IBAN ? MASQUE : m))
    .replace(LONGUE_SUITE, MASQUE);
}
