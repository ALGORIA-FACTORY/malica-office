/**
 * La cloche de la barre du haut (prototype « parcours organisé ») : une fenêtre déroulante avec
 * les dernières notifications, « Choisir mes alertes » et « Tout marquer comme lu ». La page des
 * notifications reste, ouverte par « Toutes les notifications » : rien ne s'y perd.
 */
import { useMutation, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Bell } from "lucide-react";
import { useCallback, useRef, useState } from "react";

import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useHorlogeDuCabinet } from "@/hooks/use-horloge-du-cabinet";
import { useSuperposition } from "@/hooks/use-superposition";
import { useNotificationsDuCabinet } from "@/hooks/use-notifications-du-cabinet";
import { useI18n } from "@/i18n";
import { compteDuBadge, jourEtMois } from "@/lib/lisible";
import {
  ATTEND_LE_CABINET,
  ailleursDeLaNotification,
  phraseDeLaNotification,
  pieceDe,
  texteDuPayload,
} from "@/lib/notification-du-cabinet";
import { cn } from "@/lib/utils";
import { office } from "@/verticals/malica-office/composition";
import type { ClientSummary, Notification } from "@malica/socle/ports/repositories";

/** Combien la fenêtre en montre : les plus récentes ; la page tient le reste. */
const DANS_LA_FENETRE = 6;

export function ClocheDuCabinet({
  cabinetId,
  clients,
  actif,
}: {
  cabinetId: string;
  /** La lecture de la coque, pas une liste : sans elle, la fenêtre ne dit pas « aucune ». */
  clients: UseQueryResult<ClientSummary[]>;
  /** La page des notifications est ouverte. */
  actif: boolean;
}) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [ouverte, setOuverte] = useState(false);
  const fenetre = useRef<HTMLDivElement | null>(null);
  const fermer = useCallback(() => setOuverte(false), []);
  useSuperposition(ouverte, fermer, fenetre);

  // Lus à chaque rendu, fenêtre fermée comprise : la coque n'est prévenue que de ce qui a été lu.
  const { data: societes, isLoading, isError, isFetching, error, refetch } = clients;
  const lectureDesClients = { isError, isFetching, error, refetch };
  const notifications = useNotificationsDuCabinet(cabinetId, societes);
  const liste = [...(notifications.data ?? [])].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
  const nonLues = liste.filter((n) => !n.readAt);
  const invalider = () => qc.invalidateQueries({ queryKey: ["cab-notifications", cabinetId] });
  const marquer = useMutation({
    mutationFn: async (ids: string[]) => {
      for (const id of ids) await office().collab.markRead(id);
    },
    onSuccess: invalider,
  });

  const etiquette =
    nonLues.length > 0
      ? t("cab.top.notifications.nonLues", { count: nonLues.length })
      : t("cab.top.notifications");
  const nomDuClient = (n: Notification) =>
    societes?.find((c) => c.tenantId === n.tenantId)?.name ?? texteDuPayload(n, "client") ?? "—";
  const horloge = useHorlogeDuCabinet(cabinetId);
  /** L'heure d'un avis du jour ; son jour devant, dès qu'il n'est pas d'aujourd'hui. */
  const quand = (iso: string) => {
    const instant = new Date(iso);
    const jour = horloge.jour(instant);
    const heure = horloge.heure(instant);
    return jour === horloge.jour(new Date()) ? heure : `${jourEtMois(jour, locale)} · ${heure}`;
  };

  const ouvrir = (n: Notification) => {
    if (!n.readAt) marquer.mutate([n.id]);
    setOuverte(false);
    const piece = pieceDe(n);
    const ailleurs = ailleursDeLaNotification(n);
    if (piece) void navigate({ to: "/cabinet/piece/$pieceId", params: { pieceId: piece } });
    else if (ailleurs) void navigate({ to: ailleurs });
    else void navigate({ to: "/cabinet/notifications" });
  };

  return (
    <div className="relative">
      <button
        type="button"
        aria-label={etiquette}
        title={etiquette}
        aria-haspopup="dialog"
        aria-expanded={ouverte}
        onClick={() => setOuverte((o) => !o)}
        className="cb-rond relative"
        aria-current={actif ? "page" : undefined}
      >
        <Bell size={16} strokeWidth={1.9} aria-hidden />
        {nonLues.length > 0 ? (
          // « 100 » débordait la pastille à 375 px (4 novembre 2026) : « 99+ » y tient.
          <span aria-hidden className="cb-cloche-compte num">
            {compteDuBadge(nonLues.length)}
          </span>
        ) : null}
      </button>
      {ouverte ? (
        <div
          ref={fenetre}
          role="dialog"
          aria-label={t("cab.top.notifications")}
          className="cb-cloche-fenetre"
        >
          <p className="px-3 pb-1 pt-2 text-[15px] font-medium">{t("cab.top.notifications")}</p>
          <LectureEnEchec
            lectures={[lectureDesClients, notifications]}
            ou="components/malica/cloche-du-cabinet"
            surface="comptabilite"
          />
          {isLoading || notifications.isLoading ? (
            <p role="status" className="px-3 py-3 text-[13px] text-muted-foreground">
              {t("common.loading")}
            </p>
          ) : notifications.data === undefined ? null : liste.length === 0 ? (
            <p className="px-3 py-3 text-[13px] text-muted-foreground">{t("cab.notif.vide")}</p>
          ) : (
            <ul className="flex flex-col">
              {liste.slice(0, DANS_LA_FENETRE).map((n) => (
                <li key={n.id}>
                  <button type="button" onClick={() => ouvrir(n)} className="cb-cloche-ligne">
                    <span
                      aria-hidden
                      className={cn(
                        "mt-[7px] h-2 w-2 shrink-0 rounded-full",
                        n.readAt
                          ? "bg-border"
                          : ATTEND_LE_CABINET.has(n.kind)
                            ? "bg-etat-warn"
                            : "bg-etat-info",
                      )}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13.5px]">{t(phraseDeLaNotification(n))}</span>
                      <span className="block text-[12px] text-muted-foreground">
                        {nomDuClient(n)} · <span className="num">{quand(n.createdAt)}</span>
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="cb-cloche-pied">
            <Link to="/cabinet/profil" onClick={fermer}>
              {t("cab.notif.alertes")}
            </Link>
            {nonLues.length > 0 ? (
              <button
                type="button"
                disabled={marquer.isPending}
                onClick={() => marquer.mutate(nonLues.map((n) => n.id))}
              >
                {t("cab.notif.toutLu")}
              </button>
            ) : null}
            <Link to="/cabinet/notifications" onClick={fermer}>
              {t("cab.notif.toutes")}
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}
