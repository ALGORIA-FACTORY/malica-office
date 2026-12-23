/**
 * « Écriture libre » (décision du 14 décembre 2026) : le justificatif d'abord, déposé dans le
 * dossier d'un client en cours ; sa revue s'ouvre ensuite pour saisir l'écriture. Pas d'écriture
 * sans pièce. Le même geste sert la barre du haut et le journal du jour.
 */
import { useNavigate } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";

import { DeposerUnDocument } from "@/components/malica/deposer-un-document";
import { useI18n } from "@/i18n";
import type { Dossier } from "@/lib/dossiers";
import type { Raccourci } from "@/lib/raccourcis-du-cabinet";

export function EcritureLibre({
  clients,
  clientId,
  className,
  avecLibelle = false,
  plein = false,
  raccourci,
  chemise,
  children,
}: {
  /** La touche qui presse ce bouton (barre du haut : E). */
  raccourci?: Raccourci;
  /** Les dossiers en cours, où le justificatif peut se déposer. */
  clients: ReadonlyArray<{ id: string; nom: string }>;
  /** Le dossier proposé d'abord. */
  clientId: string;
  className: string;
  /** Le mot est déjà visible dans le bouton : pas d'étiquette en double. */
  avecLibelle?: boolean;
  /** Le geste principal de l'écran : bouton plein. */
  plein?: boolean;
  /** La chemise de la bibliothèque d'où l'on saisit : ses seuls types, et l'on y revient. */
  chemise?: Pick<Dossier, "code" | "libelle" | "typeParDefaut">;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [ouvert, setOuvert] = useState(false);
  return (
    <>
      <button
        type="button"
        className={className}
        data-plein={plein ? "" : undefined}
        data-raccourci={raccourci}
        onClick={() => setOuvert(true)}
        aria-label={avecLibelle ? undefined : t("cab.depot.titre.libre")}
        title={t("cab.depot.lede.libre")}
        aria-haspopup="dialog"
      >
        {children}
      </button>
      {ouvert ? (
        <DeposerUnDocument
          aSaisir
          clients={[...clients]}
          echeances={[]}
          clientId={clientId}
          {...(chemise ? { chemise } : {})}
          onFermer={() => setOuvert(false)}
          onDepose={(pieceId) => {
            setOuvert(false);
            void navigate({
              to: "/cabinet/piece/$pieceId",
              params: { pieceId },
              search: chemise ? { chemise: chemise.code } : {},
            });
          }}
        />
      ) : null}
    </>
  );
}
