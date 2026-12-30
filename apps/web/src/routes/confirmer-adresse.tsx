import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { CLE_DE_L_ADRESSE } from "@/hooks/use-adresse-du-compte";
import { CadreConnexion } from "@/components/malica/cadre-connexion";
import { useCleDuSecret } from "@/hooks/use-lien-d-app";
import { useI18n } from "@/i18n";
import { texteDeLEchecAuth } from "@/lib/echec-d-authentification";
import { office } from "@/verticals/malica-office/composition";
import { EchecAuth } from "@malica/socle/ports/auth";

/**
 * L'adresse, prouvée depuis le lien reçu par courriel.
 *
 * Le secret voyage dans le FRAGMENT : il n'atteint jamais un serveur par la barre d'adresse. On le
 * lit, on l'efface de l'historique, et l'onglet le garde le temps de se connecter : seule la
 * personne CONNECTÉE à ce compte prouve son adresse. Un lien ouvert par un inconnu, ou par le robot
 * d'une messagerie, ne prouve rien.
 *
 * Prouvée, l'adresse ne se fête pas : la personne entre dans son espace. `?arret=1` est l'autre lien
 * du même courriel, « Ce n'est pas moi » : un geste, et plus aucun rappel ne part.
 */
export const Route = createFileRoute("/confirmer-adresse")({
  staticData: { titre: "adresse.changer.titre" },
  // Le titre est celui de la racine (aucune langue figée) ; le secret ne part
  // jamais dans un Referer.
  head: () => ({
    meta: [
      { name: "referrer", content: "no-referrer" },
      { name: "robots", content: "noindex" },
    ],
  }),
  // Le routeur lit `?arret=1` comme un nombre.
  validateSearch: (s: Record<string, unknown>): { arret?: 1 } =>
    s["arret"] === 1 ? { arret: 1 } : {},
  component: ConfirmerAdresseDuLien,
});

/** Le secret, le temps d'une session d'onglet : il survit à la connexion. */
const CLE = "malica.adresse.secret";

function recupererLeSecret(): string | null {
  const brut = window.location.hash.replace(/^#/, "");
  try {
    if (brut) sessionStorage.setItem(CLE, brut);
    else return sessionStorage.getItem(CLE);
  } catch {
    // Stockage refusé (navigation privée stricte) : le secret vit dans la page.
  }
  if (brut)
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
  return brut || null;
}

function oublierLeSecret() {
  try {
    sessionStorage.removeItem(CLE);
  } catch {
    /* rien à ranger */
  }
}

/** Un autre lien reçu pendant que la page est ouverte la rouvre à neuf. */
function ConfirmerAdresseDuLien() {
  return <LeLien key={useCleDuSecret()} />;
}

function LeLien() {
  const { arret } = Route.useSearch();
  const [secret, setSecret] = useState<string | null | undefined>(undefined);
  useEffect(() => setSecret(recupererLeSecret()), []);
  if (secret === undefined) return <CadreConnexion>{null}</CadreConnexion>;
  return arret ? <CeNEstPasMoi secret={secret} /> : <ProuverLAdresse secret={secret} />;
}

function Page({ titre, children }: { titre: string; children: React.ReactNode }) {
  return (
    <CadreConnexion>
      <div className="cx-form">
        <div className="cx-head">
          <h1 className="cx-title">{titre}</h1>
        </div>
        {children}
      </div>
    </CadreConnexion>
  );
}

function ProuverLAdresse({ secret }: { secret: string | null }) {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const compte = useQuery({ queryKey: ["compte"], queryFn: () => office().auth.session() });
  const connecte = Boolean(compte.data);
  const prouver = useMutation({
    mutationFn: () => office().auth.confirmerAdresse(secret ?? ""),
    onSuccess: async () => {
      oublierLeSecret();
      await qc.invalidateQueries({ queryKey: CLE_DE_L_ADRESSE });
      await navigate({ to: "/office", replace: true });
    },
  });
  const { mutate } = prouver;
  useEffect(() => {
    if (connecte) mutate();
  }, [connecte, mutate]);
  const renvoyer = useMutation({ mutationFn: () => office().auth.renvoyerConfirmation() });
  const changer = useMutation({
    mutationFn: () => office().auth.deconnexion(),
    onSuccess: () => {
      qc.clear();
      void navigate({ to: "/auth", search: { suite: "/confirmer-adresse" } });
    },
  });

  const titre = t("adresse.changer.titre");
  const continuer = (
    <Link to="/office" className="cx-link-btn">
      {t("adresse.page.continuer")}
    </Link>
  );

  if (compte.isSuccess && !connecte)
    return (
      <Page titre={titre}>
        <p className="cx-sub">{t("adresse.page.connexion")}</p>
        <Link to="/auth" search={{ suite: "/confirmer-adresse" }} className="cx-submit">
          {t("arrivee.connexion.entrer")}
        </Link>
      </Page>
    );
  const echec = compte.error ?? prouver.error;
  if (!echec)
    return (
      <Page titre={titre}>
        <p className="cx-hint" aria-busy="true">
          {t("auth.pending")}
        </p>
      </Page>
    );
  const motif = echec instanceof EchecAuth ? echec.motif : null;
  const perime = motif === "lien_expire" || motif === "saisie";
  return (
    <Page titre={titre}>
      {renvoyer.data === true ? (
        <p role="status" className="cx-msg">
          {t("adresse.renvoye")}
        </p>
      ) : (
        <p role="alert" className="cx-msg cx-err">
          {renvoyer.data === false
            ? t("adresse.nonEnvoye")
            : renvoyer.isError
              ? texteDeLEchecAuth(renvoyer.error, t, locale, "auth.error.unreachable")
              : perime
                ? t("adresse.page.expiree")
                : texteDeLEchecAuth(echec, t, locale, "auth.error.unreachable")}
        </p>
      )}
      {motif === "autre_compte" ? (
        <button
          type="button"
          className="cx-submit"
          disabled={changer.isPending}
          onClick={() => changer.mutate()}
        >
          {t("adresse.page.changerDeCompte")}
        </button>
      ) : perime && renvoyer.data !== true ? (
        <button
          type="button"
          className="cx-submit"
          disabled={renvoyer.isPending}
          onClick={() => renvoyer.mutate()}
        >
          {t("adresse.renvoyer")}
        </button>
      ) : null}
      {continuer}
    </Page>
  );
}

/** « Ce n'est pas moi » : un bouton, pour que le robot d'une messagerie n'arrête rien à sa place. */
function CeNEstPasMoi({ secret }: { secret: string | null }) {
  const { t, locale } = useI18n();
  const arreter = useMutation({
    mutationFn: () => office().auth.arreterLesRappels(secret ?? ""),
    onSuccess: oublierLeSecret,
  });
  if (arreter.isSuccess)
    return (
      <Page titre={t("adresse.arret.fait")}>
        <p role="status" className="cx-sub">
          {t("adresse.arret.fait.texte")}
        </p>
      </Page>
    );
  return (
    <Page titre={t("adresse.arret.titre")}>
      <p className="cx-sub">{t("adresse.arret.texte")}</p>
      {arreter.isError ? (
        <p role="alert" className="cx-msg cx-err">
          {texteDeLEchecAuth(arreter.error, t, locale, "auth.error.unreachable")}
        </p>
      ) : null}
      <button
        type="button"
        className="cx-submit"
        disabled={arreter.isPending}
        onClick={() => arreter.mutate()}
      >
        {t("adresse.arret.bouton")}
      </button>
    </Page>
  );
}
