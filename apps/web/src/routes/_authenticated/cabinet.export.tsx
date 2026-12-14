/**
 * Logiciel — les écritures sortent vers le logiciel comptable, sans verrou.
 *
 * Trois onglets (maquette validée du 14 décembre 2026) : Exporter (les lots d'un client, ou
 * l'export d'un exercice), Historique (ce qui est sorti), Plan et codes (le logiciel du client,
 * son plan importé, la traduction des codes). Les clients se choisissent au-dessus des trois.
 *
 * ============================================================== POURQUOI
 *
 * Un cabinet qui ne peut pas partir n'est pas un client, c'est un otage. Cet
 * écran ne montre rien qu'il n'ait lu : les mandats viennent des engagements,
 * les exercices de la clôture inscrite sur la fiche, la taille du fichier
 * qui serait produit — calculée sur son contenu, pas estimée.
 *
 * Le fichier ne transite par aucun serveur de fichiers : l'API rend son
 * contenu, le navigateur en fait un téléchargement. Ce qui reste en base est
 * le fait daté — format, période, lignes, taille, empreinte — et il ne
 * s'efface pas.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Download } from "lucide-react";
import { useMemo, useState } from "react";

import { useCabinet, useMalicaPanel } from "@/components/malica/cabinet-context";
import { LotsDEcritures } from "@/components/malica/lots-d-ecritures";
import { PlanEtCodes } from "@/components/malica/plan-du-logiciel";
import { EmptyState, MalicaNote } from "@/components/malica/office-ui";
import { useI18n } from "@/i18n";
import type { MessageKey } from "@/i18n";
import { enregistrerUnFichier } from "@/capabilities/enregistrer-un-fichier";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { office } from "@/verticals/malica-office/composition";
import type { ExportGenere, ExportRecent, FormatExport } from "@malica/socle/ports/repositories";

export const Route = createFileRoute("/_authenticated/cabinet/export")({
  head: () => ({
    meta: [
      { title: "Logiciel — Malica Office" },
      {
        name: "description",
        content:
          "Les écritures comptabilisées de vos mandats, au format légal ou tabulé, horodatées avec leur pack de rattachement.",
      },
      { property: "og:title", content: "Logiciel — Malica Office" },
      {
        property: "og:description",
        content:
          "Sortie de données de la comptabilité : écritures à 18 colonnes, CSV des écritures, CSV du plan.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: CabinetExport,
});

const FORMATS: ReadonlyArray<{ code: FormatExport; label: MessageKey; hint: MessageKey }> = [
  { code: "fec", label: "cab.export.format.fec", hint: "cab.export.format.fec.hint" },
  {
    code: "csv_ecritures",
    label: "cab.export.format.csv_ecritures",
    hint: "cab.export.format.csv_ecritures.hint",
  },
  {
    code: "csv_plan",
    label: "cab.export.format.csv_plan",
    hint: "cab.export.format.csv_plan.hint",
  },
];
/**
 * Le libellé de chaque format du relevé : ceux qu'on choisit ici, dérivés de
 * la liste, et ceux du journal du jour, exportés depuis son écran.
 */
const LIBELLE_DU_FORMAT: Record<ExportRecent["format"], MessageKey> = {
  ...(Object.fromEntries(FORMATS.map((f) => [f.code, f.label])) as Record<
    FormatExport,
    MessageKey
  >),
  journal_csv: "cab.export.format.journal_csv",
  journal_xlsx: "cab.export.format.journal_xlsx",
  format_d_import: "cab.export.format.format_d_import",
};
const ONGLETS = [
  { id: "exporter", titre: "cab.logiciel.onglet.exporter" },
  { id: "historique", titre: "cab.logiciel.onglet.historique" },
  { id: "plan", titre: "cab.logiciel.onglet.plan" },
] as const satisfies ReadonlyArray<{ id: string; titre: MessageKey }>;
type Onglet = (typeof ONGLETS)[number]["id"];

const OCTETS_PAR_PALIER = 1024;
const UNITES = ["byte", "kilobyte", "megabyte", "gigabyte"] as const;

/** Un nombre d'octets dans la langue du lecteur : l'unité se choisit, elle ne s'écrit pas. */
function tailleLisible(octets: number, locale: string): string {
  let valeur = octets;
  let palier = 0;
  while (valeur >= OCTETS_PAR_PALIER && palier < UNITES.length - 1) {
    valeur /= OCTETS_PAR_PALIER;
    palier += 1;
  }
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit: UNITES[palier],
    maximumFractionDigits: palier === 0 ? 0 : 1,
  }).format(valeur);
}

/**
 * Le contenu rendu par l'API devient un fichier du poste — aucun serveur de
 * fichiers. Par la seule porte qui remet un fichier : dans la coque native
 * aussi, et sans jamais écraser un export précédent du même nom.
 */
function telecharger(e: ExportGenere) {
  return enregistrerUnFichier(new Blob([e.contenu], { type: e.typeMime }), e.nomDeFichier);
}

function CabinetExport() {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();
  const [client, setClient] = useState<string>("");
  const [exercice, setExercice] = useState<number | null>(null);
  const [format, setFormat] = useState<FormatExport>("csv_ecritures");
  const [erreur, setErreur] = useState<string | null>(null);
  const [dernier, setDernier] = useState<ExportGenere | null>(null);
  const [onglet, setOnglet] = useState<Onglet>("exporter");

  const clients = useQuery({
    queryKey: ["cab-clients", org.id],
    queryFn: () => office().supervision.listClients(org.id),
  });
  const pack = useQuery({
    queryKey: ["ref-pack", org.jurisdiction],
    queryFn: () => office().referential.activePack(org.jurisdiction),
  });
  const exercices = useQuery({
    queryKey: ["cab-export-exercices", org.id, client],
    queryFn: () => office().exports.exercices(org.id, client || null),
  });
  const historique = useQuery({
    queryKey: ["cab-exports", org.id],
    queryFn: () => office().exports.historique(org.id),
  });

  // Seuls les mandats en cours s'exportent : c'est la même frontière que la RLS.
  const mandats = useMemo(
    () => (clients.data ?? []).filter((c) => c.engagementStatus === "actif"),
    [clients.data],
  );

  // L'exercice retenu : celui qu'on a choisi s'il existe encore pour ce
  // périmètre, sinon celui en cours, sinon le plus récent.
  const choisi = useMemo(() => {
    const liste = exercices.data ?? [];
    return (
      liste.find((e) => e.exercice === exercice) ?? liste.find((e) => !e.clos) ?? liste[0] ?? null
    );
  }, [exercices.data, exercice]);
  const today = new Date().toISOString().slice(0, 10);
  const du = choisi?.du ?? null;
  const au = choisi ? (choisi.clos ? choisi.au : today) : null;

  // Le FEC se produit dossier par dossier : sans client, il n'est pas proposé.
  const formatActif: FormatExport = format === "fec" && !client ? "csv_ecritures" : format;

  const estimation = useQuery({
    queryKey: ["cab-export-estimation", org.id, client, du, au, formatActif],
    queryFn: () => office().exports.estimer(org.id, client || null, du!, au!, formatActif),
    enabled: du !== null && au !== null && Boolean(pack.data),
  });

  const generer = useMutation({
    mutationFn: () => office().exports.generer(org.id, client || null, du!, au!, formatActif),
    onMutate: () => {
      setErreur(null);
      setDernier(null);
    },
    onSuccess: async (r) => {
      setDernier(r);
      await telecharger(r);
      void qc.invalidateQueries({ queryKey: ["cab-exports", org.id] });
    },
    onError: (e) => setErreur(texteDeLErreur(e, "export : génération", t("cab.export.erreur"))),
  });

  const versionDuPack = pack.data ? `${org.jurisdiction} ${pack.data.version}` : null;
  useMalicaPanel(
    <MalicaNote kicker={t("cab.export.panel.kicker")}>
      {versionDuPack
        ? t("cab.export.panel", { pack: versionDuPack })
        : t("cab.export.panel.sansPack")}
    </MalicaNote>,
    [locale, versionDuPack],
  );

  const dateCourte = (iso: string) =>
    new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", timeZone: "UTC" }).format(
      new Date(`${iso.slice(0, 10)}T00:00:00Z`),
    );
  const dateLongue = (iso: string) =>
    new Intl.DateTimeFormat(locale, {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
  const dateEtHeure = (iso: string) =>
    new Intl.DateTimeFormat(locale, {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  const nombre = (n: number) => new Intl.NumberFormat(locale).format(n);

  const libelleExercice = (e: { exercice: number; du: string; au: string; clos: boolean }) =>
    e.clos
      ? t("cab.export.exercice.clos", { exercice: e.exercice })
      : t("cab.export.exercice.enCours", {
          exercice: e.exercice,
          du: dateCourte(e.du),
          au: dateCourte(today),
        });

  const pret =
    du !== null &&
    au !== null &&
    Boolean(pack.data) &&
    !generer.isPending &&
    estimation.isSuccess &&
    !estimation.isFetching &&
    estimation.data.lignes > 0 &&
    mandats.length > 0;

  return (
    <div className="cb-page">
      {/* ---- l'en-tête */}
      <header className="cb-entete">
        <div>
          <h1 className="cb-titre">{t("cab.export.title")}</h1>
          <p className="cb-surtitre">{t("cab.export.lede")}</p>
        </div>
      </header>

      {/* ---- le client, puis les trois onglets */}
      <section className="cb-export-carte" aria-label={t("cab.export.client")}>
        <h2 className="cb-export-etiquette">{t("cab.export.client")}</h2>
        <div className="cb-biblio-outils" role="group" aria-label={t("cab.export.client")}>
          <button
            type="button"
            className="cb-puce"
            aria-pressed={client === ""}
            onClick={() => setClient("")}
          >
            {t("cab.export.tous", { n: nombre(mandats.length) })}
          </button>
          {mandats.map((c) => (
            <button
              key={c.tenantId}
              type="button"
              className="cb-puce"
              aria-pressed={client === c.tenantId}
              onClick={() => setClient(c.tenantId)}
            >
              {c.name}
            </button>
          ))}
        </div>
      </section>

      <div role="tablist" className="cb-sous-onglets">
        {ONGLETS.map((o) => (
          <button
            key={o.id}
            type="button"
            role="tab"
            aria-selected={onglet === o.id}
            onClick={() => setOnglet(o.id)}
          >
            {t(o.titre)}
          </button>
        ))}
      </div>

      {onglet === "plan" ? (
        client ? (
          <PlanEtCodes cabinetId={org.id} clientId={client} />
        ) : (
          <EmptyState>{t("cab.logiciel.choisirUnClient")}</EmptyState>
        )
      ) : null}

      {onglet === "exporter" ? (
        <>
          {/* ---- exercice, destination */}
          <div className="cb-export-choix">
            <section className="cb-export-carte">
              <label>
                <span className="cb-export-etiquette">{t("cab.export.exercice")}</span>
                <select
                  value={choisi?.exercice ?? ""}
                  onChange={(e) => setExercice(Number(e.target.value))}
                  aria-label={t("cab.export.exercice")}
                  disabled={!choisi}
                  className="cb-export-select num"
                >
                  {(exercices.data ?? []).map((e) => (
                    <option key={e.exercice} value={e.exercice}>
                      {libelleExercice(e)}
                    </option>
                  ))}
                </select>
              </label>
              {exercices.isFetched && (exercices.data ?? []).length === 0 ? (
                <p className="cb-note">{t("cab.export.exercice.aucun")}</p>
              ) : null}
              {client && choisi && !choisi.clotureConnue ? (
                <p className="cb-note">{t("cab.export.exercice.civil")}</p>
              ) : null}
            </section>
            <section className="cb-export-carte" aria-label={t("cab.export.format")}>
              <h2 className="cb-export-etiquette">{t("cab.export.format")}</h2>
              <div className="cb-biblio-outils">
                {FORMATS.map((f) => {
                  const indisponible = f.code === "fec" && !client;
                  return (
                    <button
                      key={f.code}
                      type="button"
                      className="cb-puce"
                      disabled={indisponible}
                      aria-pressed={formatActif === f.code}
                      title={t(f.hint)}
                      onClick={() => setFormat(f.code)}
                    >
                      {t(f.label)}
                    </button>
                  );
                })}
              </div>
              {!client ? <p className="cb-note">{t("cab.export.format.fec.unDossier")}</p> : null}
            </section>
          </div>

          {/* ---- les lots d'écritures d'un client : cochées, numérotées, import confirmé */}
          {client && du && au && formatActif !== "csv_plan" ? (
            <LotsDEcritures
              cabinetId={org.id}
              clientId={client}
              du={du}
              au={au}
              format={formatActif}
              onPlanEtCodes={() => setOnglet("plan")}
            />
          ) : (
            <section className="cb-export-carte cb-export-generer">
              <span className="num cb-note">
                {estimation.data
                  ? estimation.data.lignes === 0
                    ? t("cab.export.taille.vide")
                    : t("cab.export.taille", {
                        count: estimation.data.lignes,
                        lignes: nombre(estimation.data.lignes),
                        taille: tailleLisible(estimation.data.taille, locale),
                      })
                  : estimation.isFetching
                    ? t("cab.export.taille.calcul")
                    : ""}
              </span>
              <span className="flex-1" />
              <button
                type="button"
                className="cb-bouton"
                data-plein
                disabled={!pret}
                onClick={() => generer.mutate()}
              >
                <Download className="h-4 w-4" aria-hidden />
                {generer.isPending ? t("cab.export.generer.enCours") : t("cab.export.generer")}
              </button>
              {erreur ? (
                <p role="alert" className="cb-note cb-export-plein" data-ton="ko">
                  {erreur}
                </p>
              ) : null}
              {dernier ? (
                <p role="status" className="cb-note num cb-export-plein" data-ton="ok">
                  {t("cab.export.fait", {
                    fichier: dernier.nomDeFichier,
                    taille: tailleLisible(dernier.taille, locale),
                  })}
                </p>
              ) : null}
            </section>
          )}
        </>
      ) : null}

      {/* ---- l'historique : ce qui est sorti */}
      {onglet === "historique" ? (
        <section className="cb-export-carte cb-export-recents">
          <h2 className="cb-export-etiquette">
            {t("cab.export.recents")} <span className="num">{(historique.data ?? []).length}</span>
          </h2>
          {historique.isPending ? (
            <p className="cb-note">{t("common.loading")}</p>
          ) : (historique.data ?? []).length === 0 ? (
            <EmptyState>{t("cab.export.recents.vide")}</EmptyState>
          ) : (
            <ul>
              {(historique.data ?? []).map((h) => (
                <li key={h.id}>
                  <span>
                    <b>
                      {t("cab.export.recents.libelle", {
                        format: t(LIBELLE_DU_FORMAT[h.format]),
                        perimetre: h.clientNom ?? t("cab.export.recents.tous"),
                      })}
                    </b>
                    <small className="num">
                      {t("cab.export.recents.periode", {
                        du: dateLongue(h.du),
                        au: dateLongue(h.au),
                      })}
                      {" · "}
                      {dateEtHeure(h.createdAt)} ·{" "}
                      {h.auteur ?? t("cab.export.recents.auteur.inconnu")}
                    </small>
                  </span>
                  <span className="num cb-note">
                    {t("cab.export.taille", {
                      count: h.lignes,
                      lignes: nombre(h.lignes),
                      taille: tailleLisible(h.taille, locale),
                    })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {versionDuPack ? (
        <p className="cb-note">{t("cab.export.source", { pack: versionDuPack })}</p>
      ) : null}
    </div>
  );
}
