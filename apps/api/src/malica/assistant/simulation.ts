/**
 * La simulation : une réponse chiffrée dont la personne change les valeurs.
 *
 * Le modèle écrit les formules et nomme ce qu'elles veulent dire ; il n'en écrit aucun résultat, et
 * chacun de ses nombres vient de la personne ou d'un outil de ce tour (`nombresEtrangers`). Le moteur
 * du Socle calcule, ici, à la première réponse comme à chaque valeur changée ensuite (R3).
 */
import { z } from "zod";

import { evaluerLeCalcul } from "@malica/socle/calcul";
import { texte as message } from "@malica/socle/conseil";
import type { BlocDeSimulation } from "@malica/socle/ports/assistant";

import { montant } from "./blocs.ts";
import { erreur, referentielDe, SANS_REFERENTIEL } from "./outils-commun.ts";
import { nombresEtrangers, type ContexteDesOutils, type ResultatDOutil } from "./outils.ts";

/** Au-delà, ce n'est plus un essai : c'est un tableur. */
const VARIABLES_MAX = 3;
const CAS_MAX = 4;
const PARTS_MAX = 4;

/** Un libellé ne porte aucun chiffre : il échapperait au calcul, et mentirait dès qu'une valeur change. */
const Libelle = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^\P{N}+$/u);
const Formule = z.string().trim().min(1).max(300);
const Nom = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,29}$/)
  .refine((nom) => !["min", "max", "si"].includes(nom));
const Valeur = z.string().regex(/^\d{1,15}(\.\d{1,6})?$/);

const Somme = z.object({ libelle: Libelle, formule: Formule });
const Demande = z.object({
  titre: Libelle,
  variables: z
    .array(z.object({ id: Nom, libelle: Libelle, taux: z.boolean().optional(), valeur: Valeur }))
    .min(1)
    .max(VARIABLES_MAX),
  cas: z
    .array(
      z.object({
        libelle: Libelle,
        parts: z.array(Somme).min(1).max(PARTS_MAX),
        total: Somme.optional(),
      }),
    )
    .min(1)
    .max(CAS_MAX),
});

const Texte = z.string().max(300);
const SommeRendue = Somme.extend({ valeur: Texte });

/** Ce que l'écran renvoie pour refaire le calcul : le bloc qu'il montre, et les valeurs écrites. */
export const SimulationARefaire = z.object({
  simulation: z.object({
    type: z.literal("simulation"),
    titre: Libelle,
    periode: Texte.nullable(),
    perimetre: Texte.nullable(),
    source: Texte,
    unite: z.string().max(10).nullable(),
    decimales: z.number().int().min(0).max(6),
    variables: z
      .array(
        z.object({
          id: Nom,
          libelle: Libelle,
          unite: z.string().max(10).nullable(),
          valeur: Valeur,
        }),
      )
      .min(1)
      .max(VARIABLES_MAX),
    cas: z
      .array(
        z.object({
          libelle: Libelle,
          parts: z
            .array(SommeRendue.extend({ part: z.number() }))
            .min(1)
            .max(PARTS_MAX),
          total: SommeRendue.nullable(),
        }),
      )
      .min(1)
      .max(CAS_MAX),
  }),
  valeurs: z.record(Nom, Valeur),
  locale: z.enum(["fr", "en", "ar"]),
});

/** Les mêmes formules, aux valeurs données. Lève comme le moteur : `calcul.*`. */
export function refaireLaSimulation(
  s: Omit<BlocDeSimulation, "feuille">,
  valeurs: Readonly<Record<string, string>>,
  langue: string,
): BlocDeSimulation {
  const variables = s.variables.map((v) => ({ ...v, valeur: valeurs[v.id] ?? v.valeur }));
  const connues = Object.fromEntries(variables.map((v) => [v.id, v.valeur]));
  const calculer = (formule: string) => evaluerLeCalcul(formule, s.decimales, connues).valeur;
  const brutes: Array<{ cas: string; libelle: string; valeur: string }> = [];
  const somme = <T extends { libelle: string; formule: string }>(cas: string, x: T) => {
    const valeur = calculer(x.formule);
    brutes.push({ cas, libelle: x.libelle, valeur });
    return { ...x, valeur: montant(valeur, s.decimales, langue), nombre: Number(valeur) };
  };
  const cas = s.cas.map((c) => {
    const parts = c.parts.map((p) => somme(c.libelle, p));
    const entier = parts.reduce((n, p) => n + Math.max(0, p.nombre), 0);
    const total = c.total ? somme(c.libelle, c.total) : null;
    return {
      libelle: c.libelle,
      parts: parts.map(({ nombre, ...p }) => ({
        ...p,
        part: entier === 0 ? 0 : Math.round((Math.max(0, nombre) / entier) * 1000) / 1000,
      })),
      total: total && { libelle: total.libelle, formule: total.formule, valeur: total.valeur },
    };
  });
  return {
    ...s,
    variables,
    cas,
    feuille: {
      entete: [
        message(langue, "pme.bloc.simulation.cas"),
        message(langue, "pme.bloc.feuille.libelle"),
        `${message(langue, "pme.bloc.feuille.montant")}${s.unite ? ` (${s.unite})` : ""}`,
      ],
      lignes: [
        // Ce qui a été simulé part avec le résultat : un classeur se lit sans la conversation.
        ...variables.map((v) => [
          { texte: message(langue, "pme.bloc.simulation.valeurs") },
          { texte: v.libelle },
          v.unite === s.unite ? { montant: v.valeur } : { texte: `${v.valeur} ${v.unite ?? ""}` },
        ]),
        ...brutes.map((b) => [{ texte: b.cas }, { texte: b.libelle }, { montant: b.valeur }]),
      ],
    },
  };
}

/** L'outil : la première version de la simulation, et ses résultats remis au modèle comme une source. */
export async function simuler(ctx: ContexteDesOutils, brut: unknown): Promise<ResultatDOutil> {
  const lue = Demande.safeParse(brut);
  if (!lue.success)
    return erreur(
      "Simulation mal formée. Vérifie les noms (minuscules, sans accent), les valeurs (« 10000 », « 7.5 ») " +
        "et les libellés, qui ne portent aucun chiffre.",
    );
  const demande = lue.data;
  const ref = await referentielDe(ctx);
  if (!ref) return erreur(SANS_REFERENTIEL);
  const devise = ctx.organisation.currency;
  const zero = Object.fromEntries(demande.variables.map((v) => [v.id, v.valeur]));
  let bloc: BlocDeSimulation;
  let operandes: string[];
  try {
    const formules = demande.cas.flatMap((c) =>
      [...c.parts, ...(c.total ? [c.total] : [])].map((x) => x.formule),
    );
    operandes = [...demande.variables.map((v) => v.valeur), ...formules].flatMap(
      (x) => evaluerLeCalcul(x, 6, zero).operandes,
    );
    bloc = refaireLaSimulation(
      {
        type: "simulation",
        titre: demande.titre,
        periode: null,
        perimetre: null,
        source: message(ctx.locale, "pme.bloc.simulation.source"),
        unite: devise,
        decimales: ref.decimales(devise),
        variables: demande.variables.map(({ taux, ...v }) => ({
          ...v,
          unite: taux ? "%" : devise,
        })),
        cas: demande.cas.map((c) => ({
          libelle: c.libelle,
          parts: c.parts.map((p) => ({ ...p, valeur: "", part: 0 })),
          total: c.total ? { ...c.total, valeur: "" } : null,
        })),
      },
      {},
      ctx.locale,
    );
  } catch {
    return erreur(
      "Une formule est illisible ou divise par zéro. Écris des nombres, les noms des variables, + - * / ( ) %, " +
        "et min(a ; b), max(a ; b) ou si(a >= b ; alors ; sinon).",
    );
  }
  const refus = nombresEtrangers(ctx, operandes);
  if (refus) return refus;
  const cle = `malica:simulation:${demande.cas.map((c) => c.parts.map((p) => p.formule).join("|")).join("||")}`;
  return {
    ok: true,
    sources: [
      {
        cle,
        genre: "calcul",
        titre: message(ctx.locale, "pme.assistant.source.calcul"),
        objetId: null,
        texte: bloc.cas
          .map((c) =>
            [
              `${c.libelle} :`,
              ...[...c.parts, ...(c.total ? [c.total] : [])].map(
                (x) => `- ${x.libelle} : ${x.valeur} ${devise}`,
              ),
            ].join("\n"),
          )
          .join("\n"),
        extrait: bloc.cas
          .map(
            (c) => `${c.libelle} : ${c.parts.map((p) => `${p.libelle} ${p.valeur}`).join(" ; ")}`,
          )
          .join("\n"),
      },
    ],
    visuels: [{ cle, bloc }],
  };
}
