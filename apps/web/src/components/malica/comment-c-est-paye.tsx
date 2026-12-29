/**
 * « Comment avez-vous payé ? » — l'étape qui suit la lecture.
 *
 * ================================================================= POURQUOI
 *
 * Demandé le 10 octobre 2026 : « le moyen de paiement doit être choisi entre
 * la liste suivante dans un écran qui suit la lecture : espèce, chèque, carte
 * bancaire, traite, chèque de banque, virement ou autre. À l'exception
 * d'espèces les autres on doit prendre une photo et le rattacher à la
 * facture. »
 *
 * ======================================== PAS UN ÉCRAN DE PLUS : UNE PAGE QUI DESCEND
 *
 * Quatre écrans font quatre occasions d'abandonner. Celui-ci vit donc SOUS
 * les montants, sur la même page : on descend, on répond, on continue.
 *
 * ===================================================== CE QUI NE BLOQUE PAS
 *
 * La photo du justificatif ne conditionne rien. Un dirigeant qui n'a pas son
 * talon sous la main doit pouvoir avancer : la pièce est marquée
 * « justificatif manquant » et la liste le lui rappellera. Un écran qui
 * refuse d'avancer se contourne en cochant « espèces », et l'information est
 * perdue au lieu d'être gagnée.
 *
 * ============================================== ET LA LISTE VIENT DU PACK
 *
 * Huit moyens, leurs comptes de trésorerie, leurs libellés traduits : tout
 * vient de `ref.payment_means`, à la date de la pièce. Un moyen de paiement
 * écrit en dur donnerait une écriture fausse dans la première juridiction
 * suivante — avec des libellés justes et des comptes faux, donc invisible.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, Plus } from "lucide-react";
import { useRef, useState } from "react";

import type { PaiementDUnePiece } from "@malica/socle/ports/repositories";

import { ApercuDePiece } from "@/components/malica/apercu-de-piece";
import { BoutonDEnregistrement } from "@/components/malica/bouton-d-enregistrement";
import { ChampDeDate } from "@/components/malica/champ-de-date";
import { DocumentDUnePiece } from "@/components/malica/document-d-une-piece";
import { FeuilleDuBas } from "@/components/malica/feuille-du-bas";
import { FeuilleDuJustificatif } from "@/components/malica/feuille-du-justificatif";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { usePme } from "@/components/malica/pme-context";
import { useSuperposition } from "@/hooks/use-superposition";
import { useI18n } from "@/i18n";
import { jourEtMois, jourLocal, montant, montantEtDevise } from "@/lib/lisible";
import { totalDesPaiements } from "@malica/socle/engines/reglements/total";
import { useSoldeDeLaPiece } from "@/lib/use-solde-de-la-piece";
import {
  duDeLaPiece,
  etatDuReglement,
  historiqueDuReglement,
} from "@malica/socle/engines/reglements/etat";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { vidage } from "@/lib/hors-ligne";
import { cleDuRecu } from "@/lib/piece-qui-accompagne";
import { office } from "@/verticals/malica-office/composition";
import { refusDeSaisie, saisieDecimale } from "@malica/socle/saisie-decimale";
import { phraseDuRefus } from "@/lib/refus-de-saisie";
import { depuisUniteMineure, enUnitesExactes } from "@malica/socle/somme-decimale";
import { construireRecu } from "@malica/socle/use-cases/recu-de-paiement";

/** Un petit compte : des lignes, puis ce qui reste. */
function LignesDuCompte({
  lignes,
  reste,
}: {
  lignes: ReadonlyArray<{ cle: string; mot: string; valeur: string }>;
  reste: { mot: string; valeur: string };
}) {
  return (
    <dl className="grid gap-2 rounded-[18px] bg-card p-4 text-[13px]">
      {lignes.map((l) => (
        <div key={l.cle} className="flex items-baseline justify-between gap-3">
          <dt className="text-text-2">{l.mot}</dt>
          {/* Le signe reste devant le nombre, en arabe aussi. */}
          <dd className="num shrink-0" dir="ltr">
            {l.valeur}
          </dd>
        </div>
      ))}
      <div className="flex items-baseline justify-between gap-3 border-t border-border pt-2 font-semibold">
        <dt>{reste.mot}</dt>
        <dd className="num shrink-0">{reste.valeur}</dd>
      </div>
    </dl>
  );
}

export function CommentCEstPaye({
  pieceId,
  visDeLaPiece,
  dateDeLaPiece,
  ttcMineur,
  devise,
  sens,
  tiers,
  reference,
  decimales,
  ajoutOuvert,
  onAjout,
  onInscrit,
}: {
  pieceId: string;
  /**
   * La visibilité de la facture, que la preuve reprend.
   *
   * « Et qui doit être transmis au comptable avec la photo » : si la facture
   * est partie, le talon part avec elle. Une preuve restée personnelle sur une
   * facture transmise donnerait au cabinet une pièce dont le justificatif
   * existe et reste invisible.
   */
  visDeLaPiece: "personnel" | "partage";
  /** La date de la pièce : c'est à elle que le pack est lu, jamais à l'horloge. */
  dateDeLaPiece: string | null;
  /** Le total lu, en unités mineures — proposé par défaut, jamais imposé. */
  ttcMineur: number | null;
  devise: string;
  /**
   * Dépense ou revenu — pour le titre du reçu.
   *
   * `null` quand la lecture n'a pas tranché le sens : le reçu ne se produit
   * alors pas, parce qu'un « reçu de dépense » posé sur une vente est un
   * document faux, et qu'un document faux remis à un tiers est pire qu'un
   * document absent.
   */
  sens: "depense" | "revenu" | null;
  /** Le tiers et la référence, tels que la lecture les a cités. */
  tiers: string | null;
  reference: string | null;
  /**
   * Les décimales de `devise` au référentiel, jamais celles du paramétrage : une facture en euros
   * d'une société en dinars en a deux. `null` si on ne les a pas.
   */
  decimales: number | null;
  /**
   * La feuille « Ajouter un règlement » est-elle ouverte ?
   *
   * Tenue par l'écran de la pièce, parce que la carte de décision l'ouvre
   * aussi (24 octobre 2026, maquette validée par Wissem : « Reste à payer →
   * Ajouter un règlement »).
   */
  ajoutOuvert: boolean;
  onAjout: (ouvert: boolean) => void;
  /** Le règlement est inscrit et la feuille refermée : l'écran ramène l'état du règlement. */
  onInscrit?: () => void;
}) {
  const { t, locale, dir } = useI18n();
  const pme = usePme();
  const qc = useQueryClient();
  const [erreur, setErreur] = useState<string | null>(null);
  /*
   * ============================ OU S'AFFICHE UNE ERREUR : SOUS CE QUI L'A PRODUITE
   *
   * 13 octobre 2026. Le dirigeant appuie sur « Generer le recu », et « il ne
   * se passe rien ». La base ne contient aucun recu — pas un seul — et son
   * dossier porte bien son matricule : l'echec est donc reel, et anterieur au
   * depot.
   *
   * Le message EXISTAIT. Il s'affichait en bas de la section, apres la grille
   * des huit moyens : environ deux cent vingt pixels sous le bouton, donc hors
   * de l'ecran d'un telephone. Et le journal d'atelier qui l'aurait garde ne
   * tourne qu'en developpement (`journal-atelier.ts`, `import.meta.env.DEV`) :
   * sur l'application installee, la raison etait perdue deux fois.
   *
   * Une erreur se pose donc sous le geste qui l'a produite. C'est le meme
   * defaut que celui deja nomme dans l'ecran de la piece, et la meme correction.
   */
  const [erreurDe, setErreurDe] = useState<"recu" | "autre" | null>(null);
  /** Le recu est fabrique mais attend le reseau : ce n'est ni un echec ni un silence. */
  const [recuEnAttente, setRecuEnAttente] = useState(false);
  const poserErreur = (ou: "recu" | "autre", e: unknown) => {
    setErreurDe(ou);
    setErreur(texteDeLErreur(e, "components/malica/comment-c-est-paye", t("common.error")));
  };
  const effacerErreur = () => {
    setErreur(null);
    setErreurDe(null);
  };

  const au = dateDeLaPiece ?? jourLocal(new Date());

  const moyens = useQuery({
    queryKey: ["moyens-paiement", pme.packId, locale, au],
    queryFn: () => office().referential.moyensDePaiement(pme.packId!, locale, au),
    enabled: !!pme.packId,
    staleTime: 60 * 60 * 1000,
  });

  const paiements = useQuery({
    queryKey: ["paiements", pieceId],
    queryFn: () => office().capture.paiementsDUnePiece(pieceId),
  });

  /** Les avoirs rattachés et la retenue imprimée : ce qui se déduit du total. */
  const soldeDeLaPiece = useSoldeDeLaPiece(pieceId);

  /** Les motifs d'annulation, du référentiel et traduits — jamais du code. */
  const motifs = useQuery({
    queryKey: ["motifs-annulation", locale],
    queryFn: () => office().capture.motifsDAnnulation(locale),
    staleTime: 60 * 60 * 1000,
  });

  /*
   * =============================== CE QU'ON DEMANDE AVANT D'INSCRIRE
   *
   * 13 octobre 2026. L'écran inscrivait TOUJOURS le TTC entier : la colonne
   * `montant_mineur` acceptait depuis toujours un acompte — son commentaire
   * le dit — mais rien ne permettait de le saisir. Et deux taps produisaient
   * deux lignes au total plein, donc le double.
   *
   * On demande donc, et la question est celle que pose n'importe quel
   * commerçant : la totalité, ou une partie ?
   */
  /** « Le reste » verse le net ; « le total » ne garde pas la retenue que la facture imprime. */
  const [choix, setChoix] = useState<"reste" | "total" | "partie" | null>(null);
  const partiel = choix === "partie";
  const [montantSaisi, setMontantSaisi] = useState("");
  const [referenceSaisie, setReferenceSaisie] = useState("");
  /**
   * Le moyen CHOISI dans la feuille — pas encore inscrit.
   *
   * Jusqu'au 24 octobre 2026, toucher un moyen l'inscrivait aussitôt. La
   * feuille sépare le choix de l'inscription : on choisit, on relit le
   * montant sur le bouton « Enregistrer », et seulement alors la ligne part.
   */
  const [moyenChoisi, setMoyenChoisi] = useState<string | null>(null);
  /** Le reçu vient d'être produit : il est rangé dans « Documents liés ». */
  const [recuCree, setRecuCree] = useState(false);
  const feuille = useRef<HTMLDivElement | null>(null);
  useSuperposition(ajoutOuvert, () => onAjout(false), feuille);
  /** Le paiement dont on a ouvert la correction, et son motif choisi. */
  const [aCorriger, setACorriger] = useState<string | null>(null);
  /*
   * CORRIGER D'UN GESTE (maquette du 25 octobre 2026) : la feuille d'ajout
   * s'ouvre DÉJÀ REMPLIE avec le règlement à corriger ; on change ce qui est
   * faux, on dit pourquoi, et la base annule l'ancien et inscrit le nouveau
   * ensemble (`capture.corrigerPaiement`).
   */
  const [enCorrection, setEnCorrection] = useState<string | null>(null);
  const [motifChoisi, setMotifChoisi] = useState<string | null>(null);
  const [historiqueOuvert, setHistoriqueOuvert] = useState(false);

  /*
   * ============================== LA DATE DU PAIEMENT SE DÉCLARE, ELLE NE SE DEVINE PAS
   *
   * 13 octobre 2026. La colonne `paye_le` dit, depuis le premier jour, « la
   * date du paiement, déclarée par la personne ». L'écran y mettait
   * l'horloge du téléphone, toujours.
   *
   * Une facture payée en espèces la semaine dernière et saisie aujourd'hui
   * entrait donc à la mauvaise date — et c'est elle qui lit le pack, qui
   * range la trésorerie, et qui date l'écriture du règlement. Un
   * rapprochement bancaire cherche alors un mouvement au mauvais jour.
   *
   * Le jour même reste proposé : c'est le cas courant, et faire ressaisir
   * une date juste à chaque paiement coûterait plus que ça ne rapporte. Mais
   * c'est un défaut VISIBLE et modifiable, pas une valeur invisible (R10-2).
   */
  const aujourdHui = jourLocal(new Date());
  const [dateDuPaiement, setDateDuPaiement] = useState(aujourdHui);

  /**
   * Le règlement dont on joint le justificatif, et celui qu'il porte déjà (« Remplacer »).
   * `null` : la feuille est fermée.
   */
  const [aProuver, setAProuver] = useState<{ paiementId: string; ancien: string | null } | null>(
    null,
  );
  /** Pris sans réseau : le document attend dans l'appareil, il n'est pas encore joint. */
  const [preuveEnAttente, setPreuveEnAttente] = useState(false);
  /** Le justificatif qu'on relit, dans sa feuille. */
  const [preuveVue, setPreuveVue] = useState<string | null>(null);
  const feuilleDeVue = useRef<HTMLDivElement | null>(null);
  const joindreA = (paiementId: string, ancien: string | null) => {
    setPreuveEnAttente(false);
    setAProuver({ paiementId, ancien });
  };
  const fermerLaPreuve = () => setAProuver(null);
  useSuperposition(preuveVue !== null, () => setPreuveVue(null), feuilleDeVue);

  const inscrire = useMutation({
    /*
     * ============================ LE RÈGLEMENT D'ABORD, SA PREUVE JUSTE APRÈS
     *
     * Demandé le 10 octobre : « à l'exception d'espèces les autres on doit
     * prendre une photo et la rattacher à la facture ». L'appareil s'ouvrait
     * avant l'inscription ; or la preuve d'un virement est un PDF ou une
     * capture d'écran (24 décembre 2026). Le règlement s'inscrit donc, puis la
     * feuille « Joindre le justificatif » offre photo, image ou PDF.
     *
     * « Plus tard » n'annule RIEN : le règlement est inscrit, sa ligne garde
     * « Joindre le justificatif ». Un écran qui refuse d'avancer se contourne
     * en cochant « espèces », et l'information est perdue au lieu d'être gagnée.
     */
    mutationFn: async (moyenCode: string) => {
      const paye = moyenCode !== "non_paye";
      if (!historiquePret || (paye && montantAInscrire === null))
        throw new Error(t("pme.paiement.incomplet"));
      return office().capture.enregistrerPaiement({
        pieceId,
        packId: pme.packId!,
        moyenCode,
        // Le montant et la date vont ensemble ou pas du tout : la base le
        // refuse autrement, et un paiement à moitié saisi ne se lit pas.
        montantMineur: paye ? montantAInscrire : null,
        devise,
        payeLe: paye && montantAInscrire !== null ? dateDuPaiement : null,
        reference: referenceSaisie.trim() === "" ? null : referenceSaisie.trim(),
      });
    },
    // La feuille reste ouverte le temps de la coche du bouton (`apresLaCoche`).
    onSuccess: async () => {
      effacerErreur();
      await qc.invalidateQueries({ queryKey: ["paiements", pieceId] });
    },
    onError: (e: unknown) => poserErreur("autre", e),
  });

  const deja = paiements.data ?? [];

  /*
   * =========================== CE QUI EST PAYÉ AUJOURD'HUI, ET CE QUI RESTE
   *
   * Les lignes ÉTEINTES ne comptent pas — ni dans le reste dû, ni dans le
   * reçu. Elles restent affichées : l'histoire d'un fait comptable ne se
   * cache pas, elle se barre (R7).
   */
  const vivants = deja.filter((p) => !p.eteint);
  const historiquePret =
    paiements.isSuccess &&
    !paiements.isFetching &&
    soldeDeLaPiece.isSuccess &&
    !soldeDeLaPiece.isFetching;
  const du = duDeLaPiece(ttcMineur, soldeDeLaPiece.data, devise);
  const avoirs = soldeDeLaPiece.data?.devise === devise ? soldeDeLaPiece.data.avoirs : [];
  const retenueAVerifier = soldeDeLaPiece.data?.retenueAVerifier === true;
  const suivie = soldeDeLaPiece.data?.suivieParLaComptabilite === true;
  const payeMineur = paiements.isSuccess ? totalDesPaiements(deja, devise) : null;
  // Les avoirs et la retenue n'ont pas pu être lus : le reste ne se déduit pas du seul total.
  const restantMineur =
    du.net === null || payeMineur === null || soldeDeLaPiece.isError
      ? null
      : Math.max(0, du.net - payeMineur);
  const solde =
    restantMineur !== null && restantMineur === 0 && (vivants.length > 0 || du.avoirs > 0);
  /*
   * En correction, la ligne corrigée ne compte pas : elle va s'éteindre. Un
   * ancien règlement sans montant connu ne doit donc pas empêcher d'inscrire
   * le bon (relevé par la revue de #102). Un autre règlement inscrit dans une
   * autre devise non plus : la base ne compte que ceux de la pièce, et chacun
   * se corrige à son tour.
   */
  const payeHorsCorrection = !paiements.isSuccess
    ? null
    : enCorrection
      ? totalDesPaiements(
          deja.filter((p) => p.id !== enCorrection && p.devise === devise),
          devise,
        )
      : payeMineur;

  /** Ce qu'on peut encore verser, la ligne corrigée mise à part : la retenue peut ne pas être gardée. */
  const resteSansRetenue =
    du.total === null || payeHorsCorrection === null
      ? null
      : Math.max(0, du.total - du.avoirs - payeHorsCorrection);

  /** Le montant lisible, aux décimales de sa devise — jamais divisé par 1000 en dur. */
  const lisible = (mineur: number | null, aux = decimales) =>
    mineur === null || aux === null ? "—" : montant(depuisUniteMineure(mineur, aux), locale);
  /** Le montant d'une ligne ; sa devise se dit quand ce n'est pas celle de la pièce. */
  const montantDeLaLigne = (p: PaiementDUnePiece) =>
    `${lisible(p.montantMineur, p.decimales)}${p.devise === devise ? "" : ` ${p.devise}`}`;

  /**
   * Le montant qu'on va inscrire.
   *
   * Après choix explicite de la totalité, ce qui RESTE à payer. Sur un
   * solde, proposer à nouveau le total entier est l'erreur qui a produit le
   * doublon du 13 octobre.
   */
  const refusDuMontant = decimales === null ? null : phraseDuRefus(montantSaisi, decimales);
  const montantAInscrire = (() => {
    if (!historiquePret || payeHorsCorrection === null || choix === null) return null;
    if (!partiel) {
      const entier = choix === "total" ? resteSansRetenue : restantMineur;
      return entier !== null && Number.isSafeInteger(entier) && entier > 0 ? entier : null;
    }
    if (decimales === null) return null;
    // Sur ses chiffres, jamais par un flottant : « 0,1 » + « 0,2 » n'a pas à
    // valoir 0,30000000000000004, et un montant plus précis que la devise ne
    // s'arrondit pas en silence — il ne se lit pas, et l'écran dit pourquoi
    // (`refusDuMontant`, plus bas).
    const saisi = saisieDecimale(montantSaisi);
    if (saisi === null || refusDeSaisie(montantSaisi, decimales) !== null) return null;
    const mineur = Number(enUnitesExactes(saisi, decimales));
    return Number.isSafeInteger(mineur) && mineur > 0 ? mineur : null;
  })();

  /**
   * Corriger un moyen de paiement — par une annulation, jamais par une rature.
   *
   * « Il faut avoir le moyen de retour si le moyen de paiement choisi est
   * faux. » Le voici : la ligne s'éteint, motivée, et l'ancienne reste
   * lisible. Inscrire le bon moyen est ensuite le geste ordinaire.
   */
  const annuler = useMutation({
    mutationFn: ({ paiementId, motifId }: { paiementId: string; motifId: string }) =>
      office().capture.annulerPaiement(paiementId, motifId),
    onSuccess: async () => {
      effacerErreur();
      setACorriger(null);
      await qc.invalidateQueries({ queryKey: ["paiements", pieceId] });
    },
    onError: (e: unknown) => poserErreur("autre", e),
  });
  const libelleDuMoyen = (code: string) =>
    (moyens.data ?? []).find((m) => m.code === code)?.libelle ?? code;
  const exigeUnePreuve = (code: string) =>
    (moyens.data ?? []).find((m) => m.code === code)?.exigeJustificatif ?? false;
  /*
   * Le numero du cheque, de la traite, la reference du virement.
   *
   * C'est ce que l'extrait bancaire reprendra, et donc ce qui permet de
   * rapprocher. Il n'existait nulle part : l'expert ouvrait la photo du
   * talon, dechiffrait le numero a l'oeil, et le recopiait.
   *
   * Quels moyens en portent une est une donnee du pack, pas une regle
   * d'ecran — comme le justificatif juste au-dessus (R4, R10).
   */
  const exigeUneReference = (code: string) =>
    (moyens.data ?? []).find((m) => m.code === code)?.exigeReference ?? false;

  /**
   * ============================================= LE REÇU DE DÉPENSE OU DE REVENU
   *
   * Demandé le 10 octobre : « Malica génère le reçu de dépense ou de revenu
   * et le moyen de paiement ».
   *
   * Le contenu vient du Socle — la somme en unités mineures, le refus d'un
   * reçu sans paiement, les décimales du pack. Cet écran ne compose rien : il
   * rassemble ce que la lecture a cité, appelle le moteur, dessine, et dépose
   * le résultat comme une PIÈCE de plus, rattachée à la facture.
   *
   * Les mentions obligatoires descendent du pack, traduites (R4). Une mention
   * écrite ici serait fausse dans la juridiction suivante, et personne ne le
   * verrait avant un contrôle.
   */
  const recu = useMutation({
    mutationFn: async () => {
      if (sens === null || decimales === null || !pme.packId) return null;
      const mentions = await office().referential.mentionsDuPack(pme.packId, locale);
      const emisLe = jourLocal(new Date());
      /*
       * Seuls les paiements QUI ONT EU LIEU. « Pas encore payé » est une
       * réponse valable sur une facture à trente jours, et ce n'est pas un
       * règlement : le faire figurer sur un reçu attesterait d'un versement
       * qui n'existe pas.
       */
      const attestes = vivants.filter((p) => p.montantMineur !== null);
      const construit = construireRecu({
        sens,
        decimales,
        devise,
        dossier: { nom: pme.orgName, matricule: pme.matricule },
        tiers,
        piece: { reference, date: dateDeLaPiece },
        paiements: attestes.map((p) => ({
          moyen: libelleDuMoyen(p.moyenCode),
          montant: depuisUniteMineure(p.montantMineur!, decimales),
          date: p.payeLe,
        })),
        // Seulement celles que le pack rend obligatoires : un reçu qui
        // recopierait toute la liste serait illisible.
        mentions: mentions.filter((m) => m.mandatory).map((m) => m.label),
        libelles: {
          titreDepense: t("pme.recu.titre.depense"),
          titreRevenu: t("pme.recu.titre.revenu"),
          dossier: t("pme.recu.dossier"),
          matricule: t("pme.recu.matricule"),
          tiers: t("pme.recu.tiers"),
          piece: t("pme.recu.piece"),
          date: t("pme.recu.date"),
          moyen: t("pme.paiement.moyen"),
          montant: t("pme.recu.montant"),
          total: t(sens === "revenu" ? "pme.recu.totalVente" : "pme.recu.total"),
          emisLe: t("pme.recu.emisLe"),
        },
        emisLe,
      });

      const { rendreRecuEnPdf } = await import("@/capabilities/recu-pdf");
      const rendu = await rendreRecuEnPdf(construit, dir);
      const cle = await vidage().deposer(
        {
          /*
           * La clé dit CE QUE le reçu atteste : deux appuis, ou un appui
           * rejoué depuis la file, donnent le même reçu et non deux
           * (audit du 25 octobre 2026). Un règlement de plus fait un autre reçu.
           */
          cle: await cleDuRecu(
            pieceId,
            attestes.map((p) => p.id),
          ),
          tenantId: pme.tenantId,
          entityId: pme.entityId,
          source: "pdf",
          // Le reçu suit la facture : transmise, il part avec elle.
          vis: visDeLaPiece,
          contentType: "application/pdf",
          documentKind: "recu_de_paiement",
          sourcePieceId: pieceId,
          // Ce que le reçu atteste : s'il en annule un, le reçu le saura.
          paiementsAttestes: attestes.map((p) => p.id),
          nomFichier: rendu.name,
        },
        rendu.blob,
      );
      /*
       * Ce que la file rend, et ce qu'on en fait.
       *
       * `null` : l'element a ete purge, donc la piece est partie — c'est
       * arrive. Un element avec `pieceId` : enregistre. Un element en
       * `echec_definitif` : l'API a refuse, et jusqu'ici ce refus passait par
       * `onSuccess` sans un mot. Un element encore en file au bout de huit
       * secondes n'est pas un echec : il partira au retour du reseau, et on
       * le DIT plutot que de laisser croire qu'il ne s'est rien passe.
       */
      const element = await vidage().attendre(cle, 8_000);
      if (element?.etat === "echec_definitif")
        throw new Error(element.derniereErreur ?? t("common.error"));
      return element;
    },
    onSuccess: async (element) => {
      effacerErreur();
      setRecuEnAttente(element !== null && element.pieceId === null);
      setRecuCree(element === null || element.pieceId !== null);
      await qc.invalidateQueries({ queryKey: ["pieces", pme.tenantId] });
      await qc.invalidateQueries({ queryKey: ["piece", pieceId] });
      await qc.invalidateQueries({ queryKey: ["joints", pieceId] });
    },
    onError: (e: unknown) => poserErreur("recu", e),
  });

  // Un reçu atteste d'un règlement : sans montant payé, il n'atteste de rien.
  // Le Socle le refuse ; l'écran ne propose donc pas le geste.
  const recuPossible =
    historiquePret &&
    payeMineur !== null &&
    sens !== null &&
    decimales !== null &&
    vivants.some((p) => p.montantMineur !== null);

  /** « Pas encore payé » : un constat, pas un moyen — il a son propre bouton. */
  const nonPaye = (moyens.data ?? []).find((m) => m.code === "non_paye") ?? null;
  const moyensPayes = (moyens.data ?? []).filter((m) => m.code !== "non_paye");
  const referenceExigee = moyenChoisi !== null && exigeUneReference(moyenChoisi);
  /** Un achat payé ainsi expose-t-il à une amende ? La base dit pour quel moyen, et combien. */
  const amende = useQuery({
    queryKey: [
      "paiements",
      pieceId,
      "amende",
      moyenChoisi,
      dateDuPaiement,
      montantAInscrire,
      enCorrection,
    ],
    queryFn: () =>
      office().capture.amendePourEspeces(
        pieceId,
        moyenChoisi!,
        dateDuPaiement,
        montantAInscrire!,
        enCorrection,
      ),
    enabled: ajoutOuvert && sens === "depense" && moyenChoisi !== null && montantAInscrire !== null,
  });
  /** Le motif choisi retire le règlement sans le remplacer (référentiel). */
  const motifQuiRetire =
    enCorrection !== null &&
    (motifs.data ?? []).find((m) => m.id === motifChoisi)?.remplace === false;
  /*
   * Le plafond d'un montant. En correction, le règlement corrigé en est un aussi : si le total a
   * été relu plus bas depuis, sa date ou son moyen se corrigent sans que son montant monte (la
   * règle de la base, `capture.un_reglement_dit_vrai`).
   */
  const corrige = deja.find((p) => p.id === enCorrection && p.devise === devise);
  const plafond =
    resteSansRetenue === null ? null : Math.max(resteSansRetenue, corrige?.montantMineur ?? 0);
  /** « C'est ce qui reste à payer » n'est vrai que si le plafond est le reste. */
  const plafondEstLeReste = plafond === resteSansRetenue && du.retenue === 0;
  /*
   * 10 novembre 2026 : sur une pièce dont le total lu est nul ou négatif, le
   * reste vaut zéro sans qu'aucun règlement n'existe. « J'ai tout payé »
   * n'avait alors rien à inscrire et « Enregistrer » restait gris sans un mot ;
   * « Une partie seulement » annonçait un plafond de zéro et laissait partir un
   * montant que la base refuse (`refus.paiement.depasse_le_total`). La feuille dit
   * donc qu'il n'y a rien à régler, et un montant au-dessus du plafond ne part
   * plus.
   */
  const rienARegler = enCorrection === null && plafond !== null && plafond === 0;
  const depasseLePlafond =
    partiel && plafond !== null && montantAInscrire !== null && montantAInscrire > plafond;
  const enregistrable =
    motifQuiRetire ||
    (moyenChoisi !== null &&
      historiquePret &&
      !inscrire.isPending &&
      montantAInscrire !== null &&
      !depasseLePlafond &&
      !(referenceExigee && referenceSaisie.trim() === "") &&
      (enCorrection === null || motifChoisi !== null));

  const etat =
    paiements.isSuccess && soldeDeLaPiece.isSuccess ? etatDuReglement(du, deja, devise) : null;
  const historique = historiqueDuReglement(deja);
  const vente = sens === "revenu";
  const libelleDuMotif = (id: string | null) =>
    (motifs.data ?? []).find((m) => m.id === id)?.libelle ?? "";
  const jourCourt = (iso: string | null) => (iso ? jourEtMois(iso, locale) : "");

  const ouvrirLaCorrection = (id: string) => {
    const p = deja.find((x) => x.id === id);
    if (!p) return;
    effacerErreur();
    setEnCorrection(id);
    setMotifChoisi(null);
    setChoix("partie");
    setMontantSaisi(
      // Saisi comme on l'écrit : la virgule décimale, sans séparateur de milliers.
      // Inscrit dans une autre devise que la pièce, son montant ne se reprend pas : 100 dinars ne
      // font pas 100 euros, et la personne dit le bon.
      p.montantMineur === null || p.devise !== devise
        ? ""
        : String(depuisUniteMineure(p.montantMineur, p.decimales)).replace(".", ","),
    );
    setMoyenChoisi(p.moyenCode);
    setDateDuPaiement(p.payeLe ?? aujourdHui);
    setReferenceSaisie(p.reference ?? "");
    onAjout(true);
  };
  const fermerLaFeuille = () => {
    // Une correction abandonnée ne laisse rien derrière elle : « Ajouter »
    // s'ouvre ensuite vide, pas sur l'ancien règlement prêt à être réinscrit.
    if (enCorrection !== null) {
      setChoix(null);
      setMontantSaisi("");
      setMoyenChoisi(null);
      setReferenceSaisie("");
      setDateDuPaiement(aujourdHui);
    }
    setEnCorrection(null);
    setMotifChoisi(null);
    onAjout(false);
  };

  const corriger = useMutation({
    mutationFn: async () => {
      if (enCorrection && motifChoisi && motifQuiRetire)
        return office().capture.annulerPaiement(enCorrection, motifChoisi);
      if (!enCorrection || !motifChoisi || !moyenChoisi || montantAInscrire === null)
        throw new Error(t("pme.paiement.incomplet"));
      return office().capture.corrigerPaiement({
        paiementId: enCorrection,
        motifId: motifChoisi,
        moyenCode: moyenChoisi,
        montantMineur: montantAInscrire,
        devise,
        payeLe: dateDuPaiement,
        reference: referenceSaisie.trim() === "" ? null : referenceSaisie.trim(),
      });
    },
    onSuccess: async () => {
      effacerErreur();
      await qc.invalidateQueries({ queryKey: ["paiements", pieceId] });
    },
    onError: (e: unknown) => poserErreur("autre", e),
  });

  /**
   * L'instant de l'écriture réussie (inscription ou correction), 0 sinon : la coche du bouton.
   * Quand elle a fini, la feuille se referme vide et l'écran ramène l'état du règlement.
   */
  const faitLe = inscrire.isSuccess
    ? inscrire.submittedAt
    : corriger.isSuccess
      ? corriger.submittedAt
      : 0;
  /** Ce qui manque encore : un bouton éteint dit pourquoi. Une borne ou un refus se disent déjà. */
  const manque =
    enregistrable || !historiquePret || rienARegler || inscrire.isPending || corriger.isPending
      ? null
      : montantAInscrire === null
        ? refusDuMontant
          ? null
          : "pme.paiement.manque.montant"
        : moyenChoisi === null
          ? "pme.paiement.manque.moyen"
          : referenceExigee && referenceSaisie.trim() === ""
            ? "pme.paiement.manque.reference"
            : enCorrection !== null && motifChoisi === null
              ? "pme.paiement.manque.motif"
              : null;

  const apresLaCoche = () => {
    const inscrit = inscrire.data;
    if (inscrit && inscrire.variables && exigeUnePreuve(inscrire.variables))
      joindreA(inscrit, null);
    inscrire.reset();
    corriger.reset();
    setChoix(null);
    setMontantSaisi("");
    setReferenceSaisie("");
    setMoyenChoisi(null);
    setDateDuPaiement(aujourdHui);
    setEnCorrection(null);
    setMotifChoisi(null);
    onAjout(false);
    onInscrit?.();
  };

  return (
    <section className="grid gap-3">
      {paiements.isPending || soldeDeLaPiece.isPending ? (
        <p role="status">{t("common.loading")}</p>
      ) : null}
      {paiements.error || soldeDeLaPiece.error || moyens.error ? (
        <div role="alert" className="text-[13px] text-signal-warn">
          <p>
            {texteDeLErreur(
              paiements.error ?? soldeDeLaPiece.error ?? moyens.error,
              "components/malica/comment-c-est-paye",
              t("common.error"),
            )}
          </p>
          <button
            type="button"
            className="min-h-[44px] underline"
            onClick={() => {
              void paiements.refetch();
              void soldeDeLaPiece.refetch();
              void moyens.refetch();
            }}
          >
            {t("doc.retry")}
          </button>
        </div>
      ) : null}
      {/*
       * ======================================== 1 · L'ÉTAT, EN UNE PHRASE
       *
       * Maquette « Paiements d'une pièce », validée par Wissem le 25 octobre
       * 2026 : où en est la pièce se lit d'abord, en une phrase — payée, en
       * partie (avec le reste), pas encore, ou le total à confirmer. Jamais un
       * « — » qu'il faudrait interpréter.
       */}
      {etat ? (
        <div className="grid gap-2 rounded-[18px] bg-card p-4" data-retour-cle="reglement">
          <span
            className={`flex items-center gap-2 text-[13px] font-semibold ${
              (etat.kind === "paye" && !retenueAVerifier) || etat.kind === "couverte"
                ? "text-signal-ok"
                : etat.kind === "paye" ||
                    etat.kind === "a_payer" ||
                    etat.kind === "partiel" ||
                    etat.kind === "a_confirmer" ||
                    etat.kind === "illisible"
                  ? "text-signal-warn"
                  : "text-text-2"
            }`}
          >
            <i aria-hidden className="h-2 w-2 rounded-full bg-current" />
            {etat.kind === "paye"
              ? retenueAVerifier
                ? t(
                    vente
                      ? "pme.paiement.etat.retenueAVerifierVente"
                      : "pme.paiement.etat.retenueAVerifier",
                  )
                : t(vente ? "pme.paiement.etat.payeVente" : "pme.paiement.etat.paye")
              : etat.kind === "a_payer"
                ? t(vente ? "pme.paiement.etat.aEncaisser" : "pme.paiement.etat.aPayer")
                : etat.kind === "couverte"
                  ? t(vente ? "pme.paiement.etat.couverteVente" : "pme.paiement.etat.couverte")
                  : etat.kind === "partiel"
                    ? t(vente ? "pme.paiement.etat.partielVente" : "pme.paiement.etat.partiel")
                    : etat.kind === "non_paye"
                      ? t(vente ? "pme.paiement.etat.nonPayeVente" : "pme.paiement.etat.nonPaye")
                      : etat.kind === "a_confirmer"
                        ? t("pme.paiement.etat.aConfirmer")
                        : etat.kind === "illisible"
                          ? t("pme.paiement.incomplet")
                          : t("pme.paiement.etat.rien")}
          </span>
          {/* L'avancement : payé sur le TTC, quand les deux sont connus. */}
          {etat.kind === "paye" || etat.kind === "partiel" || etat.kind === "a_payer" ? (
            <span
              aria-hidden
              className="order-last flex h-1.5 overflow-hidden rounded-full bg-muted"
            >
              <i
                className={
                  etat.kind === "paye" && !retenueAVerifier ? "bg-signal-ok" : "bg-signal-warn"
                }
                style={{
                  // Les avoirs éteignent leur part de la facture, comme un règlement.
                  width: `${du.net ? Math.min(100, Math.round(((etat.paye + du.avoirs) / (du.net + du.avoirs)) * 100)) : 100}%`,
                }}
              />
            </span>
          ) : null}
          {etat.kind === "paye" ? (
            <b className="num text-[24px] font-semibold tracking-[-0.03em]">
              {lisible(etat.paye)} {devise}
            </b>
          ) : etat.kind === "partiel" || etat.kind === "a_payer" ? (
            <b className="num text-[24px] font-semibold tracking-[-0.03em]">
              {t("pme.paiement.grand.reste", { montant: `${lisible(etat.reste)} ${devise}` })}
            </b>
          ) : null}
          <span className="text-[13px] leading-[1.45] text-text-2">
            {etat.kind === "paye"
              ? retenueAVerifier
                ? t(
                    suivie
                      ? "pme.paiement.phrase.retenueSuivie"
                      : "pme.paiement.phrase.retenueSeule",
                    { retenue: `${lisible(du.retenue)} ${devise}` },
                  )
                : du.retenue > 0
                  ? t(
                      vente
                        ? "pme.paiement.phrase.retenueADeclarerVente"
                        : "pme.paiement.phrase.retenueADeclarer",
                      {
                        retenue: `${lisible(du.retenue)} ${devise}`,
                      },
                    )
                  : t(vente ? "pme.paiement.phrase.payeVente" : "pme.paiement.phrase.paye")
              : etat.kind === "a_payer" || etat.kind === "couverte"
                ? t("pme.paiement.phrase.avoirDeduit", { count: avoirs.length })
                : etat.kind === "partiel"
                  ? t(vente ? "pme.paiement.phrase.partielVente" : "pme.paiement.phrase.partiel", {
                      paye: lisible(etat.paye),
                      total: lisible(du.net),
                    })
                  : etat.kind === "non_paye"
                    ? t("pme.paiement.phrase.nonPaye", { date: jourCourt(etat.depuis) })
                    : etat.kind === "a_confirmer"
                      ? t(
                          vente
                            ? "pme.paiement.phrase.aConfirmerVente"
                            : "pme.paiement.phrase.aConfirmer",
                          { paye: lisible(etat.paye) },
                        )
                      : etat.kind === "rien"
                        ? t("pme.paiement.phrase.rien")
                        : null}
          </span>
        </div>
      ) : null}

      {/* D'où vient le reste, quand un avoir l'a réduit : la facture, l'avoir, le versé. */}
      {avoirs.length > 0 && du.total !== null && payeMineur !== null ? (
        <LignesDuCompte
          lignes={[
            { cle: "total", mot: t("pme.paiement.compte.total"), valeur: lisible(du.total) },
            ...avoirs.map((a) => ({
              cle: a.pieceId,
              mot: a.reference
                ? t("pme.paiement.compte.avoir", { reference: a.reference })
                : t("pme.paiement.compte.avoirSansNumero"),
              valeur: `− ${lisible(a.montantMineur)}`,
            })),
            ...(du.retenue > 0 && !retenueAVerifier
              ? [
                  {
                    cle: "retenue",
                    mot: t("pme.paiement.compte.retenue"),
                    valeur: `− ${lisible(du.retenue)}`,
                  },
                ]
              : []),
            ...(payeMineur > 0
              ? [
                  {
                    cle: "paye",
                    mot: t(vente ? "pme.paiement.compte.encaisse" : "pme.paiement.compte.paye"),
                    valeur: `− ${lisible(payeMineur)}`,
                  },
                ]
              : []),
          ]}
          reste={{
            mot: t(vente ? "pme.paiement.resteVente" : "pme.paiement.reste"),
            valeur: `${lisible(restantMineur)} ${devise}`,
          }}
        />
      ) : null}

      {/*
       * ============================== 2 · LE GESTE QUI A UN SENS MAINTENANT
       *
       * « Ajouter un règlement » tant que ce n'est pas soldé ; « Pas encore
       * payé » seulement quand rien n'est inscrit — proposé à côté d'un
       * règlement, il disait le contraire de la ligne d'en dessous.
       */}
      {!solde ? (
        <div className="grid gap-2">
          <button
            type="button"
            onClick={() => {
              setEnCorrection(null);
              onAjout(true);
            }}
            disabled={!historiquePret || moyensPayes.length === 0}
            className="flex h-[52px] w-full items-center justify-center gap-2 rounded-full bg-foreground text-[15px] font-semibold text-background disabled:opacity-40"
          >
            <Plus className="h-[18px] w-[18px]" aria-hidden />
            {t("pme.paiement.ajouterUn")}
          </button>
          {nonPaye && vivants.length === 0 ? (
            <button
              type="button"
              // Ce constat ne passe pas par la feuille : sa réussite ne doit pas y rester affichée.
              onClick={() => inscrire.mutate(nonPaye.code, { onSuccess: () => inscrire.reset() })}
              disabled={inscrire.isPending || !historiquePret}
              className="h-[48px] w-full rounded-full border border-border text-[14px] font-medium hover:bg-accent disabled:opacity-40"
            >
              {vente ? t("pme.paiement.etat.nonPayeVente") : nonPaye.libelle}
            </button>
          ) : null}
        </div>
      ) : null}
      {erreur && erreurDe !== "recu" && !ajoutOuvert ? (
        <p role="alert" className="text-[12.5px] text-signal-warn">
          {erreur}
        </p>
      ) : null}

      {vivants.length > 0 || historique.length > 0 ? (
        <>
          {preuveEnAttente ? (
            <p role="status" className="text-[12.5px] leading-[1.45] text-text-2">
              {t("pme.joindre.horsLigne")}
            </p>
          ) : null}
          {/* 3 · ce qui compte aujourd'hui : les règlements vivants, seuls. */}
          <ul className="grid gap-2">
            {vivants.map((p) => (
              <li key={p.id} className="rounded-[18px] border border-border bg-card px-4 py-3">
                <span className="flex items-baseline justify-between gap-3">
                  <span className="text-[14px] font-semibold">
                    {p.moyenCode === "non_paye"
                      ? t(vente ? "pme.paiement.etat.nonPayeVente" : "pme.paiement.etat.nonPaye")
                      : libelleDuMoyen(p.moyenCode)}
                    {p.reference ? (
                      <span className="num ms-1.5 text-[12px] font-normal text-text-2">
                        {p.reference}
                      </span>
                    ) : null}
                  </span>
                  {/*
                   * Le montant aux décimales de SA devise, jamais divisé par 1000
                   * en dur : juste en dinars, faux en euros — et invisible (R4).
                   */}
                  {p.montantMineur !== null ? (
                    <span className="num shrink-0 text-[14px]">{montantDeLaLigne(p)}</span>
                  ) : null}
                </span>
                <span className="mt-0.5 block text-[12px] text-text-2">
                  {jourCourt(p.payeLe ?? p.createdAt)}
                </span>
                {/* Le manque se dit, et le bouton qui y répond est là. */}
                {p.justificatifPieceId === null && exigeUnePreuve(p.moyenCode) ? (
                  <button
                    type="button"
                    onClick={() => joindreA(p.id, null)}
                    className="mt-1.5 flex min-h-[44px] items-center gap-1.5 text-[13px] font-medium text-signal-warn"
                  >
                    <FileText className="h-[18px] w-[18px]" aria-hidden />
                    {t("pme.paiement.preuve.joindre")}
                  </button>
                ) : p.justificatifPieceId !== null ? (
                  <span className="mt-2 flex items-center gap-3">
                    <ApercuDePiece pieceId={p.justificatifPieceId} className="vignette" />
                    <span className="min-w-0 flex-1 text-[12.5px] text-signal-ok">
                      {t("pme.paiement.preuve.jointe")}
                    </span>
                    <button
                      type="button"
                      onClick={() => setPreuveVue(p.justificatifPieceId)}
                      className="min-h-[44px] text-[13px] font-semibold underline underline-offset-4"
                    >
                      {t("pme.paiement.preuve.voir")}
                    </button>
                    <button
                      type="button"
                      onClick={() => joindreA(p.id, p.justificatifPieceId)}
                      className="min-h-[44px] text-[13px] font-semibold underline underline-offset-4"
                    >
                      {t("pme.paiement.preuve.remplacer")}
                    </button>
                  </span>
                ) : null}

                {/*
                 * ======================================= LE RETOUR EN ARRIÈRE
                 *
                 * On n'efface pas : on annule, avec un motif, et l'ancienne ligne
                 * rejoint l'historique (R7). Un règlement se CORRIGE d'un geste ;
                 * « pas encore payé » se retire (« Ce n'était pas exact »).
                 */}
                {p.moyenCode === "non_paye" ? (
                  aCorriger === p.id ? (
                    <span className="mt-2 grid gap-1.5">
                      <span className="text-[12.5px] leading-[1.45] text-text-2">
                        {t("pme.paiement.pasExact.explique")}
                      </span>
                      {(motifs.data ?? [])
                        .filter((m) => m.proposable && m.pour === "non_paye")
                        .slice(0, 1)
                        .map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            disabled={annuler.isPending}
                            onClick={() => annuler.mutate({ paiementId: p.id, motifId: m.id })}
                            className="min-h-[44px] rounded-full border border-border px-4 text-[13.5px] font-medium hover:bg-accent disabled:opacity-40"
                          >
                            {t(
                              vente
                                ? "pme.paiement.pasExact.retirerVente"
                                : "pme.paiement.pasExact.retirer",
                            )}
                          </button>
                        ))}
                      <button
                        type="button"
                        onClick={() => setACorriger(null)}
                        className="min-h-[36px] text-start text-[12.5px] text-text-2 underline underline-offset-2"
                      >
                        {t("common.cancel")}
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setACorriger(p.id)}
                      className="mt-1 min-h-[40px] text-[13px] text-text-2 underline underline-offset-2"
                    >
                      {t("pme.paiement.pasExact")}
                    </button>
                  )
                ) : (
                  <button
                    type="button"
                    onClick={() => ouvrirLaCorrection(p.id)}
                    disabled={decimales === null}
                    className="mt-1 min-h-[40px] text-[13px] text-text-2 underline underline-offset-2 disabled:opacity-40"
                  >
                    {t("pme.paiement.corrigerCe")}
                  </button>
                )}
              </li>
            ))}
          </ul>

          {/*
           * 4 · L'HISTORIQUE, REPLIÉ : chaque règlement annulé une fois, avec la
           * date et le motif de son annulation. La ligne d'annulation n'est plus
           * une ligne de plus.
           */}
          {historique.length > 0 ? (
            <div className="grid gap-2">
              <button
                type="button"
                onClick={() => setHistoriqueOuvert(!historiqueOuvert)}
                aria-expanded={historiqueOuvert}
                className="flex min-h-[44px] items-center justify-between text-[13px] text-text-2"
              >
                <span>{t("pme.paiement.historique", { count: historique.length })}</span>
                <span aria-hidden>{historiqueOuvert ? "\u2303" : "\u2304"}</span>
              </button>
              {historiqueOuvert ? (
                <ul className="grid gap-1.5">
                  {historique.map((h) => (
                    <li key={h.ligne.id} className="rounded-[14px] bg-muted px-3.5 py-2.5">
                      <span className="flex items-baseline justify-between gap-3 text-text-2">
                        <span className="text-[13px] line-through">
                          {h.ligne.moyenCode === "non_paye"
                            ? t(
                                vente
                                  ? "pme.paiement.etat.nonPayeVente"
                                  : "pme.paiement.etat.nonPaye",
                              )
                            : libelleDuMoyen(h.ligne.moyenCode)}
                        </span>
                        {h.ligne.montantMineur !== null ? (
                          <span className="num text-[13px] line-through">
                            {montantDeLaLigne(h.ligne)}
                          </span>
                        ) : null}
                      </span>
                      <span className="mt-0.5 block text-[12px] text-text-2">
                        {t("pme.paiement.annuleLe", {
                          date: jourCourt(h.le),
                          motif: libelleDuMotif(h.motifId),
                        })}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          {/*
           * ========================================== LE REÇU, QUAND IL A UN SENS
           *
           * Seulement une fois un règlement inscrit, et seulement si le sens est
           * tranché : un « reçu de dépense » posé sur une vente est un document
           * faux. Une fois produit, il rejoint « Documents liés » (onglet Suivi),
           * et l'écran le DIT — « il ne se passe rien » était le défaut du
           * 13 octobre.
           */}
          {recuPossible ? (
            <button
              type="button"
              onClick={() => recu.mutate()}
              disabled={recu.isPending}
              className="flex h-[48px] w-full items-center justify-center gap-2 rounded-full border border-foreground text-[14px] font-medium hover:bg-accent disabled:opacity-40"
            >
              <FileText className="h-[16px] w-[16px]" aria-hidden />
              {recu.isPending ? t("common.loading") : t("pme.recu.generer")}
            </button>
          ) : null}
          {erreur && erreurDe === "recu" ? (
            <p className="text-[12.5px] text-signal-warn">{erreur}</p>
          ) : null}
          {recuEnAttente ? (
            <p role="status" className="text-[12.5px] text-text-2">
              {t("pme.recu.enAttente")}
            </p>
          ) : recuCree ? (
            <p role="status" className="text-[12.5px] text-signal-ok">
              {t("pme.recu.cree")}
            </p>
          ) : null}
        </>
      ) : null}

      {/*
       * ============================================ LA FEUILLE, EN TROIS TEMPS
       *
       * Rendue dans `document.body`, comme l'aide ⓘ : un écran animé par
       * `transform` deviendrait le cadre du `position: fixed`.
       *
       * Les gardes d'avant restent les mêmes, et c'est voulu : le montant se
       * CHOISIT (totalité ou partie — jamais pré-coché, c'est en reproposant
       * le total qu'on a fabriqué le doublon du 13 octobre), rien ne part
       * avant que l'historique ait répondu, et la référence est exigée quand
       * le pack le dit. Quand le moyen l'exige, « Joindre le justificatif » s'ouvre
       * une fois le règlement enregistré — « Plus tard » n'annule rien.
       */}
      {ajoutOuvert && (!solde || enCorrection !== null) ? (
        <FeuilleDuBas
          titre={t(
            enCorrection
              ? "pme.paiement.correction.titre"
              : vente
                ? "pme.paiement.titreVente"
                : "pme.paiement.titre",
          )}
          onFermer={fermerLaFeuille}
          feuilleRef={feuille}
          disposition="grid gap-5 overflow-y-auto"
        >
          {enCorrection ? (
            <p className="text-[13px] leading-[1.45] text-text-2">
              {t("pme.paiement.correction.explique")}
            </p>
          ) : null}

          {/* 1 · combien */}
          <div className="grid gap-2">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              {t("pme.paiement.temps.combien")}
            </p>
            {/* En correction, la borne dit le vrai plafond ; « reste 0 » trompait. */}
            {!enCorrection &&
            du.retenue === 0 &&
            restantMineur !== null &&
            payeMineur !== null &&
            payeMineur + du.avoirs > 0 ? (
              <p className="flex items-baseline justify-between gap-3 text-[13px]">
                <span className="text-text-2">
                  {t(vente ? "pme.paiement.resteVente" : "pme.paiement.reste")}
                </span>
                <span className="num font-medium">{lisible(restantMineur)}</span>
              </p>
            ) : null}
            {enCorrection ? null : du.retenue > 0 && resteSansRetenue !== null && !rienARegler ? (
              /* La facture imprime une retenue : ce qui a été versé se choisit, il ne se devine pas. */
              <>
                <LignesDuCompte
                  lignes={[
                    {
                      cle: "ttc",
                      mot: t(
                        resteSansRetenue === du.total
                          ? "pme.paiement.compte.ttc"
                          : "pme.paiement.compte.resteTtc",
                      ),
                      valeur: lisible(resteSansRetenue),
                    },
                    {
                      cle: "retenue",
                      mot: t("pme.paiement.compte.retenue"),
                      valeur: `− ${lisible(du.retenue)}`,
                    },
                  ]}
                  reste={{
                    mot: t(vente ? "pme.paiement.compte.netVente" : "pme.paiement.compte.net"),
                    valeur: `${lisible(restantMineur)} ${devise}`,
                  }}
                />
                <div className="grid gap-2">
                  {(
                    [
                      [
                        "reste",
                        vente ? "netVente" : "net",
                        vente ? "gardeeVente" : "gardee",
                        restantMineur,
                      ],
                      ["total", "total", vente ? "pasGardeeVente" : "pasGardee", resteSansRetenue],
                      ["partie", "partie", null, null],
                    ] as const
                  ).map(([valeur, mot, sous, somme]) => (
                    <button
                      key={valeur}
                      type="button"
                      onClick={() => setChoix(valeur)}
                      aria-pressed={choix === valeur}
                      className={`flex min-h-[52px] items-center justify-between gap-3 rounded-[14px] border px-4 py-2 text-start ${
                        choix === valeur
                          ? "border-foreground bg-foreground text-background"
                          : "border-border hover:bg-accent"
                      }`}
                    >
                      <span className="grid gap-0.5">
                        <b className="text-[14px] font-semibold">
                          {mot === "partie"
                            ? t("pme.paiement.partie")
                            : t(`pme.paiement.choix.${mot}`)}
                        </b>
                        {sous ? (
                          <span
                            className={`text-[12.5px] ${choix === valeur ? "" : "text-text-2"}`}
                          >
                            {t(`pme.paiement.choix.${sous}`)}
                          </span>
                        ) : null}
                      </span>
                      {somme === null ? null : (
                        <span className="num shrink-0 text-[14px] font-medium">
                          {lisible(somme)}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
                {choix === "total" ? (
                  <div
                    role="alert"
                    className="grid gap-0.5 rounded-[14px] border border-signal-warn px-4 py-3 text-[12.5px] leading-[1.45]"
                  >
                    <b className="text-[13px] font-semibold text-signal-warn">
                      {t(
                        vente ? "pme.paiement.retenue.alerteVente" : "pme.paiement.retenue.alerte",
                      )}
                    </b>
                    <span className="text-text-2">
                      {t(
                        suivie
                          ? "pme.paiement.retenue.expliqueSuivie"
                          : "pme.paiement.retenue.expliqueSeule",
                        { retenue: `${lisible(du.retenue)} ${devise}` },
                      )}
                    </span>
                  </div>
                ) : null}
              </>
            ) : (
              <div className="grid grid-cols-2 gap-1 rounded-[18px] bg-muted p-1">
                {/*
                 * 27 octobre 2026 : sur une facture dont le total n'a pas été
                 * lu, « J'ai tout payé » n'avait aucun montant à inscrire, et
                 * « Enregistrer » restait gris sans un mot. Sans total, on
                 * saisit le montant ; et le choix se voit, comme les moyens.
                 */}
                <button
                  type="button"
                  onClick={() => setChoix("reste")}
                  disabled={du.net === null || rienARegler}
                  aria-pressed={choix === "reste"}
                  className={`min-h-[44px] rounded-[12px] px-2 text-[13.5px] font-medium disabled:opacity-40 ${
                    choix === "reste" ? "bg-foreground text-background shadow-sm" : "text-text-2"
                  }`}
                >
                  {t(vente ? "pme.paiement.toutVente" : "pme.paiement.tout")}
                </button>
                <button
                  type="button"
                  onClick={() => setChoix("partie")}
                  disabled={rienARegler}
                  aria-pressed={partiel}
                  className={`min-h-[44px] rounded-[12px] px-2 text-[13.5px] font-medium disabled:opacity-40 ${
                    partiel ? "bg-foreground text-background shadow-sm" : "text-text-2"
                  }`}
                >
                  {t("pme.paiement.partie")}
                </button>
              </div>
            )}
            {!enCorrection && du.net === null ? (
              <p className="text-[12.5px] leading-[1.45] text-text-2">
                {t(vente ? "pme.paiement.totalInconnuVente" : "pme.paiement.totalInconnu")}
              </p>
            ) : null}
            {/* Rien à régler : la feuille le dit au lieu de griser sans un mot. */}
            {rienARegler ? (
              <p role="status" className="text-[12.5px] leading-[1.45] text-signal-warn">
                {t("pme.paiement.rienARegler")}
              </p>
            ) : null}
            {partiel && !rienARegler ? (
              <label className="grid gap-1">
                <span className="text-[12.5px] text-text-2">
                  {t(vente ? "pme.paiement.combienVente" : "pme.paiement.combien")}
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={montantSaisi}
                  onChange={(e) => setMontantSaisi(e.target.value)}
                  className="num min-h-[50px] w-full rounded-[12px] border border-border bg-card px-3 text-[17px]"
                />
              </label>
            ) : null}
            {/* Le bouton ne se grise pas sans raison (revue de la PR 144). */}
            {partiel && refusDuMontant ? (
              <p role="alert" className="text-[12.5px] text-signal-warn">
                {t(refusDuMontant)}
              </p>
            ) : null}
            {/* La borne se dit AVANT d'être refusée par la base. */}
            {partiel &&
            plafond !== null &&
            !rienARegler &&
            (plafondEstLeReste || depasseLePlafond) ? (
              // Une indication tant que le montant tient ; une alerte quand il dépasse.
              <p
                role={depasseLePlafond ? "alert" : undefined}
                className={`text-[12.5px] ${depasseLePlafond ? "text-signal-warn" : "text-text-2"}`}
              >
                {plafondEstLeReste
                  ? t(vente ? "pme.paiement.borneVente" : "pme.paiement.borne", {
                      montant: `${lisible(plafond)} ${devise}`,
                    })
                  : t("refus.paiement.depasse_le_total")}
              </p>
            ) : null}
          </div>

          {/* 2 · comment */}
          <div className="grid gap-2">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              {t("pme.paiement.temps.comment")}
            </p>
            <div className="flex flex-wrap gap-2">
              {moyensPayes.map((m) => (
                <button
                  key={m.code}
                  type="button"
                  onClick={() => setMoyenChoisi(m.code)}
                  aria-pressed={moyenChoisi === m.code}
                  className={`min-h-[44px] rounded-full px-4 text-[14px] font-medium ${
                    moyenChoisi === m.code
                      ? "bg-foreground text-background"
                      : "border border-border hover:bg-accent"
                  }`}
                >
                  {m.libelle}
                </button>
              ))}
            </div>
            {moyenChoisi !== null && exigeUnePreuve(moyenChoisi) ? (
              <p className="text-[12.5px] text-text-2">{t("pme.paiement.preuve.apres")}</p>
            ) : null}
          </div>

          {/* 3 · quand, et la référence si le moyen en porte une */}
          <div className="grid gap-2">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              {t("pme.paiement.temps.quand")}
            </p>
            <div className="grid gap-1">
              <span className="text-[12.5px] text-text-2" aria-hidden>
                {t(vente ? "pme.paiement.quandVente" : "pme.paiement.quand")}
              </span>
              <ChampDeDate
                etiquette={t(vente ? "pme.paiement.quandVente" : "pme.paiement.quand")}
                valeur={dateDuPaiement}
                max={aujourdHui}
                onChange={(v) => setDateDuPaiement(v || aujourdHui)}
              />
            </div>
            {/* Un acompte précède souvent la facture : on le dit, sans bloquer. */}
            {dateDeLaPiece && dateDuPaiement < dateDeLaPiece ? (
              <p className="text-[12.5px] text-signal-warn">{t("pme.paiement.avantFacture")}</p>
            ) : null}
            {/* L'amende se dit, sans bloquer : le paiement a peut-être déjà eu lieu. */}
            {amende.data && !motifQuiRetire ? (
              <p role="status" className="text-[12.5px] leading-[1.45] text-signal-warn">
                {t("pme.paiement.amendeEspeces", {
                  seuil: montantEtDevise(montant(amende.data.seuil, locale), amende.data.devise),
                  amende: montantEtDevise(montant(amende.data.amende, locale), amende.data.devise),
                  reference: amende.data.reference,
                })}
              </p>
            ) : null}
            <LectureEnEchec
              lectures={[amende]}
              ou="components/malica/comment-c-est-paye"
              surface="societe"
            />
            {referenceExigee ? (
              <label className="grid gap-1">
                <span className="text-[12.5px] text-text-2">{t("pme.paiement.reference")}</span>
                <input
                  type="text"
                  value={referenceSaisie}
                  onChange={(e) => setReferenceSaisie(e.target.value)}
                  className="num min-h-[50px] w-full rounded-[12px] border border-border bg-card px-3 text-[15px]"
                />
              </label>
            ) : null}
          </div>

          {erreur && erreurDe !== "recu" ? (
            <p role="alert" className="text-[12.5px] text-signal-warn">
              {erreur}
            </p>
          ) : null}
          {/* 4 · pourquoi corriger : les motifs d'un règlement, seulement. */}
          {enCorrection ? (
            <div className="grid gap-2">
              <p className="text-[12.5px] text-text-2">{t("pme.paiement.pourquoi")}</p>
              <div className="flex flex-wrap gap-2">
                {(motifs.data ?? [])
                  .filter((m) => m.proposable && m.pour === "reglement")
                  .map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setMotifChoisi(m.id)}
                      aria-pressed={motifChoisi === m.id}
                      className={`min-h-[44px] rounded-full px-4 text-[13.5px] font-medium ${
                        motifChoisi === m.id
                          ? "bg-foreground text-background"
                          : "border border-border hover:bg-accent"
                      }`}
                    >
                      {m.libelle}
                    </button>
                  ))}
              </div>
              {motifQuiRetire ? (
                <p className="text-[12.5px] text-text-2">
                  {t("pme.paiement.correction.retireExplique")}
                </p>
              ) : null}
            </div>
          ) : null}

          {manque && faitLe === 0 ? (
            <p role="status" className="text-[12.5px] leading-[1.45] text-text-2">
              {t(manque)}
            </p>
          ) : null}
          <BoutonDEnregistrement
            libelle={
              motifQuiRetire
                ? t("pme.paiement.correction.retirer")
                : enCorrection
                  ? t("pme.paiement.correction.enregistrer")
                  : montantAInscrire !== null
                    ? t("pme.paiement.enregistrer", {
                        montant: lisible(montantAInscrire),
                        devise,
                      })
                    : t("pme.paiement.enregistrerSansMontant")
            }
            libelleEnCours={t("pme.enregistrement.enCours")}
            fait={t("pme.retour.reglement")}
            enCours={inscrire.isPending || corriger.isPending}
            faitLe={faitLe}
            incomplet={!enregistrable && faitLe === 0}
            classe="mb-3 h-[54px] w-full rounded-full bg-foreground text-[16px] font-semibold text-background disabled:opacity-40"
            onClick={() =>
              enCorrection ? corriger.mutate() : moyenChoisi && inscrire.mutate(moyenChoisi)
            }
            auRepos={apresLaCoche}
          />
        </FeuilleDuBas>
      ) : null}

      {/* « Joindre le justificatif » : photo, image ou PDF (maquette du 24 décembre 2026). */}
      {aProuver ? (
        <FeuilleDuJustificatif
          pieceId={pieceId}
          vis={visDeLaPiece}
          {...aProuver}
          onFermer={fermerLaPreuve}
          onJoint={(etat) => {
            setPreuveEnAttente(etat === "en_attente");
            fermerLaPreuve();
          }}
        />
      ) : null}
      {preuveVue ? (
        <FeuilleDuBas
          titre={t("pme.paiement.preuve.titre")}
          onFermer={() => setPreuveVue(null)}
          feuilleRef={feuilleDeVue}
          disposition="flex flex-col gap-4 overflow-y-auto"
        >
          <DocumentDUnePiece pieceId={preuveVue} label={t("pme.paiement.preuve.titre")} />
        </FeuilleDuBas>
      ) : null}
    </section>
  );
}
