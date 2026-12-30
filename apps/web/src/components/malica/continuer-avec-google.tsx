/**
 * « Continuer avec Google » (5 décembre 2026).
 *
 * Le bouton officiel de Google Identity Services, dessiné par Google lui-même dans son cadre :
 * ses couleurs et son texte suivent les règles de marque de Google, et la langue de l'écran. Il
 * remet au navigateur un jeton d'identité, que l'API vérifie (`POST /auth/google`) avant
 * d'ouvrir la session.
 *
 * Il ne paraît que si le serveur a un identifiant de client Google (`/auth/fournisseurs`).
 *
 * Dans l'application installée (21 décembre 2026), Google refuse son bouton : une vue web
 * embarquée n'est pas un navigateur. La même pilule ouvre alors le sélecteur de comptes
 * d'Android (`coque().identite.google`), qui rend un jeton d'identité émis pour le même client
 * web : l'API le vérifie par le même chemin (`POST /auth/google`). Une coque trop ancienne pour
 * avoir le greffon ne montre pas le bouton.
 *
 * Le dessin de l'arrivée (6 décembre 2026) : Google en premier, puis « ou », puis l'e-mail.
 * « ou » ne paraît qu'avec le bouton : sans Google, l'e-mail vient seul. La pilule que l'on voit
 * est celle de la maquette (le G en couleurs sur le fond de l'écran, en clair comme en sombre) ;
 * le bouton officiel de Google est posé dessus, transparent, et c'est lui qui reçoit le clic :
 * aucun secret de client n'est nécessaire, le jeton vient de Google comme avant.
 */
import { useEffect, useRef, useState } from "react";

import { coque, estNatif } from "@/capabilities/coque";
import { useI18n } from "@/i18n";
import { texteDeLEchecAuth } from "@/lib/echec-d-authentification";
import { office } from "@/verticals/malica-office/composition";
import { AdresseAReprendre, EchecAuth, type Reprise } from "@malica/socle/ports/auth";

const SCRIPT_GOOGLE = "https://accounts.google.com/gsi/client";

interface Gis {
  accounts: {
    id: {
      initialize: (options: {
        client_id: string;
        callback: (reponse: { credential?: string }) => void;
        ux_mode?: "popup";
        context?: "signin" | "signup" | "use";
      }) => void;
      renderButton: (cadre: HTMLElement, options: Record<string, unknown>) => void;
    };
  };
}

function gis(): Gis | undefined {
  return (globalThis as { google?: Gis }).google;
}

/** Le script de Google, chargé une fois, à la demande. */
let chargement: Promise<void> | null = null;
function chargerGoogle(): Promise<void> {
  if (gis()) return Promise.resolve();
  chargement ??= new Promise<void>((resoudre, rejeter) => {
    const script = document.createElement("script");
    script.src = SCRIPT_GOOGLE;
    script.async = true;
    script.onload = () => resoudre();
    script.onerror = () => {
      chargement = null;
      rejeter(new Error("script de Google injoignable"));
    };
    document.head.appendChild(script);
  });
  return chargement;
}

/** Le G de Google, en couleurs, tel que la maquette le pose sur la pilule. */
function LogoGoogle() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden>
      <path
        fill="#EA4335"
        d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.8 6C12.4 13.6 17.7 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z"
      />
      <path
        fill="#FBBC05"
        d="M10.5 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.3.8-4.7l-7.8-6C1 16.6 0 20.2 0 24s1 7.4 2.7 10.7l7.8-6z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.8 6C6.6 42.6 14.6 48 24 48z"
      />
    </svg>
  );
}

export function ContinuerAvecGoogle({
  inscription,
  onConnecte,
  onReprise,
  onDejaInscrit,
}: {
  /** À la création d'un accès : Google le sait (`context: "signup"`). */
  inscription: boolean;
  /** La session est ouverte : l'écran mène où il mène après une connexion. */
  onConnecte: (nouveau: boolean) => void;
  /** Google prouve l'adresse, mais un compte en attente la tenait : la personne choisit. */
  onReprise: (reprise: Reprise) => void;
  /** Un compte prouvé tient cette adresse, et ne s'ouvre pas par Google. */
  onDejaInscrit: (adresse: string) => void;
}) {
  const { t, locale } = useI18n();
  const cadre = useRef<HTMLDivElement>(null);
  const [client, setClient] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  // La largeur de la pilule : le bouton de Google, posé dessus, la couvre toute (400 px au
  // plus), et se redessine si elle change (rotation, fenêtre).
  const [largeur, setLargeur] = useState(0);
  useEffect(() => {
    const el = cadre.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const veille = new ResizeObserver(() => setLargeur(Math.round(el.clientWidth)));
    veille.observe(el);
    return () => veille.disconnect();
  }, [client]);

  const natif = estNatif();
  const [enCours, setEnCours] = useState(false);

  useEffect(() => {
    let actif = true;
    Promise.resolve()
      .then(async () => {
        if (natif && !(await coque().identite.google.disponible())) return null;
        return (await office().auth.fournisseurs()).google;
      })
      .then((id) => {
        if (actif) setClient(id);
      })
      .catch(() => undefined);
    return () => {
      actif = false;
    };
  }, [natif]);

  const connecterRef = useRef(connecter);
  connecterRef.current = connecter;
  function connecter(jeton: string) {
    setErreur(null);
    return office()
      .auth.connexionGoogle(jeton, locale)
      .then(({ nouveau }) => onConnecte(nouveau))
      .catch((e: unknown) => {
        if (e instanceof AdresseAReprendre) onReprise(e.reprise);
        else if (e instanceof EchecAuth && e.motif === "adresse_prise" && e.adresse)
          onDejaInscrit(e.adresse);
        else setErreur(texteDeLEchecAuth(e, t, locale));
      });
  }

  /** Dans la coque : le sélecteur de comptes d'Android, puis la même route que le site. */
  function choisirLeCompte() {
    if (!client || enCours) return;
    setEnCours(true);
    setErreur(null);
    coque()
      .identite.google.jeton(client)
      .then((jeton) => (jeton ? connecter(jeton) : undefined))
      .catch((e: unknown) => setErreur(texteDeLEchecAuth(e, t, locale)))
      .finally(() => setEnCours(false));
  }

  useEffect(() => {
    if (natif || !client || !cadre.current) return;
    let actif = true;
    chargerGoogle()
      .then(() => {
        const google = gis();
        if (!actif || !google || !cadre.current) return;
        google.accounts.id.initialize({
          client_id: client,
          ux_mode: "popup",
          context: inscription ? "signup" : "signin",
          callback: (reponse) => {
            if (reponse.credential) void connecterRef.current(reponse.credential);
          },
        });
        cadre.current.replaceChildren();
        google.accounts.id.renderButton(cadre.current, {
          type: "standard",
          theme: "outline",
          size: "large",
          shape: "pill",
          text: "continue_with",
          logo_alignment: "center",
          width: Math.min(400, Math.max(200, largeur || cadre.current.clientWidth || 320)),
          locale,
        });
      })
      .catch(() => {
        if (actif) setClient(null);
      });
    return () => {
      actif = false;
    };
  }, [natif, client, inscription, locale, largeur]);

  if (!client) return null;
  return (
    <>
      {natif ? (
        <button
          type="button"
          className="arv-google"
          data-connexion-google
          onClick={choisirLeCompte}
          disabled={enCours}
          aria-busy={enCours}
        >
          <span className="arv-google-visuel">
            <LogoGoogle />
            {t("arrivee.google")}
          </span>
        </button>
      ) : (
        <div className="arv-google" data-connexion-google>
          {/* La pilule de la maquette, que l'on voit ; le bouton de Google, posé dessus et
            transparent, reçoit le clic et le clavier : la connexion reste la sienne. */}
          <span className="arv-google-visuel" aria-hidden="true">
            <LogoGoogle />
            {t("arrivee.google")}
          </span>
          <div ref={cadre} className="arv-google-cadre" />
        </div>
      )}
      {erreur && (
        <p role="alert" className="arv-msg" data-ton="erreur">
          {erreur}
        </p>
      )}
      <p className="arv-ou" aria-hidden="true">
        {t("auth.ou")}
      </p>
    </>
  );
}
