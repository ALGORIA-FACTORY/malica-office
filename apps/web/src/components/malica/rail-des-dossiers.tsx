/**
 * Les sept dossiers en miniatures — la rangée de pochettes de l'accueil.
 *
 * SEPT DOSSIERS, TOUJOURS LES MÊMES (maquette validée le 25 octobre 2026).
 * Une carte n'existait que pour un type qui avait des pièces : « Gouvernance »
 * disparaissait dès qu'aucun PV n'était rangé, et sa couleur dépendait de sa
 * place. Désormais chaque dossier du référentiel a sa carte, dans son ordre et
 * sa teinte — vide, elle reste là, dans sa couleur (Wissem, 25 octobre). Elle
 * compte la période qu'elle affiche : le mois en cours, ou l'année pour un PV
 * ou une déclaration.
 *
 * 1er novembre 2026 : la bibliothèque montre la même rangée (maquette validée
 * par Wissem). Elle vit donc ici, une fois, et les deux écrans l'appellent.
 *
 * ELLE COMPTE CE QUE LE DOSSIER MONTRE (pilote, 23 décembre 2026) : l'accueil disait
 * « Ventes · 3 pièces » quand le dossier ouvert en montrait une. Il lui passait ses lectures
 * brutes, documents joints et reçus compris, quand le dossier ne compte que les pièces de la
 * bibliothèque. La tuile applique désormais la même règle (`piecesDeLaBibliotheque`), quel que
 * soit l'écran qui l'appelle.
 */
import { Link } from "@tanstack/react-router";

import { usePme } from "@/components/malica/pme-context";
import { useDossiers } from "@/hooks/use-dossiers";
import { currentPeriod } from "@/hooks/use-tva";
import { useI18n } from "@/i18n";
import {
  dossierDeLaPiece,
  etendueDesPeriodes,
  moisDeLaPiece,
  periodeMontree,
} from "@/lib/dossiers";
import { statutDeLaPieceLue } from "@/lib/lecture";
import { piecesDeLaBibliotheque } from "@/lib/ordre-de-la-bibliotheque";
import type { PieceLue } from "@malica/socle/ports/repositories";

/** La couverture d'une tuile : sa période, son initiale, son nom, son avancement. */
function Couverture({ d }: { d: { etiquette: string; libelle: string; part: number } }) {
  return (
    <span className="cv">
      <span className="mo">{d.etiquette}</span>
      <span className="ini" aria-hidden="true">
        {d.libelle.slice(0, 1)}
      </span>
      <b>{d.libelle}</b>
      <span className="av">
        <i style={{ width: `${d.part}%` }} />
      </span>
    </span>
  );
}

export function RailDesDossiers({ pieces }: { pieces: readonly PieceLue[] }) {
  const { t, locale } = useI18n();
  const { archivee } = usePme();
  const sept = useDossiers();
  const periode = currentPeriod();
  const mois = (p: string) =>
    new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" }).format(
      new Date(`${p}-01T00:00:00Z`),
    );

  const comptees = piecesDeLaBibliotheque(pieces);
  const dossiers = sept.dossiers.map((d) => {
    const duDossier = comptees.filter(
      (p) => dossierDeLaPiece(p, sept.types, sept.inconnu?.code ?? null) === d.code,
    );
    // La période la plus récente qui a des pièces (`periodeMontree`) : le 1er
    // du mois, Achats et Ventes ne se disent plus vides sur un dossier plein.
    const montree = periodeMontree(duDossier, d.periode, periode);
    /*
     * LA TUILE DIT TOUT LE DOSSIER (pilote, 22 novembre 2026) : « Septembre · 1 pièce » sur
     * un dossier Achats qui en tenait quatre, de mars à septembre. Comme l'en-tête du
     * dossier (#419), elle compte toutes ses pièces et nomme l'étendue de leurs périodes ;
     * vide, la période en cours.
     */
    const periodes = [
      ...new Set(
        duDossier.map((p) => {
          const m = moisDeLaPiece(p);
          return d.periode === "mois" ? m : m.slice(0, 4);
        }),
      ),
    ];
    // Une pièce est faite quand le cabinet l'a prise en charge — la règle de la liste
    // (`statutDeLaPieceLue`), sur les faits du suivi. Un reçu ou un justificatif n'est pas
    // compté (`piecesDeLaBibliotheque`).
    const faites = duDossier.filter((p) => statutDeLaPieceLue(p) === "prise_en_charge").length;
    return {
      ...d,
      total: duDossier.length,
      faites,
      part: duDossier.length === 0 ? 0 : Math.round((faites / duDossier.length) * 100),
      etiquette:
        periodes.length === 0
          ? d.periode === "mois"
            ? mois(montree)
            : montree
          : etendueDesPeriodes(periodes, d.periode !== "mois", (cle, avecAnnee) =>
              d.periode === "mois"
                ? avecAnnee
                  ? `${mois(cle)} ${cle.slice(0, 4)}`
                  : mois(cle)
                : cle,
            ),
    };
  });

  if (dossiers.length === 0) return null;
  return (
    <div className="rail">
      {dossiers.map((d) =>
        /*
         * Planche 9 (7 novembre 2026) : une tuile VIDE dit « + Ajouter » — elle
         * ouvre donc « Ajouter des pièces », dans ce dossier. Une tuile qui a
         * des pièces ouvre le dossier, comme avant.
         *
         * Société archivée (recette H-16) : rien ne s'y ajoute — la base refuse
         * (`refus.societe.archivee`). La tuile vide reste à sa place, dans sa
         * teinte, mais n'ouvre plus la capture et ne promet plus « + Ajouter ».
         */
        d.total === 0 && archivee ? (
          <div key={d.code} data-teinte={d.teinte} className="poch">
            <Couverture d={d} />
            <b>{t("pme.home.dossier.aucune")}</b>
          </div>
        ) : (
          <Link
            key={d.code}
            {...(d.total === 0
              ? { to: "/pme/capturer" as const, search: { dossier: d.code } }
              : { to: "/pme/dossier/$type" as const, params: { type: d.code } })}
            data-teinte={d.teinte}
            className="poch"
          >
            <Couverture d={d} />
            {d.total === 0 ? (
              <>
                <b>{t("pme.home.dossier.aucune")}</b>
                <span>{t("pme.home.dossier.ajouter")}</span>
              </>
            ) : (
              <>
                <b>{t("pme.home.dossier.pieces", { count: d.total })}</b>
                <span>{t("pme.home.dossier.faites", { count: d.faites })}</span>
              </>
            )}
          </Link>
        ),
      )}
    </div>
  );
}
