import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { CadreConnexion } from "@/components/malica/cadre-connexion";
import { useCleDuSecret } from "@/hooks/use-lien-d-app";
import { useI18n } from "@/i18n";
import { texteDeLEchecAuth } from "@/lib/echec-d-authentification";
import { office } from "@/verticals/malica-office/composition";
import { EchecAuth } from "@malica/socle/ports/auth";

/**
 * La confirmation de l'adresse, depuis le lien reçu par courriel.
 *
 * Le secret voyage dans le FRAGMENT de l'adresse : il n'atteint jamais un
 * serveur par la barre d'adresse. On le lit, puis on l'efface de l'historique.
 * La confirmation ne demande aucune session : le lien suffit, et il ne sert
 * qu'une fois.
 */
export const Route = createFileRoute("/confirmer-adresse")({
  staticData: { titre: "adresse.page.titre" },
  // Le titre est celui de la racine (aucune langue figée) ; le secret ne part
  // jamais dans un Referer.
  head: () => ({
    meta: [
      { name: "referrer", content: "no-referrer" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: ConfirmerAdresseDuLien,
});

type Etat = "lecture" | "confirmee" | "expiree" | "erreur";

/** Un autre lien reçu pendant que la page est ouverte la rouvre à neuf. */
function ConfirmerAdresseDuLien() {
  return <ConfirmerAdresse key={useCleDuSecret()} />;
}

function ConfirmerAdresse() {
  const { t, locale } = useI18n();
  const [etat, setEtat] = useState<Etat>("lecture");
  // L'échec tel qu'il est : une panne, ou trop d'essais (A-02) — pas l'un pour l'autre.
  const [echec, setEchec] = useState<unknown>(null);

  useEffect(() => {
    const secret = window.location.hash.replace(/^#/, "");
    if (secret) window.history.replaceState(null, "", window.location.pathname);
    if (secret.length < 16) {
      setEtat("expiree");
      return;
    }
    office()
      .auth.confirmerAdresse(secret)
      .then(() => setEtat("confirmee"))
      .catch((err: unknown) => {
        setEchec(err);
        setEtat(
          err instanceof EchecAuth && (err.motif === "lien_expire" || err.motif === "saisie")
            ? "expiree"
            : "erreur",
        );
      });
  }, []);

  return (
    <CadreConnexion>
      <div className="cx-form">
        <div className="cx-head">
          <h1 className="cx-title">{t("adresse.page.titre")}</h1>
        </div>
        {etat === "lecture" ? (
          <p className="cx-hint" aria-busy="true">
            {t("auth.pending")}
          </p>
        ) : etat === "confirmee" ? (
          <p role="status" className="cx-msg">
            {t("adresse.page.confirmee")}
          </p>
        ) : (
          <p role="alert" className="cx-msg cx-err">
            {etat === "expiree"
              ? t("adresse.page.expiree")
              : texteDeLEchecAuth(echec, t, locale, "auth.error.unreachable")}
          </p>
        )}
        <Link to="/office" className="cx-link-btn">
          {t("adresse.page.continuer")}
        </Link>
      </div>
    </CadreConnexion>
  );
}
