/**
 * Les lots d'écritures d'un client — sous l'export, dès qu'un client est choisi (maquette
 * validée du 13 décembre 2026).
 *
 * Le comptable coche les écritures comptabilisées de la période (celles déjà parties dans un
 * lot sont cachées par défaut, sauf les rejetées, qui sont à renvoyer), et génère le lot
 * suivant : le fichier se télécharge, le lot s'inscrit « Exportée ». Une fois le fichier
 * importé dans son logiciel, il confirme l'import : tout accepté, ou certaines écritures
 * rejetées avec leur motif (import partiel). Retélécharger rend le même fichier, sans lot
 * nouveau, et dit si son empreinte a changé.
 *
 * Le fichier du lot suit le format choisi sur la page, ou l'un des formats d'import que
 * l'équipe a décrits d'après le modèle de son logiciel ; ceux qui paramètrent l'espace les
 * gèrent depuis ici. Quand le client a un logiciel (14 décembre 2026), le format de ce
 * logiciel est proposé d'abord, les codes à choisir sont annoncés avant le lot, et un lot
 * traduit sort aussi ses contacts.
 */
import type {
  EcritureALExporter,
  ExportGenere,
  FormatDeLot,
  LotDEcritures,
} from "@malica/socle/ports/repositories";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useMemo, useState } from "react";

import { enregistrerUnFichier } from "@/capabilities/enregistrer-un-fichier";
import { FenetreLaterale } from "@/components/malica/fenetre-laterale";
import { FormatsDImport } from "@/components/malica/formats-d-import";
import { EmptyState, SectionTitle } from "@/components/malica/office-ui";
import { useMonAcces } from "@/hooks/use-mon-acces";
import { codesAChoisir, usePlanDuLogiciel } from "@/hooks/use-plan-du-logiciel";
import { useI18n, type MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { dateEnChiffres, jourOuInstant, montant, montantEtDevise } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";
import { sommeDecimale } from "@malica/socle/somme-decimale";

const OU = "components/malica/lots-d-ecritures";

const STATUT: Readonly<Record<LotDEcritures["statut"], { mot: MessageKey; ton: string }>> = {
  exportee: { mot: "cab.lots.statut.exportee", ton: "az" },
  confirmee: { mot: "cab.lots.statut.confirmee", ton: "ok" },
  rejetee: { mot: "cab.lots.statut.rejetee", ton: "ko" },
  partielle: { mot: "cab.lots.statut.partielle", ton: "am" },
};

const INSTANT: Intl.DateTimeFormatOptions = {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
};

/** « 042 » : le numéro d'un lot, tel que la maquette l'écrit. */
const numeroDeLot = (n: number) => String(n).padStart(3, "0");

function telecharger(e: ExportGenere) {
  return enregistrerUnFichier(new Blob([e.contenu], { type: e.typeMime }), e.nomDeFichier);
}

export function LotsDEcritures({
  cabinetId,
  clientId,
  du,
  au,
  format,
  onPlanEtCodes,
}: {
  cabinetId: string;
  clientId: string;
  du: string;
  au: string;
  /** Le format choisi sur la page, que le lot suit à défaut d'un format d'import. */
  format: Exclude<FormatDeLot, "format_d_import">;
  /** Ouvre l'onglet où se choisissent les codes du logiciel. */
  onPlanEtCodes: () => void;
}) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const [inclureDeja, setInclureDeja] = useState(false);
  const [coches, setCoches] = useState<ReadonlySet<string>>(new Set());
  const [dit, setDit] = useState<{ ton: "ok" | "stop"; texte: string } | null>(null);
  const [aConfirmer, setAConfirmer] = useState<LotDEcritures | null>(null);
  // "" : le format de la page ; sinon l'identifiant d'un format d'import du cabinet.
  const [fichier, setFichier] = useState("");
  const [gererLesFormats, setGererLesFormats] = useState(false);
  const acces = useMonAcces(cabinetId);
  const parametre = (acces.data?.droits ?? []).includes("cabinet.parametrer");

  const ecritures = useQuery({
    queryKey: ["cab-lots-ecritures", cabinetId, clientId, du, au],
    queryFn: () => office().exports.ecrituresALexporter(cabinetId, clientId, du, au),
  });
  const formats = useQuery({
    queryKey: ["cab-formats-d-import", cabinetId],
    queryFn: () => office().exports.formatsDImport(cabinetId),
  });
  const plan = usePlanDuLogiciel(cabinetId, clientId);
  const logiciel = plan.data?.logiciel ?? null;
  const manquants = codesAChoisir(plan.data).length;
  // Un format archivé entre-temps : le lot revient au format de la page. Sans choix, le
  // premier format du logiciel du client.
  const formatDImport =
    fichier === "" && logiciel
      ? ((formats.data ?? []).find((f) => f.logiciel === logiciel)?.id ?? null)
      : fichier !== "-" && (formats.data ?? []).some((f) => f.id === fichier)
        ? fichier
        : null;
  const lots = useQuery({
    queryKey: ["cab-lots", cabinetId, clientId],
    queryFn: () => office().exports.lots(cabinetId, clientId),
  });
  const rafraichir = () => {
    void qc.invalidateQueries({ queryKey: ["cab-lots-ecritures", cabinetId, clientId] });
    void qc.invalidateQueries({ queryKey: ["cab-lots", cabinetId, clientId] });
    void qc.invalidateQueries({ queryKey: ["cab-exports", cabinetId] });
  };

  // À exporter : jamais parties, ou rejetées à leur dernier import.
  const aRenvoyer = (e: EcritureALExporter) => e.lot === null || e.acceptee === false;
  const toutes = useMemo(() => ecritures.data ?? [], [ecritures.data]);
  const deja = toutes.filter((e) => !aRenvoyer(e)).length;
  const montrees = inclureDeja ? toutes : toutes.filter(aRenvoyer);
  const choisies = montrees.filter((e) => coches.has(e.id)).map((e) => e.id);
  const suivant = (lots.data?.[0]?.numero ?? 0) + 1;
  const parId = useMemo(() => new Map(toutes.map((e) => [e.id, e])), [toutes]);

  const generer = useMutation({
    mutationFn: () =>
      formatDImport
        ? office().exports.genererLot(
            cabinetId,
            clientId,
            du,
            au,
            "format_d_import",
            choisies,
            formatDImport,
          )
        : office().exports.genererLot(cabinetId, clientId, du, au, format, choisies),
    onMutate: () => setDit(null),
    onSuccess: async (r) => {
      setCoches(new Set());
      setDit({
        ton: "ok",
        texte: t("cab.lots.genere", { numero: numeroDeLot(r.numero), fichier: r.nomDeFichier }),
      });
      await telecharger(r);
      rafraichir();
    },
    onError: (e) => setDit({ ton: "stop", texte: texteDeLErreur(e, OU, t("common.error")) }),
  });
  const retelecharger = useMutation({
    mutationFn: (lot: LotDEcritures) => office().exports.retelechargerLot(cabinetId, lot.id),
    onMutate: () => setDit(null),
    onSuccess: async (r) => {
      setDit({
        ton: r.identique ? "ok" : "stop",
        texte: t(r.identique ? "cab.lots.retelecharge.identique" : "cab.lots.retelecharge.change", {
          empreinte: r.empreinte.slice(0, 12),
        }),
      });
      await telecharger(r);
    },
    onError: (e) => setDit({ ton: "stop", texte: texteDeLErreur(e, OU, t("common.error")) }),
  });

  const contacts = useMutation({
    mutationFn: (lot: LotDEcritures) => office().exports.contactsDuLot(cabinetId, lot.id),
    onMutate: () => setDit(null),
    onSuccess: (r) => telecharger(r),
    onError: (e) => setDit({ ton: "stop", texte: texteDeLErreur(e, OU, t("common.error")) }),
  });
  const logiciels = useQuery({
    queryKey: ["cab-logiciels-comptables", locale],
    queryFn: () => office().exports.logicielsComptables(locale),
  });
  const leLogiciel = (code: string | null) =>
    (logiciels.data ?? []).find((l) => l.code === code) ?? null;

  const cocher = (id: string, oui: boolean) =>
    setCoches((s) => {
      const n = new Set(s);
      if (oui) n.add(id);
      else n.delete(id);
      return n;
    });

  const totalChoisi = sommeDecimale(montrees.filter((e) => coches.has(e.id)).map((e) => e.montant));
  const devise = toutes[0]?.devise ?? "";
  // « Corriger les rejetées » : les écritures rejetées de ce lot, cochées pour le lot suivant.
  const corrigerLesRejetees = (l: LotDEcritures) => {
    const ids = toutes.filter((e) => e.lot === l.numero && e.acceptee === false).map((e) => e.id);
    setCoches(new Set(ids));
  };

  return (
    <section className="cb-lots" aria-label={t("cab.lots.titre")}>
      <div className="cb-lots-ecritures">
        <div className="cb-lots-tete">
          <SectionTitle aide={t("cab.lots.lede")}>{t("cab.lots.titre")}</SectionTitle>
          {ecritures.isSuccess ? (
            <span className="cb-etiq num">
              {t("cab.lots.aExporter", { count: montrees.filter(aRenvoyer).length })}
            </span>
          ) : null}
          <span className="flex-1" />
          {deja > 0 ? (
            <label className="cb-bascule">
              <input
                type="checkbox"
                role="switch"
                checked={inclureDeja}
                onChange={(e) => setInclureDeja(e.target.checked)}
              />
              {t("cab.lots.inclureDeja", { count: deja })}
            </label>
          ) : null}
        </div>

        {ecritures.isPending ? (
          <p className="cb-note cb-lots-pad">{t("common.loading")}</p>
        ) : ecritures.isError ? (
          <p role="alert" className="cb-note cb-lots-pad" data-ton="ko">
            {texteDeLErreur(ecritures.error, OU, t("common.error"))}
          </p>
        ) : montrees.length === 0 ? (
          <div className="cb-lots-pad">
            <EmptyState>
              {toutes.length === 0 ? t("cab.lots.aucune") : t("cab.lots.toutExporte")}
            </EmptyState>
          </div>
        ) : (
          <div className="cb-lots-table" role="table">
            <div className="cb-lots-ligne" data-tete role="row">
              <span role="columnheader">
                <input
                  type="checkbox"
                  className="cb-case"
                  aria-label={t("cab.lots.toutCocher")}
                  checked={montrees.length > 0 && choisies.length === montrees.length}
                  onChange={(e) =>
                    setCoches(e.target.checked ? new Set(montrees.map((x) => x.id)) : new Set())
                  }
                />
              </span>
              <span role="columnheader">{t("cab.lots.col.piece")}</span>
              <span role="columnheader">{t("cab.lots.col.journal")}</span>
              <span role="columnheader">{t("cab.lots.col.libelle")}</span>
              <span role="columnheader" className="cb-lots-montant">
                {t("cab.lots.col.montant")}
              </span>
            </div>
            {montrees.map((e) => (
              <label key={e.id} className="cb-lots-ligne" role="row">
                <span role="cell">
                  <input
                    type="checkbox"
                    className="cb-case"
                    checked={coches.has(e.id)}
                    onChange={(x) => cocher(e.id, x.target.checked)}
                    aria-label={t("cab.lots.cocher", { ecriture: `${e.journal}-${e.numero}` })}
                  />
                </span>
                <span role="cell" className="num cb-lots-piece">
                  {e.pieceRef ?? `${e.journal}-${e.numero}`}
                </span>
                <span role="cell">{e.journal}</span>
                <span role="cell" className="cb-lots-libelle">
                  <span>{e.libelle}</span>
                  <small className="num">
                    {[
                      dateEnChiffres(e.date, locale),
                      e.lot !== null
                        ? t("cab.lots.dansLeLot", { numero: numeroDeLot(e.lot) })
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                  {e.acceptee === false ? (
                    <small data-ton="ko">{t("cab.lots.rejetee", { motif: e.motif ?? "" })}</small>
                  ) : null}
                </span>
                <span role="cell" className="num cb-lots-montant">
                  {montant(e.montant, locale)}
                </span>
              </label>
            ))}
          </div>
        )}

        {manquants > 0 && logiciel ? (
          <div className="cb-pret cb-lots-pad" data-ton="am" role="status">
            <p>
              {t("cab.lots.codesAChoisir", {
                count: manquants,
                logiciel: leLogiciel(logiciel)?.libelle ?? logiciel,
              })}
            </p>
            <button type="button" className="cb-bouton" data-petit onClick={onPlanEtCodes}>
              {t("cab.lots.codesAChoisir.aller")}
            </button>
          </div>
        ) : null}
        <div className="cb-lots-pied">
          <span className="num">
            {t("cab.lots.selection", {
              count: choisies.length,
              total: montantEtDevise(montant(totalChoisi, locale), devise),
            })}
          </span>
          <span className="flex-1" />
          <label className="cb-lots-fichier">
            <span className="sr-only">{t("cab.lots.fichier")}</span>
            <select
              aria-label={t("cab.lots.fichier")}
              value={formatDImport ?? "-"}
              onChange={(e) => setFichier(e.target.value)}
            >
              <option value="-">{t(`cab.export.format.${format}`)}</option>
              {(formats.data ?? []).map((f) => (
                <option key={f.id} value={f.id}>
                  {f.libelle}
                </option>
              ))}
            </select>
          </label>
          {parametre ? (
            <button
              type="button"
              className="cb-bouton"
              data-petit
              onClick={() => setGererLesFormats(true)}
            >
              {t("cab.lots.formats")}
            </button>
          ) : null}
          <button
            type="button"
            className="cb-bouton"
            data-plein
            disabled={choisies.length === 0 || generer.isPending}
            onClick={() => generer.mutate()}
          >
            <Download className="h-4 w-4" aria-hidden />
            {generer.isPending
              ? t("cab.export.generer.enCours")
              : t("cab.lots.generer", { numero: numeroDeLot(suivant), count: choisies.length })}
          </button>
        </div>
        {dit ? (
          <p
            role={dit.ton === "stop" ? "alert" : "status"}
            className="cb-note num cb-lots-pad"
            data-ton={dit.ton === "ok" ? "ok" : "ko"}
          >
            {dit.texte}
          </p>
        ) : null}
      </div>

      <div className="cb-lots-liste">
        <div className="cb-lots-liste-tete">
          <h2>{t("cab.lots.liste")}</h2>
          <span>{t("cab.lots.ajoutSeul")}</span>
        </div>
        {lots.isPending ? (
          <p className="cb-note">{t("common.loading")}</p>
        ) : (lots.data ?? []).length === 0 ? (
          <EmptyState>{t("cab.lots.liste.vide")}</EmptyState>
        ) : (
          (lots.data ?? []).map((l) => (
            <article key={l.id} className="cb-lot">
              <div className="cb-lot-tete">
                <b className="num">{t("cab.lots.lot", { numero: numeroDeLot(l.numero) })}</b>
                <span>
                  {[
                    l.formatDImport ? t("cab.lots.format", { libelle: l.formatDImport }) : null,
                    l.logiciel && l.versionDuPlan !== null
                      ? t("cab.lots.plan", {
                          logiciel: leLogiciel(l.logiciel)?.libelle ?? l.logiciel,
                          version: l.versionDuPlan,
                        })
                      : null,
                    jourOuInstant(l.creeLe, locale, INSTANT),
                    l.parNom,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                <span className="flex-1" />
                <span className="cb-etiq" data-ton={STATUT[l.statut].ton}>
                  {l.statut === "partielle"
                    ? t("cab.lots.statut.partielle.detail", {
                        acceptees: l.acceptees ?? 0,
                        total: l.ecritures,
                      })
                    : t(STATUT[l.statut].mot)}
                </span>
              </div>
              <p className="cb-lot-detail">
                {t("cab.lots.ecritures", { count: l.ecritures })}
                {l.nomDeFichier ? <span className="num"> · {l.nomDeFichier}</span> : null}
                <span className="num">
                  {" "}
                  · {t("cab.lots.empreinte", { empreinte: l.empreinte.slice(0, 9) })}
                </span>
              </p>
              {l.statut === "partielle" || l.statut === "rejetee" ? (
                <p className="cb-lot-detail">
                  <span className="cb-etiq" data-ton="ok">
                    {t("cab.lots.confirmees", { count: l.acceptees ?? 0 })}
                  </span>{" "}
                  <span className="cb-etiq" data-ton="ko">
                    {t("cab.lots.rejeteesACorriger", { count: l.rejetees ?? 0 })}
                  </span>
                </p>
              ) : null}
              <div className="cb-lot-gestes">
                <button
                  type="button"
                  className="cb-bouton"
                  data-petit
                  disabled={retelecharger.isPending}
                  onClick={() => retelecharger.mutate(l)}
                >
                  <Download className="h-4 w-4" aria-hidden />
                  {t("cab.lots.retelecharger")}
                </button>
                {l.logiciel && leLogiciel(l.logiciel)?.contacts ? (
                  <button
                    type="button"
                    className="cb-bouton"
                    data-petit
                    disabled={contacts.isPending}
                    onClick={() => contacts.mutate(l)}
                  >
                    <Download className="h-4 w-4" aria-hidden />
                    {t("cab.lots.contacts")}
                  </button>
                ) : null}
                {l.statut === "exportee" ? (
                  <button
                    type="button"
                    className="cb-bouton"
                    data-petit
                    onClick={() => setAConfirmer(l)}
                  >
                    {t("cab.lots.confirmer")}
                  </button>
                ) : null}
                {(l.rejetees ?? 0) > 0 ? (
                  <button
                    type="button"
                    className="cb-bouton"
                    data-petit
                    data-refus
                    onClick={() => corrigerLesRejetees(l)}
                  >
                    {t("cab.lots.corriger")}
                  </button>
                ) : null}
              </div>
            </article>
          ))
        )}
      </div>

      {gererLesFormats ? (
        <FormatsDImport cabinetId={cabinetId} onFermer={() => setGererLesFormats(false)} />
      ) : null}

      {aConfirmer ? (
        <ConfirmerLImport
          lot={aConfirmer}
          libelleDe={(id) => {
            const e = parId.get(id);
            return e ? `${e.journal}-${e.numero} · ${e.libelle}` : id.slice(0, 8);
          }}
          onFermer={() => setAConfirmer(null)}
          onConfirme={(texte) => {
            setAConfirmer(null);
            setDit({ ton: "ok", texte });
            rafraichir();
          }}
        />
      ) : null}
    </section>
  );
}

/** Constater l'import d'un lot : tout accepté, ou les écritures rejetées et leur motif. */
function ConfirmerLImport({
  lot,
  libelleDe,
  onFermer,
  onConfirme,
}: {
  lot: LotDEcritures;
  libelleDe: (id: string) => string;
  onFermer: () => void;
  onConfirme: (texte: string) => void;
}) {
  const { t } = useI18n();
  const [partiel, setPartiel] = useState(false);
  const [rejetees, setRejetees] = useState<ReadonlySet<string>>(new Set());
  const [motif, setMotif] = useState("");
  const confirmer = useMutation({
    mutationFn: () =>
      office().exports.confirmerImport(
        lot.id,
        partiel ? [...rejetees] : [],
        partiel ? motif : null,
      ),
    onSuccess: () => {
      const n = partiel ? rejetees.size : 0;
      onConfirme(
        n === 0
          ? t("cab.lots.confirme.tout", { numero: numeroDeLot(lot.numero) })
          : t("cab.lots.confirme.partiel", {
              numero: numeroDeLot(lot.numero),
              count: n,
            }),
      );
    },
  });
  const incomplet = partiel && (rejetees.size === 0 || motif.trim() === "");
  return (
    <FenetreLaterale
      titre={t("cab.lots.confirmer.titre", { numero: numeroDeLot(lot.numero) })}
      lede={t("cab.lots.confirmer.lede")}
      onFermer={onFermer}
    >
      <fieldset className="space-y-2 text-[13px]">
        <label className="flex items-center gap-2">
          <input type="radio" checked={!partiel} onChange={() => setPartiel(false)} />
          {t("cab.lots.confirmer.tout", { count: lot.ecritures })}
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" checked={partiel} onChange={() => setPartiel(true)} />
          {t("cab.lots.confirmer.partiel")}
        </label>
      </fieldset>
      {partiel ? (
        <div className="mt-4 space-y-3">
          <ul className="max-h-[300px] divide-y divide-border overflow-y-auto border border-border">
            {lot.ids.map((id) => (
              <li key={id} className="flex items-center gap-2 px-3 py-2 text-[12.5px]">
                <input
                  type="checkbox"
                  checked={rejetees.has(id)}
                  aria-label={t("cab.lots.confirmer.rejeter", { ecriture: libelleDe(id) })}
                  onChange={(e) =>
                    setRejetees((s) => {
                      const n = new Set(s);
                      if (e.target.checked) n.add(id);
                      else n.delete(id);
                      return n;
                    })
                  }
                />
                <span className="min-w-0 truncate">{libelleDe(id)}</span>
              </li>
            ))}
          </ul>
          <label className="block text-[12.5px]">
            <span className="block text-[9.5px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
              {t("cab.lots.confirmer.motif")}
            </span>
            <textarea
              value={motif}
              onChange={(e) => setMotif(e.target.value)}
              rows={3}
              className="mt-1.5 w-full border border-border bg-background px-3 py-2"
            />
          </label>
        </div>
      ) : null}
      {confirmer.isError ? (
        <p role="alert" className="mt-3 text-[12.5px] text-signal-stop">
          {texteDeLErreur(confirmer.error, OU, t("common.error"))}
        </p>
      ) : null}
      <div className="mt-5 flex justify-end gap-3">
        <button
          type="button"
          onClick={onFermer}
          className="border border-border px-4 py-2 text-[12px]"
        >
          {t("cab.lots.annuler")}
        </button>
        <button
          type="button"
          disabled={incomplet || confirmer.isPending}
          onClick={() => confirmer.mutate()}
          className="border border-foreground bg-foreground px-4 py-2 text-[12px] font-semibold text-background disabled:opacity-40"
        >
          {t("cab.lots.confirmer.valider")}
        </button>
      </div>
    </FenetreLaterale>
  );
}
