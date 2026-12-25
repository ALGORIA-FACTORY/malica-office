/**
 * Les chemises d'un client dans la bibliothèque de la comptabilité — les sept mêmes dossiers que
 * la société voit chez elle (maquette validée le 23 décembre 2026).
 *
 *   — `ChemisesDuClient` : les sept tuiles du référentiel, toujours toutes là, vides comprises ;
 *     toucher une tuile ouvre sa chemise, la toucher encore la referme.
 *   — `ChemiseOuverte` : ses pièces, par mois ou par exercice (`ref.dossiers.periode`), et le
 *     geste comptable du dossier (`ref.dossiers.geste_comptable`) : saisir une écriture libre, ou
 *     rapprocher les relevés.
 */
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronLeft, Landmark, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { GrilleDesPieces, type Niveau } from "@/components/malica/bibliotheque/liste-des-pieces";
import { CouvertureDuDossier } from "@/components/malica/couverture-du-dossier";
import { ecrireDossierCourant } from "@/components/malica/dossier-courant";
import { EcritureLibre } from "@/components/malica/ecriture-libre";
import { ImprimerLesPieces } from "@/components/malica/imprimer-les-pieces";
import { TelechargerDossierComptable } from "@/components/malica/telecharger-dossier-comptable";
import { useDossiers } from "@/hooks/use-dossiers";
import { useMoisDuCabinet } from "@/hooks/use-mois-du-cabinet";
import { useI18n } from "@/i18n";
import { moisDe, nomDuMois } from "@/lib/bibliotheque-par-mois";
import { piecesCompteesDe } from "@/lib/lecture";
import { tuileDuDossier, type Dossier } from "@/lib/dossiers";
import { A_TRAITER } from "@malica/socle/statut-d-envoi";
import type { ClientSummary, DocumentComptable } from "@malica/socle/ports/repositories";

/** Ce qu'une tuile compte : des pièces d'un dossier, un mois, et combien sont prises en charge. */
export interface CompteDeChemise {
  dossier: string;
  mois: string;
  n: number;
  /** `null` : un dossier trop grand, dont on ne lit que les comptes. */
  faites: number | null;
}

export function ChemisesDuClient({
  clientId,
  comptes,
  ouverte,
}: {
  clientId: string;
  comptes: readonly CompteDeChemise[];
  /** Le code de la chemise ouverte. */
  ouverte: string | null;
}) {
  const { t, locale } = useI18n();
  const { dossiers } = useDossiers();
  const moisCourant = useMoisDuCabinet();
  const rail = useRef<HTMLElement>(null);
  // Au téléphone la rangée défile : la chemise ouverte se montre, sans bouger la page.
  useEffect(() => {
    const nav = rail.current;
    const tuile = nav?.querySelector("[data-ouverte]");
    if (!nav || !tuile) return;
    const [n, c] = [nav.getBoundingClientRect(), tuile.getBoundingClientRect()];
    nav.scrollLeft += c.left + c.width / 2 - (n.left + n.width / 2);
  }, [ouverte, dossiers]);
  return (
    <nav ref={rail} className="cb-chemises" aria-label={t("cab.biblio.chemises")}>
      {dossiers.map((d) => {
        const tuile = tuileDuDossier(
          d.periode,
          comptes.filter((c) => c.dossier === d.code),
          moisCourant,
          locale,
          true,
        );
        const choisie = d.code === ouverte;
        return (
          <Link
            key={d.code}
            to="/cabinet/bibliotheque"
            search={choisie ? { client: clientId } : { client: clientId, dossier: d.code }}
            resetScroll={false}
            data-teinte={d.teinte}
            data-ouverte={choisie ? "" : undefined}
            aria-current={choisie ? "true" : undefined}
            className="poch"
          >
            <CouvertureDuDossier {...tuile} libelle={d.libelle} />
            <b>
              {tuile.total === 0
                ? t("pme.home.dossier.aucune")
                : t("pme.home.dossier.pieces", { count: tuile.total })}
            </b>
            {tuile.total > 0 && tuile.faites !== null ? (
              <span>{t("pme.home.dossier.faites", { count: tuile.faites })}</span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}

/** Le geste comptable du dossier, à droite de la barre ; un dossier archivé n'en a plus. */
function GesteDeLaChemise({ dossier, client }: { dossier: Dossier; client: ClientSummary }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  if (client.archive) return null;
  if (dossier.gesteComptable === "ecriture_libre")
    return (
      <EcritureLibre
        className="cb-panneau-bouton"
        plein
        avecLibelle
        clients={[{ id: client.tenantId, nom: client.name }]}
        clientId={client.tenantId}
        chemise={dossier}
      >
        <Plus aria-hidden />
        {t("cab.depot.titre.libre")}
      </EcritureLibre>
    );
  if (dossier.gesteComptable === "rapprochement")
    return (
      <button
        type="button"
        className="cb-panneau-bouton"
        data-plein
        onClick={() => {
          // L'écran de rapprochement s'ouvre sur le dossier courant : celui de ce client.
          ecrireDossierCourant({ id: client.tenantId, name: client.name });
          void navigate({ to: "/cabinet/rapprochement" });
        }}
      >
        <Landmark aria-hidden />
        {t("cab.banque.rapprocher")}
      </button>
    );
  return null;
}

/** La barre d'une chemise : revenir aux mois, son nom, son compte, ses gestes. */
export function BarreDeLaChemise({
  dossier,
  client,
  total,
  gestes,
}: {
  dossier: Dossier;
  client: ClientSummary;
  total: number;
  gestes?: React.ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div className="cb-mois-barre cb-chemise-barre">
      <Link
        to="/cabinet/bibliotheque"
        search={{ client: client.tenantId }}
        resetScroll={false}
        className="cb-panneau-bouton"
      >
        <ChevronLeft aria-hidden className="rtl:rotate-180" />
        {t("cab.biblio.chemise.retour")}
      </Link>
      <h3 className="cb-mois-titre">{dossier.libelle}</h3>
      <span className="cb-mois-compte">
        {total === 0 ? t("pme.home.dossier.aucune") : t("cab.biblio.pieces", { count: total })}
      </span>
      <span className="cb-pousse" />
      {gestes}
      <GesteDeLaChemise dossier={dossier} client={client} />
    </div>
  );
}

export function ChemiseOuverte({
  dossier,
  client,
  cabinetId,
  pieces,
  niveau,
  aller,
}: {
  dossier: Dossier;
  client: ClientSummary;
  cabinetId: string;
  /** Les pièces de cette chemise, toutes périodes. */
  pieces: DocumentComptable[];
  niveau: Niveau;
  aller: (n: Omit<Niveau, "client">) => void;
}) {
  const { t, locale } = useI18n();
  const { types } = useDossiers();
  const [coches, setCoches] = useState<Set<string>>(new Set());
  const triees = [...pieces].sort((a, b) => b.dateDeClassement.localeCompare(a.dateDeClassement));
  const annuel = dossier.periode === "annee";
  const periodeDe = (d: DocumentComptable) => (annuel ? moisDe(d).slice(0, 4) : moisDe(d));
  const rubriques = [...new Set(triees.map(periodeDe))].map((p) => ({
    cle: p,
    titre: annuel ? t("cab.biblio.chemise.exercice", { annee: p }) : nomDuMois(p, locale),
    pieces: triees.filter((d) => periodeDe(d) === p),
  }));
  const ids = triees.filter((d) => coches.has(d.id)).map((d) => d.id);
  const nom = `${client.name} ${dossier.libelle}`;
  /** Une pièce qui attend son écriture : son type l'admet, et rien ne l'a encore prise. */
  const admet = (d: DocumentComptable) =>
    !client.archive &&
    dossier.gesteComptable === "ecriture_libre" &&
    d.comptabilisee !== true &&
    d.statut !== undefined &&
    (A_TRAITER.has(d.statut) || d.statut === "classee") &&
    types.find((ty) => ty.code === d.type)?.issue === "libre";
  return (
    <>
      <BarreDeLaChemise
        dossier={dossier}
        client={client}
        total={piecesCompteesDe(pieces).length}
        gestes={
          pieces.length === 0 ? null : (
            <span
              className="cb-mois-actions-gestes cb-chemise-gestes"
              data-vide={ids.length === 0 ? "" : undefined}
            >
              <TelechargerDossierComptable
                cabinetId={cabinetId}
                clientId={client.tenantId}
                nomClient={nom}
                pieces={ids}
                libelle={t("cab.biblio.chemise.telecharger", { n: ids.length })}
              />
              <ImprimerLesPieces
                cabinetId={cabinetId}
                pieces={ids}
                portee="selection"
                nom={nom}
                titre={`${client.name} · ${dossier.libelle}`}
                libelle={t("cab.biblio.chemise.imprimer", { n: ids.length })}
              />
            </span>
          )
        }
      />
      {pieces.length === 0 && !niveau.journal ? (
        <p className="cb-chemise-vide">{t("cab.biblio.chemise.vide")}</p>
      ) : (
        <GrilleDesPieces
          client={client}
          cabinetId={cabinetId}
          rubriques={rubriques}
          ouverte={niveau.piece ? pieces.find((d) => d.id === niveau.piece) : undefined}
          journal={niveau.journal === true}
          coches={coches}
          setCoches={setCoches}
          base={{ dossier: dossier.code }}
          aller={aller}
          saisir={{ chemise: dossier.code, admet }}
        />
      )}
    </>
  );
}
