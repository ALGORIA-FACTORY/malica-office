/**
 * La mise en route, sur Aujourd'hui (8 novembre 2026) : trois cases qui ne
 * saisissent rien, chacune ouvre la page où le geste se fait déjà. L'écran
 * « Mise en route » en quatre étapes est retiré : il doublait Réglages et
 * Clients. La carte s'efface d'elle-même quand l'équipe et les clients sont là.
 *
 * Ses trois gestes — inviter l'équipe, ajouter des clients, proposer leurs
 * abonnements — sont ceux de l'expert : la base les refuse aux autres. Un
 * collaborateur ne voit donc pas la carte (recette du 11 novembre 2026, 4.6) :
 * on ne lui montre que ce qu'il peut faire.
 */
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { COMMERCE } from "@/capabilities/coque";
import { useCabinet } from "@/components/malica/cabinet-context";
import { useMonAcces } from "@/hooks/use-mon-acces";
import { useI18n } from "@/i18n";
import { office } from "@/verticals/malica-office/composition";

export function MiseEnRouteDuJour() {
  const { t } = useI18n();
  const { org } = useCabinet();
  const acces = useMonAcces(org.id);
  const membres = useQuery({
    queryKey: ["cab-members", org.id],
    queryFn: () => office().collab.members(org.id),
  });
  const invitations = useQuery({
    queryKey: ["cab-invitations", org.id],
    queryFn: () => office().collab.invitations(org.id),
  });
  const etats = useQuery({
    queryKey: ["cab-etat-clients", org.id],
    queryFn: () => office().identity.etatDesClients(org.id),
  });
  if (acces.data?.role !== "expert") return null;
  if (membres.isPending || invitations.isPending || etats.isPending) return null;
  if (membres.isError || invitations.isError || etats.isError) return null;

  const enAttente = (invitations.data ?? []).filter(
    (i) => !i.acceptedAt && i.expiresAt > new Date().toISOString(),
  ).length;
  const equipe = (membres.data ?? []).length > 1 || enAttente > 0;
  const clients = etats.data ?? [];
  const abonnements = clients.some((c) => c.accesStatut);
  if (equipe && clients.length > 0) return null;

  // La maquette (16 décembre 2026) : un titre, « 1 / 3 », une barre, et un seul bouton,
  // celui du prochain geste. Aucune phrase : chaque geste ouvre la page où il se fait.
  const cases = [
    {
      fait: equipe,
      titre: t("cab.mer.equipe"),
      geste: t("cab.mer.equipe.geste"),
      // Le prototype rouvre l'arrivée à son étape Équipe.
      to: "/cabinet/arrivee",
    },
    {
      fait: clients.length > 0,
      titre: t("cab.mer.clients"),
      geste: t("cab.mer.clients.geste"),
      to: "/cabinet/clients",
    },
    ...(COMMERCE
      ? [
          {
            fait: abonnements,
            titre: t("cab.mer.abo"),
            geste: t("cab.mer.abo.geste"),
            to: "/cabinet/abonnements",
          },
        ]
      : []),
  ] as const;
  const faits = cases.filter((c) => c.fait).length;
  const prochain = cases.find((c) => !c.fait);

  return (
    <section
      className="cab-entre flex flex-col gap-3 rounded-2xl border border-border bg-card p-5"
      aria-labelledby="mer-titre"
    >
      <div className="flex items-center justify-between">
        <h2 id="mer-titre" className="text-[17px] font-medium">
          {t("cab.mer.titre")}
        </h2>
        <span className="num text-[13px] text-muted-foreground">
          {faits} / {cases.length}
        </span>
      </div>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={cases.length}
        aria-valuenow={faits}
        aria-label={t("cab.mer.titre")}
        className="h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-1.5 bg-etat-ok"
          style={{ width: `${Math.round((faits / cases.length) * 100)}%` }}
        />
      </div>
      <ul className="sr-only">
        {cases.map((c) => (
          <li key={c.titre}>
            {c.titre} — {c.fait ? t("cab.mer.fait") : t("cab.mer.a_faire")}
          </li>
        ))}
      </ul>
      {prochain ? (
        <Link
          to={prochain.to}
          search={prochain.to === "/cabinet/arrivee" ? { etape: "equipe" } : {}}
          className="cb-pilule justify-center"
        >
          {prochain.geste}
        </Link>
      ) : null}
    </section>
  );
}
