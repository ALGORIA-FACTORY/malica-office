/**
 * Un espace existe déjà avec l'adresse que la personne vient de prouver, sans que personne ne l'ait
 * confirmée : une faute de frappe d'un inconnu, ou son propre essai d'il y a un mois.
 *
 * Elle choisit, et le choix ne montre rien de cet espace. « Commencer le mien » ouvre un compte
 * vide ; l'autre garde ses données, sans l'adresse. « C'est le mien » demande le mot de passe de cet
 * espace : l'adresse prouvée ne suffit pas à montrer qu'il est à elle.
 *
 * Après un mot de passe oublié (`motDePasse` : celui qu'elle vient de choisir), seul l'espace neuf
 * se propose : le sien se retrouve en ouvrant l'e-mail sur l'appareil où elle s'en sert.
 */
import type { Reprise } from "@malica/socle/ports/auth";
import { EchecAuth } from "@malica/socle/ports/auth";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";

import { CadreArrivee, PortraitDeMalica } from "@/components/malica/cadre-arrivee";
import { useI18n } from "@/i18n";
import { texteDeLEchecAuth } from "@/lib/echec-d-authentification";
import { office } from "@/verticals/malica-office/composition";

export function EspaceDejaOuvert({
  reprise,
  motDePasse,
  onOuvert,
  onPerime,
}: {
  reprise: Reprise;
  motDePasse?: string;
  onOuvert: (nouveau: boolean) => void;
  /** Le choix a trop attendu, ou il est déjà fait : l'écran d'avant reprend la main. */
  onPerime: () => void;
}) {
  const { t, locale } = useI18n();
  const [mien, setMien] = useState(false);
  const [saisi, setSaisi] = useState("");
  const choisir = useMutation({
    mutationFn: (choix: "neuf" | "mien") =>
      office().auth.reprendre(reprise.jeton, choix, {
        ...(choix === "mien" ? { motDePasse: saisi } : motDePasse ? { motDePasse } : {}),
        langue: locale,
      }),
    onSuccess: ({ nouveau }) => onOuvert(nouveau),
    onError: (e: unknown) => {
      if (e instanceof EchecAuth && e.motif === "lien_expire") onPerime();
    },
  });
  const erreur = choisir.isError ? (
    <p role="alert" className="arv-msg" data-ton="erreur">
      {texteDeLEchecAuth(choisir.error, t, locale)}
    </p>
  ) : null;

  if (mien)
    return (
      <CadreArrivee
        retour={() => {
          choisir.reset();
          setMien(false);
        }}
      >
        <form
          className="arv-colonne arv-acces"
          onSubmit={(e) => {
            e.preventDefault();
            choisir.mutate("mien");
          }}
        >
          <h1>{t("adresse.reprise.mien")}</h1>
          <p className="arv-sous">{t("adresse.reprise.mien.sous")}</p>
          <label className="arv-champ">
            {t("auth.password")}
            <input
              type="password"
              value={saisi}
              required
              autoFocus
              autoComplete="current-password"
              onChange={(e) => setSaisi(e.target.value)}
            />
          </label>
          {erreur}
          <span className="arv-espace" />
          <button type="submit" className="arv-bouton" disabled={choisir.isPending}>
            {choisir.isPending ? t("auth.pending") : t("arrivee.connexion.entrer")}
          </button>
        </form>
      </CadreArrivee>
    );

  return (
    <CadreArrivee>
      <span className="arv-espace" />
      <PortraitDeMalica />
      <h1 className="arv-centre">{t("adresse.reprise.titre")}</h1>
      <p className="arv-sous arv-centre">{t("adresse.reprise.sous")}</p>
      <p className="arv-aide arv-centre">
        {t(reprise.google ? "adresse.reprise.note" : "adresse.reprise.note.lien")}
      </p>
      {erreur}
      <span className="arv-espace" />
      <button
        type="button"
        className="arv-bouton"
        disabled={choisir.isPending}
        onClick={() => choisir.mutate("neuf")}
      >
        {t("adresse.reprise.neuf")}
      </button>
      {reprise.google ? (
        <button
          type="button"
          className="arv-bouton"
          data-genre="second"
          disabled={choisir.isPending}
          onClick={() => setMien(true)}
        >
          {t("adresse.reprise.mien")}
        </button>
      ) : null}
    </CadreArrivee>
  );
}
