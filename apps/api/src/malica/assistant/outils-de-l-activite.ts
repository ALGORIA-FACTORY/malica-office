/**
 * L'activité dans « Parler à Malica » : la reconnaître dans les mots de la carte fiscale ou de la
 * personne, puis lire les règles de droit qui la suivent.
 *
 * Deux lectures. Le modèle choisit une classe parmi celles que la nomenclature propose, le moteur
 * décide des règles (R3). Le lien entre les mots et la classe s'écrit après la réponse, par l'agent,
 * et la base vérifie elle-même que ces mots ont été écrits (`activite_du_dossier_relever`).
 */
import { z } from "zod";

import { evaluerLeCalcul } from "@malica/socle/calcul";
import { texte as message } from "@malica/socle/conseil";

import type {
  ActiviteDuDossier,
  ActiviteProposee,
  DroitDeLActivite,
  RegleDite,
} from "../../depots/activites.ts";
import type { SourceConnue } from "./garde.ts";
import { consigne, erreur, sansDonneePersonnelle } from "./outils-commun.ts";
import type { ContexteDesOutils, DefinitionDOutil, ResultatDOutil } from "./outils.ts";

const Jour = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/);

export const DEFINITIONS_DE_L_ACTIVITE: readonly DefinitionDOutil[] = [
  {
    name: "activite_de_la_societe",
    description:
      "Rend ce que Malica sait de l'activité de la société (les mots de sa carte fiscale, ce qui en a été dit dans une " +
      "discussion) et les classes de la nomenclature officielle qui peuvent y correspondre. À utiliser avant " +
      "`regles_de_l_activite`, dès qu'une réponse dépend du secteur ou de l'activité. `mots` : l'activité telle que la " +
      "personne vient de la dire ; absent, l'outil part de la carte fiscale.",
    input_schema: {
      type: "object",
      properties: {
        mots: {
          type: "string",
          description: "L'activité, en français ou en arabe, recopiée du message de la personne.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "regles_de_l_activite",
    description:
      "Rend les règles fiscales et sociales tunisiennes qui dépendent de l'activité, avec leur taux daté et leur article : " +
      "impôt sur les sociétés, avantages des entreprises nouvelles, développement régional (déduction, prime, charges " +
      "sociales), TFP, FOPROLOS, TCL, FODEC, droit de consommation, TVA des services et de l'export, régime " +
      "forfaitaire, accidents du travail. À utiliser pour « à quels avantages ai-je droit », « quelles sont mes obligations », « quel " +
      "taux pour mon activité ». Une règle est retenue, ou en attente d'un fait à demander. `faits` : seulement ce que la " +
      "personne ou le dossier établit, sous les noms que l'outil a rendus.",
    input_schema: {
      type: "object",
      properties: {
        activite: {
          type: "string",
          description: "Le code de la classe, rendu par activite_de_la_societe.",
        },
        date_effet: {
          type: "string",
          pattern: "^\\d{4}-\\d{2}-\\d{2}$",
          description: "Le jour de l'opération. Absent : aujourd'hui.",
        },
        faits: {
          type: "object",
          additionalProperties: { type: "string" },
          description: "oui, non, un nombre ou une date AAAA-MM-JJ, par nom de fait.",
        },
        delegation: {
          type: "string",
          description:
            "La délégation où l'investissement est réalisé, en lettres latines, si la personne ou le dossier la dit.",
        },
        origine: {
          type: "string",
          enum: ["carte", "discussion", "hypothese"],
          description:
            "D'où vient l'activité : la carte fiscale, ce que la personne dit de SA société, ou un exemple qui n'est pas elle.",
        },
        mots: {
          type: "string",
          description:
            "Si l'origine est discussion : les mots exacts de la personne, recopiés, qui disent l'activité.",
        },
      },
      required: ["activite", "origine"],
      additionalProperties: false,
    },
  },
];

const classe = (a: ActiviteProposee): string =>
  [
    `${a.code} ${a.libelle}`,
    a.comprend && `comprend : ${a.comprend}`,
    a.neComprendPas && `ne comprend pas : ${a.neComprendPas}`,
  ]
    .filter(Boolean)
    .join(" ; ")
    .replace(/\s+/g, " ");

async function activiteDeLaSociete(ctx: ContexteDesOutils, brut: unknown): Promise<ResultatDOutil> {
  const e = z.object({ mots: z.string().trim().min(2).max(200).optional() }).safeParse(brut);
  if (!e.success) return erreur("`mots` : l'activité en quelques mots, 200 caractères au plus.");
  const connue = await ctx.api.rpc<ActiviteDuDossier>("activites", "duDossier", [ctx.tenantId]);
  const mots = e.data.mots ?? connue.carte?.mots ?? null;
  const proposees =
    mots === null
      ? []
      : await ctx.api.rpc<ActiviteProposee[]>("activites", "proposer", [ctx.tenantId, mots]);
  const lignes = [
    connue.carte
      ? `Sur la carte fiscale : « ${connue.carte.mots} ».`
      : "La fiche de la société ne porte pas d'activité.",
    ...connue.relevees
      .filter((r) => r.origine === "discussion")
      .map((r) => `Dit dans une discussion, le ${r.depuis} : « ${r.mots} » (${r.libelle}).`),
    ...connue.relevees.map((r) =>
      consigne(
        `classe déjà reliée à ${r.origine === "carte" ? "la carte fiscale" : `« ${r.mots} »`} : ${r.code} ${r.libelle}.`,
      ),
    ),
    ...(proposees.length > 0
      ? [
          consigne(
            `classes possibles pour « ${mots} », de la plus proche à la moins proche. Choisis d'après le libellé et ce que la classe ne comprend pas, jamais d'après son rang :`,
          ),
          ...proposees.map((a) => consigne(classe(a))),
        ]
      : [
          consigne(
            mots === null
              ? "demande à la personne ce que fait la société."
              : `aucune classe ne correspond à « ${mots} ». Redemande avec d'autres mots, ou demande à la personne ce que fait la société.`,
          ),
        ]),
  ];
  return {
    ok: true,
    sources: [
      {
        cle: `malica:activite:${mots ?? ""}`,
        genre: "liste",
        titre: message(ctx.locale, "pme.assistant.source.activite"),
        objetId: null,
        texte: lignes.join("\n"),
      },
    ],
  };
}

/** Les taux du référentiel sont des fractions : « 0.016 » se dit « 1,6 % ». */
const taux = (r: RegleDite): string | null =>
  r.parametre?.valeur == null
    ? null
    : `${evaluerLeCalcul(`${r.parametre.valeur} * 100`).valeur.replace(".", ",")} %`;

const dite = (r: RegleDite): string =>
  `${r.effet}${taux(r) ? ` Taux : ${taux(r)}.` : ""} Source : ${r.reference}.`;

const articles = (r: RegleDite): string =>
  r.textes.length > 0
    ? r.textes.map((t) => `corpus ${t.corpus}, numero ${t.numero}`).join(" ; ")
    : "absent du corpus : cite la source telle qu'elle est écrite";

/** Ce que l'annexe du décret dit de la délégation, ou comment la redemander. */
function laZone(zone: NonNullable<DroitDeLActivite["zone"]>, dite: string): string[] {
  if (zone.trouvee) {
    const { delegation, gouvernorat, groupe } = zone.trouvee;
    return [
      `${delegation} (${gouvernorat}) est dans le ${groupe === 1 ? "premier" : "deuxième"} groupe des zones de développement régional.`,
    ];
  }
  if (zone.proches.length > 0)
    return [
      consigne(
        `« ${dite} » n'est pas une délégation de la liste. Demande laquelle parmi : ${zone.proches.map((z) => z.delegation).join(", ")}, ou une autre.`,
      ),
    ];
  return [
    `« ${dite} » ne figure pas dans l'annexe des zones de développement régional.`,
    consigne(
      "si la personne confirme ce nom, rappelle l'outil avec le fait zone_developpement_groupe à 0.",
    ),
  ];
}

async function reglesDeLActivite(ctx: ContexteDesOutils, brut: unknown): Promise<ResultatDOutil> {
  const e = z
    .object({
      activite: z.string().trim().min(1).max(10),
      date_effet: Jour.optional(),
      faits: z.record(z.string(), z.string()).optional(),
      delegation: z.string().trim().min(2).max(80).optional(),
      origine: z.enum(["carte", "discussion", "hypothese"]),
      mots: z.string().trim().min(2).max(200).optional(),
    })
    .safeParse(brut);
  if (!e.success)
    return erreur(
      "activite (un code rendu par activite_de_la_societe) et origine (carte, discussion, hypothese) sont " +
        "obligatoires ; date_effet au format AAAA-MM-JJ ; faits : oui, non, un nombre ou une date.",
    );
  const { activite, date_effet, faits, delegation, origine, mots } = e.data;
  const jour = date_effet ?? ctx.aujourdhui;
  let droit: DroitDeLActivite;
  try {
    droit = await ctx.api.rpc<DroitDeLActivite>("activites", "droit", [
      {
        tenantId: ctx.tenantId,
        activite,
        jour,
        faits: faits ?? {},
        delegation,
        langue: ctx.locale,
      },
    ]);
  } catch (cause) {
    const cle = String(cause);
    if (cle.includes("refus.activite.classe_attendue"))
      return erreur(
        `« ${activite} » n'est pas une classe en vigueur le ${jour}. Prends un code rendu par activite_de_la_societe.`,
      );
    if (cle.includes("refus.activite.fait_inconnu"))
      return erreur(
        "Un fait porte un nom inconnu ou une valeur mal écrite. Reprends les noms que cet outil a rendus ; valeur : oui, non, un nombre ou une date AAAA-MM-JJ.",
      );
    throw cause;
  }
  const tranches = droit.groupes.filter(
    (g) => g.retenue !== null || g.enAttente.length > 0 || g.exclusion !== null,
  );
  const sources: SourceConnue[] = tranches.map((g) => ({
    cle: `malica:regle:${activite}:${g.groupe}@${jour}:${JSON.stringify({ ...faits, delegation })}`,
    genre: "parametre",
    titre: `${g.libelle} — ${droit.activite.libelle}`,
    objetId: null,
    texte: [
      ...(g.exclusion
        ? [
            `Activité exclue par le texte : ${g.exclusion.phrase}. Source : ${g.exclusion.reference}.`,
          ]
        : []),
      ...(g.retenue
        ? [
            g.enAttente.length > 0
              ? `Règle retenue, sauf si une règle ci-dessous s'applique : ${dite(g.retenue)}`
              : `Règle retenue : ${dite(g.retenue)}`,
            consigne(`article à ouvrir : ${articles(g.retenue)}.`),
          ]
        : []),
      ...g.enAttente.flatMap((a) => [
        `En attente d'une information : ${dite(a.regle)}`,
        ...a.faits.map((f) => `À demander : ${f.question}`),
        consigne(
          `suis « UN FAIT MANQUE »${a.faits.some((f) => f.code === "zone_developpement_groupe") ? " ; la délégation se donne dans `delegation`" : ""} ; noms des faits : ${a.faits.map((f) => f.code).join(", ")} ; article : ${articles(a.regle)}.`,
        ),
      ]),
    ].join("\n"),
  }));
  const muets = droit.groupes.filter((g) => !tranches.includes(g));
  return {
    ok: true,
    sources: [
      ...sources,
      {
        cle: `malica:regle:${activite}:portee@${jour}`,
        genre: "parametre",
        titre: droit.activite.libelle,
        objetId: null,
        texte: [
          ...(droit.zone ? laZone(droit.zone, delegation!) : []),
          consigne(
            `activité ${droit.activite.code} ${droit.activite.libelle}, au ${jour}. ` +
              (muets.length > 0
                ? `Cet outil ne tranche pas : ${muets.map((g) => g.libelle).join(", ")}. N'en conclus rien ; consulte conseil_fiscal si la question porte dessus. `
                : "") +
              "FODEC sur un service : le décret qui fixe la liste des services n'est pas au corpus ; dis-le, sans conclure.",
          ),
        ].join("\n"),
      },
    ],
    ...(origine === "carte" || (origine === "discussion" && mots)
      ? {
          activite: {
            tenantId: ctx.tenantId,
            code: droit.activite.code,
            origine,
            // Un numéro ou une adresse que la personne aurait écrits là ne se rangent pas.
            mots: origine === "carte" ? null : sansDonneePersonnelle(mots!),
          },
        }
      : {}),
  };
}

export const EXECUTANTS_DE_L_ACTIVITE: Readonly<
  Record<string, (ctx: ContexteDesOutils, entree: unknown) => Promise<ResultatDOutil>>
> = {
  activite_de_la_societe: activiteDeLaSociete,
  regles_de_l_activite: reglesDeLActivite,
};
