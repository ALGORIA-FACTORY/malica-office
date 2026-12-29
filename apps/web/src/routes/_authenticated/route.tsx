/**
 * La garde de l'espace connecté — aucune page privée ne s'ouvre sans session.
 *
 * Toutes les routes `_authenticated` passent ici à chaque navigation, donc la garde reste
 * gratuite : la session déjà connue est rendue sans réseau, relue en arrière-plan. Sans compte,
 * retour à `/auth`. Les libellés des espaces arrivent en même temps que la session, avant le
 * premier écran.
 *
 * Le cache de l'appareil est remis AVANT le premier écran (attente bornée à 250 ms), pour
 * qu'il s'affiche aussitôt. Une session perdue ailleurs ramène à la connexion en vidant le cache
 * de requêtes. Un réseau absent se dit avec un bouton « Réessayer » ; tout autre échec remonte.
 */
import { useQueryClient } from "@tanstack/react-query";
import {
  createFileRoute,
  Outlet,
  redirect,
  useNavigate,
  useRouteContext,
  useRouter,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { attesterSiLeMoment } from "@/capabilities/attestation-play";
import { versionClient } from "@/capabilities/coque";
import { localeRangee, useI18n } from "@/i18n";
import { chargerLesEspaces } from "@/i18n/dictionnaires";
import { garderLeCache, restaurerLeCache } from "@/lib/cache-de-l-appareil";
import { reprendreMesAvis } from "@/lib/inscription-des-avis";
import { SESSION_PERDUE } from "@/verticals/malica-office/adapters/http/auth";
import { EchecAuth } from "@malica/socle/ports/auth";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async () => {
    // Cette garde s'exécute à chaque navigation : elle doit rester gratuite.
    // `session()` rend le compte déjà connu sans aller au réseau, et ne le
    // relit qu'en arrière-plan (`adapters/http/auth.ts`, 8 novembre 2026).
    // La composition est importée ici, à la demande : cette garde part avec le
    // premier écran de toutes les pages, et la vitrine n'en a pas l'usage.
    // Les libellés des espaces (cabinet, PME, tour) arrivent avant leur
    // premier écran, en même temps que la session : `i18n/dictionnaires.ts`.
    const [{ office }] = await Promise.all([
      import("@/verticals/malica-office/composition"),
      chargerLesEspaces(localeRangee()),
    ]);
    const compte = await office().auth.session();
    if (!compte) throw redirect({ to: "/auth" });
    return { user: compte };
  },
  // La garde attend le réseau : sur un téléphone, ce peut être dix secondes
  // avant que l'hôte soit déclaré injoignable. Une page vide pendant ce temps
  // ressemble à une panne ; une ligne dit ce qui se passe.
  pendingMs: 300,
  // Le routeur garde un écran d'attente au moins 500 ms une fois montré, pour
  // qu'il ne clignote pas. Ici, il est déjà peint par le serveur (la route ne
  // se rend pas côté serveur, son attente si) : le retenir n'évitait aucun
  // clignotement et retardait d'autant le premier écran réel (mesuré : la
  // session répondait à 0,2 s, l'écran venait à 0,7 s).
  pendingMinMs: 0,
  pendingComponent: Ouverture,
  errorComponent: Refus,
  component: AvecLeCacheDeLAppareil,
});

/**
 * Ce que l'appareil gardait de cette session est remis AVANT le premier
 * écran : il s'affiche aussitôt, puis se relit en arrière-plan
 * (`lib/cache-de-l-appareil`). L'attente est bornée : un stockage lent ne
 * retient jamais l'ouverture plus de 250 ms — l'écran part alors du réseau,
 * comme avant.
 */
const ATTENTE_MAX_MS = 250;

function AvecLeCacheDeLAppareil() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { user } = useRouteContext({ from: "/_authenticated" });
  const [pret, setPret] = useState(false);

  // La session a pris fin ailleurs (relue en arrière-plan) : retour à la
  // connexion, sans rien garder de l'écran.
  useEffect(() => {
    const perdue = () => {
      qc.clear();
      void navigate({ to: "/auth" });
    };
    window.addEventListener(SESSION_PERDUE, perdue);
    return () => window.removeEventListener(SESSION_PERDUE, perdue);
  }, [qc, navigate]);

  useEffect(() => {
    let vivant = true;
    const version = versionClient();
    const fin = setTimeout(() => vivant && setPret(true), ATTENTE_MAX_MS);
    void restaurerLeCache(qc, user.id, version, Date.now(), () => vivant).finally(() => {
      clearTimeout(fin);
      if (vivant) setPret(true);
    });
    const arreter = garderLeCache(qc, user.id, version);
    return () => {
      vivant = false;
      clearTimeout(fin);
      arreter();
    };
  }, [qc, user.id]);

  // L'attestation Play de l'application Android, en observation : une fois par jour.
  useEffect(() => {
    void attesterSiLeMoment();
  }, [user.id]);

  // Les avis de ce téléphone suivent la session qui vient de s'ouvrir.
  useEffect(() => {
    void reprendreMesAvis();
  }, [user.id]);

  return pret ? <Outlet /> : null;
}

function Ouverture() {
  const { t } = useI18n();
  return (
    <div className="grid min-h-screen place-items-center bg-background px-4 text-foreground">
      <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
    </div>
  );
}

/**
 * Un réseau absent n'est pas une panne de l'application : on le dit, et on
 * propose de réessayer. Tout autre échec remonte à la frontière de la racine.
 */
function Refus({ error }: ErrorComponentProps) {
  const { t } = useI18n();
  const router = useRouter();
  if (!(error instanceof EchecAuth) || error.motif !== "reseau") throw error;
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 text-foreground">
      <div className="max-w-md text-center">
        <p className="text-sm text-muted-foreground">{t("common.horsLigne")}</p>
        <button
          type="button"
          onClick={() => void router.invalidate()}
          className="mt-6 inline-flex min-h-[44px] items-center justify-center bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
        >
          {t("common.reessayer")}
        </button>
      </div>
    </div>
  );
}
