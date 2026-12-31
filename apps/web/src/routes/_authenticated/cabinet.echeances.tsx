/**
 * Les échéances du cabinet — le calendrier de tous les mandats.
 *
 * ============================================================== POURQUOI
 *
 * Les dates viennent du pack de juridiction, jamais d'une saisie : à
 * l'ouverture, l'écran demande à la base de DÉRIVER le calendrier de chaque
 * dossier (idempotent), puis le lit. Un dossier dont la fiche ne dit pas la
 * forme juridique et le mode de dépôt n'a pas de calendrier — et l'écran le
 * dit, plutôt que de supposer un délai.
 *
 * L'expert marque une échéance faite ou la rouvre ; le retard, lui, se
 * constate en base et ne se saisit pas. Une déclaration fiscale n'est faite
 * qu'avec son PDF : sans dépôt, l'écran ne propose que de le déposer.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, FileUp, Plus } from "lucide-react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";

import { enregistrerUnFichier } from "@/capabilities/enregistrer-un-fichier";
import { useCabinet, useMalicaPanel } from "@/components/malica/cabinet-context";
import { DeposerUnDocument } from "@/components/malica/deposer-un-document";
import { FenetreDuGeste } from "@/components/malica/fenetre-du-geste";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { EmptyState, MalicaNote } from "@/components/malica/office-ui";
import { OrigineDEcheance } from "@/components/malica/origine-d-echeance";
import {
  ChoixDuDossier,
  EtatDuLivre,
  TableauDuLivre,
  TuilesDuLivre,
  type TonDuLivre,
} from "@/components/malica/page-de-livre";
import { Aide } from "@/components/malica/aide";
import { useI18n } from "@/i18n";
import type { MessageKey } from "@/i18n";
import { calendrierIcs } from "@/lib/calendrier-ics";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import {
  echeancesUrgentes,
  joursEntre,
  useEcheancesDuPortefeuille,
} from "@/lib/echeances-du-portefeuille";
import { jourACompter } from "@/lib/echeances-par-jour";
import { dateEnChiffres, echeanceEtPeriode, isoleEnLtr, jourLocal } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import type { Echeance } from "@malica/socle/ports/repositories";

export const Route = createFileRoute("/_authenticated/cabinet/echeances")({
  staticData: { titre: "cab.nav.echeances" },
  head: () => ({
    meta: [
      {
        name: "description",
        content:
          "Les échéances déclaratives de tous les dossiers mandatés, dérivées du pack de juridiction en vigueur.",
      },
      { property: "og:title", content: "Échéances de la comptabilité — Malica Office" },
      {
        property: "og:description",
        content:
          "Les échéances déclaratives de tous les dossiers mandatés, dérivées du pack de juridiction en vigueur.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  validateSearch: (s: Record<string, unknown>): { client?: string } =>
    typeof s["client"] === "string" ? { client: s["client"] } : {},
  component: CabinetEcheances,
});

const RAISONS: Record<string, MessageKey> = {
  "fiche.absente": "cab.echeances.raison.fiche.absente",
  "fiche.incomplete": "cab.echeances.raison.fiche.incomplete",
  "fiche.cloture_absente": "cab.echeances.raison.fiche.clotureAbsente",
  "fiche.categorie_irpp_absente": "cab.echeances.raison.fiche.categorieAbsente",
  "pack.absent": "cab.echeances.raison.pack.absent",
};
const OU = "routes/_authenticated/cabinet.echeances";

function CabinetEcheances() {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();
  const demande = Route.useSearch().client;
  const naviguer = useNavigate({ from: Route.fullPath });
  const [toutVoir, setToutVoir] = useState(false);
  const [touchees, setTouchees] = useState<ReadonlySet<string>>(() => new Set());
  /** L'échéance ouverte à côté : sa base légale, son dépôt, ses gestes. */
  const [ouverte, setOuverte] = useState<Echeance | null>(null);
  /** La fenêtre « Déposer » : le client et l'échéance qu'elle ouvre. */
  const [depot, setDepot] = useState<{ clientId: string; echeanceId: string | null } | null>(null);
  const [annonce, setAnnonce] = useState<string | null>(null);

  const clients = useQuery({
    queryKey: ["cab-clients", org.id],
    queryFn: () => office().supervision.listClients(org.id),
  });
  const ids = useMemo(() => (clients.data ?? []).map((c) => c.tenantId), [clients.data]);
  const noms = useMemo(
    () => new Map((clients.data ?? []).map((c) => [c.tenantId, c.name] as const)),
    [clients.data],
  );

  /*
   * Le client choisi vit dans l'adresse ; sans choix, ou hors du portefeuille, tous les clients. Il
   * filtre tout ce qui est dessous, et ne touche pas au dossier courant des livres.
   */
  const dossier = demande !== undefined && noms.has(demande) ? demande : null;
  const choisirLeDossier = (id: string | null) =>
    void naviguer({ search: id === null ? {} : { client: id } });

  const { derivation, echeances } = useEcheancesDuPortefeuille(org.id, ids);

  const marquer = useMutation({
    mutationFn: (input: { id: string; fait: boolean }) =>
      office().collab.marquerEcheance(input.id, input.fait),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["cab-echeances"] }),
  });

  const nomDe = (id: string) => noms.get(id) ?? "";
  const today = jourLocal(new Date());
  const jours = (iso: string) => joursEntre(today, iso);
  const dateCourte = (iso: string) =>
    new Intl.DateTimeFormat(langueDesNombres(locale), {
      day: "2-digit",
      month: "2-digit",
      timeZone: "UTC",
    }).format(new Date(`${iso}T00:00:00Z`));

  const rows = useMemo(() => {
    const nom = (id: string) => noms.get(id) ?? "";
    return (echeances.data ?? [])
      .filter((e) => dossier === null || e.tenantId === dossier)
      .sort((a, b) =>
        a.dueDate === b.dueDate
          ? nom(a.tenantId).localeCompare(nom(b.tenantId))
          : a.dueDate.localeCompare(b.dueDate),
      );
  }, [echeances.data, noms, dossier]);

  const { enRetard, sousSept } = echeancesUrgentes(rows, today);
  const faites = rows.filter((e) => e.status === "fait");
  const manques = (derivation.data ?? []).filter(
    (d) => d.raison !== null && (dossier === null || d.tenantId === dossier),
  );

  /*
   * Le tableau montre ce qui presse : le retard, les sept jours, à défaut la
   * prochaine date, et ce qui vient d'être fait. Le reste se déplie : 126 lignes
   * faisaient 12 000 px au téléphone. Une ligne touchée reste sous les yeux.
   */
  const prochaine = rows.find((e) => e.dueDate >= today)?.dueDate ?? null;
  const proches = rows.filter(
    (e) =>
      touchees.has(e.id) ||
      e.status === "en_retard" ||
      e.tvaARevoir !== null ||
      (e.status === "a_venir" && (jours(e.dueDate) <= 7 || e.dueDate === prochaine)),
  );
  const affichees = toutVoir ? rows : proches;
  const derniere = rows.at(-1)?.dueDate ?? null;
  const basculer = (e: Echeance) => {
    setTouchees((avant) => new Set(avant).add(e.id));
    marquer.mutate({ id: e.id, fait: e.status !== "fait" }, { onSuccess: () => setOuverte(null) });
  };

  // Sans lecture, ni compte ni liste vide : une requête muette laisserait croire qu'il n'y a rien.
  const lues = clients.data !== undefined && (ids.length === 0 || echeances.data !== undefined);
  const compte = (n: number) => (lues ? n : "—");

  useMalicaPanel(
    <MalicaNote kicker={t("cab.echeances.panel.kicker")}>
      {lues ? t("cab.echeances.panel", { late: enRetard.length, week: sousSept.length }) : null}
    </MalicaNote>,
    [lues, enRetard.length, sousSept.length, locale],
  );

  /** L'état d'une échéance : son mot et son ton, comme les pastilles de la maquette. */
  const etatDe = (e: Echeance): { mot: string; ton: TonDuLivre } =>
    e.tvaARevoir
      ? {
          mot: t(
            e.tvaARevoir === "credit"
              ? "cab.echeances.state.credit"
              : "cab.echeances.state.rectificative",
          ),
          ton: "am",
        }
      : e.status === "fait"
        ? {
            mot: e.depotPieceId ? t("cab.echeances.state.deposee") : t("cab.echeances.state.fait"),
            ton: "ok",
          }
        : e.status === "en_retard"
          ? { mot: t("cab.echeances.state.retard"), ton: "ko" }
          : jours(e.dueDate) <= 7
            ? { mot: t("cab.echeances.kpi.week"), ton: "am" }
            : { mot: t("cab.echeances.state.avenir"), ton: "az" };
  const compteDe = (e: Echeance) => {
    const d = jours(jourACompter(e, today));
    if (e.status === "fait") return e.faitLe ? dateCourte(e.faitLe) : "";
    if (d === 0) return t("cab.echeances.jour");
    return d < 0 ? t("cab.echeances.jplus", { days: -d }) : t("cab.echeances.jmoins", { days: d });
  };
  const obligation = (e: Echeance) => echeanceEtPeriode(e.label, e.period);

  const listeDesClients = (clients.data ?? []).map((c) => ({ id: c.tenantId, nom: c.name }));
  const ouvrirLeDepot = (clientId: string, echeanceId: string | null) => {
    setAnnonce(null);
    setOuverte(null);
    setDepot({ clientId, echeanceId });
  };

  /** Le calendrier des échéances à venir, pour l'agenda de la personne (iCalendar). */
  const exporter = useMutation({
    mutationFn: async () => {
      const aVenir = rows.filter((e) => e.status !== "fait");
      const ics = calendrierIcs(
        aVenir.map((e) => ({
          id: e.id,
          date: e.dueDate,
          titre: `${obligation(e)} · ${nomDe(e.tenantId)}`,
          description: [nomDe(e.tenantId), e.article ?? e.texteSource ?? "", e.regle ?? ""]
            .filter(Boolean)
            .join("\n"),
        })),
        org.name,
        new Date(),
      );
      await enregistrerUnFichier(
        new Blob([ics], { type: "text/calendar;charset=utf-8" }),
        `${t("cab.echeances.title")}.ics`,
      );
      return aVenir.length;
    },
    onSuccess: (n) => setAnnonce(t("cab.echeances.calendrier.fait", { count: n })),
  });

  const chargement =
    clients.isPending || (ids.length > 0 && (derivation.isPending || echeances.isPending));

  return (
    <div className="cb-page">
      <header className="cb-livre-entete">
        <div className="cb-livre-titre">
          <h1 className="cb-titre">{t("cab.echeances.title")}</h1>
          <ChoixDuDossier
            clients={listeDesClients}
            courant={dossier}
            onChoisir={choisirLeDossier}
            onTous={() => choisirLeDossier(null)}
          />
        </div>
        <div className="cb-livre-gestes">
          <button
            type="button"
            className="cb-bouton"
            disabled={rows.length === 0 || exporter.isPending}
            onClick={() => exporter.mutate()}
          >
            {t("cab.echeances.calendrier")}
          </button>
          {/* Tous les clients : le dépôt part de la ligne choisie, jamais d'un client supposé. */}
          {dossier ? (
            <button
              type="button"
              className="cb-bouton"
              data-plein=""
              onClick={() => ouvrirLeDepot(dossier, null)}
            >
              <Plus className="h-4 w-4" aria-hidden />
              {t("cab.depot.ouvrir")}
            </button>
          ) : null}
        </div>
      </header>

      <TuilesDuLivre
        tuiles={[
          { cle: "total", intitule: t("cab.echeances.kpi.total"), valeur: compte(rows.length) },
          {
            cle: "late",
            intitule: t("cab.echeances.kpi.late"),
            valeur: compte(enRetard.length),
            ton: "ko",
          },
          {
            cle: "week",
            intitule: t("cab.echeances.kpi.week"),
            valeur: compte(sousSept.length),
            ton: "am",
          },
          {
            cle: "done",
            intitule: t("cab.echeances.kpi.done"),
            valeur: compte(faites.length),
            ton: "ok",
          },
        ]}
      />

      <LectureEnEchec lectures={[clients, derivation, echeances]} ou={OU} />
      {exporter.isError ? (
        <p role="alert" className="cb-note" data-ton="ko">
          {texteDeLErreur(exporter.error, OU, t("common.error"))}
        </p>
      ) : null}
      {annonce ? (
        <p role="status" className="cb-note" data-ton="ok">
          {annonce}
        </p>
      ) : null}

      {chargement ? (
        <p className="cb-note">{t("common.loading")}</p>
      ) : !lues ? null : rows.length === 0 ? (
        <EmptyState>{t(dossier ? "cab.echeances.vide.client" : "cab.echeances.empty")}</EmptyState>
      ) : (
        <>
          <TableauDuLivre
            legende={t("cab.echeances.title")}
            colonnes={[
              { titre: t("cab.queue.client"), largeur: "minmax(0,1.4fr)" },
              { titre: t("cab.echeances.col.obligation"), largeur: "minmax(0,1.6fr)" },
              { titre: t("cab.echeances.col.date"), largeur: "120px" },
              { titre: t("cab.echeances.col.state"), largeur: "140px", fin: true },
            ]}
            lignes={affichees.map((e) => {
              const etat = etatDe(e);
              return {
                cle: e.id,
                onOuvrir: () => setOuverte(e),
                cellules: [
                  nomDe(e.tenantId),
                  obligation(e),
                  dateCourte(e.dueDate),
                  <EtatDuLivre key="etat" ton={etat.ton}>
                    {etat.mot}
                  </EtatDuLivre>,
                ],
              };
            })}
          />
          {rows.length > proches.length ? (
            <button
              type="button"
              aria-expanded={toutVoir}
              onClick={() => setToutVoir((v) => !v)}
              className="cb-lien-doux self-start"
            >
              {toutVoir
                ? t("cab.echeances.reduire")
                : t("cab.echeances.voirSuite", {
                    count: rows.length - proches.length,
                    date: derniere ? dateEnChiffres(derniere, locale) : "",
                  })}
            </button>
          ) : null}
        </>
      )}

      {ouverte ? (
        <FenetreDuGeste
          titre={ouverte.label}
          lede={
            <>
              {nomDe(ouverte.tenantId)}
              {ouverte.period
                ? ` · ${t("cab.echeances.periode", { period: isoleEnLtr(ouverte.period) })}`
                : ""}
            </>
          }
          refus={marquer.isError ? texteDeLErreur(marquer.error, OU, t("common.error")) : null}
          onFermer={() => {
            setOuverte(null);
            marquer.reset();
          }}
        >
          <dl className="cb-fiche-echeance">
            <div>
              <dt>{t("cab.echeances.col.date")}</dt>
              <dd>
                <span className="num">{dateEnChiffres(ouverte.dueDate, locale)}</span>
                <span className="cb-surtitre"> · {compteDe(ouverte)}</span>
                <OrigineDEcheance echeance={ouverte} />
              </dd>
            </div>
            <div>
              <dt>{t("cab.echeances.col.state")}</dt>
              <dd>
                <EtatDuLivre ton={etatDe(ouverte).ton}>{etatDe(ouverte).mot}</EtatDuLivre>
              </dd>
            </div>
            {ouverte.article || ouverte.texteSource || ouverte.regle ? (
              <div>
                <dt>{t("cab.echeances.col.legal")}</dt>
                <dd>
                  <span className="num">
                    <bdi>{ouverte.article ?? ouverte.texteSource}</bdi>
                  </span>
                  {ouverte.regle ? (
                    // Le texte du pack, en français seul : isolé du sens d'écriture
                    // (recette H-02) ; sa traduction attend un juriste arabophone.
                    <p className="cb-surtitre">
                      <bdi>{ouverte.regle}</bdi>
                    </p>
                  ) : null}
                </dd>
              </div>
            ) : null}
          </dl>
          <div className="flex flex-wrap gap-2">
            {ouverte.status !== "fait" || ouverte.estTva ? (
              <button
                type="button"
                className="cb-bouton"
                data-plein=""
                onClick={() => ouvrirLeDepot(ouverte.tenantId, ouverte.id)}
              >
                <FileUp className="h-4 w-4" aria-hidden />
                {t(ouverte.status === "fait" ? "cab.tva.rectifier" : "cab.depot.deposer")}
              </button>
            ) : null}
            {ouverte.status === "fait" || !ouverte.documentType || ouverte.depotPieceId ? (
              <button
                type="button"
                className="cb-bouton"
                disabled={marquer.isPending}
                onClick={() => basculer(ouverte)}
              >
                {ouverte.status === "fait" ? null : <Check className="h-4 w-4" aria-hidden />}
                {ouverte.status === "fait"
                  ? t("cab.echeances.rouvrir")
                  : t("cab.echeances.marquer")}
              </button>
            ) : null}
            <Link
              to="/cabinet/dossier/$clientId"
              params={{ clientId: ouverte.tenantId }}
              className="cb-bouton"
            >
              {nomDe(ouverte.tenantId)}
            </Link>
          </div>
        </FenetreDuGeste>
      ) : null}

      {depot ? (
        <DeposerUnDocument
          clients={listeDesClients}
          echeances={echeances.data ?? []}
          clientId={depot.clientId}
          echeanceId={depot.echeanceId}
          onFermer={() => setDepot(null)}
          onDepose={() => {
            if (depot.echeanceId) setTouchees((avant) => new Set(avant).add(depot.echeanceId!));
            setDepot(null);
            setAnnonce(t("cab.depot.fait"));
          }}
        />
      ) : null}

      {/* ---- les dossiers sans calendrier */}
      {manques.length > 0 ? (
        <section className="cb-carte cb-bloc">
          <p className="flex items-center text-[13px] font-medium">
            {t("cab.echeances.manques.titre")}
            <Aide
              titre={t("cab.echeances.manques.titre")}
              paragraphes={[{ texte: t("cab.echeances.manques.lede") }]}
            />
          </p>
          <ul className="divide-y divide-border">
            {manques.map((m) => (
              <li key={m.tenantId} className="flex items-baseline justify-between gap-3 py-2">
                <Link
                  to="/cabinet/dossier/$clientId"
                  params={{ clientId: m.tenantId }}
                  className="text-[14px] hover:underline"
                >
                  {nomDe(m.tenantId)}
                </Link>
                <span className="cb-surtitre">{libelleDeLaRaison(m.raison, t)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

/** La raison pour laquelle rien, ou pas tout, n'a été dérivé, dans la langue de la personne. */
function libelleDeLaRaison(raison: string | null, t: (k: MessageKey) => string): string {
  const cle = raison ? RAISONS[raison] : undefined;
  return cle ? t(cle) : "";
}
