/**
 * Arrêter un paramétrage du dossier (R10) : le geste commun à la déclaration
 * de TVA (#145) et à la règle de change (revue de #148).
 *
 * Malica livre un défaut ; le cabinet, et lui seul, choisit chaque valeur —
 * pour ce dossier, ou pour tout le cabinet — et l'arrête. Arrêter sans rien
 * changer, c'est CONFIRMER : la valeur n'est plus « à confirmer » sur aucun
 * écran. La base vérifie qui décide ; l'écran ne fait que proposer.
 *
 * Chaque choix dit d'où il vient : le défaut de Malica, le cabinet, ou ce
 * dossier (« un défaut se dit »). Deux boutons côte à côte, 48 px, même
 * largeur : le principal (ce dossier) plein, le secondaire (tout le cabinet)
 * en contour. Une valeur sans liste (un nombre de jours) se saisit.
 *
 * « Pour toute la comptabilité » n'est offert qu'à l'expert : la base le lui
 * réserve (`app.peut_arreter_le_parametrage`), et le collaborateur ou
 * l'assistant ne découvrait le refus qu'après le clic (recette H-17). La
 * garde est celle des réglages du cabinet (H-01) ; rien n'est promis tant que
 * le rôle n'est pas lu. « Pour ce dossier » n'est offert que si la base
 * l'accepte pour CE dossier — l'expert et le collaborateur affecté, pas
 * l'assistant (recette H-19) : la question lui est posée, rien n'est déduit
 * du rôle. Sans portée offerte, la valeur se consulte.
 */
import { useMutation, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import type { OrigineDuParametrage } from "@malica/socle/ports/repositories";

import { Aide, type ParagrapheDAide } from "@/components/malica/aide";
import { ConfirmationSurPlace } from "@/components/malica/envoye";
import { useMonAcces, usePeutArreterPourLeDossier } from "@/hooks/use-mon-acces";
import { useI18n, type MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";

const OU = "components/malica/arreter-un-parametrage";

const ORIGINE: Record<OrigineDuParametrage, MessageKey> = {
  pack: "tva.affectation.origine.pack",
  cabinet: "tva.affectation.origine.cabinet",
  dossier: "tva.affectation.origine.dossier",
};

/** Une valeur à arrêter : sa clé, son nom, sa valeur résolue et d'où elle vient. */
export interface ValeurAArreter {
  cle: string;
  libelle: string;
  valeur: string;
  origine: OrigineDuParametrage;
  /** Ce que le référentiel connaît ; nul : un nombre, saisi. */
  options: ReadonlyArray<{ code: string; label: string }> | null;
  /** Ce que l'écran doit dire de plus sur cette valeur (« pas encore appliqué »). */
  note?: string | null;
}

type Portee = "dossier" | "cabinet";

export function ArreterUnParametrage({
  cabinetId,
  dossierId = null,
  titre,
  aide,
  aConfirmer = null,
  valeurs,
  arretee,
  arreter: enregistrer,
  portees: porteesDemandees = ["dossier", "cabinet"],
  disponible,
  invalider,
  contexte,
}: {
  /** La comptabilité qui arrête : le rôle qu'on y tient décide des portées offertes. */
  cabinetId: string;
  /** Le dossier de la portée « dossier » ; sans lui, elle n'est pas offerte. */
  dossierId?: string | null;
  titre: string;
  aide: ParagrapheDAide[];
  /** La puce « à confirmer » à côté du titre, quand un défaut n'est pas arrêté. */
  aConfirmer?: string | null;
  valeurs: readonly ValeurAArreter[];
  arretee: { titre: string; detail: string };
  /**
   * L'appel : la portée, la valeur choisie de chaque clé ("" : aucune), et
   * les clés que la personne a CHANGÉES — l'appelant peut n'envoyer qu'elles.
   */
  arreter: (
    portee: Portee,
    choix: Record<string, string>,
    modifiees: ReadonlySet<string>,
  ) => Promise<unknown>;
  /** Les portées offertes, la principale d'abord : sans dossier, le cabinet seul. */
  portees?: readonly Portee[];
  /** Une portée a-t-elle quelque chose à arrêter ? Absent : toujours. */
  disponible?: (
    portee: Portee,
    choix: Record<string, string>,
    modifiees: ReadonlySet<string>,
  ) => boolean;
  /** Ce qui se relit après l'enregistrement. */
  invalider: QueryKey;
  /**
   * Ce qui, en changeant, rend les boutons (revue Codex de #145) : le
   * composant reste monté d'un mois, d'un dossier, d'un choix à l'autre.
   */
  contexte: readonly unknown[];
}) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const acces = useMonAcces(cabinetId);
  const expert = acces.data?.role === "expert";
  const dossierDemande = porteesDemandees.includes("dossier") ? dossierId : null;
  const pourLeDossier = usePeutArreterPourLeDossier(cabinetId, dossierDemande);
  const offerte = (p: Portee) =>
    p === "cabinet" ? expert : Boolean(dossierDemande) && pourLeDossier.data === true;
  const portees = porteesDemandees.filter(offerte);
  const consultation = portees.length === 0;
  // La lecture seule se dit une fois les réponses lues, jamais avant.
  const reponsesLues = Boolean(acces.data) && (!dossierDemande || pourLeDossier.isSuccess);
  const [choix, setChoix] = useState<Record<string, string>>({});
  const choisie = (v: ValeurAArreter) => choix[v.cle] ?? v.valeur;
  const choisies = Object.fromEntries(valeurs.map((v) => [v.cle, choisie(v)]));
  const modifiees: ReadonlySet<string> = new Set(
    valeurs.filter((v) => choisie(v) !== v.valeur).map((v) => v.cle),
  );

  const mutation = useMutation({
    mutationFn: (portee: Portee) => enregistrer(portee, choisies, modifiees),
    onSuccess: async () => {
      setChoix({});
      await qc.invalidateQueries({ queryKey: invalider });
    },
  });

  const { reset } = mutation;
  const cleDuContexte = JSON.stringify(contexte);
  useEffect(() => {
    reset();
    setChoix({});
  }, [cleDuContexte, reset]);

  const choisir = (cle: string, valeur: string) => {
    setChoix({ ...choix, [cle]: valeur });
    reset();
  };
  const champ =
    "min-h-[48px] w-full min-w-0 max-w-full truncate border border-border bg-card px-3 text-[13px]";
  const bouton = "min-h-[48px] flex-1 basis-0 px-4 text-[13px] font-semibold disabled:opacity-40";

  return (
    <div className="mt-4 min-w-0 border-t border-border pt-3">
      <p className="flex flex-wrap items-center gap-1 text-[12px] font-semibold">
        {titre}
        <Aide titre={titre} paragraphes={aide} />
        {aConfirmer ? (
          <span className="ms-1 inline-flex items-center gap-1 border border-signal-warn px-1.5 py-0.5 text-[10.5px] font-semibold text-signal-warn">
            {aConfirmer}
          </span>
        ) : null}
      </p>
      <ul className="mt-2 space-y-3">
        {valeurs.map((v) => (
          <li key={v.cle}>
            <label className="flex min-w-0 flex-col gap-1">
              <span className="text-[12px]">{v.libelle}</span>
              {v.options ? (
                <select
                  value={choisie(v)}
                  disabled={consultation}
                  onChange={(e) => choisir(v.cle, e.target.value)}
                  // Une option longue (en arabe surtout) ne doit pas élargir la colonne.
                  className={champ}
                >
                  {v.options.map((o) => (
                    <option key={o.code} value={o.code}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  value={choisie(v)}
                  disabled={consultation}
                  onChange={(e) => choisir(v.cle, e.target.value)}
                  className={`num text-end ${champ}`}
                />
              )}
              <span className="num text-[11px] text-muted-foreground">{t(ORIGINE[v.origine])}</span>
              {v.note ? <span className="text-[11px] text-signal-info">{v.note}</span> : null}
            </label>
          </li>
        ))}
      </ul>
      {mutation.isSuccess ? (
        <ConfirmationSurPlace titre={arretee.titre} detail={arretee.detail} />
      ) : consultation ? (
        reponsesLues ? (
          <p role="status" className="mt-3 text-[12px] text-muted-foreground">
            {t("cab.settings.lectureSeule")}
          </p>
        ) : null
      ) : (
        <div className="mt-3 flex gap-2">
          {portees.map((portee, i) => (
            <button
              key={portee}
              type="button"
              disabled={
                mutation.isPending ||
                (disponible ? !disponible(portee, choisies, modifiees) : false)
              }
              onClick={() => mutation.mutate(portee)}
              className={`${bouton} border border-foreground ${
                i === 0 ? "bg-foreground text-background" : "bg-transparent text-foreground"
              }`}
            >
              {t(
                portee === "dossier"
                  ? "tva.affectation.pourLeDossier"
                  : "tva.affectation.pourLeCabinet",
              )}
            </button>
          ))}
        </div>
      )}
      {mutation.isError ? (
        <p role="alert" className="mt-2 text-[12.5px] text-signal-stop">
          {texteDeLErreur(mutation.error, OU, t("common.error"))}
        </p>
      ) : null}
    </div>
  );
}
