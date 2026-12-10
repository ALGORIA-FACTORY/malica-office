/**
 * Le mot d'un champ lu — le même dans l'onglet Lecture et dans « Ce que j'ai lu, ligne par ligne ».
 *
 * Recette du 8 décembre 2026 : la Lecture disait « source », « à vérifier », « Corrigé » ; le détail
 * disait « · Lu », « Prouvé par le calcul », « Saisi par i ». Deux langues pour un même fait. Un
 * seul état (`etatDuChamp`, `lib/fiche-de-la-piece.ts`), un seul rendu, ici :
 *
 *   « Lu sur la pièce » · « ✓ Prouvé par le calcul » · « ! À vérifier » (et pourquoi) ·
 *   « ✎ Corrigé par vous » en vert · « ✎ Corrigé par vous · total à revoir » en ambre ·
 *   « ✓ Confirmé par vous » quand la personne a redit la valeur lue (« C'est juste »).
 *
 * La couleur double le mot, jamais ne le remplace. Le verdict (« à revoir ») vient du jugement.
 */
import { useI18n } from "@/i18n";
import type { EtatDuChamp } from "@/lib/fiche-de-la-piece";

/** Ce que la personne a fait : corriger une lecture, saisir ce qui n'était pas lu, changer le type. */
export type GesteSurLeChamp = "corrige" | "saisie" | "type";

export function MotDuChamp({
  etat,
  geste = "corrige",
  lue = null,
  avecRaison = false,
}: {
  etat: EtatDuChamp;
  geste?: GesteSurLeChamp;
  /** Ce que la lecture avait lu, montré sous un champ corrigé (« Lu : 109,000 »). */
  lue?: string | null;
  /** La raison du jugement, en une ligne, sous « À vérifier » (l'onglet Lecture la dit). */
  avecRaison?: boolean;
}) {
  const { t } = useI18n();
  if (etat.genre === "inconnu") return null;
  if (etat.genre === "lu")
    return (
      <span className="mot-champ" data-ton="lu">
        <span className="mot">{t("pme.champ.lu")}</span>
      </span>
    );
  if (etat.genre === "prouve")
    return (
      <span className="mot-champ" data-ton="ok">
        <span className="mot">
          <span aria-hidden>✓ </span>
          {t("pme.champ.prouve")}
        </span>
      </span>
    );
  if (etat.genre === "aVerifier")
    return (
      <span className="mot-champ" data-ton="am">
        <span className="mot">
          <span aria-hidden>! </span>
          {t("pme.champ.aVerifier")}
        </span>
        {avecRaison && etat.raison ? <span className="rs">{t(etat.raison)}</span> : null}
      </span>
    );
  // « C'est juste » (9 décembre 2026) : la valeur lue, redite. Confirmé, et non corrigé.
  const acte = etat.confirme && geste === "corrige" ? "confirme" : geste;
  const qui = etat.parVous
    ? t(`pme.champ.${acte}.vous`)
    : etat.par
      ? t(`pme.champ.${acte}.par`, { nom: etat.par })
      : t(`pme.champ.${acte}.tiers`);
  if (acte === "confirme")
    return (
      <span className="mot-champ" data-ton={etat.aRevoir ? "am" : "ok"}>
        <span className="mot">
          <span aria-hidden>✓ </span>
          {qui}
          {etat.aRevoir
            ? ` · ${etat.raison === "pme.lecture.raison.ne_ferme_pas" ? t("pme.champ.totalARevoir") : t("pme.champ.aRevoir")}`
            : null}
        </span>
      </span>
    );
  return (
    <span className="mot-champ" data-ton={etat.aRevoir ? "am" : "ok"}>
      <span className="mot">
        <span aria-hidden>✎ </span>
        {qui}
        {etat.aRevoir
          ? ` · ${etat.raison === "pme.lecture.raison.ne_ferme_pas" ? t("pme.champ.totalARevoir") : t("pme.champ.aRevoir")}`
          : null}
      </span>
      {lue ? <span className="lue num">{t("pme.champ.lue", { valeur: lue })}</span> : null}
    </span>
  );
}
