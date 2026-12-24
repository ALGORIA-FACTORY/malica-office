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

import { CouvertureDuDossier } from "@/components/malica/couverture-du-dossier";
import { usePme } from "@/components/malica/pme-context";
import { useDossiers } from "@/hooks/use-dossiers";
import { currentPeriod } from "@/hooks/use-tva";
import { useI18n } from "@/i18n";
import { dossierDeLaPiece, moisDeLaPiece, tuileDuDossier } from "@/lib/dossiers";
import { statutDeLaPieceLue } from "@/lib/lecture";
import { piecesDeLaBibliotheque } from "@/lib/ordre-de-la-bibliotheque";
import type { PieceLue } from "@malica/socle/ports/repositories";

export function RailDesDossiers({ pieces }: { pieces: readonly PieceLue[] }) {
  const { t, locale } = useI18n();
  const { archivee } = usePme();
  const sept = useDossiers();
  const periode = currentPeriod();

  const comptees = piecesDeLaBibliotheque(pieces);
  const dossiers = sept.dossiers.map((d) => {
    const duDossier = comptees.filter(
      (p) => dossierDeLaPiece(p, sept.types, sept.inconnu?.code ?? null) === d.code,
    );
    // Une pièce est faite quand le cabinet l'a prise en charge — la règle de la liste
    // (`statutDeLaPieceLue`), sur les faits du suivi. Un reçu ou un justificatif n'est pas
    // compté (`piecesDeLaBibliotheque`) ; s'il passait, il compterait pour fait.
    const tuile = tuileDuDossier(
      d.periode,
      duDossier.map((p) => ({
        mois: moisDeLaPiece(p),
        n: 1,
        faites: p.accompagne || statutDeLaPieceLue(p) === "prise_en_charge" ? 1 : 0,
      })),
      periode,
      locale,
    );
    return { ...d, ...tuile };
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
            <CouvertureDuDossier {...d} />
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
            <CouvertureDuDossier {...d} />
            {d.total === 0 ? (
              <>
                <b>{t("pme.home.dossier.aucune")}</b>
                <span>{t("pme.home.dossier.ajouter")}</span>
              </>
            ) : (
              <>
                <b>{t("pme.home.dossier.pieces", { count: d.total })}</b>
                <span>{t("pme.home.dossier.faites", { count: d.faites ?? 0 })}</span>
              </>
            )}
          </Link>
        ),
      )}
    </div>
  );
}
