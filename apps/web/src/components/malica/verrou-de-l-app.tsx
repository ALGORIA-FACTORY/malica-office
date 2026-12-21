import { useEffect, useRef, type ReactNode } from "react";

import portraitMalica from "@/assets/malica.webp";
import { useVerrouDeLApp, type TextesDuVerrou } from "@/capabilities/verrou-de-l-app";
import { useI18n } from "@/i18n";

/**
 * L'écran de verrou, par-dessus tout le reste quand le réglage est actif
 * (Réglages › Verrouillage). Les pages restent montées, cachées et inertes :
 * un message en cours d'écriture se retrouve après le déverrouillage. L'aperçu
 * des applications récentes est vide parce que l'écran est protégé
 * (`EcranProtegePlugin.java`), pas parce que la page disparaît.
 */
export function VerrouDeLApp({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const { verrouille, deverrouiller } = useVerrouDeLApp();
  const demande = useRef(false);

  const textes: TextesDuVerrou = {
    titre: t("verrou.titre"),
    detail: t("verrou.detail"),
    annuler: t("verrou.annuler"),
  };

  // Dès qu'il apparaît, l'écran demande l'empreinte : un geste de moins.
  useEffect(() => {
    if (!verrouille) {
      demande.current = false;
      return;
    }
    if (demande.current) return;
    demande.current = true;
    void deverrouiller(textes);
    // `textes` suit la langue ; la demande ne part qu'une fois par verrouillage.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [verrouille, deverrouiller]);

  return (
    <>
      <div style={{ display: verrouille ? "none" : "contents" }} inert={verrouille}>
        {children}
      </div>
      {verrouille ? <EcranDeVerrou onDeverrouiller={() => void deverrouiller(textes)} /> : null}
    </>
  );
}

function EcranDeVerrou({ onDeverrouiller }: { onDeverrouiller: () => void }) {
  const { t } = useI18n();
  return (
    <main
      className="fixed inset-0 z-[1000] flex flex-col items-center justify-center gap-6 bg-background px-8 text-center text-foreground"
      aria-labelledby="verrou-titre"
    >
      <img src={portraitMalica} alt="" className="h-24 w-24 rounded-full object-cover" />
      <div className="flex flex-col gap-2">
        <h1 id="verrou-titre" className="text-xl font-semibold">
          {t("verrou.titre")}
        </h1>
        <p className="text-muted-foreground">{t("verrou.detail")}</p>
      </div>
      <button
        type="button"
        className="min-h-12 bg-primary px-8 font-medium text-primary-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        onClick={onDeverrouiller}
      >
        {t("verrou.deverrouiller")}
      </button>
    </main>
  );
}
