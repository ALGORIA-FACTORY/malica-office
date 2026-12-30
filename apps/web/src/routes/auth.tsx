/**
 * L'accès — créer son accès, se connecter, ou demander un nouveau mot de passe.
 *
 * Route `/auth`, ouverte à tous. `?suite=` dit où revenir après la connexion (par défaut
 * `/office`), par exemple la page d'invitation. Une session déjà ouverte y renvoie aussitôt.
 * On entre aussitôt : l'inscription ouvre la session, et l'adresse se prouve plus tard, par un e-mail.
 * Une adresse qui a déjà un accès le dit, avec les deux portes qui l'ouvrent. « Continuer avec
 * Google » ouvre la session par le compte Google (`ContinuerAvecGoogle`), quand le serveur l'a ouvert.
 * Le mot de passe oublié répond pareil que l'adresse existe ou non.
 *
 * Le dessin de l'arrivée (maquettes A et A0, 6 décembre 2026) : Google en premier, puis « ou »,
 * puis l'e-mail ; un seul bouton plein ; « Déjà un compte ? Se connecter » en bas. Un accès
 * neuf mène à « Bienvenue » (`/onboarding`).
 *
 * Les échecs viennent d'un motif typé du port d'authentification (`EchecAuth`), pas du texte
 * d'un tiers. Un service injoignable ne se dit jamais « vérifiez vos identifiants » : la
 * personne retaperait un mot de passe juste.
 */
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { CadreArrivee, PortraitDeMalica } from "@/components/malica/cadre-arrivee";
import { ContinuerAvecGoogle } from "@/components/malica/continuer-avec-google";
import { EspaceDejaOuvert } from "@/components/malica/espace-deja-ouvert";
import { useI18n } from "@/i18n";
import { texteDeLEchecAuth } from "@/lib/echec-d-authentification";
import { caracteresManquants } from "@/lib/longueur-du-mot-de-passe";
import { garderLOffreDuSite } from "@/lib/offre-du-site";
import { lireSuite, type SuiteApresConnexion } from "@/lib/suite-apres-connexion";
import { office } from "@/verticals/malica-office/composition";
import { EchecAuth, LONGUEUR_MIN_DU_MOT_DE_PASSE, type Reprise } from "@malica/socle/ports/auth";

export const Route = createFileRoute("/auth")({
  staticData: { titre: "arrivee.connexion.entrer" },
  head: () => ({
    meta: [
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

function OeilDuMotDePasse({ voir }: { voir: boolean }) {
  return (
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
  );
}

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
  // L'adresse a déjà un accès : l'écran le dit, et mène à l'une des deux portes.
  const [dejaInscrit, setDejaInscrit] = useState(false);
  // L'adresse est prouvée, mais un compte en attente la tenait : la personne choisit.
  const [reprise, setReprise] = useState<Reprise | null>(null);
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

  // L'offre cliquée sur le site : gardée pour l'étape « Votre offre », qui la présélectionne.
  useEffect(() => {
    if (offre) garderLOffreDuSite(offre);
  }, [offre]);

  /**
   * La session est ouverte (mot de passe ou Google) : l'écran mène où il doit. Un accès neuf
   * voit d'abord « Bienvenue » — sauf s'il revient à une invitation, qui est sa suite.
   */
  async function entrer(nouveau: boolean) {
    // La session lue avant l'inscription est en cache, et elle dit
    // « personne » : sans ceci, la page d'invitation où l'on revient
    // redemandait de créer un accès qu'on venait de créer (recette du
    // 8 novembre 2026). On l'oublie, la page suivante la relit.
    queryClient.removeQueries({ queryKey: ["compte"] });
    if (suite) {
      await navigate({ to: suite, replace: true });
      return;
    }
    if (nouveau || versLaCreationDUnCabinet) {
      await navigate({
        to: "/onboarding",
        search: versLaCreationDUnCabinet ? { nature: "cabinet" } : {},
        replace: true,
      });
      return;
    }
    await navigate({ to: destination, replace: true });
  }

  function changerDeMode(m: Mode) {
    setMode(m);
    setError(null);
    setMotDePasseSeul(false);
    setLienDemande(false);
    setDejaInscrit(false);
  }

  /** « Nouveau mot de passe » : l'adresse est connue, la demande part dans le même geste. */
  async function demanderUnMotDePasse() {
    changerDeMode("forgot");
    await envoyer("forgot");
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
    await envoyer(mode);
  }

  async function envoyer(mode: Mode) {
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
        // La langue de l'écran reste au compte : ses courriels la suivront (A-04).
        const { nouveau } = await office().auth.inscription(
          email,
          password,
          displayName || undefined,
          locale,
        );
        await entrer(nouveau);
      } else {
        await office().auth.connexion(email, password);
        await entrer(false);
      }
    } catch (err) {
      if (err instanceof EchecAuth && err.motif === "adresse_prise") setDejaInscrit(true);
      else setError(texteDeLEchecAuth(err, t, locale));
    } finally {
      setPending(false);
    }
  }

  const invalide = error ? true : undefined;
  const adresseInvalide = error && !motDePasseSeul ? true : undefined;
  const manquants = caracteresManquants(password);
  const titre =
    mode === "forgot"
      ? t("auth.forgot.link")
      : mode === "signup"
        ? t("arrivee.acces.titre")
        : t("arrivee.connexion.titre");

  if (reprise)
    return (
      <EspaceDejaOuvert
        reprise={reprise}
        onOuvert={(nouveau) => void entrer(nouveau)}
        onPerime={() => setReprise(null)}
      />
    );
  if (dejaInscrit)
    return (
      <CadreArrivee retour={() => setDejaInscrit(false)}>
        <span className="arv-espace" />
        <PortraitDeMalica />
        <h1 className="arv-centre">{t("acces.deja.titre")}</h1>
        <p className="arv-sous arv-centre">
          <b dir="ltr" className="arv-adresse">
            {email}
          </b>
          <br />
          {t("acces.deja.sous")}
        </p>
        <span className="arv-espace" />
        <button
          type="button"
          className="arv-bouton"
          onClick={() => {
            // Le mot de passe essayé n'est pas celui de cet accès : le champ s'ouvre vide.
            setPassword("");
            changerDeMode("signin");
          }}
        >
          {t("arrivee.connexion.entrer")}
        </button>
        <button
          type="button"
          className="arv-bouton"
          data-genre="second"
          onClick={() => void demanderUnMotDePasse()}
        >
          {t("auth.reset.title")}
        </button>
      </CadreArrivee>
    );

  return (
    <CadreArrivee>
      <form onSubmit={onSubmit} className="arv-colonne arv-acces">
        <h1>{titre}</h1>
        {mode === "forgot" ? <p className="arv-sous">{t("auth.forgot.hint")}</p> : null}

        {mode !== "forgot" ? (
          <ContinuerAvecGoogle
            inscription={mode === "signup"}
            onConnecte={(nouveau) => void entrer(nouveau)}
            onReprise={setReprise}
            onDejaInscrit={(adresse) => {
              setEmail(adresse);
              setDejaInscrit(true);
            }}
          />
        ) : null}

        {lienDemande ? (
          <p role="status" className="arv-msg" data-ton="ok">
            {t("auth.forgot.sent")}
          </p>
        ) : null}

        {mode === "signup" ? (
          <label className="arv-champ">
            {t("auth.displayName")}
            <input
              type="text"
              value={displayName}
              autoComplete="name"
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </label>
        ) : null}

        <label className="arv-champ">
          {t("auth.email")}
          <input
            type="email"
            value={email}
            required
            autoComplete="email"
            inputMode="email"
            aria-invalid={adresseInvalide}
            aria-describedby={adresseInvalide ? "arv-erreur" : undefined}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>

        {mode !== "forgot" ? (
          <div className="arv-champ">
            <span className="arv-champ-ligne">
              <label htmlFor="arv-mdp">{t("auth.password")}</label>
              {mode === "signin" ? (
                <button
                  type="button"
                  className="arv-lien"
                  data-discret
                  onClick={() => changerDeMode("forgot")}
                >
                  {t("auth.forgot.link")}
                </button>
              ) : null}
            </span>
            <span className="arv-mdp">
              <input
                id="arv-mdp"
                type={voir ? "text" : "password"}
                value={password}
                required
                autoComplete={mode === "signup" ? "new-password" : "current-password"}
                aria-invalid={invalide}
                aria-describedby={
                  [error ? "arv-erreur" : null, mode === "signup" ? "arv-mdp-aide" : null]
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
                aria-pressed={voir}
                aria-label={voir ? t("auth.password.hide") : t("auth.password.show")}
                onClick={() => setVoir((v) => !v)}
              >
                <OeilDuMotDePasse voir={voir} />
              </button>
            </span>
            {majuscules ? (
              <p role="status" className="arv-aide">
                {t("auth.caps")}
              </p>
            ) : null}
            {mode === "signup" ? (
              <p id="arv-mdp-aide" className="arv-aide" aria-live="polite">
                {password.length > 0 && manquants > 0
                  ? t("auth.password.remaining", { count: manquants })
                  : t("auth.password.hint", { n: LONGUEUR_MIN_DU_MOT_DE_PASSE })}
              </p>
            ) : null}
          </div>
        ) : null}

        {error ? (
          <p id="arv-erreur" role="alert" className="arv-msg" data-ton="erreur">
            {error}
          </p>
        ) : null}

        <span className="arv-espace" />

        <button type="submit" disabled={pending} aria-busy={pending} className="arv-bouton">
          {pending
            ? t("auth.pending")
            : mode === "signin"
              ? t("arrivee.connexion.entrer")
              : mode === "forgot"
                ? t("auth.forgot.submit")
                : t("auth.submit.signup")}
        </button>

        {mode === "forgot" ? (
          <p className="arv-pied">
            <button type="button" className="arv-lien" onClick={() => changerDeMode("signin")}>
              {t("auth.reset.back")}
            </button>
          </p>
        ) : (
          <p className="arv-pied">
            {mode === "signup" ? t("arrivee.acces.deja") : t("arrivee.connexion.pasEncore")}{" "}
            <button
              type="button"
              className="arv-lien"
              onClick={() => changerDeMode(mode === "signup" ? "signin" : "signup")}
            >
              {mode === "signup" ? t("arrivee.connexion.entrer") : t("auth.tab.signup")}
            </button>
          </p>
        )}
      </form>
    </CadreArrivee>
  );
}
