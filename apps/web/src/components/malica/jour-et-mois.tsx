/**
 * La clôture de l'exercice en jour et en mois, dans la langue du lecteur. La fiche la garde « MM-JJ »
 * (`lib/jour-de-cloture`) : rien ne change dans la donnée. Tant qu'un des deux manque, la valeur
 * rendue est vide et `incomplete` le dit : l'écran demande l'autre, et la fiche ne s'enregistre pas,
 * sinon elle effacerait la clôture en place. Un mois n'offre que ses jours : un 31 février ne se saisit pas.
 */
import { useEffect, useState } from "react";

import { useI18n } from "@/i18n";
import { ecrireJourEtMois, joursDuMois, lireJourEtMois } from "@/lib/jour-de-cloture";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";

export function JourEtMois({
  valeur,
  onChange,
  nomme,
  classe,
  rangee,
}: {
  valeur: string;
  onChange: (v: string, incomplete: boolean) => void;
  /** L'identifiant du titre qui nomme les deux listes ensemble. */
  nomme: string;
  /** L'habillage des listes, celui des champs de l'espace. */
  classe: string;
  /** L'habillage de la ligne qui les tient. */
  rangee: string;
}) {
  const { t, locale } = useI18n();
  const lue = lireJourEtMois(valeur);
  const [mois, setMois] = useState<number | null>(lue?.mois ?? null);
  const [jour, setJour] = useState<number | null>(lue?.jour ?? null);
  // La fiche chargée (ou vidée) d'ailleurs : les deux listes la suivent. Un choix à moitié fait
  // rend une valeur vide ; il ne s'efface pas pour autant.
  useEffect(() => {
    const v = lireJourEtMois(valeur);
    if (v) {
      setMois(v.mois);
      setJour(v.jour);
    } else if (valeur === "" && mois !== null && jour !== null) {
      setMois(null);
      setJour(null);
    }
    // Seule la valeur reçue relance la synchronisation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valeur]);
  const choisir = (m: number | null, j: number | null) => {
    // Un 31 qui passe en avril devient un 30 : le jour suit le mois.
    const jj = m !== null && j !== null ? Math.min(j, joursDuMois(m)) : j;
    setMois(m);
    setJour(jj);
    onChange(
      m !== null && jj !== null ? ecrireJourEtMois(m, jj) : "",
      (m === null) !== (jj === null),
    );
  };
  const nomDuMois = new Intl.DateTimeFormat(langueDesNombres(locale), {
    month: "long",
    timeZone: "UTC",
  });
  const nombre = new Intl.NumberFormat(langueDesNombres(locale));
  const jours = Array.from({ length: mois === null ? 31 : joursDuMois(mois) }, (_, i) => i + 1);
  const manque =
    mois !== null && jour === null ? "jour" : jour !== null && mois === null ? "mois" : null;
  return (
    <>
      <div className={rangee} role="group" aria-labelledby={nomme}>
        <select
          className={classe}
          aria-label={t("fiche.cloture.jour")}
          value={jour ?? ""}
          onChange={(e) => choisir(mois, e.target.value === "" ? null : Number(e.target.value))}
        >
          <option value="">{t("fiche.cloture.jour")}</option>
          {jours.map((j) => (
            <option key={j} value={j}>
              {nombre.format(j)}
            </option>
          ))}
        </select>
        <select
          className={classe}
          aria-label={t("fiche.cloture.mois")}
          value={mois ?? ""}
          onChange={(e) => choisir(e.target.value === "" ? null : Number(e.target.value), jour)}
        >
          <option value="">{t("fiche.cloture.mois")}</option>
          {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
            <option key={m} value={m}>
              {nomDuMois.format(new Date(Date.UTC(2000, m - 1, 1)))}
            </option>
          ))}
        </select>
      </div>
      {manque ? (
        <p role="status" className="mt-1 text-[12px] text-signal-warn">
          {t(`fiche.cloture.manque.${manque}`)}
        </p>
      ) : null}
    </>
  );
}
