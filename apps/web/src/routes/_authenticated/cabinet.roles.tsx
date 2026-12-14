/**
 * Rôles et droits — ce que chaque rôle et chaque membre peut faire dans la comptabilité.
 *
 * ============================================================== POURQUOI
 *
 * Décision du dirigeant (13 décembre 2026, « validation souple ») : le responsable accorde ou
 * retire un geste à tout un rôle, ou à un seul membre, sans rigidité. La base tient les droits
 * réglables (`ref.droits.reglable`), les défauts du référentiel et les décisions du cabinet
 * (`identity.droits_regles`) ; l'écran les lit par `acces.droitsDuCabinet` et décide par
 * `acces.reglerUnDroit`. La décision d'un membre passe avant celle de son rôle ; « Rétablir »
 * rend le défaut. Rien n'est calculé ici au-delà de « décision, sinon défaut ».
 *
 * Restent au responsable, hors de cette page : l'équipe, les abonnements et la facture Malica
 * (droits verrouillés du référentiel). Le responsable lui-même ne se règle pas.
 */
import type { Droit, DroitsDuCabinet } from "@malica/socle/ports/repositories";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Lock } from "lucide-react";
import { useState } from "react";

import { useCabinet, useMalicaPanel } from "@/components/malica/cabinet-context";
import { EmptyState, EnTeteCabinet, MalicaNote, SectionTitle } from "@/components/malica/office-ui";
import { useI18n, type MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { roleDuCabinet } from "@/lib/role-lisible";
import { cn } from "@/lib/utils";
import { office } from "@/verticals/malica-office/composition";

export const Route = createFileRoute("/_authenticated/cabinet/roles")({
  component: CabinetRoles,
});

const OU = "routes/_authenticated/cabinet.roles";

/** Le libellé et l'aide d'un droit réglable ; un droit inconnu de l'écran garde son code. */
const LIBELLES: Partial<Record<Droit, { nom: MessageKey; aide: MessageKey }>> = {
  "dossier.tenir": { nom: "cab.droit.dossier.tenir", aide: "cab.droit.dossier.tenir.aide" },
  "cabinet.indicateurs": {
    nom: "cab.droit.cabinet.indicateurs",
    aide: "cab.droit.cabinet.indicateurs.aide",
  },
  "cabinet.parametrer": {
    nom: "cab.droit.cabinet.parametrer",
    aide: "cab.droit.cabinet.parametrer.aide",
  },
};

type Cible = { role: string } | { membre: string };

function CabinetRoles() {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();
  const [erreur, setErreur] = useState<string | null>(null);

  useMalicaPanel(<MalicaNote>{t("cab.roles.malica")}</MalicaNote>, [locale]);

  const droits = useQuery({
    queryKey: ["cab-droits", org.id],
    queryFn: () => office().acces.droitsDuCabinet(org.id),
  });
  const membres = useQuery({
    queryKey: ["cab-members", org.id],
    queryFn: () => office().collab.members(org.id),
  });

  const regler = useMutation({
    mutationFn: (v: { cible: Cible; droit: Droit; accorde: boolean | null }) =>
      office().acces.reglerUnDroit(org.id, v.cible, v.droit, v.accorde),
    onMutate: () => setErreur(null),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["cab-droits", org.id] }),
        qc.invalidateQueries({ queryKey: ["mon-acces"] }),
      ]);
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  const nom = (d: Droit) => (LIBELLES[d] ? t(LIBELLES[d].nom) : d);
  const aide = (d: Droit) => (LIBELLES[d] ? t(LIBELLES[d].aide) : "");

  if (droits.isPending) {
    return <p className="text-sm text-muted-foreground">{t("common.loading")}</p>;
  }
  if (droits.error || !droits.data) {
    return <EmptyState>{t("common.error")}</EmptyState>;
  }
  const d: DroitsDuCabinet = droits.data;
  const rolesReglables = new Set(d.roles.map((r) => r.role));
  // Le responsable ne se règle pas : seuls les membres des rôles réglables figurent ici.
  const gens = (membres.data ?? []).filter((m) => rolesReglables.has(m.role ?? ""));

  return (
    <div className="space-y-8">
      <EnTeteCabinet surtitre={t("cab.roles.surtitre")} titre={t("cab.roles.titre")} />

      {erreur ? (
        <p role="alert" className="border border-signal-stop px-3 py-2 text-[13px]">
          {erreur}
        </p>
      ) : null}

      {/* ---- par rôle */}
      <section className="space-y-3" aria-labelledby="roles-par-role">
        <SectionTitle>
          <span id="roles-par-role">{t("cab.roles.parRole")}</span>
        </SectionTitle>
        <div className="overflow-x-auto border border-border">
          <table className="w-full min-w-[560px] text-[13px]">
            <thead>
              <tr className="border-b border-border bg-card text-start">
                <th className="px-3 py-2 text-start font-semibold">{t("cab.roles.geste")}</th>
                <th className="px-3 py-2 text-start font-semibold">{roleDuCabinet("expert", t)}</th>
                {d.roles.map((r) => (
                  <th key={r.role} className="px-3 py-2 text-start font-semibold">
                    {roleDuCabinet(r.role, t)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.droits.map((droit) => (
                <tr key={droit} className="border-b border-border last:border-b-0">
                  <th scope="row" className="px-3 py-2.5 text-start font-normal">
                    <span className="block font-medium">{nom(droit)}</span>
                    <span className="block text-[12px] text-muted-foreground">{aide(droit)}</span>
                  </th>
                  <td className="px-3 py-2.5 text-muted-foreground">
                    <span className="inline-flex items-center gap-1.5">
                      <Lock size={13} aria-hidden />
                      {t("cab.roles.toujours")}
                    </span>
                  </td>
                  {d.roles.map((r) => {
                    const etat = r.droits[droit];
                    const effectif = etat?.regle ?? etat?.defaut ?? false;
                    return (
                      <td key={r.role} className="px-3 py-2.5">
                        <label className="inline-flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={effectif}
                            disabled={regler.isPending}
                            onChange={(e) =>
                              regler.mutate({
                                cible: { role: r.role },
                                droit,
                                // Revenir à la valeur du référentiel efface la décision.
                                accorde:
                                  e.target.checked === etat?.defaut ? null : e.target.checked,
                              })
                            }
                            aria-label={`${nom(droit)} · ${roleDuCabinet(r.role, t)}`}
                            className="h-4 w-4 accent-signal-ok"
                          />
                          {etat?.regle != null ? <Modifie /> : null}
                        </label>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap gap-2">
          {d.roles
            .filter((r) => Object.values(r.droits).some((e) => e?.regle != null))
            .map((r) => (
              <button
                key={r.role}
                type="button"
                disabled={regler.isPending}
                onClick={() => {
                  for (const droit of d.droits) {
                    if (r.droits[droit]?.regle != null) {
                      regler.mutate({ cible: { role: r.role }, droit, accorde: null });
                    }
                  }
                }}
                className="h-9 border border-border bg-card px-3 text-[12.5px] hover:bg-accent"
              >
                {t("cab.roles.retablir", { role: roleDuCabinet(r.role, t) })}
              </button>
            ))}
        </div>
        <p className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
          <Lock size={13} aria-hidden />
          {t("cab.roles.verrouilles")}
        </p>
      </section>

      {/* ---- par membre */}
      <section className="space-y-3" aria-labelledby="roles-par-membre">
        <SectionTitle>
          <span id="roles-par-membre">{t("cab.roles.parMembre")}</span>
        </SectionTitle>
        <p className="text-[12.5px] text-muted-foreground">{t("cab.roles.parMembre.lede")}</p>
        {gens.length === 0 ? (
          <EmptyState>{t("cab.roles.aucunMembre")}</EmptyState>
        ) : (
          <ul className="divide-y divide-border border border-border">
            {gens.map((m) => {
              const role = d.roles.find((r) => r.role === m.role)!;
              const decisions = d.membres.find((x) => x.userId === m.userId)?.droits ?? {};
              const personnalise = Object.values(decisions).some((v) => v != null);
              return (
                <li key={m.userId} className="flex flex-wrap items-start gap-x-6 gap-y-2 px-3 py-3">
                  <span className="min-w-[180px]">
                    <span className="block text-[13px] font-medium">{m.nom ?? m.email}</span>
                    <span className="block text-[12px] text-muted-foreground">
                      {roleDuCabinet(m.role, t)}
                    </span>
                  </span>
                  <span className="flex flex-1 flex-wrap gap-x-5 gap-y-2">
                    {d.droits.map((droit) => {
                      const duRole = role.droits[droit];
                      const parRole = duRole?.regle ?? duRole?.defaut ?? false;
                      const decision = decisions[droit];
                      const effectif = decision ?? parRole;
                      return (
                        <label key={droit} className="inline-flex items-center gap-2 text-[12.5px]">
                          <input
                            type="checkbox"
                            checked={effectif}
                            disabled={regler.isPending}
                            onChange={(e) =>
                              regler.mutate({
                                cible: { membre: m.userId },
                                droit,
                                accorde: e.target.checked === parRole ? null : e.target.checked,
                              })
                            }
                            className="h-4 w-4 accent-signal-ok"
                          />
                          <span className={cn(decision != null && "font-medium")}>
                            {nom(droit)}
                          </span>
                        </label>
                      );
                    })}
                  </span>
                  {personnalise ? (
                    <button
                      type="button"
                      disabled={regler.isPending}
                      onClick={() => {
                        for (const droit of d.droits) {
                          if (decisions[droit] != null) {
                            regler.mutate({ cible: { membre: m.userId }, droit, accorde: null });
                          }
                        }
                      }}
                      className="h-9 border border-border bg-card px-3 text-[12.5px] hover:bg-accent"
                    >
                      {t("cab.roles.revenirAuRole")}
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

/** Une décision du cabinet, différente du référentiel : dite, jamais cachée. */
function Modifie() {
  const { t } = useI18n();
  return (
    <span className="border border-signal-warn px-1.5 py-0.5 text-[10.5px] font-semibold text-signal-warn">
      {t("cab.roles.modifie")}
    </span>
  );
}
