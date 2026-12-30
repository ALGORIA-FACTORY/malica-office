/**
 * Demandes — ce que les sociétés clientes demandent à la comptabilité (maquette du 13 décembre).
 *
 * Un seul endroit, quatre familles, chacune tranchée par le geste qui existe déjà :
 *   — les mandats proposés par une société (`DemandesDeMandat`, accepter ou refuser) ;
 *   — les suppressions et les rappels demandés sur une pièce transmise (`DemandeSurLaPiece`,
 *     accorder ou refuser avec un motif) ;
 *   — les pièces retournées au client, dont le complément est attendu
 *     (`ComplementsEnAttente`).
 *
 * Les pièces ne quittent pas la file d'Aujourd'hui : cette page les rassemble, elle ne les
 * déplace pas. Les lectures sont celles d'Aujourd'hui, sous les mêmes clés.
 */
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { RotateCcw, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";

import { useCabinet } from "@/components/malica/cabinet-context";
import { DemandesDeMandat } from "@/components/malica/DemandesDeMandat";
import { ComplementsEnAttente, DemandeSurLaPiece } from "@/components/malica/journee-du-cabinet";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useI18n, type MessageKey } from "@/i18n";
import { idsDesMandatsActifs } from "@/lib/portefeuille-actif";
import { prioriteDe } from "@/lib/file-cabinet";
import { office } from "@/verticals/malica-office/composition";

export const Route = createFileRoute("/_authenticated/cabinet/demandes")({
  staticData: { titre: "cab.nav.demandes" },
  component: DemandesDesSocietes,
});

const OU = "routes/_authenticated/cabinet.demandes";

type Famille = "tout" | "mandats" | "suppressions" | "rappels" | "retours";

const FAMILLES: Array<{ cle: Famille; libelle: MessageKey }> = [
  { cle: "tout", libelle: "cab.demandes.filtre.tout" },
  { cle: "mandats", libelle: "cab.demandes.filtre.mandats" },
  { cle: "suppressions", libelle: "cab.demandes.filtre.suppressions" },
  { cle: "rappels", libelle: "cab.demandes.filtre.rappels" },
  { cle: "retours", libelle: "cab.demandes.filtre.retours" },
];

function DemandesDesSocietes() {
  const { t } = useI18n();
  const { org } = useCabinet();
  const [famille, setFamille] = useState<Famille>("tout");

  const clients = useQuery({
    queryKey: ["cab-clients", org.id],
    queryFn: () => office().supervision.listClients(org.id),
  });
  const queue = useQuery({
    queryKey: ["cab-queue", org.id],
    queryFn: () => office().supervision.queue(org.id),
  });
  const invitations = useQuery({
    queryKey: ["invitations-pour-moi"],
    queryFn: () => office().collab.invitationsPourMoi(),
  });

  const actifs = useMemo(() => idsDesMandatsActifs(clients.data ?? []), [clients.data]);
  const pieces = useMemo(
    () => (queue.data ?? []).filter((r) => actifs.has(r.tenantId)),
    [queue.data, actifs],
  );
  const suppressions = pieces.filter((p) => p.demandeEnAttente === "suppression");
  const rappels = pieces.filter((p) => p.demandeEnAttente === "rappel");
  const retours = pieces.filter((p) => prioriteDe(p) === "complement");
  const mandats = (invitations.data ?? []).filter((i) => i.kind === "pme" && i.role === "expert");

  // Un compte se dit une fois lu : `null` tant que ses lectures ne sont pas faites.
  const piecesLues = queue.data !== undefined && clients.data !== undefined;
  const mandatsLus = invitations.data !== undefined;
  const compte: Record<Famille, number | null> = {
    tout:
      piecesLues && mandatsLus
        ? mandats.length + suppressions.length + rappels.length + retours.length
        : null,
    mandats: mandatsLus ? mandats.length : null,
    suppressions: piecesLues ? suppressions.length : null,
    rappels: piecesLues ? rappels.length : null,
    retours: piecesLues ? retours.length : null,
  };
  const voir = (f: Famille) => famille === "tout" || famille === f;
  // La carte des mandats dit elle-même sa lecture en échec : ici, celles qu'elle ne fait pas.
  const lectures = voir("mandats") ? [clients, queue] : [clients, queue, invitations];
  const enCours = [clients, queue, invitations].some((lecture) => lecture.isLoading);

  return (
    <div className="cb-page">
      <header className="cb-entete">
        <h1 className="cb-titre">{t("cab.nav.demandes")}</h1>
        <div className="cb-seg" role="group" aria-label={t("cab.nav.demandes")}>
          {FAMILLES.map((f) => (
            <button
              key={f.cle}
              type="button"
              aria-pressed={famille === f.cle}
              onClick={() => setFamille(f.cle)}
            >
              {t(f.libelle)}{" "}
              {compte[f.cle] === null ? null : (
                <span className="num opacity-60">{compte[f.cle]}</span>
              )}
            </button>
          ))}
        </div>
      </header>

      <LectureEnEchec lectures={lectures} ou={OU} surface="comptabilite" />
      {/* Toujours montée : la réponse donnée à la dernière demande y reste lisible. */}
      {voir("mandats") ? <DemandesDeMandat cabinetId={org.id} /> : null}
      {enCours ? (
        <p className="text-[13px] text-muted-foreground">{t("common.loading")}</p>
      ) : compte[famille] === 0 ? (
        <div className="cb-carte cb-bloc flex flex-col items-start gap-3">
          <p className="text-[14px] text-muted-foreground">{t("cab.demandes.aucune")}</p>
          <Link to="/cabinet" className="cb-bouton">
            {t("cab.demandes.retour")}
          </Link>
        </div>
      ) : (
        <div className="cb-demandes-liste">
          {(voir("suppressions") ? suppressions : [])
            .concat(voir("rappels") ? rappels : [])
            .map((p) => (
              <article key={p.pieceId} className="cb-carte cb-demande-ligne">
                <span
                  className="cb-demande-icone"
                  data-ton={p.demandeEnAttente === "suppression" ? "ko" : "am"}
                  aria-hidden
                >
                  {p.demandeEnAttente === "suppression" ? (
                    <Trash2 size={18} />
                  ) : (
                    <RotateCcw size={18} />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <DemandeSurLaPiece piece={p} cabinetId={org.id} />
                </div>
              </article>
            ))}
          {voir("retours") ? <ComplementsEnAttente pieces={retours} /> : null}
        </div>
      )}
    </div>
  );
}
