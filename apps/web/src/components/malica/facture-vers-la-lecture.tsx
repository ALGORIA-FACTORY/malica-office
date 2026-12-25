/**
 * Une facture de Malica, vue et envoyée à la lecture de la société qui la paie (6 décembre 2026).
 *
 * ================================================================= POURQUOI
 *
 * Pour la société abonnée, la facture de son abonnement est une CHARGE : une facture d'achat
 * comme une autre, qui doit être lue et inscrite comme les autres. La télécharger puis la
 * réimporter à la main, c'était deux gestes et une occasion de l'oublier.
 *
 * ============================================================ CE QUI EST REPRIS
 *
 *   — le PDF : celui du bouton « PDF », dessiné par la même mise en page
 *     (`useRendreLaFacture`), gardé une fois en cache et partagé par la miniature et l'envoi ;
 *   — la miniature : sa première page, découpée dans ce PDF sans moteur PDF
 *     (`pagesJpegDuPdf`), dans le cadre de tous les aperçus (`ApercuDImage`, vignette) ;
 *   — l'envoi : le passage d'une pièce importée, et aucun autre. Deux boutons par facture,
 *     « Lecture » et « PDF » (décision du CEO, 6 décembre 2026). « Lecture » ouvre LA question
 *     de l'import (`QuestionDuType` : le dossier, donc la catégorie de la bibliothèque) ; la
 *     file de l'appareil (`vidage().deposer`) enregistre la pièce, dépose ses octets, et la
 *     pièce naît chez son auteur comme toute pièce importée (`visibiliteALaCapture`) ; l'écran
 *     de capture demande ensuite « Pour qui ? » — à lire comme une charge, à garder, à
 *     ranger — et la lecture part de là (`depart=destination`, comme « À lire »). La lecture
 *     désigne, le moteur déterministe juge : aucun verdict ne naît ici.
 *
 * ======================================================== UNE FACTURE, UNE PIÈCE
 *
 * La clé d'idempotence vient de la base (`mes_factures().cle_de_lecture`) : la même facture
 * envoyée deux fois — double toucher, deux onglets, réponse perdue — rend la même pièce
 * (`capture_piece_register`, `unique (tenant_id, idempotency_key)`). « Envoyée » se lit aussi
 * dans la base (`piece_id`), pas dans la mémoire de l'onglet.
 *
 * ========================================================= ET LA BIBLIOTHÈQUE ?
 *
 * Pas de bouton « Bibliothèque » : la bibliothèque n'a pas de rangement à elle. Elle montre les pièces de la société (`capture.listAvecLecture`), chacune au dossier de
 * son type (`ref.document_types.dossier`). La pièce envoyée y paraît donc d'elle-même, au
 * dossier que la lecture lui donne ; un second dépôt ferait une seconde pièce, donc un doublon.
 *
 * La pièce entre dans la société FACTURÉE (`societe_id`). Ouverte sur une autre société de la
 * licence, la ligne dit où l'envoyer plutôt que de déposer au mauvais endroit.
 */
import { useQueryClient, useMutation } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { QuestionDuType } from "@/components/malica/question-du-type";

import { pagesJpegDuPdf } from "@/capabilities/pages-du-pdf";
import { ApercuDImage } from "@/components/malica/apercu-de-piece";
import { usePme } from "@/components/malica/pme-context";
import { clePiecesLues } from "@/hooks/use-pieces-lues";
import { erreurDuPdf, useRendreLaFacture } from "@/hooks/use-telecharger-la-facture";
import { useI18n } from "@/i18n";
import { direUnRefus } from "@/lib/erreur-lisible";
import { vidage } from "@/lib/hors-ligne";
import { SUR_L_APPAREIL, rafraichir, reseauPresent } from "@/lib/hors-ligne/geste-sur-l-appareil";
import { FilePleine } from "@/lib/hors-ligne/vidage";
import { suiteDuPassage } from "@/lib/lot-de-capture";
import { visibiliteALaCapture } from "@/lib/visibilite-a-la-capture";
import type { FactureDuTitulaire } from "@malica/socle/ports/repositories";

/** Un refus de l'API que la file a gardé, déjà dit dans la langue du lecteur. */
class RefusDeLaFile extends Error {
  constructor(readonly phrase: string) {
    super("file.refus");
  }
}

/** Le PDF d'une facture, dans la langue du lecteur : une clé, un dessin, deux usages. */
function useLePdfDeLaFacture() {
  const qc = useQueryClient();
  const { locale } = useI18n();
  const rendre = useRendreLaFacture();
  return (factureId: string) =>
    qc.fetchQuery({
      queryKey: ["facture-pdf", factureId, locale],
      queryFn: () => rendre(factureId),
      staleTime: Infinity,
      gcTime: 10 * 60 * 1000,
    });
}

/** La miniature d'une facture : la première page de SON PDF, à gauche de sa ligne. */
export function ApercuDeFacture({ factureId }: { factureId: string }) {
  const { locale } = useI18n();
  const pdf = useLePdfDeLaFacture();
  return (
    <ApercuDImage
      cle={["apercu-facture", factureId, locale]}
      lire={async () => {
        const rendu = await pdf(factureId);
        return pagesJpegDuPdf(await rendu.blob.arrayBuffer())[0] ?? null;
      }}
      className="vignette"
    />
  );
}

/** « Lecture », ou « Envoyée » quand la base connaît déjà sa pièce. */
export function EnvoyerALaLecture({ facture }: { facture: FactureDuTitulaire }) {
  const { t } = useI18n();
  const pme = usePme();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const pdf = useLePdfDeLaFacture();
  const [retour, setRetour] = useState<string | null>(null);
  /** « Lecture » touché : la question de l'import est ouverte, rien n'est encore déposé. */
  const [aTyper, setATyper] = useState(false);

  const envoyer = useMutation({
    // La pièce est rangée sur l'appareil avant tout appel réseau : hors ligne, le geste
    // tourne jusque-là et la file l'enverra (H-26), comme une pièce importée.
    ...SUR_L_APPAREIL,
    mutationFn: async ({
      documentKind,
      coteDeclare,
    }: {
      documentKind: string | null;
      coteDeclare?: "facture_achat" | "facture_vente" | undefined;
    }) => {
      const rendu = await pdf(facture.facture_id);
      const cle = await vidage().deposer(
        {
          cle: facture.cle_de_lecture,
          tenantId: pme.tenantId,
          entityId: pme.entityId,
          source: "pdf",
          vis: visibiliteALaCapture({ mandatActif: pme.aUnCabinet }),
          contentType: rendu.blob.type || "application/pdf",
          // Le dossier répondu à la question de l'import, ou rien (« Je ne sais pas ») : la
          // lecture a le dernier mot, comme pour toute pièce importée.
          documentKind,
          coteDeclare: coteDeclare ?? null,
          remplace: null,
          nomFichier: rendu.name,
        },
        rendu.blob,
      );
      if (!reseauPresent()) return null;
      const element = await vidage().attendre(cle, 4_000);
      // Un refus de l'API reste dans la file (« Vos documents »), montré ; ici, il se dit, lu
      // comme la file le lit (`direUnRefus`).
      if (element?.etat === "echec_definitif") {
        throw new RefusDeLaFile(direUnRefus(element.derniereErreur ?? ""));
      }
      return element?.pieceId ?? null;
    },
    onSuccess: async (pieceId) => {
      setRetour(null);
      await rafraichir(qc, ["mes-factures"], ["pieces", pme.tenantId], clePiecesLues(pme.tenantId));
      if (!pieceId) {
        setRetour(t("pme.reglages.factures.lecture.enFile", { numero: facture.numero }));
        return;
      }
      // « Pour qui ? » — à lire comme une charge, à garder, à ranger —, puis la lecture : la
      // suite de toute pièce importée, sans rouvrir l'appareil (comme « À lire »).
      await navigate({
        to: "/pme/capturer",
        search: { ...suiteDuPassage([pieceId], null), depart: "destination" },
      });
    },
    onError: (e: unknown) =>
      setRetour(
        e instanceof FilePleine
          ? t("pme.file.pleine")
          : e instanceof RefusDeLaFile
            ? e.phrase
            : erreurDuPdf(e, t),
      ),
  });

  if (facture.piece_id) {
    return (
      <Link
        to="/pme/piece/$pieceId"
        params={{ pieceId: facture.piece_id }}
        className="btn btn-sec envoyee"
        data-envoyee
        aria-label={t("pme.reglages.factures.lecture.envoyeeAria", { numero: facture.numero })}
      >
        {t("pme.reglages.factures.lecture.envoyee")}
      </Link>
    );
  }
  if (!facture.societe_id) return null;
  if (facture.societe_id !== pme.tenantId) {
    const societe = pme.dossiers.find((d) => d.id === facture.societe_id)?.name;
    return societe ? (
      <span className="ailleurs">
        {t("pme.reglages.factures.lecture.autreSociete", { societe })}
      </span>
    ) : null;
  }
  return (
    <>
      <button
        type="button"
        className="btn btn-sec"
        data-envoyer-a-la-lecture
        aria-label={t("pme.reglages.factures.lecture.envoyerAria", { numero: facture.numero })}
        disabled={envoyer.isPending || aTyper}
        onClick={() => setATyper(true)}
      >
        {t("pme.reglages.factures.lecture.envoyer")}
      </button>
      {aTyper ? (
        <QuestionDuType
          documents={[facture.numero]}
          mode="capture"
          onRepondre={(code, sens) => {
            setATyper(false);
            envoyer.mutate({ documentKind: code, coteDeclare: sens });
          }}
          onPasser={() => {
            setATyper(false);
            envoyer.mutate({ documentKind: null });
          }}
        />
      ) : null}
      {retour ? (
        <p className="retour" role="status">
          {retour}
        </p>
      ) : null}
    </>
  );
}
