/**
 * Pièces (maquette du 13 décembre 2026, Au quotidien › Pièces) : l'onglet ouvre la revue de la
 * première pièce qui attend, dans l'ordre de la file. Rien n'attend : la page le dit et ramène à
 * Aujourd'hui.
 */
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, Navigate } from "@tanstack/react-router";

import { useCabinet } from "@/components/malica/cabinet-context";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useI18n } from "@/i18n";
import { idsDesMandatsActifs } from "@/lib/portefeuille-actif";
import { office } from "@/verticals/malica-office/composition";
import { A_TRAITER } from "@malica/socle/statut-d-envoi";

export const Route = createFileRoute("/_authenticated/cabinet/pieces")({
  staticData: { titre: "cab.nav.pieces" },
  component: Pieces,
});

function Pieces() {
  const { t } = useI18n();
  const { org } = useCabinet();
  const clients = useQuery({
    queryKey: ["cab-clients", org.id],
    queryFn: () => office().supervision.listClients(org.id),
  });
  const queue = useQuery({
    queryKey: ["cab-queue", org.id],
    queryFn: () => office().supervision.queue(org.id),
  });
  if ((clients.isError && !clients.data) || (queue.isError && !queue.data)) {
    return (
      <LectureEnEchec
        lectures={[clients, queue]}
        ou="routes/_authenticated/cabinet.pieces"
        surface="comptabilite"
      />
    );
  }
  if (!clients.data || !queue.data) {
    return <p role="status">{t("common.loading")}</p>;
  }
  const actifs = idsDesMandatsActifs(clients.data);
  const premiere = queue.data.find((r) => actifs.has(r.tenantId) && A_TRAITER.has(r.statut));
  if (premiere) {
    return <Navigate to="/cabinet/piece/$pieceId" params={{ pieceId: premiere.pieceId }} replace />;
  }
  return (
    <div className="cb-page">
      <header className="cb-entete">
        <h1 className="cb-titre">{t("cab.nav.pieces")}</h1>
      </header>
      <p className="cb-carte cb-bloc text-[14px] text-muted-foreground">
        {t("cab.pieces.vide")}{" "}
        <Link to="/cabinet" className="underline">
          {t("cab.nav.today")}
        </Link>
      </p>
    </div>
  );
}
