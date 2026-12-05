/**
 * L'écran de connexion — se connecter, créer son accès ou demander un nouveau mot de passe.
 *
 * Route `/auth`, ouverte à tous. `?suite=` dit où revenir après la connexion (par défaut
 * `/office`), par exemple la page d'invitation. Une session déjà ouverte y renvoie aussitôt.
 * L'inscription ouvre la session dans le même geste : il n'y a pas de vérification par courriel.
 * « Continuer avec Google » ouvre la session par le compte Google (`ContinuerAvecGoogle`), quand
 * le serveur l'a ouvert.
 * Le mot de passe oublié répond pareil que l'adresse existe ou non.
 *
 * Les échecs viennent d'un motif typé du port d'authentification (`EchecAuth`), pas du texte
 * d'un tiers. Un service injoignable ne se dit jamais « vérifiez vos identifiants » : la
 * personne retaperait un mot de passe juste.
 */
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { CadreConnexion } from "@/components/malica/cadre-connexion";
import { ContinuerAvecGoogle } from "@/components/malica/continuer-avec-google";
import { useI18n } from "@/i18n";
import { texteDeLEchecAuth } from "@/lib/echec-d-authentification";
import { caracteresManquants } from "@/lib/longueur-du-mot-de-passe";
import { garderLOffreDuSite } from "@/lib/offre-du-site";
import { lireSuite, type SuiteApresConnexion } from "@/lib/suite-apres-connexion";
import { office } from "@/verticals/malica-office/composition";
import { LONGUEUR_MIN_DU_MOT_DE_PASSE } from "@malica/socle/ports/auth";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Connexion — Malica Office" },
      {
        name: "description",
        content:
          "Accédez à votre espace Malica Office : capture de pièces, écritures proposées par le Socle, supervision par votre comptabilité.",
      },
      { property: "og:title", content: "Connexion — Malica Office" },
      {
        property: "og:description",
        content: "Espace réservé aux organisations et à leur comptabilité mandatée.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  validateSearch: (search: Record<string, unknown>): SuiteApresConnexion => lireSuite(search),
  component: AuthPage,
});

type Mode = "signin" | "signup" | "forgot";

function AuthPage() {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { suite, mode: modeInitial, offre, nature } = Route.useSearch();
  const destination = suite ?? "/office";
  // « Créer ma comptabilité », depuis le site : après l'accès, la création s'ouvre sur un
  // cabinet. Une invitation en cours garde la priorité (elle ramène à son lien).
  const versLaCreationDUnCabinet = nature === "cabinet" && suite === undefined;
  const [mode, setMode] = useState<Mode>(modeInitial ?? "signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Le champ en cause : un mot de passe trop court ne met pas l'adresse en erreur (A-08).
  const [motDePasseSeul, setMotDePasseSeul] = useState(false);
  const [lienDemande, setLienDemande] = useState(false);
  const [voir, setVoir] = useState(false);
  const [majuscules, setMajuscules] = useState(false);

  useEffect(() => {
    let active = true;
    void office()
      .auth.session()
      .then((compte) => {
        if (!active || !compte) return;
        void (versLaCreationDUnCabinet
          ? navigate({ to: "/onboarding", search: { nature: "cabinet" }, replace: true })
          : navigate({ to: destination, replace: true }));
      })
      // L'API peut être injoignable : on laisse alors l'écran de connexion,
      // plutôt que de rejeter une promesse que personne n'attrape.
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [navigate, destination, versLaCreationDUnCabinet]);

  // L'offre cliquée sur le site : gardée pour l'étape « Votre forfait », qui la présélectionne.
  useEffect(() => {
    if (offre) garderLOffreDuSite(offre);
  }, [offre]);

  /** La session est ouverte (mot de passe ou Google) : l'écran mène où il doit. */
  async function entrer() {
    // La session lue avant l'inscription est en cache, et elle dit
    // « personne » : sans ceci, la page d'invitation où l'on revient
    // redemandait de créer un accès qu'on venait de créer (recette du
    // 8 novembre 2026). On l'oublie, la page suivante la relit.
    queryClient.removeQueries({ queryKey: ["compte"] });
    await (versLaCreationDUnCabinet
      ? navigate({ to: "/onboarding", search: { nature: "cabinet" }, replace: true })
      : navigate({ to: destination, replace: true }));
  }

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setMotDePasseSeul(false);
    // La longueur se contrôle ici, sans aller au serveur (A-02/A-08) : l'erreur la plus courante
    // ne coûte plus un aller-retour, et dit exactement ce qui manque.
    if (mode === "signup" && caracteresManquants(password) > 0) {
      setError(t("auth.error.passwordTooShort", { n: LONGUEUR_MIN_DU_MOT_DE_PASSE }));
      setMotDePasseSeul(true);
      return;
    }
    setPending(true);
    try {
      if (mode === "forgot") {
        // La réponse est la même que l'adresse existe ou non : on ne navigue
        // nulle part, on dit seulement où regarder.
        await office().auth.motDePasseOublie(email);
        setLienDemande(true);
        return;
      }
      if (mode === "signup") {
        // L'inscription ouvre la session dans le même geste : il n'existe pas
        // de vérification par courriel, et faire attendre une confirmation qui
        // n'arrivera jamais serait mentir à l'utilisateur.
        // La langue de l'écran reste au compte : ses courriels la suivront (A-04).
        await office().auth.inscription(email, password, displayName || undefined, locale);
      } else {
        await office().auth.connexion(email, password);
      }
      await entrer();
    } catch (err) {
      setError(texteDeLEchecAuth(err, t, locale));
    } finally {
      setPending(false);
    }
  }

  const invalide = error ? true : undefined;
  const adresseInvalide = error && !motDePasseSeul ? true : undefined;
  const manquants = caracteresManquants(password);
  const titre = mode === "forgot" ? t("auth.forgot.link") : t("auth.title");

  return (
    <CadreConnexion>
      <form onSubmit={onSubmit} className="cx-form">
        <div className="cx-head">
          <h1 className="cx-title">{titre}</h1>
          <p className="cx-sub">{mode === "forgot" ? t("auth.forgot.hint") : t("auth.subtitle")}</p>
        </div>

        {mode !== "forgot" && (
          <div className="cx-seg">
            {(["signin", "signup"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  setMode(m);
                  setError(null);
                  setLienDemande(false);
                }}
                aria-pressed={mode === m}
              >
                {m === "signin" ? t("auth.tab.signin") : t("auth.tab.signup")}
              </button>
            ))}
          </div>
        )}

        {lienDemande && (
          <p role="status" className="cx-msg cx-ok">
            {t("auth.forgot.sent")}
          </p>
        )}

        {mode === "signup" && (
          <div className="cx-field">
            <label className="cx-lbl" htmlFor="cx-nom">
              {t("auth.displayName")}
            </label>
            <input
              id="cx-nom"
              className="cx-input"
              type="text"
              value={displayName}
              autoComplete="name"
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </div>
        )}
        <div className="cx-field">
          <label className="cx-lbl" htmlFor="cx-email">
            {t("auth.email")}
          </label>
          <input
            id="cx-email"
            className="cx-input"
            type="email"
            value={email}
            required
            autoFocus
            autoComplete="email"
            aria-invalid={adresseInvalide}
            aria-describedby={adresseInvalide ? "cx-erreur" : undefined}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        {mode !== "forgot" && (
          <div className="cx-field">
            <div className="cx-lbl-row">
              <label className="cx-lbl" htmlFor="cx-mdp">
                {t("auth.password")}
              </label>
              {mode === "signin" && (
                <button
                  type="button"
                  className="cx-link-btn"
                  onClick={() => {
                    setMode("forgot");
                    setError(null);
                    setLienDemande(false);
                  }}
                >
                  {t("auth.forgot.link")}
                </button>
              )}
            </div>
            <span className="cx-pwd">
              <input
                id="cx-mdp"
                className="cx-input"
                type={voir ? "text" : "password"}
                value={password}
                required
                autoComplete={mode === "signup" ? "new-password" : "current-password"}
                aria-invalid={invalide}
                aria-describedby={
                  [error ? "cx-erreur" : null, mode === "signup" ? "cx-mdp-aide" : null]
                    .filter(Boolean)
                    .join(" ") || undefined
                }
                onChange={(e) => {
                  setPassword(e.target.value);
                  // Corrigé pendant la saisie : l'erreur de longueur n'a plus lieu d'être.
                  if (motDePasseSeul && caracteresManquants(e.target.value) === 0) {
                    setError(null);
                    setMotDePasseSeul(false);
                  }
                }}
                onKeyUp={(e) => setMajuscules(e.getModifierState("CapsLock"))}
                onBlur={() => setMajuscules(false)}
              />
              <button
                type="button"
                className="cx-eye"
                aria-pressed={voir}
                aria-label={voir ? t("auth.password.hide") : t("auth.password.show")}
                onClick={() => setVoir((v) => !v)}
              >
                <svg
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
                  <circle cx="12" cy="12" r="3" />
                  {voir && <path d="M4 4l16 16" />}
                </svg>
              </button>
            </span>
            {majuscules && (
              <p role="status" className="cx-msg cx-warn">
                {t("auth.caps")}
              </p>
            )}
            {mode === "signup" && (
              <p id="cx-mdp-aide" className="cx-hint" aria-live="polite">
                {password.length > 0 && manquants > 0
                  ? t("auth.password.remaining", { count: manquants })
                  : t("auth.password.hint", { n: LONGUEUR_MIN_DU_MOT_DE_PASSE })}
              </p>
            )}
          </div>
        )}

        {error && (
          <p id="cx-erreur" role="alert" className="cx-msg cx-err">
            {error}
          </p>
        )}

        <button type="submit" disabled={pending} aria-busy={pending} className="cx-submit">
          <span className="cx-fill" aria-hidden="true" />
          <span className="cx-label">
            {pending
              ? t("auth.pending")
              : mode === "signin"
                ? t("auth.submit.signin")
                : mode === "forgot"
                  ? t("auth.forgot.submit")
                  : t("auth.submit.signup")}
            {!pending && (
              <svg
                className="cx-flip"
                viewBox="0 0 24 24"
                width="16"
                height="16"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M5 12h14M13 6l6 6-6 6" />
              </svg>
            )}
          </span>
        </button>

        {mode !== "forgot" && (
          <ContinuerAvecGoogle inscription={mode === "signup"} onConnecte={() => void entrer()} />
        )}

        {mode === "forgot" && (
          <button
            type="button"
            className="cx-link-btn"
            onClick={() => {
              setMode("signin");
              setError(null);
              setLienDemande(false);
            }}
          >
            {t("auth.reset.back")}
          </button>
        )}
      </form>
    </CadreConnexion>
  );
}
