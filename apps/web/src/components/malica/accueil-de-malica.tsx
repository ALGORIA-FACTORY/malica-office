/**
 * L'ouverture d'une conversation : Malica salue, puis dit ce qui mérite l'attention dans le dossier.
 * Chaque point pose sa question d'un geste. Rien à signaler : trois questions toutes prêtes.
 *
 * Les faits sont ceux que l'accueil de l'espace affiche déjà, lus par les mêmes hooks (R3) ; un fait
 * inconnu ne se montre pas.
 */
import portraitMalica from "@/assets/malica.webp";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { usePme } from "@/components/malica/pme-context";
import { MiseEnForme } from "@/components/malica/texte-de-malica";
import { useAccueil } from "@/hooks/use-accueil";
import { useEcheancesDeLAccueil } from "@/hooks/use-echeances-de-l-accueil";
import { useNonAssujetti } from "@/hooks/use-regime-tva";
import { currentPeriod } from "@/hooks/use-tva";
import { useI18n } from "@/i18n";
import {
  jourDeLaPiece,
  jourOuInstant,
  deMois,
  isoleEnLtr,
  montant,
  montantEtDevise,
  sansSigne,
} from "@/lib/lisible";

/** Au-delà, la personne ne choisit plus : elle lit une liste. */
const POINTS_MONTRES = 3;

interface Point {
  titre: string;
  detail: string | null;
  question: string;
}

/** Ce qui presse d'abord : le retard, les pièces à corriger, la TVA du mois, puis la suite. */
function usePointsDuDossier(aUnCabinet: boolean) {
  const { t, locale } = useI18n();
  const pme = usePme();
  const accueil = useAccueil(currentPeriod());
  const { enRetard, prochaine, quand, lectures } = useEcheancesDeLAccueil();
  const nonAssujetti = useNonAssujetti();
  // Sous « Toutes les sociétés », la TVA et les pièces d'une seule n'y parleraient pas pour les autres.
  const uneSociete = pme.societeAffichee !== null || pme.dossiers.length <= 1;
  const points: Point[] = [];
  if (enRetard)
    points.push({
      titre: t("pme.malica.point.retard", { count: enRetard }),
      detail: t("pme.malica.point.retard.detail"),
      question: t("pme.malica.point.retard.question"),
    });
  if (uneSociete && accueil.piecesLues && accueil.retournees > 0)
    points.push({
      titre: t("pme.malica.point.retournees", { count: accueil.retournees }),
      detail: t("pme.malica.point.retournees.detail"),
      question: t("pme.malica.point.retournees.question"),
    });
  const { solde, declaration, horsDuCalcul, periode } = accueil.tva;
  if (uneSociete && nonAssujetti === false && !declaration && !horsDuCalcul && Number(solde)) {
    const mois = jourOuInstant(`${periode}-01`, locale, { month: "long" });
    points.push({
      titre: t(
        solde!.startsWith("-") ? "pme.malica.point.tva.credit" : "pme.malica.point.tva.due",
        {
          montant: isoleEnLtr(montantEtDevise(montant(sansSigne(solde!), locale), accueil.devise)),
          mois,
        },
      ),
      detail: t("pme.malica.point.tva.detail"),
      question: t("pme.malica.point.tva.question", { mois: deMois(mois, locale) }),
    });
  }
  if (prochaine) {
    const date = jourDeLaPiece(prochaine.dueDate, locale);
    points.push({
      titre: t("pme.malica.point.prochaine", { date }),
      detail: [prochaine.seule, quand(prochaine.jours)].filter(Boolean).join(" · "),
      question: t("pme.malica.point.prochaine.question", { date }),
    });
  }
  if (uneSociete && aUnCabinet && accueil.piecesLues && accueil.enAttente > 0)
    points.push({
      titre: t("pme.malica.point.aEnvoyer", { count: accueil.enAttente }),
      detail: t("pme.malica.point.aEnvoyer.detail"),
      question: t("pme.assistant.suite.aTraiter"),
    });
  const suivies = [...lectures, ...accueil.lectures, ...accueil.lecturesDeLaTva];
  return {
    points: points.slice(0, POINTS_MONTRES),
    // Rien ne s'affiche avant de savoir : la phrase ne change pas sous les yeux.
    pret: !accueil.tvaEnCours && accueil.piecesLues && enRetard !== null,
    enEchec: suivies.some((l) => l.isError),
    lectures: suivies,
  };
}

export function AccueilDeMalica({
  salut,
  aUnCabinet,
  poser,
}: {
  salut: string;
  aUnCabinet: boolean;
  poser: (question: string) => void;
}) {
  const { t } = useI18n();
  const { points, pret, enEchec, lectures } = usePointsDuDossier(aUnCabinet);
  const connus = pret || enEchec;
  return (
    <div className="ouverture">
      <img src={portraitMalica} alt="" width={620} height={620} />
      <h1>
        <span>{salut}</span>
        {connus && points.length > 0 ? (
          <> {t("pme.malica.accueil", { count: points.length })}</>
        ) : null}
      </h1>
      <LectureEnEchec lectures={lectures} ou="malica : accueil" surface="societe" />
      {!connus ? null : points.length > 0 ? (
        <div className="points">
          {points.map((p) => (
            <button key={p.question} type="button" onClick={() => poser(p.question)}>
              <span>
                <MiseEnForme texte={p.titre} />
                {p.detail ? <small>{p.detail}</small> : null}
              </span>
              <svg viewBox="0 0 24 24" className="fl" aria-hidden>
                <path d="M4 12h16M14 6l6 6-6 6" />
              </svg>
            </button>
          ))}
        </div>
      ) : (
        <>
          <p>{t("pme.malica.sous")}</p>
          <div className="suggestions">
            {(["pme.malica.pret.tva", "pme.malica.pret.retenue", "pme.malica.pret.garder"] as const)
              .map((cle) => t(cle))
              .map((q) => (
                <button key={q} type="button" onClick={() => poser(q)}>
                  {q}
                </button>
              ))}
          </div>
        </>
      )}
    </div>
  );
}
