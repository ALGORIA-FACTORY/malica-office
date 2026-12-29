/**
 * Le paiement en ligne, une logique pour deux écrans.
 *
 * La société paie depuis ses réglages, le cabinet depuis ses abonnements
 * (23 octobre 2026) : deux surfaces, deux habillages, mais une seule façon de
 * choisir le moyen et de revenir de la page du prestataire. Ce qui est vrai
 * vient de la base — le montant, les moyens, l'état ; ce qui fait foi au
 * retour, c'est la réponse du PRESTATAIRE, jamais le navigateur.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { office } from "@/verticals/malica-office/composition";
import type { MessageKey } from "@/i18n";
import type { MoyenDePaiement, PaiementEnLigne } from "@malica/socle/ports/repositories";

/**
 * Ce qu'on dit d'un paiement constaté. Une facture payée est réglée — si de
 * l'argent est entré : un « payé » du simulateur ne s'inscrit sur rien
 * (`impute` faux), et la facture reste due. Un abonnement (essai converti,
 * montée, année : `montee_demandee`) payé fait naître sa facture, réglée,
 * au paiement (D7) ; un « payé » simulé n'ouvre rien (recette B-05). Une
 * recharge ou un ancien acompte figureront sur la facture du mois.
 */
function phraseDuPaye(p: Pick<PaiementEnLigne, "objet" | "impute">): MessageKey {
  if (p.objet === "facture") {
    return p.impute
      ? "pme.reglages.paiement.factureReglee"
      : "pme.reglages.paiement.simuleSansEffet";
  }
  if (p.objet === "montee_demandee") {
    return p.impute
      ? "pme.reglages.paiement.factureReglee"
      : "pme.reglages.paiement.simuleSansEffet.abonnement";
  }
  return "pme.reglages.paiement.paye";
}

/** Le paiement à régler, les moyens de la base, et le geste qui ouvre la page de carte. */
export function useChoixDuMoyen(paiementId: string, ou: string) {
  const { t, locale } = useI18n();
  const [message, setMessage] = useState<string | null>(null);

  // Relue à chaque arrivée, même fraîche : le paiement qu'on vient de créer ailleurs
  // (« Passer à l'abonnement », une montée, une facture) n'est pas dans la liste gardée
  // en cache (recette B-01 du 3 décembre 2026).
  const paiements = useQuery({
    queryKey: ["mes-paiements"],
    queryFn: () => office().facturation.mesPaiements(),
    retry: false,
    refetchOnMount: "always",
  });
  const choix = useQuery({
    queryKey: ["moyens-de-paiement", locale],
    queryFn: () => office().facturation.moyensDePaiementEnLigne(locale),
    retry: false,
  });

  // À qui la facture s'adressera : le payeur, lu dans son compte (20261231310000). Sans matricule
  // ni adresse, la base refuse les CGV ; on les demande ici, par les portes d'organisation.
  const qc = useQueryClient();
  const payeur = useQuery({
    queryKey: ["facture-a", paiementId],
    queryFn: () => office().facturation.payeurDuPaiement(paiementId),
    retry: false,
  });
  const completerPayeur = useMutation({
    mutationFn: async (saisie: { matricule: string; adresse: string }) => {
      const f = payeur.data;
      if (!f) throw new Error("refus.facturation.coordonnees_incompletes");
      if (!f.matricule) {
        await office().identity.definirOrganisation({
          tenantId: f.tenant_id,
          name: f.nom,
          legalId: saisie.matricule,
          jurisdiction: f.juridiction,
        });
      }
      if (!f.adresse) await office().identity.poserAdresse(f.tenant_id, saisie.adresse);
    },
    onSuccess: async () => {
      setMessage(null);
      await qc.invalidateQueries({ queryKey: ["facture-a", paiementId] });
    },
    onError: (e: unknown) => setMessage(texteDeLErreur(e, ou, t("common.error"))),
  });
  const coordonneesCompletes = payeur.data?.complet === true;

  // La case des CGV (CGV, art. 2) : aucun moyen ne se choisit tant qu'elle n'est pas cochée ;
  // la version cochée part avec le paiement, et la base la garde (20261231260000).
  const [cgvAcceptees, accepterLesCgv] = useState(false);
  const cgv = choix.data?.cgv ?? null;

  const payer = useMutation({
    mutationFn: (moyen: string) => {
      if (!coordonneesCompletes) throw new Error("refus.facturation.coordonnees_incompletes");
      if (!cgv || !cgvAcceptees) throw new Error("refus.cgv.non_acceptees");
      return office().facturation.payerEnLigne(paiementId, moyen, cgv.id);
    },
    onSuccess: (r) => {
      if (r.paiement.etat === "paye") setMessage(t(phraseDuPaye(r.paiement)));
      else if (!r.ouvert) setMessage(t("pme.reglages.paiement.ferme"));
      else if (r.lien) window.location.assign(r.lien);
    },
    onError: (e: unknown) => setMessage(texteDeLErreur(e, ou, t("common.error"))),
  });

  /** Pourquoi un moyen ne se choisit pas ici, ou `null` s'il se choisit. */
  const empechement = (m: MoyenDePaiement): string | null =>
    !m.actif ? t("pme.payer.bientot") : !m.accepte ? t("pme.payer.indisponible") : null;

  const paiement = paiements.data?.find((p) => p.paiement_id === paiementId) ?? null;
  // Tant que la relecture court, une liste sans ce paiement ne prouve rien : on attend.
  const attente = paiements.isPending || choix.isPending || (!paiement && paiements.isFetching);

  return {
    paiements,
    choix,
    attente,
    paiement,
    prestataire: choix.data?.prestataire ?? null,
    /** Où virer tant que le paiement en ligne est fermé ; `null` si la tour ne l'a pas réglé. */
    virement: choix.data?.virement ?? null,
    payer,
    message,
    empechement,
    cgv,
    cgvAcceptees,
    accepterLesCgv,
    payeur,
    completerPayeur,
    coordonneesCompletes,
  };
}

/**
 * Revenu de la page du prestataire : l'adresse porte `?paiement=<id>`, et l'on
 * demande au PRESTATAIRE où en est le paiement — une fois, au montage. En
 * staging, `&simulateur=1` montre « payé » et « refusé » à la place d'une page
 * de carte.
 */
export function useRetourDuPrestataire(actif: boolean, ou: string, apres?: () => Promise<void>) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [retour, setRetour] = useState<string | null>(null);
  // Le verdict du prestataire, pour l'écran qui le montre en grand (D3, D4). `erreur` : il n'a pas
  // pu être lu, et l'écran propose de le redemander.
  const [verdict, setVerdict] = useState<"paye" | "refuse" | "attente" | "erreur" | null>(null);

  const ici = typeof window === "undefined" ? null : new URL(window.location.href);
  const revenu = ici?.searchParams.get("paiement") ?? null;
  const simulateur = ici?.searchParams.get("simulateur") === "1";

  const rafraichir = async () => {
    await apres?.();
    await qc.invalidateQueries({ queryKey: ["mes-paiements"] });
    await qc.invalidateQueries({ queryKey: ["reglements-a-payer"] });
    await qc.invalidateQueries({ queryKey: ["mes-factures"] });
  };

  const nonLu = (e: unknown) => {
    setVerdict("erreur");
    setRetour(texteDeLErreur(e, ou, t("common.error")));
  };

  const verifier = useMutation({
    mutationFn: (id: string) => office().facturation.verifierPaiement(id),
    onSuccess: async (p) => {
      setVerdict(p.etat === "paye" ? "paye" : p.etat === "refuse" ? "refuse" : "attente");
      setRetour(
        p.etat === "paye"
          ? t(phraseDuPaye(p))
          : p.etat === "refuse"
            ? t("pme.reglages.paiement.refuse")
            : t("pme.reglages.paiement.enAttente"),
      );
      await rafraichir();
    },
    onError: nonLu,
  });

  const simuler = useMutation({
    mutationFn: (p: { id: string; decision: "paye" | "refuse" }) =>
      office().facturation.simulerPaiement(p.id, p.decision),
    onSuccess: async (p) => {
      setVerdict(p.etat === "paye" ? "paye" : "refuse");
      setRetour(p.etat === "paye" ? t(phraseDuPaye(p)) : t("pme.reglages.paiement.refuse"));
      await rafraichir();
    },
    onError: nonLu,
  });

  const { mutate: verifierUneFois } = verifier;
  useEffect(() => {
    if (actif && revenu && !simulateur) verifierUneFois(revenu);
  }, [actif, revenu, simulateur, verifierUneFois]);

  /** Redemander l'état du paiement quand il n'a pas pu être lu ; `null` : rien à redemander. */
  const verifierANouveau =
    verdict === "erreur" && revenu && !simulateur ? () => verifierUneFois(revenu) : null;

  /** « Réessayer » : le verdict s'oublie, la page de choix revient. */
  const oublier = () => {
    setVerdict(null);
    setRetour(null);
  };

  return { revenu, simulateur, verifier, verifierANouveau, simuler, retour, verdict, oublier };
}
