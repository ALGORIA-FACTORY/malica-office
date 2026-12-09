/**
 * LES GESTES D'UNE PIÈCE DANS LE CIRCUIT — un seul composant, pour la fiche d'une facture et pour
 * l'écran de chaque famille de document (audit du 9 décembre 2026 : l'écran par famille n'offrait
 * que ranger, transmettre, garder et supprimer ; le rappel, la demande de suppression, le renvoi et
 * la garde d'un retour du comptable, la mise au privé, le retour au siège et la carte d'après la
 * décision lui manquaient, parce que chaque écran avait réécrit son bloc).
 *
 * ================================================================== CE QU'IL TIENT
 *
 * `useGestesDeLaPiece` porte les mutations du circuit, par leurs seules portes
 * (`use-gestes-du-circuit.ts`, donc `gestesDuCircuit` du Socle), l'état des demandes, le retour du
 * comptable et la « vue » du propriétaire. Chaque bloc ci-dessous ne dessine que ce que le Socle
 * offre : un geste absent est un hook `null`, et aucun bouton n'existe sans lui.
 *
 *   - `decisionDuCircuit` + `CarteDeDecision` : la question du moment et ses gestes (envoyer au
 *     propriétaire, transmettre, garder, retourner au siège), le principal plein d'abord ;
 *   - `CarteDuCircuit` : la carte d'après la décision — « Transmise à {cabinet} » et son rappel,
 *     « Gardée… » et « La transmettre finalement », ou la décision encore à prendre ; le passage
 *     du siège ;
 *   - `SortiesDuCircuit` : la mettre au privé, demander la suppression, la supprimer (deux temps,
 *     rien ne s'annule), puis `SuiviDeLaSuppression` : où en est la demande ;
 *   - `DemandesDuCircuit`, `CarteDuRetourDuCircuit` : la demande d'un siège à trancher, la feuille
 *     « Retourner à {prénom} », la carte d'un retour du comptable (renvoyer, garder, supprimer).
 *
 * Les textes sont ceux de la fiche d'une facture, l'écran de référence : aucun mot n'a changé.
 * La base refait chaque contrôle ; ceci décide de ce que l'écran MONTRE.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState, type ReactNode } from "react";

import { BoutonDEnregistrement } from "@/components/malica/bouton-d-enregistrement";
import { DemandeDeSuppression } from "@/components/malica/DemandeDeSuppression";
import { DemandeDuSiege } from "@/components/malica/demande-du-siege";
import { ConfirmationSurPlace, PasEncoreParti } from "@/components/malica/envoye";
import { MalicaAvatar } from "@/components/malica/office-ui";
import { usePme } from "@/components/malica/pme-context";
import { CarteDuRetour } from "@/components/malica/retour-du-cabinet";
import { RetournerAuClient } from "@/components/malica/retourner-au-client";
import { useDestinationDeLEnvoi } from "@/hooks/use-destination-de-l-envoi";
import {
  useDemander,
  useEnvoyer,
  useGarder,
  useGestesDuCircuit,
  useMettreAuPrive,
  useRenvoyer,
  useResteAEnvoyer,
  useSupprimer,
  type PieceDuCircuitWeb,
} from "@/hooks/use-gestes-du-circuit";
import { useNoteAvantLeGeste } from "@/hooks/use-note-de-la-piece";
import { aLeDroit, useMonAcces } from "@/hooks/use-mon-acces";
import { useMonCabinet } from "@/hooks/use-mon-cabinet";
import { useSuperposition } from "@/hooks/use-superposition";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { noteDeSuppression } from "@/lib/fiche-de-la-piece";
import { momentDeLEnvoi } from "@/lib/lisible";
import { motDuStatut as motDeStatut } from "@/lib/statut";
import { office } from "@/verticals/malica-office/composition";
import { carteDuRecu, demandeDuSiegeATrancher, etatDeMaDemande } from "@malica/socle/circuit";
import type { EnvoiDUnePiece, RetourDuCabinet } from "@malica/socle/ports/repositories";
import { TON_PME, type StatutDuCircuit, type TonDuStatut } from "@malica/socle/statut-d-envoi";

export interface ParametresDesGestes {
  pieceId: string;
  /** Les faits de la pièce tels que le dossier les lit ; `null` tant qu'il ne l'est pas. */
  faits: PieceDuCircuitWeb | null;
  /** Le statut du Socle (`statutDuCircuit`), le même que la liste ; `null` tant qu'il ne se lit pas. */
  statut: StatutDuCircuit | null;
  /** Le prénom de l'auteur du circuit (le siège), s'il est connu. */
  auteurDuCircuit: string | null;
  /** Le cabinet tel que le suivi le nomme (« Vue par … »), s'il le nomme. */
  vueParLeCabinet: string | null;
  /** D'où part l'erreur lisible (`texteDeLErreur`). */
  ou: string;
  /** Relire ce que le geste a changé : le dossier, la liste, l'accueil. */
  invalider: () => Promise<void>;
  /** La phrase d'un refus, ou `null` pour l'effacer. */
  surErreur: (texte: string | null) => void;
  surEnvoyee?: (envoi: EnvoiDUnePiece) => void;
  surRenvoyee?: (renvoi: { le: string; chez: EnvoiDUnePiece["chez"] }) => void;
  surGardee?: () => void;
  surRangee?: () => void;
  surSupprimee: () => void | Promise<void>;
}

/** Ce que les gestes d'une pièce offrent à cette personne, et les mutations qui les font. */
export function useGestesDeLaPiece(p: ParametresDesGestes) {
  const { t, locale } = useI18n();
  const pme = usePme();
  const qc = useQueryClient();
  const { pieceId, faits, statut, ou, invalider, surErreur } = p;
  const cabinet = useMonCabinet(pme.tenantId);
  const acces = useMonAcces(pme.tenantId);
  const envoiVers = useDestinationDeLEnvoi(pme.tenantId);
  const erreur = (e: unknown) => surErreur(texteDeLErreur(e, ou, t("common.error")));
  /** « Pas encore parti » se dit sur place ; seul un refus rédigé (4xx) a une phrase à ajouter. */
  const refusSeul = (e: unknown) => {
    const refus = texteDeLErreur(e, ou, "");
    if (refus) surErreur(refus);
  };

  const gestes = useGestesDuCircuit(pme.tenantId, faits);
  /** À qui elle reste à envoyer, par moi : le seul prédicat (`resteAEnvoyer`). */
  const resteAEnvoyerDe = useResteAEnvoyer(pme.tenantId);
  const resteIci = faits ? resteAEnvoyerDe(faits) : null;

  /*
   * Effacer : deux temps, jamais un seul — un effacement ne part pas par mégarde. Le bouton
   * retour ferme la confirmation avant de quitter la pièce.
   */
  const [confirmerSuppression, setConfirmerSuppression] = useState(false);
  useSuperposition(
    confirmerSuppression,
    useCallback(() => setConfirmerSuppression(false), []),
  );
  const supprimer = useSupprimer(pme.tenantId, faits, {
    onSuccess: () => p.surSupprimee(),
    onError: (e: unknown) => {
      setConfirmerSuppression(false);
      erreur(e);
    },
  });

  /**
   * LA DIRE À LA SOCIÉTÉ — la sortie de l'espace privé, sans mandat. `entite` n'est pas une
   * transmission : seul `partage` prévient le cabinet, et le retour au privé reste libre.
   */
  // Une note tapée et pas encore enregistrée part avant le geste (jamais perdue, jamais figée vide).
  const avantLeGeste = useNoteAvantLeGeste(pieceId);

  const versLaSociete = useMutation({
    mutationFn: () => office().collab.setPieceVis(pieceId, "entite"),
    onMutate: avantLeGeste,
    onSuccess: async () => {
      surErreur(null);
      await invalider();
      p.surRangee?.();
    },
    onError: erreur,
  });

  /** « Envoyer » — le siège au propriétaire, le propriétaire au comptable : la base choisit. */
  const transmettre = useEnvoyer(pme.tenantId, faits, {
    onMutate: avantLeGeste,
    onSuccess: async (r) => {
      surErreur(null);
      // Relire d'abord : l'écran dit l'heure posée par la base, pas celle du téléphone.
      await invalider();
      p.surEnvoyee?.(r);
    },
    onError: erreur,
  });

  /** La remettre dans l'espace privé — la sienne, qui n'est pas en route. */
  const remettreAuPrive = useMettreAuPrive(pme.tenantId, faits, {
    onMutate: avantLeGeste,
    onSuccess: async () => {
      surErreur(null);
      await invalider();
    },
    onError: erreur,
  });

  /** Garder chez soi — l'autre moitié de la décision ; aussi la sortie d'un retour du comptable. */
  const garder = useGarder(pme.tenantId, faits, {
    onMutate: avantLeGeste,
    onSuccess: async () => {
      surErreur(null);
      await invalider();
      p.surGardee?.();
    },
    onError: erreur,
  });

  /** Le geste inverse se demande, il ne se prend pas : le rappel, puis la suppression. */
  const rappeler = useDemander(pme.tenantId, faits, "rappel", {
    onSuccess: async () => {
      surErreur(null);
      await qc.invalidateQueries({ queryKey: ["demandes-piece", pieceId] });
      await invalider();
    },
    onError: refusSeul,
  });
  const demanderSuppression = useDemander(pme.tenantId, faits, "suppression", {
    onSuccess: async () => {
      surErreur(null);
      await qc.invalidateQueries({ queryKey: ["demandes-piece", pieceId] });
      await invalider();
    },
    onError: refusSeul,
  });

  /** « Renvoyer » une pièce retournée : elle repart là d'où elle est revenue. */
  const renvoyer = useRenvoyer(pme.tenantId, faits, {
    onMutate: avantLeGeste,
    onSuccess: async ({ le }) => {
      surErreur(null);
      const chez = statut?.chez === "proprietaire" ? "proprietaire" : "cabinet";
      await invalider();
      p.surRenvoyee?.({ le, chez });
    },
    onError: erreur,
  });

  // L'état des demandes, par objet et par étape, tel que la base le lit.
  const demandes = useQuery({
    queryKey: ["demandes-piece", pieceId],
    queryFn: () => office().collab.etatDesDemandes(pieceId),
  });
  const mesDroits = acces.data?.droits ?? [];
  // MA demande, à l'étape où je la fais : au propriétaire (siège), au cabinet.
  const dernierFaitDuRappel = etatDeMaDemande(
    demandes.data ?? [],
    "rappel",
    gestes?.demanderA ?? null,
  );
  const demandeDeRappel = dernierFaitDuRappel?.fait ?? null;
  const dernierFaitDeSuppression = etatDeMaDemande(
    demandes.data ?? [],
    "suppression",
    gestes?.demanderA ?? null,
  );
  const demandeDeSuppression = dernierFaitDeSuppression?.fait ?? null;
  // La demande d'un siège qui attend le propriétaire.
  const aTrancher = demandeDuSiegeATrancher(demandes.data ?? [], mesDroits);
  // Les motifs gouvernés de « Retourner à {prénom} » : le référentiel, comme au cabinet.
  const motifs = useQuery({
    queryKey: ["rejet-motifs", locale],
    queryFn: () => office().supervision.motifs(locale),
    enabled: gestes?.retournerAuSiege ?? false,
  });
  /** La feuille « Retourner à {prénom} » du propriétaire. */
  const [retournerOuvert, setRetournerOuvert] = useState(false);

  /** Ce que la comptabilité a dit en retournant la pièce, quand elle est retournée. */
  const retour = useQuery({
    queryKey: ["piece", pieceId, "retour", locale],
    queryFn: () => office().capture.retourDeLaPiece(pieceId, locale),
    enabled: statut?.statut === "retour",
  });

  /*
   * OUVRIR, C'EST VOIR (lot 4). Le propriétaire qui ouvre la pièce qu'un siège lui a envoyée la
   * « voit » : le siège lit « Vue par {prénom} ». Une fois par envoi ; la base tranche.
   */
  const voir = useMutation({
    mutationFn: () => office().supervision.voir(pieceId),
    onSuccess: () => invalider(),
    onError: refusSeul,
  });
  const aVoir = gestes?.voirALOuverture ?? false;
  const { mutate: marquerVue, isIdle: pasEncoreVue } = voir;
  useEffect(() => {
    if (aVoir && pasEncoreVue) marquerVue();
  }, [aVoir, pasEncoreVue, marquerVue]);

  /* ------------------------------------------------------------------ ce qui s'en déduit */
  const vis = faits?.vis ?? null;
  // Le siège envoie au propriétaire : le référentiel le dit, pas un nom de rôle.
  const siege = aLeDroit(acces.data, "envoi.proprietaire");
  /** Le cabinet, nommé quand on le connaît : « Vue par CABINET D’ESSAI ». */
  const nomDuCabinet = p.vueParLeCabinet ?? cabinet.data?.name ?? null;
  const motDuStatut = (s: StatutDuCircuit) => motDeStatut(s, nomDuCabinet, t);
  /** Le prénom du siège, pour « Retourner à Sami ». */
  const leSiege = p.auteurDuCircuit ?? t("circuit.siege");
  /*
   * La décision d'envoyer : le geste de la fiche, quand la pièce reste à envoyer — une pièce
   * gardée ne se propose plus ici ; elle garde « Transmettre quand même » dans le Suivi.
   */
  const envoyerIci = transmettre && resteIci === transmettre.vers ? transmettre : null;
  const aTransmettre = envoyerIci?.vers === "cabinet" ? envoyerIci : null;
  const auProprietaire = envoyerIci?.vers === "proprietaire" ? envoyerIci : null;
  const recu = carteDuRecu(gestes, resteIci);
  /** La carte d'une pièce reçue porte l'envoi au comptable : avec un cabinet. */
  const recuAuComptable = recu?.envoyerAuComptable && cabinet.data ? aTransmettre : null;
  /** L'envoi au comptable, gardée ou non : le Suivi y porte « Transmettre quand même ». */
  const versLeComptable = transmettre?.vers === "cabinet" ? transmettre : null;
  /** « Garder » sur la décision d'envoyer — pas la sortie d'une carte de retour. */
  const garderIci = gestes?.garder ? garder : null;
  /** « Garder » sur la carte d'un retour du comptable. */
  const garderLeRetour = gestes?.garderLeRetour ? garder : null;

  // Une demande ne se suit qu'où elle se fait : au propriétaire, ou au cabinet.
  const noteSuppression = demanderSuppression
    ? demandeDeSuppression === "demandee" || demandeDeSuppression === "refusee"
      ? demandeDeSuppression
      : null
    : vis
      ? noteDeSuppression(demandeDeSuppression, vis)
      : null;
  /** À qui je demande : mon propriétaire (le siège), ou le cabinet. */
  const aQuiJeDemande = envoiVers.quiPour(demanderSuppression?.a ?? "cabinet");
  /**
   * « Demander la suppression », quand elle peut l'être : une demande déjà inscrite ne se
   * redemande pas ; une demande retirée ou accordée peut l'être.
   */
  const demanderLaSuppression =
    demanderSuppression &&
    (!demandeDeSuppression ||
      demandeDeSuppression === "retiree" ||
      demandeDeSuppression === "accordee")
      ? demanderSuppression
      : null;

  return {
    pieceId,
    faits,
    statut,
    gestes,
    resteIci,
    resteAEnvoyerDe,
    cabinet: cabinet.data ?? null,
    envoiVers,
    siege,
    nomDuCabinet,
    motDuStatut,
    leSiege,
    auteurDuCircuit: p.auteurDuCircuit,
    supprimer,
    confirmerSuppression,
    setConfirmerSuppression,
    versLaSociete,
    transmettre,
    remettreAuPrive,
    garder,
    rappeler,
    demanderSuppression,
    renvoyer,
    dernierFaitDuRappel,
    demandeDeRappel,
    dernierFaitDeSuppression,
    demandeDeSuppression,
    aTrancher,
    motifs: motifs.data ?? [],
    retournerOuvert,
    setRetournerOuvert,
    retour,
    envoyerIci,
    aTransmettre,
    auProprietaire,
    recu,
    recuAuComptable,
    versLeComptable,
    garderIci,
    garderLeRetour,
    noteSuppression,
    aQuiJeDemande,
    demanderLaSuppression,
    invalider,
    /** Relire après qu'une demande du siège a été tranchée. */
    apresLaDemandeTranchee: async () => {
      await qc.invalidateQueries({ queryKey: ["demandes-piece", pieceId] });
      await invalider();
    },
  };
}

export type GestesDeLaPiece = ReturnType<typeof useGestesDeLaPiece>;

/* ================================================================ LA DÉCISION */

/**
 * Un geste de la carte. `envoi` : le geste écrit en base — pendant l'écriture, son bouton passe
 * en Azure avec son mot (« Envoi… »), le bouton qui enregistre de tout le produit.
 */
type GesteDeLaDecision = {
  libelle: string;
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
                libelle: t("pme.garder.action"),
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

/** Les gestes d'une décision, le principal plein d'abord : à gauche, à droite en arabe. */
function GestesDeLaDecision({ gestes }: { gestes: readonly GesteDeLaDecision[] }) {
  return (
    <div className={gestes.length > 1 ? "f-dec-gestes deux" : "f-dec-gestes"}>
      {[...gestes]
        .sort((a, b) => Number(Boolean(b.principal)) - Number(Boolean(a.principal)))
        .map((g) =>
          g.envoi ? (
            <BoutonDEnregistrement
              key={g.libelle}
              libelle={g.libelle}
              libelleEnCours={g.envoi.libelle}
              fait={g.libelle}
              enCours={g.envoi.enCours}
              faitLe={0}
              incomplet={g.eteint ?? false}
              classe={g.principal ? "pr" : ""}
              onClick={g.action}
            />
          ) : (
            <button
              key={g.libelle}
              type="button"
              className={g.principal ? "pr" : undefined}
              disabled={g.eteint}
              onClick={g.action}
            >
              {g.libelle}
            </button>
          ),
        )}
    </div>
  );
}

/**
 * La carte de la décision : Malica, la question, ce que le moteur a établi, les gestes. `aide` :
 * l'aide de la fiche, accrochée au titre ; `sansSous` : un écran sobre ne dit pas le paragraphe.
 */
export function CarteDeDecision({
  decision,
  aide,
  sansSous = false,
}: {
  decision: DecisionDeLaPiece;
  aide?: ReactNode;
  sansSous?: boolean;
}) {
  return (
    <div className={`f-dec ${decision.ton}`}>
      <div className="f-dec-tete">
        <MalicaAvatar size={44} alt="Malica" rond />
        <div>
          <p className="f-dec-titre">
            {decision.titre}
            {aide}
          </p>
          {decision.sous && decision.gestes.length === 0 && !sansSous ? (
            <p className="f-dec-sous">{decision.sous}</p>
          ) : null}
          {decision.constat ? (
            <p className="f-dec-constat" role="status">
              <span aria-hidden>✓ </span>
              {decision.constat}
            </p>
          ) : null}
        </div>
      </div>
      {decision.gestes.length > 0 ? <GestesDeLaDecision gestes={decision.gestes} /> : null}
    </div>
  );
}

/**
 * Un geste d'écran sobre : il se fait, puis son bouton se resserre en pastille et s'y trace la
 * coche (`BoutonDEnregistrement`) avant que la carte du résultat ne prenne sa place.
 */
export interface GesteQuiFinit {
  libelle: string;
  principal?: boolean;
  libelleEnCours: string;
  faire: (suite: { onSuccess: () => void; onError: () => void }) => void;
}

/**
 * Les gestes d'un écran sobre (une famille sans lecture à relire : statuts, contrat, attestation,
 * reçu, pièce non reconnue), empilés dans l'ordre donné, sans paragraphe. Le geste fait garde sa
 * carte le temps de la coche ; ensuite, `apres` — la carte du résultat.
 */
export function GestesQuiFinissent({
  gestes,
  apres,
}: {
  gestes: readonly GesteQuiFinit[];
  apres: ReactNode;
}) {
  const [instant, setInstant] = useState<{
    gestes: readonly GesteQuiFinit[];
    libelle: string;
    faitLe: number;
  } | null>(null);
  const liste = instant?.gestes ?? gestes;
  if (liste.length === 0) return <>{apres}</>;
  return (
    <div className="f-dec f-dec-sobre">
      <div className="f-dec-gestes pile">
        {liste.map((x) => {
          const lui = instant?.libelle === x.libelle;
          return (
            <BoutonDEnregistrement
              key={x.libelle}
              libelle={x.libelle}
              libelleEnCours={x.libelleEnCours}
              fait={x.libelle}
              enCours={lui && instant?.faitLe === 0}
              faitLe={lui ? (instant?.faitLe ?? 0) : 0}
              incomplet={instant !== null && !lui}
              classe={x.principal ? "pr" : ""}
              onClick={() => {
                setInstant({ gestes: liste, libelle: x.libelle, faitLe: 0 });
                x.faire({
                  onSuccess: () => setInstant((i) => (i ? { ...i, faitLe: Date.now() } : i)),
                  onError: () => setInstant(null),
                });
              }}
              auRepos={() => setInstant(null)}
            />
          );
        })}
      </div>
    </div>
  );
}

/**
 * Les trois gestes d'un écran sobre, dans l'ordre du dirigeant (9 décembre 2026), chacun porté par
 * le circuit et seulement s'il l'offre :
 *   - « Transmettre au comptable » (principal) : l'envoi au cabinet (`useEnvoyer`) ;
 *   - « Classer dans la société » : sur une pièce privée, la sortir vers la bibliothèque
 *     (`entite`) ; sur une pièce de la société, la décision de ne pas l'envoyer (`useGarder`) ;
 *   - « Garder en privé » : la rendre à son espace privé (`useMettreAuPrive`).
 * Une pièce privée ne se transmet pas d'ici : le circuit ne l'envoie que de la société.
 */
export function gestesSobres(
  g: GestesDeLaPiece,
  t: ReturnType<typeof useI18n>["t"],
): GesteQuiFinit[] {
  const enregistrement = t("pme.enregistrement.enCours");
  if (g.faits?.vis === "personnel") {
    const ranger = g.versLaSociete;
    return [
      {
        libelle: t("pme.famille.geste.classer"),
        principal: true,
        libelleEnCours: enregistrement,
        faire: (suite) => ranger.mutate(undefined, suite),
      },
    ];
  }
  const { aTransmettre, garderIci, remettreAuPrive, cabinet } = g;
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
            faire: (suite: { onSuccess: () => void; onError: () => void }) =>
              garderIci.mutate(undefined, suite),
          },
        ]
      : []),
    ...(remettreAuPrive
      ? [
          {
            libelle: t("pme.famille.geste.prive"),
            libelleEnCours: enregistrement,
            faire: (suite: { onSuccess: () => void; onError: () => void }) =>
              remettreAuPrive.mutate(undefined, suite),
          },
        ]
      : []),
  ];
}

/* ============================================================ LE SIÈGE, LE RETOUR */

/** La demande d'un siège à trancher, et la feuille « Retourner à {prénom} ». */
export function DemandesDuCircuit({ g }: { g: GestesDeLaPiece }) {
  return (
    <>
      {g.aTrancher ? (
        <DemandeDuSiege
          pieceId={g.pieceId}
          objet={g.aTrancher}
          auteur={g.auteurDuCircuit}
          chezLeComptable={g.faits?.vis === "partage"}
          onTranchee={g.apresLaDemandeTranchee}
        />
      ) : null}
      {g.retournerOuvert ? (
        <RetournerAuClient
          pieceId={g.pieceId}
          motifs={g.motifs}
          destinataire={g.leSiege}
          onFermer={() => g.setRetournerOuvert(false)}
          onRetournee={async () => {
            g.setRetournerOuvert(false);
            await g.invalider();
          }}
        />
      ) : null}
    </>
  );
}

/** La pièce retournée, en cours de lecture du retour : rien n'est promis, un mot d'attente. */
export function retourDuCircuit(g: GestesDeLaPiece): {
  seLit: boolean;
  enCours: RetourDuCabinet | null;
} {
  const retournee = g.statut?.statut === "retour";
  return {
    // Tant que le retour se lit, aucune carte (relecture de #114).
    seLit: retournee && g.retour.isPending,
    enCours: retournee ? (g.retour.data ?? null) : null,
  };
}

/** La carte d'un retour du comptable, et ses sorties : renvoyer, garder, supprimer. */
export function CarteDuRetourDuCircuit({
  g,
  retour,
  onGeste,
  onReprendreLaPhoto,
  onVoirLeFait,
}: {
  g: GestesDeLaPiece;
  retour: RetourDuCabinet;
  onGeste: () => void;
  onReprendreLaPhoto: () => void;
  onVoirLeFait: () => void;
}) {
  const { renvoyer, garderLeRetour, supprimer } = g;
  return (
    <CarteDuRetour
      pieceId={g.pieceId}
      retour={retour}
      onGeste={onGeste}
      onReprendreLaPhoto={onReprendreLaPhoto}
      onVoirLeFait={onVoirLeFait}
      renvoyer={renvoyer ? { action: () => renvoyer.mutate(), enCours: renvoyer.isPending } : null}
      garder={
        garderLeRetour
          ? { action: () => garderLeRetour.mutate(), enCours: garderLeRetour.isPending }
          : null
      }
      supprimer={
        supprimer ? { action: () => supprimer.mutate(), enCours: supprimer.isPending } : null
      }
    />
  );
}

/* ========================================================= APRÈS LA DÉCISION */

/**
 * Le refus du rappel, dit UNE fois et visible quel que soit l'onglet ou l'état de la pièce.
 */
export function RefusDuRappel({ g }: { g: GestesDeLaPiece }) {
  const { t } = useI18n();
  return g.demandeDeRappel === "refusee" ? (
    <p className="f-note" role="status">
      {t("pme.transmettre.rappel.refuse", { note: g.dernierFaitDuRappel?.note ?? "" })}
    </p>
  ) : null;
}

/**
 * LA CARTE D'APRÈS LA DÉCISION. Le siège suit SON passage (chez le propriétaire, ou passée par
 * lui chez le comptable) et demande au propriétaire. Pour qui transmet : « Transmise à {cabinet} »
 * et le rappel (qui se demande, il ne se prend pas) ; gardée, la décision et son chemin de retour
 * (« La transmettre finalement », qui ne se ferme jamais tant que le circuit offre l'envoi) ; ou
 * la décision encore à prendre. `sobre` : un écran sans paragraphe d'explication.
 */
export function CarteDuCircuit({ g, sobre = false }: { g: GestesDeLaPiece; sobre?: boolean }) {
  const { t, locale } = useI18n();
  const { faits, statut, cabinet, rappeler, demandeDeRappel, dernierFaitDuRappel, envoiVers } = g;
  if (!faits || !statut) return null;
  const priseEnCharge = statut.statut === "prise_en_charge";
  if (g.siege)
    return (
      <div className="f-carte f-cab">
        <p className="f-cab-etat">{g.motDuStatut(statut)}</p>
        {dernierFaitDuRappel?.transmise && dernierFaitDuRappel.fait === "demandee" ? (
          <ConfirmationSurPlace
            titre={t("circuit.demande.transmise", { cabinet: envoiVers.quiPour("cabinet") })}
            detail={t("envoi.demande.detail", {
              qui: envoiVers.quiPour("cabinet"),
              quand: momentDeLEnvoi(dernierFaitDuRappel.createdAt, locale).quand,
            })}
          />
        ) : demandeDeRappel === "demandee" && dernierFaitDuRappel ? (
          <ConfirmationSurPlace
            titre={t("envoi.rappel.fait", { qui: envoiVers.quiPour("proprietaire") })}
            detail={t("envoi.demande.detail", {
              qui: envoiVers.quiPour("proprietaire"),
              quand: momentDeLEnvoi(dernierFaitDuRappel.createdAt, locale).quand,
            })}
          />
        ) : demandeDeRappel === "refusee" ? null : rappeler?.a === "proprietaire" ? (
          rappeler.isError ? (
            <PasEncoreParti
              qui={envoiVers.quiPour("proprietaire")}
              reessayer={() => rappeler.mutate()}
              enCours={rappeler.isPending}
            />
          ) : (
            <button
              type="button"
              className="f-bouton"
              disabled={rappeler.isPending}
              onClick={() => rappeler.mutate()}
            >
              {rappeler.isPending ? t("common.loading") : t("envoi.rappel")}
            </button>
          )
        ) : null}
      </div>
    );
  const { versLeComptable, garderIci, resteIci } = g;
  if (
    !cabinet ||
    !(faits.vis === "partage"
      ? !priseEnCharge || demandeDeRappel === "demandee" || demandeDeRappel === "refusee"
      : versLeComptable)
  )
    return null;
  return (
    <div className="f-carte f-cab">
      {faits.vis === "partage" ? (
        <>
          <p className="f-cab-etat">{t("pme.transmettre.faite", { cabinet: cabinet.name })}</p>
          {demandeDeRappel === "demandee" && dernierFaitDuRappel ? (
            /* Un geste court : la confirmation remplace le bouton, et reste. */
            <ConfirmationSurPlace
              titre={t("envoi.rappel.fait", { qui: cabinet.name })}
              detail={t("envoi.demande.detail", {
                qui: cabinet.name,
                quand: momentDeLEnvoi(dernierFaitDuRappel.createdAt, locale).quand,
              })}
            />
          ) : demandeDeRappel === "refusee" ? null : rappeler?.a !==
            "cabinet" ? null : rappeler.isError ? (
            <PasEncoreParti
              qui={cabinet.name}
              reessayer={() => rappeler.mutate()}
              enCours={rappeler.isPending}
            />
          ) : (
            <button
              type="button"
              className="f-bouton"
              disabled={rappeler.isPending}
              onClick={() => rappeler.mutate()}
            >
              {rappeler.isPending
                ? t("common.loading")
                : t("pme.transmettre.rappeler", { cabinet: cabinet.name })}
            </button>
          )}
        </>
      ) : !versLeComptable ? null : resteIci !== "cabinet" ? (
        <>
          <p className="f-cab-etat">{t("pme.garder.faite")}</p>
          <BoutonDEnregistrement
            libelle={t("pme.garder.quandmeme", { cabinet: cabinet.name })}
            libelleEnCours={t("pme.envoi.enCours")}
            fait={t("pme.transmettre.action")}
            enCours={versLeComptable.isPending}
            faitLe={0}
            classe="f-bouton"
            onClick={() => versLeComptable.mutate()}
          />
        </>
      ) : (
        <>
          <p className="f-cab-etat">{t("pme.transmettre.question", { cabinet: cabinet.name })}</p>
          {sobre ? null : <p className="f-note">{t("pme.transmettre.chezvous")}</p>}
          {/* Le principal plein d'abord : à gauche, à droite en arabe. */}
          <div className={garderIci ? "f-dec-gestes deux" : "f-dec-gestes"}>
            <BoutonDEnregistrement
              libelle={t("pme.transmettre.action")}
              libelleEnCours={t("pme.envoi.enCours")}
              fait={t("pme.transmettre.action")}
              enCours={versLeComptable.isPending}
              faitLe={0}
              incomplet={Boolean(garderIci?.isPending)}
              classe="pr"
              onClick={() => versLeComptable.mutate()}
            />
            {garderIci ? (
              <BoutonDEnregistrement
                libelle={t("pme.garder.action")}
                libelleEnCours={t("pme.enregistrement.enCours")}
                fait={t("pme.garder.confirme")}
                enCours={garderIci.isPending}
                faitLe={0}
                incomplet={versLeComptable.isPending}
                classe=""
                onClick={() => garderIci.mutate()}
              />
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}

/* ================================================================ LES SORTIES */

/**
 * Où en est ma demande de suppression : dite une fois, lue partout où la pièce l'offre.
 */
export function SuiviDeLaSuppression({ g }: { g: GestesDeLaPiece }) {
  const { t, locale } = useI18n();
  const { noteSuppression, dernierFaitDeSuppression, demanderSuppression, aQuiJeDemande } = g;
  return noteSuppression === "demandee" && dernierFaitDeSuppression ? (
    <ConfirmationSurPlace
      titre={
        dernierFaitDeSuppression.transmise
          ? t("circuit.demande.transmise", { cabinet: aQuiJeDemande })
          : t("envoi.suppression.fait", { qui: aQuiJeDemande })
      }
      detail={t("envoi.demande.detail", {
        qui: dernierFaitDeSuppression.transmise ? g.envoiVers.quiPour("cabinet") : aQuiJeDemande,
        quand: momentDeLEnvoi(dernierFaitDeSuppression.createdAt, locale).quand,
      })}
    />
  ) : demanderSuppression?.isError ? (
    <PasEncoreParti
      qui={aQuiJeDemande}
      reessayer={() => demanderSuppression.mutate(demanderSuppression.variables)}
      enCours={demanderSuppression.isPending}
    />
  ) : noteSuppression === "refusee" ? (
    <p className="f-note">{t("pme.piece.suppressionRefusee")}</p>
  ) : null;
}

/**
 * Revenir dessus : la remettre au privé, demander la suppression, la supprimer — chacun seulement
 * s'il est offert (`gestesDuCircuit`). `children` : les lignes propres à l'écran (imprimer,
 * reprendre la photo, changer le type), en tête de carte. La confirmation de la suppression
 * remplace la carte : deux temps, jamais un seul.
 */
export function SortiesDuCircuit({ g, children }: { g: GestesDeLaPiece; children?: ReactNode }) {
  const { t } = useI18n();
  const { supprimer, remettreAuPrive, demanderLaSuppression } = g;
  return (
    <>
      {g.confirmerSuppression && supprimer ? (
        <ConfirmerLaSuppression
          enCours={supprimer.isPending}
          onConfirmer={() => supprimer.mutate()}
          onAnnuler={() => g.setConfirmerSuppression(false)}
        />
      ) : !children && !remettreAuPrive && !demanderLaSuppression && !supprimer ? null : (
        <div className="f-carte">
          {children}
          {/* La remettre au privé n'a de sens que si elle n'y est pas. */}
          {remettreAuPrive ? (
            <button
              type="button"
              className="f-ligne"
              disabled={remettreAuPrive.isPending}
              onClick={() => remettreAuPrive.mutate()}
            >
              <span className="bd">
                <span className="lb-a">
                  {remettreAuPrive.isPending ? t("common.loading") : t("pme.piece.mettreAuPrive")}
                </span>
              </span>
            </button>
          ) : null}
          {demanderLaSuppression ? (
            <DemandeDeSuppression
              variante="dossier"
              qui={g.aQuiJeDemande}
              enCours={demanderLaSuppression.isPending}
              onConfirmer={(motif) => demanderLaSuppression.mutate(motif)}
            />
          ) : null}
          {/*
           * Effacer : tant que la pièce n'est pas partie au cabinet ni comptée, ou rendue par le
           * comptable — le Socle le dit (`gestesDuCircuit`), pas cet écran.
           */}
          {supprimer ? (
            <button
              type="button"
              className="f-ligne sup"
              onClick={() => g.setConfirmerSuppression(true)}
            >
              <span className="bd">
                <span className="lb-a">{t("pme.supprimer.action")}</span>
              </span>
            </button>
          ) : null}
        </div>
      )}
      {/* Hors partage, une vieille demande ne parle plus : le « Supprimer » ordinaire suffit. */}
      <SuiviDeLaSuppression g={g} />
    </>
  );
}

/**
 * « Supprimer cette pièce ? » — la même confirmation partout où une pièce l'offre. Elle dit la
 * conséquence (la photo part, rien ne s'annule), puis les gestes empilés : le bouton qui supprime
 * passe en Azure pendant l'effacement (8 décembre 2026).
 */
export function ConfirmerLaSuppression({
  enCours,
  onConfirmer,
  onAnnuler,
}: {
  enCours: boolean;
  onConfirmer: () => void;
  onAnnuler: () => void;
}) {
  const { t } = useI18n();
  return (
    <div
      className="flex flex-col gap-2 rounded-[18px] border border-border bg-card p-4"
      role="group"
      aria-labelledby="confirmer-la-suppression"
      data-testid="confirmer-la-suppression"
    >
      <p id="confirmer-la-suppression" className="text-[15px] font-semibold leading-[1.35]">
        {t("pme.supprimer.sur")}
      </p>
      <p className="text-[13px] leading-[1.45] text-text-2">{t("pme.supprimer.consequence")}</p>
      <BoutonDEnregistrement
        libelle={t("pme.supprimer.oui")}
        libelleEnCours={t("pme.suppression.enCours")}
        fait={t("pme.supprimee.titre")}
        enCours={enCours}
        faitLe={0}
        classe="mt-1 min-h-[48px] w-full rounded-full border border-signal-stop px-4 text-[14.5px] font-semibold text-signal-stop"
        onClick={onConfirmer}
      />
      <button
        type="button"
        onClick={onAnnuler}
        disabled={enCours}
        className="min-h-[44px] text-[13.5px] font-semibold disabled:opacity-40"
      >
        {t("common.cancel")}
      </button>
    </div>
  );
}
