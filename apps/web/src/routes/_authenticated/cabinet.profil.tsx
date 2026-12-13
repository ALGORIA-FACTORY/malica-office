/**
 * Mon profil — le premier onglet des Réglages, à chaque membre quel que soit son rôle : son
 * nom, sa langue, son apparence, et la sortie. Rien de la comptabilité ne s'y règle ; les
 * autres onglets le font, selon le droit `cabinet.parametrer` (lot 8, 13 décembre 2026).
 */
import { createFileRoute } from "@tanstack/react-router";

import { MonNom } from "@/components/malica/mon-nom";
import { useApparence, type Apparence } from "@/components/malica/apparence";
import { useCabinet } from "@/components/malica/cabinet-context";
import {
  BOUTON_PRINCIPAL,
  CHAMP,
  ETIQUETTE,
  SEGMENT,
  SEGMENT_ACTIF,
  SEGMENT_REPOS,
} from "@/components/malica/dessin-de-fenetre";
import { MesAlertes } from "@/components/malica/mes-alertes";
import { EnTeteCabinet, SectionTitle } from "@/components/malica/office-ui";
import { SeDeconnecter } from "@/components/malica/se-deconnecter";
import { LOCALE_NAMES, LOCALES, useI18n, type MessageKey } from "@/i18n";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/cabinet/profil")({
  component: MonProfil,
});

const APPARENCES: ReadonlyArray<{ cle: Apparence; label: MessageKey }> = [
  { cle: "systeme", label: "pme.reglages.apparence.systeme" },
  { cle: "paper", label: "pme.reglages.apparence.paper" },
  { cle: "ink", label: "pme.reglages.apparence.ink" },
];

function MonProfil() {
  const { t, locale, setLocale } = useI18n();
  const { org } = useCabinet();
  const { apparence, choisir } = useApparence();

  return (
    <div className="cab-lisible space-y-8">
      <EnTeteCabinet
        surtitre={<>{t("cab.settings.kicker", { cabinet: org.name })}</>}
        titre={<>{t("cab.nav.profil")}</>}
      />

      <div className="grid min-w-0 gap-8 lg:grid-cols-2">
        <section className="min-w-0 border border-border bg-card p-5">
          <SectionTitle>{t("pme.reglages.nom")}</SectionTitle>
          <MonNom
            dessin={{
              formulaire: "mt-4 grid max-w-md gap-4",
              etiquette: ETIQUETTE,
              saisie: CHAMP,
              bouton: cn(BOUTON_PRINCIPAL, "justify-self-start"),
            }}
          />
        </section>

        <section className="min-w-0 space-y-6 border border-border bg-card p-5">
          <Choix titre={t("pme.reglages.langue")}>
            {LOCALES.map((l) => (
              <Segment key={l} actif={l === locale} onClick={() => setLocale(l)}>
                {LOCALE_NAMES[l]}
              </Segment>
            ))}
          </Choix>
          <Choix titre={t("pme.reglages.apparence")}>
            {APPARENCES.map((a) => (
              <Segment key={a.cle} actif={a.cle === apparence} onClick={() => choisir(a.cle)}>
                {t(a.label)}
              </Segment>
            ))}
          </Choix>
          <SeDeconnecter className="min-h-[40px] border border-border px-4 text-[12px] font-semibold hover:border-signal-stop hover:text-signal-stop disabled:opacity-60" />
        </section>

        <section className="min-w-0 border border-border bg-card p-5 lg:col-span-2">
          <SectionTitle>{t("cab.alertes.titre")}</SectionTitle>
          <div className="mt-4 max-w-xl">
            <MesAlertes />
          </div>
        </section>
      </div>
    </div>
  );
}

function Choix({ titre, children }: { titre: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={titre}>
      <SectionTitle>{titre}</SectionTitle>
      <div className="mt-3 inline-flex flex-wrap border border-border">{children}</div>
    </div>
  );
}

function Segment({
  actif,
  onClick,
  children,
}: {
  actif: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={actif}
      onClick={onClick}
      className={cn(SEGMENT, actif ? SEGMENT_ACTIF : SEGMENT_REPOS)}
    >
      {children}
    </button>
  );
}
