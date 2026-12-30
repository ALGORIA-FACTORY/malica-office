/**
 * Logiciel › Exporter, pour un client (maquette L3 du 14 décembre 2026).
 *
 * Trois choix, puis un aperçu, puis le lot :
 *
 *   1 Quoi      les écritures à sortir et, si le logiciel les importe, leurs contacts ; les
 *               pièces (PDF) se téléchargent depuis la Bibliothèque.
 *   2 Période   le mois, le mois précédent, le trimestre, chaque exercice, ou deux dates.
 *   3 Format    les formats d'import du logiciel du client ; sans logiciel, ceux de Malica.
 *
 * « Voir l'aperçu » montre les premières lignes dans les codes du logiciel et les contrôles
 * lus par le serveur (débit = crédit, codes traduits, numéros uniques). « Exporter le lot »
 * inscrit le lot ; « C'est prêt » remet ses fichiers en un ZIP. Si le fichier des contacts échoue,
 * le lot reste remis et seul ce fichier se redemande. L'issue de l'import se constate dans
 * l'Historique.
 */
import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import type {
  ConstatsDExport,
  EcritureALExporter,
  ExerciceExportable,
  ExportGenere,
  FormatDeLot,
} from "@malica/socle/ports/repositories";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, Check, Download } from "lucide-react";
import { zipSync } from "fflate";
import { useMemo, useState } from "react";

import { enregistrerUnFichier } from "@/capabilities/enregistrer-un-fichier";
import { FormatsDImport } from "@/components/malica/formats-d-import";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { EmptyState } from "@/components/malica/office-ui";
import { useMonAcces } from "@/hooks/use-mon-acces";
import { codesAChoisir, usePlanDuLogiciel } from "@/hooks/use-plan-du-logiciel";
import { useI18n, type MessageKey } from "@/i18n";
import { codeDuLot } from "@/lib/code-du-lot";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { dateEnChiffres, montant } from "@/lib/lisible";
import { octetsDUnExport } from "@/lib/octets-d-un-export";
import { office } from "@/verticals/malica-office/composition";

const OU = "components/malica/exporter-vers-le-logiciel";

/** Les formats de Malica, quand le client n'a pas de logiciel. */
const FORMATS_DE_MALICA = [
  { code: "csv_ecritures", libelle: "cab.export.format.csv_ecritures" },
  { code: "fec", libelle: "cab.export.format.fec" },
] as const satisfies ReadonlyArray<{
  code: Exclude<FormatDeLot, "format_d_import">;
  libelle: MessageKey;
}>;

type Periode = { id: string; libelle: string; du: string; au: string };

/** La période que la personne borne elle-même, à côté de celles qu'on lui propose. */
const PERIODE_LIBRE = "libre";

const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Les périodes proposées : le mois, le précédent, le trimestre et chaque exercice, entiers. */
function periodes(
  locale: string,
  t: ReturnType<typeof useI18n>["t"],
  exercices: ReadonlyArray<ExerciceExportable>,
): Periode[] {
  const auj = new Date();
  const mois = (decalage: number): Periode => {
    const debut = new Date(auj.getFullYear(), auj.getMonth() + decalage, 1);
    const libelle = new Intl.DateTimeFormat(langueDesNombres(locale), {
      month: "long",
      year: "numeric",
    }).format(debut);
    return {
      id: `mois${decalage}`,
      libelle: libelle.charAt(0).toLocaleUpperCase(locale) + libelle.slice(1),
      du: iso(debut),
      au: iso(new Date(auj.getFullYear(), auj.getMonth() + decalage + 1, 0)),
    };
  };
  const trimestre = Math.floor(auj.getMonth() / 3);
  return [
    mois(0),
    mois(-1),
    {
      id: "trimestre",
      libelle:
        trimestre === 0
          ? t("cab.logiciel.periode.trimestre.premier")
          : t("cab.logiciel.periode.trimestre", { n: trimestre + 1 }),
      du: iso(new Date(auj.getFullYear(), trimestre * 3, 1)),
      au: iso(new Date(auj.getFullYear(), trimestre * 3 + 3, 0)),
    },
    ...exercices.map((e) => ({
      id: `exercice${e.exercice}`,
      libelle: t("cab.logiciel.periode.exercice", { annee: e.exercice }),
      du: e.du,
      au: e.au,
    })),
  ];
}

function telecharger(e: Pick<ExportGenere, "contenu" | "base64" | "typeMime" | "nomDeFichier">) {
  return enregistrerUnFichier(new Blob([octetsDUnExport(e)], { type: e.typeMime }), e.nomDeFichier);
}

/** Les fichiers d'un lot en une archive : ce que « Télécharger le ZIP » remet. */
function telechargerLeZip(nom: string, fichiers: ReadonlyArray<ExportGenere>) {
  const zip = zipSync(
    Object.fromEntries(fichiers.map((f) => [f.nomDeFichier, octetsDUnExport(f)])),
  );
  return enregistrerUnFichier(new Blob([zip], { type: "application/zip" }), nom);
}

/** À exporter : jamais parties, ou rejetées à leur dernier import. */
const aRenvoyer = (e: EcritureALExporter) => e.lot === null || e.acceptee === false;

/** Le lot créé : son fichier est acquis, quoi qu'il advienne de celui de ses contacts. */
type Fait = {
  lot: Awaited<ReturnType<ReturnType<typeof office>["exports"]["genererLot"]>>;
  ecritures: number;
  avecContacts: boolean;
};

export function ExporterVersLeLogiciel({
  cabinetId,
  clientId,
  onPlanEtCodes,
  onHistorique,
}: {
  cabinetId: string;
  clientId: string;
  /** Ouvre l'onglet où se choisissent les codes du logiciel. */
  onPlanEtCodes: () => void;
  /** Ouvre l'onglet où se constate l'import. */
  onHistorique: () => void;
}) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const acces = useMonAcces(cabinetId);
  const parametre = (acces.data?.droits ?? []).includes("cabinet.parametrer");
  const formats = useQuery({
    queryKey: ["cab-formats-d-import", cabinetId],
    queryFn: () => office().exports.formatsDImport(cabinetId),
  });
  const exercices = useQuery({
    queryKey: ["cab-export-exercices", cabinetId, clientId],
    queryFn: () => office().exports.exercices(cabinetId, clientId),
  });
  const liste = useMemo(
    () => periodes(locale, t, exercices.data ?? []),
    [locale, t, exercices.data],
  );

  const [periodeId, setPeriodeId] = useState("mois0");
  const [bornes, setBornes] = useState({ du: "", au: "" });
  const proposee = liste.find((p) => p.id === periodeId) ?? liste[0]!;
  const periode: Periode =
    periodeId === PERIODE_LIBRE
      ? {
          id: PERIODE_LIBRE,
          libelle: `${dateEnChiffres(bornes.du, locale)} – ${dateEnChiffres(bornes.au, locale)}`,
          ...bornes,
        }
      : proposee;
  const aLEnvers = periode.du > periode.au;
  // Le logiciel du dossier au dernier jour de la période : celui que la base applique au lot.
  const plan = usePlanDuLogiciel(cabinetId, clientId, periode.au);
  const logiciel = plan.data?.logiciel ?? null;
  const logiciels = useQuery({
    queryKey: ["cab-logiciels-comptables", locale],
    queryFn: () => office().exports.logicielsComptables(locale),
  });
  const leLogiciel = (logiciels.data ?? []).find((l) => l.code === logiciel) ?? null;
  const [ecrituresVoulues, setEcrituresVoulues] = useState(true);
  const [contactsVoulus, setContactsVoulus] = useState(true);
  const [formatChoisi, setFormatChoisi] = useState<string | null>(null);
  // Le même tableau en classeur Excel (.xlsx) plutôt qu'en texte.
  const [classeurVoulu, setClasseurVoulu] = useState(false);
  const [uneAUne, setUneAUne] = useState(false);
  const [exclues, setExclues] = useState<ReadonlySet<string>>(new Set());
  const [vue, setVue] = useState<"choix" | "apercu" | "fini">("choix");
  const [fichierVu, setFichierVu] = useState<"ecritures" | "contacts">("ecritures");
  const [fait, setFait] = useState<Fait | null>(null);
  const [gererLesFormats, setGererLesFormats] = useState(false);

  // Les formats du logiciel du client ; sans logiciel, ceux de Malica.
  const formatsDuLogiciel = (formats.data ?? []).filter((f) => f.logiciel === logiciel);
  const options = logiciel
    ? formatsDuLogiciel.map((f) => ({ id: f.id, libelle: f.libelle }))
    : FORMATS_DE_MALICA.map((f) => ({ id: f.code, libelle: t(f.libelle) }));
  const format = options.find((o) => o.id === formatChoisi) ?? options[0] ?? null;
  const formatDuLot: FormatDeLot | null = !format
    ? null
    : logiciel
      ? "format_d_import"
      : (format.id as Exclude<FormatDeLot, "format_d_import">);
  const formatDImportId = logiciel && format ? format.id : null;
  // Le fichier dix-huit colonnes garde sa forme légale : il ne sort pas en classeur.
  const classeur = classeurVoulu && formatDuLot !== "fec";

  const ecritures = useQuery({
    queryKey: ["cab-lots-ecritures", cabinetId, clientId, periode.du, periode.au],
    queryFn: () =>
      office().exports.ecrituresALexporter(cabinetId, clientId, periode.du, periode.au),
    enabled: !aLEnvers,
  });
  const constats = useQuery({
    queryKey: ["cab-export-constats", cabinetId, clientId, periode.du, periode.au],
    queryFn: () => office().exports.constats(cabinetId, clientId, periode.du, periode.au),
    enabled: !aLEnvers,
  });
  const aSortir = useMemo(() => (ecritures.data ?? []).filter(aRenvoyer), [ecritures.data]);
  const ids = aSortir.filter((e) => !exclues.has(e.id)).map((e) => e.id);

  const apercu = useQuery({
    queryKey: [
      "cab-apercu-du-lot",
      cabinetId,
      clientId,
      periode.du,
      periode.au,
      formatDuLot,
      formatDImportId,
      ids,
    ],
    queryFn: () =>
      office().exports.apercuDuLot(
        cabinetId,
        clientId,
        periode.du,
        periode.au,
        formatDuLot!,
        ids,
        formatDImportId,
      ),
    enabled: plan.isSuccess && formatDuLot !== null && ids.length > 0,
  });
  const a = apercu.data ?? null;
  // Des contacts quand le format choisi les décrit, ou que le logiciel en attend.
  const formatDuCabinet = formatsDuLogiciel.find((f) => f.id === formatDImportId) ?? null;
  const contactsPossibles =
    formatDuLot === "format_d_import" &&
    (Boolean(formatDuCabinet?.colonnesDesContacts?.length) || Boolean(leLogiciel?.contacts));
  const avecContacts = contactsPossibles && contactsVoulus;
  const c = a?.controles;
  const codesManquants = a ? c!.codesManquants : codesAChoisir(plan.data).length;
  const bloque =
    !a ||
    !ecrituresVoulues ||
    !c!.equilibre ||
    !c!.uniques ||
    c!.codesManquants > 0 ||
    c!.planAbsent ||
    c!.autreLogiciel;

  const contacts = useMutation({
    mutationFn: (lot: string) => office().exports.contactsDuLot(cabinetId, lot),
  });
  const exporter = useMutation({
    mutationFn: async (): Promise<Fait> => {
      const lot = formatDImportId
        ? await office().exports.genererLot(
            cabinetId,
            clientId,
            periode.du,
            periode.au,
            "format_d_import",
            ids,
            formatDImportId,
            classeur,
          )
        : await office().exports.genererLot(
            cabinetId,
            clientId,
            periode.du,
            periode.au,
            formatDuLot as Exclude<FormatDeLot, "format_d_import">,
            ids,
            null,
            classeur,
          );
      return { lot, ecritures: ids.length, avecContacts };
    },
    onSuccess: (r) => {
      contacts.reset();
      if (r.avecContacts) contacts.mutate(r.lot.lot);
      setFait(r);
      setVue("fini");
      setExclues(new Set());
      void qc.invalidateQueries({ queryKey: ["cab-lots-ecritures", cabinetId, clientId] });
      void qc.invalidateQueries({ queryKey: ["cab-lots", cabinetId, clientId] });
      void qc.invalidateQueries({ queryKey: ["cab-exports", cabinetId] });
    },
  });

  const nombre = (n: number) => new Intl.NumberFormat(langueDesNombres(locale)).format(n);
  const extension = (libelle: string) =>
    (formatsDuLogiciel.find((f) => f.libelle === libelle)?.separateur ?? ";") === "tab"
      ? "TXT"
      : "CSV";
  const texteDuFichier = format && logiciel ? extension(format.libelle) : "CSV";
  const etiquetteDuFichier = !format
    ? ""
    : formatDuLot === "fec"
      ? "TXT"
      : classeur
        ? "XLSX"
        : texteDuFichier;
  // L'étape « Format » : le texte (CSV, ou TXT pour un séparateur tabulation) ou Excel ; sans
  // logiciel, le fichier dix-huit colonnes en plus.
  const fichiers: ReadonlyArray<{
    id: string;
    libelle: string;
    actif: boolean;
    choisir: () => void;
  }> = [
    {
      id: "texte",
      libelle: texteDuFichier,
      actif: !classeur && formatDuLot !== "fec",
      choisir: () => {
        setClasseurVoulu(false);
        if (!logiciel) setFormatChoisi("csv_ecritures");
      },
    },
    {
      id: "classeur",
      libelle: t("cab.logiciel.format.excel"),
      actif: classeur,
      choisir: () => {
        setClasseurVoulu(true);
        if (!logiciel) setFormatChoisi("csv_ecritures");
      },
    },
    ...(logiciel
      ? []
      : [
          {
            id: "fec",
            libelle: t("cab.export.format.fec"),
            actif: formatDuLot === "fec",
            choisir: () => {
              setClasseurVoulu(false);
              setFormatChoisi("fec");
            },
          },
        ]),
  ];

  // ------------------------------------------------------------------ C'est prêt
  if (vue === "fini" && fait) {
    const nom = `lot-${codeDuLot(fait.lot.numero)}.zip`;
    const lot = t("cab.logiciel.lot", { numero: codeDuLot(fait.lot.numero) });
    const fichiersDuLot = contacts.data ? [fait.lot, contacts.data] : [fait.lot];
    return (
      <section className="cb-sortie" aria-label={t("cab.logiciel.onglet.exporter")}>
        <div className="cb-pret cb-sortie-pret" data-ton="ok" role="status">
          <span className="cb-sortie-coche" aria-hidden>
            <Check className="h-5 w-5" />
          </span>
          <div className="cb-sortie-pret-texte">
            <b>{t("cab.logiciel.sortie.pret")}</b>
            <span className="num">
              {t("cab.logiciel.sortie.resume", {
                lot,
                ecritures: nombre(fait.ecritures),
                contacts:
                  fait.avecContacts && !contacts.data ? "…" : nombre(contacts.data?.lignes ?? 0),
              })}
            </span>
          </div>
          <button
            type="button"
            className="cb-bouton"
            data-plein
            disabled={contacts.isPending}
            onClick={() =>
              fichiersDuLot.length === 1
                ? telecharger(fait.lot)
                : telechargerLeZip(nom, fichiersDuLot)
            }
          >
            <Download className="h-4 w-4" aria-hidden />
            {fichiersDuLot.length === 1
              ? t("cab.logiciel.sortie.telecharger")
              : t("cab.logiciel.sortie.zip")}
          </button>
          <button type="button" className="cb-bouton" onClick={onHistorique}>
            {t("cab.logiciel.onglet.historique")}
            <ArrowRight className="h-4 w-4 rtl:-scale-x-100" aria-hidden />
          </button>
        </div>
        {contacts.isError ? (
          <div className="cb-formulaire">
            <p className="cb-note" data-ton="am">
              {t("cab.logiciel.sortie.sansContacts", { lot })}
            </p>
            <LectureEnEchec
              ou={OU}
              lectures={[
                {
                  isError: true,
                  isFetching: false,
                  error: contacts.error,
                  refetch: () => contacts.mutate(fait.lot.lot),
                },
              ]}
            />
          </div>
        ) : null}
        <button
          type="button"
          className="cb-bouton cb-sortie-encore"
          data-petit
          onClick={() => {
            setFait(null);
            setVue("choix");
          }}
        >
          {t("cab.logiciel.sortie.encore")}
        </button>
      </section>
    );
  }

  // ------------------------------------------------------------------ Aperçu
  if (vue === "apercu") {
    const lot = a ? t("cab.logiciel.lot", { numero: codeDuLot(a.numero) }) : "";
    const reste = a ? a.lignes - a.apercu.length : 0;
    const contactsVus = fichierVu === "contacts" && a?.contacts;
    return (
      <section className="cb-sortie" aria-label={t("cab.logiciel.apercu.titre")}>
        <div className="cb-sortie-tete">
          <button type="button" className="cb-bouton" data-petit onClick={() => setVue("choix")}>
            <ArrowLeft className="h-4 w-4 rtl:-scale-x-100" aria-hidden />
            {t("cab.logiciel.modifier")}
          </button>
          <h2 className="num">
            {t("cab.logiciel.apercu.de", {
              periode: periode.libelle,
              format: format?.libelle ?? "",
            })}
          </h2>
        </div>

        {apercu.isPending ? (
          <p className="cb-note">{t("common.loading")}</p>
        ) : apercu.isError ? (
          <LectureEnEchec ou={OU} lectures={[apercu]} />
        ) : a ? (
          <>
            <div role="tablist" className="cb-sous-onglets">
              <button
                type="button"
                role="tab"
                aria-selected={fichierVu === "ecritures"}
                onClick={() => setFichierVu("ecritures")}
              >
                {t("cab.logiciel.quoi.ecritures")}{" "}
                <span className="num cb-note">{nombre(a.lignes)}</span>
              </button>
              {avecContacts && a.contacts ? (
                <button
                  type="button"
                  role="tab"
                  aria-selected={fichierVu === "contacts"}
                  onClick={() => setFichierVu("contacts")}
                >
                  {t("cab.logiciel.quoi.contacts")}{" "}
                  <span className="num cb-note">{nombre(a.contacts.total)}</span>
                </button>
              ) : null}
            </div>

            <div className="cb-sortie-table" role="table">
              {contactsVus ? (
                <>
                  <div role="row" data-tete data-contacts>
                    {a.contacts!.entete.map((h) => (
                      <span role="columnheader" key={h} className="num">
                        {h}
                      </span>
                    ))}
                  </div>
                  {a.contacts!.apercu.map((l, i) => (
                    <div role="row" key={i} data-contacts>
                      {l.map((v, j) => (
                        <span role="cell" key={j}>
                          {v}
                        </span>
                      ))}
                    </div>
                  ))}
                </>
              ) : (
                <>
                  <div role="row" data-tete data-ecritures>
                    {(
                      [
                        "journal",
                        "date",
                        "reference",
                        "partenaire",
                        "compte",
                        "libelle",
                        "debit",
                        "credit",
                      ] as const
                    ).map((k) => (
                      <span role="columnheader" key={k} data-montant={/it$/.test(k) || undefined}>
                        {t(`cab.logiciel.apercu.col.${k}`)}
                      </span>
                    ))}
                  </div>
                  {a.apercu.map((l, i) => (
                    <div role="row" key={i} data-ecritures>
                      <span role="cell" className="num">
                        {l.journal}
                      </span>
                      <span role="cell" className="num">
                        {dateEnChiffres(l.date, locale)}
                      </span>
                      <span role="cell" className="num">
                        {l.reference}
                      </span>
                      <span role="cell">{l.partenaire}</span>
                      <span role="cell" className="num">
                        {l.compte}
                      </span>
                      <span role="cell">{l.libelle}</span>
                      <span role="cell" className="num" data-montant>
                        {l.debit ? montant(l.debit, locale) : ""}
                      </span>
                      <span role="cell" className="num" data-montant>
                        {l.credit ? montant(l.credit, locale) : ""}
                      </span>
                    </div>
                  ))}
                </>
              )}
            </div>
            {!contactsVus && reste > 0 ? (
              <p className="cb-note num">{t("cab.logiciel.apercu.plus", { count: reste })}</p>
            ) : null}

            <ul className="cb-controles">
              <Controle ok={c!.equilibre} texte={t("cab.logiciel.controle.equilibre")} />
              {logiciel ? (
                <Controle
                  ok={c!.codesManquants === 0 && !c!.planAbsent && !c!.autreLogiciel}
                  texte={t("cab.logiciel.controle.codes", {
                    logiciel: leLogiciel?.libelle ?? logiciel,
                  })}
                />
              ) : null}
              <Controle ok={c!.uniques} texte={t("cab.logiciel.controle.uniques")} />
            </ul>
            {c!.codesManquants > 0 || c!.planAbsent ? (
              <div className="cb-pret" data-ton="am" role="status">
                <p>
                  {c!.planAbsent
                    ? t("cab.logiciel.controle.planAbsent")
                    : t("cab.lots.codesAChoisir", {
                        count: c!.codesManquants,
                        logiciel: leLogiciel?.libelle ?? logiciel ?? "",
                      })}
                </p>
                <button type="button" className="cb-bouton" data-petit onClick={onPlanEtCodes}>
                  {t("cab.logiciel.regler")}
                </button>
              </div>
            ) : null}
            {!c!.equilibre ? (
              <p role="alert" className="cb-note num" data-ton="ko">
                {t("cab.logiciel.controle.desequilibre", {
                  debit: montant(c!.debit, locale),
                  credit: montant(c!.credit, locale),
                })}
              </p>
            ) : null}

            {a.nonRevues > 0 ? (
              <p className="cb-note">
                {t("cab.logiciel.constat.nonRevues", { count: a.nonRevues })}
              </p>
            ) : null}

            <div className="cb-sortie-pied">
              <span className="flex-1" />
              <button
                type="button"
                className="cb-bouton"
                data-plein
                disabled={bloque || exporter.isPending}
                onClick={() => exporter.mutate()}
              >
                <Download className="h-4 w-4" aria-hidden />
                {exporter.isPending
                  ? t("cab.export.generer.enCours")
                  : t("cab.logiciel.exporterLeLot", { lot })}
              </button>
            </div>
            {exporter.isError ? (
              <p role="alert" className="cb-note" data-ton="ko">
                {texteDeLErreur(exporter.error, OU, t("common.error"))}
              </p>
            ) : null}
          </>
        ) : null}
      </section>
    );
  }

  // ------------------------------------------------------------------ Choix
  return (
    <section className="cb-sortie" aria-label={t("cab.logiciel.onglet.exporter")}>
      <LectureEnEchec
        ou={OU}
        lectures={[ecritures, plan, formats, logiciels, exercices, constats]}
      />
      <h2 className="cb-sortie-etape">
        <span className="cb-etape-rond num" aria-hidden>
          1
        </span>
        {t("cab.logiciel.quoi")}
      </h2>
      <div className="cb-sortie-quoi">
        <CarteQuoi
          titre={t("cab.logiciel.quoi.ecritures")}
          nombre={ecritures.isSuccess ? nombre(ids.length) : "…"}
          etiquette={etiquetteDuFichier}
          coche={ecrituresVoulues}
          onCocher={() => setEcrituresVoulues((v) => !v)}
        />
        {contactsPossibles ? (
          <CarteQuoi
            titre={t("cab.logiciel.quoi.contacts")}
            nombre={a?.contacts ? nombre(a.contacts.total) : ids.length === 0 ? "0" : "…"}
            etiquette={etiquetteDuFichier}
            coche={contactsVoulus}
            onCocher={() => setContactsVoulus((v) => !v)}
          />
        ) : null}
        <Link to="/cabinet/bibliotheque" className="cb-sortie-carte" data-lien>
          <b>{t("cab.logiciel.quoi.pieces")}</b>
          <span>
            {t("cab.logiciel.quoi.pieces.ou")}
            <ArrowRight className="h-3.5 w-3.5 rtl:-scale-x-100" aria-hidden />
          </span>
        </Link>
      </div>
      {aSortir.length > 0 ? (
        <button
          type="button"
          className="cb-lien cb-sortie-uneAUne"
          aria-expanded={uneAUne}
          onClick={() => setUneAUne((v) => !v)}
        >
          {t("cab.logiciel.quoi.uneAUne", { count: aSortir.length - ids.length })}
        </button>
      ) : null}
      {uneAUne ? (
        <ul className="cb-sortie-liste">
          {aSortir.map((e) => (
            <li key={e.id}>
              <label>
                <input
                  type="checkbox"
                  className="cb-case"
                  checked={!exclues.has(e.id)}
                  onChange={(x) =>
                    setExclues((s) => {
                      const n = new Set(s);
                      if (x.target.checked) n.delete(e.id);
                      else n.add(e.id);
                      return n;
                    })
                  }
                />
                <span className="num">{e.pieceRef ?? e.numero}</span>
                <span className="cb-sortie-liste-libelle">{e.libelle}</span>
                {e.acceptee === false ? (
                  <small data-ton="ko">{t("cab.lots.rejetee", { motif: e.motif ?? "" })}</small>
                ) : null}
                <span className="num">{montant(e.montant, locale)}</span>
              </label>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="cb-sortie-deux">
        <div>
          <h2 className="cb-sortie-etape">
            <span className="cb-etape-rond num" aria-hidden>
              2
            </span>
            {t("cab.logiciel.periode")}
          </h2>
          <div className="cb-formulaire">
            <div className="cb-biblio-outils" role="group" aria-label={t("cab.logiciel.periode")}>
              {liste.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="cb-puce"
                  aria-pressed={p.id === periode.id}
                  onClick={() => setPeriodeId(p.id)}
                >
                  {p.libelle}
                </button>
              ))}
              <button
                type="button"
                className="cb-puce"
                aria-pressed={periode.id === PERIODE_LIBRE}
                onClick={() => {
                  // On part de la période qu'on regardait : il ne reste qu'à en déplacer les bornes.
                  setBornes({ du: periode.du, au: periode.au });
                  setPeriodeId(PERIODE_LIBRE);
                }}
              >
                {t("cab.logiciel.periode.libre")}
              </button>
            </div>
            {periode.id === PERIODE_LIBRE ? (
              <div className="cb-biblio-outils">
                {(["du", "au"] as const).map((borne) => (
                  <label key={borne} className="cb-logiciel-effet">
                    <span>{t(`cab.logiciel.periode.${borne}`)}</span>
                    <input
                      type="date"
                      className="num"
                      value={bornes[borne]}
                      onChange={(e) =>
                        setBornes((b) => ({ ...b, [borne]: e.target.value || b[borne] }))
                      }
                    />
                  </label>
                ))}
              </div>
            ) : null}
            {aLEnvers ? (
              <p role="alert" className="cb-note" data-ton="ko">
                {t("refus.export.periode_a_l_envers")}
              </p>
            ) : null}
          </div>
        </div>
        <div>
          <h2 className="cb-sortie-etape">
            <span className="cb-etape-rond num" aria-hidden>
              3
            </span>
            {t("cab.logiciel.format")}
          </h2>
          {!plan.isSuccess || !formats.isSuccess ? null : options.length > 0 ? (
            <>
              {logiciel && options.length > 1 ? (
                <div
                  className="cb-biblio-outils"
                  role="group"
                  aria-label={t("cab.logiciel.format.modele")}
                >
                  {options.map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      className="cb-puce"
                      aria-pressed={o.id === format?.id}
                      onClick={() => setFormatChoisi(o.id)}
                    >
                      {o.libelle}
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="cb-biblio-outils" role="group" aria-label={t("cab.logiciel.format")}>
                {fichiers.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    className="cb-puce"
                    aria-pressed={f.actif}
                    onClick={f.choisir}
                  >
                    {f.libelle}
                  </button>
                ))}
                {parametre ? (
                  <button
                    type="button"
                    className="cb-lien"
                    onClick={() => setGererLesFormats(true)}
                  >
                    {t("cab.lots.formats")}
                  </button>
                ) : null}
              </div>
            </>
          ) : (
            <div className="cb-pret" data-ton="am" role="status">
              <p>
                {t("cab.logiciel.format.aucun", {
                  logiciel: leLogiciel?.libelle ?? logiciel ?? "",
                })}
              </p>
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
            </div>
          )}
        </div>
      </div>

      {constats.data ? <Constats constats={constats.data} /> : null}
      {ecritures.isSuccess && aSortir.length === 0 ? (
        <EmptyState>
          {(ecritures.data ?? []).length === 0 ? t("cab.lots.aucune") : t("cab.lots.toutExporte")}
        </EmptyState>
      ) : null}
      {logiciel && codesManquants > 0 ? (
        <div className="cb-pret" data-ton="am" role="status">
          <p>
            {t("cab.lots.codesAChoisir", {
              count: codesManquants,
              logiciel: leLogiciel?.libelle ?? logiciel,
            })}
          </p>
          <button type="button" className="cb-bouton" data-petit onClick={onPlanEtCodes}>
            {t("cab.logiciel.regler")}
          </button>
        </div>
      ) : null}

      <div>
        <button
          type="button"
          className="cb-bouton"
          data-plein
          disabled={!plan.isSuccess || !ecrituresVoulues || ids.length === 0 || !format || aLEnvers}
          onClick={() => {
            setFichierVu("ecritures");
            setVue("apercu");
          }}
        >
          {t("cab.logiciel.voirLApercu")}
          <ArrowRight className="h-4 w-4 rtl:-scale-x-100" aria-hidden />
        </button>
      </div>

      {gererLesFormats ? (
        <FormatsDImport cabinetId={cabinetId} onFermer={() => setGererLesFormats(false)} />
      ) : null}
    </section>
  );
}

/** Ce que le fichier ne dit pas de lui-même : des numéros qui sautent, des dates à venir. */
function Constats({ constats }: { constats: ConstatsDExport }) {
  const { t, locale } = useI18n();
  return (
    <>
      {constats.nonTransmises > 0 ? (
        <p className="cb-note">
          {t("cab.logiciel.constat.nonTransmises", { count: constats.nonTransmises })}
        </p>
      ) : null}
      {constats.aVenir > 0 && constats.derniereDate ? (
        <p className="cb-note" data-ton="am">
          {t("cab.logiciel.constat.aVenir", {
            count: constats.aVenir,
            date: dateEnChiffres(constats.derniereDate, locale),
          })}
        </p>
      ) : null}
      {constats.clotureSaisie ? null : (
        <p className="cb-note">{t("cab.logiciel.constat.anneeCivile")}</p>
      )}
    </>
  );
}

/** Une carte de l'étape « Quoi » : ce qui sort, combien, et sa case. */
function CarteQuoi({
  titre,
  nombre,
  etiquette,
  coche,
  onCocher,
}: {
  titre: string;
  nombre: string;
  etiquette: string;
  coche: boolean;
  onCocher: () => void;
}) {
  return (
    <label className="cb-sortie-carte" data-coche={coche || undefined}>
      <span className="cb-sortie-carte-tete">
        <b>{titre}</b>
        <input type="checkbox" className="cb-case" checked={coche} onChange={onCocher} />
      </span>
      <span className="cb-sortie-carte-nombre">
        <span className="num">{nombre}</span>
        {etiquette ? <span className="cb-etiq num">{etiquette}</span> : null}
      </span>
    </label>
  );
}

/** Un contrôle lu avant le lot : coché quand il tient, marqué sinon. */
function Controle({ ok, texte }: { ok: boolean; texte: string }) {
  return (
    <li className="cb-etiq" data-ton={ok ? "ok" : "ko"}>
      {ok ? <Check className="h-3.5 w-3.5" aria-hidden /> : null}
      {texte}
    </li>
  );
}
