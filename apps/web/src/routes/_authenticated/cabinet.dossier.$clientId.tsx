/**
 * Le dossier d'un client — sa synthèse.
 *
 * ============================================================== POURQUOI
 *
 * Le lieu qu'on visite : un masthead qui situe le mandat (exercice, début,
 * pack), quatre chiffres du Socle, le compte de résultat en cumul
 * d'exercice, les pièces récentes, les feux de conformité et le journal du
 * mandat. Les moteurs tournent dans `useSyntheseClient` ; l'écran lit.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";

import { ChevronLeft } from "lucide-react";

import { useCabinet, useMalicaPanel } from "@/components/malica/cabinet-context";
import { ContenuDeLaFiche, type OngletFiche } from "@/components/malica/clients/fiche-client";
import { useMonAcces } from "@/hooks/use-mon-acces";
import { couverturesParLicence } from "@/lib/etat-des-clients";
import { initialesDe } from "@/lib/initiales";
import { ecrireDossierCourant } from "@/components/malica/dossier-courant";
import { Aide } from "@/components/malica/aide";
import { ArreterLaDeclaration } from "@/components/malica/arreter-la-declaration";
import { ArreterLaRegleDeChange } from "@/components/malica/arreter-la-regle-de-change";
import { DocumentsDeposes } from "@/components/malica/documents-deposes";
import { EmptyState, MalicaNote, SectionTitle } from "@/components/malica/office-ui";
import { useSyntheseClient } from "@/hooks/use-synthese-client";
import { useI18n, type MessageKey } from "@/i18n";
import { libelleDeLAction } from "@/lib/champ-lisible";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { arreteDuCumul } from "@malica/socle/exercice";
import { sommeDecimale } from "@malica/socle/somme-decimale";
import { jourLocal, montant } from "@/lib/lisible";
import { cn } from "@/lib/utils";
import { office } from "@/verticals/malica-office/composition";
import { useMoisDuCabinet } from "@/hooks/use-mois-du-cabinet";
import type { ChargeQuestionRow } from "@malica/socle/ports/repositories";
import { A_TRAITER } from "@malica/socle/statut-d-envoi";

import { QueueTable } from "@/components/malica/file-du-cabinet";

export const Route = createFileRoute("/_authenticated/cabinet/dossier/$clientId")({
  head: () => ({
    meta: [
      { title: "Dossier client — Malica Office" },
      {
        name: "description",
        content:
          "La synthèse d'un dossier mandaté : compte de résultat, TVA du mois, pièces, feux de conformité et journal du mandat.",
      },
      { property: "og:title", content: "Dossier client — Malica Office" },
      {
        property: "og:description",
        content: "Compte de résultat, TVA, pièces et journal d'un dossier mandaté.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  /*
   * Une autre pièce, un autre écran : sans cela, le routeur garde le
   * composant et son état d'une pièce à l'autre (« Validée » affiché sur la
   * suivante, boutons disparus — audit du 27 octobre 2026).
   */
  remountDeps: ({ params }) => params,
  component: CabinetClient,
});

const JOUR_MS = 86_400_000;
const OU = "routes/_authenticated/cabinet.dossier";

function CabinetClient() {
  const { clientId } = Route.useParams();
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();
  // Le mois du cabinet, à son fuseau, tant que le comptable n'en choisit pas un autre.
  const moisDuCabinet = useMoisDuCabinet();
  const [periodeChoisie, setPeriode] = useState<string | null>(null);
  const periode = periodeChoisie ?? moisDuCabinet;

  const clients = useQuery({
    queryKey: ["cab-clients", org.id],
    queryFn: () => office().supervision.listClients(org.id),
  });
  const client = (clients.data ?? []).find((c) => c.tenantId === clientId) ?? null;
  // Mandat terminé : l'archive se relit ; rien ne s'y arrête (re-test F-06, règle 10).
  const enArchive = client !== null && client.engagementStatus !== "actif";

  useEffect(() => {
    if (client) ecrireDossierCourant({ id: client.tenantId, name: client.name });
  }, [client]);

  /*
   * Rien du dossier ne se demande tant qu'il n'est pas dans la liste de la
   * personne (N-06) : hors de son périmètre, la base refusait chaque lecture, et
   * l'écran les rejouait. La liste est déjà chargée par l'espace du cabinet.
   */
  const dansLePerimetre = client !== null;
  const queue = useQuery({
    queryKey: ["cab-queue", org.id, clientId],
    queryFn: () => office().supervision.queue(org.id, clientId),
    enabled: dansLePerimetre,
  });
  const echeances = useQuery({
    queryKey: ["cab-echeances", org.id, [clientId], locale],
    queryFn: () => office().collab.echeances([clientId], locale),
    enabled: dansLePerimetre,
  });
  const journal = useQuery({
    queryKey: ["cab-journal", clientId],
    queryFn: () => office().supervision.journalDuMandat(clientId),
    enabled: dansLePerimetre,
  });
  /**
   * Ce que Malica demande sur les charges de ce dossier.
   *
   * La question est `partage` : le cabinet la lit sous son mandat, par la même
   * RLS que le reste. Et depuis le 11 octobre 2026 il peut aussi la trancher.
   */
  const questions = useQuery({
    queryKey: ["cab-questions", clientId],
    queryFn: () => office().charges.questions(clientId),
    enabled: dansLePerimetre,
  });

  /*
   * Le pack du CLIENT, pas celui du cabinet : un cabinet tunisien peut tenir
   * un dossier d'une autre juridiction, et la réponse se range sous le pack du
   * dossier (R5).
   */
  const packQuestions = useQuery({
    queryKey: ["ref-pack", client?.jurisdiction],
    queryFn: () => office().referential.activePack(client!.jurisdiction),
    enabled: !!client,
  });

  const repondreQuestion = useMutation({
    mutationFn: ({
      q,
      reponse,
    }: {
      q: ChargeQuestionRow;
      reponse: "exceptionnel" | "a_verifier";
    }) =>
      office().charges.answer({
        tenantId: clientId,
        period: q.period,
        familleCode: q.familleCode,
        // Les montants de la question, repris tels quels : le cabinet répond à
        // l'écart qu'on lui a montré, pas à un écart recalculé entre-temps.
        observed: q.observed,
        baseline: q.baseline,
        deviationRatio: q.deviationRatio,
        thresholdCode: q.thresholdCode,
        packVersionId: packQuestions.data?.id ?? "",
        answer: reponse,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["cab-questions", clientId] }),
  });

  const synthese = useSyntheseClient(client, periode);
  const affectations = useQuery({
    queryKey: ["cab-assignments", org.id],
    queryFn: () => office().collab.assignments(org.id),
  });
  const membres = useQuery({
    queryKey: ["cab-members", org.id],
    queryFn: () => office().collab.members(org.id),
  });
  // La fiche du client, dans les onglets du dossier : les mêmes lectures que la liste des clients.
  const etats = useQuery({
    queryKey: ["cab-etat-clients", org.id],
    queryFn: () => office().identity.etatDesClients(org.id),
    enabled: dansLePerimetre,
  });
  const mandats = useQuery({
    queryKey: ["cab-hono-mandats", org.id],
    queryFn: () => office().honoraires.mandats(org.id),
    enabled: dansLePerimetre,
  });
  // Les noms des offres, sans prix : les prix restent dans le module du web.
  const offres = useQuery({
    queryKey: ["catalogue-offres"],
    queryFn: () => office().facturation.catalogueDesOffres(),
  });
  const acces = useMonAcces(org.id);
  const expert = acces.data?.role === "expert";
  const [onglet, setOnglet] = useState<OngletFiche | "dossier">("dossier");
  const [annonce, setAnnonce] = useState<string | null>(null);
  // Le briefing qui a accompagné le dernier transfert du dossier.
  const affectation =
    (affectations.data ?? []).find((a) => a.active && a.clientTenantId === clientId) ?? null;

  useMalicaPanel(<MalicaNote>{t("cab.dos.panel")}</MalicaNote>, [locale]);

  const rows = queue.data ?? [];
  const aSuperviser = rows.filter((r) => A_TRAITER.has(r.statut));
  const duMois = rows.filter((r) => r.createdAt.slice(0, 7) === periode).length;
  // Trente jours : la fenêtre de lecture du feu, telle que son libellé la dit — pas une règle du pack.
  const proches = useMemo(() => {
    const maintenant = Date.now();
    return (echeances.data ?? []).filter((e) => {
      const d = new Date(e.dueDate).getTime();
      return d >= maintenant - JOUR_MS && d <= maintenant + 30 * JOUR_MS;
    });
  }, [echeances.data]);

  const dateLisible = (iso: string) =>
    new Intl.DateTimeFormat(locale, {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso));
  const fin = arreteDuCumul(periode, jourLocal(new Date()));

  if (clients.isPending) {
    return <p className="text-sm text-muted-foreground">{t("common.loading")}</p>;
  }
  if (clients.isError) {
    return (
      <p role="alert" className="text-[12.5px] text-signal-stop">
        {texteDeLErreur(clients.error, OU, t("common.error"))}
      </p>
    );
  }
  if (!client) {
    // Ce dossier n'est pas dans sa liste : il ne lui est pas confié, ou n'est pas un client
    // de la comptabilité. On le dit tel quel, sans laisser croire qu'elle n'a aucun client.
    return <EmptyState>{t("cab.dos.horsPerimetre")}</EmptyState>;
  }

  // La devise est celle du dossier, jamais un repli (R4).
  const devise = client.currency;
  const pnl = synthese.pnl;
  const tva = synthese.tva;
  const kpis = [
    {
      key: "ca",
      label: t("cab.dos.kpi.ca"),
      value: pnl ? montant(pnl.produits, locale) : "—",
      ctx: t("cab.dos.kpi.ca.ctx"),
    },
    {
      key: "res",
      label: t("cab.dos.kpi.resultat"),
      value: pnl ? montant(pnl.resultat, locale) : "—",
      ctx: t("cab.dos.kpi.resultat.ctx"),
    },
    {
      key: "tva",
      label: t("cab.dos.kpi.tva"),
      value: tva ? montant(tva.totals.solde, locale) : "—",
      ctx: t("cab.dos.kpi.tva.ctx"),
    },
    {
      key: "pieces",
      label: t("cab.dos.kpi.pieces"),
      value: String(duMois),
      ctx: t("cab.dos.kpi.pieces.ctx"),
    },
  ];
  const parCompte = (pnl?.by_account ?? []).filter(
    (a) => a.solde !== "0" && !/^0(\.0+)?$/.test(a.solde),
  );
  // Le nombre flottant ne sert qu'à proportionner les barres ; le montant
  // affiché reste la chaîne décimale du moteur, sans arrondi de l'écran.
  const maxSolde = Math.max(1, ...parCompte.map((a) => Math.abs(Number(a.solde))));

  const etatDuClient = (etats.data ?? []).find((e) => e.tenantId === clientId);
  const mandatDuClient = (mandats.data ?? []).find((m) => m.clientTenantId === clientId);
  // L'offre payée sur la licence partagée : la même lecture que la liste des clients.
  const parLaLicence =
    couverturesParLicence(
      (clients.data ?? []).map((c) => ({
        client: c,
        etat: (etats.data ?? []).find((e) => e.tenantId === c.tenantId),
        fiche: undefined,
        mandat: undefined,
      })),
    ).find((l) => l.client.tenantId === clientId)?.parLaLicence ?? null;
  const societesDeLaLicence = etatDuClient?.licenceId
    ? (clients.data ?? [])
        .filter(
          (c) =>
            (etats.data ?? []).find((e) => e.tenantId === c.tenantId)?.licenceId ===
            etatDuClient.licenceId,
        )
        .map((c) => c.name)
    : [];
  const collaborateur = affectation
    ? ((membres.data ?? []).find((m) => m.userId === affectation.collaboratorId)?.nom ??
      (membres.data ?? []).find((m) => m.userId === affectation.collaboratorId)?.email ??
      null)
    : null;
  const offreDuClient = etatDuClient?.accesOffre ?? parLaLicence;
  const nomDeLOffre = offreDuClient
    ? ((offres.data ?? []).find((o) => o.code === offreDuClient)?.libelle ?? offreDuClient)
    : null;

  /*
   * Le dossier selon la maquette du 13/12 (fiche complète) : l'en-tête du
   * client et ses raccourcis, puis les onglets — le dossier d'abord, la fiche
   * ensuite (société, propriétaire et places, mandat, abonnement, factures).
   */
  const contenuDuDossier = (
    <div className="space-y-8">
      <div className="cb-dos-chiffres">
        {kpis.map((k) => (
          <div key={k.key} className="cb-dos-chiffre">
            <p className="cb-dos-chiffre-titre">{k.label}</p>
            <p
              className={cn(
                "num cb-dos-chiffre-valeur",
                k.value === "—" && "text-muted-foreground",
              )}
            >
              {k.value}
            </p>
            <p className="cb-dos-chiffre-ctx">{k.ctx}</p>
          </div>
        ))}
      </div>
      <div className="grid gap-8 xl:grid-cols-[1.7fr_1fr]">
        <div className="min-w-0 space-y-8">
          {/* ---- le compte de résultat */}
          <section className="space-y-3">
            <SectionTitle
              action={
                <span className="num text-[10.5px] text-muted-foreground">
                  {t("cab.dos.pnl.source")}
                </span>
              }
            >
              {t("cab.dos.pnl.titre", { date: dateLisible(fin) })}
            </SectionTitle>
            {synthese.erreur !== null ? (
              <p role="alert" className="text-[12.5px] text-signal-stop">
                {texteDeLErreur(synthese.erreur, OU, t("common.error"))}
              </p>
            ) : synthese.chargement ? (
              <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
            ) : !pnl ? (
              <EmptyState>{t("cab.dos.pnl.vide")}</EmptyState>
            ) : (
              <div className="border border-border bg-card">
                <ul className="divide-y divide-border">
                  {parCompte.map((a) => {
                    // Le moteur pose le solde en débit moins crédit : un solde
                    // créditeur (négatif) est un produit, un débiteur une charge.
                    const produit = a.solde.startsWith("-");
                    const valeur = a.solde.replace(/^-/, "");
                    return (
                      <li key={a.account_code} className="px-4 py-2.5">
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="min-w-0 truncate text-[13px]">
                            <span className="num text-muted-foreground">{a.account_code}</span>{" "}
                            {a.label || "—"}
                          </span>
                          <span className="num text-[13px]">{montant(valeur, locale)}</span>
                        </div>
                        <span aria-hidden className="mt-1 block h-[3px] w-full bg-secondary">
                          <span
                            className={cn("block h-full", produit ? "bg-foreground" : "bg-chart-3")}
                            style={{
                              width: `${Math.round((Math.abs(Number(a.solde)) / maxSolde) * 100)}%`,
                            }}
                          />
                        </span>
                      </li>
                    );
                  })}
                </ul>
                <div className="grid grid-cols-3 gap-3 border-t border-foreground px-4 py-3">
                  {[
                    [t("cab.dos.pnl.produits"), pnl.produits],
                    [t("cab.dos.pnl.charges"), pnl.charges],
                    [t("cab.dos.pnl.resultat"), pnl.resultat],
                  ].map(([label, valeur]) => (
                    <span key={label}>
                      <span className="block text-[9.5px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                        {label}
                      </span>
                      <span className="num block text-[15px] font-semibold">
                        {montant(valeur!, locale)} {devise}
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </section>

          <RetenuesDuMois tenantId={clientId} periode={periode} devise={devise} />

          {/*
           * ---- ce que Malica demande, et que l'expert peut trancher
           *
           * 11 octobre 2026 : « aussi la réponse du comptable aux questions
           * envoyées par Malica ».
           *
           * La question — « l'électricité fait trois fois le mois ordinaire »
           * — était visible du cabinet et la base refusait sa réponse : la
           * porte n'autorisait que les membres du dossier. L'expert voyait
           * donc une question qu'il ne pouvait pas trancher, alors que c'est
           * lui qui sait si une facture de septembre est exceptionnelle.
           *
           * Les deux réponses ont le même poids visuel. Et une question déjà
           * tranchée reste là, avec qui a parlé : l'avis du dirigeant et celui
           * de l'expert peuvent différer, et aucun n'effface l'autre.
           */}
          {(questions.data ?? []).length > 0 ? (
            <section className="space-y-3">
              <SectionTitle>{t("cab.dos.questions.titre")}</SectionTitle>
              <ul className="grid gap-px border border-border bg-border">
                {(questions.data ?? []).map((q) => (
                  <li key={q.id} className="bg-card p-3.5">
                    <p className="text-[13.5px] leading-[1.5]">
                      {t("cab.dos.questions.ligne", {
                        famille: q.familleCode,
                        periode: q.period,
                        observed: montant(q.observed, locale),
                        baseline: montant(q.baseline, locale),
                      })}
                    </p>
                    {q.answer ? (
                      <p className="mt-2 text-[12.5px] text-text-2">
                        {t(
                          q.answeredSide === "cabinet"
                            ? "cab.dos.questions.repondue.cabinet"
                            : "cab.dos.questions.repondue.pme",
                          { reponse: t(`cab.dos.questions.${q.answer}` as MessageKey) },
                        )}
                      </p>
                    ) : (
                      <div className="mt-2.5 flex gap-2">
                        <button
                          type="button"
                          disabled={repondreQuestion.isPending}
                          onClick={() => repondreQuestion.mutate({ q, reponse: "exceptionnel" })}
                          className="h-9 flex-1 border border-border text-[13px] font-medium hover:bg-accent disabled:opacity-40"
                        >
                          {t("cab.dos.questions.exceptionnel")}
                        </button>
                        <button
                          type="button"
                          disabled={repondreQuestion.isPending}
                          onClick={() => repondreQuestion.mutate({ q, reponse: "a_verifier" })}
                          className="h-9 flex-1 border border-border text-[13px] font-medium hover:bg-accent disabled:opacity-40"
                        >
                          {t("cab.dos.questions.a_verifier")}
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {/* ---- les pièces récentes */}
          <section className="space-y-3">
            <SectionTitle>{t("cab.dos.pieces.titre")}</SectionTitle>
            {queue.isPending ? (
              <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
            ) : queue.isError ? (
              <p role="alert" className="text-[12.5px] text-signal-stop">
                {texteDeLErreur(queue.error, OU, t("common.error"))}
              </p>
            ) : rows.length === 0 ? (
              <EmptyState>{t("cab.dos.pieces.vide")}</EmptyState>
            ) : (
              <QueueTable rows={rows.slice(0, 8)} />
            )}
          </section>
        </div>

        <aside className="space-y-8">
          {/* ---- les feux */}
          <section className="border border-border bg-card p-4">
            <p className="text-[9.5px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
              {t("cab.dos.feux.titre")}
            </p>
            <ul className="mt-3 space-y-2.5">
              {[
                {
                  label: t("cab.dos.feux.superviser"),
                  n: client.aTraiter,
                  tone: "warn",
                },
                {
                  label: t("cab.dos.feux.retournees"),
                  n: client.parStatut.retournee,
                  // Retournée : chez le client — bleu, « chez l'autre » (spec §2).
                  tone: "info",
                },
                { label: t("cab.dos.feux.nonLues"), n: client.counts.capturee, tone: "neutral" },
                { label: t("cab.dos.feux.echeances"), n: proches.length, tone: "warn" },
              ].map((f) => (
                <li key={f.label} className="flex items-baseline gap-2.5">
                  <span
                    aria-hidden
                    className={cn(
                      "mt-1 h-[7px] w-[7px] shrink-0",
                      f.n === 0
                        ? "bg-signal-ok"
                        : f.tone === "info"
                          ? "bg-signal-info"
                          : f.tone === "warn"
                            ? "bg-marigold"
                            : "bg-border",
                    )}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px]">{f.label}</span>
                    <span className="num block text-[11px] text-muted-foreground">
                      {f.n === 0
                        ? t("cab.dos.feux.aucune")
                        : t("cab.dos.feux.pieces", { count: f.n })}
                    </span>
                  </span>
                </li>
              ))}
              <li className="flex items-baseline gap-2.5">
                <span
                  aria-hidden
                  className={cn(
                    "mt-1 h-[7px] w-[7px] shrink-0",
                    !tva ? "bg-border" : tva.refused.length > 0 ? "bg-signal-warn" : "bg-signal-ok",
                  )}
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px]">{t("cab.dos.feux.tva")}</span>
                  <span className="num block text-[11px] text-muted-foreground">
                    {!tva
                      ? t("cab.dos.feux.tva.sans")
                      : tva.refused.length > 0
                        ? t("cab.dos.feux.tva.refusees", { count: tva.refused.length })
                        : t("cab.dos.feux.tva.calculee", {
                            n: tva.collectee.length + tva.deductible.length,
                          })}
                  </span>
                </span>
              </li>
            </ul>
          </section>

          {/*
           * ---- la déclaration de TVA du mois, ligne par ligne (3 novembre
           * 2026) : la TVA des immobilisations à part. Les lignes et leurs
           * libellés viennent du référentiel ; le calcul est celui de la PME.
           */}
          {synthese.declaration && synthese.pack ? (
            <section className="border border-border bg-card p-4">
              <p className="flex items-center gap-1 text-[9.5px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
                {t("tva.declaration.titre")}
                <Aide
                  titre={t("tva.declaration.titre")}
                  paragraphes={[
                    { texte: t("tva.declaration.aide") },
                    ...(synthese.declaration.lignes.some((l) => l.incertain)
                      ? [{ texte: t("tva.declaration.aConfirmer") }]
                      : []),
                  ]}
                />
              </p>
              {tva ? (
                <>
                  <ul className="mt-3 divide-y divide-border">
                    {tva.declaration.map((l) => (
                      <li key={l.code} className="flex items-baseline justify-between gap-3 py-2">
                        <span className="min-w-0 text-[13px]">{l.label}</span>
                        <span className="num shrink-0 text-[13px]">{montant(l.vat, locale)}</span>
                      </li>
                    ))}
                  </ul>
                  {tva.par_defaut.length > 0 ? (
                    <p className="mt-2 flex items-center gap-1 text-[11px] text-muted-foreground">
                      <span aria-hidden className="h-[7px] w-[7px] shrink-0 bg-signal-warn" />
                      {t("tva.declaration.parDefaut", { count: tva.par_defaut.length })}
                      <Aide
                        titre={t("tva.declaration.parDefaut", { count: tva.par_defaut.length })}
                        paragraphes={[{ texte: t("tva.declaration.parDefaut.aide") }]}
                      />
                    </p>
                  ) : null}
                  {tva.sans_ligne.length > 0 ? (
                    <p className="mt-2 flex items-center gap-1 text-[11px] text-muted-foreground">
                      <span aria-hidden className="h-[7px] w-[7px] shrink-0 bg-signal-warn" />
                      {t("tva.declaration.sansLigne", { count: tva.sans_ligne.length })}
                      <Aide
                        titre={t("tva.declaration.sansLigne", { count: tva.sans_ligne.length })}
                        paragraphes={[{ texte: t("tva.declaration.sansLigne.aide") }]}
                      />
                    </p>
                  ) : null}
                </>
              ) : null}
              {/*
               * Le cabinet arrête — ou confirme — la ligne de chaque nature,
               * même un mois sans TVA (R10). La base dit qui en a le droit.
               */}
              {enArchive ? null : (
                <ArreterLaDeclaration
                  cabinetId={org.id}
                  dossierId={clientId}
                  packId={synthese.pack.id}
                  periode={periode}
                  declaration={synthese.declaration}
                />
              )}
            </section>
          ) : null}

          {/*
           * ---- la règle de change du dossier (R10 ; revue de #148) : le même
           * geste que la déclaration, la même résolution dossier → cabinet → pack.
           */}
          {synthese.pack && !enArchive ? (
            <ArreterLaRegleDeChange
              cabinetId={org.id}
              dossierId={clientId}
              packId={synthese.pack.id}
              periode={periode}
            />
          ) : null}

          {/* ---- les documents déposés dans le dossier (lot 5, 13 décembre 2026) */}
          {client ? (
            <DocumentsDeposes
              client={{ id: client.tenantId, nom: client.name }}
              echeances={echeances.data ?? []}
              peutDeposer={!enArchive}
            />
          ) : null}

          {/* ---- le briefing du dossier */}
          <section className="border border-border bg-card p-4">
            <p className="text-[9.5px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
              {t("cab.dos.briefing.titre")}
            </p>
            {affectation?.briefing ? (
              <>
                <p className="num mt-1 text-[10.5px] text-muted-foreground">
                  {t("cab.dos.briefing.pour", {
                    email:
                      (membres.data ?? []).find((m) => m.userId === affectation.collaboratorId)
                        ?.email ?? "—",
                    date: dateLisible(affectation.createdAt),
                  })}
                </p>
                <p className="mt-2 whitespace-pre-line text-[12.5px] leading-[1.5]">
                  {affectation.briefing}
                </p>
              </>
            ) : (
              <p className="mt-1 text-[12px] text-muted-foreground">{t("cab.dos.briefing.vide")}</p>
            )}
          </section>

          {/* ---- le journal */}
          <section className="space-y-3">
            <SectionTitle>{t("cab.dos.journal.titre")}</SectionTitle>
            {journal.isPending ? (
              <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
            ) : journal.isError ? (
              <p role="alert" className="text-[12.5px] text-signal-stop">
                {texteDeLErreur(journal.error, OU, t("common.error"))}
              </p>
            ) : journal.data.length === 0 ? (
              <EmptyState>{t("cab.dos.journal.vide")}</EmptyState>
            ) : (
              <ol className="divide-y divide-border border border-border bg-card">
                {journal.data.map((j) => (
                  <li key={j.id} className="flex items-baseline justify-between gap-3 px-3 py-2">
                    <span className="min-w-0 text-[12.5px]">{libelleDeLAction(j.action, t)}</span>
                    <span className="num shrink-0 text-[10.5px] text-muted-foreground">
                      {new Intl.DateTimeFormat(locale, {
                        day: "2-digit",
                        month: "2-digit",
                        hour: "2-digit",
                        minute: "2-digit",
                      }).format(new Date(j.at))}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </aside>
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      <Link to="/cabinet/clients" className="cb-btn-fin w-fit">
        <ChevronLeft className="h-4 w-4 rtl:rotate-180" aria-hidden />
        {t("cab.dos.retour.clients")}
      </Link>
      <header className="cb-dos-tete">
        <span className="cb-dos-avatar" aria-hidden>
          {initialesDe(client.name)}
        </span>
        <div className="min-w-0 flex-1 basis-64">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="cb-dos-nom">{client.name}</h1>
            <span className="cb-etiq" data-ton={enArchive ? "nu" : "ok"}>
              {t(enArchive ? "cab.dos.mandat.archive" : "cab.cli.bandeau.actif")}
            </span>
          </div>
          <p className="cb-dos-sous">
            {client.legalId ? <span className="num">{client.legalId}</span> : null}
            {collaborateur ? <span>{collaborateur}</span> : null}
            {nomDeLOffre ? <span>{nomDeLOffre}</span> : null}
          </p>
          <p className="num mt-1 text-[12.5px] text-muted-foreground">
            {t("cab.dos.kicker", { date: dateLisible(fin) })}
            {" · "}
            {(() => {
              const depuis = client.mandatDepuis
                ? dateLisible(client.mandatDepuis)
                : t("cab.dos.depuis.inconnu");
              const pack = synthese.pack
                ? `${client.jurisdiction} ${synthese.pack.version}`
                : t("cab.dos.pack.inconnu");
              // Sans clôture connue, la phrase change : « Exercice au clôture
              // non renseignée » ne se disait pas (recette du 11 novembre).
              return synthese.clotureConnue
                ? t("cab.dos.sous", {
                    cloture: dateLisible(synthese.debutExercice),
                    depuis,
                    pack,
                  })
                : t("cab.dos.sous.sansCloture", { depuis, pack });
            })()}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="cb-btn-fin">
            <span className="sr-only">{t("cab.dos.mois")}</span>
            <input
              type="month"
              value={periode}
              aria-label={t("cab.dos.mois")}
              onChange={(e) => e.target.value && setPeriode(e.target.value)}
              className="num bg-transparent text-[13px]"
            />
          </label>
          {aSuperviser[0] ? (
            <Link
              to="/cabinet/piece/$pieceId"
              params={{ pieceId: aSuperviser[0].pieceId }}
              className="cb-btn-fin"
            >
              {t("cab.dos.superviser", { n: aSuperviser.length })}
            </Link>
          ) : null}
          <Link to="/cabinet/bibliotheque" search={{ client: clientId }} className="cb-btn-fin">
            {t("cab.biblio.title")}
          </Link>
          <Link to="/cabinet/journal" search={{ client: clientId }} className="cb-btn-fin">
            {t("cab.nav.livres")}
          </Link>
        </div>
      </header>
      <ContenuDeLaFiche
        enPage
        courant={onglet}
        aller={setOnglet}
        dossier={contenuDuDossier}
        client={client}
        etat={etatDuClient}
        mandat={mandatDuClient}
        offres={offres.data ?? []}
        expert={expert}
        annoncer={setAnnonce}
        parLaLicence={parLaLicence}
        societesDeLaLicence={societesDeLaLicence}
      />
      {annonce ? (
        <p role="status" className="text-[12.5px] text-signal-ok">
          {annonce}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Les retenues à la source du mois (20 octobre 2026).
 *
 * Ce que le dossier a retenu sur ses fournisseurs — à reverser à l'État le mois
 * suivant — et ce que ses clients lui ont retenu — des créances sur l'État,
 * imputables. Tout est lu dans les écritures (`public.retenues_du_mois`) : une
 * retenue qui n'est pas écrite n'existe pas encore, et l'écran le dit en
 * marquant ce qui n'est que proposé.
 */
function RetenuesDuMois({
  tenantId,
  periode,
  devise,
}: {
  tenantId: string;
  periode: string;
  devise: string;
}) {
  const { t, locale } = useI18n();
  const retenues = useQuery({
    queryKey: ["cab-retenues", tenantId, periode],
    queryFn: () => office().office.retenuesDuMois(tenantId, `${periode}-01`),
  });
  const lignes = retenues.data ?? [];
  const groupes = (["operee", "subie"] as const).map((sens) => ({
    sens,
    lignes: lignes.filter((l) => l.sens === sens),
  }));

  return (
    <section className="space-y-3">
      <SectionTitle>{t("cab.dos.retenues.titre")}</SectionTitle>
      {retenues.isPending ? (
        <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
      ) : retenues.isError ? (
        <p role="alert" className="text-[12.5px] text-signal-stop">
          {texteDeLErreur(retenues.error, OU, t("common.error"))}
        </p>
      ) : lignes.length === 0 ? (
        <EmptyState>{t("cab.dos.retenues.vide")}</EmptyState>
      ) : (
        groupes
          .filter((g) => g.lignes.length > 0)
          .map((g) => (
            <div key={g.sens} className="border border-border bg-card">
              <p className="border-b border-border px-4 py-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                {t(g.sens === "operee" ? "cab.dos.retenues.operees" : "cab.dos.retenues.subies")}
              </p>
              <ul className="divide-y divide-border">
                {g.lignes.map((l) => (
                  <li key={`${l.ecritureId}-${l.compte}-${l.ligne}`} className="px-4 py-2.5">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 text-[12.5px]">
                        <span className="block truncate">{l.ecriture}</span>
                        <span className="block truncate text-[11px] text-muted-foreground">
                          <span className="num">{l.compte}</span> · {l.ligne}
                          {l.statut !== "booked" ? ` · ${t("cab.dos.retenues.proposee")}` : ""}
                        </span>
                      </span>
                      <span className="num shrink-0 text-[13px]">{montant(l.montant, locale)}</span>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="flex items-baseline justify-between gap-3 border-t border-foreground px-4 py-3">
                <span className="text-[9.5px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                  {t(
                    g.sens === "operee"
                      ? "cab.dos.retenues.aReverser"
                      : "cab.dos.retenues.aImputer",
                  )}
                </span>
                <span className="num text-[15px] font-semibold">
                  {montant(sommeDecimale(g.lignes.map((l) => l.montant)), locale)} {devise}
                </span>
              </div>
            </div>
          ))
      )}
    </section>
  );
}
