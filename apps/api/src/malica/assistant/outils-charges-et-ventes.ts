/**
 * Trois lectures que des écrans font déjà et que « Parler à Malica » ne faisait pas : les charges
 * par famille (« Vos charges »), les ventes par client, et, pour une comptabilité, les échéances de
 * tous ses clients à la fois.
 *
 * Mêmes règles que `outils-du-dossier.ts` : lecture seule, sous l'identité de la personne (R6) ;
 * chaque somme sort du Socle (R3), dans la devise du dossier ; ce qui est écarté se dit.
 */
import { z } from "zod";

import { achatsParFournisseur } from "@malica/socle/engines/achats/par-fournisseur";
import { computeChargesByFamille } from "@malica/socle/engines/charges/familles";
import { avecLesNaturesLibres } from "@malica/socle/engines/charges/natures-libres";
import { moisGlissants } from "@malica/socle/exercice";
import { texte as message } from "@malica/socle/conseil";
import { attendUnGeste, estEnRetard } from "@malica/socle/engines/tva/declaree";
import type {
  Echeance,
  PieceArticle,
  ReglementDUneFacture,
} from "@malica/socle/ports/repositories";

import { LIBELLE_A_REVOIR, moisEnClair } from "./blocs.ts";
import {
  SANS_REFERENTIEL,
  consigne,
  erreur,
  perimetreDesPieces,
  plat,
  referentielDe,
  regardDe,
  sourceDeListe,
} from "./outils-commun.ts";
import {
  FACTURES_EXAMINEES,
  Mois,
  Mot,
  clientsOuvertsALIA,
  mandatEnVigueur,
  mois,
  totalDeLEcran,
} from "./outils-du-dossier.ts";
import type {
  ContexteDesOutils,
  DefinitionDOutil,
  PieceDeLaListe,
  ResultatDOutil,
} from "./outils.ts";

export const DEFINITIONS_CHARGES_ET_VENTES: readonly DefinitionDOutil[] = [
  {
    name: "charges_par_famille",
    description:
      "Rend les charges de la société par famille (loyer, énergie, télécom, honoraires…), hors taxes, sur un mois ou " +
      "plusieurs mois de suite (12 au plus) : total, part de chaque famille, total de chaque mois. À utiliser pour " +
      "« combien je dépense en électricité », « quelles sont mes plus grosses charges », « mes charges ont-elles " +
      "augmenté ». Avec `famille`, le détail des articles de cette famille. Ce sont les achats qui comptent dans " +
      "l'écran « Vos charges », hors taxes : pour les achats TTC par fournisseur, prends achats_par_fournisseur.",
    input_schema: {
      type: "object",
      properties: {
        du: mois("Le premier mois, AAAA-MM. Ce mois-ci par défaut."),
        au: mois("Le dernier mois, AAAA-MM. Le même que `du` par défaut."),
        famille: {
          type: "string",
          description: "Un mot du nom de la famille, ou de ce qui a été acheté. Facultatif.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "ventes_par_client",
    description:
      "Rend les factures de vente lues, regroupées par client, du plus gros au plus petit, TTC, dans la devise du " +
      "dossier. À utiliser pour « qui sont mes meilleurs clients », « combien j'ai vendu à X », « mes ventes de " +
      "mars par client ». Pour ce que les clients doivent encore, prends reglements_et_impayes.",
    input_schema: {
      type: "object",
      properties: {
        du: mois("Le premier mois des factures, AAAA-MM. Toutes dates par défaut."),
        au: mois("Le dernier mois, AAAA-MM. Facultatif."),
        client_facture: {
          type: "string",
          description: "Un mot du nom du client facturé par la société. Facultatif.",
        },
      },
      additionalProperties: false,
    },
  },
];

export const ECHEANCES_DES_CLIENTS: DefinitionDOutil = {
  name: "echeances_des_clients",
  description:
    "Rend les échéances fiscales et sociales de TOUS les clients suivis à la fois : celles en retard, celles des " +
    "prochains jours et les déclarations déposées à revoir, avec le nom du client. À utiliser pour « quelles déclarations je dois déposer cette semaine », " +
    "« quels clients sont en retard ». Pour le calendrier d'UN client, prends echeances_fiscales avec `client`.",
  input_schema: {
    type: "object",
    properties: {
      jours: {
        type: "integer",
        minimum: 1,
        maximum: 90,
        description: "Combien de jours regarder devant, 30 par défaut.",
      },
    },
    additionalProperties: false,
  },
};

/* ------------------------------------------------------ les charges par famille -- */

const MOIS_DE_CHARGES = 12;
const ARTICLES_DETAILLES = 25;
/** Une étiquette de période pour le moteur, quand la période demandée compte plusieurs mois. */
const TOUTE_LA_PERIODE = "periode";

interface FamilleDeCharges {
  code: string;
  label: string;
  isFallback: boolean;
  ordinal: number;
}

async function chargesParFamille(ctx: ContexteDesOutils, brut: unknown): Promise<ResultatDOutil> {
  const lu = z
    .object({ du: Mois.optional(), au: Mois.optional(), famille: Mot.optional() })
    .safeParse(brut);
  if (!lu.success) return erreur("du et au s'écrivent AAAA-MM ; famille est un mot.");
  const du = lu.data.du ?? lu.data.au ?? ctx.aujourdhui.slice(0, 7);
  const au = lu.data.au ?? du;
  if (du > au) return erreur("Le premier mois est après le dernier.");
  const periode = moisGlissants(au, MOIS_DE_CHARGES).filter((m) => m >= du);
  if (periode[0] !== du)
    return erreur(`La période demandée est trop longue : ${MOIS_DE_CHARGES} mois au plus.`);
  const [ref, regard] = await Promise.all([referentielDe(ctx), regardDe(ctx)]);
  if (!ref) return erreur(SANS_REFERENTIEL);
  const [lus, duPack, sansDate, sansCours] = await Promise.all([
    ctx.api.rpc<PieceArticle[]>("charges", "articles", [ctx.tenantId, du, au]),
    ctx.api.rpc<FamilleDeCharges[]>("charges", "familles", [ref.packId, ctx.locale]),
    ctx.api.rpc<{ pieces: number }>("charges", "enAttenteDeDate", [ctx.tenantId]),
    ctx.api.rpc<{ pieces: number; devises: string[] }>("charges", "enAttenteDeCours", [
      ctx.tenantId,
    ]),
  ]);
  const { articles, familles } = avecLesNaturesLibres(lus, duPack);
  const somme = (retenus: readonly PieceArticle[]) =>
    computeChargesByFamille({
      articles: retenus.map((a) => ({ ...a, period: TOUTE_LA_PERIODE })),
      familles,
      period: TOUTE_LA_PERIODE,
      baselinePeriods: [],
      threshold: null,
      decimals: ref.params.moneyDecimals,
    });
  const nomDe = new Map(familles.map((f) => [f.code, f.label]));
  const mot = plat(lu.data.famille);
  // Au début d'un mot : « eau » n'est pas dans « bureau ».
  const porte = (texte: string | undefined) =>
    ` ${plat(texte).replace(/[^\p{L}\p{N}]+/gu, " ")}`.includes(` ${mot}`);
  // Une famille d'abord, par son nom ; à défaut, ce qui a été acheté.
  const deLaFamille = articles.filter((a) => porte(nomDe.get(a.familleCode)));
  const choisis = !mot
    ? articles
    : deLaFamille.length > 0
      ? deLaFamille
      : articles.filter((a) => porte(a.designation));
  const rendu = somme(choisis);
  // Dit seulement quand c'est vrai : un montant du total y entre en moins.
  const avoirRetranche = choisis.some((a) => a.totalHt?.startsWith("-"));
  const pourCent = (part: string) =>
    new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 }).format(Number(part) * 100);
  const enClair =
    moisEnClair(du, ctx.locale) + (au === du ? "" : ` à ${moisEnClair(au, ctx.locale)}`);
  const parPiece = [...choisis].sort((a, b) =>
    (b.documentDate ?? b.period).localeCompare(a.documentDate ?? a.period),
  );
  return {
    ok: true,
    sources: [
      sourceDeListe(
        ctx,
        `malica:charges:${du}:${au}${mot ? `:${mot}` : ""}`,
        "pme.assistant.source.charges",
        [
          `Charges de ${enClair} (${du} à ${au})${mot ? `, « ${lu.data.famille} »` : ""}, sommées par le moteur de Malica, en ${ctx.organisation.currency} HORS TAXES. ${avoirRetranche ? "Avoirs déjà retranchés ; ventes" : "Ventes"} et pièces en double exclues.`,
          perimetreDesPieces(regard),
          mot !== "" &&
            deLaFamille.length === 0 &&
            (choisis.length > 0
              ? "Aucune famille ne porte ce nom : ce sont les seuls articles dont le libellé le contient, donc un total PARTIEL. "
              : "Aucune famille ni aucun article ne porte ce nom. ") +
              `Familles de la période : ${somme(articles)
                .familles.map((f) => f.label)
                .join(
                  ", ",
                )}.\n${consigne("si l'une d'elles répond à la question, rappelle l'outil avec son nom.")}`,
          choisis.length === 0
            ? "Aucune charge ne correspond : ne donne aucun montant."
            : `Total : ${ref.ecrire(rendu.total)}, ${choisis.length} article${choisis.length > 1 ? "s" : ""}.`,
          ...rendu.familles.map(
            (f) =>
              `- ${f.label} : ${ref.ecrire(f.total)}${mot ? "" : `, soit ${pourCent(f.share)} % des charges`} (${f.articles} article${f.articles > 1 ? "s" : ""})`,
          ),
          periode.length > 1 && choisis.length > 0 && "Total de chaque mois :",
          ...(periode.length > 1 && choisis.length > 0
            ? periode.map((m) => {
                const duMois = choisis.filter((a) => a.period === m);
                return `- ${m} : ${duMois.length === 0 ? "aucune charge lue" : ref.ecrire(somme(duMois).total)}`;
              })
            : []),
          mot !== "" && choisis.length > 0 && "Articles, du plus récent au plus ancien :",
          ...(mot
            ? parPiece
                .slice(0, ARTICLES_DETAILLES)
                .map(
                  (a) =>
                    `- ${a.documentDate ?? a.period}, ${a.designation || "sans libellé"} : ${ref.ecrire(somme([a]).total)}`,
                )
            : []),
          mot !== "" &&
            parPiece.length > ARTICLES_DETAILLES &&
            `Articles non détaillés, comptés dans le total : ${parPiece.length - ARTICLES_DETAILLES}.`,
          sansDate.pieces > 0 &&
            `Pièces sans date lue, dans aucun mois ni aucun total : ${sansDate.pieces}.`,
          sansCours.pieces > 0 &&
            `Pièces en ${sansCours.devises.join(", ")} sans cours de change, dans aucun total : ${sansCours.pieces}.`,
        ],
      ),
    ],
  };
}

/* -------------------------------------------------------- les ventes par client -- */

const CLIENTS_CLASSES = 30;
/** Une vente sans client lu reste une vente : elle compte, sous ce nom. */
const SANS_CLIENT = "Client non lu";

async function ventesParClient(ctx: ContexteDesOutils, brut: unknown): Promise<ResultatDOutil> {
  const lu = z
    .object({ du: Mois.optional(), au: Mois.optional(), client_facture: Mot.optional() })
    .safeParse(brut);
  if (!lu.success) return erreur("du et au s'écrivent AAAA-MM ; client_facture est un mot du nom.");
  const { du, client_facture: client } = lu.data;
  const au = lu.data.au ?? du;
  if (du && au && du > au) return erreur("Le premier mois est après le dernier.");
  const [ref, regard, pieces] = await Promise.all([
    referentielDe(ctx),
    regardDe(ctx),
    ctx.api.rpc<PieceDeLaListe[]>("capture", "listAvecLecture", [ctx.tenantId]),
  ]);
  if (!ref) return erreur(SANS_REFERENTIEL);
  const ventes = pieces
    .filter((p) => p.vis !== "personnel" && !p.accompagne && p.kind === "facture_vente")
    .sort((a, b) => (b.dateDocument ?? b.createdAt).localeCompare(a.dateDocument ?? a.createdAt));
  const bornee = du !== undefined || au !== undefined;
  const sansDate = bornee ? ventes.filter((p) => !p.dateDocument).length : 0;
  const deLaPeriode = bornee
    ? ventes.filter((p) => {
        const m = p.dateDocument?.slice(0, 7);
        return m !== undefined && (!du || m >= du) && (!au || m <= au);
      })
    : ventes;
  const examinees = deLaPeriode.slice(0, FACTURES_EXAMINEES);
  const regles = new Map(
    (
      await ctx.api.rpc<ReglementDUneFacture[]>("capture", "reglementsDesFactures", [
        ctx.tenantId,
        examinees.map((p) => p.id),
      ])
    ).map((r) => [r.pieceId, r]),
  );
  const mot = plat(client);
  const connues = examinees
    .flatMap((p) => {
      const r = regles.get(p.id);
      return r ? [{ p, r }] : [];
    })
    .filter((x) => !mot || plat(x.r.client).includes(mot));
  const classement = achatsParFournisseur(
    connues.map(({ p, r }) => ({
      emetteur: r.client ?? SANS_CLIENT,
      kind: p.kind,
      total: totalDeLEcran(p, r),
      devise: r.devise,
      avoir: r.avoir,
      doublon: r.doublon,
    })),
    ctx.organisation.currency,
    ref.params.moneyDecimals,
    "facture_vente",
  );
  const e = classement.ecartees;
  const periode = !bornee
    ? "toutes dates"
    : `factures datées${du ? ` de ${moisEnClair(du, ctx.locale)} (${du})` : ""}${au && au !== du ? ` à ${moisEnClair(au, ctx.locale)} (${au})` : ""}`;
  return {
    ok: true,
    sources: [
      sourceDeListe(
        ctx,
        `malica:ventes:${du ?? ""}:${au ?? ""}${mot ? `:${mot}` : ""}`,
        "pme.assistant.source.ventes",
        [
          `Ventes par client, ${periode}${client ? `, client « ${client} »` : ""}, sommées par le moteur de Malica, en ${ctx.organisation.currency} TTC, retenue à la source comprise.`,
          "Ce sont les totaux des factures de vente lues, pas un chiffre d'affaires comptable.",
          perimetreDesPieces(regard),
          classement.pieces === 0
            ? "Aucune facture de vente lue n'entre dans ce classement : ne donne aucun montant."
            : `Factures comptées : ${classement.pieces}. Clients : ${classement.lignes.filter((l) => l.fournisseur !== SANS_CLIENT).length}. Total : ${ref.ecrire(classement.total)}.`,
          ...classement.lignes
            .slice(0, CLIENTS_CLASSES)
            .map(
              (l, i) =>
                `- ${i + 1}. ${l.fournisseur} : ${ref.ecrire(l.total)} (${l.pieces} facture${l.pieces > 1 ? "s" : ""})`,
            ),
          classement.lignes.length > CLIENTS_CLASSES &&
            `Clients non détaillés, comptés dans le total : ${classement.lignes.length - CLIENTS_CLASSES}.`,
          e.avoirs > 0 && `Avoirs, ni comptés ni retranchés ici : ${e.avoirs}.`,
          e.doublons > 0 && `Pièces en double, non comptées : ${e.doublons}.`,
          e.sansTotal > 0 && `Factures sans total lisible, non comptées : ${e.sansTotal}.`,
          e.autreDevise > 0 &&
            `Factures dans une autre devise que ${ctx.organisation.currency}, non comptées : ${e.autreDevise}.`,
          sansDate > 0 && `Factures sans date lue, hors de cette période : ${sansDate}.`,
          deLaPeriode.length > examinees.length &&
            `Factures plus anciennes, non examinées : ${deLaPeriode.length - examinees.length}. Demande une période plus courte.`,
        ],
      ),
    ],
  };
}

/* ------------------------------------------------- les échéances de tous les clients -- */

const JOURS_DEVANT = 30;
const ECHEANCES_DITES = 40;

type EcheanceDUnClient = Pick<
  Echeance,
  "tenantId" | "label" | "period" | "dueDate" | "enRetardApres" | "status" | "tvaARevoir"
>;

async function echeancesDesClients(ctx: ContexteDesOutils, brut: unknown): Promise<ResultatDOutil> {
  const lu = z.object({ jours: z.number().int().min(1).max(90).optional() }).safeParse(brut);
  if (!lu.success) return erreur("jours est un nombre entier de 1 à 90.");
  const jours = lu.data.jours ?? JOURS_DEVANT;
  const { ouverts, fermes } = await clientsOuvertsALIA(ctx);
  const clients = ouverts.filter((c) => mandatEnVigueur(c, ctx.aujourdhui));
  const noms = new Map(clients.map((c) => [c.tenantId, c.name]));
  const toutes =
    clients.length === 0
      ? []
      : await ctx.api.rpc<EcheanceDUnClient[]>("collab", "echeances", [
          [...noms.keys()],
          ctx.locale,
        ]);
  const aFaire = toutes
    .filter((e) => attendUnGeste(e) && noms.has(e.tenantId))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const fin = new Date(Date.parse(ctx.aujourdhui) + jours * 86_400_000).toISOString().slice(0, 10);
  // Déposée mais à revoir : elle reste à faire, sans être en retard.
  const aRevoir = aFaire.filter((e) => e.status === "fait");
  const aDeposer = aFaire.filter((e) => e.status !== "fait");
  const enRetard = aDeposer.filter((e) => estEnRetard(e, ctx.aujourdhui));
  const proches = aDeposer.filter((e) => !estEnRetard(e, ctx.aujourdhui) && e.dueDate <= fin);
  const ligne = (e: EcheanceDUnClient) =>
    `- ${noms.get(e.tenantId)} : ${e.label}${e.period ? ` (période ${e.period})` : ""}, date limite ${e.dueDate}` +
    (e.tvaARevoir ? ` : « ${message(ctx.locale, LIBELLE_A_REVOIR[e.tvaARevoir])} »` : "");
  const sansCalendrier = clients.filter((c) => !toutes.some((e) => e.tenantId === c.tenantId));
  // Les retards les plus récents d'abord : ce sont ceux qui se rattrapent.
  const retardsDits = [...enRetard].reverse().slice(0, ECHEANCES_DITES);
  const revuesDites = [...aRevoir].reverse().slice(0, ECHEANCES_DITES);
  return {
    ok: true,
    sources: [
      sourceDeListe(
        ctx,
        `malica:echeances-des-clients:${jours}`,
        "pme.assistant.source.echeancesDesClients",
        [
          `Aujourd'hui : ${ctx.aujourdhui}. Clients regardés, mandat en vigueur : ${clients.length}.`,
          `En retard : ${enRetard.length}, chez ${new Set(enRetard.map((e) => e.tenantId)).size} client(s). À déposer d'ici le ${fin} (${jours} jours) : ${proches.length}.`,
          "« En retard » veut dire que personne n'a marqué l'échéance comme faite dans Malica : elle a pu être déposée ailleurs.",
          proches.length > 0 && "À déposer :",
          ...proches.slice(0, ECHEANCES_DITES).map(ligne),
          proches.length > ECHEANCES_DITES &&
            `Autres échéances proches, non détaillées : ${proches.length - ECHEANCES_DITES}.`,
          retardsDits.length > 0 && "En retard, les plus récentes d'abord :",
          ...retardsDits.map(ligne),
          enRetard.length > ECHEANCES_DITES &&
            `Autres retards, non détaillés : ${enRetard.length - ECHEANCES_DITES}.`,
          aRevoir.length > 0 &&
            `Déjà déposées, à revoir : ${aRevoir.length}, chez ${new Set(aRevoir.map((e) => e.tenantId)).size} client(s). Ce ne sont pas des retards.`,
          ...revuesDites.map(ligne),
          aRevoir.length > ECHEANCES_DITES &&
            `Autres déclarations à revoir, non détaillées : ${aRevoir.length - ECHEANCES_DITES}.`,
          sansCalendrier.length > 0 &&
            `Clients sans aucune échéance au calendrier (${sansCalendrier.length}), ce qui ne veut pas dire qu'ils n'ont rien à déposer : ${sansCalendrier
              .slice(0, 20)
              .map((c) => c.name)
              .join(", ")}${sansCalendrier.length > 20 ? "…" : ""}.`,
          fermes.length > 0 &&
            `Clients dont le réglage interdit l'envoi à l'IA, non regardés : ${fermes.length}.`,
        ],
      ),
    ].map((s) => ({ ...s, clients: [...noms.keys()] })),
  };
}

export const EXECUTANTS_CHARGES_ET_VENTES: Record<
  string,
  (ctx: ContexteDesOutils, entree: unknown) => Promise<ResultatDOutil>
> = {
  charges_par_famille: chargesParFamille,
  ventes_par_client: ventesParClient,
  echeances_des_clients: echeancesDesClients,
};
