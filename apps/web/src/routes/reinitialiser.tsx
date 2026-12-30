import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { CadreConnexion } from "@/components/malica/cadre-connexion";
import { EspaceDejaOuvert } from "@/components/malica/espace-deja-ouvert";
import { useCleDuSecret } from "@/hooks/use-lien-d-app";
import { useI18n } from "@/i18n";
import { texteDeLEchecAuth } from "@/lib/echec-d-authentification";
import { office } from "@/verticals/malica-office/composition";
import {
  AdresseAReprendre,
  LONGUEUR_MIN_DU_MOT_DE_PASSE,
  type Reprise,
} from "@malica/socle/ports/auth";

/**
 * Le nouveau mot de passe, depuis le lien reçu par courriel.
 *
 * Le secret voyage dans le FRAGMENT de l'adresse : il n'atteint jamais un
 * serveur par la barre d'adresse. On le lit, puis on l'efface de l'historique
 * — un lien recopié depuis l'onglet ne doit pas le porter.
 */
export const Route = createFileRoute("/reinitialiser")({
  staticData: { titre: "auth.reset.title" },
  head: () => ({
    meta: [
      // Le secret ne part jamais dans un Referer, et la page ne s'indexe pas.
      { name: "referrer", content: "no-referrer" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: ReinitialiserDuLien,
});

/** Un autre lien reçu pendant que la page est ouverte la rouvre à neuf. */
function ReinitialiserDuLien() {
  return <Reinitialiser key={useCleDuSecret()} />;
}

function Reinitialiser() {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const [secret, setSecret] = useState<string | null>(null);
  const [motDePasse, setMotDePasse] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Le lien prouve l'adresse, mais personne n'avait confirmé celle de cet espace : la personne choisit.
  const [reprise, setReprise] = useState<Reprise | null>(null);

  useEffect(() => {
    const lu = window.location.hash.replace(/^#/, "");
    setSecret(lu.length >= 16 ? lu : "");
    if (lu) window.history.replaceState(null, "", window.location.pathname);
  }, []);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!secret) return;
    if (motDePasse !== confirmation) {
      setError(t("auth.reset.mismatch"));
      return;
    }
    setPending(true);
    setError(null);
    try {
      await office().auth.reinitialiser(secret, motDePasse);
      await navigate({ to: "/office", replace: true });
    } catch (err) {
      if (err instanceof AdresseAReprendre) setReprise(err.reprise);
      else setError(texteDeLEchecAuth(err, t, locale));
    } finally {
      setPending(false);
    }
  }

  if (reprise)
    return (
      <EspaceDejaOuvert
        reprise={reprise}
        motDePasse={motDePasse}
        onOuvert={() => void navigate({ to: "/office", replace: true })}
        onPerime={() => setReprise(null)}
      />
    );

  return (
    <CadreConnexion>
      <div className="cx-form">
        <div className="cx-head">
          <h1 className="cx-title">{t("auth.reset.title")}</h1>
        </div>

        {secret === "" ? (
          <p role="alert" className="cx-msg cx-err">
            {t("auth.reset.expired")}
          </p>
        ) : (
          <form onSubmit={onSubmit} className="cx-form">
            <ChampMotDePasse
              id="cx-nouveau"
              label={t("auth.reset.new")}
              value={motDePasse}
              onChange={setMotDePasse}
              erreur={Boolean(error)}
            />
            <ChampMotDePasse
              id="cx-confirmation"
              label={t("auth.reset.confirm")}
              value={confirmation}
              onChange={setConfirmation}
              erreur={Boolean(error)}
            />
            <p className="cx-hint">
              {t("auth.password.hint", { n: LONGUEUR_MIN_DU_MOT_DE_PASSE })}
            </p>

            {error && (
              <p id="cx-erreur" role="alert" className="cx-msg cx-err">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={pending || !secret}
              aria-busy={pending}
              className="cx-submit"
            >
              <span className="cx-fill" aria-hidden="true" />
              <span className="cx-label">
                {pending ? t("auth.pending") : t("auth.reset.submit")}
              </span>
            </button>
          </form>
        )}

        <Link to="/auth" className="cx-link-btn">
          {t("auth.reset.back")}
        </Link>
      </div>
    </CadreConnexion>
  );
}

function ChampMotDePasse({
  id,
  label,
  value,
  onChange,
  erreur,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (next: string) => void;
  erreur: boolean;
}) {
  return (
    <div className="cx-field">
      <label className="cx-lbl" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className="cx-input"
        type="password"
        value={value}
        required
        minLength={LONGUEUR_MIN_DU_MOT_DE_PASSE}
        autoComplete="new-password"
        aria-invalid={erreur || undefined}
        aria-describedby={erreur ? "cx-erreur" : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}
