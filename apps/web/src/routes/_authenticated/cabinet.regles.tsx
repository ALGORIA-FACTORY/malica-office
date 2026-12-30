/**
 * Les règles comptables de la comptabilité (R10), onglet des Réglages : au pack de sa
 * juridiction, au jour de son fuseau. Les décisions valent à partir de ce jour.
 */
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { useCabinet } from "@/components/malica/cabinet-context";
import { EnteteDesReglages } from "@/components/malica/entete-des-reglages";
import { EmptyState } from "@/components/malica/office-ui";
import { ReglagesComptables } from "@/components/malica/reglages-comptables";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { office } from "@/verticals/malica-office/composition";

export const Route = createFileRoute("/_authenticated/cabinet/regles")({
  staticData: { titre: "cab.settings.tab.comptabilite" },
  component: Regles,
});

const OU = "routes/_authenticated/cabinet.regles";

function Regles() {
  return (
    <div className="cb-page">
      <EnteteDesReglages />
      <ReglesDuPack />
    </div>
  );
}

function ReglesDuPack() {
  const { t } = useI18n();
  const { org } = useCabinet();
  const pack = useQuery({
    queryKey: ["ref-pack", org.jurisdiction],
    queryFn: () => office().referential.activePack(org.jurisdiction),
  });
  const fuseau = useQuery({
    queryKey: ["cab-fuseau", org.id],
    queryFn: () => office().parametrage.fuseauDuCabinet(org.id),
  });
  const erreur = pack.error ?? fuseau.error;
  if (erreur)
    return (
      <p role="alert" className="text-[12.5px] text-signal-stop">
        {texteDeLErreur(erreur, OU, t("common.error"))}
      </p>
    );
  if (pack.data === null) return <EmptyState>{t("reglages.compta.vide")}</EmptyState>;
  // Sans fuseau, la comptabilité n'a pas de jour : elle le choisit d'abord (onglet voisin).
  if (fuseau.data && !fuseau.data.aujourdhui)
    return <EmptyState>{t("cab.settings.fuseau.aucun")}</EmptyState>;
  const jour = fuseau.data?.aujourdhui;
  if (!pack.data || !jour) return null;
  return <ReglagesComptables cabinetId={org.id} packId={pack.data.id} jour={jour} />;
}
