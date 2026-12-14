/**
 * Le nom de la personne, que la PME et l'espace comptabilité règlent chacun dans leurs
 * Réglages. Seul dans son module : l'espace comptabilité l'importe sans tirer l'abonnement,
 * que la coque Android ne doit pas embarquer (`outils/coque-sans-commerce.mjs`).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { BoutonDEnregistrement } from "@/components/malica/bouton-d-enregistrement";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { office } from "@/verticals/malica-office/composition";

const OU = "components/malica/mon-nom";

/** Les classes du formulaire du nom ; `undefined` laisse la feuille de la surface décider. */
export interface DessinDuNom {
  formulaire: string;
  champ?: string;
  etiquette?: string;
  saisie?: string;
  bouton?: string;
}
const DESSIN_PME: DessinDuNom = { formulaire: "rg-form" };

/**
 * « Nom », son propre écran dans les Réglages (maquette du 6 décembre 2026) : les deux
 * champs ouverts, un bouton. Le profil remplit les champs UNE fois ; une actualisation
 * ne remplace pas la saisie en cours, un échec la garde, un succès la reprend telle que
 * la base l'a enregistrée.
 */
export function MonNom({
  dessin = DESSIN_PME,
}: {
  /** La peau du formulaire sur sa surface : les classes de la PME par défaut, celles du cabinet ailleurs. */
  dessin?: DessinDuNom;
} = {}) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const profil = useQuery({
    queryKey: ["mon-profil"],
    queryFn: () => office().identity.monProfil(),
  });
  const [prenom, setPrenom] = useState("");
  const [nom, setNom] = useState("");
  const [erreur, setErreur] = useState<string | null>(null);
  const seme = useRef(false);

  useEffect(() => {
    if (profil.data && !seme.current) {
      seme.current = true;
      setPrenom(profil.data.prenom ?? "");
      setNom(profil.data.nom ?? "");
    }
  }, [profil.data]);

  const ecrire = useMutation({
    mutationFn: () => office().identity.ecrireMonProfil(prenom, nom),
    onSuccess: async (enregistre) => {
      if (enregistre) {
        setPrenom(enregistre.prenom ?? "");
        setNom(enregistre.nom ?? "");
      }
      qc.setQueryData(["mon-profil"], enregistre);
      await qc.invalidateQueries({ queryKey: ["compte"] });
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  if (profil.isPending) return <p role="status">{t("common.loading")}</p>;
  if (profil.isError)
    return <p role="alert">{texteDeLErreur(profil.error, OU, t("common.error"))}</p>;
  return (
    <form
      className={dessin.formulaire}
      onSubmit={(e) => {
        e.preventDefault();
        setErreur(null);
        ecrire.mutate();
      }}
    >
      <label className={dessin.champ}>
        <span className={dessin.etiquette}>{t("pme.reglages.profil.prenom")}</span>
        <input
          disabled={ecrire.isPending}
          value={prenom}
          onChange={(e) => setPrenom(e.target.value)}
          autoComplete="given-name"
          className={dessin.saisie}
        />
      </label>
      <label className={dessin.champ}>
        <span className={dessin.etiquette}>{t("pme.reglages.profil.nom")}</span>
        <input
          disabled={ecrire.isPending}
          value={nom}
          onChange={(e) => setNom(e.target.value)}
          autoComplete="family-name"
          className={dessin.saisie}
        />
      </label>
      <BoutonDEnregistrement
        {...(dessin.bouton ? { classe: dessin.bouton } : {})}
        libelle={t("pme.reglages.profil.enregistrer")}
        fait={t("pme.reglages.profil.enregistre")}
        enCours={ecrire.isPending}
        faitLe={ecrire.isSuccess ? ecrire.submittedAt : 0}
        inchange={
          prenom.trim() === (profil.data?.prenom ?? "") && nom.trim() === (profil.data?.nom ?? "")
        }
      />
      {erreur ? (
        <p className="t-body" role="alert">
          {erreur}
        </p>
      ) : null}
    </form>
  );
}
