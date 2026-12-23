/**
 * L'intégrité de l'application Android, dans la tour (23 décembre 2026).
 *
 * Les contrôles Play Integrity des 30 derniers jours : le compte par issue, puis
 * chaque verdict du plus récent — la société, la version, le niveau de
 * l'appareil, la reconnaissance de l'application et de sa licence par Play,
 * Play Protect. En observation seulement : le serveur consigne, il ne refuse
 * jamais un appareil. La base ne rend ce journal qu'à l'opérateur
 * (`plateforme.integrite_de_l_application`).
 */
import { useQuery } from "@tanstack/react-query";

import { useI18n } from "@/i18n";
import { office } from "@/verticals/malica-office/composition";

import { CARTE, TEXTE, TITRE } from "./commun";

const CLE = ["tour-integrite"] as const;

/** La couleur dit l'issue : succès, erreur, alerte — jamais une décoration. */
const TON = {
  ok: "text-signal-ok",
  refus: "text-signal-stop",
  erreur: "text-signal-warn",
} as const;

export function LIntegriteDeLApplication() {
  const { t, locale } = useI18n();
  const integrite = useQuery({ queryKey: CLE, queryFn: () => office().tour.integrite() });
  const quand = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" });
  const compte = integrite.data?.compte;
  const derniers = integrite.data?.derniers ?? [];

  return (
    <div className={CARTE} data-carte="integrite">
      <h2 className={TITRE}>{t("tour.integrite")}</h2>
      <p className={TEXTE}>{t("tour.integrite.sous")}</p>
      {compte ? (
        <p className="text-[13px] font-medium" data-compte>
          {t("tour.integrite.compte", {
            ok: compte.ok,
            refus: compte.refus,
            erreur: compte.erreur,
          })}
        </p>
      ) : null}
      {integrite.isSuccess && derniers.length === 0 ? (
        <p className={TEXTE}>{t("tour.integrite.aucun")}</p>
      ) : null}
      {derniers.map((v, i) => {
        const d = v.detail;
        return (
          <div key={`${v.le}-${i}`} className="border-t border-border pt-2" data-verdict={v.issue}>
            <p className="text-[13px] font-medium">
              <span className={TON[v.issue]}>{t(`tour.integrite.issue.${v.issue}`)}</span>
              {d.appareil ? ` · ${t(`tour.integrite.appareil.${d.appareil}`)}` : ""}
              {d.motif && d.motif !== "ok" ? ` · ${t(`tour.integrite.motif.${d.motif}`)}` : ""}
            </p>
            <p className={TEXTE}>
              {v.societe ?? t("tour.integrite.horsDossier")}
              {v.version ? ` · ${v.version}` : ""} · {quand.format(new Date(v.le))}
            </p>
            {d.erreur ? (
              <p className={`${TEXTE} break-words`}>{d.erreur}</p>
            ) : (
              <p className={`${TEXTE} break-words`}>
                {t("tour.integrite.details", {
                  application: d.application ?? "—",
                  licence: d.licence ?? "—",
                  protect: d.play_protect ?? "—",
                  activite: d.activite ?? "—",
                  android: d.android ? String(d.android) : "—",
                })}
              </p>
            )}
            {d.risque_d_acces ? (
              <p className={`${TEXTE} break-words`}>
                {t("tour.integrite.risque", { risque: d.risque_d_acces })}
              </p>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
