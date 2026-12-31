/**
 * Le conseil — ce que Malica n'ose pas envoyer seule, et le corpus qu'elle cite.
 *
 * ============================================================== POURQUOI
 *
 * Deux registres. « Questions des clients » est la file d'arbitrage : chaque
 * question de conseil qu'un client mandaté a posée, la réponse que Malica
 * propose, ses articles, sa certitude, et son doute — l'expert lève le pouce,
 * écrit la bonne réponse, ou écarte. « Corpus réglementaire » est la même
 * conseillère pour l'expert lui-même : une question libre, une réponse citée,
 * et la veille des éditions du pack.
 *
 * Aucun chiffre n'est calculé ici au-delà d'un compte ou d'un rapport entre
 * deux comptes ; les agrégats viennent de l'API. Le seuil de certitude est un
 * réglage du cabinet, lu et écrit en base — jamais une constante d'écran.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";

import { useCabinet, useMalicaPanel } from "@/components/malica/cabinet-context";
import { Search, ThumbsUp } from "lucide-react";

import { MalicaAvatar, MalicaNote } from "@/components/malica/office-ui";
import {
  QuestionsFermeesAuCabinet,
  QuestionsRestantes,
} from "@/components/malica/questions-a-malica";
import { TexteReplie } from "@/components/malica/texte-replie";
import { CLE_DES_QUESTIONS, useQuestionsAMalica } from "@/hooks/use-questions-a-malica";
import { useI18n, type MessageKey } from "@/i18n";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import { certitudeEnPourcent, messagePourLeClient, nomDeLaSource } from "@malica/socle/conseil";
import { direAuClient } from "@/lib/dire-au-client";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { office } from "@/verticals/malica-office/composition";
import type {
  Arbitrage,
  DecisionArbitrage,
  StatutArbitrage,
} from "@malica/socle/ports/repositories";

export const Route = createFileRoute("/_authenticated/cabinet/conseil")({
  staticData: { titre: "cab.nav.conseil" },
  head: () => ({
    meta: [
      {
        name: "description",
        content:
          "La file d'arbitrage des questions de conseil des clients, et le corpus réglementaire cité par Malica.",
      },
      { property: "og:title", content: "Conseil — Malica Office" },
      {
        property: "og:description",
        content: "Questions des clients à arbitrer, et réponses citées des textes en vigueur.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: CabinetConseil,
});

type Onglet = "questions" | "corpus";
type Filtre = "toutes" | StatutArbitrage;

const FILTRES: Array<{ key: Filtre; cle: MessageKey }> = [
  { key: "toutes", cle: "cab.conseil.filtre.toutes" },
  { key: "en_attente", cle: "cab.conseil.filtre.attente" },
  { key: "approuvee", cle: "cab.conseil.filtre.pouce" },
  { key: "corrigee", cle: "cab.conseil.filtre.corrigees" },
  { key: "repondue", cle: "cab.conseil.filtre.seule" },
  { key: "ecartee", cle: "cab.conseil.filtre.ecartees" },
];

const REGLE: Record<StatutArbitrage, MessageKey | null> = {
  en_attente: null,
  repondue: "cab.conseil.regle.repondue",
  approuvee: "cab.conseil.regle.approuvee",
  corrigee: "cab.conseil.regle.corrigee",
  ecartee: "cab.conseil.regle.ecartee",
};

/** Le statut d'une question, dit sur sa carte de la liste. */
const STATUT_LU: Record<StatutArbitrage, MessageKey> = {
  en_attente: "cab.conseil.statut.en_attente",
  repondue: "cab.conseil.statut.repondue",
  approuvee: "cab.conseil.statut.approuvee",
  corrigee: "cab.conseil.statut.corrigee",
  ecartee: "cab.conseil.statut.ecartee",
};

const TON_DU_STATUT: Record<StatutArbitrage, "am" | "nu" | "ok" | "az" | "ko"> = {
  en_attente: "am",
  repondue: "nu",
  approuvee: "ok",
  corrigee: "az",
  ecartee: "ko",
};

const CANAUX: Record<string, MessageKey> = {
  conversation: "cab.conseil.canal.conversation",
};

const OU = "routes/_authenticated/cabinet.conseil";

const MINUTE_MS = 60_000;
const HEURE_MS = 60 * MINUTE_MS;
const JOUR_MS = 24 * HEURE_MS;

/** « il y a 3 h », « hier » — la durée dans la langue de la personne, jamais un horodatage brut. */
function depuis(iso: string, locale: string, maintenant: number): string {
  const ecart = new Date(iso).getTime() - maintenant;
  const abs = Math.abs(ecart);
  const rtf = new Intl.RelativeTimeFormat(langueDesNombres(locale), { numeric: "auto" });
  if (abs < HEURE_MS) return rtf.format(Math.round(ecart / MINUTE_MS), "minute");
  if (abs < JOUR_MS) return rtf.format(Math.round(ecart / HEURE_MS), "hour");
  return rtf.format(Math.round(ecart / JOUR_MS), "day");
}

/** La même durée, sans le « il y a » : « 3 heures », « 2 jours ». */
function duree(iso: string, locale: string, maintenant: number): string {
  const abs = Math.abs(maintenant - new Date(iso).getTime());
  const unite: Intl.RelativeTimeFormatUnit =
    abs < HEURE_MS ? "minute" : abs < JOUR_MS ? "hour" : "day";
  const n = Math.max(
    1,
    Math.round(abs / (unite === "minute" ? MINUTE_MS : unite === "hour" ? HEURE_MS : JOUR_MS)),
  );
  const uniteNombre = unite === "minute" ? "minute" : unite === "hour" ? "hour" : "day";
  return new Intl.NumberFormat(langueDesNombres(locale), {
    style: "unit",
    unit: uniteNombre,
    unitDisplay: "long",
  }).format(n);
}

function CabinetConseil() {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const [onglet, setOnglet] = useState<Onglet>("questions");
  // Le nombre de l'onglet est celui de la file, la même lecture que ses chiffres.
  const stats = useQuery({
    queryKey: ["cab-conseil-stats", org.id],
    queryFn: () => office().conseil.statistiques(org.id),
  });
  const enAttente = stats.data?.totaux.enAttente ?? 0;

  useMalicaPanel(<MalicaNote>{t("cab.conseil.panel")}</MalicaNote>, [locale]);

  return (
    <div className="cb-page cb-conseil">
      <header className="cb-entete cb-conseil-entete">
        <h1 className="cb-titre">{t("cab.conseil.h1")}</h1>
        <div className="cb-seg" role="group" aria-label={t("cab.conseil.title")}>
          <button
            type="button"
            aria-pressed={onglet === "questions"}
            onClick={() => setOnglet("questions")}
          >
            {t("cab.conseil.tab.questions")}
            {enAttente > 0 ? <span className="num">{enAttente}</span> : null}
          </button>
          <button
            type="button"
            aria-pressed={onglet === "corpus"}
            onClick={() => setOnglet("corpus")}
          >
            {t("cab.conseil.tab.corpus")}
          </button>
        </div>
      </header>

      {onglet === "questions" ? <QuestionsDesClients /> : <CorpusReglementaire />}
    </div>
  );
}

/* ================================================== questions des clients */

function QuestionsDesClients() {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();
  const [filtre, setFiltre] = useState<Filtre>("en_attente");
  const [enEdition, setEnEdition] = useState<string | null>(null);
  const [texte, setTexte] = useState("");
  const [article, setArticle] = useState("");
  const [erreur, setErreur] = useState<string | null>(null);
  const maintenant = Date.now();

  const file = useQuery({
    queryKey: ["cab-conseil-file", org.id],
    queryFn: () => office().conseil.file(org.id),
  });
  const stats = useQuery({
    queryKey: ["cab-conseil-stats", org.id],
    queryFn: () => office().conseil.statistiques(org.id),
  });
  const reglages = useQuery({
    queryKey: ["cab-reglages", org.id],
    queryFn: () => office().parametrage.reglagesCabinet(org.id),
  });
  const codes = useMemo(
    () => [...new Set((file.data ?? []).flatMap((a) => a.sources.map((s) => s.corpus)))].sort(),
    [file.data],
  );
  const noms = useQuery({
    queryKey: ["corpus-noms", codes],
    queryFn: () => office().conseil.nomsDesCorpus(codes),
    enabled: codes.length > 0,
  });
  const nomsConnus = useMemo(() => noms.data ?? {}, [noms.data]);

  const rafraichir = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["cab-conseil-file", org.id] }),
      qc.invalidateQueries({ queryKey: ["cab-conseil-stats", org.id] }),
    ]);

  const decider = useMutation({
    mutationFn: async (input: {
      arbitrage: Arbitrage;
      decision: DecisionArbitrage;
      reponse?: string | null;
      article?: string | null;
    }) => {
      const dire = await direAuClient(input.arbitrage.langue);
      return office().conseil.decider(
        input.arbitrage.id,
        input.decision,
        input.reponse ?? null,
        input.article ?? null,
        messagePourLeClient(
          input.arbitrage,
          input.decision,
          input.reponse ?? null,
          input.article ?? null,
          nomsConnus,
          dire,
        ),
      );
    },
    onSuccess: async () => {
      setErreur(null);
      setEnEdition(null);
      setTexte("");
      setArticle("");
      await rafraichir();
    },
    // Un second onglet qui décide le même arbitrage reçoit une clé de refus
    // (`refus.arbitrage.deja_decide`) : `texteDeLErreur` la dit dans la langue
    // de la personne, comme tout refus de la base.
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  const seuil = reglages.data?.seuilCertitudeConseil ?? null;
  const tous = useMemo(() => file.data ?? [], [file.data]);
  const visibles = filtre === "toutes" ? tous : tous.filter((a) => a.statut === filtre);
  // Deux volets, comme la maquette : la liste à gauche, la question choisie à droite.
  const [choisie, setChoisie] = useState<string | null>(null);
  const courante = visibles.find((a) => a.id === choisie) ?? visibles[0] ?? null;
  const compte = (f: Filtre) =>
    f === "toutes" ? tous.length : tous.filter((a) => a.statut === f).length;

  const totaux = stats.data?.totaux;
  const arbitrees = (totaux?.approuvees ?? 0) + (totaux?.corrigees ?? 0);
  const justesse = arbitrees > 0 ? Math.round(((totaux?.approuvees ?? 0) / arbitrees) * 100) : null;

  const dateCourte = (iso: string) =>
    new Intl.DateTimeFormat(langueDesNombres(locale), {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    }).format(new Date(iso));

  const commencerCorrection = (a: Arbitrage) => {
    setEnEdition(a.id);
    setTexte(a.reponseProposee);
    setArticle("");
  };

  if (file.isPending || stats.isPending || reglages.isPending) {
    return <p className="cb-note">{t("common.loading")}</p>;
  }
  // Une lecture qui échoue se dit : une file vide et une file illisible ne
  // sont pas la même chose, et l'expert doit savoir laquelle il a sous les yeux.
  const panne = file.error ?? stats.error ?? reglages.error;
  if (panne) {
    return (
      <p role="alert" className="cb-fen-alerte">
        {texteDeLErreur(panne, OU, t("common.error"))}
      </p>
    );
  }

  const chiffres: Array<{
    cle: string;
    libelle: string;
    valeur: string;
    aide: string;
    ton?: string;
  }> = [
    {
      cle: "attente",
      libelle: t("cab.conseil.kpi.attente"),
      valeur: String(totaux?.enAttente ?? 0),
      aide: totaux?.plusAncienneEnAttente
        ? t("cab.conseil.kpi.attente.ctx", {
            duree: duree(totaux.plusAncienneEnAttente, locale, maintenant),
          })
        : t("cab.conseil.kpi.attente.vide"),
      ton: "am",
    },
    {
      cle: "pouce",
      libelle: t("cab.conseil.kpi.pouce"),
      valeur: String(totaux?.approuvees ?? 0),
      aide: t("cab.conseil.kpi.pouce.ctx"),
      ton: "ok",
    },
    {
      cle: "corrigees",
      libelle: t("cab.conseil.kpi.corrigees"),
      valeur: String(totaux?.corrigees ?? 0),
      aide: t("cab.conseil.kpi.corrigees.ctx"),
      ton: "az",
    },
    {
      cle: "justesse",
      libelle: t("cab.conseil.kpi.justesse"),
      valeur: justesse === null ? "—" : `${justesse} %`,
      aide:
        justesse === null
          ? t("cab.conseil.kpi.justesse.sans")
          : t("cab.conseil.kpi.justesse.ctx", { count: arbitrees }),
    },
  ];

  return (
    <>
      <div className="cb-kpis">
        {chiffres.map((k) => (
          <div key={k.cle} className="cb-carte cb-kpi" data-ligne="" title={k.aide}>
            <p>{k.libelle}</p>
            <strong data-ton={k.ton}>{k.valeur}</strong>
          </div>
        ))}
      </div>

      <div className="cb-conseil-filtres">
        {FILTRES.map((f) => (
          <button
            key={f.key}
            type="button"
            className="cb-puce"
            onClick={() => setFiltre(f.key)}
            aria-pressed={filtre === f.key}
          >
            {t(f.cle)}
            <span className="num">{compte(f.key)}</span>
          </button>
        ))}
        <SeuilDeCertitude />
      </div>

      {erreur ? (
        <p role="alert" className="cb-fen-alerte">
          {erreur}
        </p>
      ) : null}

      <div className="cb-conseil-volets">
        <ul className="cb-conseil-liste" aria-label={t("cab.conseil.file.titre")}>
          {visibles.length === 0 ? (
            <li className="cb-conseil-vide">{t("cab.conseil.file.vide")}</li>
          ) : (
            visibles.map((q) => (
              <li key={q.id}>
                <button
                  type="button"
                  className="cb-conseil-carte"
                  aria-pressed={q.id === courante?.id}
                  onClick={() => setChoisie(q.id)}
                >
                  <span className="cb-conseil-carte-tete">
                    <span className="min-w-0 truncate">
                      {q.client ?? "—"} · {depuis(q.createdAt, locale, maintenant)}
                    </span>
                    <span className="cb-etiq" data-ton={TON_DU_STATUT[q.statut]}>
                      {t(STATUT_LU[q.statut])}
                    </span>
                  </span>
                  <span className="cb-conseil-carte-question" dir="auto">
                    {q.question}
                  </span>
                </button>
              </li>
            ))
          )}
        </ul>
        {courante
          ? (() => {
              const a = courante;
              const pct = certitudeEnPourcent(a.certitude);
              const auDessus = seuil !== null && a.certitude >= seuil;
              const attend = a.statut === "en_attente";
              const regle = REGLE[a.statut];
              const edite = enEdition === a.id;
              return (
                <section key={a.id} className="cb-conseil-detail" aria-label={a.question}>
                  <div className="cb-conseil-detail-tete">
                    <span>
                      <Link to="/cabinet/dossier/$clientId" params={{ clientId: a.tenantId }}>
                        {a.client ?? "—"}
                      </Link>
                      {" · "}
                      <span>{a.demandeur ?? t("cab.conseil.demandeur.inconnu")}</span>
                      {" · "}
                      <span title={dateCourte(a.createdAt)}>
                        {depuis(a.createdAt, locale, maintenant)}
                      </span>
                    </span>
                    <h2 dir="auto">{a.question}</h2>
                    <small>{CANAUX[a.canal] ? t(CANAUX[a.canal]!) : a.canal}</small>
                  </div>

                  <div className="cb-conseil-proposition">
                    <div className="cb-conseil-proposition-tete">
                      <MalicaAvatar size={36} alt={t("brand.name")} rond />
                      <b>{t("cab.conseil.reponse.proposee")}</b>
                      <span className="cb-conseil-certitude">
                        {t("cab.conseil.certitude.libelle")}
                        <span aria-hidden className="cb-conseil-jauge">
                          <span data-ton={auDessus ? "ok" : "am"} style={{ width: `${pct}%` }} />
                        </span>
                        <span className="num">{pct} %</span>
                      </span>
                    </div>
                    <TexteReplie texte={a.reponseProposee} className="cb-conseil-reponse" />
                    <ul className="cb-conseil-sources">
                      {a.sources.length === 0 ? (
                        <li>{t("cab.conseil.sources.aucune")}</li>
                      ) : (
                        a.sources.map((s) => (
                          <li key={`${s.corpus}-${s.numero}`} title={s.validFrom ?? undefined}>
                            {nomDeLaSource(s, nomsConnus, locale, (_l, cle, vars) => t(cle, vars))}
                          </li>
                        ))
                      )}
                    </ul>
                    <p className="cb-conseil-doute" data-ton={auDessus ? "ok" : "am"}>
                      <b>
                        {a.statut === "repondue"
                          ? t("cab.conseil.doute.seule")
                          : t("cab.conseil.doute.titre")}
                      </b>
                      {a.doute ??
                        (a.statut === "repondue"
                          ? t("cab.conseil.doute.auDessus")
                          : t("cab.conseil.doute.absent"))}
                    </p>
                  </div>

                  {edite ? (
                    <div className="cb-conseil-correction">
                      <label className="cb-champ-bloc">
                        <span className="cb-surtitre">{t("cab.conseil.correction.titre")}</span>
                        <textarea
                          rows={5}
                          className="cb-champ"
                          value={texte}
                          onChange={(e) => setTexte(e.target.value)}
                          placeholder={t("cab.conseil.correction.placeholder")}
                        />
                      </label>
                      <label className="cb-champ-bloc">
                        <span className="cb-surtitre">{t("cab.conseil.correction.article")}</span>
                        <input
                          className="cb-champ num"
                          value={article}
                          onChange={(e) => setArticle(e.target.value)}
                          placeholder={t("cab.conseil.correction.article.placeholder")}
                        />
                      </label>
                      <div className="cb-conseil-gestes" data-fin="">
                        <button
                          type="button"
                          className="cb-bouton"
                          onClick={() => setEnEdition(null)}
                        >
                          {t("common.cancel")}
                        </button>
                        <button
                          type="button"
                          className="cb-bouton"
                          data-plein=""
                          disabled={decider.isPending || texte.trim() === ""}
                          onClick={() =>
                            decider.mutate({
                              arbitrage: a,
                              decision: "corrigee",
                              reponse: texte.trim(),
                              article: article.trim() || null,
                            })
                          }
                        >
                          {t("cab.conseil.correction.envoyer")}
                        </button>
                      </div>
                    </div>
                  ) : attend || a.statut === "repondue" ? (
                    <div className="cb-conseil-gestes">
                      <button
                        type="button"
                        className="cb-bouton"
                        data-plein=""
                        disabled={decider.isPending}
                        onClick={() => decider.mutate({ arbitrage: a, decision: "approuvee" })}
                      >
                        <ThumbsUp size={16} aria-hidden />
                        {attend ? t("cab.conseil.approuver") : t("cab.conseil.approuver.apres")}
                      </button>
                      <button
                        type="button"
                        className="cb-bouton"
                        disabled={decider.isPending}
                        onClick={() => commencerCorrection(a)}
                      >
                        {t("cab.conseil.corriger")}
                      </button>
                      {attend ? (
                        <button
                          type="button"
                          className="cb-bouton"
                          data-refus=""
                          disabled={decider.isPending}
                          onClick={() => decider.mutate({ arbitrage: a, decision: "ecartee" })}
                        >
                          {t("cab.conseil.ecarter")}
                        </button>
                      ) : null}
                    </div>
                  ) : null}

                  {regle && !edite ? (
                    <div
                      role="status"
                      className="cb-conseil-fait"
                      data-ton={TON_DU_STATUT[a.statut]}
                    >
                      <span>
                        {t(regle)}
                        {a.decideLe ? (
                          <span className="num">
                            {" "}
                            {t("cab.conseil.regle.le", { date: dateCourte(a.decideLe) })}
                          </span>
                        ) : null}
                      </span>
                      {a.statut === "corrigee" && a.reponseCabinet ? (
                        <p>
                          {a.reponseCabinet}
                          {a.articleCabinet ? (
                            <small className="num">{a.articleCabinet}</small>
                          ) : null}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </section>
              );
            })()
          : null}
      </div>
    </>
  );
}

/**
 * « Malica répond seule au-dessus de − 90 % + » (maquette 1b). Les crans
 * prévisualisent ; « Enregistrer le seuil » n'apparaît qu'une fois le seuil changé,
 * et lui seul écrit (recette du 7 décembre 2026 : une écriture, pas une par cran).
 */
function SeuilDeCertitude() {
  const { t } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();
  const reglages = useQuery({
    queryKey: ["cab-reglages", org.id],
    queryFn: () => office().parametrage.reglagesCabinet(org.id),
  });
  const [pct, setPct] = useState<number | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const enregistre = reglages.data
    ? certitudeEnPourcent(reglages.data.seuilCertitudeConseil)
    : null;
  const valeur = pct ?? enregistre;

  const enregistrer = useMutation({
    mutationFn: (v: number) => {
      const r = reglages.data;
      if (!r) throw new Error("reglages.illisibles");
      return office().parametrage.definirReglagesCabinet({
        tenantId: org.id,
        seuilConfianceLot: r.seuilConfianceLot,
        seuilConfianceRevue: r.seuilConfianceRevue,
        doubleValidationAuDela: r.doubleValidationAuDela,
        propositionsProactives: r.propositionsProactives,
        capaciteDossiers: r.capaciteDossiers,
        ton: r.ton,
        seuilCertitudeConseil: v / 100,
      });
    },
    onSuccess: async () => {
      setErreur(null);
      await qc.invalidateQueries({ queryKey: ["cab-reglages", org.id] });
      setPct(null);
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });
  const change = pct !== null && pct !== enregistre;

  const pas = (d: number) => {
    if (valeur === null) return;
    setPct(Math.min(100, Math.max(0, valeur + d)));
  };

  return (
    <span className="cb-conseil-seuil">
      {t("cab.conseil.seuil.libelle")}
      <span className="cb-conseil-crans">
        <button
          type="button"
          aria-label={t("cab.conseil.seuil.moins")}
          disabled={valeur === null || valeur <= 0}
          onClick={() => pas(-5)}
        >
          −
        </button>
        <span className="num" aria-live="polite">
          {valeur === null ? "—" : `${valeur} %`}
        </span>
        <button
          type="button"
          aria-label={t("cab.conseil.seuil.plus")}
          disabled={valeur === null || valeur >= 100}
          onClick={() => pas(5)}
        >
          +
        </button>
      </span>
      {change ? (
        <button
          type="button"
          className="cb-bouton"
          data-plein=""
          data-petit=""
          disabled={enregistrer.isPending}
          onClick={() => enregistrer.mutate(pct)}
        >
          {t("cab.conseil.seuil.enregistrer")}
        </button>
      ) : null}
      {erreur ? (
        <span role="alert" className="cb-conseil-seuil-erreur">
          {erreur}
        </span>
      ) : null}
    </span>
  );
}

/* ================================================== corpus réglementaire */

function CorpusReglementaire() {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const [question, setQuestion] = useState("");
  const [copie, setCopie] = useState(false);
  const { solde, epuisees } = useQuestionsAMalica(org.id);
  const qc = useQueryClient();
  const maintenant = Date.now();

  const reponse = useMutation({
    mutationFn: (q: string) =>
      office().malica.repondreAuCabinet({ tenantId: org.id, question: q, locale }),
    onMutate: () => setCopie(false),
    onSettled: () => qc.invalidateQueries({ queryKey: CLE_DES_QUESTIONS }),
  });
  const fermee = epuisees && !reponse.isPending;
  const veille = useQuery({
    queryKey: ["cab-conseil-veille", org.jurisdiction],
    queryFn: () => office().conseil.veille(org.jurisdiction),
  });

  const dateLongue = (iso: string) =>
    new Intl.DateTimeFormat(langueDesNombres(locale), {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${iso}T00:00:00Z`));

  const version = (s: { validFrom: string | null; validTo: string | null }) =>
    s.validFrom
      ? s.validTo
        ? t("cab.conseil.corpus.version.entre", {
            debut: dateLongue(s.validFrom),
            fin: dateLongue(s.validTo),
          })
        : t("cab.conseil.corpus.version.depuis", { date: dateLongue(s.validFrom) })
      : t("cab.conseil.corpus.version.inconnue");

  const demander = () => {
    const q = question.trim();
    if (q.length < 3 || reponse.isPending) return;
    reponse.mutate(q);
  };

  const r = reponse.data;

  return (
    <div className="cb-conseil-corpus">
      <section className="cb-conseil-corpus-question">
        {fermee && solde ? (
          <p role="status" className="cb-note">
            <QuestionsFermeesAuCabinet solde={solde} suite={t("cab.conseil.corpus.fermees")} />
          </p>
        ) : (
          <>
            {solde ? (
              <p role="status" className="cb-note">
                <QuestionsRestantes solde={solde} />.
              </p>
            ) : null}
            <form
              className="cb-conseil-recherche"
              onSubmit={(e) => {
                e.preventDefault();
                demander();
              }}
            >
              <Search size={17} aria-hidden />
              <input
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder={t("cab.conseil.corpus.placeholder")}
                aria-label={t("cab.conseil.corpus.placeholder")}
              />
              <button
                type="submit"
                className="cb-bouton"
                data-plein=""
                data-petit=""
                disabled={reponse.isPending || question.trim().length < 3}
              >
                {t("cab.conseil.corpus.demander")}
              </button>
            </form>
          </>
        )}

        {reponse.isPending ? (
          <p role="status" className="cb-note">
            {t("cab.conseil.corpus.attente")}
          </p>
        ) : reponse.isError ? (
          <p role="alert" className="cb-fen-alerte">
            {texteDeLErreur(reponse.error, OU, t("malica.chat.error"))}
          </p>
        ) : r ? (
          <>
            <div className="cb-conseil-proposition">
              <div className="cb-conseil-proposition-tete">
                <b>{t("cab.conseil.corpus.reponse")}</b>
                {r.sources.length > 0 ? (
                  <span className="cb-conseil-certitude">
                    {t("cab.conseil.certitude.libelle")}
                    <span className="num">{certitudeEnPourcent(r.certitude)} %</span>
                  </span>
                ) : null}
              </div>
              <p className="cb-conseil-reponse">{r.reponse}</p>
              {r.doute ? (
                <p className="cb-conseil-doute" data-ton="am">
                  {r.doute}
                </p>
              ) : null}
              {r.sources.length === 0 ? (
                <ul className="cb-conseil-sources">
                  <li>{t("cab.conseil.corpus.sansSource")}</li>
                </ul>
              ) : (
                <ul className="cb-conseil-articles">
                  {r.sources.map((s) => (
                    <li key={`${s.corpus}-${s.numero}`}>
                      <span>
                        <b>{s.nom ?? s.corpus}</b>
                        {s.nature ? <small>{s.nature}</small> : null}
                        <span className="num">
                          {t("cab.conseil.corpus.article", { numero: s.numero })}
                        </span>
                      </span>
                      <span className="num">{version(s)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {r.signale.length > 0 ? (
                <ul className="cb-conseil-signale">
                  {r.signale.map((d, k) => (
                    <li key={k}>{d}</li>
                  ))}
                </ul>
              ) : null}
            </div>
            <div className="cb-conseil-gestes">
              <button
                type="button"
                className="cb-bouton"
                onClick={() => {
                  void navigator.clipboard.writeText(r.reponse).then(() => setCopie(true));
                }}
              >
                {copie ? t("cab.conseil.corpus.copiee") : t("cab.conseil.corpus.copier")}
              </button>
            </div>
          </>
        ) : fermee ? null : (
          <p className="cb-note">{t("cab.conseil.corpus.vide")}</p>
        )}
      </section>

      <section className="cb-conseil-veille" aria-label={t("cab.conseil.veille.titre")}>
        <span className="cb-surtitre">{t("cab.conseil.veille.titre")}</span>
        {veille.isPending ? (
          <p className="cb-note">{t("common.loading")}</p>
        ) : veille.isError ? (
          <p role="alert" className="cb-fen-alerte">
            {texteDeLErreur(veille.error, OU, t("common.error"))}
          </p>
        ) : (veille.data ?? []).length === 0 ? (
          <p className="cb-note">{t("cab.conseil.veille.vide")}</p>
        ) : (
          <ul>
            {(veille.data ?? []).map((e) => {
              const aVenir = new Date(`${e.validFrom}T00:00:00Z`).getTime() > maintenant;
              return (
                <li key={`${e.corpus}-${e.validFrom}`}>
                  <span>
                    <b>
                      {t("cab.conseil.veille.edition", {
                        corpus: e.nom ?? e.corpus,
                        count: e.articles,
                      })}
                    </b>
                    <span className="cb-etiq" data-ton={aVenir ? "am" : "ok"}>
                      {aVenir
                        ? t("cab.conseil.veille.etat.avenir")
                        : t("cab.conseil.veille.etat.envigueur")}
                    </span>
                  </span>
                  <small className="num">
                    {aVenir
                      ? t("cab.conseil.veille.note.avenir", { date: dateLongue(e.validFrom) })
                      : t("cab.conseil.veille.note.envigueur", { date: dateLongue(e.validFrom) })}
                    {e.modifiePar
                      ? ` ${t("cab.conseil.veille.note.modifie", { texte: e.modifiePar })}`
                      : e.jort
                        ? ` ${t("cab.conseil.veille.note.jort", { jort: e.jort })}`
                        : ""}
                  </small>
                </li>
              );
            })}
          </ul>
        )}
        <p className="cb-note">{t("cab.conseil.refus.texte")}</p>
      </section>
    </div>
  );
}
