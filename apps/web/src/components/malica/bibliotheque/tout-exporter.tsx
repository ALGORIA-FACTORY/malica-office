/**
 * « Tout exporter » de la bibliothèque (prototype « parcours organisé ») : les pièces de tous les
 * clients pour une période, en un seul ZIP qui contient l'archive de chaque client. Chaque client
 * passe par le même chemin que son propre « Télécharger le dossier » : son archive, puis sa ligne
 * au journal des sorties. Les écritures, elles, partent par Logiciel.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Download } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { enregistrerUnFichier } from "@/capabilities/enregistrer-un-fichier";
import { FenetreDuGeste } from "@/components/malica/fenetre-du-geste";
import { LectureEnEchec, type LectureSuivie } from "@/components/malica/lecture-en-echec";
import { CLE_DES_SORTIES } from "@/hooks/use-impression";
import { useI18n } from "@/i18n";
import { archiverUnClient, nomDArchive } from "@/lib/archive-d-un-client";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { office } from "@/verticals/malica-office/composition";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";

/** Aucune pièce à exporter pour la période : dit par l'écran, pas une panne. */
class RienAExporter extends Error {}

export interface ClientAExporter {
  id: string;
  nom: string;
  /** Les pièces du client par mois, tirées de son sommaire ; `null` : le sommaire n'est pas lu. */
  parMois: ReadonlyMap<string, number> | null;
}

/** Les clients dont le sommaire n'est pas lu, nommés ; rien quand tous le sont. */
export function ClientsNonLus({ noms }: { noms: readonly string[] }) {
  const { t, locale } = useI18n();
  if (noms.length === 0) return null;
  return (
    <p className="cb-note">
      {t("cab.biblio.tout.nonLus")} {new Intl.ListFormat(locale).format(noms)}
    </p>
  );
}

export function ToutExporter({
  cabinetId,
  clients,
  lectures,
  mois,
}: {
  cabinetId: string;
  clients: readonly ClientAExporter[];
  /** Les sommaires d'où viennent ces comptes : ceux qui ont échoué se relisent d'ici. */
  lectures: readonly LectureSuivie[];
  /** Les mois proposés, du plus ancien au plus récent. */
  mois: readonly string[];
}) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const [ouvert, setOuvert] = useState(false);
  const [periode, setPeriode] = useState(mois[mois.length - 1] ?? "");
  const [progression, setProgression] = useState<{ n: number; total: number } | null>(null);
  const arret = useRef<AbortController | null>(null);
  useEffect(() => () => arret.current?.abort(), []);

  const concernes = clients.filter((c) => (c.parMois?.get(periode) ?? 0) > 0);
  const nbPieces = concernes.reduce((n, c) => n + (c.parMois?.get(periode) ?? 0), 0);
  // Un client non lu manquerait au ZIP sans un mot : on relit, ou on accepte de partir sans lui.
  const nonLus = clients.filter((c) => c.parMois === null);
  const enLecture = nonLus.length > 0 && lectures.some((l) => l.isFetching);
  const [accordPour, setAccordPour] = useState("");
  const cleDesNonLus = nonLus.map((c) => c.id).join("|");
  const accorde = accordPour === cleDesNonLus;
  const nomDuMois = (m: string) =>
    new Intl.DateTimeFormat(langueDesNombres(locale), {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${m}-01T00:00:00Z`));

  const exporter = useMutation({
    mutationFn: async () => {
      const controle = new AbortController();
      arret.current = controle;
      const { Zip, ZipPassThrough } = await import("fflate");
      const morceaux: Uint8Array[] = [];
      let panne: unknown = null;
      let fin: () => void = () => undefined;
      const termine = new Promise<void>((r) => (fin = r));
      const zip = new Zip((erreur, morceau, final) => {
        if (erreur) panne ??= erreur;
        else morceaux.push(morceau);
        if (final || erreur) fin();
      });
      const references: string[] = [];
      for (const [i, c] of concernes.entries()) {
        setProgression({ n: i, total: concernes.length });
        // La période est le mois de classement, celui que les cartes et le sommaire comptent.
        const pieces = (await office().supervision.documents(cabinetId, c.id, periode)).map(
          (d) => d.id,
        );
        if (pieces.length === 0) continue;
        const { archive, reference } = await archiverUnClient(
          cabinetId,
          c.id,
          pieces,
          locale,
          () => undefined,
          controle.signal,
        );
        references.push(reference);
        const f = new ZipPassThrough(`${nomDArchive(c.nom, c.id)}_${periode}.zip`);
        zip.add(f);
        f.push(new Uint8Array(await archive.arrayBuffer()), true);
        if (panne) throw panne;
      }
      if (references.length === 0) throw new RienAExporter();
      zip.end();
      await termine;
      if (panne) throw panne;
      setProgression({ n: concernes.length, total: concernes.length });
      const { chemin } = await enregistrerUnFichier(
        new Blob(morceaux as BlobPart[], { type: "application/zip" }),
        `Bibliotheque_${periode}.zip`,
      );
      return { chemin, references };
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: [CLE_DES_SORTIES] }),
  });

  const fermer = () => {
    arret.current?.abort();
    setOuvert(false);
  };
  const panne = exporter.isError && !arret.current?.signal.aborted ? exporter.error : null;

  return (
    <>
      <button
        type="button"
        className="cb-bouton"
        onClick={() => {
          exporter.reset();
          setProgression(null);
          setAccordPour("");
          setOuvert(true);
        }}
      >
        <Download className="h-4 w-4" aria-hidden />
        {t("cab.biblio.toutExporter")}
      </button>
      {ouvert ? (
        <FenetreDuGeste titre={t("cab.biblio.tout.titre")} onFermer={fermer}>
          <div className="flex flex-col gap-4">
            <p className="text-[13px] text-muted-foreground">{t("cab.biblio.tout.journal")}</p>
            <label className="flex flex-col gap-1.5 text-[13px]">
              <span className="font-medium">{t("cab.biblio.tout.periode")}</span>
              <select
                className="cb-champ"
                value={periode}
                disabled={exporter.isPending}
                onChange={(e) => setPeriode(e.target.value)}
              >
                {[...mois].reverse().map((m) => (
                  <option key={m} value={m}>
                    {nomDuMois(m)}
                  </option>
                ))}
              </select>
            </label>
            {nbPieces > 0 || nonLus.length === 0 ? (
              <p className="num text-[14px]">
                {nbPieces > 0
                  ? t("cab.biblio.tout.compte", {
                      pieces: t("cab.biblio.resume.pieces", { count: nbPieces }),
                      clients: t("cab.biblio.resume.clients", { count: concernes.length }),
                    })
                  : t("cab.biblio.tout.vide")}
              </p>
            ) : null}
            {nonLus.length > 0 ? (
              <div className="flex flex-col gap-2">
                <ClientsNonLus noms={nonLus.map((c) => c.nom)} />
                <LectureEnEchec lectures={lectures} ou="bibliothèque" surface="comptabilite" />
                {enLecture ? (
                  <p role="status" className="cb-note">
                    {t("common.loading")}
                  </p>
                ) : nbPieces > 0 ? (
                  <label className="flex items-center gap-2 text-[13px]">
                    <input
                      type="checkbox"
                      className="cb-case"
                      checked={accorde}
                      disabled={exporter.isPending}
                      onChange={(e) => setAccordPour(e.target.checked ? cleDesNonLus : "")}
                    />
                    {t("cab.biblio.tout.sansEux")}
                  </label>
                ) : null}
              </div>
            ) : null}
            {progression && exporter.isPending ? (
              <p role="status" className="num text-[13px]">
                {t("cab.biblio.tout.progression", progression)}
              </p>
            ) : null}
            {exporter.isSuccess ? (
              <p role="status" className="text-[13px] text-etat-ok">
                {exporter.data.chemin ?? t("cab.biblio.saved")}{" "}
                {exporter.data.references
                  .map((reference) => t("cab.biblio.sortie.inscrite", { reference }))
                  .join(" ")}
              </p>
            ) : null}
            {panne ? (
              <p role="alert" className="text-[13px] text-etat-stop">
                {panne instanceof RienAExporter
                  ? t("cab.biblio.tout.vide")
                  : texteDeLErreur(panne, "bibliothèque", t("cab.biblio.error"))}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Link to="/cabinet/export" search={{ onglet: "historique" }} className="cb-lien">
                {t("cab.biblio.tout.historique")}
              </Link>
              <button
                type="button"
                className="cb-bouton"
                data-plein=""
                disabled={nbPieces === 0 || exporter.isPending || enLecture || !accorde}
                onClick={() => exporter.mutate()}
              >
                <Download className="h-4 w-4" aria-hidden />
                {exporter.isPending ? t("common.loading") : t("cab.biblio.tout.zip")}
              </button>
            </div>
          </div>
        </FenetreDuGeste>
      ) : null}
    </>
  );
}
