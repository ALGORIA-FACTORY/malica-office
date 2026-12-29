/**
 * Mon profil, premier onglet des Réglages (maquette « Réglages ») : une liste — l'identité, mes
 * alertes, la langue, l'apparence — dont chaque geste ouvre son réglage dans une fenêtre. Le
 * rôle se change dans Équipe ; la sortie est dans le menu de la personne, en bas du rail.
 */
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { useApparence, type Apparence } from "@/components/malica/apparence";
import { useCabinet } from "@/components/malica/cabinet-context";
import { EnteteDesReglages } from "@/components/malica/entete-des-reglages";
import { FenetreDuGeste } from "@/components/malica/fenetre-du-geste";
import { ListeDeReglages } from "@/components/malica/liste-de-reglages";
import { CanalDuTelephone } from "@/components/malica/avis-sur-ce-telephone";
import { MesAlertes } from "@/components/malica/mes-alertes";
import { MonNom } from "@/components/malica/mon-nom";
import { useMonAcces } from "@/hooks/use-mon-acces";
import { LOCALE_NAMES, LOCALES, useI18n, type MessageKey } from "@/i18n";
import { nomDeLaPersonne } from "@/lib/nom-de-la-personne";
import { roleDuCabinet } from "@/lib/role-lisible";
import { office } from "@/verticals/malica-office/composition";

export const Route = createFileRoute("/_authenticated/cabinet/profil")({
  staticData: { titre: "cab.nav.profil" },
  component: MonProfil,
});

const APPARENCES: ReadonlyArray<{ cle: Apparence; label: MessageKey }> = [
  { cle: "systeme", label: "pme.reglages.apparence.systeme" },
  { cle: "paper", label: "pme.reglages.apparence.paper" },
  { cle: "ink", label: "pme.reglages.apparence.ink" },
];

const CADENCES: Readonly<Record<string, MessageKey>> = {
  echeance: "cab.alertes.cadence.echeance",
  matin: "cab.alertes.cadence.matin",
  jamais: "cab.alertes.cadence.jamais",
};

type Volet = "nom" | "alertes" | "langue" | "apparence";

function MonProfil() {
  const { t, locale, setLocale } = useI18n();
  const { org } = useCabinet();
  const { apparence, choisir } = useApparence();
  const acces = useMonAcces(org.id);
  const profil = useQuery({
    queryKey: ["mon-profil"],
    queryFn: () => office().identity.monProfil(),
  });
  const alertes = useQuery({
    queryKey: ["mes-alertes"],
    queryFn: () => office().identity.mesAlertes(),
  });
  const [volet, setVolet] = useState<Volet | null>(null);
  const fermer = () => setVolet(null);

  const role = acces.data?.plateforme
    ? t("cab.rail.role.plateforme")
    : roleDuCabinet(acces.data?.role, t);
  const cadence = alertes.data ? CADENCES[alertes.data.cadence] : undefined;
  const apparenceActive = APPARENCES.find((a) => a.cle === apparence);

  return (
    <div className="cb-page">
      <EnteteDesReglages />

      <ListeDeReglages
        legende={t("cab.nav.profil")}
        lignes={[
          {
            cle: "nom",
            titre: nomDeLaPersonne(profil.data) ?? t("pme.reglages.nom"),
            precision: `${role} · ${org.name}`,
            etat: { texte: t("cab.profil.vous") },
            geste: { texte: t("cab.profil.modifier"), onClick: () => setVolet("nom") },
          },
          {
            cle: "alertes",
            titre: t("cab.alertes.titre"),
            precision: t("cab.alertes.cadence"),
            etat: cadence ? { texte: t(cadence), ton: "az" } : undefined,
            geste: { texte: t("cab.profil.choisir"), onClick: () => setVolet("alertes") },
          },
          {
            cle: "langue",
            titre: t("pme.reglages.langue"),
            precision: LOCALES.map((l) => LOCALE_NAMES[l]).join(" · "),
            etat: { texte: LOCALE_NAMES[locale] },
            geste: { texte: t("cab.profil.changer"), onClick: () => setVolet("langue") },
          },
          {
            cle: "apparence",
            titre: t("pme.reglages.apparence"),
            precision: APPARENCES.map((a) => t(a.label)).join(" · "),
            etat: apparenceActive ? { texte: t(apparenceActive.label) } : undefined,
            geste: { texte: t("cab.profil.changer"), onClick: () => setVolet("apparence") },
          },
        ]}
      />

      {volet === "nom" ? (
        <FenetreDuGeste titre={t("pme.reglages.nom")} onFermer={fermer}>
          <MonNom
            dessin={{
              formulaire: "flex flex-col gap-4",
              champ: "cb-champ-bloc",
              bouton: "cb-bouton self-end",
            }}
          />
        </FenetreDuGeste>
      ) : null}
      {volet === "alertes" ? (
        <FenetreDuGeste titre={t("cab.alertes.titre")} onFermer={fermer}>
          <CanalDuTelephone />
          <MesAlertes />
        </FenetreDuGeste>
      ) : null}
      {volet === "langue" ? (
        <FenetreDuGeste titre={t("pme.reglages.langue")} onFermer={fermer}>
          <div role="group" aria-label={t("pme.reglages.langue")} className="flex flex-wrap gap-2">
            {LOCALES.map((l) => (
              <button
                key={l}
                type="button"
                aria-pressed={l === locale}
                onClick={() => setLocale(l)}
                className="cb-puce cb-onglet-livre"
              >
                {LOCALE_NAMES[l]}
              </button>
            ))}
          </div>
        </FenetreDuGeste>
      ) : null}
      {volet === "apparence" ? (
        <FenetreDuGeste titre={t("pme.reglages.apparence")} onFermer={fermer}>
          <div
            role="group"
            aria-label={t("pme.reglages.apparence")}
            className="flex flex-wrap gap-2"
          >
            {APPARENCES.map((a) => (
              <button
                key={a.cle}
                type="button"
                aria-pressed={a.cle === apparence}
                onClick={() => choisir(a.cle)}
                className="cb-puce cb-onglet-livre"
              >
                {t(a.label)}
              </button>
            ))}
          </div>
        </FenetreDuGeste>
      ) : null}
    </div>
  );
}
