import { LienMonEspaceParti } from "@/components/malica/mon-espace-parti";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createFileRoute,
  Link,
  Outlet,
  useNavigate,
  useRouteContext,
  useRouterState,
} from "@tanstack/react-router";
import { CalendarClock, Home as HomeIcon, Library, Lock, Plus, Settings } from "lucide-react";
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";

import portraitMalica from "@/assets/malica.webp";
import { CIBLE_COQUE, COMMERCE } from "@/capabilities/coque";
import { usePhotosDeProfil } from "@/hooks/use-photos-de-profil";
import { FichierNonPdf, files, type PickedFile } from "@/capabilities/files";
import { BandeauHorsLigne } from "@/components/malica/bandeau-hors-ligne";
import { BandeauSocieteArchivee } from "@/components/malica/bandeau-societe-archivee";
import { BandeauTelephoneManquant } from "@/components/malica/bandeau-telephone-manquant";
import { EntetePme } from "@/components/malica/entete-pme";
import { useAbonnementSuitLesAlertes } from "@/hooks/use-relire-l-abonnement";
import { LanguageSwitcher } from "@/components/malica/LanguageSwitcher";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { MalicaAvatar, MarqueRg } from "@/components/malica/office-ui";
import { useTransitionDEcran } from "@/components/malica/mouvement";
import {
  PmeProvider,
  type CaptureKind,
  type PieceARemplacer,
} from "@/components/malica/pme-context";
import { FeuillePourQui } from "@/components/malica/pour-qui";
import { QuestionDuType } from "@/components/malica/question-du-type";
import { SelecteurDeSociete } from "@/components/malica/selecteur-de-societe";
import { SurfacePme } from "@/components/malica/surface-pme";
import { useFileDAttente } from "@/hooks/use-file-d-attente";
import { useForfait } from "@/hooks/use-forfait";
import { useLirePackDuPays } from "@/hooks/use-pack-du-pays";
import { SUR_L_APPAREIL, rafraichir, reseauPresent } from "@/lib/hors-ligne/geste-sur-l-appareil";
import { libelleDOffre, useCatalogueDesOffres } from "@/hooks/use-offres";
import { useDepotDeFichiers } from "@/hooks/use-depot-de-fichiers";
import { useRaccourcisDuBureau } from "@/hooks/use-raccourcis-du-bureau";
import { usePriseDeVue } from "@/hooks/use-prise-de-vue";
import { useEntreesDeLaCoque } from "@/hooks/use-entrees-de-la-coque";
import { useI18n, type MessageKey } from "@/i18n";
import { libelleHorsArbre } from "@/i18n/dictionnaires";
import { LIBELLE_DE_RUBRIQUE, lettreDuRaccourci, rubriqueDuChemin } from "@/lib/coque-du-bureau";
import { licenceOuverte, licenceResiliee } from "@/lib/etat-de-la-licence";
import { nombre, offreServie, ouverturesDuForfait } from "@/lib/forfait";
import { roleLisible } from "@/lib/role-lisible";
import { visibiliteALaCapture } from "@/lib/visibilite-a-la-capture";
import {
  readActiveOrgId,
  readVueConsolidee,
  writeActiveOrgId,
  writeVueConsolidee,
} from "@/lib/active-org";
import { vueSousToutes } from "@/lib/toutes-les-societes";
import { photosEnAttente, vidage } from "@/lib/hors-ligne";
import { deposerUnPapier } from "@/lib/deposer-un-papier";
import { FilePleine } from "@/lib/hors-ligne/vidage";
import { nomDeLaPersonne } from "@/lib/nom-de-la-personne";
import { office } from "@/verticals/malica-office/composition";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { etiqueterLeDossier } from "@/lib/telemetrie";
import { clePiecesLues } from "@/hooks/use-pieces-lues";
import { attendUnGeste, seMontreIci } from "@/lib/libelle-de-notification";
import { useMonCabinet } from "@/hooks/use-mon-cabinet";
import { useSocieteDeLAdresse } from "@/hooks/use-societe-de-l-adresse";
import { useCoteDuPlus } from "@/hooks/use-cote-du-plus";
import { useDossiers } from "@/hooks/use-dossiers";
import { lireLotDeCapture, suiteDuPassage } from "@/lib/lot-de-capture";

/**
 * L'en-tête se rend avant que la langue de la personne soit connue : il se lit
 * dans la langue par défaut du dictionnaire, jamais en dur dans le code. Il le
 * lit au dictionnaire CHARGÉ (`libelleHorsArbre`) : importer `messages-fr` ici
 * le faisait entrer dans le premier écran de toutes les pages.
 */
/** Un lot à joindre qui n'est pas tout parti : le message, la pièce, et si une partie s'est jointe. */
class ErreurDeJointure extends Error {
  constructor(
    message: string,
    readonly pieceId: string,
    readonly enPartie: boolean,
  ) {
    super(message);
  }
}

/**
 * L'abonnement (25 novembre 2026) : une ligne en haut tant que l'essai court ou qu'un dû
 * attend son paiement, et le dossier fermé quand l'un ou l'autre a passé son terme.
 * Commerce seulement : jamais dans la coque.
 */
const GardeDAbonnement = __COMMERCE__
  ? lazy(() => import("@/components/malica/garde-d-abonnement"))
  : null;

export const Route = createFileRoute("/_authenticated/pme")({
  staticData: { titre: "pme.nav.home" },
  head: () => ({
    meta: [
      { name: "description", content: libelleHorsArbre("meta.pme.description") },
      { property: "og:title", content: libelleHorsArbre("meta.pme.titre") },
      { property: "og:description", content: libelleHorsArbre("meta.pme.og") },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: PmeLayout,
});

function PmeLayout() {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  /*
   * Le mouvement entre écrans est installé ICI, par le layout qui PORTE la
   * surface — et retiré avec lui. `data-surface="pme"` est posé à quatre
   * lignes d'ici pour la même raison : une seule ligne décide de la surface,
   * et le cabinet ne peut hériter ni de son dessin ni de son mouvement.
   * Voir `components/malica/mouvement.ts` pour les quatre gardes.
   */
  useTransitionDEcran();
  const qc = useQueryClient();
  const path = useRouterState({ select: (s) => s.location.pathname });
  // L'écran qui enregistre le téléphone n'a pas besoin du bandeau qui y mène.
  const surLeTelephone = useRouterState({
    select: (s) =>
      s.location.pathname === "/pme/reglages" &&
      (s.location.search as { page?: string }).page === "telephone",
  });
  /*
   * Le contexte de l'écran « Ajouter des pièces » (planche 9) : d'où l'on
   * vient. Lu ici parce que c'est la coque qui reçoit les fichiers choisis.
   */
  const contexteDeCapture = useRouterState({
    select: (s) =>
      s.location.pathname === "/pme/capturer"
        ? lireLotDeCapture(s.location.search as Record<string, unknown>)
        : null,
    structuralSharing: true,
  });
  const { parCode: dossierParCode } = useDossiers();
  const [captureError, setCaptureError] = useState<string | null>(null);
  // Un nouvel ajout réinitialise aussi les étapes d'un parcours déjà ouvert.
  // Les pièces déposées et la file durable ne vivent pas dans cet état de vue.
  const [numeroAjout, setNumeroAjout] = useState(0);
  /*
   * Le côté du « + » (planche 5) ; un appui long sur le « + » ouvre son
   * réglage. Le toucher qui suit l'appui long n'ajoute rien.
   */
  const { cote: coteDuPlus } = useCoteDuPlus();
  const appuiLong = useRef<{ minuteur: number | null; parti: boolean }>({
    minuteur: null,
    parti: false,
  });
  const lacherLAppui = () => {
    if (appuiLong.current.minuteur !== null) window.clearTimeout(appuiLong.current.minuteur);
    appuiLong.current.minuteur = null;
  };

  const orgsQuery = useQuery({
    queryKey: ["my-organizations"],
    queryFn: () => office().identity.listMyOrganizations(),
  });
  const pmeOrgs = (orgsQuery.data ?? []).filter((o) => o.kind === "pme");
  const [activeId, setActiveId] = useState<string | null>(() => readActiveOrgId());
  const org = pmeOrgs.find((o) => o.id === activeId) ?? pmeOrgs[0] ?? null;
  // Archivée par la Tour : lecture seule, aucun geste d'écriture ni d'abonnement (F-02, F-18).
  const archivee = Boolean(org?.archiveeLe);

  // Les plantages se regroupent par dossier — un uuid, jamais un nom.
  useEffect(() => etiqueterLeDossier(org?.id ?? null), [org?.id]);
  /*
   * Y a-t-il un cabinet mandaté ? C'est lui qui décide si la pièce part au
   * cabinet dès la photo — voir `visibiliteALaCapture` et les deux défauts
   * qu'elle arbitre.
   */
  const monCabinet = useMonCabinet(org?.id);

  /*
   * Y a-t-il un cabinet mandaté ? La BASCULE vers son espace est partie de la
   * barre le 19 octobre 2026 — décision du dirigeant — mais le fait, lui,
   * sert encore : l'écran de capture s'en sert pour savoir si la pièce peut
   * être transmise, et il le lit au contexte. Le retirer aurait cassé la
   * dernière étape de la capture, pas seulement un lien.
   */
  /*
   * « Cette société a-t-elle une comptabilité mandatée ? » — le MANDAT ACTIF
   * de la société ouverte, pas l'appartenance de la personne à un cabinet.
   *
   * 20 octobre 2026, recette : la valeur venait de « la personne est membre
   * d'une organisation de type cabinet ». Un dirigeant dont la société avait
   * un mandat actif lisait « Aucune comptabilité n'est mandatée », et la
   * pièce confirmée ne partait jamais au cabinet ; un dirigeant qui était
   * aussi expert ailleurs croyait l'inverse.
   */
  const aUnCabinet = Boolean(monCabinet.data?.id);
  const hasCabinet = (orgsQuery.data ?? []).some((o) => o.kind === "cabinet");

  // Garde de rôle : sans appartenance PME, on renvoie au portail plutôt qu'un écran muet.
  useEffect(() => {
    if (orgsQuery.isPending) return;
    // Dans la coque, pas de portail où aller : l'écran dit qu'il n'y a pas de
    // dossier PME, et propose d'en créer un.
    if (pmeOrgs.length === 0 && hasCabinet && !CIBLE_COQUE) void navigate({ to: "/office" });
  }, [orgsQuery.isPending, pmeOrgs.length, hasCabinet, navigate]);

  /*
   * La société que la bibliothèque, ses dossiers et les échéances montrent :
   * CELLE DE L'EN-TÊTE (Wissem, 9 novembre 2026 : « cabinet et org
   * n'apparaissent pas dans la bibliothèque puisque le sélecteur dans
   * l'en-tête existe »). « Toutes les sociétés », choisi dans l'en-tête, montre
   * la vue consolidée sur ces écrans, et l'accueil de toutes les sociétés à l'accueil.
   * `null` : toutes.
   */
  const [consolidee, setConsolideeEtat] = useState<boolean>(() => readVueConsolidee());
  const setConsolidee = (ouverte: boolean) => {
    setConsolideeEtat(ouverte);
    writeVueConsolidee(ouverte);
  };
  // Une seule société : il n'y a pas de « Toutes » (un drapeau de session resté levé n'y change rien).
  const societeAffichee = consolidee && pmeOrgs.length > 1 ? null : (org?.id ?? null);
  /*
   * Ce que chaque écran fait de « Toutes » : `lib/toutes-les-societes` (maquette du 13 novembre
   * 2026). Plus de redirection muette : l'écran montre le consolidé, une société par ligne, ou
   * reste tel quel. L'accueil sait lui-même se montrer consolidé.
   */
  const sousToutes = vueSousToutes(path);
  const afficherSociete = (id: string | null) => {
    if (id === null) {
      setConsolidee(true);
      return;
    }
    setConsolidee(false);
    if (id !== org?.id) selectOrg(id);
  };

  function selectOrg(id: string) {
    setActiveId(id);
    writeActiveOrgId(id);
    qc.invalidateQueries();
  }

  // Un avis touché ouvre sa pièce dans SA société.
  useSocieteDeLAdresse(orgsQuery.isSuccess ? pmeOrgs.map((o) => o.id) : null, afficherSociete);

  const entitiesQuery = useQuery({
    queryKey: ["entities", org?.id],
    queryFn: () => office().identity.listEntities(org!.id),
    enabled: !!org,
  });

  /*
   * ======================================= LE FORFAIT, LU UNE FOIS, ET ICI
   *
   * Trois écrans l'appelaient chacun pour soi — accueil, capture, réglages —
   * en redéclarant chacun son interface et son propre dépôt `facturation`,
   * hors du point de composition. Deux clés de cache pour la même donnée,
   * deux allers-retours, et deux règles de dégradation qui ne jugeaient pas
   * le même fait.
   */
  const forfaitQuery = useForfait(org?.id);
  // Ce que chaque offre ouvre se lit dans le catalogue, pas dans son nom.
  const catalogue = useCatalogueDesOffres().data;

  const packQuery = useLirePackDuPays(org?.jurisdiction);

  const entityId =
    (entitiesQuery.data ?? []).find((e) => e.isDefault)?.id ?? entitiesQuery.data?.[0]?.id ?? null;

  /*
   * ========================= LA QUESTION SE POSE AVANT LA LECTURE, PAS APRÈS
   *
   * Demandé quatre fois depuis le 10 octobre : « après le scan un écran
   * apparaît pour que l'utilisateur choisisse autre document, achat ou vente,
   * extrait bancaire, gouvernance. Et après le choix Malica lit le document
   * sur cette base. »
   *
   * La capture se coupe donc en deux. Le fichier est choisi d'abord et gardé
   * ICI, en mémoire ; rien n'est envoyé tant que la question n'a pas de
   * réponse. Poser la question après aurait voulu dire lire sur la mauvaise
   * hypothèse, puis corriger — et un extrait bancaire lu avec une invite de
   * facture donne une facture ratée, pas un relevé.
   *
   * Le fichier ne se reprend pas : s'il est là et que la personne ferme la
   * question, il part sans type plutôt que d'être perdu. Une photo refaite
   * est le pire prix qu'on puisse lui demander.
   */
  /*
   * ====================================== PLUSIEURS DOCUMENTS D'UN SEUL COUP
   *
   * 11 octobre 2026 : « et l'upload plusieurs doc pdf ? »
   *
   * L'entrée fichier n'avait pas `multiple` : un document à la fois. Pour
   * qui rattrape un mois de factures, c'est trente allers-retours — et trente
   * occasions d'arrêter en route.
   *
   * Ce qui attend un type est donc une LISTE. Un seul document est une liste
   * d'un élément, et rien d'autre ne change.
   *
   * ================================ ET LA QUESTION NE SE POSE QU'UNE FOIS
   *
   * Dix documents ne font pas dix questions : un lot est presque toujours
   * d'une seule nature — un mois d'achats, un carnet de ventes. La réponse
   * vaut pour le lot, et chaque pièce reste retypable ensuite.
   *
   * Dix questions d'affilée, c'est dix occasions d'abandonner, et la dixième
   * reçoit une réponse au hasard.
   */
  const [aTyper, setATyper] = useState<{ lot: PickedFile[]; societe: string } | null>(null);
  /*
   * AVEC PLUSIEURS SOCIÉTÉS, « POUR QUI ? » SE DEMANDE D'ABORD, avant de ranger quoi que ce soit :
   * les photos naissent dans la société choisie. Une société archivée ne reçoit rien, elle ne se
   * propose pas.
   */
  const [aSituer, setASituer] = useState<PickedFile[]>([]);
  const societesQuiRecoivent = pmeOrgs.filter((o) => !o.archiveeLe);

  /** La société est sue : le lot entre dans son dossier, dans l'espace privé, ou dit son type. */
  const rangerChez = (lot: readonly PickedFile[], societe: string) => {
    // Ouvert depuis un dossier (planche 9) : la pièce y entre, sans que la
    // question du type se repose. La lecture aura le dernier mot.
    const dossier = dossierParCode(contexteDeCapture?.dossier);
    if (dossier) capture.mutate({ lot, societe, documentKind: dossier.typeParDefaut });
    // Venu de Privé (planche 10) : un papier pour soi n'est ni un achat ni
    // une vente ; il ira dans un rayon, pas dans un dossier de la société.
    else if (contexteDeCapture?.pour === "moi")
      capture.mutate({ lot, societe, documentKind: null });
    else setATyper((deja) => ({ lot: [...(deja?.lot ?? []), ...lot], societe }));
  };
  /** Demander ce qui manque pour ranger ce lot. Un second lot s'ajoute au premier, il ne le remplace pas. */
  const demanderPour = (lot: readonly PickedFile[]) => {
    if (societesQuiRecoivent.some((o) => o.id !== org?.id)) setASituer((deja) => [...deja, ...lot]);
    else if (org) rangerChez(lot, org.id);
  };

  /*
   * LES PHOTOS RESTÉES SANS RÉPONSE : l'application fermée pendant la question les a gardées sur
   * l'appareil. On repose la question dès que les sociétés sont connues, une fois par ouverture.
   */
  const reprises = useRef(false);
  const peutRecevoir = societesQuiRecoivent.length > 0;
  const demander = useRef(demanderPour);
  useEffect(() => {
    demander.current = demanderPour;
  });
  useEffect(() => {
    if (!peutRecevoir || reprises.current) return;
    reprises.current = true;
    void photosEnAttente()
      .reprendre()
      .then((lot) => {
        if (lot.length > 0) demander.current(lot);
      })
      .catch((erreur: unknown) => globalThis.reportError(erreur));
  }, [peutRecevoir]);

  /*
   * ================================== LA PHOTO QUI EN REMPLACE UNE AUTRE
   *
   * « Reprendre la photo », depuis une pièce (« Malica sans blocage »,
   * 28 octobre 2026) : le même scanner, et la photo qu'il rend REMPLACE la
   * pièce d'où on l'a ouvert. Avant, elle arrivait comme une pièce de plus, et
   * « Renvoyer » inscrivait l'ancienne lecture.
   *
   * Une référence et non un état : le scanner rend la main par un rappel, et
   * c'est la pièce demandée à l'ouverture qu'il faut lire à ce moment-là. Un
   * abandon l'efface — sans quoi la photo suivante, prise depuis la barre,
   * remplacerait une pièce sans qu'on l'ait demandé.
   */
  const aRemplacer = useRef<PieceARemplacer | null>(null);
  /** La pièce à laquelle joindre ce que le scanner ou le sélecteur rendra (planche 6). */
  const aJoindre = useRef<{ id: string; vis: string } | null>(null);

  const choisir = useMutation({
    // Choisir, décoder, encoder en PDF : tout se fait sur l'appareil, réseau ou
    // pas (H-26). Hors ligne, le sélecteur s'ouvre et la photo entre dans la file.
    ...SUR_L_APPAREIL,
    mutationFn: async (
      input: CaptureKind | { pages: Blob[]; dejaCadrees?: boolean } | { deposes: File[] },
    ) => {
      // Glissés ou collés au poste de bureau : les contrôles d'« Importer des images / PDF ».
      if (typeof input === "object" && "deposes" in input) return files.deposer(input.deposes);
      if (typeof input === "object") {
        // Plusieurs PAGES d'UNE pièce : à ne pas confondre avec plusieurs
        // pièces. La distinction est dans la capacité, pas ici.
        const une = await files.scanPages(input.pages, { dejaCadree: input.dejaCadrees === true });
        return une ? [une] : [];
      }
      return files.choisir(input);
    },
    onSuccess: (choisis) => {
      setCaptureError(null);
      const remplace = aRemplacer.current;
      aRemplacer.current = null;
      const joindre = aJoindre.current;
      aJoindre.current = null;
      if (choisis.length === 0) return;
      if (joindre) {
        capture.mutate({ lot: choisis, documentKind: null, joindre });
        return;
      }
      // La photo qui remplace garde le type de l'ancienne : la question ne se
      // repose pas, la lecture aura le dernier mot.
      if (remplace) {
        capture.mutate({ lot: choisis, documentKind: null, remplace });
        return;
      }
      // Gardées sur l'appareil avant de demander : fermée ici, l'application reposera la question.
      demanderPour(photosEnAttente().garder(choisis));
    },
    onError: (e: unknown) => {
      aRemplacer.current = null;
      aJoindre.current = null;
      setCaptureError(
        e instanceof FilePleine
          ? t("pme.file.pleine")
          : e instanceof FichierNonPdf
            ? t("pme.file.pasUnPdf", { noms: e.noms.join(", ") })
            : texteDeLErreur(e, "routes/_authenticated/pme", t("common.error")),
      );
    },
  });

  const capture = useMutation({
    // La pièce est rangée dans la file AVANT tout appel réseau (`deposerUnePiece`) :
    // hors ligne, le geste doit tourner jusque-là, pas attendre en pause (H-26).
    ...SUR_L_APPAREIL,
    /**
     * Le lot entre pièce par pièce, et chacune a sa propre clé.
     *
     * ============================================= POURQUOI UNE CLÉ CHACUNE
     *
     * La clé d'idempotence identifie UNE pièce. Partagée, le deuxième dépôt
     * serait pris pour un doublon du premier : neuf factures sur dix
     * disparaîtraient sans aucun message.
     */
    mutationFn: async (input: {
      lot: readonly PickedFile[];
      documentKind: string | null;
      /** La société choisie ; absente : celle de la pièce remplacée ou jointe, qui est ouverte. */
      societe?: string;
      /** Le côté d'un type rangé des deux côtés, choisi à l'import (« Ventes → Avoir »). */
      coteDeclare?: "facture_achat" | "facture_vente" | undefined;
      remplace?: PieceARemplacer;
      joindre?: { id: string; vis: string };
    }) => {
      if (!org) return [];
      photosEnAttente().repondre(input.lot);
      const societe = input.societe ?? org.id;
      // L'établissement d'une autre société que l'ouverte n'est pas demandé : aucun appel réseau ne
      // passe avant le rangement, et la base lui donne celui par défaut.
      const chez = { tenantId: societe, entityId: societe === org.id ? entityId : null };
      const identifiants: string[] = [];
      for (const [i, picked] of input.lot.entries()) {
        // Une pièce ne se remplace qu'une fois : par la première photo du lot.
        const id = await deposerUnePiece(
          picked,
          chez,
          input.documentKind,
          i === 0 ? (input.remplace ?? null) : null,
          input.coteDeclare ?? null,
        );
        if (id) identifiants.push(id);
      }
      /*
       * JOINDRE (planche 6) : le document pris entre dans la société — une
       * pièce de l'espace privé ne se rattache pas (`piece_rattacher`) — et
       * se rattache. Il part au cabinet AVEC sa pièce, sans lecture : la base
       * l'envoie avec elle, ou aussitôt si elle y est déjà (planche 3,
       * `20261208090200_un_document_joint_part_avec_sa_piece`).
       */
      if (input.joindre) {
        for (const id of identifiants) {
          await office().collab.setPieceVis(id, "entite");
          await office().capture.rattacher(input.joindre.id, id);
        }
        // Un lot à moitié parti (réseau lent) le DIT : ce qui attend encore
        // sera à joindre depuis la pièce au retour du réseau (revue de #286).
        if (identifiants.length < input.lot.length)
          throw new ErreurDeJointure(
            t("pme.joindre.horsLigne"),
            input.joindre.id,
            identifiants.length > 0,
          );
      }
      return identifiants;
    },
    /*
     * ======================================== OÙ L'ON ARRIVE APRÈS LA PHOTO
     *
     * Sur l'écran de capture, et sur les pièces QU'ON VIENT DE PRENDRE.
     *
     * L'obturateur menait au dossier de la pièce, et la pièce n'était jamais
     * lue : née `personnel`, elle est refusée par B6, et l'écran du dossier
     * n'offrait aucune sortie sans mandat de cabinet. Trente pièces, zéro
     * lue, et une impasse fermée.
     *
     * `/pme/capturer` existait, enregistré, fini, et AUCUN lien du dépôt n'y
     * menait. Il pose la question dans le bon ordre — la destination d'abord,
     * la lecture sur clic explicite ensuite — et c'est le seul écran qui le
     * fasse. L'obturateur y mène donc directement : le geste le plus fréquent
     * du produit ne se paie pas d'un détour, et aucune entrée ne s'ajoute à
     * la barre du bas, qui est dessinée à trois places.
     *
     * Les identifiants voyagent dans l'URL, et c'est le propos : sans eux,
     * l'écran demanderait la destination des trente pièces du dossier pour
     * une seule photo prise.
     */
    onSuccess: async (identifiants, input) => {
      setCaptureError(null);
      if (!org) return;
      // La société choisie s'ouvre avec ses photos : l'écran d'ajout est le sien.
      const societe = input.societe ?? org.id;
      if (societe !== org.id) selectOrg(societe);
      // Hors ligne, la relecture attend le réseau ; le geste, lui, n'attend pas (H-26).
      await rafraichir(qc, ["pieces", societe], clePiecesLues(societe));
      // La photo qui remplace a déjà sa destination : celle de l'ancienne.
      // Depuis une fiche, on l'ouvre à la place de l'ancienne ; hors ligne, la
      // liste la montre. Depuis le lot de la capture, elle y revient.
      if (input.joindre) {
        await rafraichir(
          qc,
          ["rattachees", input.joindre.id],
          ["piece", input.joindre.id],
          ["paiements"],
        );
        await navigate({
          to: "/pme/piece/$pieceId",
          params: { pieceId: input.joindre.id },
          replace: true,
        });
        return;
      }
      const nouvelle = input.remplace ? identifiants[0] : undefined;
      if (input.remplace?.ensuite === "fiche") {
        await navigate(
          nouvelle
            ? { to: "/pme/piece/$pieceId", params: { pieceId: nouvelle }, replace: true }
            : { to: "/pme/list" },
        );
        return;
      }
      /*
       * Le contexte suit tout le passage (revue de #277) : venu d'un dossier,
       * la photo suivante du même lot y entre aussi sans question ; venu de
       * Privé, « Pour moi » reste pré-choisi. « Capturer la suivante »
       * (`recommencer`) repart d'une URL vide.
       */
      await navigate({
        to: "/pme/capturer",
        search: suiteDuPassage(identifiants, contexteDeCapture),
      });
    },
    onError: async (e: unknown, input) => {
      photosEnAttente().redemander(input.lot);
      setCaptureError(
        e instanceof FilePleine
          ? t("pme.file.pleine")
          : e instanceof ErreurDeJointure
            ? t("pme.joindre.horsLigne")
            : texteDeLErreur(e, "routes/_authenticated/pme", t("common.error")),
      );
      // Ce qui s'est joint avant l'arrêt se voit sur la pièce.
      if (e instanceof ErreurDeJointure && e.enPartie) {
        await qc.invalidateQueries({ queryKey: ["rattachees", e.pieceId] });
        await qc.invalidateQueries({ queryKey: ["piece", e.pieceId] });
        await qc.invalidateQueries({ queryKey: ["paiements"] });
      }
    },
  });

  async function deposerUnePiece(
    picked: PickedFile,
    chez: { tenantId: string; entityId: string | null },
    documentKind: string | null,
    remplace: PieceARemplacer | null,
    coteDeclare: "facture_achat" | "facture_vente" | null,
  ) {
    // Une photo de remplacement est là où était l'ancienne ; la base le
    // redit (`piece_remplacer`), et la file sait ainsi si elle se lit.
    const vis =
      remplace?.vis ?? visibiliteALaCapture({ mandatActif: Boolean(monCabinet.data?.id) });
    /*
     * ============================================ RANGÉE AVANT DE PARTIR
     *
     * La pièce va dans la file, sur l'appareil, avant tout appel réseau. En
     * ligne, elle est chez l'API dans la seconde et on l'ouvre. Hors ligne,
     * elle attend dans « Vos documents » et part au retour du réseau — la
     * photo n'est jamais à refaire.
     */
    const cle = await deposerUnPapier(picked, {
      ...chez,
      /*
       * ==================================== ELLE NAÎT CHEZ SON DIRIGEANT
       *
       * Ce commentaire disait « sous mandat actif, elle part », et c'est
       * FAUX depuis le 7 octobre 2026 : la fonction rend « personnel »,
       * toujours.
       *
       * Le produit s'est trompé dans les deux sens. Le 4 octobre, rien ne
       * partait et rien à l'écran ne disait qu'un geste manquait. On a
       * alors transmis d'office à la photo, et le 7 une facture rejetée
       * était déjà chez le comptable — partie avant d'être lue, donc
       * avant que son verdict existe.
       *
       * La transmission est depuis une DÉCISION, prise à la fin de la
       * lecture, en deux boutons de même poids. Et le retour d'une pièce
       * transmise demande l'accord du cabinet.
       */
      vis,
      documentKind,
      coteDeclare,
      remplace: remplace?.id ?? null,
    });
    await photosEnAttente().lacher(picked);
    // Hors ligne, rien ne viendra dans les 4 s : la pièce attend dans la file,
    // et l'écran le dit (bandeau, « Vos documents ») sans écran d'attente (H-26).
    if (!reseauPresent()) return null;
    const element = await vidage().attendre(cle, 4_000);
    return element?.pieceId ?? null;
  }

  const file = useFileDAttente(org?.id ?? null);

  /*
   * Ouvrir la capture : le scanner de l'appareil s'il y en a un, le nôtre sinon.
   *
   * VisionKit et ML Kit sont déjà dans le téléphone, entraînés pour cela, et ne
   * coûtent aucun téléchargement. Notre cadrage reste la voie du navigateur :
   * l'aperçu, un poste de bureau, une démonstration.
   *
   * L'aiguillage vit dans `usePriseDeVue`, partagé avec la carte
   * d'identification fiscale (`pme.fiche`) : une seule caméra pour tout le
   * produit. Un abandon ne rend rien, et ce n'est pas une panne — mais il
   * efface la pièce à remplacer ou à joindre.
   */
  const prise = usePriseDeVue({
    // Déjà cadrées par l'appareil : on ne refait pas le travail.
    surPages: (pages, dejaCadrees) => choisir.mutate({ pages, dejaCadrees }),
    surRepli: () => choisir.mutate("photo"),
    surAbandon: () => {
      aRemplacer.current = null;
      aJoindre.current = null;
    },
  });
  const ouvrirCapture = prise.photographier;

  // Sur l'écran « Ajouter des pièces », au poste : glisser des fichiers ou les coller.
  useDepotDeFichiers(path === "/pme/capturer" && Boolean(org) && !capture.isPending, (deposes) =>
    choisir.mutate({ deposes }),
  );

  /** Une photo sans lien : jamais le remplacement d'une pièce ouverte avant. */
  const ouvrirScanner = useCallback(() => {
    aRemplacer.current = null;
    ouvrirCapture();
  }, [ouvrirCapture]);
  const reprendreLaPhoto = useCallback(
    (piece: PieceARemplacer) => {
      aRemplacer.current = piece;
      ouvrirCapture();
    },
    [ouvrirCapture],
  );
  const joindreA = useCallback(
    (piece: { id: string; vis: string }, moyen: "photo" | "images" | "pdf") => {
      aRemplacer.current = null;
      aJoindre.current = piece;
      if (moyen === "photo") ouvrirCapture();
      else choisir.mutate(moyen);
    },
    [ouvrirCapture, choisir],
  );

  /*
   * « Partager vers Malica » et les raccourcis de l'icône (coque Android) :
   * la pièce partagée arrive sur l'écran d'ajout, par le même chemin qu'un
   * fichier glissé au poste ; le raccourci ouvre le scanner ou le sélecteur de
   * PDF, comme les boutons de l'écran.
   */
  useEntreesDeLaCoque({
    actif: Boolean(org),
    libelles: {
      photo: {
        titre: t("coque.raccourci.photo.titre"),
        detail: t("coque.raccourci.photo.detail"),
      },
      pdf: { titre: t("coque.raccourci.pdf.titre"), detail: t("coque.raccourci.pdf.detail") },
    },
    surFichiers: (deposes) => {
      aRemplacer.current = null;
      aJoindre.current = null;
      void navigate({ to: "/pme/capturer" });
      choisir.mutate({ deposes });
    },
    surRaccourci: (raccourci) => {
      if (raccourci === "photo") ouvrirScanner();
      else {
        aRemplacer.current = null;
        aJoindre.current = null;
        choisir.mutate("pdf");
      }
    },
  });

  /*
   * L'initiale de la barre vient du compte ouvert — `beforeLoad` de
   * `_authenticated` le range au contexte — et non d'un appel de plus. Le
   * compte ne porte qu'un identifiant et une adresse : c'est donc la première
   * lettre de l'adresse, faute de nom en base. L'accueil la calculait pour sa
   * propre rangée de pastilles ; elle se calcule maintenant ICI, une fois,
   * pour les quinze écrans.
   */
  const { user } = useRouteContext({ from: "/_authenticated" });
  // Le nom donné à l'inscription ou dans les Réglages, quand il existe : la
  // pastille montrait l'initiale de l'adresse (« R » pour recette-…, 4.4).
  const profil = useQuery({
    queryKey: ["mon-profil"],
    queryFn: () => office().identity.monProfil(),
    staleTime: 10 * 60 * 1000,
  });
  const initiale = (
    (nomDeLaPersonne(profil.data) ?? user.email ?? "").trim().charAt(0) || "·"
  ).toLocaleUpperCase(locale);

  // Le même compte que les réglages (`["compte"]`) : une seule requête.
  const compte = useQuery({ queryKey: ["compte"], queryFn: () => office().auth.session() });
  const maPhoto =
    usePhotosDeProfil(compte.data ? [compte.data.id] : [])[compte.data?.id ?? ""] ?? null;

  /*
   * LA CLOCHE (planche 12, 7 novembre 2026) : les alertes à traiter de TOUTES
   * les sociétés de la personne, en un appel — la route prend une liste.
   * Relue chaque minute tant que l'écran est visible, et au retour sur
   * l'application : une alerte arrive sans qu'on recharge.
   */
  const idsDesSocietes = pmeOrgs.map((o) => o.id);
  const alertes = useQuery({
    queryKey: ["notifications", "cloche", ...idsDesSocietes],
    queryFn: () => office().collab.notifications(idsDesSocietes),
    enabled: idsDesSocietes.length > 0,
    refetchInterval: 60_000,
  });
  useAbonnementSuitLesAlertes(alertes.data);
  // La pastille compte ce qui attend un geste (planche 2, option A).
  const nonLues = alertes.data
    ? alertes.data.filter((n) => attendUnGeste(n) && seMontreIci(n.kind, CIBLE_COQUE))
    : null;
  const plusRecente = nonLues?.reduce<(typeof nonLues)[number] | null>(
    (r, n) => (!r || n.createdAt > r.createdAt ? n : r),
    null,
  );
  const cloche = {
    nonLues: nonLues ? nonLues.length : null,
    derniere: plusRecente
      ? {
          id: plusRecente.id,
          kind: plusRecente.kind,
          payload: (plusRecente.payload ?? {}) as Record<string, unknown>,
        }
      : null,
  };

  /*
   * Le sélecteur de société, quand il y en a plusieurs : dans l'en-tête sur le téléphone, en
   * tête de la barre latérale sur le poste de bureau (une seule description, deux places).
   */
  const selecteur =
    org && pmeOrgs.length > 1
      ? {
          societes: pmeOrgs.map((o) => ({
            id: o.id,
            name: o.name,
            matricule: o.legalId ?? null,
          })),
          /*
           * Planche 13 (approuvée le 8 novembre 2026) : choisir une
           * société OUVRE son accueil, le même qu'aujourd'hui ; les
           * filtres de la bibliothèque n'en dépendent pas.
           * « Toutes les sociétés » montre ce même accueil pour toutes
           * (dirigeant, 6 décembre 2026).
           */
          ouverte: org.id,
          toutes: consolidee,
          /*
           * 9 novembre 2026 : sur la bibliothèque, ses dossiers et les
           * échéances, l'en-tête choisit ce que l'écran montre, et l'on
           * y reste. Ailleurs, choisir une société ouvre son accueil.
           */
          onOuvrir: (id: string) => {
            afficherSociete(id);
            if (sousToutes === "inchangee" || sousToutes === "laSocieteDeLaPiece")
              void navigate({ to: "/pme" });
          },
          onToutes: () => setConsolidee(true),
        }
      : undefined;

  /*
   * Ajouter une pièce : l'obturateur du téléphone, le bouton de la barre latérale et la
   * touche N du poste mènent au même écran (planche 9). Depuis Privé, « Pour moi » sera
   * pré-choisi.
   */
  const ouvrirLAjout = () => {
    setNumeroAjout((n) => n + 1);
    void navigate({
      to: "/pme/capturer",
      search: path.startsWith("/pme/coffre") ? { pour: "moi" } : {},
    });
  };
  // La base n'écrit que pour une licence active (`app.licence_active`) : ailleurs, aucun
  // « Ajouter une pièce » ne se propose (re-test B-17 du 4 décembre 2026).
  const licence = forfaitQuery.data?.statut;
  const ajoutOuvert = licenceOuverte(licence);
  useRaccourcisDuBureau(
    { ajouter: ouvrirLAjout, malica: () => void navigate({ to: "/pme/malica" }) },
    Boolean(org) && !capture.isPending && ajoutOuvert && !archivee,
  );

  // Les lectures du mois, comptées comme l'accueil et les Réglages : restantes sur le droit.
  const lecturesRestantes = nombre(forfaitQuery.data?.lectures_restantes);
  const lecturesDroit = nombre(forfaitQuery.data?.lectures_droit);
  const servie = offreServie(forfaitQuery.data);
  const offre = servie ? libelleDOffre(catalogue, servie) : null;

  const navItems = [
    { to: "/pme", icon: HomeIcon, label: t("pme.nav.home"), active: path === "/pme" },
    {
      to: "/pme/coffre",
      icon: Lock,
      label: t("pme.nav.coffre"),
      active: path.startsWith("/pme/coffre"),
    },
  ] as const;

  return (
    /*
     * `data-surface="pme"` est posé ICI et nulle part ailleurs : un seul
     * `layout` porte le langage, donc une seule ligne décide de la surface.
     * Le cabinet, qui ne passe jamais par ce layout, garde Edition One
     * intact sans qu'on ait eu à l'exclure.
     *
     * `app` est le nom que la feuille habille déjà : la colonne et sa mesure,
     * les encoches des quatre côtés, `100dvh`, et — à partir de 1024 px — la
     * coque de bureau (`styles-pme-bureau-coque.css`) qui fait de la barre du
     * bas une barre latérale. Tout cela était écrit et n'atteignait rien, parce qu'aucun
     * élément ne portait le nom. On renomme l'arbre, on ne repointe pas la
     * feuille : le dessin n'a qu'une source.
     *
     * Ce qui disparaît ici est ce que `.app` porte déjà — `mx-auto`,
     * `w-full`, `max-w-md`, `min-h-screen`, `pt-safe`, `bg-background`. Et
     * `pb-[calc(5rem+…)]` part avec la barre fixe : la barre est maintenant
     * dans le flux, il n'y a plus rien à réserver sous elle.
     *
     * Les deux sont sur DEUX éléments, et c'est obligatoire : toute la
     * feuille est écrite en `[data-surface="pme"] .app`, un sélecteur de
     * DESCENDANCE. Portés par le même élément, les deux noms ne se
     * rencontrent jamais et pas une ligne ne descend. Mesuré : avec les deux
     * sur la racine, `display` restait `flex` à 1280 px et la grille de
     * bureau ne s'appliquait pas. La surface enveloppe, la colonne est
     * dedans — c'est aussi ce que font les maquettes, où l'attribut est sur
     * `body`.
     */
    <SurfacePme>
      <div className="app flex flex-col text-foreground">
        {/*
         * La barre d'état, peinte : sous Android 15 l'écran passe dessous, et ce
         * qui défile s'y verrait. Au-dessus de l'en-tête collé, en dessous des
         * écrans pleins (z-30 et plus), qui peignent la leur avec `pt-safe`.
         *
         * Elle prend toute la largeur de l'écran et s'arrête à 768 px : au-delà,
         * il n'y a plus de barre d'état à peindre.
         */}
        <div
          aria-hidden
          className="h-safe-top fixed inset-x-0 top-0 z-20 w-full bg-background/95 backdrop-blur md:hidden print:hidden"
        />
        <BandeauHorsLigne />
        {/*
         * LA barre d'application, et elle est rendue PARTOUT.
         *
         * `path === "/pme" ? null :` vivait ici : l'accueil supprimait
         * l'en-tête par une condition explicite et se peignait sa propre
         * rangée de pastilles. C'était la deuxième des cinq formes. La
         * condition part avec elle — quinze écrans, une barre, sans exception
         * à lire dans un ternaire.
         *
         * Elle ne porte aucune classe utilitaire : `EntetePme` rend le
         * `header` et la feuille porte `.appbar` — le collage, l'encoche, le
         * filet, le fond.
         */}
        <EntetePme
          initiale={initiale}
          photo={maPhoto}
          cloche={cloche}
          societe={selecteur}
          ariane={t(LIBELLE_DE_RUBRIQUE[rubriqueDuChemin(path)])}
        />

        <main className="flex min-h-0 flex-1 flex-col px-4 py-5">
          <LectureEnEchec lectures={[orgsQuery]} ou="routes/_authenticated/pme" surface="societe" />
          {orgsQuery.isPending ? (
            <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
          ) : !orgsQuery.data ? null : !org ? (
            <div className="border border-border bg-card p-6">
              <p className="text-sm text-muted-foreground">{t("pme.noorg")}</p>
              {/* Son Mon espace des sociétés quittées : il part avec le compte (lot 4). */}
              <LienMonEspaceParti className="mt-4 flex min-h-[48px] items-center border border-border px-4 text-sm font-medium" />
              <Link
                to="/onboarding"
                className="mt-4 inline-block border border-foreground bg-foreground px-4 py-2 text-xs uppercase tracking-wide text-background"
              >
                {t("app.orgs.create")}
              </Link>
            </div>
          ) : (
            <>
              <BandeauSocieteArchivee archiveeLe={org.archiveeLe} />
              {!org.archiveeLe &&
              org.telephoneAConfirmer &&
              org.role === "dirigeant" &&
              !surLeTelephone ? (
                <BandeauTelephoneManquant />
              ) : null}
              <PmeProvider
                value={{
                  tenantId: org.id,
                  entityId,
                  jurisdiction: org.jurisdiction,
                  currency: org.currency,
                  packId: packQuery.data?.id ?? null,
                  orgName: org.name,
                  matricule: org.legalId,
                  adresse: org.adresse ?? null,
                  telephone: org.telephone ?? null,
                  telephonePays: org.telephonePays ?? null,
                  telephoneAConfirmer: org.telephoneAConfirmer ?? false,
                  archivee,
                  dossiers: pmeOrgs.map((o) => ({
                    id: o.id,
                    name: o.name,
                    matricule: o.legalId ?? null,
                    role: o.role ?? null,
                    jurisdiction: o.jurisdiction,
                    currency: o.currency,
                  })),
                  choisirDossier: selectOrg,
                  societeAffichee,
                  afficherSociete,
                  aUnCabinet,
                  capture: (kind) => choisir.mutate(kind),
                  ouvrirScanner,
                  reprendreLaPhoto,
                  joindreA,
                  capturing: capture.isPending || choisir.isPending,
                  captureError,
                  file,
                  forfait: {
                    ligne: forfaitQuery.data ?? null,
                    enCours: forfaitQuery.isPending,
                    illisible: forfaitQuery.isError,
                    ouvertures: ouverturesDuForfait(forfaitQuery.data ?? null, catalogue),
                  },
                }}
              >
                {GardeDAbonnement && !archivee ? (
                  <Suspense fallback={null}>
                    <GardeDAbonnement>
                      <Outlet key={numeroAjout} />
                    </GardeDAbonnement>
                  </Suspense>
                ) : (
                  <Outlet key={numeroAjout} />
                )}
              </PmeProvider>
            </>
          )}
        </main>

        {aSituer.length > 0 && !aTyper && org ? (
          <FeuillePourQui
            societes={societesQuiRecoivent.map((o) => ({
              id: o.id,
              name: o.name,
              matricule: o.legalId ?? null,
            }))}
            ouverte={org.id}
            nombre={aSituer.length}
            onContinuer={(societe) => {
              setASituer([]);
              rangerChez(aSituer, societe);
            }}
          />
        ) : null}

        {aTyper ? (
          <QuestionDuType
            documents={aTyper.lot.map((p) => p.name)}
            avis={avisSurLesPhotos(aTyper.lot, t)}
            mode="capture"
            onRepondre={(code, sens) => {
              setATyper(null);
              capture.mutate({ ...aTyper, documentKind: code, coteDeclare: sens });
            }}
            onPasser={() => {
              // Les fichiers sont deja choisis : passer les envoie sans type
              // plutot que de les perdre. Une photo refaite est le pire prix
              // qu'on puisse demander.
              setATyper(null);
              capture.mutate({ ...aTyper, documentKind: null });
            }}
          />
        ) : null}

        {/*
         * `nav` : la grille à trois colonnes, le filet du haut, le fond, le plan
         * et la réserve d'encoche viennent de la feuille. Elle est COLLANTE et
         * non fixée : épinglée en bas pendant le défilement, rendue au flux en
         * fin de page, pour qu'au repos aucune liste ne perde sa dernière ligne
         * (« une barre flottante sur un écran de 440 px mange la dernière ligne
         * de chaque liste »).
         *
         * En paysage court, la feuille la rend au flux pour de bon : fixée, elle
         * prenait 102 px sur 390 — 26 % de l'écran debout dans un entrepôt.
         *
         * À partir de 1024 px, la même classe la sort du bas et en fait la barre
         * latérale fixe de 248 px : une barre d'onglets au bas d'un écran de 27
         * pouces est un portage, pas un produit.
         */}
        <nav aria-label={t("pme.nav.aria")} className="nav" data-plus={coteDuPlus}>
          {/*
           * 1er novembre 2026, maquette validée par Wissem : Société ·
           * Bibliothèque · Privé, puis « + » à DROITE, plus grand et plein — sous
           * le pouce, et séparé d'un filet : c'est une action, pas un quatrième
           * écran. À droite aussi en arabe (sa décision) : la feuille l'y tient.
           *
           * Sur poste (maquette desktop du 24 novembre 2026), la même liste devient
           * la barre latérale : la marque et la société en tête, « Ajouter une
           * pièce » sous elles, les rubriques, Malica, puis les lectures du mois et
           * le compte. Les blocs `nav-desktop` n'existent pas sur le téléphone.
           */}
          <div className="nav-desktop tete">
            <MarqueRg aria-hidden className="mk" />
            <div className="qui">
              {selecteur ? <SelecteurDeSociete {...selecteur} /> : <b>{org?.name}</b>}
              {/* Sous « Toutes », chaque société a SA licence : aucune offre ne les dit toutes. */}
              {COMMERCE && offre && societeAffichee !== null ? <span>{offre}</span> : null}
            </div>
          </div>
          {archivee ? null : (
            <button
              type="button"
              className="nav-desktop ajouter"
              disabled={!org || capture.isPending || !ajoutOuvert}
              aria-keyshortcuts={lettreDuRaccourci("ajouter")}
              onClick={ouvrirLAjout}
            >
              <Plus aria-hidden />
              {t("pme.nav.add")}
              <kbd aria-hidden>{lettreDuRaccourci("ajouter")}</kbd>
            </button>
          )}
          <NavItem {...navItems[0]} />
          <NavItem
            to="/pme/list"
            icon={Library}
            label={t("pme.home.bibliotheque")}
            active={path.startsWith("/pme/list")}
          />
          <div className="nav-desktop">
            <NavItem
              to="/pme/echeances"
              icon={CalendarClock}
              label={t("pme.echeances.title")}
              active={path === "/pme/echeances"}
            />
          </div>
          <NavItem {...navItems[1]} />
          <div className="nav-desktop">
            <NavItem
              to="/pme/reglages"
              icon={Settings}
              label={t("pme.reglages.titre")}
              active={path === "/pme/reglages"}
            />
          </div>
          <div className="nav-desktop">
            <Link
              to="/pme/malica"
              className="malica"
              data-on={path.startsWith("/pme/malica")}
              aria-current={path.startsWith("/pme/malica") ? "page" : undefined}
              aria-keyshortcuts={lettreDuRaccourci("malica")}
            >
              <img src={portraitMalica} alt="" width={32} height={32} />
              <span className="bd">
                <b>{t("pme.bureau.malica")}</b>
                <span>{t("pme.bureau.malica.sous")}</span>
              </span>
              <kbd aria-hidden>{lettreDuRaccourci("malica")}</kbd>
            </Link>
          </div>
          <div className="nav-desktop pied">
            <div className="lectures">
              {/*
               * Résiliée : plus aucune lecture n'est servie, le compteur ne se montre plus.
               * Sous « Toutes » non plus : le compteur est celui d'UNE licence, il ne s'additionne
               * pas (la bibliothèque nomme la société la plus basse, `LectureLaPlusBasse`).
               */}
              {societeAffichee === null ? null : licenceResiliee(licence) ? (
                <span className="ln">
                  <span>{t("pme.nav.resiliee")}</span>
                </span>
              ) : (
                <span className="ln">
                  <span>{t("pme.home.lectures")}</span>
                  <b>
                    {lecturesRestantes ?? "—"} / {lecturesDroit ?? "—"}
                  </b>
                </span>
              )}
              {societeAffichee !== null &&
              !licenceResiliee(licence) &&
              lecturesRestantes !== null &&
              lecturesDroit ? (
                <span className="bar">
                  <i
                    style={{
                      width: `${Math.min(100, (lecturesRestantes / lecturesDroit) * 100)}%`,
                    }}
                  />
                </span>
              ) : null}
              {COMMERCE && !archivee ? (
                <Link to="/pme/reglages" search={{ page: "abonnement" }}>
                  {t("pme.reglages.offres")}
                </Link>
              ) : null}
            </div>
            <div className="compte">
              <Link to="/pme/reglages" className="titulaire">
                <span className="av">{maPhoto ? <img src={maPhoto} alt="" /> : initiale}</span>
                <span className="bd">
                  <b>{nomDeLaPersonne(profil.data) ?? user.email}</b>
                  {org?.role ? <span>{roleLisible(org.role, t)}</span> : null}
                </span>
              </Link>
              <LanguageSwitcher />
            </div>
          </div>
          <div className="ajout" hidden={archivee}>
            {/*
             * L'obturateur ne porte que sa géométrie en utilitaires : la cible
             * et le centrage. Sa PEAU est dans la feuille, sous `.obtur`.
             */}
            <button
              type="button"
              disabled={!org || capture.isPending || !ajoutOuvert}
              onPointerDown={() => {
                lacherLAppui();
                appuiLong.current.parti = false;
                appuiLong.current.minuteur = window.setTimeout(() => {
                  appuiLong.current.parti = true;
                  appuiLong.current.minuteur = null;
                  void navigate({ to: "/pme/bouton-plus" });
                }, 550);
              }}
              onPointerUp={lacherLAppui}
              onPointerLeave={lacherLAppui}
              onPointerCancel={lacherLAppui}
              onContextMenu={(e) => e.preventDefault()}
              onClick={() => {
                if (appuiLong.current.parti) {
                  appuiLong.current.parti = false;
                  return;
                }
                ouvrirLAjout();
              }}
              aria-label={t("pme.nav.add")}
              className="obtur grid h-14 w-14 place-items-center"
            >
              <Plus className="h-6 w-6" aria-hidden />
            </button>
          </div>
        </nav>

        {/*
         * Entre l'obturateur et l'écran de la pièce, la page se réduit, s'encode,
         * part. Sans rien à l'écran, cinq pages sur un téléphone lent
         * ressemblent à une application figée.
         */}
        {capture.isPending ? (
          <div className="rg-rise pt-safe fixed inset-0 z-40 flex w-full flex-col items-center justify-center bg-background px-11 text-center">
            <MalicaAvatar size={66} alt="Malica" rond />
            <p className="mt-[26px] text-[19px] leading-[1.5] tracking-[-0.01em]">
              {t("pme.capture.preparation")}
            </p>
            <div className="rg-breathe mt-[30px] h-0.5 w-[130px] bg-foreground" />
          </div>
        ) : null}

        {prise.ecran}
      </div>
    </SurfacePme>
  );
}

function NavItem({
  to,
  icon: Icon,
  label,
  active,
}: {
  to: string;
  icon: typeof HomeIcon;
  label: string;
  active: boolean;
}) {
  /*
   * `data-on` plutôt qu'une classe de couleur : c'est le marqueur que la
   * feuille lit (`.nav a[data-on="true"]`), et c'est elle qui tient la
   * couleur, la hauteur de cible (56 px) et le passage en rangée dans la
   * barre latérale du bureau. Deux sources de couleur pour un seul état en feraient
   * diverger une.
   */
  return (
    <Link
      to={to}
      data-on={active}
      aria-current={active ? "page" : undefined}
      className="uppercase tracking-wider"
    >
      <Icon className="h-5 w-5" aria-hidden />
      <span>{label}</span>
    </Link>
  );
}

/**
 * L'avis sur des photos importées, avant l'envoi : le défaut le plus grave d'abord (une page
 * trop petite, de biais, sombre, puis floue). Rien si aucune n'en a : pas d'alarme sans fait.
 */
function avisSurLesPhotos(
  lot: readonly PickedFile[],
  t: (cle: MessageKey) => string,
): string | null {
  const defauts = new Set(lot.flatMap((p) => p.defauts ?? []));
  const premier = (["too_small", "oblique", "too_dark", "blurry"] as const).find((d) =>
    defauts.has(d),
  );
  return premier ? t(`pme.photo.avis.${premier}`) : null;
}
