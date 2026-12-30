/**
 * Le calendrier des échéances du cabinet : quelles obligations du pack il suit, par secteur et
 * par exercice, avec quel rappel ; les reports exceptionnels ; et les obligations propres à
 * ses mandats. Le nombre de mandats concernés se compte depuis les fiches. Onglet Calendrier
 * des Réglages (lot 8 de la refonte, 13 décembre 2026).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useId, useMemo, useState } from "react";

import { useCabinet } from "@/components/malica/cabinet-context";
import { EnteteDesReglages } from "@/components/malica/entete-des-reglages";
import { FenetreDuGeste } from "@/components/malica/fenetre-du-geste";
import { Fleche } from "@/components/malica/fleche";
import { Interrupteur } from "@/components/malica/interrupteur";
import { ListeDeReglages } from "@/components/malica/liste-de-reglages";
import { useMonAcces } from "@/hooks/use-mon-acces";
import { useI18n, type MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { libelleDuRegime } from "@/lib/libelle-du-regime";
import { dateEnChiffres, montant, montantEtDevise } from "@/lib/lisible";
import { laMoletteDefile } from "@/lib/utils";
import { office } from "@/verticals/malica-office/composition";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import type { ManqueDeLaFiche, ObligationDuCalendrier } from "@malica/socle/ports/repositories";

const OU = "components/malica/calendrier-du-cabinet";
const TOUTES = "*";
const PERIODICITES: Record<string, MessageKey> = {
  mensuelle: "cab.settings.cal.periodicite.mensuelle",
  trimestrielle: "cab.settings.cal.periodicite.trimestrielle",
  annuelle: "cab.settings.cal.periodicite.annuelle",
  acomptes: "cab.settings.cal.periodicite.acomptes",
  tranches: "cab.settings.cal.periodicite.tranches",
};
/** Celles qu'une échéance propre à la comptabilité peut prendre. */
const PERIODICITES_PROPRES = ["mensuelle", "trimestrielle", "annuelle"];
/** Le champ de la fiche qui manque, sous le nom que la fiche lui donne. */
const MANQUES: Record<ManqueDeLaFiche, MessageKey> = {
  forme: "fiche.champ.forme",
  mode: "fiche.champ.mode",
  regime: "fiche.champ.imposition",
  categorie: "fiche.champ.categorie",
  imposition: "fiche.champ.impositionSociete",
  societe: "fiche.champ.societe",
  commissaire: "fiche.champ.commissaire",
  prixDeTransfert: "fiche.champ.prixDeTransfert",
  optionForfait: "fiche.champ.optionForfait",
  cloture: "fiche.champ.cloture",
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
  if (o.regime)
    parts.push(libelleDuRegime({ axe: "imposition", code: o.regime, libelle: o.regime }, t));
  return parts.length > 0 ? parts.join(" · ") : t("cab.settings.cal.vise.tous");
}
/**
 * Les rappels que le cabinet peut choisir, en jours avant la date limite.
 * Un choix d'écran, pas un défaut : le défaut vient de la base, et il figure
 * toujours dans la liste parce qu'on y ajoute la valeur réglée.
 */
const RAPPELS = [15, 10, 7, 3];

export function CalendrierDuCabinet() {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();
  const anneeCourante = new Date().getFullYear();
  const exercices = useMemo(
    () => [anneeCourante - 1, anneeCourante, anneeCourante + 1],
    [anneeCourante],
  );
  const [exercice, setExercice] = useState(anneeCourante);
  const [secteur, setSecteur] = useState(TOUTES);
  const [erreur, setErreur] = useState<string | null>(null);
  // La fenêtre ouverte : une obligation, l'ajout d'une obligation propre, ou les reports.
  const [volet, setVolet] = useState<"ajouter" | "reports" | { code: string } | null>(null);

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
  // Aucune fiche ne dit encore si elle s'applique : elle n'est pas active, elle reste à préciser.
  const aPreciser = (o: ObligationDuCalendrier) => o.active && o.mandats === 0 && o.aPreciser > 0;
  const actives = rows.filter((o) => o.active && !aPreciser(o)).length;
  // Une lecture qui échoue se dit ; sinon l'écran ressemblerait à un calendrier vide.
  const echec = calendrier.error ?? secteurs.error ?? null;

  const baseLegale = (o: ObligationDuCalendrier) =>
    o.propre
      ? t("cab.settings.cal.scope.propre")
      : [o.article, o.texteSource].filter(Boolean).join(" · ");
  const nomDuMois = new Intl.DateTimeFormat(langueDesNombres(locale), {
    month: "long",
    timeZone: "UTC",
  });
  const liste = new Intl.ListFormat(locale, { type: "conjunction" });
  /** Le jour, puis le ou les mois : civils, ou comptés depuis la clôture de chaque dossier. */
  const jourLimite = (o: ObligationDuCalendrier) => {
    const jour = o.echeanceJour >= 31 ? t("cab.settings.cal.jour.dernier") : String(o.echeanceJour);
    if (o.echeanceMois)
      return `${jour} ${liste.format(
        o.echeanceMois.map((m) => nomDuMois.format(new Date(Date.UTC(2000, m - 1, 1)))),
      )}`;
    if (o.moisApresCloture)
      return t("cab.settings.cal.jour.apresCloture", {
        jour,
        mois: liste.format(o.moisApresCloture.map(String)),
      });
    return jour;
  };
  const manques = (o: ObligationDuCalendrier) => liste.format(o.manque.map((m) => t(MANQUES[m])));

  const ouverte =
    volet && typeof volet === "object" ? (rows.find((o) => o.code === volet.code) ?? null) : null;
  const fermer = () => {
    setVolet(null);
    setErreur(null);
  };

  return (
    <>
      <EnteteDesReglages
        gestes={
          lectureSeule ? undefined : (
            <>
              <button type="button" className="cb-bouton" onClick={() => setVolet("reports")}>
                {t("cab.settings.cal.reports.titre")}
              </button>
              <button
                type="button"
                className="cb-bouton"
                data-plein=""
                onClick={() => setVolet("ajouter")}
              >
                <Plus className="h-4 w-4" aria-hidden />
                {t("cab.settings.cal.ajouter")}
              </button>
            </>
          )
        }
      />
      <p className="cb-note">{t("cab.settings.cal.lede")}</p>
      {lectureSeule && acces.data ? (
        <p className="cb-note" data-ton="am">
          {t("cab.settings.cal.lectureSeule")}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <label className="cb-champ">
          <span className="sr-only">{t("cab.settings.cal.exercice")}</span>
          <select
            value={exercice}
            onChange={(e) => setExercice(Number(e.target.value))}
            className="num"
          >
            {exercices.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </label>
        <label className="cb-champ">
          <span className="sr-only">{t("cab.settings.cal.secteur")}</span>
          <select value={secteur} onChange={(e) => setSecteur(e.target.value)}>
            <option value={TOUTES}>{t("cab.settings.cal.general")}</option>
            {(secteurs.data ?? []).map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </select>
        </label>
        <span className="cb-note num">
          {t("cab.settings.cal.resume", {
            count: actives,
            actives,
            total: rows.length,
            exercice,
          })}
        </span>
      </div>

      {echec ? (
        <p role="alert" className="text-[12.5px] text-signal-stop">
          {texteDeLErreur(echec, OU, t("common.error"))}
        </p>
      ) : null}

      {calendrier.isPending ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t("common.loading")}
        </p>
      ) : rows.length === 0 ? (
        <p className="cb-vide">{t("cab.settings.cal.vide")}</p>
      ) : (
        <ListeDeReglages
          legende={t("cab.settings.cal.titre")}
          lignes={rows.map((o) => ({
            cle: o.code,
            titre: o.libelle,
            precision: [
              PERIODICITES[o.periodicite] ? t(PERIODICITES[o.periodicite]!) : o.periodicite,
              `${t("cab.settings.cal.col.jour")} ${jourLimite(o)}`,
              o.propre ? null : viseeDe(o, t),
              o.active ? null : t("cab.settings.cal.inactive"),
              aPreciser(o) ? manques(o) : null,
            ]
              .filter(Boolean)
              .join(" · "),
            etat: aPreciser(o)
              ? { texte: t("cab.settings.cal.aPreciser"), ton: "am" }
              : o.propre
                ? { texte: t("cab.settings.cal.origine.propre"), ton: "az" }
                : { texte: t("cab.settings.cal.origine.pack") },
            geste: {
              texte: t(lectureSeule ? "cab.settings.cal.voir" : "relation.modifier"),
              nom: `${t(lectureSeule ? "cab.settings.cal.voir" : "relation.modifier")} · ${o.libelle}`,
              onClick: () => setVolet({ code: o.code }),
            },
          }))}
        />
      )}

      {ouverte ? (
        <FenetreDuGeste titre={ouverte.libelle} lede={ouverte.regle} onFermer={fermer}>
          <ul className="cb-fen-liste">
            <li>
              <span>{t("cab.settings.cal.col.legal")}</span>
              <span className="num">{baseLegale(ouverte)}</span>
            </li>
            <li>
              <span>{t("cab.settings.cal.col.periodicite")}</span>
              <span>
                {PERIODICITES[ouverte.periodicite]
                  ? t(PERIODICITES[ouverte.periodicite]!)
                  : ouverte.periodicite}
              </span>
            </li>
            <li>
              <span>{t("cab.settings.cal.col.jour")}</span>
              <span className="num">{jourLimite(ouverte)}</span>
            </li>
            <li>
              <span>{t("cab.settings.cal.col.mandats")}</span>
              <span className="num">{ouverte.mandats}</span>
            </li>
            {ouverte.seuil ? (
              <li>
                <span>{t("cab.settings.cal.col.seuil")}</span>
                <span className="num">
                  {montantEtDevise(montant(ouverte.seuil, locale), org.currency)}
                </span>
              </li>
            ) : null}
            {ouverte.aPreciser > 0 ? (
              <li>
                <span>{t("cab.settings.cal.aPreciser")}</span>
                <span>
                  {t("cab.settings.cal.aPreciser.detail", {
                    count: ouverte.aPreciser,
                    champs: manques(ouverte),
                  })}
                </span>
              </li>
            ) : null}
          </ul>
          <fieldset disabled={lectureSeule || regler.isPending} className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-4">
              <span>{t("cab.settings.cal.col.active")}</span>
              <Interrupteur
                actif={ouverte.active}
                label={t("cab.settings.cal.col.active")}
                onChange={(v) =>
                  regler.mutate({
                    code: ouverte.code,
                    active: v,
                    rappelJours: ouverte.rappelJours,
                  })
                }
              />
            </div>
            <label className="cb-champ-bloc">
              {t("cab.settings.cal.col.rappel")}
              <select
                value={ouverte.rappelJours}
                disabled={!ouverte.active}
                onChange={(e) =>
                  regler.mutate({
                    code: ouverte.code,
                    active: ouverte.active,
                    rappelJours: Number(e.target.value),
                  })
                }
                className="num"
              >
                {[...new Set([...RAPPELS, ouverte.rappelJours])]
                  .sort((a, b) => b - a)
                  .map((j) => (
                    <option key={j} value={j}>
                      {t("cab.settings.cal.rappel.j", { days: j })}
                    </option>
                  ))}
              </select>
            </label>
          </fieldset>
          {erreur ? (
            <p role="alert" className="cb-fen-alerte">
              {erreur}
            </p>
          ) : null}
        </FenetreDuGeste>
      ) : null}

      {/* Le calendrier du cabinet est une décision de l'expert : la base le
          refuse à tout autre rôle (ANO-012), l'écran ne le propose pas. */}
      {volet === "ajouter" && !lectureSeule ? (
        <FenetreDuGeste
          large
          titre={t("cab.settings.cal.propre.titre")}
          lede={t("cab.settings.cal.propre.lede")}
          onFermer={fermer}
        >
          <ObligationPropre
            secteur={secteur}
            onAjoutee={async () => {
              await rafraichir();
              fermer();
            }}
          />
        </FenetreDuGeste>
      ) : null}
      {volet === "reports" && !lectureSeule ? (
        <FenetreDuGeste
          large
          titre={t("cab.settings.cal.reports.titre")}
          lede={t("cab.settings.cal.reports.lede")}
          onFermer={fermer}
        >
          <ReportsExceptionnels obligations={rows} onChange={rafraichir} />
        </FenetreDuGeste>
      ) : null}
    </>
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
  const lignes = reports.data ?? [];

  return (
    <div className="flex flex-col gap-4">
      {reports.isError ? (
        <p role="alert" className="cb-fen-alerte">
          {texteDeLErreur(reports.error, OU, t("common.error"))}
        </p>
      ) : null}
      {lignes.length === 0 ? (
        <p className="cb-vide">{t("cab.settings.cal.reports.vide")}</p>
      ) : (
        <ul className="cb-reglages">
          {lignes.map((r) => (
            <li key={r.id} className="cb-reglage">
              <div className="cb-reglage-texte">
                <span className="cb-reglage-titre">{r.libelle ?? r.code}</span>
                <span className="cb-reglage-precision num">
                  {r.periode} <Fleche /> {dateEnChiffres(r.nouvelleDate, locale)} ·{" "}
                  {t(`cab.settings.cal.reports.origine.${r.origine}`)} · {r.motif}
                  {r.source ? ` · ${r.source}` : ""}
                </span>
              </div>
              {r.origine === "report_cabinet" ? (
                <button
                  type="button"
                  className="cb-bouton"
                  data-petit=""
                  disabled={retirer.isPending}
                  onClick={() => retirer.mutate(r.id)}
                >
                  {t("common.retirer")}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <p className="cb-fen-rubrique">{t("cab.settings.cal.reports.poser")}</p>
      <label className="cb-champ-bloc">
        {t("cab.settings.cal.reports.obligation")}
        <select value={code} onChange={(e) => setCode(e.target.value)}>
          <option value="" />
          {choix.map(([c, l]) => (
            <option key={c} value={c}>
              {l}
            </option>
          ))}
        </select>
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="cb-champ-bloc">
          {t("common.periode")}
          <input
            value={periode}
            onChange={(e) => setPeriode(e.target.value)}
            placeholder={t("cab.settings.cal.reports.periode.aide")}
            className="num"
          />
        </label>
        <label className="cb-champ-bloc">
          {t("cab.settings.cal.reports.date")}
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="num"
          />
        </label>
      </div>
      <label className="cb-champ-bloc">
        {t("common.motif")}
        <input value={motif} onChange={(e) => setMotif(e.target.value)} />
      </label>
      <label className="cb-champ-bloc">
        {t("common.source")}
        <input
          value={source}
          onChange={(e) => setSource(e.target.value)}
          placeholder={t("cab.settings.cal.reports.source.aide")}
        />
      </label>
      {message ? <p className="cb-fen-note">{message}</p> : null}
      {erreur ? (
        <p role="alert" className="cb-fen-alerte">
          {erreur}
        </p>
      ) : null}
      <div className="flex justify-end">
        <button
          type="button"
          className="cb-bouton"
          data-plein=""
          disabled={!pret || poser.isPending}
          onClick={() => poser.mutate()}
        >
          {t("cab.settings.cal.reports.poser")}
        </button>
      </div>
    </div>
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
  const idJour = useId();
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
  return (
    <div className="flex flex-col gap-4">
      <label className="cb-champ-bloc">
        {t("cab.settings.cal.propre.libelle")}
        <input value={libelle} onChange={(e) => setLibelle(e.target.value)} />
      </label>
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="cb-champ-bloc">
          {t("cab.settings.cal.col.periodicite")}
          <select value={periodicite} onChange={(e) => setPeriodicite(e.target.value)}>
            {PERIODICITES_PROPRES.map((p) => (
              <option key={p} value={p}>
                {t(PERIODICITES[p]!)}
              </option>
            ))}
          </select>
        </label>
        <label className="cb-champ-bloc">
          {t("cab.settings.cal.propre.jour")}
          <input
            type="number"
            onWheel={laMoletteDefile}
            min={1}
            max={31}
            value={jour}
            onChange={(e) => setJour(e.target.value)}
            className="num"
            aria-describedby={idJour}
          />
          <span id={idJour} className="cb-note">
            {t("cab.settings.cal.propre.jour.aide")}
          </span>
        </label>
        {periodicite === "annuelle" ? (
          <label className="cb-champ-bloc">
            {t("cab.settings.cal.propre.mois")}
            <input
              type="number"
              onWheel={laMoletteDefile}
              min={1}
              max={12}
              value={mois}
              onChange={(e) => setMois(e.target.value)}
              className="num"
            />
          </label>
        ) : null}
      </div>
      <label className="cb-champ-bloc">
        {t("cab.settings.cal.propre.regle")}
        <input value={regle} onChange={(e) => setRegle(e.target.value)} />
      </label>
      {message ? <p className="cb-fen-note">{message}</p> : null}
      {erreur ? (
        <p role="alert" className="cb-fen-alerte">
          {erreur}
        </p>
      ) : null}
      <div className="flex justify-end">
        <button
          type="button"
          className="cb-bouton"
          data-plein=""
          disabled={!pret || creer.isPending}
          onClick={() => creer.mutate()}
        >
          {t("cab.settings.cal.propre.ajouter")}
        </button>
      </div>
    </div>
  );
}
