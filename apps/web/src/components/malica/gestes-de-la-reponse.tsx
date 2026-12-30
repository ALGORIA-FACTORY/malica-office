/**
 * Ce qu'on fait d'une réponse de Malica : la copier, dire si elle est juste, l'entendre, et la
 * confier à sa comptabilité quand son sujet la regarde. Sinon, l'écran dit qu'elle reste privée.
 */
import { useMutation } from "@tanstack/react-query";
import type { ReactNode } from "react";

import type { TourDeMalica } from "@/hooks/use-conversation-malica";
import { useJugement, type Verdict } from "@/hooks/use-jugement";
import { useI18n } from "@/i18n";
import { texteSansMiseEnForme } from "@/lib/ecriture-de-la-reponse";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { office } from "@/verticals/malica-office/composition";

const OU = "malica : gestes de la réponse";

export function GestesDeLaReponse({
  tour,
  tenantId,
  lecture,
  avis,
}: {
  tour: TourDeMalica;
  tenantId: string;
  /** La lecture à voix haute, là où l'appareil sait la faire. */
  lecture: { active: boolean; basculer: () => void } | null;
  /** Demander l'avis de la comptabilité ; `null` quand personne ne peut le recevoir d'ici. */
  avis: ReactNode;
}) {
  const { t } = useI18n();
  const copie = useMutation({
    mutationFn: () => navigator.clipboard.writeText(texteSansMiseEnForme(tour.contenu)),
  });
  return (
    <div className="gestes">
      <button
        type="button"
        className="icone"
        aria-label={t("pme.assistant.geste.copier")}
        onClick={() => copie.mutate()}
      >
        <Icone d={copie.isSuccess ? "M5 12.5l4.5 4.5L19 7.5" : "M9 9h11v11H9zM5 15H4V4h11v1"} />
      </button>
      <span role="status" className="sr-only">
        {copie.isSuccess ? t("pme.assistant.geste.copie") : null}
      </span>
      {tour.messageId ? <Pouces tenantId={tenantId} messageId={tour.messageId} /> : null}
      {lecture ? (
        <button
          type="button"
          className="icone"
          aria-pressed={lecture.active}
          aria-label={t(lecture.active ? "pme.assistant.geste.taire" : "pme.assistant.geste.lire")}
          onClick={lecture.basculer}
        >
          <Icone d="M4 10v4h4l5 4V6l-5 4zM16.5 9a4 4 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11" />
        </button>
      ) : null}
      {tour.partageable === false ? (
        <span className="prive">
          <Icone d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
          {t("pme.assistant.geste.prive")}
        </span>
      ) : (
        avis
      )}
      {copie.isError ? <span role="alert">{t("pme.assistant.geste.copieRefusee")}</span> : null}
    </div>
  );
}

const POUCES = [
  [
    "juste",
    "M7 11v9H4v-9zM7 11l4-8c1.7 0 2.6 1 2.3 2.7L12.7 9H19a1.5 1.5 0 0 1 1.5 1.8l-1.4 7.7A1.8 1.8 0 0 1 17.3 20H7",
  ],
  [
    "faux",
    "M7 13V4H4v9zM7 13l4 8c1.7 0 2.6-1 2.3-2.7L12.7 15H19a1.5 1.5 0 0 0 1.5-1.8l-1.4-7.7A1.8 1.8 0 0 0 17.3 4H7",
  ],
] as const satisfies ReadonlyArray<readonly [Verdict, string]>;

function Pouces({ tenantId, messageId }: { tenantId: string; messageId: string }) {
  const { t } = useI18n();
  const { donne, juger, enCours, erreur } = useJugement(tenantId, messageId);
  return (
    <>
      {POUCES.map(([verdict, d]) => (
        <button
          key={verdict}
          type="button"
          className="icone"
          aria-label={t(`malica.juge.${verdict}`)}
          aria-pressed={donne === verdict}
          disabled={enCours || donne !== null}
          onClick={() => juger(verdict)}
        >
          <Icone d={d} />
        </button>
      ))}
      {donne ? <span role="status">{t(`malica.juge.merci.${donne}`)}</span> : null}
      {erreur ? <span role="alert">{texteDeLErreur(erreur, OU, t("common.error"))}</span> : null}
    </>
  );
}

function Icone({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path d={d} />
    </svg>
  );
}

/**
 * « Demander l'avis de votre comptabilité » : la réponse part dans sa file. Le serveur relit le fil
 * et ne pose la demande qu'une fois ; le bouton dit ensuite où elle est, et se ferme.
 */
export function DemanderLAvis({
  tour,
  tenantId,
  conversationId,
  cabinet,
}: {
  tour: TourDeMalica;
  tenantId: string;
  conversationId: string;
  cabinet: string | null;
}) {
  const { t, locale } = useI18n();
  const avis = useMutation({
    mutationFn: () => office().malica.demanderLAvis({ tenantId, conversationId, locale }),
  });
  const etat = avis.data?.etat;
  const transmise = tour.auCabinet === true || (etat === "envoye" && avis.data?.deja === true);
  const ferme = transmise || avis.isPending || etat === "envoye";
  return (
    <>
      <button
        type="button"
        className="avis"
        disabled={ferme}
        aria-disabled={ferme || undefined}
        title={t(transmise ? "pme.malica.avis.deja" : "pme.malica.avis.detail")}
        onClick={() => avis.mutate()}
      >
        <span aria-live="polite">
          {transmise
            ? t("pme.malica.avis.transmise")
            : avis.isPending
              ? t("pme.malica.avis.envoi")
              : etat === "envoye"
                ? t("pme.malica.avis.envoye")
                : cabinet
                  ? t("pme.malica.suiteAvis", { cabinet })
                  : t("pme.malica.suiteAvisSansNom")}
        </span>
      </button>
      {avis.isError ? (
        <span role="alert">{texteDeLErreur(avis.error, OU, t("pme.malica.avis.echec"))}</span>
      ) : etat === "sans_reponse" ? (
        <span role="alert">{t("pme.malica.avis.sansReponse")}</span>
      ) : null}
    </>
  );
}
