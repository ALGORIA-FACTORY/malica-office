/**
 * La revue d'une pièce — l'écran où le comptable supervise, valide ou retourne.
 *
 * Écran du cabinet : la pièce à gauche, l'écriture à droite. Le comptable lit les valeurs
 * extraites avec leurs citations, voit l'écriture du Socle (comptabilisée, ou proposée,
 * ou la raison pour laquelle il n'en propose aucune), puis la comptabilise ou retourne la
 * pièce au client avec un motif. Il y inscrit aussi le règlement d'une pièce, répond à la
 * demande du client sur la pièce, et ouvre les preuves jointes.
 *
 * Aucun calcul n'est fait ici (R3) : écritures, contrôles et motifs de refus viennent du
 * Socle et de la base (`office.*`, `supervision.*`, `capture.dossier`). Un refus exige un
 * motif, parce qu'un retour sans motif n'apprend rien à celui qui l'a demandé. Une adresse
 * sans identifiant valide n'interroge pas la base.
 */
import {
  completerLaQualification,
  type QualificationDeRetenue,
} from "@malica/socle/use-cases/retenue-au-reglement";
import type { Citation, QueueItem } from "@malica/socle/ports/repositories";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createFileRoute,
  Link,
  useCanGoBack,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { ChevronLeft, Download, Eye } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { CorrectionsDeLaLecture } from "@/components/malica/corrections-de-la-lecture";
import { DetailEnExcel } from "@/components/malica/detail-en-excel";
import { Aide } from "@/components/malica/aide";
import { dansLOrdreVu, ordreDeLaRevue, retenirLOrdre } from "@/lib/ordre-de-revue";
import { useCrayonDeLaLecture } from "@/components/malica/crayon-de-la-lecture";
import { ApercuDePiece } from "@/components/malica/apercu-de-piece";
import { CeQueLeLecteurALu } from "@/components/malica/ce-que-le-lecteur-a-lu";
import { useCabinet, useMalicaPanel } from "@/components/malica/cabinet-context";
import { DocumentView } from "@/components/malica/document-view";
import { ControlesComptables } from "@/components/malica/controles-comptables";
import { CoursDuReglement } from "@/components/malica/cours-de-change";
import { LignesDEcriture } from "@/components/malica/lignes-d-ecriture";
import { ReevaluationALaCloture } from "@/components/malica/reevaluation-a-la-cloture";
import { CeQueDitLaFacture, type Reperage } from "@/components/malica/valeur-situee";
import { DoutesDeLecture } from "@/components/malica/doutes-de-lecture";
import { deviseAConfirmer } from "@/lib/devise-de-la-piece";
import { CIBLE_DES_GESTES, EcritureDuCabinet } from "@/components/malica/ecriture-du-cabinet";
import { EcritureDuConfrere } from "@/components/malica/ecriture-du-confrere";
import { PanneauRetourne, type RetourEnvoye } from "@/components/malica/envoye";
import { ImprimerLesPieces } from "@/components/malica/imprimer-les-pieces";
import { MotifDeLaDemande } from "@/components/malica/motif-de-la-demande";
import { PieceEnArchive } from "@/components/malica/piece-en-archive";
import {
  ContenuDeLaChemise,
  ControlesDeLaChemise,
  GestesDuReleve,
  RapprochementDuReleve,
  useEnvoiAuRapprochement,
} from "@/components/malica/revue-par-chemise";
import { VersionPrecedente } from "@/components/malica/version-precedente";
import { type MiseEnForme } from "@/lib/ecran-de-la-famille";
import { estUnReleve, titreDeLaChemise, toutEstRenseigne } from "@/lib/revue-par-chemise";
import { nomDeFichierDePiece } from "@/lib/nom-de-fichier";
import {
  EmptyState,
  InkCell,
  InkTable,
  InkTableRow,
  MalicaNote,
  SectionTitle,
} from "@/components/malica/office-ui";
import { useLimiteDuMotif } from "@/hooks/use-limite-du-motif";
import { useReevaluation } from "@/hooks/use-reevaluation";
import { jourDeLEcriture } from "@/lib/jour-de-l-ecriture";
import { useI18n, type Locale, type MessageKey } from "@/i18n";
import { sensDUneLigneDeReglement } from "@/lib/sens-d-un-reglement";
import {
  dateEnChiffres,
  momentDeLEnvoi,
  montant,
  montantASaisir,
  montantEtDevise,
  quantite,
} from "@/lib/lisible";
import { reponsesAuDernierRetour } from "@/lib/retour-du-cabinet";
import { D } from "@malica/socle/domain/decimal";
import { saisieDecimale } from "@malica/socle/saisie-decimale";
import { office } from "@/verticals/malica-office/composition";
import { depuisUniteMineure } from "@malica/socle/somme-decimale";
import type { CompteDuPlan, Ecriture } from "@malica/socle/ports/repositories";
import { seRevoitParSaChemise } from "@malica/socle/etat-de-la-revue";
import { GRILLE_DE_LA_PIECE_NON_RECONNUE } from "@malica/socle/vue-de-la-lecture";
import { STATUTS_PRECISABLES } from "@malica/socle/statut-de-la-piece";
import { ExtractV1 } from "@malica/socle/contracts/extract.v1";
import { composerLibelle } from "@malica/socle/engines/libelle";
import { A_TRAITER, statutCabinet } from "@malica/socle/statut-d-envoi";
import { faitsDuLibelle } from "@malica/socle/use-cases/libelle-de-piece";
import { leSensResteADemander } from "@malica/socle/sens-de-la-piece";

import {
  articlesDeLaLecture,
  libelleDeLAction,
  libelleDuChamp,
  libelleDuCode,
  signalementDuCabinet,
  libelleDuService,
} from "@/lib/champ-lisible";
import { montantDuTitre } from "@/lib/file-cabinet";
import { apresLaReponse } from "@/lib/demande-sur-piece";
import { doutesOuverts, LISTE_DES_DOUTES } from "@/lib/doutes-de-lecture";
import { direUnRefus, texteDeLErreur } from "@/lib/erreur-lisible";
import { estUnIdentifiant } from "@/lib/identifiant";

export const Route = createFileRoute("/_authenticated/cabinet/piece/$pieceId")({
  head: () => ({
    meta: [
      { title: "Revue d'une pièce — Malica Office" },
      {
        name: "description",
        content:
          "Pièce à gauche, écriture proposée à droite : citations, verdict, comptabilisation ou retour motivé.",
      },
      { property: "og:title", content: "Revue d'une pièce — Malica Office" },
      {
        property: "og:description",
        content:
          "Pièce à gauche, écriture proposée à droite : citations, verdict, comptabilisation ou retour motivé.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  /*
   * Une autre pièce, un autre écran : sans cela, le routeur garde le
   * composant et son état d'une pièce à l'autre (« Validée » affiché sur la
   * suivante, boutons disparus — audit du 27 octobre 2026).
   */
  remountDeps: ({ params }) => params,
  /*
   * La chemise d'où l'écriture libre s'ouvre (`ref.dossiers`, bibliothèque) : la saisie est
   * ouverte d'emblée, et la pièce réglée ramène à la chemise au lieu de la file.
   */
  validateSearch: (s: Record<string, unknown>): { chemise?: string; onglet?: "rapprochement" } => ({
    ...(typeof s["chemise"] === "string" && s["chemise"] ? { chemise: s["chemise"] } : {}),
    // L'aperçu d'un relevé, dans sa chemise, ouvre la revue sur son rapprochement.
    ...(s["onglet"] === "rapprochement" ? { onglet: "rapprochement" as const } : {}),
  }),
  component: CabinetReview,
});

const OU = "routes/_authenticated/cabinet.piece.$pieceId";

/** Les onglets de la colonne de droite, dans l'ordre de la maquette ; les contrôles en dernier. */
type OngletDeLaRevue =
  "contenu" | "rapprochement" | "ecriture" | "detail" | "reglements" | "journal" | "controles";

function CabinetReview() {
  const { pieceId } = Route.useParams();
  // Une adresse qui ne porte pas d'identifiant n'interroge pas la base.
  if (!estUnIdentifiant(pieceId)) return <PieceSansIdentifiant />;
  return <CabinetReviewDeLaPiece />;
}

function PieceSansIdentifiant() {
  const { t } = useI18n();
  return <EmptyState>{t("cab.review.nodoc")}</EmptyState>;
}

function CabinetReviewDeLaPiece() {
  const { pieceId } = Route.useParams();
  const { chemise, onglet: ongletDemande } = Route.useSearch();
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();
  /** L'onglet choisi ; `null` : celui que la pièce ouvre d'elle-même. */
  const [ongletChoisi, setVue] = useState<OngletDeLaRevue | null>(ongletDemande ?? null);
  // La barre de zoom de la pièce : fermée, comme la maquette ; « Ajuster » l'ouvre.
  const [ajuster, setAjuster] = useState(false);
  /** La zone que la personne a demandée ; `null` : aucune, la pièce éclaire le premier doute. */
  const [zoneVoulue, setZoneVoulue] = useState<{ piece: string; zone: Citation | null } | null>(
    null,
  );
  const clients = useQuery({
    queryKey: ["cab-clients", org.id],
    queryFn: () => office().supervision.listClients(org.id),
  });

  const [error, setError] = useState<string | null>(null);
  /**
   * Le retour au client vient de partir : le panneau « Retournée au client »
   * prend la place des écritures (maquette « Écran Envoyé », 27 octobre
   * 2026). Un état de la page — relue, la pièce change de statut, et le
   * composant qui a fait le geste disparaît.
   */
  const [retourEnvoye, setRetourEnvoye] = useState<RetourEnvoye | null>(null);
  // Le motif d'un refus. Exige par la base, et exige ici : un refus sans
  // motif n'apprend rien a celui qui a demande.
  const [noteDeRefus, setNoteDeRefus] = useState<string>("");
  const limiteDuMotif = useLimiteDuMotif();
  const [erreurDeReponse, setErreurDeReponse] = useState<string | null>(null);
  // Dans la coque native il n'y a pas de dossier de téléchargements qu'on
  // puisse ouvrir : on dit OÙ le fichier a été écrit. Un bouton qui semble ne
  // rien faire est pire que pas de bouton.
  const [cheminEnregistre, setCheminEnregistre] = useState<string | null>(null);
  /** La preuve dont l'apercu est ouvert. Une seule a la fois : l'ecran reste lisible. */
  const [preuveOuverte, setPreuveOuverte] = useState<string | null>(null);

  const dossier = useQuery({
    queryKey: ["piece", pieceId],
    queryFn: () => office().capture.dossier(pieceId),
  });

  const ecritures = useQuery({
    queryKey: ["ecritures", pieceId],
    queryFn: () => office().office.ecrituresForPiece(pieceId),
  });

  /**
   * Ce que le Socle propose pour cette pièce — ou la raison de son refus.
   *
   * ============================================== LE DÉFAUT QUI L'A FAIT NAÎTRE
   *
   * 13 octobre 2026. Sous « L'écriture du Socle », le cabinet lisait, sur six
   * pièces réelles sur six : « Aucune écriture comptabilisée sur cette pièce :
   * rien à superviser. » La phrase était vraie — aucune écriture n'était
   * comptabilisée — et sans valeur : le cabinet est là POUR superviser ce qui
   * ne passe pas tout seul.
   *
   * Ce que l'écran taisait existait pourtant, à portée d'un appel : la pièce
   * portait trois motifs, dont « montant illisible : « + 135,183 » ». Rien ne
   * les lisait.
   *
   * Désormais, à défaut d'écriture comptabilisée, l'écran montre celle que le
   * Socle PROPOSE, ou dit pourquoi il n'en propose aucune.
   */
  const proposition = useQuery({
    queryKey: ["proposition", pieceId, dossier.data?.extraction?.id ?? null],
    // L'archive d'un mandat terminé ne se propose plus rien (1.6).
    enabled: Boolean(dossier.data?.extraction) && !dossier.data?.archive,
    queryFn: () => office().office.propositionDePiece(pieceId),
  });
  // « Lu et prouvé » : le moteur a recalculé la pièce et la juge comptabilisable.
  const propositionProuvee =
    proposition.data?.ok === true && proposition.data.verdictCode === "comptabilisable";

  const motifs = useQuery({
    queryKey: ["rejet-motifs", locale],
    queryFn: () => office().supervision.motifs(locale),
  });

  /*
   * Le pack sert à TRADUIRE les moyens de paiement, et il est lu à la date de
   * la pièce : un cabinet peut retirer un moyen, et les pièces d'avant gardent
   * celui qu'elles portaient. La juridiction est celle du cabinet, faute de
   * mieux sur cet écran — la pièce, elle, ne porte pas la sienne.
   */
  /*
   * Les décimales de la devise viennent du pack, jamais d'un « / 1000 »
   * écrit ici : trois sont tunisiennes, et la première juridiction à deux
   * aurait affiché mille fois le montant payé (R4).
   */
  const packPaiements = useQuery({
    queryKey: ["ref-pack", org.jurisdiction],
    queryFn: () => office().referential.activePack(org.jurisdiction),
  });
  // Les codes de taxe du même pack, traduits : le taux d'une ligne se choisit là.
  const codesDeTaxe = useQuery({
    queryKey: ["tax-rates", packPaiements.data?.id, locale],
    enabled: Boolean(packPaiements.data),
    queryFn: () => office().referential.taxRates(packPaiements.data!.id, org.jurisdiction, locale),
    select: (taux) => [...new Map(taux.map((r) => [r.code, r])).values()],
  });
  // La date de la pièce quand elle a été lue ; à défaut aujourd'hui, et c'est
  // sans conséquence : cette date ne sert qu'à CHOISIR le libellé traduit d'un
  // moyen de paiement, jamais à ranger ou à calculer quoi que ce soit.
  const piecePourMoyens =
    (dossier.data?.extraction?.payload as { document_date?: string } | undefined)?.document_date ??
    new Date().toISOString().slice(0, 10);

  const audit = useQuery({
    queryKey: ["piece-audit", pieceId],
    queryFn: () => office().supervision.auditForPiece(pieceId),
  });

  // Le plan tel que CE cabinet le voit : le verbatim NC 01, les extensions
  // livrées, et les comptes qu'il a ouverts lui-même. C'est de là que le
  // libellé d'une ligne s'importe — jamais de la frappe de l'expert.
  /*
   * La file entière, pour situer cette pièce : son rang, la précédente, la
   * suivante. C'est l'ordre de la file du jour — le même que sur « Aujourd'hui ».
   */
  const navigate = useNavigate();
  /*
   * ============================================== REVENIR D'OÙ L'ON VIENT
   *
   * La pièce s'ouvre depuis la file du jour, la bibliothèque, les
   * propositions, le rapprochement… Le retour suit l'historique du routeur :
   * on revient à l'écran qui l'a ouverte, avec ses filtres. Sans historique
   * (lien ouvert directement), le lien mène à la file de revue.
   *
   * Précédente et suivante REMPLACENT l'entrée : parcourir la file ne doit
   * pas obliger à revenir pièce par pièce.
   */
  const router = useRouter();
  const peutRevenir = useCanGoBack();
  const file = useQuery({
    queryKey: ["cab-queue", org.id],
    queryFn: () => office().supervision.queue(org.id),
  });
  // L'ordre montré : celui que l'expert a vu en ouvrant la revue — gardé d'une
  // pièce à l'autre, sinon la file en cache —, pas celui que la base rend une
  // fois la pièce « Vue ».
  const [ordreVu, setOrdreVu] = useState<readonly string[] | null>(
    () =>
      ordreDeLaRevue(org.id, pieceId) ??
      qc.getQueryData<QueueItem[]>(["cab-queue", org.id])?.map((r) => r.pieceId) ??
      null,
  );
  useEffect(() => {
    if (ordreVu === null && file.data) setOrdreVu(file.data.map((r) => r.pieceId));
  }, [ordreVu, file.data]);
  useEffect(() => {
    if (ordreVu) retenirLOrdre(org.id, ordreVu);
  }, [org.id, ordreVu]);
  const fileDeRevue = useMemo(() => dansLOrdreVu(ordreVu, file.data ?? []), [ordreVu, file.data]);
  const rangDansLaFile = fileDeRevue.findIndex((r) => r.pieceId === pieceId);
  const dansLaFile = rangDansLaFile >= 0 ? (fileDeRevue[rangDansLaFile] ?? null) : null;
  // Ce que le client attend sur cette piece, s'il attend quelque chose. La
  // file le porte deja : pas de seconde requete pour une valeur en main.
  const demandeEnAttente = dansLaFile?.demandeEnAttente ?? null;
  const precedente = rangDansLaFile > 0 ? (fileDeRevue[rangDansLaFile - 1] ?? null) : null;
  const suivante = rangDansLaFile >= 0 ? (fileDeRevue[rangDansLaFile + 1] ?? null) : null;
  const aRevoir = fileDeRevue.filter((r) => A_TRAITER.has(r.statut));
  const traitees = fileDeRevue.filter((r) => !A_TRAITER.has(r.statut));
  const pieceATraiter = dansLaFile ? A_TRAITER.has(dansLaFile.statut) : true;
  const allerA = (id: string) =>
    void navigate({ to: "/cabinet/piece/$pieceId", params: { pieceId: id }, replace: true });
  // J et K : la pièce suivante et la précédente, hors d'un champ de saisie (raccourcis de la maquette).
  useEffect(() => {
    const surTouche = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const cible = e.target as HTMLElement | null;
      if (cible?.closest("input, textarea, select, [contenteditable='true']")) return;
      const vers = e.key === "j" ? suivante : e.key === "k" ? precedente : null;
      if (!vers) return;
      e.preventDefault();
      void navigate({
        to: "/cabinet/piece/$pieceId",
        params: { pieceId: vers.pieceId },
        replace: true,
      });
    };
    window.addEventListener("keydown", surTouche);
    return () => window.removeEventListener("keydown", surTouche);
  }, [navigate, suivante, precedente]);

  const plan = useQuery({
    queryKey: ["plan-cabinet", org.id],
    queryFn: () => office().parametrage.plan(org.id, null),
    staleTime: 5 * 60 * 1000,
  });

  useMalicaPanel(<MalicaNote>{t("cab.malica.review")}</MalicaNote>, [locale]);

  /**
   * Le cabinet tranche la demande du client, et l'accord FAIT la chose.
   *
   * Un accord de rappel remet la piece chez le dirigeant dans la meme
   * transaction, cote base : deux gestes separes laisseraient une demande
   * accordee sans effet, et personne ne saurait laquelle des deux verites
   * croire.
   */
  /** Ce qui accompagne la pièce : son reçu de paiement, ses justificatifs. */
  const joints = useQuery({
    queryKey: ["pieces-issues", pieceId],
    queryFn: () => office().capture.piecesIssuesDe(pieceId),
  });
  /*
   * Les documents que la PME a JOINTS à la pièce (un bon de livraison
   * demandé, planche 6) : à côté de la facture, sans télécharger l'archive.
   * La base ne rend que ceux qui sont transmis au cabinet.
   */
  const rattachees = useQuery({
    queryKey: ["rattachees", pieceId],
    queryFn: () => office().capture.piecesRattachees(pieceId),
  });
  const tousLesJoints = [
    ...(joints.data ?? []),
    ...(rattachees.data ?? []).filter((r) => !(joints.data ?? []).some((j) => j.id === r.id)),
  ];

  /**
   * COMMENT LA PIÈCE A ÉTÉ PAYÉE — ce que la PME transmet au cabinet.
   *
   * 11 octobre 2026 : « chaque opération ou doc le cabinet doit voir le moyen
   * de paiement et le reçu et peut les télécharger », et « le moyen de
   * paiement, photo ou information, transmis par la PME au cabinet ».
   *
   * La donnée était lisible par le cabinet — sa RLS couvre les dossiers sous
   * mandat — et aucun écran du cabinet ne la demandait. L'expert imputait donc
   * une facture sans savoir si elle avait été réglée en espèces ou par chèque,
   * alors que c'est cela qui décide du compte de trésorerie.
   */
  const parametres = useQuery({
    queryKey: ["socle-params", packPaiements.data?.id],
    queryFn: () => office().referential.socleParams(packPaiements.data!.id),
    enabled: !!packPaiements.data?.id,
    staleTime: 60 * 60 * 1000,
  });

  // `null` tant qu'on ne les a pas : on n'en suppose aucune (R4).
  const decimales = parametres.data?.moneyDecimals ?? null;

  const paiements = useQuery({
    queryKey: ["paiements", pieceId],
    queryFn: () => office().capture.paiementsDUnePiece(pieceId),
  });
  // Une facture en devise ouverte à la dernière clôture : sa réévaluation suit ses règlements.
  const reevaluation = useReevaluation(pieceId);
  // Vivant : tout règlement qui porte encore un effet, ou un geste (l'annulation à inscrire).
  const vivants = (paiements.data ?? [])
    .filter((p) => !p.eteint || p.annulationAInscrire)
    // L'annulation qui attend passe d'abord : le nouveau règlement s'inscrit après elle.
    .sort((a, b) => Number(!a.annulationAInscrire) - Number(!b.annulationAInscrire));
  const annulationEnAttente = vivants.some((p) => p.annulationAInscrire);
  const enOrdre = annulationEnAttente && vivants.some((p) => !p.annulationAInscrire);
  const annules = (paiements.data ?? []).filter((p) => p.eteint && !p.annulationAInscrire);
  const [annulesOuverts, setAnnulesOuverts] = useState(false);
  const [signalementsOuverts, setSignalementsOuverts] = useState(true);
  /** Ce que le client a répondu au dernier retour : sur la pièce et dans son journal. */
  const reponses = reponsesAuDernierRetour(audit.data ?? []);

  /**
   * Les moyens du pack, traduits, à la date de la pièce.
   *
   * Le code `cheque_banque` affiché tel quel serait un identifiant machine à
   * l'écran — le défaut « ISSUER » du 5 octobre, sous un autre nom.
   */
  const moyens = useQuery({
    queryKey: ["moyens-paiement", packPaiements.data?.id, locale, piecePourMoyens],
    queryFn: () =>
      office().referential.moyensDePaiement(packPaiements.data!.id, locale, piecePourMoyens),
    enabled: !!packPaiements.data?.id,
    staleTime: 60 * 60 * 1000,
  });
  const libelleDuMoyen = (code: string) =>
    (moyens.data ?? []).find((m) => m.code === code)?.libelle ?? code;

  /** Les types de document du référentiel, traduits — pour NOMMER un joint. */
  const typesDoc = useQuery({
    queryKey: ["types-document", locale],
    queryFn: () => office().referential.typesDeDocument(locale),
    staleTime: 60 * 60 * 1000,
  });
  const nomDuType = (code: string | null) =>
    code ? ((typesDoc.data ?? []).find((ty) => ty.code === code)?.libelle ?? null) : null;

  /**
   * Sortir la pièce de l'écran.
   *
   * Les octets sont déjà là — l'affichage les a chargés. Le nom donné au
   * fichier porte la référence du document quand elle a été lue : un dossier
   * de déclaration qui reçoit douze fichiers « piece.pdf » est un dossier
   * qu'on ne peut pas relire.
   */
  const telecharger = useMutation({
    mutationFn: async () => {
      const octets = await office().capture.apercu(pieceId);
      if (!octets) throw new Error(t("cab.biblio.missing"));
      const payload = dossier.data?.extraction?.payload as
        { references?: Record<string, string> } | undefined;
      const ref = payload?.references
        ? Object.values(payload.references).find((v) => v && v.trim().length > 0)
        : null;
      const { enregistrerUnFichier } = await import("@/capabilities/enregistrer-un-fichier");
      const { chemin } = await enregistrerUnFichier(
        octets,
        nomDeFichierDePiece(ref ?? null, pieceId, octets.type),
      );
      return chemin;
    },
    onSuccess: (chemin) => setCheminEnregistre(chemin),
    onError: (e: unknown) =>
      setError(
        texteDeLErreur(e, "routes/_authenticated/cabinet.piece.$pieceId", t("common.error")),
      ),
  });

  /**
   * Et un document joint — le reçu, un talon.
   *
   * Ses octets ne sont pas chargés : on les demande à la lecture du dossier de
   * CETTE pièce-là, par la même route sous RLS. Les précharger tous rendrait
   * l'écran lent pour un geste qu'on fait rarement.
   */
  const telechargerUnJoint = useMutation({
    mutationFn: async (jointId: string) => {
      const d = await office().capture.dossier(jointId);
      const octets = await office().capture.apercu(jointId);
      if (!octets) throw new Error(t("cab.biblio.missing"));
      const { enregistrerUnFichier } = await import("@/capabilities/enregistrer-un-fichier");
      const { chemin } = await enregistrerUnFichier(
        octets,
        nomDeFichierDePiece(nomDuType(d.piece.documentKind), jointId, octets.type),
      );
      return chemin;
    },
    onSuccess: (chemin) => setCheminEnregistre(chemin),
    onError: (e: unknown) =>
      setError(
        texteDeLErreur(e, "routes/_authenticated/cabinet.piece.$pieceId", t("common.error")),
      ),
  });

  const repondre = useMutation({
    mutationFn: async ({ accorde }: { accorde: boolean }) => {
      const objet = demandeEnAttente!;
      await office().collab.repondreSurPiece(
        pieceId,
        objet,
        accorde,
        accorde ? null : noteDeRefus.trim(),
      );
      return { objet, accorde };
    },
    onMutate: () => setErreurDeReponse(null),
    onSuccess: async ({ objet, accorde }) => {
      setNoteDeRefus("");
      /*
       * UNE PIÈCE EFFACÉE NE SE REGARDE PLUS (audit du 25 octobre 2026).
       *
       * La suppression accordée efface la pièce : rester ici montrait une
       * page fantôme, chaque appel répondant 404. On passe à la suivante de
       * la file, ou à la file elle-même — AVANT de relire, pour ne pas
       * redemander ce qui n'existe plus.
       */
      const ensuite = apresLaReponse(objet, accorde, suivante?.pieceId ?? null);
      if (ensuite) {
        if (ensuite === "file") void navigate({ to: "/cabinet", replace: true });
        else allerA(ensuite.piece);
        qc.removeQueries({ queryKey: ["piece", pieceId] });
      }
      await qc.invalidateQueries();
    },
    // Un refus de la base se lit ici, sous les boutons qui l'ont provoqué :
    // l'écran ne disait rien, et le cabinet recliquait.
    onError: (e: unknown) =>
      setErreurDeReponse(
        texteDeLErreur(e, "routes/_authenticated/cabinet.piece.$pieceId", t("common.error")),
      ),
  });

  /*
   * ============================================== OUVRIR, C'EST VOIR
   *
   * « Malica sans blocage », §4 : ouvrir une pièce la dit « Vue », et le
   * client lit « Vue par {cabinet} ». Un fait, posé une fois par envoi : la
   * base rend la même vue si l'on rouvre. Une panne ne gêne pas l'écran —
   * elle va au journal, et la pièce se travaille quand même.
   */
  const voir = useMutation({
    mutationFn: () => office().supervision.voir(pieceId),
    onSuccess: async ({ deja }) => {
      if (deja) return;
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["piece", pieceId] }),
        qc.invalidateQueries({ queryKey: ["cab-queue", org.id] }),
      ]);
    },
    onError: (e: unknown) =>
      void texteDeLErreur(e, "routes/_authenticated/cabinet.piece.$pieceId", ""),
  });
  const aOuvrir =
    dossier.data?.piece.vis === "partage" &&
    !dossier.data.piece.remplaceePar &&
    // Lire son archive n'est pas « voir » la pièce d'un client (1.6).
    !dossier.data.archive;
  const { mutate: marquerVue } = voir;
  useEffect(() => {
    if (aOuvrir) marquerVue();
  }, [aOuvrir, marquerVue]);

  /*
   * CE QUE LA LECTURE A TROUVÉ, pour une pièce qui n'est pas une facture (maquette « Revue par
   * chemise », 24 décembre 2026) : un relevé montrait une revue de facture. `revue` : la vue de la
   * comptabilité, avec les champs que le type attend même quand rien n'a été lu.
   */
  const lue = useQuery({
    queryKey: ["vue-de-la-lecture", pieceId, locale, "revue"],
    queryFn: () => office().capture.vueDeLaLecture(pieceId, locale, { revue: true }),
    enabled: Boolean(dossier.data) && !dossier.data?.archive && !dossier.data?.piece.remplaceePar,
  });
  const clientDeLaPiece =
    clients.data?.find((c) => c.tenantId === dossier.data?.piece.tenantId) ?? null;
  const releveLu = useQuery({
    queryKey: ["releve-lu", pieceId],
    queryFn: () => office().banque.releveLu(dossier.data!.piece.tenantId, pieceId),
    enabled: Boolean(lue.data && estUnReleve(lue.data)),
  });
  const envoi = useEnvoiAuRapprochement({
    pieceId,
    client: clientDeLaPiece,
    onEnvoye: () => setVue("rapprochement"),
  });
  const crayon = useCrayonDeLaLecture({
    pieceId,
    corrigible:
      STATUTS_PRECISABLES.has(dossier.data?.piece.status ?? "") &&
      !(ecritures.data ?? []).some((e) => e.vivante) &&
      (releveLu.data?.importees ?? []).length === 0,
    devise: clientDeLaPiece?.currency ?? "",
    decimales,
    ou: OU,
    enRevue: true,
  });

  if (dossier.isPending) {
    return <p className="text-sm text-muted-foreground">{t("common.loading")}</p>;
  }
  if (!dossier.data) return <EmptyState>{t("cab.review.nodoc")}</EmptyState>;

  const { piece, contenu, extraction } = dossier.data;

  /*
   * ============================================== UNE VERSION PRÉCÉDENTE
   *
   * Le client a repris la photo : celle-ci est gelée, et tout geste sur elle
   * serait refusé (`refus.piece.remplacee`). Une notification ancienne y mène
   * pourtant. On la montre, sans aucune action, et le chemin vers la photo qui
   * fait foi — le même avis que côté PME.
   */
  if (piece.remplaceePar) {
    return (
      <div className="space-y-6">
        <header className="flex flex-wrap items-center gap-4 border-b border-border pb-4">
          <Link
            to="/cabinet"
            onClick={(e) => {
              if (!peutRevenir) return;
              e.preventDefault();
              router.history.back();
            }}
            aria-label={t("cab.review.back")}
            title={t("cab.review.back")}
            className="flex h-11 w-11 lg:h-[34px] lg:w-[34px] shrink-0 items-center justify-center border border-border bg-card hover:bg-accent"
          >
            ←
          </Link>
          <h1 className="min-w-0 flex-1 truncate text-[22px] font-semibold leading-tight tracking-[-0.02em]">
            {t("piece.versionPrecedente.titre")}
          </h1>
        </header>
        <VersionPrecedente
          className="flex items-start gap-3 border border-s-[3px] border-border bg-card p-4 text-[13px] [&_button]:mt-3 [&_button]:h-9 [&_button]:border [&_button]:border-foreground [&_button]:bg-foreground [&_button]:px-3 [&_button]:font-medium [&_button]:text-background"
          onVoir={() => allerA(piece.versionCourante)}
        />
        {contenu ? (
          <DocumentView contenu={contenu} highlight={null} label={t("cab.review.document")} />
        ) : null}
      </div>
    );
  }

  /*
   * ============================================== L'ARCHIVE D'UN MANDAT TERMINÉ
   *
   * Règle 10 du 16 octobre 2026 : la comptabilité qui a travaillé garde ce
   * qu'elle a pris en charge, en lecture seule. La pièce, son fichier, ses
   * écritures — et aucun geste : la base les refuserait tous.
   */
  if (dossier.data.archive) {
    return (
      <PieceEnArchive
        retour={
          <Link
            to="/cabinet/bibliotheque"
            search={{ client: piece.tenantId }}
            aria-label={t("cab.review.back")}
            title={t("cab.review.back")}
            className="flex h-11 w-11 lg:h-[34px] lg:w-[34px] shrink-0 items-center justify-center border border-border bg-card hover:bg-accent"
          >
            ←
          </Link>
        }
        mandatClosLe={dossier.data.archive.mandatClosLe}
        contenu={contenu}
        ecritures={ecritures.data ?? []}
        telechargement={telecharger.isPending}
        onTelecharger={() => telecharger.mutate()}
        enregistreSous={cheminEnregistre}
        imprimer={
          <ImprimerLesPieces
            cabinetId={org.id}
            pieces={[pieceId]}
            portee="piece"
            nom={clients.data?.find((c) => c.tenantId === piece.tenantId)?.name ?? piece.tenantId}
            titre={clients.data?.find((c) => c.tenantId === piece.tenantId)?.name ?? ""}
            libelle={t("cab.biblio.imprimer")}
          />
        }
      />
    );
  }

  const articles =
    (
      extraction?.payload as
        | {
            articles?: Array<{
              designation: string;
              quantity: string | null;
              unit_price_ht: string | null;
              unit_price_ttc: string | null;
              total_ht: string | null;
            }>;
          }
        | undefined
    )?.articles ?? [];
  // Ce qui situe la pièce en tête du classeur du détail : sa référence lue et son émetteur.
  const lecture = extraction?.payload as
    { references?: Record<string, string>; issuer?: string } | undefined;
  const referenceLue =
    Object.values(lecture?.references ?? {}).find((v) => v && v.trim().length > 0) ?? null;
  // L'écriture qu'on lit et qu'on force : la vivante, jamais une
  // contre-passation ni un règlement (ANO-CAB-005, ANO-FC-012).
  const vivante = (ecritures.data ?? []).find((e) => e.vivante) ?? null;
  // Le mot du cabinet, dérivé au Socle — le même que dans la file.
  const statut = statutCabinet({ status: piece.status, suivi: dossier.data.suivi });
  // Le libellé que Malica propose pour cette pièce, s'il est composable.
  // Une lecture partielle ne compose rien : on ne devine pas une contrepartie.
  const libellePropose = (() => {
    const lu = ExtractV1.safeParse(dossier.data?.extraction?.payload);
    return lu.success ? composerLibelle(faitsDuLibelle(lu.data)) : null;
  })();
  // Ce que la lecture a relevé, pour nommer la pièce dans la décision.
  const luPourDecision = extraction?.payload as
    { issuer?: string; currency?: string; totals?: { ttc?: string | null } } | undefined;
  /** « ÉMETTEUR · montant devise », tel que lu — la décision et le panneau du retour. */
  // Le montant est celui de la file quand elle connaît la pièce (CAB-44) : un
  // seul chiffre, pas le total brut de la lecture que le jugement n'a pas retenu.
  const montantDuTitreLu = montantDuTitre(dansLaFile, luPourDecision?.totals?.ttc);
  const titreDeLaPiece = [
    luPourDecision?.issuer,
    montantDuTitreLu
      ? `${montant(montantDuTitreLu, locale)} ${luPourDecision?.currency ?? ""}`.trim()
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
  // La date lue sur la pièce, pour une écriture saisie à la main.
  const dateLue = (extraction?.payload as { document_date?: string } | undefined)?.document_date;
  /*
   * ============================================== LE SENS SE TRANCHE ICI
   *
   * Décision du dirigeant, 29 octobre 2026 : un achat ou une vente que la
   * lecture ne tranche pas, ou qu'elle contredit (l'émetteur lu n'est pas
   * celui qu'attend le sens lu), se décide au cabinet — jamais à la PME, qui
   * ne confirme rien. Tant qu'aucune personne n'a établi le type et qu'aucune
   * écriture ne vit, et que le Socle ne propose rien pour cette raison, le
   * comptable tranche en un geste. Le type qui porte une écriture vient du
   * référentiel (`porteEcriture`), jamais d'un code écrit ici.
   */
  const sensLu =
    (extraction?.payload as { document_kind?: string | null } | undefined)?.document_kind ?? null;
  const porteEcriture = (code: string | null) =>
    Boolean(code && (typesDoc.data ?? []).find((ty) => ty.code === code)?.porteEcriture);
  const sensATrancher =
    vivante === null &&
    piece.documentKindStatut !== "confirme" &&
    proposition.data?.ok === false &&
    ((proposition.data.controlesEnDefaut ?? []).includes("sens_de_la_piece") ||
      /*
       * Le Socle dit « à compléter — type » (recette du 2 novembre 2026) :
       * la PME avait DÉCLARÉ un achat, la lecture n'a rien tranché, et le type
       * déclaré n'est pas un type établi. Les boutons Achat / Vente restaient
       * cachés parce qu'un type était déclaré ; c'est pourtant au cabinet de
       * l'établir.
       */
      (proposition.data.aCompleter ?? []).includes("type") ||
      leSensResteADemander({ sensLu, typeDeclare: piece.coteDeclare ?? piece.documentKind }));
  /*
   * Forcer ne dépend jamais du sens : un type qui ne porte pas d'écriture (un
   * ticket, un relevé, aucun) se choisit dans la saisie, comme un type que la
   * lecture n'a pas reconnu (R2).
   */
  const typeAEtablir =
    piece.documentKind === null || (typesDoc.isSuccess && !porteEcriture(piece.documentKind));
  /*
   * Un type sans proposition qui admet une écriture libre (un PV, une déclaration...) : la
   * proposition est grisée et le comptable ouvre la saisie d'un interrupteur, dans le journal que
   * le référentiel donne à ce type (décision du 14 décembre 2026).
   */
  const typeDeLaPiece = (typesDoc.data ?? []).find((ty) => ty.code === piece.documentKind);
  const libre =
    piece.documentKind && typeDeLaPiece?.issue === "libre" && typeDeLaPiece.journalLibre
      ? {
          type: piece.documentKind,
          journal: typeDeLaPiece.journalLibre,
          // Une note justificative n'existe que pour son écriture, et « Écriture libre » vient
          // d'être demandée depuis une chemise : la saisie s'ouvre d'emblée.
          ouverte: typeDeLaPiece.etabliParMalica || chemise !== undefined,
        }
      : null;

  // Ce que la lecture signale, regroupé par cause : la pastille « À vérifier » en tête de la pièce.
  const signalements = extraction ? grouperLesSignalements(extraction.flags) : [];
  /** Les champs déjà réglés par une personne : ils ne se redemandent pas. */
  const corriges = new Set((proposition.data?.champsCorriges ?? []).map((c) => c.champ));
  const aVerifier = doutesOuverts(proposition.data?.champsAVerifier ?? [], corriges);
  // Où chaque champ a été lu ; le premier doute s'éclaire dès l'ouverture, sans déplacer l'écran.
  const citations = new Map(dossier.data.citations.map((c) => [c.field, c]));
  const demandee = zoneVoulue?.piece === pieceId ? zoneVoulue : null;
  const reperage: Reperage = {
    zone: demandee
      ? demandee.zone
      : vivante === null
        ? (citations.get(aVerifier[0] ?? "") ?? null)
        : null,
    voir: (zone) => setZoneVoulue({ piece: pieceId, zone }),
  };
  const nombreDeReglements = (paiements.data ?? []).length + tousLesJoints.length;
  /*
   * Une pièce de chemise a son écran : un type qui n'est pas une facture (`ref.document_types`),
   * lu, et sans articles. Tout le reste garde la revue d'une facture, inchangée.
   */
  const typeDeChemise =
    typeDeLaPiece !== undefined &&
    seRevoitParSaChemise(typeDeLaPiece.issue ?? null, Boolean(typeDeLaPiece.dossierSiVente));
  // Sans type retenu, la grille que la lecture a reconnue parle, si elle a un écran à elle.
  const deChemise =
    typeDeChemise ||
    (piece.documentKind === null &&
      lue.data?.ecran != null &&
      lue.data.grille !== GRILLE_DE_LA_PIECE_NON_RECONNUE);
  const vueDeLaChemise =
    deChemise && lue.data && (lue.data.groupes.length > 0 || lue.data.rangees.length > 0)
      ? estUnReleve(lue.data) || articles.length === 0
        ? lue.data
        : null
      : null;
  const vueEnAttente = typeDeChemise && lue.isPending && lue.isFetching;
  const releve = releveLu.data ?? null;
  const releveEnRevue = vueDeLaChemise !== null && estUnReleve(vueDeLaChemise);
  // Un relevé n'a pas d'écriture à lui : l'onglet n'existe que s'il en porte une, ou si on la demande.
  const avecEcriture = !releveEnRevue || chemise !== undefined || vivante !== null;
  const vue: OngletDeLaRevue =
    ongletChoisi === "rapprochement" && !releveEnRevue
      ? vueDeLaChemise
        ? "contenu"
        : "ecriture"
      : (ongletChoisi ?? (vueDeLaChemise && chemise === undefined ? "contenu" : "ecriture"));
  const mise: MiseEnForme = {
    t,
    locale,
    devise: clientDeLaPiece?.currency ?? "",
    jour: (iso) => (iso ? dateEnChiffres(iso, locale) : null),
  };
  const enTete = vueDeLaChemise
    ? titreDeLaChemise(vueDeLaChemise, mise, typeDeLaPiece?.libelle ?? null)
    : null;
  // Un montant sans devise ne se dit pas : le titre dit ce qui manque.
  const suiteDuTitre =
    vivante === null && deviseAConfirmer(proposition.data)
      ? t("cab.devise.enTitre")
      : enTete
        ? enTete.suite
        : dansLaFile?.libelle;
  const chemiseLue = releveEnRevue
    ? (releve?.importable ?? false)
    : vueDeLaChemise !== null && toutEstRenseigne(vueDeLaChemise);
  const resteALettrer = (releve?.importees ?? []).filter((l) => l.status !== "rapprochee").length;
  const onglets: Array<{ id: OngletDeLaRevue; libelle: string; n: number | null }> = [
    ...(vueDeLaChemise
      ? [
          {
            id: "contenu" as const,
            libelle: typeDeLaPiece?.libelle ?? t("cab.revue.piece"),
            n: vueDeLaChemise.rangees.length || null,
          },
        ]
      : []),
    ...(releveEnRevue
      ? [
          {
            id: "rapprochement" as const,
            libelle: t("cab.revue.rappro"),
            n: resteALettrer || null,
          },
        ]
      : []),
    ...(avecEcriture
      ? [{ id: "ecriture" as const, libelle: t("cab.review.onglet.ecriture"), n: null }]
      : []),
    ...(vueDeLaChemise
      ? []
      : [
          {
            id: "detail" as const,
            libelle: t("cab.review.contenu.articles"),
            n: articles.length + signalements.length || null,
          },
        ]),
    // Une pièce de chemise n'a de règlements que si l'on y en a joint.
    ...(vueDeLaChemise && nombreDeReglements === 0 && !reevaluation.data
      ? []
      : [
          {
            id: "reglements" as const,
            libelle: t("cab.review.contenu.paiements"),
            n: nombreDeReglements || null,
          },
        ]),
    { id: "journal", libelle: t("cab.review.audit"), n: (audit.data ?? []).length || null },
    { id: "controles", libelle: t("cab.biblio.fiscal"), n: null },
  ];

  /** La pièce est réglée : la chemise d'où elle vient, sinon la suivante de la file. */
  const allerALaSuite = () =>
    chemise
      ? void navigate({
          to: "/cabinet/bibliotheque",
          search: { client: piece.tenantId, dossier: chemise },
          resetScroll: false,
        })
      : suivante
        ? allerA(suivante.pieceId)
        : void navigate({ to: "/cabinet" });

  /*
   * La revue d'une pièce selon la maquette du 13 décembre 2026 : l'en-tête dit
   * le client, le rang dans la file et l'arrivée, puis l'émetteur ; la pièce à
   * gauche, l'écriture et ses onglets à droite, les gestes en barre au bas.
   */
  return (
    <div className="cb-revue-ecran space-y-5">
      <header className="cb-revue-tete">
        <Link
          to="/cabinet"
          onClick={(e) => {
            if (!peutRevenir) return;
            e.preventDefault();
            router.history.back();
          }}
          aria-label={t("cab.review.back")}
          title={t("cab.review.back")}
          className="cb-revue-retour"
        >
          <ChevronLeft className="h-4 w-4 rtl:rotate-180" aria-hidden />
        </Link>
        <div className="cb-revue-entete">
          <p className="cb-revue-fil">
            {dansLaFile?.clientName ?? t("cab.review.ref")}
            {rangDansLaFile >= 0 ? (
              <>
                {" · "}
                <span className="num">
                  {t("cab.review.rank", { n: rangDansLaFile + 1, total: fileDeRevue.length })}
                </span>
              </>
            ) : null}
            {dansLaFile ? (
              <>
                {" · "}
                {t("cab.jour.recueLe", { date: jourDeLEcriture(dansLaFile.envoyeeLe, locale) })}
              </>
            ) : null}
            {/*
             * « Pas une pièce, c'est un dossier si on rattache le paiement »
             * (le dirigeant, 19 octobre 2026). La facture et son règlement
             * arrivent ensemble ; l'en-tête le dit.
             */}
            {(paiements.data ?? []).some((p) => !p.eteint) ? (
              <> · {t("cab.review.dossier")}</>
            ) : null}
          </p>
          <h1 className="cb-revue-titre">
            {enTete?.titre ??
              luPourDecision?.issuer ??
              dansLaFile?.clientName ??
              t("cab.review.title")}
            {suiteDuTitre ? <span className="cb-revue-titre-suite"> · {suiteDuTitre}</span> : null}
          </h1>
          {/*
           * Une pièce qui en répète une autre arrivée avant (staging, 30
           * octobre 2026). Un mot et le lien vers l'autre ; le pourquoi dans
           * le i. Rien n'est supprimé : la PME décide.
           */}
          {dansLaFile?.doublonDe ? (
            <p className="mt-1.5 flex items-center gap-2 text-[12px]">
              <span className="cb-etiq" data-ton="am">
                {t("cab.file.doublon")}
              </span>
              <Link
                to="/cabinet/piece/$pieceId"
                params={{ pieceId: dansLaFile.doublonDe }}
                className="font-medium underline underline-offset-4"
              >
                {t("cab.doublon.voir")}
              </Link>
              <Aide
                titre={t("cab.file.doublon")}
                paragraphes={[{ texte: t("cab.doublon.aide") }]}
              />
            </p>
          ) : null}
        </div>
        <nav className="cb-seg cb-revue-file" aria-label={t("cab.review.ref")}>
          {/*
           * La file en deux groupes, comme la maquette : ce qui reste à revoir et ce qui est
           * traité. Le groupe de la pièce ouverte est allumé ; l'autre mène à sa première pièce.
           * Le journal du jour ferme la rangée. J et K passent d'une pièce à l'autre.
           */}
          {(
            [
              ["aRevoir", aRevoir],
              ["traitees", traitees],
            ] as const
          ).map(([groupe, liste]) => {
            const ici = groupe === "aRevoir" ? pieceATraiter : !pieceATraiter;
            const cible = liste[0];
            return (
              <button
                key={groupe}
                type="button"
                aria-pressed={ici}
                disabled={!ici && !cible}
                onClick={() => !ici && cible && allerA(cible.pieceId)}
              >
                {t(`cab.review.${groupe}`, { n: liste.length })}
              </button>
            );
          })}
          <Link to="/cabinet/journal" search={{ client: piece.tenantId }}>
            {t("cab.nav.journal")}
          </Link>
        </nav>
      </header>

      {/*
       * ====================== CE QUE LE CLIENT DEMANDE PASSE AVANT TOUT LE RESTE
       *
       * 11 octobre 2026 : « le rappel de la pièce doit être approuvé par le
       * cabinet ». J'avais livré la demande et le bouton côté PME, et aucun
       * écran pour y répondre — on pouvait demander, personne ne pouvait
       * trancher. Le trou est de moi.
       *
       * Elle est EN TÊTE de la pièce, pas au bas : un client qui attend une
       * réponse attend sur un geste que le comptable ne doit pas chercher.
       *
       * Et le refus exige sa note, ici comme en base. Un refus sans motif
       * n'apprend rien à celui qui a demandé, et la question reviendra la
       * semaine suivante.
       */}
      {demandeEnAttente ? (
        <div className="mb-6 border border-s-[3px] border-border border-s-signal-warn bg-card p-4">
          <p className="text-[13px] font-medium">
            {t(demandeEnAttente === "rappel" ? "cab.demande.rappel" : "cab.demande.suppression", {
              client: dansLaFile?.clientName ?? "",
            })}
          </p>
          <MotifDeLaDemande motif={dansLaFile?.demandeMotif} />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => repondre.mutate({ accorde: true })}
              disabled={repondre.isPending}
              className="h-9 border border-foreground bg-foreground px-3 text-[13px] font-medium text-background disabled:opacity-40"
            >
              {t("cab.demande.accorder")}
            </button>
            <input
              dir="auto"
              value={noteDeRefus}
              onChange={(e) => setNoteDeRefus(e.target.value)}
              maxLength={limiteDuMotif}
              aria-label={t("cab.demande.motif")}
              placeholder={t("cab.demande.motif")}
              className="h-9 min-w-[220px] flex-1 border border-border bg-background px-2 text-[13px]"
            />
            <button
              type="button"
              onClick={() => repondre.mutate({ accorde: false })}
              disabled={repondre.isPending || noteDeRefus.trim().length === 0}
              className="h-9 border border-border px-3 text-[13px] font-medium disabled:opacity-40"
            >
              {t("cab.demande.refuser")}
            </button>
          </div>
          {erreurDeReponse ? (
            <p role="alert" className="mt-2 text-[12px] text-signal-warn">
              {erreurDeReponse}
            </p>
          ) : null}
        </div>
      ) : null}

      {/*
       * Ce que le client a répondu au retour (recette du 11 novembre 2026) : la
       * réponse n'était lisible que dans les alertes. Elle se lit sur la pièce,
       * avec son texte, qu'elle ait été renvoyée ou non.
       */}
      {reponses.length > 0 ? (
        <div className="mb-6 border border-s-[3px] border-border border-s-signal-warn bg-card p-4">
          <p className="text-[13px] font-medium">{t("cab.review.reponse")}</p>
          <ul className="mt-2 grid gap-2">
            {reponses.map((r) => (
              <li key={r.id} className="text-[13px]">
                <q>{r.texte}</q>
                <span className="num ms-2 text-[12px] text-muted-foreground">
                  {momentDeLEnvoi(r.le, locale).quand}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="cb-revue-corps">
        <section className="cb-revue-piece" aria-label={t("cab.review.document")}>
          <div className="cb-revue-outils">
            <span className="flex flex-wrap items-center gap-2">
              {vueDeLaChemise ? (
                <span className="cb-etiq" data-ton={chemiseLue ? "ok" : "am"}>
                  {t(
                    !chemiseLue
                      ? "cab.revue.aCompleter"
                      : releveEnRevue
                        ? "cab.review.luEtProuve"
                        : "cab.revue.lu",
                  )}
                </span>
              ) : propositionProuvee ? (
                <span className="cb-etiq" data-ton="az" data-contour="">
                  {t("cab.review.luEtProuve")}
                </span>
              ) : null}
              {vueDeLaChemise === null && aVerifier.length > 0 ? (
                <button
                  type="button"
                  className="cb-etiq"
                  data-ton="am"
                  onClick={() => {
                    setVue("ecriture");
                    requestAnimationFrame(() =>
                      document
                        .getElementById(LISTE_DES_DOUTES)
                        ?.scrollIntoView({ behavior: "smooth", block: "center" }),
                    );
                  }}
                >
                  {t("cab.dos.questions.a_verifier")} ·{" "}
                  <span className="num">{aVerifier.length}</span>
                </button>
              ) : null}
            </span>
            <span className="ms-auto flex items-center gap-2">
              {contenu ? (
                <button
                  type="button"
                  aria-pressed={ajuster}
                  onClick={() => setAjuster((a) => !a)}
                  className="cb-lien-doux"
                >
                  {t("cab.review.ajuster")}
                </button>
              ) : null}
              {contenu ? (
                <button
                  type="button"
                  onClick={() => telecharger.mutate()}
                  disabled={telecharger.isPending}
                  className="cb-lien-doux"
                >
                  {telecharger.isPending ? t("common.loading") : t("cab.review.telecharger")}
                </button>
              ) : null}
            </span>
          </div>
          {cheminEnregistre ? (
            <p className="text-[12px] text-text-2">
              {t("cab.review.enregistre", { chemin: cheminEnregistre })}
            </p>
          ) : null}
          {contenu ? (
            <DocumentView
              contenu={contenu}
              highlight={reperage.zone}
              suivre={demandee !== null}
              label={t("cab.review.document")}
              attente={<ApercuDePiece pieceId={piece.id} />}
              barre={ajuster}
            />
          ) : (
            <p className="border border-border bg-card p-3 text-xs text-muted-foreground">
              {t("cab.review.nodoc")}
            </p>
          )}
        </section>

        {retourEnvoye ? (
          <PanneauRetourne
            piece={titreDeLaPiece}
            client={dansLaFile?.clientName ?? null}
            retour={retourEnvoye}
            suivante={suivante ? () => allerA(suivante.pieceId) : null}
            file={() => void navigate({ to: "/cabinet" })}
          />
        ) : null}
        <section className="cb-revue-ecriture" hidden={retourEnvoye !== null}>
          <div
            className="cb-revue-onglets overflow-x-auto"
            role="tablist"
            aria-label={t("cab.review.contenu")}
          >
            {onglets.map((o) => (
              <button
                key={o.id}
                type="button"
                role="tab"
                id={`revue-onglet-${o.id}`}
                aria-controls={`revue-panneau-${o.id}`}
                aria-selected={vue === o.id}
                onClick={() => setVue(o.id)}
              >
                {o.libelle}
                {o.n ? <span className="num">{o.n}</span> : null}
              </button>
            ))}
          </div>
          {/*
           * L'écriture reste montée quand on change d'onglet : une saisie en
           * cours ne se perd pas pour avoir regardé le détail de la facture.
           */}
          <div
            id="revue-panneau-ecriture"
            role="tabpanel"
            aria-labelledby="revue-onglet-ecriture"
            hidden={vue !== "ecriture"}
            className="space-y-3"
          >
            {/* Le relevé a sa propre barre : son écriture ne se monte que sur son onglet. */}
            {vueEnAttente || (releveEnRevue && vue !== "ecriture") ? null : ecritures.isPending ||
              (extraction && proposition.isPending) ? (
              <EmptyState>{t("common.loading")}</EmptyState>
            ) : vivante?.inscritePar ? (
              // Inscrite par la comptabilité précédente : elle se lit (7.3).
              <EcritureDuConfrere
                ecriture={vivante}
                pieceId={pieceId}
                inscritePar={vivante.inscritePar}
              />
            ) : (
              <EcritureDuCabinet
                key={`${vivante?.id ?? "-"}|${proposition.data?.ok ? "p" : "r"}`}
                pieceId={pieceId}
                clientId={piece.tenantId}
                statut={statut}
                suivi={dossier.data.suivi}
                vivante={vivante}
                proposition={proposition.data}
                typeAEtablir={typeAEtablir && libre === null}
                libre={libre}
                typeActuel={piece.documentKind}
                recueLe={dansLaFile?.envoyeeLe ?? null}
                doutes={
                  <>
                    <DoutesDeLecture
                      pieceId={pieceId}
                      payload={extraction?.payload}
                      champsAVerifier={proposition.data?.champsAVerifier ?? []}
                      raisons={proposition.data?.raisonsDeLecture}
                      corriges={corriges}
                      citations={citations}
                      reperage={reperage}
                      onRegle={() => setZoneVoulue(null)}
                    />
                    {vueDeLaChemise ? null : (
                      <CeQueDitLaFacture
                        payload={extraction?.payload}
                        corrections={dossier.data.corrections}
                        citations={citations}
                        reperage={reperage}
                      />
                    )}
                  </>
                }
                articlesLus={articlesDeLaLecture(extraction?.payload)}
                sens={
                  // Un type de chemise n'est ni un achat ni une vente : rien à trancher.
                  sensATrancher && vueDeLaChemise === null && !typeDeChemise ? { lu: sensLu } : null
                }
                onSaisieLibre={() => setVue("ecriture")}
                dateLue={dateLue ?? null}
                libellePropose={libellePropose}
                plan={plan.data ?? []}
                decimales={decimales}
                motifs={motifs.data ?? []}
                codesDeTaxe={codesDeTaxe.data ?? []}
                illisible={dossier.data.ecritureIllisible ?? false}
                onRetournee={setRetourEnvoye}
                onInscrite={allerALaSuite}
              />
            )}

            {vueDeLaChemise ? null : <CeQueLeLecteurALu pieceId={pieceId} />}
          </div>
          {vueDeLaChemise && vue === "contenu" ? (
            <div id="revue-panneau-contenu" role="tabpanel" aria-labelledby="revue-onglet-contenu">
              <ContenuDeLaChemise
                vue={vueDeLaChemise}
                releve={releve}
                mise={mise}
                crayon={crayon}
                reperage={reperage}
              />
            </div>
          ) : null}
          {vueDeLaChemise && releveEnRevue && vue === "rapprochement" ? (
            <div
              id="revue-panneau-rapprochement"
              role="tabpanel"
              aria-labelledby="revue-onglet-rapprochement"
            >
              <RapprochementDuReleve
                vue={vueDeLaChemise}
                releve={releve}
                client={clientDeLaPiece}
                jurisdiction={org.jurisdiction}
                envoi={envoi}
              />
            </div>
          ) : null}
          {crayon.feuille}
          {vue === "detail" ? (
            <div
              id="revue-panneau-detail"
              role="tabpanel"
              aria-labelledby="revue-onglet-detail"
              className="space-y-3"
            >
              {articles.length === 0 && signalements.length === 0 ? (
                <EmptyState>{t("cab.review.detail.vide")}</EmptyState>
              ) : null}
              {articles.length > 0 ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <SectionTitle>{t("pme.extract.articles")}</SectionTitle>
                    <DetailEnExcel
                      articles={articles}
                      nom={`${referenceLue ?? pieceId}_detail`}
                      entete={[
                        [t("cab.review.excel.piece"), referenceLue ?? "—"],
                        [t("cab.review.excel.tiers"), lecture?.issuer ?? "—"],
                        [t("cab.review.excel.date"), dateLue ?? "—"],
                      ]}
                    />
                  </div>
                  <InkTable
                    empile
                    caption={t("pme.extract.articles")}
                    head={[
                      t("pme.extract.designation"),
                      t("pme.extract.qty"),
                      t("pme.extract.pu_ht"),
                      t("pme.extract.pu_ttc"),
                      t("pme.extract.base"),
                    ]}
                  >
                    {articles.map((article, index) => (
                      <InkTableRow key={index}>
                        <InkCell>{article.designation}</InkCell>
                        <InkCell numeric label={t("pme.extract.qty")}>
                          {article.quantity ? quantite(article.quantity, locale) : "—"}
                        </InkCell>
                        <InkCell numeric label={t("pme.extract.pu_ht")}>
                          {article.unit_price_ht ? montant(article.unit_price_ht, locale) : "—"}
                        </InkCell>
                        <InkCell numeric label={t("pme.extract.pu_ttc")}>
                          {article.unit_price_ttc ? montant(article.unit_price_ttc, locale) : "—"}
                        </InkCell>
                        <InkCell numeric label={t("pme.extract.base")}>
                          {article.total_ht ? montant(article.total_ht, locale) : "—"}
                        </InkCell>
                      </InkTableRow>
                    ))}
                  </InkTable>
                </>
              ) : null}

              <CorrectionsDeLaLecture
                corrections={dossier.data.corrections ?? []}
                confirmations={dossier.data.confirmations ?? []}
              />

              {extraction && grouperLesSignalements(extraction.flags).length > 0 ? (
                <div className="border border-s-2 border-border border-s-signal-warn bg-card p-3">
                  <button
                    type="button"
                    aria-expanded={signalementsOuverts}
                    onClick={() => setSignalementsOuverts((o) => !o)}
                    className="flex min-h-[44px] w-full items-center justify-between gap-3 text-start text-[11px] font-semibold uppercase tracking-wide text-signal-warn"
                  >
                    <span className="flex items-baseline gap-2">
                      <span aria-hidden className="text-[11px] opacity-60">
                        {signalementsOuverts ? "−" : "+"}
                      </span>
                      {t("pme.read.flags")}
                    </span>
                    <span className="num">{grouperLesSignalements(extraction.flags).length}</span>
                  </button>
                  {/*
                   * Les signalements se disent UNE FOIS par cause.
                   *
                   * La capture du 11 octobre montrait cinq lignes « Article n ·
                   * PU TTC — Signalement de lecture. », rigoureusement
                   * identiques. Cinq fois la même cause, sur cinq champs : c'est
                   * une information, pas cinq.
                   */}
                  {signalementsOuverts ? (
                    <ul className="mt-2 space-y-1 text-[12px] text-muted-foreground">
                      {grouperLesSignalements(extraction.flags).map((g, index) => (
                        <li key={index}>
                          <span className="font-medium text-foreground">
                            {g.champs.map((c) => libelleDuChamp(c, t)).join(" · ")}
                          </span>
                          {" — "}
                          {libelleDuCode(g.code, t)}
                          {g.detail ? <span className="num"> {g.detail}</span> : null}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
          {vue === "reglements" ? (
            <div
              id="revue-panneau-reglements"
              role="tabpanel"
              aria-labelledby="revue-onglet-reglements"
              className="space-y-3"
            >
              {nombreDeReglements === 0 && !reevaluation.data ? (
                <EmptyState>{t("cab.review.reglements.vide")}</EmptyState>
              ) : null}
              {(paiements.data ?? []).length > 0 ? (
                <>
                  {/*
                   * Relevé sur staging le 29 octobre 2026 : six règlements
                   * annulés passaient AVANT le vivant. Le vivant d'abord (et
                   * l'annulation qui attend son inscription, qui est un geste) ;
                   * les annulés, sans effet comptable, se replient sous une ligne.
                   */}
                  {[vivants, annulesOuverts ? annules : []].map((lot, i) =>
                    lot.length === 0 ? null : (
                      <ul key={i} className="grid gap-3">
                        {lot.map((p) => (
                          <li key={p.id} className="grid gap-3">
                            <div className="cb-rv-carte">
                              <div className="cb-rv-tete">
                                <span className="cb-nature-nom">{libelleDuMoyen(p.moyenCode)}</span>
                                <strong className="num">
                                  {p.montantMineur === null
                                    ? "—"
                                    : `${montant(depuisUniteMineure(p.montantMineur, p.decimales), locale)} ${p.devise}`}
                                </strong>
                              </div>
                              <p className="cb-ecr-sens-note num">
                                {[
                                  p.payeLe
                                    ? dateEnChiffres(p.payeLe, locale)
                                    : t("cab.review.paiement.sansDate"),
                                  p.reference
                                    ? `${t("cab.review.paiement.reference")} ${p.reference}`
                                    : null,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </p>
                              {/*
                               * Le justificatif, « photo ou information, transmis par la PME au
                               * cabinet » : il se voit ici avant de se télécharger. Pour lire un
                               * numéro de chèque, l'expert enregistrait un fichier, l'ouvrait hors
                               * de l'application, puis revenait, pour trois chiffres.
                               */}
                              <div className="cb-rv-preuve">
                                {p.justificatifPieceId ? (
                                  <>
                                    <span className="cb-etiq" data-ton="ok">
                                      {t("cab.review.paiement.avecPreuve")}
                                    </span>
                                    <button
                                      type="button"
                                      aria-expanded={preuveOuverte === p.justificatifPieceId}
                                      onClick={() =>
                                        setPreuveOuverte(
                                          preuveOuverte === p.justificatifPieceId
                                            ? null
                                            : p.justificatifPieceId,
                                        )
                                      }
                                      className="cb-btn-fin"
                                    >
                                      <Eye className="h-4 w-4" aria-hidden />
                                      {preuveOuverte === p.justificatifPieceId
                                        ? t("cab.review.paiement.fermer")
                                        : t("cab.review.paiement.voir")}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        telechargerUnJoint.mutate(p.justificatifPieceId!)
                                      }
                                      disabled={telechargerUnJoint.isPending}
                                      className="cb-btn-fin"
                                    >
                                      <Download className="h-4 w-4" aria-hidden />
                                      {t("cab.review.telecharger")}
                                    </button>
                                  </>
                                ) : (
                                  <span className="cb-etiq" data-ton="am">
                                    {t("cab.review.paiement.sansPreuve")}
                                  </span>
                                )}
                              </div>
                              {preuveOuverte === p.justificatifPieceId && p.justificatifPieceId ? (
                                <ApercuDeLaPreuve jointId={p.justificatifPieceId} />
                              ) : null}
                            </div>
                            {p.eteint && p.annulationAInscrire ? (
                              <AnnulationAInscrire
                                ecritureId={p.annulationAInscrire}
                                pieceId={pieceId}
                                contre={(ecritures.data ?? []).find(
                                  (e) => e.id === p.annulationAInscrire,
                                )}
                                plan={plan.data ?? []}
                                enOrdre={enOrdre}
                              />
                            ) : p.eteint ? (
                              <span className="mt-0.5 block text-[11.5px] text-muted-foreground">
                                {t("cab.review.paiement.eteint")}
                              </span>
                            ) : (
                              <EcritureDuReglement
                                paiementId={p.id}
                                pieceId={pieceId}
                                plan={plan.data ?? []}
                                enAttente={annulationEnAttente}
                                seul={annules.length > 0 && vivants.length === 1}
                              />
                            )}
                          </li>
                        ))}
                      </ul>
                    ),
                  )}
                  {annules.length > 0 ? (
                    <button
                      type="button"
                      aria-expanded={annulesOuverts}
                      onClick={() => setAnnulesOuverts((o) => !o)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 text-[12.5px] text-muted-foreground underline underline-offset-4"
                    >
                      {t("cab.review.paiement.annules", { count: annules.length })}
                    </button>
                  ) : null}
                </>
              ) : null}

              {reevaluation.data ? (
                <ReevaluationALaCloture
                  pieceId={pieceId}
                  reevaluation={reevaluation.data}
                  plan={plan.data ?? []}
                />
              ) : null}

              {/*
               * ===================================== CE QUI ACCOMPAGNE LA PIÈCE
               *
               * Le reçu de paiement, les talons de chèque. Ils sont transmis
               * avec la facture et étaient introuvables depuis elle : le lien
               * existait en base, aucun écran ne le suivait.
               */}
              {tousLesJoints.length > 0 ? (
                <>
                  <SectionTitle>{t("cab.review.joints")}</SectionTitle>
                  <ul className="grid gap-px border border-border bg-border">
                    {tousLesJoints.map((j) => (
                      <li
                        key={j.id}
                        className="flex items-center justify-between gap-3 bg-card px-3 py-2"
                      >
                        {/*
                         * Le libellé vient du RÉFÉRENTIEL, traduit. Un
                         * « recu_de_paiement » affiché tel quel est un
                         * identifiant machine à l'écran — le défaut « ISSUER »
                         * du 5 octobre, sous un autre nom.
                         */}
                        <span className="flex min-w-0 items-center gap-3">
                          <ApercuDePiece pieceId={j.id} className="vignette" />
                          <span className="truncate text-[13px]">
                            {nomDuType(j.documentKind) ?? t("cab.review.document")}
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => telechargerUnJoint.mutate(j.id)}
                          disabled={telechargerUnJoint.isPending}
                          className="inline-flex h-8 shrink-0 items-center gap-1.5 border border-border px-2.5 text-[12.5px] font-medium hover:bg-accent disabled:opacity-40"
                        >
                          <Download className="h-[13px] w-[13px]" aria-hidden />
                          {t("cab.review.telecharger")}
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
            </div>
          ) : null}
          {vue === "journal" ? (
            <div id="revue-panneau-journal" role="tabpanel" aria-labelledby="revue-onglet-journal">
              {(audit.data ?? []).length === 0 ? (
                <EmptyState>{t("cab.review.audit.empty")}</EmptyState>
              ) : (
                <ul className="grid gap-px border border-border bg-border text-[12px]">
                  {(audit.data ?? []).map((entry) => (
                    <li
                      key={entry.id}
                      className="flex items-baseline justify-between gap-3 bg-card px-3 py-2"
                    >
                      <span>
                        {libelleDeLAction(entry.action, t, entry.payload)}
                        {reponses.some((r) => r.id === entry.id) ? (
                          <q className="block text-muted-foreground">
                            {reponses.find((r) => r.id === entry.id)!.texte}
                          </q>
                        ) : null}
                        {entry.service ? (
                          <span className="text-muted-foreground">
                            {" · "}
                            {libelleDuService(entry.service, t)}
                          </span>
                        ) : null}
                      </span>
                      <span className="num shrink-0 text-muted-foreground">
                        {new Intl.DateTimeFormat(locale, {
                          day: "2-digit",
                          month: "2-digit",
                          hour: "2-digit",
                          minute: "2-digit",
                        }).format(new Date(entry.at))}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
          {vue === "controles" ? (
            <div
              id="revue-panneau-controles"
              role="tabpanel"
              aria-labelledby="revue-onglet-controles"
            >
              {vueDeLaChemise ? (
                <ControlesDeLaChemise vue={vueDeLaChemise} releve={releve} />
              ) : (
                <ControlesComptables cabinetId={org.id} pieceId={pieceId} />
              )}
            </div>
          ) : null}
        </section>
      </div>
      {/* Les gestes de la pièce, sur toute la largeur au bas de l'écran (maquette du 14/12). */}
      {retourEnvoye ? null : <div id={CIBLE_DES_GESTES} className="cb-revue-barre" />}
      {releveEnRevue && vue !== "ecriture" && !retourEnvoye ? (
        <GestesDuReleve
          pieceId={pieceId}
          type={piece.documentKind}
          releve={releve}
          motifs={motifs.data ?? []}
          retournee={statut === "retournee"}
          classee={statut === "classee"}
          envoi={envoi}
          onRapprochement={() => setVue("rapprochement")}
          onRetournee={setRetourEnvoye}
          onClassee={allerALaSuite}
        />
      ) : null}

      {error ? <p className="num text-[12px] text-signal-warn">{error}</p> : null}
    </div>
  );
}

/**
 * Les signalements de lecture, regroupés par cause.
 *
 * Un même code sur cinq champs est UNE information, pas cinq : la capture du
 * 11 octobre montrait cinq lignes « Article n · PU TTC — Signalement de
 * lecture. » à l'identique, et un panneau qui se répète cesse d'être lu.
 *
 * Le détail fait partie de la clé : « TVA = TTC − base HT » et « TTC de ligne
 * = base HT + TVA » sont deux causes différentes sous le même code, et les
 * confondre perdrait justement ce qui les distingue.
 */
function grouperLesSignalements(
  flags: Array<{ field: string; code: string; detail?: string }>,
): Array<{ code: string; detail: string | undefined; champs: string[] }> {
  const parCause = new Map<
    string,
    { code: string; detail: string | undefined; champs: string[] }
  >();
  for (const f of flags) {
    if (!signalementDuCabinet(f.code)) continue;
    const cle = `${f.code}|${f.detail ?? ""}`;
    const vu = parCause.get(cle);
    if (vu) {
      if (!vu.champs.includes(f.field)) vu.champs.push(f.field);
    } else {
      parCause.set(cle, { code: f.code, detail: f.detail, champs: [f.field] });
    }
  }
  return [...parCause.values()];
}

/**
 * Ce que le moyen de paiement engage : l'écriture du règlement.
 *
 * ================================================= LE DÉFAUT QUI L'A FAIT NAÎTRE
 *
 * 13 octobre 2026, le dirigeant : « l'écriture comptable et le rapprochement
 * dépendent énormément du moyen de paiement ». Le référentiel portait depuis
 * le 11 octobre le compte de trésorerie de chaque moyen — 54 Caisse, 532
 * Banques, 403 Effets à payer — et rien ne le lisait.
 *
 * Le moteur a été écrit le 13 octobre. Ce composant est son consommateur, et
 * il naît le même jour : un moteur sans écran est exactement le défaut que
 * cette journée a passé à corriger.
 *
 * La facture constate une dette, le règlement l'éteint. L'expert voit donc
 * les deux, séparément, et c'est lui qui inscrit.
 */
/**
 * L'annulation d'un règlement que la PME a demandée, dans un dossier confié :
 * la contre-passation est proposée, l'expert l'inscrit (24 octobre 2026).
 * Tant qu'elle ne l'est pas, le règlement d'origine compte encore : l'écran
 * ne dit donc pas « sans effet comptable ».
 */
function AnnulationAInscrire({
  ecritureId,
  pieceId,
  contre,
  plan,
  enOrdre,
}: {
  ecritureId: string;
  pieceId: string;
  /** La contre-passation proposée, quand la pièce l'a lue. */
  contre: Ecriture | undefined;
  plan: readonly CompteDuPlan[];
  /** Un nouveau règlement attend derrière : les deux gestes se numérotent. */
  enOrdre: boolean;
}) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const inscrire = useMutation({
    mutationFn: () => office().office.book(ecritureId),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["ecritures", pieceId] }),
        qc.invalidateQueries({ queryKey: ["paiements", pieceId] }),
      ]);
    },
  });
  return (
    <div className="cb-rv-carte">
      <div className="cb-rv-tete">
        <span className="cb-surtitre-maj">
          {t(enOrdre ? "cab.reglement.etape.annuler" : "cab.review.reglement")}
        </span>
        <span className="cb-etiq" data-ton="am">
          {t("cab.review.reglement.aInscrire")}
        </span>
      </div>
      <p className="cb-ecr-sens-note">{t("cab.review.paiement.annulationAInscrire")}</p>
      {contre ? (
        <LignesDEcriture
          plan={plan}
          lignes={contre.lines.map((l) => ({
            compte: l.accountCode,
            libelle: l.libelle,
            debit: l.debit,
            credit: l.credit,
            sens: null,
          }))}
          locale={locale}
        />
      ) : null}
      <div className="cb-rv-pied">
        <button
          type="button"
          onClick={() => inscrire.mutate()}
          disabled={inscrire.isPending || inscrire.isSuccess}
          className="cb-geste ms-auto"
          data-plein=""
        >
          {inscrire.isPending ? t("common.loading") : t("cab.review.paiement.inscrireAnnulation")}
        </button>
      </div>
      {inscrire.error ? (
        <p role="alert" className="mt-1 text-[11.5px] text-signal-stop">
          {texteDeLErreur(
            inscrire.error,
            "routes/_authenticated/cabinet.piece.$pieceId",
            t("common.error"),
          )}
        </p>
      ) : null}
    </div>
  );
}

function EcritureDuReglement({
  paiementId,
  pieceId,
  plan,
  enAttente,
  seul,
}: {
  paiementId: string;
  pieceId: string;
  plan: readonly CompteDuPlan[];
  /** L'annulation de l'ancien règlement n'est pas au journal : celui-ci attend. */
  enAttente: boolean;
  /** L'ancien est annulé, et il n'en reste qu'un : la fin de la correction se dit. */
  seul: boolean;
}) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const [qualification, setQualification] = useState<QualificationDeRetenue>();
  const [codes, setCodes] = useState<string[]>([]);
  const [base, setBase] = useState("");
  const [tva, setTva] = useState("");
  const [assietteIR, setAssietteIR] = useState("");
  const [convention, setConvention] = useState("");
  const [codeTva, setCodeTva] = useState("");
  const [justification, setJustification] = useState("");
  // Sous le seuil, rien n'est demandé ; le comptable peut quand même déclarer
  // une retenue sans seuil (honoraires, loyers, non-résidents).
  const [declarer, setDeclarer] = useState(false);
  const proposition = useQuery({
    queryKey: ["reglement", paiementId, qualification],
    queryFn: () => office().office.propositionDeReglement(paiementId, qualification),
  });
  /*
   * La retenue que la facture IMPRIME, reconnue à un taux du référentiel
   * (21 novembre 2026, note d'honoraires de MAP) : la qualification s'ouvre
   * pré-remplie — code et assiette —, une fois. Le comptable la garde, la
   * change ou la retire : elle ne vaut qu'une fois qualifiée par lui.
   */
  const lue = proposition.data?.ok ? proposition.data.retenueLue : null;
  const [prerempli, setPrerempli] = useState(false);
  useEffect(() => {
    if (!lue || prerempli) return;
    setPrerempli(true);
    setCodes([lue.code]);
    setAssietteIR(lue.assiette);
    setDeclarer(true);
  }, [lue, prerempli]);
  const journaux = useQuery({
    queryKey: ["journaux", locale],
    queryFn: () => office().referential.journaux(locale),
    staleTime: 60 * 60 * 1000,
  });
  const inscrire = useMutation({
    // Proposer ET comptabiliser, une fois : l'écriture du règlement entre au
    // journal et au FEC, et redemander rend la même (ANO-006).
    mutationFn: () => office().office.inscrireLeReglement(paiementId, qualification),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["ecritures", pieceId] }),
        qc.invalidateQueries({ queryKey: ["reglement", paiementId] }),
        qc.invalidateQueries({ queryKey: ["paiements", pieceId] }),
        qc.invalidateQueries({ queryKey: ["reevaluation", pieceId] }),
      ]);
    },
  });

  if (proposition.isPending) return null;
  const r = proposition.data;
  if (!r) return null;

  const relire = () => qc.invalidateQueries({ queryKey: ["reglement", paiementId] });
  if (!r.ok)
    return (
      <div className="grid gap-3">
        <CoursDuReglement paiementId={paiementId} proposition={r} onRelu={relire} />
        <p className="text-[12px] text-muted-foreground">{direUnRefus(r.raison)}</p>
        {qualification ? (
          <button type="button" onClick={() => setQualification(undefined)}>
            {t("cab.retenue.edit")}
          </button>
        ) : null}
      </div>
    );

  const choisis = r.tauxDisponibles.filter((x) => codes.includes(x.code));
  const tvaDue = choisis.some((x) => x.base === "tva_due");
  // Le taux de TVA manque : rien ne se calcule, et le bouton attend.
  const tauxDeTvaManque = tvaDue && codeTva === "";
  const enPourcent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 2 });
  const deviseReglee = r.change?.devise ?? r.ecriture.devise;
  const saisie = qualificationSaisie({
    codes,
    base: base || r.ttc || "",
    tva,
    assietteIR,
    convention: choisis.some((x) => x.conventionnable) ? convention : "",
    codeTva: tvaDue ? codeTva : "",
    attend: tauxDeTvaManque,
    justification,
    paye: r.paye,
    motifExige: r.retenue.cas === "a_confirmer",
  });

  // La base que le Socle propose avec la TVA due : le même calcul que le sien, montré avant.
  let baseProposee = base || r.ttc || "";
  if (tvaDue && !tauxDeTvaManque && saisie.qualification) {
    try {
      const q = completerLaQualification(
        { ...saisie.qualification, assietteIR: null },
        { taux: r.tauxDisponibles, tauxDeTva: r.tauxDeTva, decimales: decimalesDe(r.paye) },
      );
      baseProposee = q.assietteIR ?? baseProposee;
    } catch {
      // Une saisie en cours : le Socle dira ce qui manque.
    }
  }

  /** Le seuil d'une retenue choisie que cette facture seule n'atteint pas. */
  const sousLeSeuil = r.tauxDisponibles.find(
    (x) =>
      codes.includes(x.code) &&
      x.seuil != null &&
      r.ttc !== null &&
      // Le seuil est dans la devise des livres.
      Number(r.change?.detteTotale ?? r.ttc) < Number(x.seuil),
  )?.seuil;

  const ecriture = (
    <div className="cb-rv-carte">
      <div className="cb-rv-tete">
        <span className="cb-surtitre-maj">
          {t(enAttente && !r.inscrite ? "cab.reglement.etape.inscrire" : "cab.review.reglement")} ·{" "}
          {(journaux.data ?? []).find((j) => j.code === r.ecriture.journal)?.libelle ??
            r.ecriture.journal}
        </span>
        <span className="cb-etiq" data-ton={r.inscrite ? "ok" : enAttente ? undefined : "am"}>
          {t(
            r.inscrite
              ? "cab.review.reglement.inscrit"
              : enAttente
                ? "cab.reglement.enAttente"
                : "cab.review.reglement.aInscrire",
          )}
        </span>
      </div>
      <p className="cb-ecr-sens-note">
        {dateEnChiffres(r.ecriture.dateEcriture, locale)} · {r.ecriture.libelle}
      </p>
      {/* Payé au total : pré-remplir la retenue la ferait déclarer alors que rien n'a été retenu. */}
      {r.retenueNonGardee && !r.inscrite ? (
        <p role="note" className="my-2 text-[12px] text-signal-warn">
          {t("cab.retenue.nonGardee", {
            montant: montantEtDevise(
              montant(r.retenueNonGardee, locale),
              r.change?.devise ?? r.ecriture.devise,
            ),
          })}
        </p>
      ) : null}
      {!r.inscrite && (r.retenue.cas === "a_confirmer" || (declarer && !qualification)) ? (
        <fieldset className="my-3 min-w-0 space-y-2 rounded-lg border border-border p-3">
          <legend className="px-1 text-[12px] font-medium">{t("cab.retenue.qualify")}</legend>
          {r.retenueLue ? (
            <p className="text-[11.5px] text-muted-foreground">
              {t("cab.retenue.lueSurLaFacture", {
                montant: montantEtDevise(montant(r.retenueLue.montant, locale), deviseReglee),
              })}
            </p>
          ) : null}
          <select
            aria-label={t("cab.retenue.withholding")}
            className="w-full border border-border bg-background p-2 text-[12px]"
            value={
              codes.find((c) => r.tauxDisponibles.find((x) => x.code === c)?.famille !== "tva") ??
              ""
            }
            onChange={(e) =>
              setCodes([
                ...codes.filter(
                  (c) => r.tauxDisponibles.find((x) => x.code === c)?.famille === "tva",
                ),
                ...(e.target.value ? [e.target.value] : []),
              ])
            }
          >
            <option value="">{t("cab.retenue.noWithholding")}</option>
            {r.tauxDisponibles
              .filter((x) => x.famille !== "tva")
              .map((x) => (
                <option key={x.code} value={x.code}>
                  {`${x.libelle} · ${enPourcent.format(Number(x.taux))}`}
                </option>
              ))}
          </select>
          {r.tauxDisponibles
            .filter((x) => x.famille === "tva")
            .map((x) => (
              <label key={x.code} className="flex items-center gap-2 text-[12px]">
                <input
                  type="checkbox"
                  checked={codes.includes(x.code)}
                  onChange={(e) =>
                    setCodes(
                      e.target.checked ? [...codes, x.code] : codes.filter((c) => c !== x.code),
                    )
                  }
                />
                {x.libelle}
              </label>
            ))}
          {choisis.some((x) => x.conventionnable) ? (
            <label className="block text-[12px]">
              {t("cab.retenue.convention")}
              <input
                inputMode="decimal"
                className="mt-1 w-full border border-border bg-background p-2"
                value={convention}
                onChange={(e) => setConvention(e.target.value)}
              />
              <span className="mt-1 block text-[11.5px] text-muted-foreground">
                {t("cab.retenue.conventionAide")}
              </span>
            </label>
          ) : null}
          {tvaDue ? (
            <label className="block text-[12px]">
              {t("cab.retenue.tauxDeTva")}
              <select
                className="mt-1 w-full border border-border bg-background p-2"
                value={codeTva}
                onChange={(e) => setCodeTva(e.target.value)}
              >
                <option value="">{t("cab.retenue.choisir")}</option>
                {r.tauxDeTva.map((x) => (
                  <option key={x.code} value={x.code}>
                    {x.libelle}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {choisis.some((x) => x.conventionnable || x.base === "tva_due") ? (
            <p className="text-[11.5px] text-muted-foreground">{t("cab.retenue.priseEnCharge")}</p>
          ) : null}
          {sousLeSeuil ? (
            <p className="text-[11.5px] text-muted-foreground">
              {t("cab.retenue.sousLeSeuil", {
                seuil: montantEtDevise(montant(sousLeSeuil, locale), r.ecriture.devise),
              })}
            </p>
          ) : null}
          {codes.length ? (
            <>
              <label className="block text-[12px]">
                {r.change
                  ? t("cab.retenue.partReglee", { devise: deviseReglee })
                  : t("cab.retenue.grossSettled")}
                <input
                  inputMode="decimal"
                  className="mt-1 w-full border border-border bg-background p-2"
                  value={base || montantASaisir(r.ttc ?? "", locale)}
                  onChange={(e) => setBase(e.target.value)}
                />
              </label>
              {codes.some((c) => r.tauxDisponibles.find((x) => x.code === c)?.famille !== "tva") ? (
                <label className="block text-[12px]">
                  {r.change
                    ? t("cab.retenue.baseEnDevise", { devise: deviseReglee })
                    : t("cab.retenue.irBase")}
                  <input
                    inputMode="decimal"
                    className="mt-1 w-full border border-border bg-background p-2"
                    value={assietteIR || montantASaisir(baseProposee, locale)}
                    onChange={(e) => setAssietteIR(e.target.value)}
                  />
                  {tvaDue && !tauxDeTvaManque ? (
                    <span className="mt-1 block text-[11.5px] text-muted-foreground">
                      {t("cab.retenue.baseAvecTva")}
                    </span>
                  ) : null}
                </label>
              ) : null}
              {codes.some((c) => r.tauxDisponibles.find((x) => x.code === c)?.base === "tva") ? (
                <label className="block text-[12px]">
                  {t("cab.retenue.vatSettled")}
                  <input
                    inputMode="decimal"
                    className="mt-1 w-full border border-border bg-background p-2"
                    value={tva}
                    onChange={(e) => setTva(e.target.value)}
                  />
                </label>
              ) : null}
            </>
          ) : null}
          {/*
           * Le certificat se justifie quand une retenue est OPÉRÉE. « Sans
           * retenue » sous le seuil n'a rien à justifier ; au-dessus du seuil,
           * ne rien retenir est une décision et se motive (exonération,
           * attestation, nature de l'opération).
           */}
          <label className="block text-[12px]">
            {t("cab.retenue.taxEvidence")}
            <input
              className="mt-1 w-full border border-border bg-background p-2"
              value={justification}
              required={saisie.avecRetenue || r.retenue.cas === "a_confirmer"}
              onChange={(e) => setJustification(e.target.value)}
            />
          </label>
          {saisie.illisible ? (
            <p role="alert" className="text-[11.5px] text-signal-warn">
              {t("cab.retenue.montantIllisible")}
            </p>
          ) : null}
          <button
            type="button"
            disabled={!saisie.qualification}
            className="h-8 border border-border px-3 text-[12px] disabled:opacity-40"
            onClick={() => saisie.qualification && setQualification(saisie.qualification)}
          >
            {t("cab.retenue.preview")}
          </button>
        </fieldset>
      ) : null}
      {r.inscrite && r.retenue.cas === "a_confirmer" ? (
        <p className="my-2 text-[12px] text-signal-warn">{t("cab.retenue.unconfirmed")}</p>
      ) : null}
      {qualification && !r.inscrite ? (
        <button
          type="button"
          className="my-2 text-[12px] underline"
          onClick={() => setQualification(undefined)}
        >
          {t("cab.retenue.edit")}
        </button>
      ) : null}
      {r.retenue.cas === "operee"
        ? (() => {
            const ttc = montant(r.retenue.ttc, locale);
            return r.retenue.retenues.map((x) =>
              x.tvaDue || r.change ? (
                <p key={x.code} className="mt-0.5 text-[11.5px]">
                  {t(
                    !x.tvaDue
                      ? "cab.retenue.impotRetenu"
                      : r.change
                        ? "cab.retenue.tvaDue"
                        : "cab.retenue.tvaDueDossier",
                    {
                      montant: montantEtDevise(montant(x.montant, locale), deviseReglee),
                      livres: montantEtDevise(
                        montant(x.auJournal ?? x.montant, locale),
                        r.ecriture.devise,
                      ),
                    },
                  )}
                  {x.tvaDue?.deductible && r.factureAvecTva ? (
                    <span className="block text-signal-warn">
                      {t("cab.retenue.tvaDejaFacturee")}
                    </span>
                  ) : null}
                </p>
              ) : (
                <p key={x.code} className="mt-0.5 flex items-center text-[11.5px]">
                  {t("cab.review.reglement.retenue", {
                    libelle: x.libelle,
                    montant: montant(x.montant, locale),
                    ttc,
                  })}
                  {/* Le pourquoi du net va dans le i : l'écran garde le fait et le chiffre. */}
                  <Aide
                    titre={x.libelle}
                    paragraphes={[{ texte: t("cab.review.reglement.retenue.aide") }]}
                  />
                </p>
              ),
            );
          })()
        : null}
      {r.retenue.cas === "sans_objet" ? (
        <p className="mt-0.5 text-[11.5px] text-muted-foreground">{t("cab.retenue.sansObjet")}</p>
      ) : null}
      <LignesDEcriture
        plan={plan}
        lignes={r.ecriture.lignes.map((l) => ({
          compte: l.account_code,
          libelle: l.libelle,
          debit: l.debit,
          credit: l.credit,
          sens: sensDUneLigneDeReglement(l),
        }))}
        locale={locale}
      />
      {r.change ? (
        <p className="cb-ecr-sens-note">
          {Number(r.change.ecart) === 0
            ? t("cab.reglement.change.aucun")
            : t(
                Number(r.change.ecart) > 0
                  ? "cab.reglement.change.perte"
                  : "cab.reglement.change.gain",
                {
                  montant: montantEtDevise(
                    montant(r.change.ecart.replace("-", ""), locale),
                    r.ecriture.devise,
                  ),
                },
              )}
        </p>
      ) : null}
      {r.change?.reevaluee ? (
        <p className="cb-ecr-sens-note">{t("cab.reglement.change.reevaluee")}</p>
      ) : null}
      {r.change?.exerciceClosDepuis && !r.inscrite ? (
        <p className="my-2 text-[12px] text-signal-warn">
          {t("cab.reglement.change.exerciceClos")}
        </p>
      ) : null}
      {r.inscrite ? null : (
        <div className="cb-rv-pied">
          {!qualification &&
          r.retenue.cas === "sans_objet" &&
          !declarer &&
          r.tauxDisponibles.length > 0 ? (
            <button type="button" onClick={() => setDeclarer(true)} className="cb-btn-fin">
              {t("cab.retenue.declarer")}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => inscrire.mutate()}
            disabled={
              enAttente ||
              inscrire.isPending ||
              inscrire.isSuccess ||
              r.retenue.cas === "a_confirmer"
            }
            className="cb-geste ms-auto"
            data-plein=""
          >
            {inscrire.isPending ? t("common.loading") : t("cab.review.reglement.inscrire")}
          </button>
        </div>
      )}
      {enAttente && !r.inscrite ? (
        <p className="cb-ecr-sens-note">{t("refus.ecriture.annulation_d_abord")}</p>
      ) : !r.inscrite && r.retenue.cas === "a_confirmer" ? (
        // Le bouton grisé dit ce qui manque ; un montant illisible se dit sous son champ.
        <p className="cb-ecr-sens-note">
          {t(
            justification.trim()
              ? "cab.retenue.manqueVerification"
              : "cab.retenue.manqueJustification",
          )}
        </p>
      ) : null}
      {seul && r.inscrite ? (
        <p role="status" className="mt-2 text-[12px] text-signal-ok">
          {t("cab.reglement.unSeul")}
        </p>
      ) : null}
      {inscrire.isError ? (
        <p className="mt-1 text-[11.5px] text-signal-warn">
          {texteDeLErreur(inscrire.error, "routes/_authenticated/cabinet.piece", t("common.error"))}
        </p>
      ) : null}
    </div>
  );
  if (!r.change) return ecriture;
  return (
    <div className="grid gap-3">
      <CoursDuReglement paiementId={paiementId} proposition={r} onRelu={relire} />
      {ecriture}
    </div>
  );
}

/** Les décimales d'un montant du Socle : « 821.50 » en a deux. */
const decimalesDe = (v: string) => v.split(".")[1]?.length ?? 0;

/**
 * Ce que la saisie du traitement fiscal permet d'envoyer au moteur.
 *
 * Les montants sont relus par `saisieDecimale` : « 1 234,500 », tel que
 * l'écran l'affiche, devient « 1234.500 ». Un montant illisible n'est pas
 * envoyé — le moteur le refuserait, et la personne ne saurait pas lequel.
 * Sans retenue, la base réglée est le payé déclaré, et aucune justification
 * n'est exigée.
 */
function qualificationSaisie(s: {
  codes: string[];
  base: string;
  tva: string;
  assietteIR: string;
  justification: string;
  /** Le taux d'une convention fiscale, en pour cent. */
  convention: string;
  codeTva: string;
  /** Un choix manque encore : le taux de la TVA due. */
  attend: boolean;
  paye: string;
  /** Au-dessus d'un seuil, ne rien retenir se motive aussi. */
  motifExige: boolean;
}): { avecRetenue: boolean; illisible: boolean; qualification: QualificationDeRetenue | null } {
  const avecRetenue = s.codes.length > 0;
  const facultatif = (v: string) => (v.trim() ? saisieDecimale(v) : null);
  const baseReglee = avecRetenue ? saisieDecimale(s.base) : s.paye;
  const tvaReglee = facultatif(s.tva);
  const assietteIR = facultatif(s.assietteIR);
  const convention = facultatif(s.convention);
  const illisible =
    avecRetenue &&
    (baseReglee === null ||
      (s.convention.trim() !== "" && convention === null) ||
      (s.tva.trim() !== "" && tvaReglee === null) ||
      (s.assietteIR.trim() !== "" && assietteIR === null));
  const justification = s.justification.trim();
  const pret =
    !illisible &&
    !s.attend &&
    baseReglee !== null &&
    ((!avecRetenue && !s.motifExige) || justification !== "");
  return {
    avecRetenue,
    illisible,
    qualification: pret
      ? {
          codes: s.codes,
          baseReglee,
          tvaReglee,
          assietteIR,
          justification,
          ...(convention === null ? {} : { tauxConvention: D(convention).div(100).toString() }),
          ...(s.codeTva === "" ? {} : { codeTva: s.codeTva }),
        }
      : null,
  };
}

/**
 * L'aperçu d'une preuve de paiement, dans l'écran.
 *
 * ================================================= LE DÉFAUT QUI L'A FAIT NAÎTRE
 *
 * 13 octobre 2026. La photo du talon ne se TÉLÉCHARGEAIT que. Pour lire un
 * numéro de chèque — trois chiffres, et c'est ce qui rapproche une facture
 * d'un extrait bancaire — l'expert enregistrait un fichier, l'ouvrait hors de
 * l'application, puis revenait.
 *
 * `DocumentView` était pourtant déjà importé dans ce fichier, et servait à la
 * facture deux cents lignes plus haut. Un composant disponible, éprouvé, et
 * non appelé : le motif récurrent de ce dépôt.
 *
 * Le téléchargement reste : une preuve qu'on ne peut pas joindre à un dossier
 * n'est pas une preuve. On ajoute, on ne remplace pas.
 */
function ApercuDeLaPreuve({ jointId }: { jointId: string }) {
  const { t } = useI18n();
  const preuve = useQuery({
    queryKey: ["preuve", jointId],
    queryFn: () => office().capture.dossier(jointId),
  });

  if (preuve.isPending)
    return <p className="mt-1.5 text-[11.5px] text-muted-foreground">{t("common.loading")}</p>;
  if (!preuve.data?.contenu)
    return (
      <p className="mt-1.5 text-[11.5px] text-signal-warn">
        {t("cab.review.paiement.preuveIllisible")}
      </p>
    );

  return (
    <div className="mt-2">
      <DocumentView
        contenu={preuve.data.contenu}
        highlight={null}
        label={t("cab.review.paiement.preuve")}
      />
    </div>
  );
}
