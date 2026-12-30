/**
 * Équipe — qui porte quoi dans la comptabilité, et ce que chacun peut faire.
 *
 * ============================================================== POURQUOI
 *
 * La page réunit ce qui était dispersé : la charge par collaborateur (ex-Pilotage), l'équipe
 * et ses accès (ex-Réglages), et les gestes réglables de chaque membre (ex-Rôles, par membre).
 * Une carte par membre : sa charge face à la capacité réglée, ses mandats, son rôle, ses
 * gestes. Affecter, inviter et retirer s'ouvrent dans la fenêtre de côté.
 *
 * Rien n'est décidé ici. Les comptes viennent de l'API (`collab.stats`,
 * `supervision.statistiques`), la capacité est un réglage du cabinet, les gestes se lisent et
 * se règlent par `acces.droitsDuCabinet` / `acces.reglerUnDroit` — la base refait le contrôle.
 * Le rôle d'un membre se lit ; aucun geste ne le change ici (une invitation porte le rôle).
 */
import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import type { CabinetMember, Droit, DroitsDuCabinet } from "@malica/socle/ports/repositories";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useState } from "react";

import { AffecterUnDossier } from "@/components/malica/affecter-un-dossier";
import { useCabinet, useMalicaPanel } from "@/components/malica/cabinet-context";
import { FenetreDuGeste } from "@/components/malica/fenetre-du-geste";
import { InvitationsDeLEquipe } from "@/components/malica/invitations-de-l-equipe";
import { InviterLEquipe } from "@/components/malica/inviter-l-equipe";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { MalicaNote } from "@/components/malica/office-ui";
import { RetirerDeLEquipe } from "@/components/malica/retirer-de-l-equipe";
import { useChargeDuCabinet, type ChargeDUnMembre } from "@/hooks/use-charge-du-cabinet";
import { useMonAcces } from "@/hooks/use-mon-acces";
import { useI18n, type MessageKey } from "@/i18n";
import { nomDuDroit } from "@/lib/droits-lisibles";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { initialesDe } from "@/lib/initiales";
import { etatDeCharge } from "@/lib/pilotage";
import { roleDuCabinet } from "@/lib/role-lisible";
import { office } from "@/verticals/malica-office/composition";

/** Les trois rôles d'une équipe, dans l'ordre de la maquette. */
const ROLES_DE_L_EQUIPE: ReadonlyArray<readonly [string, MessageKey]> = [
  ["expert", "cab.equipe.role.expert"],
  ["collaborateur", "cab.rail.role.collaborateur"],
  ["assistant", "cab.rail.role.assistant"],
];

export const Route = createFileRoute("/_authenticated/cabinet/equipe")({
  staticData: { titre: "cab.nav.equipe" },
  component: CabinetEquipe,
});

const OU = "routes/_authenticated/cabinet.equipe";

type Fenetre =
  | { quoi: "inviter" }
  | { quoi: "affecter"; collaborateur: string }
  | { quoi: "retirer"; membre: CabinetMember };

function CabinetEquipe() {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();
  const acces = useMonAcces(org.id);
  const expert = acces.data?.role === "expert";
  const charge = useChargeDuCabinet(org.id);
  const [fenetre, setFenetre] = useState<Fenetre | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [fait, setFait] = useState<string | null>(null);

  useMalicaPanel(<MalicaNote>{t("cab.pil.panel")}</MalicaNote>, [locale]);

  const statistiques = useQuery({
    queryKey: ["cab-statistiques", org.id, locale],
    queryFn: () => office().supervision.statistiques(org.id, locale),
  });
  const droits = useQuery({
    queryKey: ["cab-droits", org.id],
    queryFn: () => office().acces.droitsDuCabinet(org.id),
    enabled: expert,
  });
  const regler = useMutation({
    mutationFn: (v: { membre: string; droit: Droit; accorde: boolean | null }) =>
      office().acces.reglerUnDroit(org.id, { membre: v.membre }, v.droit, v.accorde),
    onMutate: () => setErreur(null),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["cab-droits", org.id] }),
        qc.invalidateQueries({ queryKey: ["mon-acces"] }),
      ]);
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  const heures = (h: number | null) =>
    h === null
      ? "—"
      : h < 1
        ? t("cab.equipe.moinsUneHeure")
        : t("cab.pil.stats.heures", { h: Math.round(h) });
  const jour = (iso: string) =>
    new Intl.DateTimeFormat(langueDesNombres(locale), { day: "2-digit", month: "2-digit" }).format(
      new Date(iso),
    );
  const nomDe = (m: CabinetMember) => m.nom ?? m.email;

  if (charge.panne) {
    return (
      <LectureEnEchec
        lectures={[charge.clients, charge.membres, charge.affectations, charge.reglages]}
        ou={OU}
      />
    );
  }
  if (charge.enCours) {
    return <p role="status">{t("common.loading")}</p>;
  }

  const membres = charge.membres.data ?? [];
  const affectations = charge.affectations.data ?? [];
  const nomDuClient = (id: string) =>
    (charge.clients.data ?? []).find((c) => c.tenantId === id)?.name ?? "—";
  const membreDe = (id: string) => membres.find((m) => m.userId === id);
  const fermer = () => setFenetre(null);
  const ouvrir = (f: Fenetre) => {
    setFait(null);
    setFenetre(f);
  };

  return (
    <div className="cb-page">
      <header className="cb-entete">
        <h1 className="cb-titre">{t("cab.nav.equipe")}</h1>
        {expert ? (
          <button
            type="button"
            className="cb-bouton"
            data-plein
            onClick={() => ouvrir({ quoi: "inviter" })}
          >
            <Plus size={16} aria-hidden />
            {t("cab.equipe.inviter")}
          </button>
        ) : null}
      </header>

      {erreur ? (
        <p role="alert" className="cb-note" data-ton="ko">
          {erreur}
        </p>
      ) : null}

      {fait ? (
        <p role="status" className="cb-note" data-ton="ok">
          {fait}
        </p>
      ) : null}

      {/* Le rôle ou les gestes non lus se disent : sans eux, la page montrerait moins sans dire pourquoi. */}
      <LectureEnEchec lectures={[acces, droits, statistiques, charge.stats]} ou={OU} />

      <div className="cb-kpis">
        <Chiffre
          label={t("cab.pil.kpi.ecart")}
          valeur={String(charge.ecart)}
          ctx={t("cab.equipe.kpi.ecart.ctx")}
        />
        <Chiffre
          label={t("cab.pil.kpi.sans")}
          valeur={String(charge.sansCollab.length)}
          ton={charge.sansCollab.length > 0 ? "ko" : undefined}
          ctx={
            charge.sansCollab.length > 0
              ? charge.sansCollab.map((c) => c.name).join(" · ")
              : t("cab.pil.kpi.sans.ctx", { count: 0 })
          }
        />
        <Chiffre
          label={t("cab.equipe.kpi.retour")}
          valeur={
            charge.tauxCabinet === null || !charge.statsDisponibles
              ? "—"
              : `${Math.round(charge.tauxCabinet * 100)} %`
          }
          ctx={t("cab.equipe.kpi.retour.ctx")}
        />
        <Chiffre
          label={t("cab.equipe.kpi.delai")}
          valeur={statistiques.isSuccess ? heures(statistiques.data.socle.delaiMedianHeures) : "—"}
          ctx={t("cab.pil.kpi.delai.ctx")}
        />
      </div>

      {/* Les gestes de chaque carte viennent de cette lecture : sans elle, ils manqueraient sans un mot. */}
      {membres.length === 0 ? (
        <p className="cb-carte cb-bloc">{t("cab.pil.charge.aucun")}</p>
      ) : (
        <ul className="cb-membres">
          {charge.parMembre.map((c) => (
            <CarteDuMembre
              key={c.membre.userId}
              charge={c}
              capacite={charge.capacite}
              statsDisponibles={charge.statsDisponibles}
              heures={heures}
              expert={expert}
              droits={droits.data ?? null}
              reglageEnCours={regler.isPending}
              onRegler={(droit, accorde) =>
                regler.mutate({ membre: c.membre.userId, droit, accorde })
              }
              onAffecter={() => ouvrir({ quoi: "affecter", collaborateur: c.membre.userId })}
              onRetirer={() => ouvrir({ quoi: "retirer", membre: c.membre })}
            />
          ))}
        </ul>
      )}

      {expert ? <InvitationsDeLEquipe jour={jour} onAnnulee={setFait} /> : null}

      <section className="cb-carte cb-affectations" aria-labelledby="journal-des-affectations">
        <h2 id="journal-des-affectations">{t("cab.pil.journal.titre")}</h2>
        {affectations.length === 0 ? (
          <p className="cb-note">{t("cab.pil.journal.vide")}</p>
        ) : (
          <ul>
            {affectations.map((a) => {
              const m = membreDe(a.collaboratorId);
              return (
                <li key={a.id}>
                  <span className="num-cb text-[var(--cb-t2)]">{jour(a.createdAt)}</span>
                  <span className="truncate font-medium">{nomDuClient(a.clientTenantId)}</span>
                  <span className="truncate text-[var(--cb-t2)]">{m ? nomDe(m) : "—"}</span>
                  <span className="cb-etiq" data-ton={a.active ? "ok" : undefined}>
                    {a.active ? t("cab.pil.journal.active") : t("cab.pil.journal.passee")}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {fenetre?.quoi === "inviter" ? (
        <FenetreDuGeste titre={t("cab.equipe.inviter")} onFermer={fermer}>
          <div id="inviter-l-equipe">
            <InviterLEquipe fermer={fermer} />
          </div>
        </FenetreDuGeste>
      ) : fenetre?.quoi === "affecter" ? (
        <FenetreDuGeste
          titre={t("cab.pil.affecter.titre")}
          lede={t("cab.pil.affecter.doctrine")}
          onFermer={fermer}
        >
          <AffecterUnDossier
            mandats={charge.clientsActifs}
            membres={membres}
            affectations={affectations}
            collaborateur={fenetre.collaborateur}
          />
        </FenetreDuGeste>
      ) : fenetre?.quoi === "retirer" ? (
        <FenetreDuGeste titre={t("cab.equipe.retirer.titre")} onFermer={fermer}>
          <RetirerDeLEquipe
            membres={[fenetre.membre]}
            onRetire={(message) => {
              fermer();
              setFait(message);
            }}
          />
        </FenetreDuGeste>
      ) : null}
    </div>
  );
}

function Chiffre({
  label,
  valeur,
  ctx,
  ton,
}: {
  label: string;
  valeur: string;
  ctx: string;
  ton?: "ko" | "am" | "ok" | undefined;
}) {
  return (
    <div className="cb-carte cb-kpi">
      <p>{label}</p>
      <strong data-ton={ton}>{valeur}</strong>
      <small title={ctx}>{ctx}</small>
    </div>
  );
}

/** La capacité occupée, en anneau : le ton dit l'état, jamais un seuil écrit ici. */
function Anneau({ part, ton }: { part: number | null; ton: "ok" | "am" | "ko" }) {
  const { t } = useI18n();
  const r = 32;
  const tour = 2 * Math.PI * r;
  return (
    <span className="cb-anneau" data-ton={ton}>
      <svg viewBox="0 0 76 76" aria-hidden>
        <circle className="fond" cx="38" cy="38" r={r} />
        {part !== null && part > 0 ? (
          <circle
            className="plein"
            cx="38"
            cy="38"
            r={r}
            strokeDasharray={`${Math.min(1, part) * tour} ${tour}`}
          />
        ) : null}
      </svg>
      <span>
        <b>{part === null ? "—" : `${Math.round(part * 100)} %`}</b>
        <small>{t("cab.equipe.capacite")}</small>
      </span>
    </span>
  );
}

function CarteDuMembre({
  charge: c,
  capacite,
  statsDisponibles,
  heures,
  expert,
  droits,
  reglageEnCours,
  onRegler,
  onAffecter,
  onRetirer,
}: {
  charge: ChargeDUnMembre;
  capacite: number | null;
  statsDisponibles: boolean;
  heures: (h: number | null) => string;
  expert: boolean;
  droits: DroitsDuCabinet | null;
  reglageEnCours: boolean;
  onRegler: (droit: Droit, accorde: boolean | null) => void;
  onAffecter: () => void;
  onRetirer: () => void;
}) {
  const { t } = useI18n();
  const m = c.membre;
  const estExpert = m.role === "expert";
  const etat = !estExpert && capacite !== null ? etatDeCharge(c.mandats.length, capacite) : null;
  const ton =
    etat === "cab.pil.etat.surcharge" ? "ko" : etat === "cab.pil.etat.capacite" ? "am" : "ok";
  const part = !estExpert && capacite ? c.mandats.length / capacite : null;

  // Les gestes réglables du membre : sa décision, sinon celle de son rôle, sinon le défaut.
  const duRole = droits?.roles.find((r) => r.role === m.role);
  const decisions = droits?.membres.find((x) => x.userId === m.userId)?.droits ?? {};

  return (
    <li className="cb-carte cb-membre" data-expert={estExpert || undefined}>
      <header>
        <span className="cb-ini">{initialesDe(m.nom ?? m.email)}</span>
        <span className="cb-membre-nom">
          <b>{m.nom ?? m.email}</b>
          <small>{roleDuCabinet(m.role, t)}</small>
        </span>
        {estExpert ? (
          <span className="cb-etiq">{t("cab.equipe.supervise")}</span>
        ) : etat ? (
          <span className="cb-etiq" data-ton={ton}>
            {t(etat)}
          </span>
        ) : null}
        {expert && !estExpert ? (
          <button type="button" className="cb-bouton" data-petit onClick={onRetirer}>
            <span className="text-[var(--cb-ko)]">{t("cab.equipe.retirer")}</span>
          </button>
        ) : null}
      </header>

      <div className="cb-membre-chiffres">
        <Anneau part={part} ton={ton} />
        {[
          [t("cab.pil.m.dossiers"), String(c.mandats.length)],
          [t("cab.pil.m.attente"), String(c.attente)],
          [t("cab.pil.m.traitees"), statsDisponibles ? String(c.traitees) : "—"],
          [t("cab.pil.m.delai"), heures(c.delai)],
        ].map(([label, valeur]) => (
          <span key={label}>
            <b>{valeur}</b>
            <small>{label}</small>
          </span>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        {c.mandats.map((d) => (
          <Link
            key={d.tenantId}
            to="/cabinet/dossier/$clientId"
            params={{ clientId: d.tenantId }}
            className="cb-puce"
          >
            {d.name}
          </Link>
        ))}
        {estExpert && c.mandats.length === 0 ? (
          <span className="cb-puce">{t("cab.equipe.tousLesClients")}</span>
        ) : null}
        {expert && !estExpert ? (
          <button type="button" className="cb-puce" onClick={onAffecter}>
            <Plus size={14} aria-hidden />
            {t("cab.equipe.affecter")}
          </button>
        ) : null}
      </div>

      {estExpert ? null : (
        // Le rôle se lit ici ; aucun geste ne le change encore depuis l'écran.
        <div className="cb-membre-ligne">
          <span>{t("cab.equipe.roles")}</span>
          <span className="cb-membre-roles">
            {ROLES_DE_L_EQUIPE.map(([code, cle]) => (
              <span key={code} aria-current={m.role === code || undefined}>
                {t(cle)}
              </span>
            ))}
          </span>
        </div>
      )}

      {droits ? (
        <div className="cb-membre-ligne">
          <span>{t("cab.equipe.gestes")}</span>
          {droits.droits.map((droit) => {
            const etatRole = duRole?.droits[droit];
            const parRole = etatRole?.regle ?? etatRole?.defaut ?? false;
            const decision = decisions[droit];
            const effectif = estExpert ? true : (decision ?? parRole);
            return (
              <button
                key={droit}
                type="button"
                className="cb-membre-geste"
                aria-pressed={effectif}
                disabled={estExpert || !duRole || reglageEnCours}
                onClick={() =>
                  // Revenir à la valeur du rôle efface la décision du membre.
                  onRegler(droit, !effectif === parRole ? null : !effectif)
                }
              >
                {nomDuDroit(droit, t)}
              </button>
            );
          })}
        </div>
      ) : null}
    </li>
  );
}
