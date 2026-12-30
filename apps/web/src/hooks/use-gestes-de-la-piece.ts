/**
 * Les gestes d'une pièce : ce que le circuit offre à cette personne, et les mutations qui les
 * font. Partagé par l'écran de la facture et les écrans par type (gestes-de-la-piece.tsx).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";

import { usePme } from "@/components/malica/pme-context";
import { useDestinationDeLEnvoi } from "@/hooks/use-destination-de-l-envoi";
import {
  useDemander,
  useEnvoyer,
  useEnvoyerDuPrive,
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
import { motDuStatut as motDeStatut } from "@/lib/statut";
import { office } from "@/verticals/malica-office/composition";
import { carteDuRecu, demandeDuSiegeATrancher, etatDeMaDemande } from "@malica/socle/circuit";
import type { EnvoiDUnePiece } from "@malica/socle/ports/repositories";
import type { StatutDuCircuit } from "@malica/socle/statut-d-envoi";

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
  const [confirmerSuppression, ouvrirLaConfirmation] = useState(false);
  /** Le refus se lit dans la confirmation, à l'endroit du geste ; la fermer l'oublie. */
  const [refusDeSuppression, setRefusDeSuppression] = useState<string | null>(null);
  const setConfirmerSuppression = useCallback((ouverte: boolean) => {
    setRefusDeSuppression(null);
    ouvrirLaConfirmation(ouverte);
  }, []);
  useSuperposition(
    confirmerSuppression,
    useCallback(() => setConfirmerSuppression(false), [setConfirmerSuppression]),
  );
  const supprimer = useSupprimer(pme.tenantId, faits, {
    onMutate: () => setRefusDeSuppression(null),
    onSuccess: () => p.surSupprimee(),
    onError: (e: unknown) => setRefusDeSuppression(texteDeLErreur(e, ou, t("common.error"))),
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

  /** La transmettre de l'espace privé, après confirmation : elle quitte le privé pour le cabinet. */
  const transmettreDuPrive = useEnvoyerDuPrive(pme.tenantId, faits, {
    onMutate: avantLeGeste,
    onSuccess: async (r) => {
      surErreur(null);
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
    /** Sans comptable lié, dit seulement quand la base a répondu (jamais pendant le chargement). */
    sansComptable: cabinet.isSuccess && !cabinet.data,
    envoiVers,
    siege,
    nomDuCabinet,
    motDuStatut,
    leSiege,
    auteurDuCircuit: p.auteurDuCircuit,
    supprimer,
    confirmerSuppression,
    setConfirmerSuppression,
    refusDeSuppression,
    versLaSociete,
    transmettre,
    transmettreDuPrive: cabinet.data ? transmettreDuPrive : null,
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
