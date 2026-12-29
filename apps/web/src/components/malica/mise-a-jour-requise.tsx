/**
 * L'écran « mettez à jour » — quand l'API refuse de parler à cette coque.
 *
 * Il se rend à la place de toute l'application, et HORS du fournisseur de
 * traductions, comme la frontière d'erreur : il porte ses phrases lui-même.
 * Rien à réessayer, rien à contourner — le contrat a changé, et la coque
 * doit suivre. Dans l'application, le bouton prend la mise à jour en vol si elle
 * atteint la version exigée, et ouvre sinon la fiche de Google Play ; dans un
 * navigateur, il recharge la page, qui vient toujours à jour.
 */
import { useRef, useState } from "react";

import { coque, estNatif } from "@/capabilities/coque";
import { MISE_A_JOUR_EN_VOL } from "@/lib/telemetrie";
import { useEtatTransport } from "@/lib/transport/etat";

const MOTS = {
  fr: {
    titre: "Une mise à jour est nécessaire.",
    corps:
      "Cette version de l'application ne peut plus parler au service. Mettez-la à jour pour continuer.",
    version: (v: string) => `Version minimale : ${v}`,
    bouton: "Mettre à jour",
    enCours: "Téléchargement… Touchez de nouveau pour ouvrir Google Play.",
  },
  en: {
    titre: "An update is required.",
    corps: "This version of the app can no longer talk to the service. Update it to continue.",
    version: (v: string) => `Minimum version: ${v}`,
    bouton: "Update",
    enCours: "Downloading… Tap again to open Google Play.",
  },
  ar: {
    titre: "يلزم تحديث التطبيق.",
    corps: "لم يعد هذا الإصدار من التطبيق قادرًا على التواصل مع الخدمة. حدّثه للمتابعة.",
    version: (v: string) => `الإصدار الأدنى: ${v}`,
    bouton: "تحديث",
    enCours: "جارٍ التنزيل… اضغط مرة أخرى لفتح Google Play.",
  },
} as const;

function langueRangee(): keyof typeof MOTS {
  try {
    const rangee = window.localStorage.getItem("malica.locale");
    if (rangee === "en" || rangee === "ar" || rangee === "fr") return rangee;
  } catch {
    // Stockage inaccessible — navigation privée, réglage du navigateur.
  }
  return "fr";
}

function MiseAJourRequise({ versionMinimale }: { versionMinimale: string | null }) {
  const mots = MOTS[langueRangee()];
  const [enVol, setEnVol] = useState(false);
  /** Le magasin est ouvert : un téléchargement qui échoue ensuite n'y ramène pas. */
  const auMagasin = useRef(false);

  const ouvrirLeMagasin = async () => {
    auMagasin.current = true;
    // Ni magasin ni navigateur sur l'appareil : recharger vaut mieux qu'un bouton mort.
    await coque()
      .misesAJour.ouvrirLeMagasin()
      .catch(() => window.location.reload());
  };
  const mettreAJour = async () => {
    if (enVol || !estNatif() || !MISE_A_JOUR_EN_VOL) return ouvrirLeMagasin();
    auMagasin.current = false;
    setEnVol(true);
    const prise = await coque().misesAJour.prendreEnVol(versionMinimale);
    setEnVol(false);
    if (!prise && !auMagasin.current) await ouvrirLeMagasin();
  };

  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">{mots.titre}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{mots.corps}</p>
        {versionMinimale ? (
          <p className="mt-1 text-xs text-muted-foreground">{mots.version(versionMinimale)}</p>
        ) : null}
        <div className="mt-6 flex justify-center">
          <button
            type="button"
            onClick={() => void mettreAJour()}
            className="inline-flex items-center justify-center bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            {mots.bouton}
          </button>
        </div>
        {enVol ? (
          <p role="status" className="mt-3 text-xs text-muted-foreground">
            {mots.enCours}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** Rend l'écran si le transport l'exige ; rien sinon. À poser à la racine. */
export function GardeDeVersion({ children }: { children: React.ReactNode }) {
  const { miseAJourRequise } = useEtatTransport();
  if (miseAJourRequise)
    return <MiseAJourRequise versionMinimale={miseAJourRequise.versionMinimale} />;
  return <>{children}</>;
}
