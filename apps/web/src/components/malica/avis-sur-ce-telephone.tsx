/**
 * Être prévenu sur ce téléphone : la carte de « Notifications », et le réglage.
 *
 * Rien ne s'affiche là où l'appareil ne sait pas recevoir d'avis (navigateur,
 * application plus ancienne) : un réglage sans effet serait une promesse.
 */
import { useMutation } from "@tanstack/react-query";

import { useAvisDuTelephone } from "@/capabilities/avis-du-telephone";
import { Aide } from "@/components/malica/aide";
import { Interrupteur } from "@/components/malica/interrupteur";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { inscriptionDesAvis } from "@/lib/inscription-des-avis";
import { cn } from "@/lib/utils";

const OU = "components/malica/avis-sur-ce-telephone";

function useAvis() {
  const { t } = useI18n();
  const avis = useAvisDuTelephone(inscriptionDesAvis);
  const regler = useMutation({
    mutationFn: (voulu: boolean) => (voulu ? avis.activer() : avis.couper()),
  });
  return {
    ...avis,
    regler,
    erreur: regler.isError ? texteDeLErreur(regler.error, OU, t("common.error")) : null,
  };
}

/** La carte de « Notifications » : proposée tant que la personne n'a pas répondu. */
export function CarteDesAvis() {
  const { t } = useI18n();
  const { etat, plusTard, regler, remettre, erreur } = useAvis();
  if (etat !== "a_activer" || plusTard) return null;
  return (
    <div className="card">
      <div className="hd">
        <b>{t("pme.avis.carte.titre")}</b>
      </div>
      <p>{t("pme.avis.carte.texte")}</p>
      {erreur ? <p role="alert">{erreur}</p> : null}
      <div className="b">
        <button type="button" disabled={regler.isPending} onClick={() => regler.mutate(true)}>
          {t("pme.avis.carte.activer")}
        </button>
        <button type="button" className="sec" disabled={regler.isPending} onClick={remettre}>
          {t("pme.avis.carte.plusTard")}
        </button>
      </div>
    </div>
  );
}

/** Le réglage de la société, au dessin de ses voisins (langue, apparence, verrou). */
export function ReglageDesAvis() {
  const { t } = useI18n();
  const { etat, regler, ouvrirLesReglages, erreur } = useAvis();
  if (etat === "indisponible") return null;
  return (
    <>
      <div className="sec">
        <h2>
          {t("pme.avis.reglage")}
          <Aide
            titre={t("pme.avis.reglage")}
            paragraphes={[{ texte: t("pme.avis.reglage.note") }]}
          />
        </h2>
      </div>
      {etat === "coupe" ? (
        <div className="rows rg-lignes">
          <button type="button" className="rw" onClick={() => void ouvrirLesReglages()}>
            <span className="bd">
              <b>{t("pme.avis.coupe.geste")}</b>
              <span>{t("pme.avis.coupe")}</span>
            </span>
          </button>
        </div>
      ) : (
        <div className="seg" role="group" aria-label={t("pme.avis.reglage")}>
          {([false, true] as const).map((voulu) => (
            <button
              key={String(voulu)}
              type="button"
              disabled={regler.isPending}
              onClick={() => regler.mutate(voulu)}
              aria-pressed={voulu === (etat === "actif")}
              className={cn(voulu === (etat === "actif") && "on")}
            >
              {t(voulu ? "pme.avis.oui" : "pme.avis.non")}
            </button>
          ))}
        </div>
      )}
      {erreur ? (
        <p role="alert" className="t-body">
          {erreur}
        </p>
      ) : null}
    </>
  );
}

/** Le même réglage dans le profil de la comptabilité, en tête de « Mes alertes ». */
export function CanalDuTelephone() {
  const { t } = useI18n();
  const { etat, regler, ouvrirLesReglages, erreur } = useAvis();
  if (etat === "indisponible") return null;
  return (
    <div className="mb-5 grid gap-1">
      <div className="flex items-center justify-between gap-4">
        <span className="text-[13px]">{t("pme.avis.reglage")}</span>
        {etat === "coupe" ? (
          <button type="button" className="cb-puce" onClick={() => void ouvrirLesReglages()}>
            {t("pme.avis.coupe.geste")}
          </button>
        ) : (
          <Interrupteur
            actif={etat === "actif"}
            label={t("pme.avis.reglage")}
            onChange={(voulu) => {
              if (!regler.isPending) regler.mutate(voulu);
            }}
          />
        )}
      </div>
      <p className="text-[12.5px] text-text-2">
        {t(etat === "coupe" ? "pme.avis.coupe" : "pme.avis.reglage.note")}
      </p>
      {erreur ? (
        <p role="alert" className="text-[12.5px] text-signal-stop">
          {erreur}
        </p>
      ) : null}
    </div>
  );
}
