/**
 * « Continuer avec Google » (5 décembre 2026).
 *
 * Le bouton officiel de Google Identity Services, dessiné par Google lui-même dans son cadre :
 * ses couleurs et son texte suivent les règles de marque de Google, et la langue de l'écran. Il
 * remet au navigateur un jeton d'identité, que l'API vérifie (`POST /auth/google`) avant
 * d'ouvrir la session.
 *
 * Il ne paraît que si le serveur a un identifiant de client Google (`/auth/fournisseurs`), et
 * jamais dans l'application installée : Google refuse sa connexion dans une vue web embarquée.
 */
import { useEffect, useRef, useState } from "react";

import { estNatif } from "@/capabilities/coque";
import { useI18n } from "@/i18n";
import { texteDeLEchecAuth } from "@/lib/echec-d-authentification";
import { office } from "@/verticals/malica-office/composition";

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

export function ContinuerAvecGoogle({
  inscription,
  onConnecte,
}: {
  /** Sur l'onglet « Créer un accès » : Google dit « S'inscrire avec Google ». */
  inscription: boolean;
  /** La session est ouverte : l'écran mène où il mène après une connexion. */
  onConnecte: (nouveau: boolean) => void;
}) {
  const { t, locale } = useI18n();
  const cadre = useRef<HTMLDivElement>(null);
  const [client, setClient] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const rappel = useRef(onConnecte);
  rappel.current = onConnecte;

  useEffect(() => {
    if (estNatif()) return;
    let actif = true;
    Promise.resolve()
      .then(() => office().auth.fournisseurs())
      .then((f) => {
        if (actif) setClient(f.google);
      })
      .catch(() => undefined);
    return () => {
      actif = false;
    };
  }, []);

  useEffect(() => {
    if (!client || !cadre.current) return;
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
            if (!reponse.credential) return;
            setErreur(null);
            office()
              .auth.connexionGoogle(reponse.credential, locale)
              .then(({ nouveau }) => rappel.current(nouveau))
              .catch((e: unknown) => setErreur(texteDeLEchecAuth(e, t, locale)));
          },
        });
        const sombre = document.documentElement.classList.contains("dark");
        cadre.current.replaceChildren();
        google.accounts.id.renderButton(cadre.current, {
          type: "standard",
          theme: sombre ? "filled_black" : "outline",
          size: "large",
          shape: "rectangular",
          text: inscription ? "signup_with" : "continue_with",
          logo_alignment: "center",
          width: Math.min(400, Math.max(200, cadre.current.clientWidth || 320)),
          locale,
        });
      })
      .catch(() => {
        if (actif) setClient(null);
      });
    return () => {
      actif = false;
    };
  }, [client, inscription, locale, t]);

  if (!client) return null;
  return (
    <div className="cx-google" data-connexion-google>
      <p className="cx-ou" aria-hidden="true">
        <span>{t("auth.ou")}</span>
      </p>
      <div ref={cadre} className="cx-google-bouton" />
      {erreur && (
        <p role="alert" className="cx-msg cx-err">
          {erreur}
        </p>
      )}
    </div>
  );
}
