/**
 * Notifications — ce que les dossiers ont fait savoir au cabinet.
 *
 * ============================================================== POURQUOI
 *
 * La base pose une notification à chaque geste qui concerne le cabinet :
 * une pièce transmise, une écriture proposée ou comptabilisée, un retour,
 * une précision. Elles existaient depuis le début ; aucun écran ne les
 * montrait, et la cloche du design n'avait rien à compter.
 *
 * Chaque genre est nommé dans la langue de la personne — jamais son code.
 * Une notification qui parle d'une pièce mène à la pièce. « Tout marquer
 * lu » marque, ligne par ligne, par la méthode qui existe : rien n'est
 * effacé, la base garde la trace.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";

import { useCabinet, useMalicaPanel } from "@/components/malica/cabinet-context";
import { EmptyState, MalicaNote, SectionTitle, EnTeteCabinet } from "@/components/malica/office-ui";
import { useNotificationsDuCabinet } from "@/hooks/use-notifications-du-cabinet";
import { useI18n } from "@/i18n";
import { phraseDeLaDemande } from "@/lib/demande-sur-piece";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { enDebutDePhrase } from "@/lib/lisible";
import { PHRASE_DU_GENRE_DU_CABINET } from "@/lib/phrase-du-genre-du-cabinet";
import { cn } from "@/lib/utils";
import { office } from "@/verticals/malica-office/composition";
import type { Notification } from "@malica/socle/ports/repositories";

export const Route = createFileRoute("/_authenticated/cabinet/notifications")({
  head: () => ({
    meta: [
      { title: "Notifications — comptabilité — Malica Office" },
      {
        name: "description",
        content: "Ce que les dossiers mandatés ont fait savoir à la comptabilité.",
      },
      { property: "og:title", content: "Notifications — comptabilité — Malica Office" },
      {
        property: "og:description",
        content: "Ce que les dossiers mandatés ont fait savoir à la comptabilité.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: CabinetNotifications,
});

/** Un genre qui attend un geste du cabinet se lit en or. */
const ATTEND_LE_CABINET = new Set([
  "piece.partagee",
  "ecriture.booked",
  "ecriture.proposed",
  "conseil.arbitrage",
  "mandat.refuse",
  // Un client qui attend une réponse attend sur un geste du cabinet.
  "piece.demande",
  // Une réponse du client sur une pièce retournée attend une lecture.
  "piece.reponse_client",
  // Renvoyée, ou rephotographiée : la pièce attend de nouveau le cabinet.
  "piece.renvoyee",
  "piece.remplacee",
]);

/** Les genres qui mènent ailleurs qu'à une pièce : la file d'arbitrage, les mandats, les PV. */
const MENE_AU_CONSEIL = new Set(["conseil.arbitrage", "conseil.repondu", "conseil.decide"]);
const MENE_AUX_CLIENTS = new Set([
  "mandat.propose",
  "mandat.accepte",
  "mandat.refuse",
  "mandat.revoque",
  "mandat.succede",
  "mandat.lettre_au_confrere",
]);
const MENE_AUX_PV = new Set(["pv.envoye"]);

function pieceDe(n: Notification): string | null {
  const p = n.payload;
  if (!p || typeof p !== "object") return null;
  const id =
    (p as Record<string, unknown>)["piece_id"] ?? (p as Record<string, unknown>)["pieceId"];
  return typeof id === "string" ? id : null;
}

/** Un champ texte du payload, ou `null`. */
function texteDuPayload(n: Notification, cle: string): string | null {
  const p = n.payload;
  if (!p || typeof p !== "object") return null;
  const v = (p as Record<string, unknown>)[cle];
  return typeof v === "string" && v.trim() !== "" ? v : null;
}

function CabinetNotifications() {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();

  const clients = useQuery({
    queryKey: ["cab-clients", org.id],
    queryFn: () => office().supervision.listClients(org.id),
  });
  const notifications = useNotificationsDuCabinet(org.id, clients.data);

  useMalicaPanel(<MalicaNote>{t("cab.notif.malica")}</MalicaNote>, [locale]);

  const invalider = () => qc.invalidateQueries({ queryKey: ["cab-notifications", org.id] });

  const marquer = useMutation({
    mutationFn: (id: string) => office().collab.markRead(id),
    onSuccess: invalider,
  });
  const toutMarquer = useMutation({
    mutationFn: async (ids: string[]) => {
      for (const id of ids) await office().collab.markRead(id);
    },
    onSuccess: invalider,
  });

  const liste = useMemo(() => notifications.data ?? [], [notifications.data]);
  const [groupeOuvert, setGroupeOuvert] = useState<string | null>(null);
  const [infosOuvertes, setInfosOuvertes] = useState(false);
  const nonLues = liste.filter((n) => !n.readAt);
  // Une notification inscrite chez le cabinet nomme le client dans sa charge.
  const nomDuClient = (n: Notification) =>
    (clients.data ?? []).find((c) => c.tenantId === n.tenantId)?.name ??
    texteDuPayload(n, "client") ??
    "—";

  // Groupées par jour, les plus récentes d'abord.
  const parJour = useMemo(() => {
    const groupes = new Map<string, Notification[]>();
    for (const n of [...liste].sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
      const jour = n.createdAt.slice(0, 10);
      groupes.set(jour, [...(groupes.get(jour) ?? []), n]);
    }
    return [...groupes.entries()];
  }, [liste]);

  // Un titre de section ouvre une phrase : « Mercredi 4 novembre », pas
  // « mercredi 4 novembre ». Le jour est une date UTC (`createdAt` tronqué) :
  // il se formate en UTC, sans quoi un fuseau à l'ouest de Greenwich lirait la veille.
  const jourLisible = (iso: string) =>
    enDebutDePhrase(
      new Intl.DateTimeFormat(locale, {
        weekday: "long",
        day: "numeric",
        month: "long",
        timeZone: "UTC",
      }).format(new Date(`${iso}T00:00:00Z`)),
      locale,
    );
  const heureLisible = (iso: string) =>
    new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

  const ligneDe = (n: Notification) => {
    const piece = pieceDe(n);
    const attend = ATTEND_LE_CABINET.has(n.kind);
    const lue = n.readAt !== null;
    const ailleurs = MENE_AU_CONSEIL.has(n.kind)
      ? "/cabinet/conseil"
      : MENE_AUX_CLIENTS.has(n.kind)
        ? "/cabinet/clients"
        : MENE_AUX_PV.has(n.kind)
          ? "/cabinet/pv"
          : null;
    return (
      <li
        key={n.id}
        className={cn("flex flex-wrap items-start gap-3 px-4 py-3", lue ? "opacity-70" : "")}
      >
        <span
          aria-hidden
          className={cn(
            "mt-1.5 h-[7px] w-[7px] shrink-0",
            lue ? "bg-border" : attend ? "bg-marigold" : "bg-foreground",
          )}
        />
        <span className="min-w-0 flex-1">
          <span className="block text-[13.5px]">
            {t(
              // Retour ou suppression : l'objet de la demande se dit
              // (audit du 25 octobre 2026), jamais « retour » pour tout.
              n.kind === "piece.demande"
                ? phraseDeLaDemande((n.payload ?? {}) as Record<string, unknown>)
                : (PHRASE_DU_GENRE_DU_CABINET[n.kind] ?? "cab.notif.kind.autre"),
            )}
          </span>
          <span className="mt-0.5 block text-[11.5px] text-muted-foreground">
            {nomDuClient(n)} · <span className="num">{heureLisible(n.createdAt)}</span>
          </span>
          {texteDuPayload(n, "motif") ? (
            <span className="mt-1 block text-[12px] text-text-2">
              {t("cab.notif.motif", { motif: texteDuPayload(n, "motif") ?? "" })}
            </span>
          ) : null}
        </span>
        <span className="flex shrink-0 gap-1.5">
          {piece ? (
            <Link
              to="/cabinet/piece/$pieceId"
              params={{ pieceId: piece }}
              onClick={() => {
                if (!lue) marquer.mutate(n.id);
              }}
              className="cab-cible border border-foreground bg-foreground px-2 py-1 text-[9.5px] font-semibold uppercase tracking-[0.14em] text-background"
            >
              {t("cab.notif.ouvrir")}
            </Link>
          ) : ailleurs ? (
            <Link
              to={ailleurs}
              onClick={() => {
                if (!lue) marquer.mutate(n.id);
              }}
              className="cab-cible border border-foreground bg-foreground px-2 py-1 text-[9.5px] font-semibold uppercase tracking-[0.14em] text-background"
            >
              {t("cab.notif.ouvrir")}
            </Link>
          ) : null}
          {!lue ? (
            <button
              type="button"
              onClick={() => marquer.mutate(n.id)}
              disabled={marquer.isPending}
              className="border border-border bg-card px-2 py-1 text-[9.5px] font-semibold uppercase tracking-[0.14em] hover:bg-accent disabled:opacity-40"
            >
              {t("cab.notif.marquerLu")}
            </button>
          ) : null}
        </span>
      </li>
    );
  };
  const phraseDe = (n: Notification) =>
    n.kind === "piece.demande"
      ? phraseDeLaDemande((n.payload ?? {}) as Record<string, unknown>)
      : (PHRASE_DU_GENRE_DU_CABINET[n.kind] ?? "cab.notif.kind.autre");
  const aFaire = nonLues.filter((n) => ATTEND_LE_CABINET.has(n.kind));
  const groupesAFaire = [
    ...aFaire
      .reduce((m, n) => {
        const cle = `${n.tenantId}|${phraseDe(n)}`;
        return m.set(cle, [...(m.get(cle) ?? []), n]);
      }, new Map<string, Notification[]>())
      .entries(),
  ].sort((a, b) => b[1].length - a[1].length);
  const informations = liste.length - aFaire.length;

  const erreur = marquer.error ?? toutMarquer.error;

  return (
    <div className="cab-lisible space-y-6">
      <EnTeteCabinet
        surtitre={
          <>
            {/* « En attente » compte ce qui attend la comptabilité — la liste « À
                traiter » —, pas les simples informations non lues (8 novembre). */}
            {aFaire.length > 0
              ? t("cab.notif.kicker.attente", { n: aFaire.length })
              : t("cab.notif.kicker.rien")}
          </>
        }
        titre={<>{t("cab.nav.notifications")}</>}
        chapeau={<>{t("cab.notif.lede")}</>}
        actions={
          <>
            {/* Le prototype : « Choisir mes alertes » mène à Mon profil, où elles se règlent. */}
            <Link to="/cabinet/profil" className="cb-bouton">
              {t("cab.notif.alertes")}
            </Link>
            {nonLues.length > 0 ? (
              <button
                type="button"
                onClick={() => toutMarquer.mutate(nonLues.map((n) => n.id))}
                disabled={toutMarquer.isPending}
                className="cb-bouton disabled:opacity-40"
                data-plein=""
              >
                {t("cab.notif.toutLu")}
              </button>
            ) : null}
          </>
        }
      />

      {erreur ? (
        <p className="text-[12.5px] text-signal-warn">
          {texteDeLErreur(erreur, "routes/_authenticated/cabinet.notifications", t("common.error"))}
        </p>
      ) : null}

      {notifications.isPending ? (
        <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
      ) : liste.length === 0 ? (
        <EmptyState>{t("cab.notif.vide")}</EmptyState>
      ) : (
        <>
          {groupesAFaire.length > 0 ? (
            <section className="space-y-2.5">
              <SectionTitle>{t("cab.notif.a_traiter")}</SectionTitle>
              {groupesAFaire.map(([cle, items], i) => (
                <div
                  key={cle}
                  className="cab-monte overflow-hidden rounded-xl border border-border bg-card"
                  style={{ animationDelay: `${i * 60}ms` }}
                >
                  <button
                    type="button"
                    aria-expanded={groupeOuvert === cle}
                    onClick={() => setGroupeOuvert(groupeOuvert === cle ? null : cle)}
                    className="flex min-h-[60px] w-full items-center gap-3 px-4 py-2.5 text-start hover:bg-accent"
                  >
                    <span className="num min-w-[34px] text-[22px] text-signal-warn">
                      {items.length}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] font-medium">
                        {t(phraseDe(items[0]!))}
                      </span>
                      <span className="block text-[13px] text-muted-foreground">
                        {nomDuClient(items[0]!)}
                      </span>
                    </span>
                  </button>
                  {groupeOuvert === cle ? (
                    <ul className="divide-y divide-border border-t border-border">
                      {items.map(ligneDe)}
                    </ul>
                  ) : null}
                </div>
              ))}
            </section>
          ) : null}
          {informations > 0 ? (
            <button
              type="button"
              aria-expanded={infosOuvertes}
              onClick={() => setInfosOuvertes((o) => !o)}
              className="min-h-[48px] text-[14px] font-semibold underline-offset-4 hover:underline"
            >
              {t(infosOuvertes ? "cab.notif.infos.masquer" : "cab.notif.infos.voir", {
                count: informations,
              })}
            </button>
          ) : null}
          {infosOuvertes
            ? parJour.map(([jour, items]) => (
                <section key={jour} className="space-y-2">
                  <SectionTitle>{jourLisible(jour)}</SectionTitle>
                  <ul className="divide-y divide-border border border-border bg-card">
                    {items.map(ligneDe)}
                  </ul>
                </section>
              ))
            : null}
        </>
      )}
    </div>
  );
}
