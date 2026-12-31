/**
 * Logiciel › Historique, pour un client (maquette L4 du 14 décembre 2026).
 *
 * Les lots du client, du plus récent au plus ancien : leur période, leurs fichiers, qui les a
 * sortis et quand, et leur état. Un lot qui attend se constate d'un geste : « Tout importé »,
 * que la personne confirme parce qu'il ne se reprend pas, ou « En partie » avec les écritures rejetées et leur motif — elles repartent au lot suivant.
 * Le téléchargement rend les mêmes fichiers, sans lot nouveau, et dit si leur empreinte a
 * changé. Le journal est en ajout seul : rien ne s'efface.
 */
import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import type { ExportGenere, LotDEcritures } from "@malica/socle/ports/repositories";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { zipSync } from "fflate";
import { useState } from "react";

import { enregistrerUnFichier } from "@/capabilities/enregistrer-un-fichier";
import { FenetreDuGeste } from "@/components/malica/fenetre-du-geste";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { EmptyState } from "@/components/malica/office-ui";
import { useI18n, type MessageKey } from "@/i18n";
import { codeDuLot } from "@/lib/code-du-lot";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { dateEnChiffres } from "@/lib/lisible";
import { octetsDUnExport } from "@/lib/octets-d-un-export";
import { office } from "@/verticals/malica-office/composition";

const OU = "components/malica/historique-des-lots";

const FILTRES = [
  { id: "tous", mot: "cab.logiciel.historique.tous" },
  { id: "aConfirmer", mot: "cab.logiciel.historique.aConfirmer" },
  { id: "enPartie", mot: "cab.logiciel.historique.enPartie" },
  { id: "importe", mot: "cab.logiciel.historique.importe" },
] as const satisfies ReadonlyArray<{ id: string; mot: MessageKey }>;
type Filtre = (typeof FILTRES)[number]["id"];

const FILTRE_DU_STATUT: Readonly<Record<LotDEcritures["statut"], Filtre>> = {
  exportee: "aConfirmer",
  partielle: "enPartie",
  rejetee: "enPartie",
  confirmee: "importe",
};

const ETAT: Readonly<Record<LotDEcritures["statut"], { mot: MessageKey; ton: string }>> = {
  exportee: { mot: "cab.logiciel.historique.aConfirmer", ton: "az" },
  partielle: { mot: "cab.logiciel.historique.enPartie", ton: "am" },
  rejetee: { mot: "cab.lots.statut.rejetee", ton: "ko" },
  confirmee: { mot: "cab.logiciel.historique.importe", ton: "ok" },
};

/** La période d'un lot : son mois quand il tient dans un mois, sinon ses deux dates. */
function periodeDuLot(l: LotDEcritures, locale: string): string {
  if (l.du.slice(0, 7) === l.au.slice(0, 7)) {
    const mois = new Intl.DateTimeFormat(langueDesNombres(locale), {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${l.du}T00:00:00Z`));
    return mois.charAt(0).toLocaleUpperCase(locale) + mois.slice(1);
  }
  return `${dateEnChiffres(l.du, locale)} – ${dateEnChiffres(l.au, locale)}`;
}

/** Les lots d’un client et leur état ; un lot qui attend se constate d’ici. */
export function HistoriqueDesLots({
  cabinetId,
  clientId,
}: {
  cabinetId: string;
  clientId: string;
}) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const [filtre, setFiltre] = useState<Filtre>("tous");
  const [aConfirmer, setAConfirmer] = useState<LotDEcritures | null>(null);
  const [toutArrive, setToutArrive] = useState<LotDEcritures | null>(null);
  const [dit, setDit] = useState<{ ok: boolean; texte: string } | null>(null);

  const lots = useQuery({
    queryKey: ["cab-lots", cabinetId, clientId],
    queryFn: () => office().exports.lots(cabinetId, clientId),
  });
  const avecContacts = (l: LotDEcritures) => l.contacts;
  const rafraichir = () => {
    void qc.invalidateQueries({ queryKey: ["cab-lots", cabinetId, clientId] });
    void qc.invalidateQueries({ queryKey: ["cab-lots-ecritures", cabinetId, clientId] });
  };

  const toutImporte = useMutation({
    mutationFn: (l: LotDEcritures) => office().exports.confirmerImport(l.id, [], null),
    onMutate: () => setDit(null),
    onSuccess: (_, l) => {
      setToutArrive(null);
      setDit({
        ok: true,
        texte: t("cab.lots.confirme.tout", { numero: codeDuLot(l.numero) }),
      });
      rafraichir();
    },
  });

  const telecharger = useMutation({
    mutationFn: async (l: LotDEcritures) => {
      const ecritures = await office().exports.retelechargerLot(cabinetId, l.id);
      const contacts = avecContacts(l)
        ? await office().exports.contactsDuLot(cabinetId, l.id)
        : null;
      return { l, ecritures, contacts };
    },
    onMutate: () => setDit(null),
    onSuccess: async ({ l, ecritures, contacts }) => {
      setDit({
        ok: ecritures.identique || ecritures.ancienneNumerotation,
        texte: t(
          ecritures.identique
            ? "cab.lots.retelecharge.identique"
            : ecritures.ancienneNumerotation
              ? "cab.lots.retelecharge.ancienne"
              : "cab.lots.retelecharge.change",
          { empreinte: ecritures.empreinte.slice(0, 12) },
        ),
      });
      const fichiers: ExportGenere[] = contacts ? [ecritures, contacts] : [ecritures];
      if (fichiers.length === 1) {
        await enregistrerUnFichier(
          new Blob([octetsDUnExport(ecritures)], { type: ecritures.typeMime }),
          ecritures.nomDeFichier,
        );
        return;
      }
      const zip = zipSync(
        Object.fromEntries(fichiers.map((f) => [f.nomDeFichier, octetsDUnExport(f)])),
      );
      await enregistrerUnFichier(
        new Blob([zip], { type: "application/zip" }),
        `lot-${codeDuLot(l.numero)}.zip`,
      );
    },
    onError: (e) => setDit({ ok: false, texte: texteDeLErreur(e, OU, t("common.error")) }),
  });

  const tous = lots.data ?? [];
  const montres =
    filtre === "tous" ? tous : tous.filter((l) => FILTRE_DU_STATUT[l.statut] === filtre);

  return (
    <section className="cb-sortie" aria-label={t("cab.logiciel.onglet.historique")}>
      <div
        className="cb-biblio-outils"
        role="group"
        aria-label={t("cab.logiciel.onglet.historique")}
      >
        {FILTRES.map((f) => (
          <button
            key={f.id}
            type="button"
            className="cb-puce"
            aria-pressed={filtre === f.id}
            onClick={() => setFiltre(f.id)}
          >
            {t(f.mot)}
          </button>
        ))}
      </div>

      {lots.isPending ? (
        <p className="cb-note">{t("common.loading")}</p>
      ) : lots.isError ? (
        <LectureEnEchec ou={OU} lectures={[lots]} />
      ) : montres.length === 0 ? (
        <EmptyState>{t("cab.lots.liste.vide")}</EmptyState>
      ) : (
        <div className="cb-historique" role="table">
          <div role="row" data-tete>
            {(["lot", "periode", "fichiers", "le", "par", "etat"] as const).map((k) => (
              <span role="columnheader" key={k}>
                {t(`cab.logiciel.historique.col.${k}`)}
              </span>
            ))}
            <span role="columnheader" className="sr-only">
              {t("cab.logiciel.historique.col.gestes")}
            </span>
          </div>
          {montres.map((l) => {
            const n = avecContacts(l) ? 2 : 1;
            return (
              <div role="row" key={l.id} data-attend={l.statut === "exportee" || undefined}>
                <span role="cell" className="num">
                  <b>{t("cab.logiciel.lot", { numero: codeDuLot(l.numero) })}</b>
                </span>
                <span role="cell">{periodeDuLot(l, locale)}</span>
                <span role="cell">
                  {t(
                    n === 2
                      ? "cab.logiciel.historique.fichiersZip"
                      : "cab.logiciel.historique.fichier",
                    {
                      count: n,
                    },
                  )}
                </span>
                <span role="cell" className="num">
                  {dateEnChiffres(l.creeLe.slice(0, 10), locale)}
                </span>
                <span role="cell">{l.parNom ?? ""}</span>
                <span role="cell">
                  <span className="cb-etiq" data-ton={ETAT[l.statut].ton}>
                    {l.statut === "partielle"
                      ? t("cab.lots.statut.partielle.detail", {
                          acceptees: l.acceptees ?? 0,
                          total: l.ecritures,
                        })
                      : t(ETAT[l.statut].mot)}
                  </span>
                </span>
                <span role="cell" className="cb-historique-gestes">
                  {l.statut === "exportee" ? (
                    <>
                      <button
                        type="button"
                        className="cb-bouton"
                        data-petit
                        data-plein
                        onClick={() => {
                          toutImporte.reset();
                          setToutArrive(l);
                        }}
                      >
                        {t("cab.logiciel.historique.toutImporte")}
                      </button>
                      <button
                        type="button"
                        className="cb-bouton"
                        data-petit
                        onClick={() => setAConfirmer(l)}
                      >
                        {t("cab.logiciel.historique.enPartie")}
                      </button>
                    </>
                  ) : null}
                  <button
                    type="button"
                    className="cb-bouton"
                    data-petit
                    data-rond
                    aria-label={t("cab.logiciel.historique.telecharger", {
                      lot: t("cab.logiciel.lot", { numero: codeDuLot(l.numero) }),
                    })}
                    disabled={telecharger.isPending}
                    onClick={() => telecharger.mutate(l)}
                  >
                    <Download className="h-4 w-4" aria-hidden />
                  </button>
                </span>
              </div>
            );
          })}
        </div>
      )}
      {dit ? (
        <p
          role={dit.ok ? "status" : "alert"}
          className="cb-note num"
          data-ton={dit.ok ? "ok" : "ko"}
        >
          {dit.texte}
        </p>
      ) : null}

      {toutArrive ? (
        <FenetreDuGeste
          titre={t("cab.lots.confirmer.titre", { numero: codeDuLot(toutArrive.numero) })}
          lede={t("cab.lots.toutImporte.lede", { count: toutArrive.ecritures })}
          onFermer={() => setToutArrive(null)}
        >
          {toutImporte.isError ? (
            <p role="alert" className="cb-note" data-ton="ko">
              {texteDeLErreur(toutImporte.error, OU, t("common.error"))}
            </p>
          ) : null}
          <div className="cb-sortie-pied">
            <span className="flex-1" />
            <button type="button" className="cb-bouton" onClick={() => setToutArrive(null)}>
              {t("cab.lots.annuler")}
            </button>
            <button
              type="button"
              className="cb-bouton"
              data-plein
              disabled={toutImporte.isPending}
              onClick={() => toutImporte.mutate(toutArrive)}
            >
              {t("cab.lots.confirmer.valider")}
            </button>
          </div>
        </FenetreDuGeste>
      ) : null}
      {aConfirmer ? (
        <ImportEnPartie
          cabinetId={cabinetId}
          clientId={clientId}
          lot={aConfirmer}
          onFermer={() => setAConfirmer(null)}
          onConfirme={(texte) => {
            setAConfirmer(null);
            setDit({ ok: true, texte });
            rafraichir();
          }}
        />
      ) : null}
    </section>
  );
}

/** Un import en partie : les écritures que le logiciel a rejetées, et pourquoi. */
function ImportEnPartie({
  cabinetId,
  clientId,
  lot,
  onFermer,
  onConfirme,
}: {
  cabinetId: string;
  clientId: string;
  lot: LotDEcritures;
  onFermer: () => void;
  onConfirme: (texte: string) => void;
}) {
  const { t } = useI18n();
  const [rejetees, setRejetees] = useState<ReadonlySet<string>>(new Set());
  const [motif, setMotif] = useState("");
  const ecritures = useQuery({
    queryKey: ["cab-lots-ecritures", cabinetId, clientId, lot.du, lot.au],
    queryFn: () => office().exports.ecrituresALexporter(cabinetId, clientId, lot.du, lot.au),
  });
  const libelleDe = (id: string) => {
    const e = (ecritures.data ?? []).find((x) => x.id === id);
    return e ? `${e.pieceRef ?? e.numero} · ${e.libelle}` : id.slice(0, 8);
  };
  const confirmer = useMutation({
    mutationFn: () => office().exports.confirmerImport(lot.id, [...rejetees], motif),
    onSuccess: () =>
      onConfirme(
        t("cab.lots.confirme.partiel", { numero: codeDuLot(lot.numero), count: rejetees.size }),
      ),
  });
  return (
    <FenetreDuGeste
      titre={t("cab.lots.confirmer.titre", { numero: codeDuLot(lot.numero) })}
      lede={t("cab.logiciel.historique.enPartie.lede")}
      onFermer={onFermer}
    >
      <LectureEnEchec ou={OU} lectures={[ecritures]} />
      <ul className="cb-sortie-liste">
        {lot.ids.map((id) => (
          <li key={id}>
            <label>
              <input
                type="checkbox"
                className="cb-case"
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
              <span className="cb-sortie-liste-libelle">{libelleDe(id)}</span>
            </label>
          </li>
        ))}
      </ul>
      <label className="cb-champ-bloc">
        <span>{t("cab.lots.confirmer.motif")}</span>
        <textarea value={motif} onChange={(e) => setMotif(e.target.value)} rows={3} />
      </label>
      {confirmer.isError ? (
        <p role="alert" className="cb-note" data-ton="ko">
          {texteDeLErreur(confirmer.error, OU, t("common.error"))}
        </p>
      ) : null}
      <div className="cb-sortie-pied">
        <span className="flex-1" />
        <button type="button" className="cb-bouton" onClick={onFermer}>
          {t("cab.lots.annuler")}
        </button>
        <button
          type="button"
          className="cb-bouton"
          data-plein
          disabled={rejetees.size === 0 || motif.trim() === "" || confirmer.isPending}
          onClick={() => confirmer.mutate()}
        >
          {t("cab.lots.confirmer.valider")}
        </button>
      </div>
    </FenetreDuGeste>
  );
}
