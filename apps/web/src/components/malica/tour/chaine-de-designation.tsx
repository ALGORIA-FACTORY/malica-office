import { useQuery } from "@tanstack/react-query";

import type { MaillonDeLaDesignation } from "@malica/socle/ports/repositories";

import { useI18n, type MessageKey } from "@/i18n";
import { office } from "@/verticals/malica-office/composition";

import { CARTE, TEXTE, TITRE } from "./commun";
import { MaillonReglable } from "./maillon-reglable";

/**
 * La chaîne de désignation (décision du dirigeant, 8 novembre 2026).
 *
 * Claude désigne (rang 1) ; DeepSeek prend la main en cas de panne ou de budget
 * épuisé (rang 2) ; les deux budgets épuisés, aucun modèle n'est appelé et la
 * pièce est lue par le moteur Sudoku seul. Ici, la tour voit chaque maillon —
 * modèle, dépense de la période, plafond — et en règle un : daté, motivé, en
 * ajout seul. La base refuse un modèle sans tarif et deux fois le même
 * fournisseur ; l'écran relaie le refus.
 */
const MOTIFS: Readonly<Record<string, MessageKey>> = {
  "bascule.technique": "tour.designation.motif.bascule.technique",
  "bascule.budget": "tour.designation.motif.bascule.budget",
  "repli.technique": "tour.designation.motif.repli.technique",
  "repli.budget": "tour.designation.motif.repli.budget",
  "arret.budgets_epuises": "tour.designation.motif.arret.budgets_epuises",
  "arret.chaine_vide": "tour.designation.motif.arret.chaine_vide",
};

export function LaChaineDeDesignation() {
  const { t, locale } = useI18n();
  const etat = useQuery({
    queryKey: ["tour-designation"],
    queryFn: () => office().tour.designation(),
  });
  const quand = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(
      new Date(iso),
    );

  return (
    <div className={CARTE} data-chaine-de-designation>
      <h2 className={TITRE}>{t("tour.designation")}</h2>
      <p className={TEXTE}>{t("tour.designation.aide")}</p>
      {etat.data?.mois ? (
        <p className="text-[13px] font-semibold" data-sans-ia>
          {t("tour.designation.sansIa", {
            sansIa: String(etat.data.mois.sans_ia),
            parModele: String(etat.data.mois.par_modele),
          })}
        </p>
      ) : null}
      {(etat.data?.maillons ?? []).map((m) => (
        <UnMaillon key={m.rang} maillon={m} modeles={etat.data?.modeles ?? []} />
      ))}
      <h3 className="pt-2 text-[13px] font-semibold">{t("tour.designation.bascules")}</h3>
      {etat.data && etat.data.bascules.length === 0 ? (
        <p className={TEXTE}>{t("tour.designation.aucuneBascule")}</p>
      ) : (
        <ul className="space-y-1">
          {(etat.data?.bascules ?? []).map((b, i) => {
            const cle = MOTIFS[b.motif];
            return (
              <li key={`${b.le}-${i}`} className={TEXTE}>
                {quand(b.le)} — {b.modele} : {cle ? t(cle) : b.motif}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function UnMaillon({
  maillon,
  modeles,
}: {
  maillon: MaillonDeLaDesignation;
  modeles: ReadonlyArray<{ modele: string; role: string; fournisseur: string }>;
}) {
  return (
    <MaillonReglable
      maillon={{ ...maillon, nom: maillon.modele }}
      choixInitial={`${maillon.modele}|${maillon.role}`}
      choix={modeles.map((m) => ({
        valeur: `${m.modele}|${m.role}`,
        libelle: `${m.fournisseur} — ${m.modele} (${m.role})`,
      }))}
      libelleDuChoix="tour.designation.modele"
      cleDeRequete={["tour-designation"]}
      regler={(choix, periode, plafond, motif) => {
        const [modele = "", role = ""] = choix.split("|");
        return office().tour.reglerDesignation(maillon.rang, modele, role, periode, plafond, motif);
      }}
    />
  );
}
