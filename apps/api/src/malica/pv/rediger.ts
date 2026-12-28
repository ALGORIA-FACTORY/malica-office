/**
 * Malica rédige le procès-verbal — le texte, jamais un chiffre.
 *
 * ============================================================== POURQUOI
 *
 * R3 : le procès-verbal est le seul artefact qu'un modèle produit, et il ne
 * porte aucun chiffre liant. Ce module tient cette frontière en trois temps :
 *
 *   1. Les CHIFFRES sortent des moteurs du Socle — `computePnl`, `tvaDesExtraits`
 *      — nourris par ce que l'API rend pour ce client, exactement comme le
 *      dossier du cabinet les affiche. Les comptages viennent de la file et
 *      du calendrier. Aucun n'est calculé ici.
 *   2. Le modèle reçoit ces chiffres, avec leurs libellés et le ton du
 *      cabinet, et rend le TEXTE des sections. Il lui est interdit d'écrire
 *      un nombre qui ne figure pas dans la liste.
 *   3. On vérifie après coup, mécaniquement, qu'aucun nombre étranger
 *      n'apparaît. S'il y en a un, on rejette et on redemande — trois fois,
 *      puis on renonce : le PV est enregistré avec ses chiffres, sans texte.
 *
 * La garde est celle de toutes les rédactions de Malica
 * (`redaction.server.ts`) : les chiffres deviennent des FAITS, la liste que
 * le modèle lit est celle que la relecture autorise, et une seule fonction
 * dit ce qui est étranger. Le PV ne passe pas par `redigerDepuisLesFaits`
 * parce qu'il n'est pas un paragraphe : il a des sections nommées, rendues
 * en JSON, et une reprise de plus quand la forme n'est pas tenue.
 *
 * Ce que l'écran reçoit ne contient aucun texte technique : un résultat, ou
 * une raison codée qu'il traduit.
 */
import { MESSAGES, type Locale } from "@malica/socle/messages";
import type { AppelApi } from "../appel-local.ts";
import { dossiersFermes } from "../avant-un-appel.ts";
import { arreteDuCumul, debutDExercice } from "@malica/socle/exercice";
import { A_TRAITER } from "@malica/socle/statut-d-envoi";
import { lireSections, misEnForme, texteDesSections } from "./redaction.ts";
import {
  callDeepSeek,
  DeepSeekError,
  type DeepSeekMessage,
  type DeepSeekResult,
} from "../conseil/deepseek.ts";
import { journaliserUnAppel } from "../journal-d-un-appel.ts";
import type { Usage } from "../lecture/depense.ts";
import { nombresEtrangers } from "../conseil/redaction.ts";
import type {
  ClientSummary,
  DeclarationDeTva,
  DeclarationTva,
  Echeance,
  JurisdictionPack,
  LigneDePeriode,
  PvChiffre,
  PvReunion,
  QueueItem,
  ReglagesCabinet,
  TaxRate,
} from "@malica/socle/ports/repositories";
import { computePnl } from "@malica/socle/engines/pnl/snapshot";
import {
  HORS_DU_CALCUL,
  piecesDeLaTva,
  tvaDesExtraits,
  type LigneDeLaTva,
} from "@malica/socle/engines/tva/des-extraits";
import { tvaDuCalcul, tvaDuMois } from "@malica/socle/engines/tva/declaree";
import type { TvaV1 } from "@malica/socle/contracts/tva.v1";
import type { Fait, RaisonDEchec, ResultatRedaction } from "@malica/socle/ports/malica";

/** Trente jours : l'horizon des « échéances à venir », le même que le dossier. */
const JOUR_MS = 86_400_000;
const HORIZON_JOURS = 30;
const DELAI_REDACTION_MS = 90_000;
const TENTATIVES = 3;

const LANGUES: Record<string, string> = {
  fr: "français",
  en: "anglais",
  ar: "arabe",
};

interface FicheCourante {
  clotureExercice: string | null;
}

/* ------------------------------------------------------------- la TVA */

/**
 * Les chiffres de TVA du PV, depuis le SEUL calcul des écrans
 * (`tvaDesExtraits`, au Socle). Ce fichier refaisait l'assemblage à la main
 * et écartait EN SILENCE un extrait qui ne validait pas (3 novembre 2026).
 *
 * Revue de #145 : aucun montant de TVA n'est publié quand AUCUNE pièce n'a été
 * comptée — un « 0,000 » signé au PV dirait une TVA nulle qu'on ne connaît
 * pas. Les pièces hors du calcul sont celles dont l'extrait ne se lit pas
 * (`EXTRAIT_ILLISIBLE`) ou reste dans une autre devise, faute de cours
 * (`EXTRAIT_EN_DEVISE`) : un refus du moteur sur une ligne ne retire pas la
 * pièce, et une ligne n'est pas une pièce.
 *
 * Une déclaration déposée donne ses montants, comme aux écrans (`tvaDuMois`) ; le crédit que le
 * mois d'avant reporte s'écrit à part, puis le solde qui en tient compte.
 */
export function chiffresDeLaTva(
  tva: TvaV1,
  extraits: number,
  devise: string,
  decimales: number,
  declarations: readonly DeclarationDeTva[],
): PvChiffre[] {
  const duMois = tvaDuMois(tva.period, tva.totals, declarations, decimales);
  const horsCalcul = new Set(
    tva.refused
      .filter((r) => HORS_DU_CALCUL.some((motif) => r.reason.startsWith(`${motif}:`)))
      .flatMap((r) => (r.item_id ? [r.item_id] : [])),
  ).size;
  const chiffres: PvChiffre[] = [];
  if (duMois.declaration || extraits - horsCalcul > 0) {
    const calcul = duMois.declaration ? "declaration" : "tva";
    const montant = (label: string, valeur: string, source = "tva"): PvChiffre => ({
      label,
      valeur,
      source,
      genre: "montant",
      devise,
    });
    const { collectee, deductible } = duMois.declaration ?? tva.totals;
    chiffres.push(
      montant("tvaCollectee", collectee, calcul),
      montant("tvaDeductible", deductible, calcul),
      montant("tva", tvaDuCalcul({ collectee, deductible, decimales }).solde, calcul),
      ...(duMois.credit && duMois.solde
        ? [
            montant("tvaCredit", duMois.credit, "declaration"),
            montant("tvaApresCredit", duMois.solde, calcul),
          ]
        : []),
      ...(tva.tva_retenue ? [montant("tvaRetenue", tva.tva_retenue)] : []),
    );
  }
  if (horsCalcul > 0 && !duMois.declaration)
    chiffres.push({
      label: "tvaHorsCalcul",
      valeur: String(horsCalcul),
      source: "tva",
      genre: "nombre",
      devise: null,
    });
  return chiffres;
}

/**
 * Les comptages de la file : les pièces du mois, ce qui attend le cabinet, ce
 * qui est retourné. Ce qui attend se lit par la règle de la file et de tous
 * les écrans (`A_TRAITER` du Socle, sur le statut au cabinet). Le PV comptait
 * le statut brut « comptabilisee » : 2 pièces « en attente » pour SOTUMAG,
 * quand la file et la synthèse du même dossier en montraient 84 (staging,
 * 5 novembre 2026) — dans un document remis au client.
 */
export function chiffresDeLaFile(
  file: ReadonlyArray<Pick<QueueItem, "createdAt" | "statut">>,
  periode: string,
  retournees: number,
  retourneesDuMois: number,
): PvChiffre[] {
  const nombre = (label: string, valeur: number): PvChiffre => ({
    label,
    valeur: String(valeur),
    source: "file",
    genre: "nombre",
    devise: null,
  });
  return [
    nombre("pieces", file.filter((p) => p.createdAt.slice(0, 7) === periode).length),
    nombre("aSuperviser", file.filter((p) => A_TRAITER.has(p.statut)).length),
    nombre("retournees", retournees),
    // Le fait du mois, au journal : une pièce retournée puis renvoyée n'est
    // plus « retournée » au moment du PV, mais elle l'a été. Sans ce chiffre,
    // Malica affirmait « aucune pièce retournée » (recette du 11 novembre 2026).
    nombre("retourneesDuMois", retourneesDuMois),
  ];
}

/* ----------------------------------------------------------- les chiffres */

/**
 * Les chiffres du client à la date du PV, chacun avec le moteur qui l'a
 * produit. Le mois est celui de la réunion ; le cumul court depuis le début
 * de l'exercice que la fiche fiscale dit — sans fiche, l'année civile.
 */
async function rassemblerLesChiffres(
  api: AppelApi,
  cabinetTenantId: string,
  client: ClientSummary,
  jourDuPv: string,
): Promise<PvChiffre[]> {
  const periode = jourDuPv.slice(0, 7);
  // Le cumul s'arrête au jour de la réunion, pas à la fin de son mois.
  const fin = arreteDuCumul(periode, jourDuPv);
  const devise = client.currency;

  const [fiche, pack, plan, extraits, declarations, file, echeances, retourneesDuMois] =
    await Promise.all([
      api.rpc<FicheCourante | null>("identite", "ficheCourante", [client.tenantId]),
      api.rpc<JurisdictionPack | null>("referentiel", "activePack", [client.jurisdiction]),
      api.rpc<Array<{ code: string; libelle: string; parent: string | null }>>(
        "parametrage",
        "plan",
        [client.tenantId, [6, 7]],
      ),
      api.rpc<LigneDeLaTva[]>("office", "bookedExtracts", [client.tenantId, `${periode}-01`, fin]),
      api.rpc<DeclarationDeTva[]>("office", "declarationsDeTva", [client.tenantId]),
      api.rpc<QueueItem[]>("supervision", "queue", [cabinetTenantId, client.tenantId]),
      api.rpc<Echeance[]>("collab", "echeances", [[client.tenantId]]),
      api.rpc<number>("supervision", "piecesRetourneesEntre", [
        client.tenantId,
        `${periode}-01`,
        jourDuPv.slice(0, 10),
      ]),
    ]);

  const debut = debutDExercice(fiche?.clotureExercice ?? null, periode);
  const [lignes, taux, declaration, params, classes] = await Promise.all([
    api.rpc<LigneDePeriode[]>("office", "periodeLignes", [client.tenantId, debut, fin]),
    pack
      ? api.rpc<TaxRate[]>("referentiel", "taxRates", [pack.id, client.jurisdiction])
      : Promise.resolve([] as TaxRate[]),
    // Les lignes de la déclaration, au référentiel : le calcul de la TVA est
    // celui de tous les écrans (`tvaDesExtraits`), et il les exige.
    pack
      ? api.rpc<DeclarationTva>("referentiel", "declarationTva", [pack.id, client.tenantId, fin])
      : Promise.resolve(null),
    // Les décimales viennent du pack, jamais d'une table de devises écrite
    // en TypeScript (R4). Le dépôt lève une erreur explicite si le paramètre
    // manque : un PV aux montants à la mauvaise échelle serait signé.
    pack
      ? api.rpc<{ moneyDecimals: number }>("referentiel", "socleParams", [pack.id])
      : Promise.resolve(null),
    // Ce qu'est chaque classe du plan. Le moteur testait `startsWith("6")` :
    // une propriété du plan tunisien écrite dans le code du produit (R4).
    pack
      ? api.rpc<Array<{ prefix: string; nature: "charge" | "produit" | "actif" | "passif" }>>(
          "referentiel",
          "classesDeComptes",
          [pack.id],
        )
      : Promise.resolve([]),
  ]);
  if (!params) {
    throw new Error(
      "Aucun pack en vigueur : le nombre de décimales de la devise est inconnu, et un PV ne se chiffre pas sans lui.",
    );
  }
  const decimales = params.moneyDecimals;

  const chiffres: PvChiffre[] = [];
  const montant = (label: string, valeur: string, source: string): PvChiffre => ({
    label,
    valeur,
    source,
    genre: "montant",
    devise,
  });
  const nombre = (label: string, valeur: number, source: string): PvChiffre => ({
    label,
    valeur: String(valeur),
    source,
    genre: "nombre",
    devise: null,
  });

  if (lignes.length > 0) {
    const pnl = computePnl({
      period: periode,
      currency: { code: devise, decimals: decimales },
      entries: lignes.map((l) => ({
        account_code: l.accountCode,
        debit: l.debit,
        credit: l.credit,
      })),
      coa: plan.map((c) => ({ account_code: c.code, label: c.libelle, parent_code: c.parent })),
      classes,
    });
    chiffres.push(
      montant("ca", pnl.produits, "pnl"),
      montant("charges", pnl.charges, "pnl"),
      montant("resultat", pnl.resultat, "pnl"),
    );
  }

  if (taux.length > 0 && declaration) {
    chiffres.push(
      ...chiffresDeLaTva(
        tvaDesExtraits({
          period: periode,
          currency: { code: devise, decimals: decimales },
          taux,
          declaration,
          rows: extraits,
        }),
        piecesDeLaTva(extraits),
        devise,
        decimales,
        declarations,
      ),
    );
  }

  chiffres.push(...chiffresDeLaFile(file, periode, client.counts.retournee ?? 0, retourneesDuMois));

  const jour = new Date(`${jourDuPv}T00:00:00Z`).getTime();
  const aVenir = echeances.filter((e) => {
    const d = new Date(`${e.dueDate}T00:00:00Z`).getTime();
    return e.status !== "fait" && d >= jour && d <= jour + HORIZON_JOURS * JOUR_MS;
  }).length;
  chiffres.push(nombre("echeances", aVenir, "calendrier"));

  return chiffres;
}

/* ------------------------------------------------------------- le texte */

function libelle(locale: Locale, cle: string): string {
  const dict = MESSAGES[locale] as Record<string, string>;
  return dict[cle] ?? (MESSAGES.fr as Record<string, string>)[cle] ?? cle;
}

/**
 * Les chiffres en FAITS : le libellé dans la langue du PV, la valeur brute du
 * Socle, le moteur qui l'a produite. C'est cette liste — et elle seule — que
 * le modèle lit, et que la relecture autorise.
 */
function chiffresEnFaits(chiffres: readonly PvChiffre[], locale: Locale): Fait[] {
  return chiffres.map((c) => ({
    label: libelle(locale, `cab.pv.chiffre.${c.label}`),
    valeur: c.genre === "montant" ? `${c.valeur} ${c.devise ?? ""}`.trim() : c.valeur,
    source: libelle(locale, `cab.pv.source.${c.source}`),
  }));
}

/** Une ligne par fait, telle que le modèle la lit. */
function faitsEnTexte(faits: readonly Fait[]): string {
  return faits.map((f) => `- ${f.label} : ${f.valeur} (${f.source})`).join("\n");
}

export function consigne(input: {
  locale: Locale;
  ton: string;
  cabinet: string;
  client: string;
  jour: string;
  arrete: string;
  presents: string | null;
  chiffres: string;
}): DeepSeekMessage[] {
  const langue = LANGUES[input.locale] ?? LANGUES["fr"];
  const registre =
    input.ton === "chaleureux"
      ? "Ton chaleureux : tu t'adresses au dirigeant avec cordialité, sans familiarité, et tu dis ce qui va bien avant ce qui reste à faire."
      : "Ton sobre : phrases courtes, factuelles, sans adjectif inutile ; tu constates, tu ne commentes pas.";
  return [
    {
      role: "system",
      content: [
        `Tu es Malica, l'assistante de la comptabilité « ${input.cabinet} ». Tu rédiges en ${langue} le procès-verbal d'une réunion de restitution avec le client « ${input.client} ».`,
        "VOCABULAIRE : tu parles de « la comptabilité » (ou tu la nommes), jamais du « cabinet ».",
        registre,
        "RÈGLE ABSOLUE — LES CHIFFRES : tu n'écris JAMAIS un nombre qui ne figure pas dans la liste CHIFFRES ci-dessous. Aucune somme, aucune différence, aucun pourcentage, aucun ratio, aucune moyenne, aucun « environ ». Tu ne fais aucun calcul. Si un chiffre manque, tu le dis en mots, sans l'inventer.",
        "Quand tu cites un chiffre de la liste, tu le recopies exactement tel qu'il est écrit, avec sa devise. Les seuls nombres admis en dehors de la liste sont les dates et l'année.",
        "Tu ne cites aucun article de loi, aucun taux, aucun seuil réglementaire.",
        "LES FAITS : tu n'affirmes rien sur les pièces — transmises, retournées, en attente — qui ne vienne de la liste CHIFFRES. Pour dire qu'aucune pièce n'a été retournée, il faut que le chiffre des pièces retournées dans le mois y vaille 0.",
        'FORME : tu réponds UNIQUEMENT par un objet JSON, sans commentaire, de la forme {"sections":[{"kicker":"…","corps":"…"}]}. Entre trois et cinq sections. Chaque « kicker » est un intitulé de deux à cinq mots (situation, pièces, TVA, échéances, suite…). Chaque « corps » est un paragraphe de trois à six phrases.',
      ].join("\n"),
    },
    {
      role: "user",
      content: [
        `Réunion du ${input.jour}. Point d'étape comptable, cumul au ${input.arrete}.`,
        input.presents ? `Présents : ${input.presents}.` : "Présents : non renseignés.",
        "",
        "CHIFFRES (seule source, à recopier tels quels) :",
        input.chiffres.length > 0
          ? input.chiffres
          : "(aucun chiffre : rien n'est comptabilisé sur la période — dis-le, sans en inventer)",
      ].join("\n"),
    },
  ];
}

/**
 * Un appel au modèle de rédaction, avec un seul réessai. `noter` reçoit CHAQUE
 * tentative, réussie ou non : chacune a coûté, chacune se journalise.
 */
async function demander(
  apiKey: string,
  messages: DeepSeekMessage[],
  noter: (resultat: DeepSeekResult | null, erreur?: unknown, usage?: Usage) => Promise<void>,
): Promise<string> {
  let derniere: unknown = null;
  for (let essai = 0; essai < 2; essai += 1) {
    let usage: Usage | undefined;
    try {
      const r = await callDeepSeek({
        apiKey,
        surUsage: (u) => (usage = u),
        role: "chat",
        temperature: 0.4,
        messages,
        signal: AbortSignal.timeout(DELAI_REDACTION_MS),
      });
      await noter(r);
      return r.answer;
    } catch (e) {
      await noter(null, e, usage);
      derniere = e;
      const reessayable = e instanceof DeepSeekError ? e.retryable : true;
      if (!reessayable || essai === 1) break;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  throw derniere instanceof Error ? derniere : new Error("malica.indisponible");
}

/* ------------------------------------------------------------ l'ensemble */

export async function redigerLePv(
  api: AppelApi,
  input: { pvId: string; locale: Locale },
): Promise<ResultatRedaction> {
  const pv = await api.rpc<PvReunion | null>("collab", "pvOuvrir", [input.pvId]);
  if (!pv) return { ok: false, raison: "introuvable", pv: null };
  if (pv.statut === "envoye") return { ok: false, raison: "envoye", pv };
  if (!pv.clientTenantId) return { ok: false, raison: "sans_client", pv };

  const [clients, reglages, cabinets] = await Promise.all([
    api.rpc<ClientSummary[]>("supervision", "listClients", [pv.cabinetTenantId]),
    api.rpc<ReglagesCabinet>("parametrage", "reglagesCabinet", [pv.cabinetTenantId]),
    api.rpc<Array<{ id: string; name: string }>>("supervision", "listMyCabinets", []),
  ]);
  const client = clients.find((c) => c.tenantId === pv.clientTenantId);
  if (!client) return { ok: false, raison: "sans_client", pv };
  const cabinet = cabinets.find((c) => c.id === pv.cabinetTenantId)?.name ?? "";

  // Les chiffres d'abord, et ils sont enregistrés quoi qu'il arrive au texte :
  // ils viennent des moteurs, ils ne dépendent pas du modèle.
  const chiffres = await rassemblerLesChiffres(api, pv.cabinetTenantId, client, pv.at);
  const ton = reglages.ton;

  const apiKey = process.env["DEEPSEEK_API_KEY"];
  // Rien ne part pour ce client, ou pour la comptabilité qui rédige : le PV garde ses chiffres et
  // s'écrit à la main, comme sans modèle.
  const ferme = (await dossiersFermes(api, [pv.cabinetTenantId, pv.clientTenantId])).size > 0;
  if (!apiKey || ferme) {
    const sansTexte = await api.rpc<PvReunion>("collab", "pvEnregistrer", [
      { id: pv.id, chiffres, ton, sections: [], redigeParMalica: false },
    ]);
    return { ok: false, raison: ferme ? "envoi_ferme" : "indisponible", pv: sansTexte };
  }

  // Avant tout appel payant : la base dit si le plafond du mois le permet pour le
  // cabinet. Un refus sort en 400 avec sa phrase ; rien n'est appelé. Les
  // chiffres, eux, sont déjà calculés mais pas rangés : le PV reste à rédiger.
  await api.rpc("conseil", "exigerBudget", [pv.cabinetTenantId]);

  const faits = chiffresEnFaits(chiffres, input.locale);
  const messages = consigne({
    locale: input.locale,
    ton,
    cabinet,
    client: client.name,
    jour: pv.at,
    arrete: arreteDuCumul(pv.at.slice(0, 7), pv.at),
    presents: pv.participants,
    chiffres: faitsEnTexte(faits),
  });

  let sections: Array<{ kicker: string; corps: string }> | null = null;
  let raison: RaisonDEchec = "refuse";
  for (let tentative = 0; tentative < TENTATIVES; tentative += 1) {
    let reponse: string;
    try {
      reponse = await demander(apiKey, messages, (resultat, erreur, usage) =>
        journaliserUnAppel(api, {
          tenantId: pv.cabinetTenantId,
          agent: "malica.pv",
          role: "chat",
          resultat,
          erreur,
          usage,
        }),
      );
    } catch {
      raison = "indisponible";
      break;
    }
    const lues = lireSections(reponse);
    if (!lues) {
      messages.push(
        { role: "assistant", content: reponse },
        {
          role: "user",
          content:
            "Ta réponse n'est pas l'objet JSON attendu. Réponds uniquement par {\"sections\":[…]}, entre trois et cinq sections.",
        },
      );
      continue;
    }
    const etrangers = nombresEtrangers(texteDesSections(lues), faits);
    if (etrangers.length === 0) {
      sections = misEnForme(lues, chiffres, input.locale);
      break;
    }
    messages.push(
      { role: "assistant", content: reponse },
      {
        role: "user",
        content:
          `Ton texte contient des nombres qui ne figurent pas dans la liste CHIFFRES : ${etrangers.join(", ")}. ` +
          "Retire-les ou remplace-les par des mots. Aucun calcul, aucun pourcentage, aucune somme. Réponds à nouveau par l'objet JSON complet.",
      },
    );
  }

  const enregistre = await api.rpc<PvReunion>("collab", "pvEnregistrer", [
    sections
      ? { id: pv.id, chiffres, ton, sections, redigeParMalica: true }
      : { id: pv.id, chiffres, ton, sections: [], redigeParMalica: false },
  ]);
  return sections ? { ok: true, pv: enregistre } : { ok: false, raison, pv: enregistre };
}
