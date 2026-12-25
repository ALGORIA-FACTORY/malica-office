/**
 * Corriger une ligne de « Vérifier la lecture » sans quitter le parcours.
 *
 * Maquette du parcours de lecture, 25 décembre 2026 : toucher la date menait à la fiche, et le
 * retour perdait la pièce regardée. La même feuille que la fiche (`FeuilleDeCorrection`,
 * `NomDeLEmetteur`) s'ouvre ici, avec la zone de la photo ; la correction s'inscrit par les mêmes
 * portes de la base (R7) et le moteur rejuge. Rien ne se calcule à l'écran.
 *
 * Ce que ce composant ne sait pas régler (une ligne, une retenue, une pièce typée) se règle sur
 * la fiche : `seCorrigeSurPlace` (`lib/champs-corrigibles.ts`) le dit à l'appelant.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";

import { FeuilleDeCorrection } from "@/components/malica/feuille-de-correction";
import { FeuilleDuBas } from "@/components/malica/feuille-du-bas";
import { NomDeLEmetteur } from "@/components/malica/nom-de-l-emetteur";
import { ZoneDeLaPhoto } from "@/components/malica/zone-de-la-photo";
import { clePiecesLues } from "@/hooks/use-pieces-lues";
import { useSuperposition } from "@/hooks/use-superposition";
import { useI18n } from "@/i18n";
import { LA_DATE, LE_NOM, MONTANTS } from "@/lib/champs-corrigibles";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { jourDeLaPiece, montant } from "@/lib/lisible";
import { montantsRetenus } from "@/lib/montants-retenus";
import { office } from "@/verticals/malica-office/composition";

const OU = "components/malica/correction-sur-place";
/** Ce que la lecture porte, pour les seuls champs corrigés ici. */
interface Lecture {
  issuer?: string | null;
  currency?: string | null;
  document_date?: string | null;
  totals?: { base_ht?: string | null; vat?: string | null; ttc?: string | null } | null;
  other_charges?: Array<{ label: string }>;
}

export function CorrectionSurPlace({
  pieceId,
  champ,
  tenantId,
  devise,
  onVoirLaFiche,
  onFermer,
}: {
  pieceId: string;
  champ: string;
  tenantId: string;
  /** La devise du dossier, quand la lecture n'en dit pas. */
  devise: string;
  onVoirLaFiche: () => void;
  /** La feuille est fermée : annulée, ou la correction inscrite et relue. */
  onFermer: () => void;
}) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  // La même requête que la fiche : la photo citée et la valeur lue viennent d'un seul endroit.
  const dossier = useQuery({
    queryKey: ["piece", pieceId],
    queryFn: () => office().capture.dossier(pieceId),
  });
  const relire = async () => {
    await Promise.all(
      [
        ["piece", pieceId],
        ["proposition", pieceId],
        ["pieces", tenantId],
        clePiecesLues(tenantId),
        // Une date change le mois des charges.
        ...(champ === LA_DATE
          ? [
              ["charges-sans-date", tenantId],
              ["charges-articles", tenantId],
            ]
          : []),
      ].map((queryKey) => qc.invalidateQueries({ queryKey })),
    );
  };
  const inscrire = useMutation({
    mutationFn: async (valeur: string) => {
      const capture = office().capture;
      if (champ in MONTANTS)
        return (await capture.corrigerLeChamp(pieceId, champ, valeur)).jugement;
      if (champ === LA_DATE) await capture.daterLaPiece(pieceId, valeur);
      else await capture.preciser(pieceId, LE_NOM, valeur);
      // Le jugement suit la réponse, comme sur la fiche.
      await capture.analyser(pieceId);
      return null;
    },
    onSuccess: relire,
  });

  const d = dossier.data;
  if (!d)
    return (
      <EnAttente
        echec={dossier.isError}
        onReessayer={() => void dossier.refetch()}
        onFermer={onFermer}
      />
    );

  const lecture = (d.extraction?.payload ?? {}) as Lecture;
  const correction = d.corrections.find((c) => c.champ === champ);
  const zone = (
    <ZoneDeLaPhoto
      contenu={d.contenu}
      citation={d.citations.find((c) => c.field === champ)}
      onVoirLaPhoto={onVoirLaFiche}
    />
  );
  const enCours = inscrire.isPending;
  const faitLe = inscrire.isSuccess ? inscrire.submittedAt : 0;
  const erreur = inscrire.isError ? texteDeLErreur(inscrire.error, OU, t("common.error")) : null;

  if (champ === LE_NOM)
    return (
      <NomDeLEmetteur
        actuel={d.precisions[LE_NOM] ?? lecture.issuer ?? ""}
        aConfirmer={!d.precisions[LE_NOM] && Boolean(lecture.issuer)}
        zone={zone}
        enCours={enCours}
        faitLe={faitLe}
        erreur={erreur}
        onEnregistrer={(nom) => inscrire.mutate(nom)}
        onFermer={onFermer}
        onTermine={onFermer}
      />
    );

  const lisible = (v: string | null | undefined) => montant(v, locale) || null;
  const date = champ === LA_DATE;
  const dejaDite = correction !== undefined || Boolean(d.precisions[champ]);
  const lue = correction
    ? correction.lue
    : dejaDite
      ? null
      : date
        ? (lecture.document_date ?? null)
        : (lecture.totals?.[champ.slice("totals.".length) as "base_ht" | "vat" | "ttc"] ?? null);
  const jugement = inscrire.data ?? null;
  return (
    <FeuilleDeCorrection
      champ={t(date ? "pme.extract.date" : MONTANTS[champ]!)}
      genre={date ? "date" : "montant"}
      lu={lue === null ? null : date ? jourDeLaPiece(lue, locale) : lisible(lue)}
      // « C'est juste » redit la valeur lue ; jamais par-dessus une correction déjà donnée.
      luCanonique={dejaDite ? null : lue}
      retenue={date ? (d.precisions[LA_DATE] ?? lue) : null}
      devise={lecture.currency ?? devise}
      decimales={d.decimalesDeLaPiece ?? 0}
      zone={zone}
      enCours={enCours}
      faitLe={faitLe}
      erreur={erreur}
      jugement={jugement}
      montantsRetenus={montantsRetenus(jugement, champ, {
        t,
        lisible,
        libelleDuDroit: (i) => lecture.other_charges?.[i]?.label,
      })}
      champsAVerifier={(jugement?.aVerifier ?? []).flatMap((c) =>
        MONTANTS[c] ? [t(MONTANTS[c])] : [],
      )}
      onEnregistrer={(valeur) => inscrire.mutate(valeur)}
      onFermer={onFermer}
      onTermine={onFermer}
    />
  );
}

/** La pièce se charge (sa photo descend avec elle) : la feuille est déjà là, et le dit. */
function EnAttente({
  echec,
  onReessayer,
  onFermer,
}: {
  echec: boolean;
  onReessayer: () => void;
  onFermer: () => void;
}) {
  const { t } = useI18n();
  const feuille = useRef<HTMLDivElement | null>(null);
  useSuperposition(true, onFermer, feuille);
  return (
    <FeuilleDuBas
      titre={t("pme.capture.lu.corriger")}
      onFermer={onFermer}
      feuilleRef={feuille}
      disposition="flex flex-col gap-3.5 overflow-y-auto"
    >
      <p role={echec ? "alert" : "status"} className="pb-6 text-[13.5px] text-text-2">
        {t(echec ? "common.error" : "common.loading")}
      </p>
      {echec ? (
        <button
          type="button"
          onClick={onReessayer}
          className="min-h-[48px] w-full rounded-full bg-foreground px-4 text-[14.5px] font-semibold text-background"
        >
          {t("common.reessayer")}
        </button>
      ) : null}
    </FeuilleDuBas>
  );
}
