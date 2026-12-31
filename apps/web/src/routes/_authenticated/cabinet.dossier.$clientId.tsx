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
import { couverturesParLicence, etiquetteDuMandat } from "@/lib/etat-des-clients";
import { initialesDe } from "@/lib/initiales";
import { ecrireDossierCourant } from "@/components/malica/dossier-courant";
import { ArreterLaDeclaration } from "@/components/malica/arreter-la-declaration";
import { ArreterLaRegleDeChange } from "@/components/malica/arreter-la-regle-de-change";
import { DocumentsDeposes } from "@/components/malica/documents-deposes";
import { FenetreDuGeste } from "@/components/malica/fenetre-du-geste";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { PiecesAReevaluer } from "@/components/malica/reevaluation-a-la-cloture";
import { EtatDuLivre, type TonDuLivre } from "@/components/malica/page-de-livre";
import { TvaMoisParMois } from "@/components/malica/tva-mois-par-mois";
import { EmptyState, MalicaNote } from "@/components/malica/office-ui";
import { useDeclarationsDeTva, useTvaADeclarer } from "@/hooks/use-declarations-de-tva";
import { useSyntheseClient } from "@/hooks/use-synthese-client";
import { useI18n, type MessageKey } from "@/i18n";
import { libelleDeLAction } from "@/lib/champ-lisible";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import { tvaDuCalcul, tvaDuMois } from "@malica/socle/engines/tva/declaree";
import { arreteDuCumul } from "@malica/socle/exercice";
import { sommeDecimale } from "@malica/socle/somme-decimale";
import { echeanceEtPeriode, jourLocal, montant } from "@/lib/lisible";
import { cn } from "@/lib/utils";
import { office } from "@/verticals/malica-office/composition";
import { useMoisDuCabinet } from "@/hooks/use-mois-du-cabinet";
import type { ChargeQuestionRow } from "@malica/socle/ports/repositories";
import { A_TRAITER } from "@malica/socle/statut-d-envoi";

/** L'onglet du dossier qu'un lien demande d'ouvrir (Clients › Ouvrir, Abonnements › Fiche). */
const ONGLETS_DE_LA_FICHE: readonly OngletFiche[] = [
  "societe",
  "acces",
  "mandat",
  "abo",
  "factures",
];

export const Route = createFileRoute("/_authenticated/cabinet/dossier/$clientId")({
  staticData: { titre: "cab.cli.onglet.dossier" },
  validateSearch: (s: Record<string, unknown>): { onglet?: OngletFiche } =>
    ONGLETS_DE_LA_FICHE.includes(s["onglet"] as OngletFiche)
      ? { onglet: s["onglet"] as OngletFiche }
      : {},
  head: () => ({
    meta: [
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

/** Les douze mois qui précèdent le mois du cabinet, et le mois choisi s'il est plus ancien. */
function moisChoisissables(courant: string, choisi: string): string[] {
  const [annee, mois] = courant.split("-").map(Number) as [number, number];
  const liste = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(annee, mois - 1 - i, 1));
    return d.toISOString().slice(0, 7);
  });
  return liste.includes(choisi) ? liste : [choisi, ...liste];
}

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
        packVersionId: packQuestions.data!.id,
        answer: reponse,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["cab-questions", clientId] }),
  });

  const synthese = useSyntheseClient(client, periode);
  const moisATva =
    !enArchive && (echeances.data ?? []).some((e) => e.estTva && e.period === periode);
  const deposees = useDeclarationsDeTva(clientId, dansLePerimetre && !enArchive);
  const calculDeTva = useTvaADeclarer(clientId, moisATva ? periode : null);
  // La règle de change : la même lecture que sa fenêtre, pour dire sur la carte ce qui vaut.
  const regleDeChange = useQuery({
    queryKey: ["regle-de-change", synthese.pack?.id, clientId, `${periode}-01`, locale],
    queryFn: () =>
      office().referential.regleDeChange(synthese.pack!.id, clientId, `${periode}-01`, locale),
    enabled: !!synthese.pack,
  });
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
  const demande = Route.useSearch().onglet;
  const [onglet, setOnglet] = useState<OngletFiche | "dossier">(demande ?? "dossier");
  const [annonce, setAnnonce] = useState<string | null>(null);
  const [fenetre, setFenetre] = useState<"tva" | "change" | "retenues" | "briefing" | null>(null);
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
    new Intl.DateTimeFormat(langueDesNombres(locale), {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso));
  const fin = arreteDuCumul(periode, jourLocal(new Date()));

  if (clients.isPending) {
    return <p className="text-sm text-muted-foreground">{t("common.loading")}</p>;
  }
  if (!clients.data) {
    return <LectureEnEchec lectures={[clients]} ou={OU} />;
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
  // Déposé, le montant déposé ; avant, le calcul des pièces cochées, crédit repris compris.
  // Sans les échéances, on ne sait pas lequel des deux ce mois attend : aucun montant.
  const soldeDeTva = !moisATva
    ? enArchive || echeances.data
      ? (tva?.totals.solde ?? null)
      : null
    : calculDeTva.data && deposees.data
      ? tvaDuMois(periode, tvaDuCalcul(calculDeTva.data), deposees.data, calculDeTva.data.decimales)
          .solde
      : null;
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
      value: soldeDeTva ? montant(soldeDeTva, locale) : "—",
      ctx: t("cab.dos.kpi.tva.ctx"),
    },
    {
      key: "pieces",
      label: t("cab.dos.kpi.pieces"),
      value: queue.data ? String(duMois) : "—",
      ctx: t("cab.dos.kpi.pieces.ctx"),
    },
  ];
  /*
   * Le dossier selon la maquette du 13/12 (fiche complète) : l'en-tête du
   * client et ses raccourcis, puis les onglets — le dossier d'abord, la fiche
   * ensuite (société, propriétaire et places, mandat, abonnement, factures).
   */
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

  const aujourdhui = jourLocal(new Date());
  const joursAvant = (iso: string) =>
    Math.round(
      (new Date(`${iso.slice(0, 10)}T00:00:00Z`).getTime() -
        new Date(`${aujourdhui}T00:00:00Z`).getTime()) /
        JOUR_MS,
    );
  const jourEtMois = (iso: string) =>
    new Intl.DateTimeFormat(langueDesNombres(locale), {
      day: "2-digit",
      month: "2-digit",
      timeZone: "UTC",
    }).format(new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso));
  // La conformité : les obligations échues des quarante-cinq derniers jours, et leur sort.
  const recentes = (echeances.data ?? []).filter((e) => {
    const d = joursAvant(e.dueDate);
    return d < 0 && d >= -45;
  });
  const etatDeLEcheance = (e: (typeof recentes)[number]): { mot: string; ton: TonDuLivre } =>
    e.status === "fait"
      ? {
          mot: e.depotPieceId ? t("cab.echeances.state.deposee") : t("cab.echeances.state.fait"),
          ton: "ok",
        }
      : e.status === "en_retard"
        ? { mot: t("cab.echeances.state.retard"), ton: "ko" }
        : { mot: t("cab.echeances.state.avenir"), ton: "az" };
  const compteARebours = (iso: string) => {
    const d = joursAvant(iso);
    if (d === 0) return t("cab.echeances.jour");
    return d < 0 ? t("cab.echeances.jplus", { days: -d }) : t("cab.echeances.jmoins", { days: d });
  };
  const questionsOuvertes = (questions.data ?? []).filter((q) => !q.answer).length;
  const valeursDeChange = regleDeChange.data?.valeurs ?? [];
  /** À la place d'une liste d'échéances pas encore lue ; en échec, l'alerte parle seule. */
  const attenteDesEcheances = echeances.isError ? null : (
    <p className="cb-note">{t("common.loading")}</p>
  );

  /*
   * Le dossier selon la maquette du 13/12 (fiche complète) : quatre chiffres, puis trois
   * colonnes — ce que Malica demande et le journal du mandat ; la conformité et les
   * échéances ; la TVA du mois, le change, les retenues, les documents et le briefing.
   * Chaque geste s'ouvre dans une fenêtre.
   */
  const contenuDuDossier = (
    <div className="flex flex-col gap-4">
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
              <bdi dir="ltr">{k.value}</bdi>
            </p>
            <p className="cb-dos-chiffre-ctx">{k.ctx}</p>
          </div>
        ))}
      </div>
      <LectureEnEchec lectures={[...synthese.lectures, queue]} ou={OU} />

      <div className="cb-dos-colonnes">
        {/* ---- ce que Malica demande, et que l'expert peut trancher (11 octobre 2026) */}
        <section className="cb-dos-carte">
          <header className="cb-dos-carte-tete">
            <h2>{t("cab.dos.questions.titre")}</h2>
            {questionsOuvertes > 0 ? (
              <EtatDuLivre ton="am">{String(questionsOuvertes)}</EtatDuLivre>
            ) : null}
          </header>
          <LectureEnEchec lectures={[questions, packQuestions]} ou={OU} />
          {/* Une réponse se range sous le pack du dossier : sans pack, elle ne part pas. */}
          {packQuestions.data === null && questionsOuvertes > 0 ? (
            <p className="cb-note">{t("pack.none")}</p>
          ) : null}
          {!questions.data ? (
            questions.isError ? null : (
              <p className="cb-note">{t("common.loading")}</p>
            )
          ) : questions.data.length === 0 ? (
            <p className="cb-note">{t("cab.dos.questions.vide")}</p>
          ) : (
            <ul className="cb-dos-questions">
              {questions.data.map((q) => (
                <li key={q.id}>
                  <p>
                    {t("cab.dos.questions.ligne", {
                      famille: q.familleCode,
                      periode: q.period,
                      observed: montant(q.observed, locale),
                      baseline: montant(q.baseline, locale),
                    })}
                  </p>
                  {/* Une question tranchée reste là, avec qui a parlé. */}
                  {q.answer ? (
                    <p className="cb-note">
                      {t(
                        q.answeredSide === "cabinet"
                          ? "cab.dos.questions.repondue.cabinet"
                          : "cab.dos.questions.repondue.pme",
                        { reponse: t(`cab.dos.questions.${q.answer}` as MessageKey) },
                      )}
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {(["exceptionnel", "a_verifier"] as const).map((reponse) => (
                        <button
                          key={reponse}
                          type="button"
                          className="cb-puce"
                          disabled={repondreQuestion.isPending || !packQuestions.data}
                          onClick={() => repondreQuestion.mutate({ q, reponse })}
                        >
                          {t(`cab.dos.questions.${reponse}`)}
                        </button>
                      ))}
                    </div>
                  )}
                  {repondreQuestion.isError && repondreQuestion.variables.q.id === q.id ? (
                    <p role="alert" className="cb-fen-alerte">
                      {texteDeLErreur(repondreQuestion.error, OU, t("common.error"))}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          <div className="cb-dos-journal">
            <h3>{t("cab.dos.journal.titre")}</h3>
            <LectureEnEchec lectures={[journal]} ou={OU} />
            {!journal.data ? (
              journal.isError ? null : (
                <p className="cb-note">{t("common.loading")}</p>
              )
            ) : journal.data.length === 0 ? (
              <p className="cb-note">{t("cab.dos.journal.vide")}</p>
            ) : (
              <ol>
                {journal.data.slice(0, 5).map((j) => (
                  <li key={j.id}>
                    <span className="num">{jourEtMois(j.at)}</span>
                    <span>{libelleDeLAction(j.action, t)}</span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </section>

        {/* ---- la conformité, puis les échéances des trente jours */}
        <section className="cb-dos-carte">
          <header className="cb-dos-carte-tete">
            <h2>{t("cab.dos.conformite.titre")}</h2>
          </header>
          <LectureEnEchec lectures={[echeances]} ou={OU} />
          {!echeances.data ? (
            attenteDesEcheances
          ) : recentes.length === 0 ? (
            <p className="cb-note">{t("cab.dos.conformite.vide")}</p>
          ) : (
            <ul className="cb-dos-feux">
              {recentes.map((e) => {
                const etat = etatDeLEcheance(e);
                return (
                  <li key={e.id}>
                    <span className="cb-dos-point" data-ton={etat.ton} aria-hidden />
                    <span>{echeanceEtPeriode(e.label, e.period)}</span>
                    <EtatDuLivre ton={etat.ton}>{etat.mot}</EtatDuLivre>
                  </li>
                );
              })}
            </ul>
          )}
          <h2 className="cb-dos-sous-titre">{t("cab.dos.echeances.titre")}</h2>
          {!echeances.data ? (
            attenteDesEcheances
          ) : proches.length === 0 ? (
            <p className="cb-note">{t("cab.dos.echeances.vide")}</p>
          ) : (
            <ul className="cb-dos-echeances">
              {proches.map((e) => {
                const d = joursAvant(e.dueDate);
                return (
                  <li key={e.id}>
                    <span className="num">{jourEtMois(e.dueDate)}</span>
                    <span>{echeanceEtPeriode(e.label, e.period)}</span>
                    <span className="num" data-ton={d <= 7 ? "am" : undefined}>
                      {compteARebours(e.dueDate)}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <div className="flex min-w-0 flex-col gap-4">
          {/* ---- la TVA, mois par mois : la comptabilité y fixe chaque déclaration */}
          <TvaMoisParMois
            key={periode}
            client={{ id: client.tenantId, nom: client.name }}
            echeances={echeances.data ?? null}
            lectureDesEcheances={echeances}
            declarations={deposees.data ?? null}
            lectureDesDeclarations={deposees}
            periode={periode}
            moisCourant={moisDuCabinet}
            enArchive={enArchive}
            onLignes={synthese.declaration && synthese.pack ? () => setFenetre("tva") : null}
          />

          {/* ---- la règle de change du dossier (R10) */}
          {synthese.pack && !enArchive && (valeursDeChange.length > 0 || regleDeChange.isError) ? (
            <section className="cb-dos-carte">
              <header className="cb-dos-carte-tete">
                <h2>{t("change.regle.titre")}</h2>
              </header>
              <LectureEnEchec lectures={[regleDeChange]} ou={OU} />
              {regleDeChange.data ? (
                <>
                  <p className="cb-note">
                    {valeursDeChange
                      .map((v) => v.options?.find((o) => o.code === v.valeur)?.label ?? v.libelle)
                      .join(" · ")}
                  </p>
                  <button type="button" className="cb-bouton" onClick={() => setFenetre("change")}>
                    {t("cab.dos.change.arreter")}
                  </button>
                </>
              ) : null}
            </section>
          ) : null}

          {/* ---- les factures en devise que la dernière clôture laisse à réévaluer */}
          {enArchive ? null : <PiecesAReevaluer dossierId={client.tenantId} />}

          {/* ---- les retenues à la source du mois */}
          <section className="cb-dos-carte" data-ligne="">
            <span className="min-w-0">
              <h2>{t("cab.dos.retenues.titre")}</h2>
            </span>
            <button
              type="button"
              className="cb-bouton"
              data-petit=""
              onClick={() => setFenetre("retenues")}
            >
              {t("cab.dos.voir")}
            </button>
          </section>

          {/* ---- les documents déposés dans le dossier (lot 5, 13 décembre 2026) */}
          <DocumentsDeposes
            client={{ id: client.tenantId, nom: client.name }}
            echeances={echeances.data ?? []}
            peutDeposer={!enArchive}
          />

          <button
            type="button"
            className="cb-bouton cb-dos-briefing"
            onClick={() => setFenetre("briefing")}
          >
            {t("cab.dos.briefing.titre")}
          </button>
        </div>
      </div>

      {fenetre === "tva" && synthese.declaration && synthese.pack ? (
        <FenetreDuGeste
          large
          titre={t("tva.declaration.titre")}
          lede={t("tva.declaration.aide")}
          onFermer={() => setFenetre(null)}
        >
          {tva ? (
            <ul className="cb-fen-liste">
              {tva.declaration
                .filter((l) => l.sens !== "information")
                .map((l) => (
                  <li key={l.code}>
                    <span>{l.label}</span>
                    <span className="num" dir="ltr">
                      {montant(l.vat, locale)}
                    </span>
                  </li>
                ))}
              {tva.tva_retenue ? (
                <li>
                  <span>{t("tva.retenue.enPlus")}</span>
                  <span className="num">{montant(tva.tva_retenue, locale)}</span>
                </li>
              ) : null}
            </ul>
          ) : null}
          {tva?.declaration.some((l) => l.sens === "information") ? (
            <>
              <p className="cb-fen-note">
                {t("tva.declaration.indications")}. {t("tva.declaration.indications.aide")}
              </p>
              <ul className="cb-fen-liste">
                {tva.declaration
                  .filter((l) => l.sens === "information")
                  .map((l) => (
                    <li key={l.code}>
                      <span>
                        {l.label}
                        {l.a_completer ? (
                          <> · {t("tva.declaration.aCompleter", { count: l.a_completer })}</>
                        ) : null}
                      </span>
                      <span className="num" dir="ltr">
                        {montant(l.base, locale)}
                      </span>
                    </li>
                  ))}
              </ul>
            </>
          ) : null}
          {synthese.declaration.lignes.some((l) => l.incertain) ? (
            <p className="cb-fen-note">{t("tva.declaration.aConfirmer")}</p>
          ) : null}
          {tva && tva.par_defaut.length > 0 ? (
            <p className="cb-fen-note">
              {t("tva.declaration.parDefaut", { count: tva.par_defaut.length })}{" "}
              {t("tva.declaration.parDefaut.aide")}
            </p>
          ) : null}
          {tva && tva.sans_ligne.length > 0 ? (
            <p className="cb-fen-note">
              {t("tva.declaration.sansLigne", { count: tva.sans_ligne.length })}{" "}
              {t("tva.declaration.sansLigne.aide")}
            </p>
          ) : null}
          {enArchive ? null : (
            <ArreterLaDeclaration
              cabinetId={org.id}
              dossierId={clientId}
              packId={synthese.pack.id}
              periode={periode}
              declaration={synthese.declaration}
            />
          )}
        </FenetreDuGeste>
      ) : null}
      {fenetre === "change" && synthese.pack ? (
        <FenetreDuGeste
          large
          titre={t("change.regle.titre")}
          lede={t("change.regle.aide")}
          onFermer={() => setFenetre(null)}
        >
          <ArreterLaRegleDeChange
            cabinetId={org.id}
            dossierId={clientId}
            packId={synthese.pack.id}
            periode={periode}
          />
        </FenetreDuGeste>
      ) : null}
      {fenetre === "retenues" ? (
        <FenetreDuGeste large titre={t("cab.dos.retenues.titre")} onFermer={() => setFenetre(null)}>
          <RetenuesDuMois tenantId={clientId} periode={periode} devise={devise} />
        </FenetreDuGeste>
      ) : null}
      {fenetre === "briefing" ? (
        <FenetreDuGeste titre={t("cab.dos.briefing.titre")} onFermer={() => setFenetre(null)}>
          <LectureEnEchec lectures={[affectations, membres]} ou={OU} />
          {!affectations.data ? (
            affectations.isError ? null : (
              <p className="cb-note">{t("common.loading")}</p>
            )
          ) : affectation?.briefing ? (
            <>
              <p className="cb-fen-note num">
                {t("cab.dos.briefing.pour", {
                  email:
                    (membres.data ?? []).find((m) => m.userId === affectation.collaboratorId)
                      ?.email ?? "—",
                  date: dateLisible(affectation.createdAt),
                })}
              </p>
              <p className="whitespace-pre-line">{affectation.briefing}</p>
            </>
          ) : (
            <p className="cb-note">{t("cab.dos.briefing.vide")}</p>
          )}
        </FenetreDuGeste>
      ) : null}
    </div>
  );

  const repereDuDossier = (() => {
    const depuis = client.mandatDepuis
      ? dateLisible(client.mandatDepuis)
      : t("cab.dos.depuis.inconnu");
    const pack = synthese.pack
      ? `${client.jurisdiction} ${synthese.pack.version}`
      : t("cab.dos.pack.inconnu");
    // Sans clôture connue, la phrase change : « Exercice au clôture
    // non renseignée » ne se disait pas (recette du 11 novembre).
    const suite = synthese.clotureConnue
      ? t("cab.dos.sous", { cloture: dateLisible(synthese.debutExercice), depuis, pack })
      : t("cab.dos.sous.sansCloture", { depuis, pack });
    return `${t("cab.dos.kicker", { date: dateLisible(fin) })} · ${suite}`;
  })();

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
            {/* La maquette garde une seule ligne sous le nom : la date de la synthèse, l'exercice,
                le début du mandat et le pack restent lus en bulle sur l'état du mandat. */}
            <span className="cb-etiq" data-ton={enArchive ? "nu" : "ok"} title={repereDuDossier}>
              {t(etiquetteDuMandat(etatDuClient, enArchive, client.engagementStatus === "propose"))}
            </span>
          </div>
          <p className="cb-dos-sous">
            {client.legalId ? <span className="num">{client.legalId}</span> : null}
            {collaborateur ? <span>{collaborateur}</span> : null}
            {nomDeLOffre ? <span>{nomDeLOffre}</span> : null}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="cb-champ">
            <span className="sr-only">{t("cab.dos.mois")}</span>
            <select value={periode} onChange={(e) => setPeriode(e.target.value)} className="num">
              {moisChoisissables(moisDuCabinet, periode).map((m) => (
                <option key={m} value={m}>
                  {new Intl.DateTimeFormat(langueDesNombres(locale), {
                    month: "long",
                    year: "numeric",
                    timeZone: "UTC",
                  }).format(new Date(`${m}-01T00:00:00Z`))}
                </option>
              ))}
            </select>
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
      {/* Qui suit le dossier, et ce que la personne peut y faire. */}
      <LectureEnEchec lectures={[clients, affectations, membres, acces]} ou={OU} />
      <ContenuDeLaFiche
        courant={onglet}
        aller={setOnglet}
        dossier={contenuDuDossier}
        client={client}
        etat={etatDuClient}
        lectureDeLEtat={etats}
        mandat={mandatDuClient}
        lectureDuMandat={mandats}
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
      {retenues.isPending ? (
        <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
      ) : retenues.isError ? (
        <LectureEnEchec lectures={[retenues]} ou={OU} />
      ) : lignes.length === 0 ? (
        <p className="cb-vide">{t("cab.dos.retenues.vide")}</p>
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
