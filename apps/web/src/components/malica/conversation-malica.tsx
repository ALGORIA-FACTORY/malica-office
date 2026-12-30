/**
 * « Parler à Malica » — la conversation, partagée par l'écran de la PME et le
 * panneau du cabinet.
 *
 * ================================================================ CE QUI ARRIVE
 *
 * La réponse arrive EN FLUX (`office().malica.converser`) : le texte s'écrit
 * au fil de l'eau, la consultation du dossier se dit (« Je regarde vos
 * pièces… »), et la fin apporte les sources, les propositions d'action et les
 * suggestions de suite. Le texte reçu est DÉJÀ gardé côté serveur : une phrase
 * chiffrée sans source ne part jamais (`malica/assistant/garde.ts`).
 *
 * ================================================================ CE QUI SE FAIT
 *
 * Rien, sans la personne. Une action que Malica propose (envoyer au cabinet,
 * valider une écriture) s'affiche avec un bouton ; c'est ce bouton qui appelle
 * le chemin ordinaire de l'application — la même porte, les mêmes droits que
 * si la personne l'avait fait depuis la fiche de la pièce.
 *
 * Le texte est rendu par `texte-de-malica.tsx`, les sources et leur panneau par
 * `sources-de-malica.tsx`, les gestes sur la réponse par `gestes-de-la-reponse.tsx`.
 */

import { useMutation, useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";

import type { PropositionDAction } from "@malica/socle/ports/assistant";

import { useEnvoyer } from "@/hooks/use-gestes-du-circuit";
import { BlocsDeReponse } from "@/components/malica/blocs-de-reponse";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { PanneauDeLaSource, SourcesDeMalica } from "@/components/malica/sources-de-malica";
import { TexteDeMalica } from "@/components/malica/texte-de-malica";
import { useEcritureProgressive } from "@/hooks/use-ecriture-progressive";
import { useMonAcces } from "@/hooks/use-mon-acces";
import { useMonCabinet } from "@/hooks/use-mon-cabinet";
import { clePiecesLues } from "@/hooks/use-pieces-lues";
import { useI18n, type MessageKey } from "@/i18n";
import { numeroterLesSources, poserLesAppels } from "@/lib/citations-de-reponse";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { tranchesDeReponse } from "@/lib/tranches-de-reponse";
import { office } from "@/verticals/malica-office/composition";

import type { PanneauDesSources, TourDeMalica } from "@/hooks/use-conversation-malica";

const ACTIONS: Record<PropositionDAction["action"], MessageKey> = {
  envoyer_au_cabinet: "pme.assistant.proposition.envoyer_au_cabinet",
  valider_ecriture: "pme.assistant.proposition.valider_ecriture",
};

/**
 * Une réponse de Malica : le texte et ses appels de source, ce qu'elle consulte, ses sources en bas,
 * ses propositions à confirmer, ce qu'on fait de la réponse (`gestes`), ses suggestions.
 */
export function ReponseDeMalica({
  tour,
  tenantId,
  espace,
  panneau,
  surSuggestion,
  gestes,
}: {
  tour: TourDeMalica;
  tenantId: string;
  /** Où s'ouvre une pièce : l'espace de la PME ou celui du cabinet. */
  espace: "pme" | "cabinet";
  /** Un seul panneau de source à la fois pour toute la conversation. */
  panneau: PanneauDesSources;
  surSuggestion: (texte: string) => void;
  gestes?: ReactNode;
}) {
  const { t } = useI18n();
  const { visible, enEcriture } = useEcritureProgressive(tour.contenu, tour.enCours === true);
  const sources = numeroterLesSources(tour.sources ?? []);
  const ouverte = panneau.ouverte?.tour === tour ? panneau.ouverte.numero : null;
  const ouvrir = (numero: number) =>
    ouverte === numero ? panneau.fermer() : panneau.ouvrir(tour, numero);
  const sourceOuverte = sources.find((s) => s.numero === ouverte);
  const pose = poserLesAppels(
    visible,
    sources,
    // Un bloc attend que le texte qui le présente soit écrit.
    (tour.blocs ?? []).filter((b) => !enEcriture || (b.apres ?? 0) <= visible.length),
  );
  const appels = {
    ouverte,
    ouvrir,
    titreDe: (numero: number) => sources[numero - 1]?.source.titre ?? "",
  };

  return (
    <div className="reponse-malica">
      {/* Le texte et les blocs, dans l'ordre où Malica les a donnés : un bloc se
          pose là où elle l'a montré, entre deux paragraphes. */}
      {tranchesDeReponse(pose.texte, pose.blocs).map((tranche, i) =>
        tranche.genre === "texte" ? (
          <TexteDeMalica key={i} texte={tranche.texte} appels={appels} />
        ) : (
          <BlocsDeReponse key={i} blocs={tranche.blocs} espace={espace} />
        ),
      )}
      {tour.enCours && (tour.outil || !tour.contenu) ? (
        <p className="lit" role="status">
          {tour.outil ?? t("malica.chat.thinking")}
        </p>
      ) : null}
      {tour.erreur ? (
        <p role="alert">
          {texteDeLErreur(tour.erreur, "malica : assistant", t("pme.assistant.indisponible"))}
        </p>
      ) : null}
      {enEcriture ? null : (
        <>
          {sources.length > 0 ? (
            <SourcesDeMalica
              sources={sources}
              espace={espace}
              ouverte={ouverte}
              surOuvrir={ouvrir}
            />
          ) : null}
          {(tour.propositions ?? []).map((p) => (
            <PropositionAConfirmer key={p.id} proposition={p} tenantId={tenantId} espace={espace} />
          ))}
          {tour.contenu ? gestes : null}
          {tour.suggestions && tour.suggestions.length > 0 ? (
            <div className="suggestions">
              {tour.suggestions.map((s) => (
                <button key={s.texte} type="button" onClick={() => surSuggestion(s.texte)}>
                  {s.texte}
                </button>
              ))}
            </div>
          ) : null}
        </>
      )}
      {sourceOuverte ? (
        <PanneauDeLaSource
          key={sourceOuverte.source.cle}
          source={sourceOuverte.source}
          espace={espace}
          fermer={panneau.fermer}
        />
      ) : null}
    </div>
  );
}

/**
 * Une action proposée par Malica, que seule la personne déclenche. L'envoi au
 * cabinet passe par LA porte du circuit (`useEnvoyer`) : si le Socle ne
 * l'offre pas sur cette pièce (partie, gardée, retournée au siège), le bouton
 * n'existe pas — Malica a pu se tromper, la porte non.
 */
function PropositionAConfirmer({
  proposition: p,
  tenantId,
  espace,
}: {
  proposition: PropositionDAction;
  tenantId: string;
  espace: "pme" | "cabinet";
}) {
  const { t } = useI18n();
  const [decision, setDecision] = useState<"faite" | "ignoree" | null>(null);
  const pieces = useQuery({
    queryKey: clePiecesLues(tenantId),
    queryFn: () => office().capture.listAvecLecture(tenantId),
    enabled: p.action === "envoyer_au_cabinet",
  });
  // Ce que le circuit lit pour offrir le geste (mêmes clés que `useEnvoyer`) : sans l'un d'eux, le
  // bouton manque, et l'écran dit pourquoi.
  const acces = useMonAcces(tenantId);
  const cabinet = useMonCabinet(tenantId);
  const piece = pieces.data?.find((x) => x.id === p.pieceId) ?? null;
  const envoi = useEnvoyer(tenantId, piece, { onSuccess: () => setDecision("faite") });
  const validation = useMutation({
    mutationFn: () => office().office.valider(p.pieceId, null),
    onSuccess: () => setDecision("faite"),
  });
  const geste = p.action === "envoyer_au_cabinet" ? envoi : validation;
  const erreur = geste?.error;

  return (
    <div className="proposition" role="group" aria-label={t("pme.assistant.proposition.titre")}>
      <span className="bd">
        <b>{t(ACTIONS[p.action])}</b>
        <span>
          {p.libelle} — {p.raison}
        </span>
        <span>{t("pme.assistant.proposition.titre")}</span>
      </span>
      {decision === "faite" ? (
        <span>{t("pme.assistant.proposition.faite")}</span>
      ) : decision === "ignoree" ? (
        <span>{t("pme.assistant.proposition.ignoree")}</span>
      ) : (
        <span className="choix">
          {geste ? (
            <button
              type="button"
              className="go"
              disabled={geste.isPending}
              onClick={() => geste.mutate()}
            >
              {t("pme.assistant.proposition.confirmer")}
            </button>
          ) : null}
          <button type="button" onClick={() => setDecision("ignoree")}>
            {t("pme.assistant.proposition.ignorer")}
          </button>
        </span>
      )}
      {p.action === "envoyer_au_cabinet" && decision === null ? (
        <LectureEnEchec
          lectures={[pieces, acces, cabinet]}
          ou="malica : proposition"
          surface={espace === "pme" ? "societe" : "comptabilite"}
        />
      ) : null}
      {erreur ? (
        <span role="alert">
          {texteDeLErreur(erreur, "malica : proposition", t("malica.chat.error"))}
        </span>
      ) : null}
    </div>
  );
}
