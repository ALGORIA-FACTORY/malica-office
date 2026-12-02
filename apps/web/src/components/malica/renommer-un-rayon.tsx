/**
 * Renommer un rayon de son espace privé (UX-15).
 *
 * Un rayon n'a pas de fiche : c'est le mot que portent les papiers rangés. Le
 * geste se propose sur le rayon ouvert, s'écrit sur place, et ne part qu'avec
 * un mot nouveau (40 caractères au plus, comme la base). Le nom donné à chaque
 * papier ne bouge pas ; renommer vers un rayon qui existe déjà les rassemble.
 */
import { useState } from "react";

import { useI18n } from "@/i18n";

/** La longueur d'un rayon : celle de `capture.rangements_prives`. */
const LONGUEUR_MAX = 40;

export function RenommerUnRayon({
  libelle,
  occupe,
  erreur,
  onRenommer,
}: {
  /** Le rayon tel que la personne le lit (traduit s'il est proposé). */
  libelle: string;
  occupe: boolean;
  /** Le refus à dire, déjà en mots ; `null` quand tout va bien. */
  erreur: string | null;
  onRenommer: (nouveau: string) => void;
}) {
  const { t } = useI18n();
  const [ouvert, setOuvert] = useState(false);
  const [mot, setMot] = useState(libelle);
  const nouveau = mot.trim().slice(0, LONGUEUR_MAX);
  const peutPartir = nouveau.length > 0 && nouveau !== libelle && !occupe;

  const ouvrir = () => {
    setMot(libelle);
    setOuvert(true);
  };

  return (
    <div className="rp-renommer">
      {ouvert ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (peutPartir) onRenommer(nouveau);
          }}
        >
          <label className="rp-nom">
            <input
              ref={(el) => el?.focus()}
              type="text"
              value={mot}
              maxLength={LONGUEUR_MAX}
              aria-label={t("pme.prive.rayon.renommer.nom")}
              onChange={(e) => setMot(e.target.value)}
            />
          </label>
          <button type="submit" className="rp-oui" disabled={!peutPartir}>
            {t("pme.prive.rayon.renommer.valider")}
          </button>
          <button type="button" className="rp-lien" onClick={() => setOuvert(false)}>
            {t("common.cancel")}
          </button>
        </form>
      ) : (
        <button type="button" className="rp-lien" disabled={occupe} onClick={ouvrir}>
          {t("pme.prive.rayon.renommer")}
        </button>
      )}
      {erreur ? (
        <p role="alert" className="rp-erreur">
          {erreur}
        </p>
      ) : null}
    </div>
  );
}
