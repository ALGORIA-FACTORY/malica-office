/**
 * Le calendrier des échéances du cabinet : quelles obligations du pack il suit, par secteur et
 * par exercice, avec quel rappel ; les reports exceptionnels ; et les obligations propres à
 * ses mandats. Le nombre de mandats concernés se compte depuis les fiches. Onglet Calendrier
 * des Réglages (lot 8 de la refonte, 13 décembre 2026).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { Aide } from "@/components/malica/aide";
import { useCabinet } from "@/components/malica/cabinet-context";
import { Fleche } from "@/components/malica/fleche";
import { Interrupteur } from "@/components/malica/interrupteur";
import { EmptyState, SectionTitle } from "@/components/malica/office-ui";
import { useMonAcces } from "@/hooks/use-mon-acces";
import { useI18n, type MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { dateEnChiffres } from "@/lib/lisible";
import { cn } from "@/lib/utils";
import { office } from "@/verticals/malica-office/composition";
import type { ObligationDuCalendrier } from "@malica/socle/ports/repositories";

const OU = "components/malica/calendrier-du-cabinet";
const TOUTES = "*";
const PERIODICITES: Record<string, MessageKey> = {
  mensuelle: "cab.settings.cal.periodicite.mensuelle",
  trimestrielle: "cab.settings.cal.periodicite.trimestrielle",
  annuelle: "cab.settings.cal.periodicite.annuelle",
};
/** Les formes et modes que le référentiel des obligations distingue. */
const VISEES: Record<string, MessageKey> = {
  physique: "cab.settings.cal.vise.physique",
  morale: "cab.settings.cal.vise.morale",
  papier: "cab.settings.cal.vise.papier",
  electronique: "cab.settings.cal.vise.electronique",
};

/** À qui l'obligation s'applique, dans la langue de la personne — ou « tous ». */
function viseeDe(
  o: ObligationDuCalendrier,
  t: (k: MessageKey, v?: Record<string, string | number>) => string,
): string {
  const parts = [o.formeJuridique, o.modeDepot]
    .filter((v): v is string => Boolean(v))
    .map((v) => (VISEES[v] ? t(VISEES[v]!) : v));
  if (o.regime) parts.push(t("cab.settings.cal.vise.regime", { regime: o.regime }));
  return parts.length > 0 ? parts.join(" · ") : t("cab.settings.cal.vise.tous");
}
/**
 * Les rappels que le cabinet peut choisir, en jours avant la date limite.
 * Un choix d'écran, pas un défaut : le défaut vient de la base, et il figure
 * toujours dans la liste parce qu'on y ajoute la valeur réglée.
 */
const RAPPELS = [15, 10, 7, 3];

export function CalendrierDuCabinet() {
  const { t } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();
  const anneeCourante = new Date().getUTCFullYear();
  const exercices = useMemo(
    () => [anneeCourante - 1, anneeCourante, anneeCourante + 1],
    [anneeCourante],
  );
  const [exercice, setExercice] = useState(anneeCourante);
  const [secteur, setSecteur] = useState(TOUTES);
  const [erreur, setErreur] = useState<string | null>(null);

  const secteurs = useQuery({
    queryKey: ["cab-secteurs", org.id],
    queryFn: () => office().parametrage.secteursDuCabinet(org.id),
  });
  const calendrier = useQuery({
    queryKey: ["cab-calendrier", org.id, exercice, secteur],
    queryFn: () => office().parametrage.calendrierCabinet(org.id, exercice, secteur),
  });

  const rafraichir = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["cab-calendrier", org.id] }),
      // Les calendriers des dossiers en dépendent : ils se redérivent.
      qc.invalidateQueries({ queryKey: ["cab-echeances-derivation"] }),
      qc.invalidateQueries({ queryKey: ["cab-echeances"] }),
    ]);

  const regler = useMutation({
    mutationFn: (input: { code: string; active: boolean; rappelJours: number }) =>
      office().parametrage.definirObligation({
        tenantId: org.id,
        code: input.code,
        exercice,
        secteur,
        active: input.active,
        rappelJours: input.rappelJours,
      }),
    onSuccess: async () => {
      setErreur(null);
      await rafraichir();
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  // Qui règle le calendrier : l'expert seul. Les autres le consultent.
  const acces = useMonAcces(org.id);
  const lectureSeule = acces.data?.role !== "expert";

  const rows = calendrier.data ?? [];
  const actives = rows.filter((o) => o.active).length;
  // Une lecture qui échoue se dit ; sinon l'écran ressemblerait à un calendrier vide.
  const echec = calendrier.error ?? secteurs.error ?? null;

  const baseLegale = (o: ObligationDuCalendrier) =>
    o.propre
      ? t("cab.settings.cal.scope.propre")
      : [o.article, o.texteSource].filter(Boolean).join(" · ");
  const jourLimite = (o: ObligationDuCalendrier) =>
    o.echeanceMois
      ? `${String(o.echeanceJour).padStart(2, "0")}/${String(o.echeanceMois).padStart(2, "0")}`
      : String(o.echeanceJour);

  // Les colonnes : l'en-tête au bureau, le nom de chaque valeur sur la carte
  // du téléphone.
  const col = {
    active: t("cab.settings.cal.col.active"),
    obligation: t("cab.settings.cal.col.obligation"),
    legal: t("cab.settings.cal.col.legal"),
    periodicite: t("cab.settings.cal.col.periodicite"),
    jour: t("cab.settings.cal.col.jour"),
    rappel: t("cab.settings.cal.col.rappel"),
    mandats: t("cab.settings.cal.col.mandats"),
  };

  return (
    <div className="space-y-8">
      <p className="max-w-[70ch] text-[13.5px] leading-[1.55] text-text-2">
        {t("cab.settings.cal.lede")}
      </p>
      {lectureSeule && acces.data ? (
        <p className="max-w-[70ch] border-s-2 border-marigold ps-3 text-[12.5px] text-muted-foreground">
          {t("cab.settings.cal.lectureSeule")}
        </p>
      ) : null}

      <div className="flex flex-wrap items-end gap-4">
        <label className="flex flex-col gap-1">
          <span className="text-[9px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            {t("cab.settings.cal.exercice")}
          </span>
          <select
            value={exercice}
            onChange={(e) => setExercice(Number(e.target.value))}
            className="num border border-border bg-card px-2.5 py-1.5 text-[12.5px]"
          >
            {exercices.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[9px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            {t("cab.settings.cal.secteur")}
          </span>
          <select
            value={secteur}
            onChange={(e) => setSecteur(e.target.value)}
            className="border border-border bg-card px-2.5 py-1.5 text-[12.5px]"
          >
            <option value={TOUTES}>{t("cab.settings.cal.general")}</option>
            {(secteurs.data ?? []).map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <p className="text-[12px] text-muted-foreground">
          {secteur === TOUTES
            ? t("cab.settings.cal.lede.general", { exercice })
            : t("cab.settings.cal.lede.secteur", { secteur, exercice })}
        </p>
      </div>

      <section className="space-y-3">
        <SectionTitle
          action={
            <span className="num text-[10.5px] text-muted-foreground">
              {t("cab.settings.cal.resume", {
                count: actives,
                actives,
                total: rows.length,
                exercice,
              })}
            </span>
          }
        >
          {t("cab.settings.cal.titre")}
        </SectionTitle>

        {echec ? (
          <p role="alert" className="text-[12.5px] text-signal-stop">
            {texteDeLErreur(echec, OU, t("common.error"))}
          </p>
        ) : null}
        {erreur ? (
          <p role="alert" className="text-[12.5px] text-signal-stop">
            {erreur}
          </p>
        ) : null}

        {calendrier.isPending ? (
          <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
        ) : rows.length === 0 ? (
          <EmptyState>{t("cab.settings.cal.vide")}</EmptyState>
        ) : (
          <fieldset disabled={lectureSeule} className="contents">
            {/* Au téléphone, une obligation par carte (`cab-table-empile`). */}
            <div className="cab-table-empile overflow-x-auto border border-border bg-card">
              <table className="min-w-full border-collapse text-[12.5px]">
                <caption className="sr-only">{t("cab.settings.cal.titre")}</caption>
                <thead>
                  <tr className="border-b border-foreground">
                    {[
                      col.active,
                      col.obligation,
                      col.legal,
                      col.periodicite,
                      col.jour,
                      col.rappel,
                      col.mandats,
                    ].map((h, i) => (
                      <th
                        key={h}
                        scope="col"
                        className={cn(
                          "px-3 py-2 text-[9.5px] font-semibold uppercase tracking-[0.16em] text-muted-foreground",
                          i >= 4 ? "text-end" : "text-start",
                        )}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((o) => (
                    <tr
                      key={o.code}
                      className={cn(
                        "border-b border-border",
                        o.active ? "" : "text-muted-foreground",
                      )}
                    >
                      <td className="px-3 py-2">
                        <Interrupteur
                          actif={o.active}
                          label={o.libelle}
                          onChange={(v) =>
                            regler.mutate({ code: o.code, active: v, rappelJours: o.rappelJours })
                          }
                        />
                      </td>
                      <td className="px-3 py-2">
                        <span className="block font-medium">{o.libelle}</span>
                        <span
                          className={cn(
                            "block text-[10.5px]",
                            o.propre ? "text-marigold-on-paper" : "text-muted-foreground",
                          )}
                        >
                          {o.propre
                            ? t("cab.settings.cal.scope.propre")
                            : o.secteur === TOUTES
                              ? t("cab.settings.cal.scope.toutes")
                              : t("cab.settings.cal.scope.secteur")}
                        </span>
                        {/* Trois « Déclaration mensuelle TVA » ne se distinguent que
                          par qui elles visent : la forme, le mode de dépôt, le régime. */}
                        {o.propre ? null : (
                          <span className="block text-[10.5px] text-muted-foreground">
                            {viseeDe(o, t)}
                          </span>
                        )}
                      </td>
                      <td data-label={col.legal} className="px-3 py-2" title={o.regle}>
                        <span className="num block text-[11px] text-signal-info">
                          {baseLegale(o)}
                        </span>
                        <span className="block max-w-[34ch] text-[10.5px] leading-[1.35] text-muted-foreground">
                          {o.regle}
                        </span>
                      </td>
                      <td data-label={col.periodicite} className="whitespace-nowrap px-3 py-2">
                        {PERIODICITES[o.periodicite]
                          ? t(PERIODICITES[o.periodicite]!)
                          : o.periodicite}
                      </td>
                      <td
                        data-label={col.jour}
                        className="num whitespace-nowrap px-3 py-2 text-end"
                      >
                        {jourLimite(o)}
                      </td>
                      <td data-label={col.rappel} className="whitespace-nowrap px-3 py-2 text-end">
                        <select
                          value={o.rappelJours}
                          disabled={!o.active}
                          aria-label={col.rappel}
                          onChange={(e) =>
                            regler.mutate({
                              code: o.code,
                              active: o.active,
                              rappelJours: Number(e.target.value),
                            })
                          }
                          className="num border border-border bg-card px-1.5 py-1 text-[11px] disabled:opacity-50"
                        >
                          {[...new Set([...RAPPELS, o.rappelJours])]
                            .sort((a, b) => b - a)
                            .map((j) => (
                              <option key={j} value={j}>
                                {t("cab.settings.cal.rappel.j", { days: j })}
                              </option>
                            ))}
                        </select>
                      </td>
                      <td
                        data-label={col.mandats}
                        className="num whitespace-nowrap px-3 py-2 text-end"
                      >
                        {o.mandats}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </fieldset>
        )}
      </section>

      {/* Le calendrier du cabinet est une décision de l'expert : la base le
          refuse à tout autre rôle (ANO-012), l'écran ne le propose pas. */}
      {lectureSeule ? null : (
        <>
          <ObligationPropre secteur={secteur} onAjoutee={rafraichir} />
          <ReportsExceptionnels obligations={rows} onChange={rafraichir} />
        </>
      )}
    </div>
  );
}

/**
 * Les reports exceptionnels : une prorogation de l'administration, un report
 * accordé pour une période. La date légale ne change pas ; le calendrier des
 * dossiers suit la date reportée, et la date légale reste affichée à côté.
 */
function ReportsExceptionnels({
  obligations,
  onChange,
}: {
  obligations: ObligationDuCalendrier[];
  onChange: () => Promise<unknown>;
}) {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();
  const [code, setCode] = useState("");
  const [periode, setPeriode] = useState("");
  const [date, setDate] = useState("");
  const [motif, setMotif] = useState("");
  const [source, setSource] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  const reports = useQuery({
    queryKey: ["cab-reports", org.id],
    queryFn: () => office().parametrage.reportsDuCabinet(org.id),
  });
  // Une obligation ne paraît qu'une fois, même déclinée par forme ou par mode.
  const choix = useMemo(() => {
    const vus = new Map<string, string>();
    for (const o of obligations) if (!vus.has(o.code)) vus.set(o.code, o.libelle);
    return [...vus.entries()].sort((a, b) => a[1].localeCompare(b[1], locale));
  }, [obligations, locale]);

  const apres = async () => {
    await qc.invalidateQueries({ queryKey: ["cab-reports", org.id] });
    await onChange();
  };
  const poser = useMutation({
    mutationFn: () =>
      office().parametrage.poserReport({
        tenantId: org.id,
        code,
        periode: periode.trim(),
        nouvelleDate: date,
        motif: motif.trim(),
        source: source.trim() || null,
      }),
    onSuccess: async () => {
      setErreur(null);
      setMessage(t("cab.settings.cal.reports.pose"));
      setPeriode("");
      setDate("");
      setMotif("");
      setSource("");
      await apres();
    },
    onError: (e: unknown) => {
      setMessage(null);
      setErreur(texteDeLErreur(e, OU, t("common.error")));
    },
  });
  const retirer = useMutation({
    mutationFn: (id: string) => office().parametrage.retirerReport(org.id, id),
    onSuccess: apres,
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  const pret = code !== "" && periode.trim() !== "" && date !== "" && motif.trim() !== "";
  const champ =
    "border border-border bg-card px-2.5 py-1.5 text-[12.5px] focus:outline-none focus-visible:ring-1 focus-visible:ring-ring";
  const etiquette = "text-[9px] font-semibold uppercase tracking-[0.18em] text-muted-foreground";
  const lignes = reports.data ?? [];

  return (
    <section className="space-y-3">
      <SectionTitle aide={t("cab.settings.cal.reports.lede")}>
        {t("cab.settings.cal.reports.titre")}
      </SectionTitle>

      {reports.isError ? (
        <p role="alert" className="text-[12.5px] text-signal-stop">
          {texteDeLErreur(reports.error, OU, t("common.error"))}
        </p>
      ) : null}
      {lignes.length === 0 ? (
        <EmptyState>{t("cab.settings.cal.reports.vide")}</EmptyState>
      ) : (
        <ul className="divide-y divide-border border border-border bg-card">
          {lignes.map((r) => (
            <li
              key={r.id}
              className="flex flex-wrap items-baseline justify-between gap-3 px-3 py-2.5"
            >
              <div className="min-w-0">
                <p className="text-[13px] font-medium">
                  {r.libelle ?? r.code}{" "}
                  <span className="num text-[11px] font-normal text-muted-foreground">
                    {r.periode} <Fleche /> {dateEnChiffres(r.nouvelleDate, locale)}
                  </span>
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {t(`cab.settings.cal.reports.origine.${r.origine}`)} · {r.motif}
                  {r.source ? ` · ${r.source}` : ""}
                </p>
              </div>
              {r.origine === "report_cabinet" ? (
                <button
                  type="button"
                  disabled={retirer.isPending}
                  onClick={() => retirer.mutate(r.id)}
                  className="border border-border px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] hover:border-foreground disabled:opacity-40"
                >
                  {t("common.retirer")}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <div className="border border-s-2 border-border border-s-marigold bg-card p-4">
        <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-[2fr_1fr_1fr]">
          <label className="flex flex-col gap-1">
            <span className={etiquette}>{t("cab.settings.cal.reports.obligation")}</span>
            <select value={code} onChange={(e) => setCode(e.target.value)} className={champ}>
              <option value="" />
              {choix.map(([c, l]) => (
                <option key={c} value={c}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className={etiquette}>{t("common.periode")}</span>
            <input
              value={periode}
              onChange={(e) => setPeriode(e.target.value)}
              placeholder={t("cab.settings.cal.reports.periode.aide")}
              className={cn(champ, "num")}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className={etiquette}>{t("cab.settings.cal.reports.date")}</span>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className={cn(champ, "num")}
            />
          </label>
          <label className="flex flex-col gap-1 sm:col-span-2 xl:col-span-2">
            <span className={etiquette}>{t("common.motif")}</span>
            <input value={motif} onChange={(e) => setMotif(e.target.value)} className={champ} />
          </label>
          <label className="flex flex-col gap-1">
            <span className={etiquette}>{t("common.source")}</span>
            <input
              value={source}
              onChange={(e) => setSource(e.target.value)}
              placeholder={t("cab.settings.cal.reports.source.aide")}
              className={champ}
            />
          </label>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={!pret || poser.isPending}
            onClick={() => poser.mutate()}
            className="border border-foreground px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.14em] hover:bg-foreground hover:text-background disabled:opacity-40"
          >
            {t("cab.settings.cal.reports.poser")}
          </button>
          {message ? <span className="text-[12.5px] text-signal-ok">{message}</span> : null}
          {erreur ? (
            <span role="alert" className="text-[12.5px] text-signal-stop">
              {erreur}
            </span>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function ObligationPropre({
  secteur,
  onAjoutee,
}: {
  secteur: string;
  onAjoutee: () => Promise<unknown>;
}) {
  const { t } = useI18n();
  const { org } = useCabinet();
  const [libelle, setLibelle] = useState("");
  const [periodicite, setPeriodicite] = useState("mensuelle");
  const [jour, setJour] = useState("");
  const [mois, setMois] = useState("");
  const [regle, setRegle] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  const creer = useMutation({
    mutationFn: () =>
      office().parametrage.creerObligationPropre({
        tenantId: org.id,
        libelle: libelle.trim(),
        periodicite,
        echeanceJour: Number(jour),
        echeanceMois: periodicite === "annuelle" ? Number(mois) : null,
        regle: regle.trim(),
        secteur,
      }),
    onSuccess: async () => {
      setErreur(null);
      setMessage(t("cab.settings.cal.propre.ajoutee"));
      setLibelle("");
      setJour("");
      setMois("");
      setRegle("");
      await onAjoutee();
    },
    onError: (e: unknown) => {
      setMessage(null);
      setErreur(texteDeLErreur(e, OU, t("common.error")));
    },
  });

  const pret =
    libelle.trim() !== "" &&
    regle.trim() !== "" &&
    jour !== "" &&
    (periodicite !== "annuelle" || mois !== "");
  const champ =
    "border border-border bg-card px-2.5 py-1.5 text-[12.5px] focus:outline-none focus-visible:ring-1 focus-visible:ring-ring";

  return (
    <section className="border border-s-2 border-border border-s-marigold bg-card p-4">
      <p className="flex items-center text-[9.5px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
        {t("cab.settings.cal.propre.titre")}
        <Aide
          titre={t("cab.settings.cal.propre.titre")}
          paragraphes={[{ texte: t("cab.settings.cal.propre.lede") }]}
        />
      </p>
      <div className="mt-3 grid gap-2.5 sm:grid-cols-2 xl:grid-cols-[2fr_1fr_1fr_1fr]">
        <label className="flex flex-col gap-1">
          <span className="text-[9px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            {t("cab.settings.cal.propre.libelle")}
          </span>
          <input value={libelle} onChange={(e) => setLibelle(e.target.value)} className={champ} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[9px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            {t("cab.settings.cal.col.periodicite")}
          </span>
          <select
            value={periodicite}
            onChange={(e) => setPeriodicite(e.target.value)}
            className={champ}
          >
            {Object.keys(PERIODICITES).map((p) => (
              <option key={p} value={p}>
                {t(PERIODICITES[p]!)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[9px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            {t("cab.settings.cal.propre.jour")}
          </span>
          <input
            type="number"
            min={1}
            max={28}
            value={jour}
            onChange={(e) => setJour(e.target.value)}
            className={cn(champ, "num")}
          />
        </label>
        {periodicite === "annuelle" ? (
          <label className="flex flex-col gap-1">
            <span className="text-[9px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
              {t("cab.settings.cal.propre.mois")}
            </span>
            <input
              type="number"
              min={1}
              max={12}
              value={mois}
              onChange={(e) => setMois(e.target.value)}
              className={cn(champ, "num")}
            />
          </label>
        ) : null}
        <label className="flex flex-col gap-1 sm:col-span-2 xl:col-span-4">
          <span className="text-[9px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            {t("cab.settings.cal.propre.regle")}
          </span>
          <input value={regle} onChange={(e) => setRegle(e.target.value)} className={champ} />
        </label>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={!pret || creer.isPending}
          onClick={() => creer.mutate()}
          className="border border-foreground px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.14em] hover:bg-foreground hover:text-background disabled:opacity-40"
        >
          {t("cab.settings.cal.propre.ajouter")}
        </button>
        {message ? <span className="text-[12.5px] text-signal-ok">{message}</span> : null}
        {erreur ? (
          <span role="alert" className="text-[12.5px] text-signal-stop">
            {erreur}
          </span>
        ) : null}
      </div>
    </section>
  );
}
