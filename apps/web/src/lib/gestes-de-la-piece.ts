/**
 * Ce que les gestes d'une pièce décident, sans rien dessiner : la décision du circuit, les
 * gestes d'un écran sobre et l'état du retour. Les cartes sont dans gestes-de-la-piece.tsx.
 */

import type { useI18n } from "@/i18n";
import type { RetourDuCabinet } from "@malica/socle/ports/repositories";
import { TON_PME, type TonDuStatut } from "@malica/socle/statut-d-envoi";
import type { GestesDeLaPiece } from "@/hooks/use-gestes-de-la-piece";

/* ================================================================ LA DÉCISION */

/**
 * Un geste de la carte. `envoi` : le geste écrit en base — pendant l'écriture, son bouton passe
 * en Azure avec son mot (« Envoi… »), le bouton qui enregistre de tout le produit.
 */
export type GesteDeLaDecision = {
  libelle: string;
  /** Le libellé est court : le geste en entier, pour un lecteur d'écran. */
  nomComplet?: string;
  action: () => void;
  principal?: boolean;
  eteint?: boolean;
  envoi?: { enCours: boolean; libelle: string };
};

export interface DecisionDeLaPiece {
  ton: "ve" | TonDuStatut;
  titre: string;
  sous?: string;
  /** Ce que le moteur vient d'établir, en une ligne verte (« La facture tombe juste »). */
  constat?: string;
  /** Ce que la carte dit est une panne : le lecteur d'écran l'annonce. */
  alerte?: boolean;
  gestes: GesteDeLaDecision[];
}

/**
 * La décision du circuit, quand il en pose une : envoyer au propriétaire (le siège), la pièce
 * reçue d'un siège (la transmettre, la retourner), ou la transmettre au comptable — deux boutons de
 * même poids, garder chez soi est légitime. `null` : le circuit n'a rien à demander ici.
 */
export function decisionDuCircuit(
  g: GestesDeLaPiece,
  t: ReturnType<typeof useI18n>["t"],
  constat?: string,
): DecisionDeLaPiece | null {
  const { auProprietaire, recu, recuAuComptable, aTransmettre, garderIci, cabinet, leSiege } = g;
  if (auProprietaire)
    return {
      // Le siège envoie au propriétaire : un geste, jamais « Garder ».
      ton: "am",
      titre: t("circuit.envoyer.question"),
      sous: t("circuit.envoyer.aide"),
      gestes: [
        {
          libelle: t("circuit.envoyer"),
          action: () => auProprietaire.mutate(),
          principal: true,
          envoi: { enCours: auProprietaire.isPending, libelle: t("pme.envoi.enCours") },
        },
      ],
    };
  if (recu && g.statut)
    return {
      // La pièce d'un siège, reçue : le propriétaire l'envoie au comptable s'il y en a un et
      // qu'il ne l'a pas gardée — et la retourne au siège dans tous les cas (lot 4).
      ton: TON_PME[g.statut.statut],
      titre:
        recuAuComptable && cabinet
          ? t("circuit.recue.question", { qui: leSiege, cabinet: cabinet.name })
          : t("circuit.recue.titre", { qui: leSiege }),
      sous: recuAuComptable
        ? t("circuit.recue.aide", { qui: leSiege })
        : t("circuit.recue.aide.sansEnvoi", { qui: leSiege }),
      gestes: [
        ...(recuAuComptable
          ? [
              {
                libelle: t("pme.transmettre.action"),
                action: () => recuAuComptable.mutate(),
                principal: true,
                envoi: { enCours: recuAuComptable.isPending, libelle: t("pme.envoi.enCours") },
              },
            ]
          : []),
        {
          libelle: t("circuit.retourner", { qui: leSiege }),
          action: () => g.setRetournerOuvert(true),
          eteint: Boolean(recuAuComptable?.isPending),
          principal: !recuAuComptable,
        },
      ],
    };
  if (aTransmettre && cabinet)
    return {
      // La transmission est une DÉCISION (4 et 7 octobre) : deux boutons de même poids.
      ton: "az",
      titre: t("pme.transmettre.question", { cabinet: cabinet.name }),
      sous: t("pme.transmettre.chezvous"),
      ...(constat ? { constat } : {}),
      gestes: [
        {
          libelle: t("pme.transmettre.action"),
          action: () => aTransmettre.mutate(),
          eteint: Boolean(garderIci?.isPending),
          principal: true,
          envoi: { enCours: aTransmettre.isPending, libelle: t("pme.envoi.enCours") },
        },
        ...(garderIci
          ? [
              {
                // Deux boutons côte à côte : un mot, la question au-dessus dit où (26 décembre 2026).
                libelle: t("pme.garder.action"),
                nomComplet: t("pme.famille.geste.classer"),
                action: () => garderIci.mutate(),
                eteint: aTransmettre.isPending,
                envoi: { enCours: garderIci.isPending, libelle: t("pme.enregistrement.enCours") },
              },
            ]
          : []),
      ],
    };
  return null;
}

/** Où en est le contrôle de la lecture, et comment le relancer. */
export interface JugementDeLaLecture {
  illisible: boolean;
  enCours: boolean;
  titre: string;
  reessayer: Omit<GesteDeLaDecision, "principal">;
}

/**
 * La même décision tant que le contrôle de la lecture n'est pas rendu — la règle de « Vérifier la
 * lecture » (`GardeDuBon`) : en cours, l'envoi attend ; en échec, la carte le dit et le relance,
 * et la pièce peut encore être gardée ou retournée, jamais envoyée sans contrôle.
 */
export function decisionSelonLeJugement(
  decision: DecisionDeLaPiece | null,
  jugement: JugementDeLaLecture,
): DecisionDeLaPiece | null {
  const envoie = (geste: GesteDeLaDecision) => Boolean(geste.principal && geste.envoi);
  if (jugement.illisible)
    return {
      ton: "am",
      titre: jugement.titre,
      alerte: true,
      gestes: [
        { ...jugement.reessayer, principal: true },
        ...(decision?.gestes ?? [])
          .filter((geste) => !envoie(geste))
          .map((geste) => ({ ...geste, principal: false })),
      ],
    };
  if (!decision || !jugement.enCours) return decision;
  return {
    ...decision,
    gestes: decision.gestes.map((geste) => (envoie(geste) ? { ...geste, eteint: true } : geste)),
  };
}

/**
 * Un geste d'écran sobre : il se fait, puis son bouton se resserre en pastille et s'y trace la
 * coche (`BoutonDEnregistrement`) avant que la carte du résultat ne prenne sa place. Un geste qui
 * fait sortir la pièce de l'espace privé demande d'abord sa `confirmation`.
 */
export interface GesteQuiFinit {
  libelle: string;
  principal?: boolean;
  libelleEnCours: string;
  confirmation?: { question: string; consequence: string; oui: string };
  faire: (suite: { onSuccess: () => void; onError: () => void }) => void;
}

type Suite = { onSuccess: () => void; onError: () => void };

/**
 * Les gestes d'un écran sobre, dans l'ordre du dirigeant (9 décembre 2026), chacun porté par le
 * circuit et seulement s'il l'offre :
 *   - « Transmettre au comptable » (principal) : l'envoi au cabinet (`useEnvoyer`) ; sur une pièce
 *     privée, après confirmation (`useEnvoyerDuPrive`, décision du 10 décembre 2026) ;
 *   - « Classer dans la société » : sur une pièce privée, la sortir vers la bibliothèque
 *     (`entite`) ; sur une pièce de la société, la décision de ne pas l'envoyer (`useGarder`) ;
 *   - « Garder en privé » : la rendre à son espace privé (`useMettreAuPrive`).
 * Sans comptable lié, il ne reste que classer et garder en privé (l'écran dit « Aucun comptable
 * lié », `GestesQuiFinissent`).
 */
export function gestesSobres(
  g: GestesDeLaPiece,
  t: ReturnType<typeof useI18n>["t"],
): GesteQuiFinit[] {
  const enregistrement = t("pme.enregistrement.enCours");
  const { aTransmettre, transmettreDuPrive, garderIci, remettreAuPrive, cabinet } = g;
  if (g.faits?.vis === "personnel") {
    const ranger = g.versLaSociete;
    return [
      ...(transmettreDuPrive && cabinet
        ? [
            {
              libelle: t("pme.famille.geste.transmettre"),
              principal: true,
              libelleEnCours: t("pme.envoi.enCours"),
              confirmation: {
                question: t("pme.famille.prive.transmettre.question", { cabinet: cabinet.name }),
                consequence: t("pme.famille.prive.transmettre.consequence"),
                oui: t("pme.famille.prive.transmettre.oui"),
              },
              faire: (suite: Suite) => transmettreDuPrive.mutate(undefined, suite),
            },
          ]
        : []),
      {
        libelle: t("pme.famille.geste.classer"),
        principal: !transmettreDuPrive || !cabinet,
        libelleEnCours: enregistrement,
        faire: (suite) => ranger.mutate(undefined, suite),
      },
    ];
  }
  const auPrive = remettreAuPrive
    ? [
        {
          libelle: t("pme.famille.geste.prive"),
          libelleEnCours: enregistrement,
          faire: (suite: Suite) => remettreAuPrive.mutate(undefined, suite),
        },
      ]
    : [];
  // Sans comptable lié, la pièce est déjà classée : seul le retour au privé reste à offrir.
  if (g.sansComptable) return auPrive;
  if (!aTransmettre || !cabinet) return [];
  return [
    {
      libelle: t("pme.famille.geste.transmettre"),
      principal: true,
      libelleEnCours: t("pme.envoi.enCours"),
      faire: (suite) => aTransmettre.mutate(undefined, suite),
    },
    ...(garderIci
      ? [
          {
            libelle: t("pme.famille.geste.classer"),
            libelleEnCours: enregistrement,
            faire: (suite: Suite) => garderIci.mutate(undefined, suite),
          },
        ]
      : []),
    ...auPrive,
  ];
}

/**
 * La pièce retournée : tant que son retour se lit, un mot d'attente ; s'il ne se lit pas, la panne
 * se dit et aucune décision ordinaire ne prend sa place. Rien n'est promis dans les deux cas.
 */
export function retourDuCircuit(g: GestesDeLaPiece): {
  seLit: boolean;
  enCours: RetourDuCabinet | null;
  illisible: boolean;
  /** La lecture à dire si elle échoue ; vide pour une pièce qui n'est pas retournée. */
  lectures: ReadonlyArray<GestesDeLaPiece["retour"]>;
} {
  const retournee = g.statut?.statut === "retour";
  return {
    // Tant que le retour se lit, aucune carte (relecture de #114).
    seLit: retournee && g.retour.isPending,
    enCours: retournee ? (g.retour.data ?? null) : null,
    illisible: retournee && g.retour.isError && g.retour.data === undefined,
    lectures: retournee ? [g.retour] : [],
  };
}
