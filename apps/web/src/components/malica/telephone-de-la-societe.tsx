/**
 * « Téléphone de la société », son écran dans les Réglages : le numéro enregistré, à changer, ou
 * à donner pour une société inscrite avant qu'il soit exigé (21 décembre 2026). Le dirigeant
 * seul l'écrit ; la base le refuse à tout autre, l'écran le dit d'abord.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { BoutonDEnregistrement } from "@/components/malica/bouton-d-enregistrement";
import { ChampDuTelephone } from "@/components/malica/champ-du-telephone";
import { usePme } from "@/components/malica/pme-context";
import { useTelephoneDeLaSociete } from "@/hooks/use-telephone-de-la-societe";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { office } from "@/verticals/malica-office/composition";

const OU = "components/malica/telephone-de-la-societe";

export function TelephoneDeLaSociete() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const pme = usePme();
  const role = pme.dossiers.find((d) => d.id === pme.tenantId)?.role ?? null;
  const tel = useTelephoneDeLaSociete(
    pme.telephone,
    pme.telephonePays,
    pme.telephoneAConfirmer ?? false,
  );
  const [essaye, setEssaye] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  const ecrire = useMutation({
    mutationFn: () =>
      office().identity.poserTelephone({
        tenantId: pme.tenantId,
        pays: tel.value.pays,
        saisie: tel.value.saisie,
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["my-organizations"] });
      tel.reprendre();
      setEssaye(false);
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  if (role !== "dirigeant") {
    return (
      <div className="rg-form">
        <p className="t-body num" data-telephone-enregistre>
          {pme.telephoneAConfirmer || !pme.telephone
            ? t("pme.reglages.telephone.aConfirmer")
            : pme.telephone}
        </p>
        <p className="t-body">{t("pme.reglages.telephone.dirigeant")}</p>
      </div>
    );
  }
  return (
    // Hors de `.rg-form` : ses règles d'`input` recouvriraient le dessin du champ.
    <form
      className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-3"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setEssaye(true);
        setErreur(null);
        if (tel.aEnregistrer) ecrire.mutate();
      }}
    >
      <ChampDuTelephone
        juridiction={pme.jurisdiction}
        value={tel.value}
        onChange={tel.onChange}
        onExamen={tel.onExamen}
        montrerErreur={essaye}
        variante="ecran"
      />
      <BoutonDEnregistrement
        libelle={t("pme.reglages.telephone.enregistrer")}
        fait={t("pme.reglages.telephone.enregistre")}
        enCours={ecrire.isPending}
        faitLe={ecrire.isSuccess ? ecrire.submittedAt : 0}
        inchange={!tel.aEnregistrer && !tel.refuse}
      />
      {erreur ? (
        <p className="t-body" role="alert">
          {erreur}
        </p>
      ) : null}
    </form>
  );
}
