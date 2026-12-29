/**
 * Mes alertes, dans Mon profil : quand être prévenu (à l'échéance, chaque matin, jamais), par
 * quels canaux, la plage de silence et son fuseau. Lues et écrites en base
 * (`notif.preferences`, porte `mes_alertes_regler`) ; `notif.remettre` les respecte.
 *
 * Le téléphone n'est pas proposé : aucun appareil ne peut encore s'inscrire pour recevoir un
 * avis poussé, et un réglage sans effet serait une promesse. La préférence reste en base, telle
 * qu'elle est, et repart inchangée avec les autres.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";

import { BoutonDEnregistrement } from "@/components/malica/bouton-d-enregistrement";
import {
  BOUTON_PRINCIPAL,
  CHAMP,
  ETIQUETTE,
  SEGMENT,
  SEGMENT_ACTIF,
  SEGMENT_REPOS,
} from "@/components/malica/dessin-de-fenetre";
import { Interrupteur } from "@/components/malica/interrupteur";
import { useI18n, type MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { cn } from "@/lib/utils";
import { office } from "@/verticals/malica-office/composition";
import type { MesAlertes as Alertes } from "@malica/socle/ports/repositories";

const OU = "components/malica/mes-alertes";
const CLE = ["mes-alertes"] as const;
const CADENCES: ReadonlyArray<{ cle: Alertes["cadence"]; label: MessageKey }> = [
  { cle: "echeance", label: "cab.alertes.cadence.echeance" },
  { cle: "matin", label: "cab.alertes.cadence.matin" },
  { cle: "jamais", label: "cab.alertes.cadence.jamais" },
];

export function MesAlertes() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const listeId = useId();
  const lues = useQuery({ queryKey: CLE, queryFn: () => office().identity.mesAlertes() });
  const [saisie, setSaisie] = useState<Alertes | null>(null);

  // La saisie se sème une fois depuis la base ; une relecture ne l'écrase pas.
  useEffect(() => {
    if (lues.data && !saisie) setSaisie(lues.data);
  }, [lues.data, saisie]);

  const enregistrer = useMutation({
    mutationFn: (a: Alertes) => office().identity.reglerMesAlertes(a),
    onSuccess: (ecrites) => {
      qc.setQueryData(CLE, ecrites);
      setSaisie(ecrites);
    },
  });

  if (lues.isError)
    return (
      <p role="alert" className="text-[12.5px] text-signal-stop">
        {texteDeLErreur(lues.error, OU, t("common.error"))}
      </p>
    );
  if (!saisie || !lues.data) return <p role="status">{t("common.loading")}</p>;

  const changer = (champ: Partial<Alertes>) => setSaisie({ ...saisie, ...champ });
  const inchange = JSON.stringify(saisie) === JSON.stringify(lues.data);

  return (
    <form
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!enregistrer.isPending) enregistrer.mutate({ ...saisie, fuseau: saisie.fuseau.trim() });
      }}
    >
      <div role="radiogroup" aria-label={t("cab.alertes.cadence")}>
        <span className={ETIQUETTE}>{t("cab.alertes.cadence")}</span>
        <div className="mt-2 inline-flex flex-wrap border border-border">
          {CADENCES.map((c) => (
            <button
              key={c.cle}
              type="button"
              role="radio"
              aria-checked={saisie.cadence === c.cle}
              onClick={() => changer({ cadence: c.cle })}
              className={cn(SEGMENT, saisie.cadence === c.cle ? SEGMENT_ACTIF : SEGMENT_REPOS)}
            >
              {t(c.label)}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-3 doigt:gap-6">
        <Canal
          label={t("cab.alertes.email")}
          actif={saisie.email}
          onChange={(email) => changer({ email })}
        />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className={ETIQUETTE}>{t("cab.alertes.silenceDe")}</span>
          <input
            type="time"
            required
            value={saisie.silenceDe}
            onChange={(e) => changer({ silenceDe: e.target.value })}
            className={cn(CHAMP, "num")}
          />
        </label>
        <label className="block">
          <span className={ETIQUETTE}>{t("cab.alertes.silenceA")}</span>
          <input
            type="time"
            required
            value={saisie.silenceA}
            onChange={(e) => changer({ silenceA: e.target.value })}
            className={cn(CHAMP, "num")}
          />
        </label>
      </div>

      <label className="block">
        <span className={ETIQUETTE}>{t("cab.alertes.fuseau")}</span>
        <input
          list={listeId}
          required
          value={saisie.fuseau}
          onChange={(e) => changer({ fuseau: e.target.value })}
          className={CHAMP}
        />
        <datalist id={listeId}>
          {Intl.supportedValuesOf("timeZone").map((z) => (
            <option key={z} value={z} />
          ))}
        </datalist>
      </label>

      {enregistrer.isError ? (
        <p role="alert" className="text-[12.5px] text-signal-stop">
          {texteDeLErreur(enregistrer.error, OU, t("common.error"))}
        </p>
      ) : null}
      <BoutonDEnregistrement
        libelle={t("cab.alertes.enregistrer")}
        fait={t("cab.alertes.enregistre")}
        enCours={enregistrer.isPending}
        faitLe={enregistrer.isSuccess ? enregistrer.submittedAt : 0}
        inchange={inchange}
        incomplet={!saisie.fuseau.trim() || !saisie.silenceDe || !saisie.silenceA}
        classe={cn(BOUTON_PRINCIPAL, "justify-self-start")}
      />
    </form>
  );
}

function Canal({
  label,
  actif,
  onChange,
}: {
  label: string;
  actif: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-[13px]">{label}</span>
      <Interrupteur actif={actif} label={label} onChange={onChange} />
    </div>
  );
}
