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
 * (droits verrouillés du référentiel), et, quand la tour a allumé les notes d'honoraires, le mandat
 * et l'avoir. Le responsable lui-même ne se règle pas. Le réglage d'un
 * seul membre se fait sur sa carte, dans Équipe.
 */
import type { Droit, DroitsDuCabinet } from "@malica/socle/ports/repositories";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Check, Lock, X } from "lucide-react";
import { useState } from "react";

import { useCabinet, useMalicaPanel } from "@/components/malica/cabinet-context";
import { EmptyState, MalicaNote } from "@/components/malica/office-ui";
import { useI18n } from "@/i18n";
import { aideDuDroit, nomDuDroit } from "@/lib/droits-lisibles";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { initialesDe } from "@/lib/initiales";
import { useNotesDHonoraires } from "@/lib/notes-d-honoraires";
import { roleDuCabinet } from "@/lib/role-lisible";
import { office } from "@/verticals/malica-office/composition";

export const Route = createFileRoute("/_authenticated/cabinet/roles")({
  staticData: { titre: "cab.nav.roles" },
  component: CabinetRoles,
});

const OU = "routes/_authenticated/cabinet.roles";

const EXPERT = "expert";

function CabinetRoles() {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();
  const notes = useNotesDHonoraires();
  const [erreur, setErreur] = useState<string | null>(null);
  const [choisi, setChoisi] = useState<string | null>(null);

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
    mutationFn: (v: { role: string; droit: Droit; accorde: boolean | null }) =>
      office().acces.reglerUnDroit(org.id, { role: v.role }, v.droit, v.accorde),
    onMutate: () => setErreur(null),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["cab-droits", org.id] }),
        qc.invalidateQueries({ queryKey: ["mon-acces"] }),
      ]);
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  if (droits.isPending) {
    return <p role="status">{t("common.loading")}</p>;
  }
  if (droits.error || !droits.data) {
    return <EmptyState>{t("common.error")}</EmptyState>;
  }
  const d: DroitsDuCabinet = droits.data;
  const total = d.droits.length;
  const effectif = (r: DroitsDuCabinet["roles"][number], droit: Droit) =>
    r.droits[droit]?.regle ?? r.droits[droit]?.defaut ?? false;
  const roleChoisi = choisi ?? d.roles[0]?.role ?? EXPERT;
  const role = d.roles.find((r) => r.role === roleChoisi) ?? null;
  const combien = (code: string) => (membres.data ?? []).filter((m) => m.role === code).length;
  const modifies = role ? d.droits.filter((droit) => role.droits[droit]?.regle != null) : [];

  const cartes = [
    { code: EXPERT, accordes: total },
    ...d.roles.map((r) => ({
      code: r.role,
      accordes: d.droits.filter((x) => effectif(r, x)).length,
    })),
  ];

  return (
    <div className="cb-page">
      <header className="cb-entete">
        <h1 className="cb-titre">{t("cab.nav.roles")}</h1>
        <p className="cb-legende">
          <span>
            <i data-ton="ok">
              <Check size={11} aria-hidden />
            </i>
            {t("cab.roles.peut")}
          </span>
          <span>
            <i>
              <X size={11} aria-hidden />
            </i>
            {t("cab.roles.nePeutPas")}
          </span>
          <span>
            <i>
              <Lock size={11} aria-hidden />
            </i>
            {t("cab.roles.toujours")}
          </span>
        </p>
      </header>

      {erreur ? (
        <p role="alert" className="cb-note" data-ton="ko">
          {erreur}
        </p>
      ) : null}

      <div className="cb-roles" role="group" aria-label={t("cab.roles.choisir")}>
        {cartes.map((c) => (
          <button
            key={c.code}
            type="button"
            className="cb-carte cb-role"
            aria-pressed={roleChoisi === c.code}
            onClick={() => setChoisi(c.code)}
          >
            <span className="cb-ini" data-expert={c.code === EXPERT || undefined}>
              {initialesDe(roleDuCabinet(c.code, t))}
            </span>
            <span className="cb-role-nom">
              <b>{roleDuCabinet(c.code, t)}</b>
              <small>
                {membres.isSuccess ? t("cab.roles.membres", { count: combien(c.code) }) : "\u00a0"}
              </small>
            </span>
            <span className="num-cb cb-role-compte">
              {c.accordes}/{total}
            </span>
          </button>
        ))}
      </div>

      <p className="cb-carte cb-role-note">
        {role ? t("cab.roles.toucher") : t("cab.roles.responsable")}
      </p>

      <section className="cb-carte cb-gestes" aria-labelledby="gestes-du-role">
        <header>
          <h2 id="gestes-du-role">{roleDuCabinet(roleChoisi, t)}</h2>
          {role && modifies.length > 0 ? (
            <button
              type="button"
              className="cb-bouton"
              data-petit
              disabled={regler.isPending}
              onClick={() => {
                for (const droit of modifies) {
                  regler.mutate({ role: role.role, droit, accorde: null });
                }
              }}
            >
              {t("cab.roles.retablir", { role: roleDuCabinet(role.role, t) })}
            </button>
          ) : null}
        </header>
        <ul>
          {d.droits.map((droit) => {
            const etat = role?.droits[droit];
            const oui = role ? effectif(role, droit) : true;
            return (
              <li key={droit}>
                <button
                  type="button"
                  className="cb-coche"
                  aria-pressed={oui}
                  disabled={!role || regler.isPending}
                  aria-label={`${nomDuDroit(droit, t)} · ${roleDuCabinet(roleChoisi, t)}`}
                  onClick={() =>
                    role &&
                    regler.mutate({
                      role: role.role,
                      droit,
                      // Revenir à la valeur du référentiel efface la décision.
                      accorde: !oui === etat?.defaut ? null : !oui,
                    })
                  }
                >
                  {!role ? (
                    <Lock size={13} aria-hidden />
                  ) : oui ? (
                    <Check size={14} aria-hidden />
                  ) : (
                    <X size={14} aria-hidden />
                  )}
                </button>
                <span className="min-w-0 flex-1">
                  <b>{nomDuDroit(droit, t)}</b>
                  <small>
                    {aideDuDroit(droit, t)}
                    {" · "}
                    {!role
                      ? t("cab.roles.toujours")
                      : oui
                        ? t("cab.roles.oui")
                        : t("cab.roles.non")}
                  </small>
                </span>
                {etat?.regle != null ? (
                  <span className="cb-etiq" data-ton="am">
                    {t("cab.roles.modifie")}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>

      <p className="cb-note">
        <Lock size={13} aria-hidden className="me-1.5 inline" />
        {t(notes.ouvertes ? "cab.roles.verrouillesHonoraires" : "cab.roles.verrouilles")}
      </p>
      <p className="cb-note">
        {t("cab.roles.parMembre.equipe")}{" "}
        <Link to="/cabinet/equipe" className="cb-lien">
          {t("cab.nav.equipe")}
        </Link>
      </p>
    </div>
  );
}
