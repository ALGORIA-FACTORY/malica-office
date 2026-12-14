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
 * gèrent depuis ici.
 */
import type {
  EcritureALExporter,
  ExportGenere,
  FormatDeLot,
  LotDEcritures,
} from "@malica/socle/ports/repositories";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { enregistrerUnFichier } from "@/capabilities/enregistrer-un-fichier";
import { FenetreLaterale } from "@/components/malica/fenetre-laterale";
import { FormatsDImport } from "@/components/malica/formats-d-import";
import { EmptyState, SectionTitle } from "@/components/malica/office-ui";
import { useMonAcces } from "@/hooks/use-mon-acces";
import { useI18n, type MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { dateEnChiffres, jourOuInstant, montantEtDevise, montantSigne } from "@/lib/lisible";
import { cn } from "@/lib/utils";
import { office } from "@/verticals/malica-office/composition";

const OU = "components/malica/lots-d-ecritures";

const STATUT: Readonly<Record<LotDEcritures["statut"], { mot: MessageKey; teinte: string }>> = {
  exportee: { mot: "cab.lots.statut.exportee", teinte: "text-signal-info" },
  confirmee: { mot: "cab.lots.statut.confirmee", teinte: "text-signal-ok" },
  rejetee: { mot: "cab.lots.statut.rejetee", teinte: "text-signal-stop" },
  partielle: { mot: "cab.lots.statut.partielle", teinte: "text-signal-warn" },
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
}: {
  cabinetId: string;
  clientId: string;
  du: string;
  au: string;
  /** Le format choisi sur la page, que le lot suit à défaut d'un format d'import. */
  format: Exclude<FormatDeLot, "format_d_import">;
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
  // Un format archivé entre-temps : le lot revient au format de la page.
  const formatDImport = (formats.data ?? []).some((f) => f.id === fichier) ? fichier : null;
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

  const cocher = (id: string, oui: boolean) =>
    setCoches((s) => {
      const n = new Set(s);
      if (oui) n.add(id);
      else n.delete(id);
      return n;
    });

  return (
    <section className="space-y-4 border border-border bg-card p-5">
      <SectionTitle aide={t("cab.lots.lede")}>{t("cab.lots.titre")}</SectionTitle>

      {ecritures.isPending ? (
        <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
      ) : ecritures.isError ? (
        <p role="alert" className="text-[12.5px] text-signal-stop">
          {texteDeLErreur(ecritures.error, OU, t("common.error"))}
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-4 text-[12.5px]">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={montrees.length > 0 && choisies.length === montrees.length}
                disabled={montrees.length === 0}
                onChange={(e) =>
                  setCoches(e.target.checked ? new Set(montrees.map((x) => x.id)) : new Set())
                }
              />
              {t("cab.lots.toutCocher")}
            </label>
            {deja > 0 ? (
              <label className="flex items-center gap-2 text-muted-foreground">
                <input
                  type="checkbox"
                  checked={inclureDeja}
                  onChange={(e) => setInclureDeja(e.target.checked)}
                />
                {t("cab.lots.inclureDeja", { count: deja })}
              </label>
            ) : null}
          </div>
          {montrees.length === 0 ? (
            <EmptyState>
              {toutes.length === 0 ? t("cab.lots.aucune") : t("cab.lots.toutExporte")}
            </EmptyState>
          ) : (
            <ul className="max-h-[420px] divide-y divide-border overflow-y-auto border border-border">
              {montrees.map((e) => (
                <li key={e.id} className="flex items-center gap-3 px-3 py-2">
                  <input
                    type="checkbox"
                    checked={coches.has(e.id)}
                    onChange={(x) => cocher(e.id, x.target.checked)}
                    aria-label={t("cab.lots.cocher", { ecriture: `${e.journal}-${e.numero}` })}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px]">{e.libelle}</span>
                    <span className="num block text-[10.5px] text-muted-foreground">
                      {[
                        `${e.journal}-${e.numero}`,
                        dateEnChiffres(e.date, locale),
                        e.pieceRef,
                        e.lot !== null
                          ? t("cab.lots.dansLeLot", { numero: numeroDeLot(e.lot) })
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                    {e.acceptee === false ? (
                      <span className="block text-[10.5px] text-signal-stop">
                        {t("cab.lots.rejetee", { motif: e.motif ?? "" })}
                      </span>
                    ) : null}
                  </span>
                  <span className="num shrink-0 text-end text-[12px]">
                    {montantEtDevise(montantSigne(e.montant, locale), e.devise)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-end justify-end gap-3">
            <label className="block min-w-[200px]">
              <span className="block text-[9.5px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                {t("cab.lots.fichier")}
              </span>
              <select
                value={formatDImport ?? ""}
                onChange={(e) => setFichier(e.target.value)}
                className="mt-1.5 w-full border border-border bg-background px-3 py-2.5 text-[13px]"
              >
                <option value="">{t(`cab.export.format.${format}`)}</option>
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
                onClick={() => setGererLesFormats(true)}
                className="border border-border px-4 py-3 text-[10.5px] font-semibold uppercase tracking-[0.14em] hover:border-foreground"
              >
                {t("cab.lots.formats")}
              </button>
            ) : null}
            <span className="flex-1" />
            <button
              type="button"
              disabled={choisies.length === 0 || generer.isPending}
              onClick={() => generer.mutate()}
              className="border border-foreground bg-foreground px-5 py-3 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-background disabled:opacity-40"
            >
              {generer.isPending
                ? t("cab.export.generer.enCours")
                : t("cab.lots.generer", { numero: numeroDeLot(suivant), count: choisies.length })}
            </button>
          </div>
        </>
      )}

      {dit ? (
        <p
          role={dit.ton === "stop" ? "alert" : "status"}
          className={cn(
            "num text-[12px]",
            dit.ton === "ok" ? "text-signal-ok" : "text-signal-stop",
          )}
        >
          {dit.texte}
        </p>
      ) : null}

      <div className="space-y-2 border-t border-border pt-4">
        <p className="text-[9.5px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
          {t("cab.lots.liste")}
        </p>
        {lots.isPending ? (
          <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
        ) : (lots.data ?? []).length === 0 ? (
          <EmptyState>{t("cab.lots.liste.vide")}</EmptyState>
        ) : (
          <ul className="divide-y divide-border border border-border">
            {(lots.data ?? []).map((l) => (
              <li key={l.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block text-[12.5px] font-medium">
                    {t("cab.lots.lot", { numero: numeroDeLot(l.numero) })}
                    {" · "}
                    {t("cab.lots.ecritures", { count: l.ecritures })}
                  </span>
                  <span className="num block text-[10.5px] text-muted-foreground">
                    {[
                      l.parNom,
                      jourOuInstant(l.creeLe, locale, INSTANT),
                      l.formatDImport ? t("cab.lots.format", { libelle: l.formatDImport }) : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                <span
                  className={cn(
                    "text-[10px] font-semibold uppercase tracking-[0.1em]",
                    STATUT[l.statut].teinte,
                  )}
                >
                  {l.statut === "partielle"
                    ? t("cab.lots.statut.partielle.detail", {
                        acceptees: l.acceptees ?? 0,
                        total: l.ecritures,
                      })
                    : t(STATUT[l.statut].mot)}
                </span>
                <span className="flex gap-2">
                  <button
                    type="button"
                    disabled={retelecharger.isPending}
                    onClick={() => retelecharger.mutate(l)}
                    className="border border-border px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] hover:border-foreground disabled:opacity-40"
                  >
                    {t("cab.lots.retelecharger")}
                  </button>
                  {l.statut === "exportee" ? (
                    <button
                      type="button"
                      onClick={() => setAConfirmer(l)}
                      className="border border-foreground px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.12em]"
                    >
                      {t("cab.lots.confirmer")}
                    </button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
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
