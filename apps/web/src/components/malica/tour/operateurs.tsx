/**
 * Tour › Opérateurs (TOU-12) : qui a la main sur la plateforme, depuis quand, désigné par qui, avec ou sans
 * l'accès total à toutes les organisations. Il n'existe qu'UN rôle de plateforme (l'opérateur) : l'écran le dit
 * tel quel plutôt que de présenter des rôles qui n'existent pas. Des rôles plus fins sont une décision du CEO,
 * pas un réglage d'écran. Lecture seule : la désignation d'un opérateur se fait hors de cet écran.
 */
import { useQuery } from "@tanstack/react-query";

import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { office } from "@/verticals/malica-office/composition";

import { CARTE, OU, TEXTE, TITRE, dateLisible } from "./commun";
import { Squelette, Vide } from "./ui";

export function LesOperateurs() {
  const { t } = useI18n();
  const q = useQuery({ queryKey: ["tour-operateurs"], queryFn: () => office().tour.operateurs() });
  const liste = q.data ?? [];
  return (
    <div className={CARTE}>
      <h2 className={TITRE}>{t("tour.operateurs.titre")}</h2>
      <p className={TEXTE}>{t("tour.operateurs.roleUnique")}</p>
      {q.isError ? (
        <p role="alert" className="text-[12.5px] text-signal-stop">
          {texteDeLErreur(q.error, OU, t("common.error"))}
        </p>
      ) : q.isPending ? (
        <Squelette lignes={3} />
      ) : liste.length === 0 ? (
        <Vide titre={t("tour.operateurs.vide")} texte={t("tour.operateurs.videAide")} />
      ) : (
        <ul className="divide-y divide-border border border-border">
          {liste.map((o) => (
            <li
              key={o.user_id}
              data-operateur={o.user_id}
              className="flex flex-wrap items-start justify-between gap-3 px-3 py-3 text-[12.5px]"
            >
              <div className="min-w-0 space-y-0.5">
                <p className="break-words text-[13px] font-medium">{o.nom ?? o.email}</p>
                <p className="break-all text-muted-foreground" dir="ltr">
                  {o.nom ? o.email : null}
                </p>
                <p className="text-muted-foreground">
                  {t("tour.operateurs.depuis", { date: dateLisible(o.depuis) })}
                  {" · "}
                  {o.par_email
                    ? t("tour.operateurs.par", { email: o.par_email })
                    : t("tour.operateurs.parInconnu")}
                </p>
                {o.note ? <p className="break-words">{o.note}</p> : null}
              </div>
              {o.acces_total ? (
                <span className="bg-foreground px-2 py-0.5 text-[11.5px] font-medium text-background">
                  {t("tour.operateurs.accesTotal")}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
