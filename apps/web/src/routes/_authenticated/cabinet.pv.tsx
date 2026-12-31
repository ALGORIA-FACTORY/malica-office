/**
 * Le PV de réunion — rédigé par Malica, arrêté par le cabinet.
 *
 * ============================================================== POURQUOI
 *
 * Le procès-verbal de restitution est le seul texte qu'un modèle rédige
 * (R3). L'écran le montre tel qu'il est : le texte d'un côté, les chiffres
 * de l'autre — chacun avec le moteur qui l'a produit. Le cabinet peut
 * reprendre le texte tant que le PV est un brouillon ; envoyé, il est figé
 * (R7), et c'est la base qui le refuse, pas l'écran.
 *
 * « Exporter PDF » est l'impression du navigateur, avec une feuille de style
 * qui ne garde que le document. Ce n'est pas un rendu à part.
 */
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useEffect, useState } from "react";

import { useCabinet, useMalicaPanel } from "@/components/malica/cabinet-context";
import { ConfirmerUnGeste } from "@/components/malica/confirmer-un-geste";
import { ecrireDossierCourant } from "@/components/malica/dossier-courant";
import { EnteteDesLivres } from "@/components/malica/entete-des-livres";
import { FenetreDuGeste } from "@/components/malica/fenetre-du-geste";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { MalicaNote } from "@/components/malica/office-ui";
import {
  EtatDuLivre,
  TableauDuLivre,
  TuilesDuLivre,
  type TonDuLivre,
} from "@/components/malica/page-de-livre";
import { useDossierDesLivres } from "@/hooks/use-dossier-des-livres";
import { useLogoDeLOrganisation } from "@/hooks/use-logo-de-l-organisation";
import { useI18n } from "@/i18n";
import type { MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import { finDuMois } from "@malica/socle/exercice";
import { jourLocal, montant } from "@/lib/lisible";
import { CHIFFRES_PV as CHIFFRES, sourceDuChiffre } from "@/lib/pv-chiffres";
import { cn } from "@/lib/utils";
import { office } from "@/verticals/malica-office/composition";
import type { CollabRepository, PvChiffre, PvReunion } from "@malica/socle/ports/repositories";

export const Route = createFileRoute("/_authenticated/cabinet/pv")({
  staticData: { titre: "cab.nav.pv" },
  head: () => ({
    meta: [
      {
        name: "description",
        content:
          "Le procès-verbal de restitution d'un dossier : rédigé par Malica, chaque chiffre portant le calcul qui l’a produit.",
      },
      { property: "og:title", content: "PV de réunion — Malica Office" },
      {
        property: "og:description",
        content:
          "Le texte est de Malica ; les chiffres sont calculés et vérifiés. Envoyé, le PV est figé.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: CabinetPv,
});

const RAISONS: Record<string, MessageKey> = {
  sans_client: "cab.pv.rediger.sansClient",
  introuvable: "cab.pv.empty",
  envoye: "cab.pv.statut.envoye",
  refuse: "cab.pv.rediger.refuse",
  indisponible: "cab.pv.rediger.indisponible",
  envoi_ferme: "refus.ia.envoi_ferme",
};

const BOUTON_ENCRE =
  "border border-foreground bg-foreground px-4 py-2.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-background hover:bg-foreground/85 disabled:opacity-40";
const BOUTON_PIERRE =
  "border border-border bg-card px-4 py-2.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] hover:bg-accent disabled:opacity-40";
const CHAMP =
  "w-full border border-border bg-background px-3 py-2.5 text-[13.5px] focus:outline-none focus-visible:ring-1 focus-visible:ring-ring";
const ETIQUETTE =
  "block text-[9.5px] font-semibold uppercase tracking-[0.16em] text-muted-foreground";

function CabinetPv() {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const logo = useLogoDeLOrganisation(org.id);
  const qc = useQueryClient();

  const [selection, setSelection] = useState<string | null>(null);
  const [nouveau, setNouveau] = useState(false);
  const { dossier, lecture: clients } = useDossierDesLivres();
  const [form, setForm] = useState({
    clientTenantId: "",
    at: jourLocal(new Date()),
    presents: "",
  });
  const [message, setMessage] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  const pvs = useQuery({
    queryKey: ["cab-pv", org.id],
    queryFn: () => office().collab.pvList(org.id),
  });

  const pv = (pvs.data ?? []).find((p) => p.id === selection) ?? null;
  // La page suit le client de l'en-tête : liste, compteurs et état vide ne parlent que de lui.
  const lus = pvs.data !== undefined && clients.data !== undefined;
  const duClient = lus
    ? pvs.data.filter((p) => dossier === null || p.clientTenantId === dossier.id)
    : [];

  // Mandat terminé : l'archive se relit, rien ne s'y ajoute (la base refuse aussi).
  const enArchive = (id: string | null) =>
    (clients.data ?? []).some((c) => c.tenantId === id && c.engagementStatus !== "actif");
  const nomDe = (id: string | null) =>
    id ? ((clients.data ?? []).find((c) => c.tenantId === id)?.name ?? "") : "";
  const dateLongue = (iso: string) =>
    new Intl.DateTimeFormat(langueDesNombres(locale), {
      dateStyle: "long",
      timeZone: "UTC",
    }).format(new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso));
  const dateCourte = (iso: string) =>
    new Intl.DateTimeFormat(langueDesNombres(locale), {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso));

  const rafraichir = () => qc.invalidateQueries({ queryKey: ["cab-pv", org.id] });
  const signaler = (e: unknown) => {
    setMessage(null);
    setErreur(texteDeLErreur(e, "routes/_authenticated/cabinet.pv", t("common.error")));
  };
  const oublierLeRefus = () => {
    setErreur(null);
    setMessage(null);
  };
  const direLaRaison = (raison: string) => {
    setErreur(null);
    setMessage(t(RAISONS[raison] ?? "common.error"));
  };

  const creer = useMutation({
    mutationFn: async () => {
      const client = nomDe(form.clientTenantId);
      const id = await office().collab.addPv({
        cabinetTenantId: org.id,
        clientTenantId: form.clientTenantId,
        at: form.at,
        titre: t("cab.pv.titre.defaut", { client }),
        participants: form.presents.trim() || null,
      });
      // Le procès-verbal existe : une rédaction interrompue s'y reprend, au lieu d'en créer un second.
      const resultat = await office()
        .malica.redigerLePv({ pvId: id, locale })
        .catch((echec: unknown) => ({ ok: false as const, echec }));
      return { id, resultat };
    },
    onSuccess: async ({ id, resultat }) => {
      setErreur(null);
      setMessage(null);
      setForm((f) => ({ ...f, presents: "" }));
      setNouveau(false);
      // Rédigé pour un autre client que celui de l'en-tête : la page le suit, pour qu'il s'y retrouve.
      const redige = clients.data?.find((c) => c.tenantId === form.clientTenantId);
      if (redige) ecrireDossierCourant({ id: redige.tenantId, name: redige.name });
      await rafraichir();
      setSelection(id);
      if (resultat.ok) return;
      if ("echec" in resultat) signaler(resultat.echec);
      else direLaRaison(resultat.raison);
    },
    onError: signaler,
  });

  const rerediger = useMutation({
    mutationFn: (id: string) => office().malica.redigerLePv({ pvId: id, locale }),
    onSuccess: async (resultat) => {
      setErreur(null);
      setMessage(null);
      await rafraichir();
      if (!resultat.ok) direLaRaison(resultat.raison);
    },
    onError: signaler,
  });

  const envoyer = useMutation({
    // Envoyé, il est figé : ce qui est encore en saisie s'enregistre d'abord, ou rien ne part.
    mutationFn: async ({ id, saisie }: { id: string; saisie: SaisieDuPv | null }) => {
      if (saisie) await office().collab.pvEnregistrer({ id, ...saisie });
      return office().collab.pvEnvoyer(id);
    },
    onSuccess: () => {
      setErreur(null);
      setMessage(null);
    },
    onError: signaler,
    onSettled: rafraichir,
  });

  const enregistrer = useMutation({
    mutationFn: (input: Parameters<CollabRepository["pvEnregistrer"]>[0]) =>
      office().collab.pvEnregistrer(input),
    onSuccess: async () => {
      setErreur(null);
      setMessage(null);
      await rafraichir();
    },
    onError: signaler,
  });

  useMalicaPanel(
    <MalicaNote kicker={t("cab.pv.panel.kicker")}>
      {pv?.redigeParMalica
        ? t("cab.pv.panel.doc")
        : lus
          ? t("cab.pv.panel", { count: duClient.length })
          : null}
    </MalicaNote>,
    [lus, duClient.length, pv?.redigeParMalica, locale],
  );

  const enCours =
    creer.isPending || rerediger.isPending || envoyer.isPending || enregistrer.isPending;
  // L'accusé du client, pour chaque PV envoyé (le même cache que le document ouvert).
  const envoyes = duClient.filter((p) => p.statut === "envoye");
  const accuses = useQueries({
    queries: envoyes.map((p) => ({
      queryKey: ["pv-receptions", p.id],
      queryFn: () => office().collab.pvReceptions(p.id),
    })),
  });
  const recu = new Map(envoyes.map((p, n) => [p.id, accuses[n]?.data] as const));
  const etatDe = (p: PvReunion): { ton: TonDuLivre; mot: string } =>
    p.statut !== "envoye"
      ? { ton: "az", mot: t("cab.pv.statut.brouillon") }
      : recu.get(p.id)?.length
        ? { ton: "ok", mot: t("cab.pv.accuse.recu") }
        : { ton: "am", mot: t("cab.pv.accuse.attente") };
  const nbRecus = envoyes.filter((p) => (recu.get(p.id)?.length ?? 0) > 0).length;
  const accusesLus = lus && accuses.every((q) => q.isSuccess);

  return (
    <div className="cb-page">
      <EnteteDesLivres
        gestes={
          enArchive(dossier?.id ?? null) ? (
            <span className="cb-surtitre">{t("cab.archive.badge")}</span>
          ) : (
            <button
              type="button"
              className="cb-bouton"
              data-plein=""
              onClick={() => {
                setForm((f) => ({ ...f, clientTenantId: dossier?.id ?? "" }));
                setNouveau(true);
              }}
            >
              <Plus className="h-4 w-4" aria-hidden />
              {t("cab.pv.nouveau")}
            </button>
          )
        }
      />

      {message && !pv && !nouveau ? <p className="text-[13px]">{message}</p> : null}
      {erreur && !pv && !nouveau ? (
        <p role="alert" className="text-[13px] text-signal-stop">
          {erreur}
        </p>
      ) : null}
      <LectureEnEchec lectures={[clients, pvs]} ou="routes/_authenticated/cabinet.pv" />

      <TuilesDuLivre
        tuiles={[
          { cle: "pv", intitule: t("cab.pv.kpi.total"), valeur: lus ? duClient.length : "—" },
          {
            cle: "attente",
            intitule: t("cab.pv.kpi.attente"),
            valeur: accusesLus ? envoyes.length - nbRecus : "—",
            ton: "am",
          },
          {
            cle: "recus",
            intitule: t("cab.pv.kpi.recus"),
            valeur: accusesLus ? nbRecus : "—",
            ton: "ok",
          },
          {
            cle: "brouillons",
            intitule: t("cab.pv.kpi.brouillons"),
            valeur: lus ? duClient.length - envoyes.length : "—",
          },
        ]}
      />

      {pvs.isPending || clients.isPending ? (
        <p role="status" className="text-[13px] text-muted-foreground">
          {t("common.loading")}
        </p>
      ) : !lus ? null : duClient.length === 0 ? (
        <p className="cb-vide">{t(dossier ? "cab.pv.vide.client" : "cab.pv.empty")}</p>
      ) : (
        <TableauDuLivre
          legende={t("cab.pv.liste.titre")}
          colonnes={[
            { titre: t("cab.pv.col.pv"), largeur: "minmax(0,1.8fr)" },
            { titre: t("cab.pv.date"), largeur: "120px" },
            { titre: t("cab.pv.client"), largeur: "160px" },
            { titre: t("cab.pv.col.accuse"), largeur: "160px", fin: true },
          ]}
          lignes={duClient.map((row) => {
            const etat = etatDe(row);
            return {
              cle: row.id,
              onOuvrir: () => setSelection(row.id),
              cellules: [
                row.titre,
                <span key="d" className="num">
                  {dateCourte(row.at)}
                </span>,
                nomDe(row.clientTenantId),
                <EtatDuLivre key="e" ton={etat.ton}>
                  {etat.mot}
                </EtatDuLivre>,
              ],
            };
          })}
        />
      )}

      {/* ---- le document et sa marge */}
      {pv ? (
        <FenetreDuGeste
          titre={pv.titre}
          pleineLecture
          refus={erreur ?? message}
          onFermer={() => {
            setSelection(null);
            oublierLeRefus();
          }}
        >
          <DocumentPv
            pv={pv}
            client={nomDe(pv.clientTenantId)}
            logo={logo.adresse}
            lectureSeule={enArchive(pv.clientTenantId)}
            enCours={enCours}
            redaction={rerediger.isPending || creer.isPending}
            dateCourte={dateCourte}
            dateLongue={dateLongue}
            onEnvoyer={(saisie) => envoyer.mutate({ id: pv.id, saisie })}
            onRerediger={() => rerediger.mutate(pv.id)}
            onEnregistrer={(input) => enregistrer.mutate({ id: pv.id, ...input })}
          />
        </FenetreDuGeste>
      ) : null}

      {/* ---- rédiger un PV */}
      {nouveau ? (
        <FenetreDuGeste
          titre={t("cab.pv.nouveau")}
          lede={t("cab.pv.rediger.lede")}
          refus={erreur ?? message}
          onFermer={() => {
            setNouveau(false);
            oublierLeRefus();
          }}
        >
          <div className="grid gap-4 sm:grid-cols-[1.4fr_1fr]">
            <label className="block">
              <span className={ETIQUETTE}>{t("cab.pv.client")}</span>
              <select
                value={form.clientTenantId}
                onChange={(e) => setForm((f) => ({ ...f, clientTenantId: e.target.value }))}
                className={cn(CHAMP, "mt-1.5")}
              >
                <option value="">—</option>
                {(clients.data ?? [])
                  .filter((c) => !enArchive(c.tenantId))
                  .map((c) => (
                    <option key={c.tenantId} value={c.tenantId}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </label>
            <label className="block">
              <span className={ETIQUETTE}>{t("cab.pv.date")}</span>
              <input
                type="date"
                value={form.at}
                onChange={(e) => e.target.value && setForm((f) => ({ ...f, at: e.target.value }))}
                className={cn(CHAMP, "num mt-1.5")}
              />
            </label>
            <label className="block sm:col-span-2">
              <span className={ETIQUETTE}>{t("cab.pv.presents")}</span>
              <input
                value={form.presents}
                onChange={(e) => setForm((f) => ({ ...f, presents: e.target.value }))}
                className={cn(CHAMP, "mt-1.5")}
              />
              <span className="mt-1.5 block text-[11px] leading-[1.5] text-muted-foreground">
                {t("cab.pv.presents.hint")}
              </span>
            </label>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-border pt-4">
            <button
              type="button"
              className={BOUTON_ENCRE}
              disabled={!form.clientTenantId || enCours}
              onClick={() => creer.mutate()}
            >
              {creer.isPending ? t("cab.pv.rediger.encours") : t("cab.pv.rediger.action")}
            </button>
            {!form.clientTenantId ? (
              <span className="text-[12px] text-muted-foreground">
                {t("cab.pv.rediger.sansClient")}
              </span>
            ) : null}
          </div>
        </FenetreDuGeste>
      ) : null}
    </div>
  );
}

/* ================================================================ document */

/** Ce qui se saisit sur un brouillon : son texte repris, ses décisions. */
type SaisieDuPv = Pick<
  Parameters<CollabRepository["pvEnregistrer"]>[0],
  "sections" | "decisions" | "redigeParMalica"
>;

function ReceptionPv({ id }: { id: string }) {
  const { t } = useI18n();
  const receptions = useQuery({
    queryKey: ["pv-receptions", id],
    queryFn: () => office().collab.pvReceptions(id),
  });
  return (
    <p role="status" className="text-sm text-muted-foreground">
      {receptions.isPending
        ? t("common.loading")
        : receptions.isError
          ? t("relation.indisponible")
          : t(
              receptions.data.length
                ? "relation.documents.confirmeCoteClient"
                : "relation.documents.attenteClient",
            )}
    </p>
  );
}

function DocumentPv({
  pv,
  client,
  logo,
  lectureSeule,
  enCours,
  redaction,
  dateCourte,
  dateLongue,
  onEnvoyer,
  onRerediger,
  onEnregistrer,
}: {
  pv: PvReunion;
  client: string;
  /** Le logo de l'organisation qui rédige, en tête du PV imprimé ; null tant qu'aucun n'est posé. */
  logo: string | null;
  /** Mandat terminé : le procès-verbal se relit et s'exporte, rien ne s'y écrit. */
  lectureSeule: boolean;
  enCours: boolean;
  redaction: boolean;
  dateCourte: (iso: string) => string;
  dateLongue: (iso: string) => string;
  /** Avec ce qui n'est pas encore enregistré ; `null` quand tout l'est. */
  onEnvoyer: (saisie: SaisieDuPv | null) => void;
  onRerediger: () => void;
  onEnregistrer: (input: SaisieDuPv) => void;
}) {
  const { t, locale } = useI18n();
  const envoye = pv.statut === "envoye";
  const modifiable = !envoye && !lectureSeule;
  const [reprise, setReprise] = useState(false);
  const [sections, setSections] = useState(pv.sections);
  const [decisions, setDecisions] = useState(pv.decisions ?? "");
  const [aConfirmer, setAConfirmer] = useState(false);

  // Le document affiché change : ce qu'on éditait ne le concerne plus. Le texte et les décisions
  // s'enregistrent chacun de leur côté : l'un ne vide pas la saisie de l'autre.
  useEffect(() => {
    setReprise(false);
    setSections(pv.sections);
  }, [pv.id, pv.sections]);
  useEffect(() => setDecisions(pv.decisions ?? ""), [pv.id, pv.decisions]);

  const texteIncomplet = reprise && sections.some((s) => !s.kicker.trim() || !s.corps.trim());
  const texteRepris: SaisieDuPv = {
    sections: sections.map((s) => ({ kicker: s.kicker.trim(), corps: s.corps.trim() })),
    redigeParMalica: false,
  };
  const decisionsSaisies: SaisieDuPv = { decisions: decisions.trim() || null };
  const decisionsChangees = decisions !== (pv.decisions ?? "");
  const texteChange =
    reprise && JSON.stringify(texteRepris.sections) !== JSON.stringify(pv.sections);
  const enSaisie =
    texteChange || decisionsChangees
      ? { ...(texteChange ? texteRepris : {}), ...(decisionsChangees ? decisionsSaisies : {}) }
      : null;

  // Le jour du cumul, gardé avec les chiffres ; un PV rédigé avant le 5
  // novembre 2026 est arrêté à la fin de son mois, comme quand il a été rédigé.
  const arrete = pv.arrete ?? finDuMois(pv.at.slice(0, 7));
  const lignesDeDecision = (pv.decisions ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const valeurDe = (c: PvChiffre) =>
    c.genre === "montant" ? `${montant(c.valeur, locale)} ${c.devise ?? ""}`.trim() : c.valeur;
  const libelleDe = (c: PvChiffre) => (CHIFFRES[c.label] ? t(CHIFFRES[c.label]!) : c.label);

  return (
    <div className="grid gap-6 xl:grid-cols-[1.7fr_1fr]">
      {/* ---- le document */}
      <section className="pv-document min-w-0 border border-border bg-card p-5 sm:p-7">
        {logo ? (
          <img
            src={logo}
            alt={t("cab.identite.logo")}
            className="mb-4 h-12 w-auto max-w-[240px] object-contain"
          />
        ) : null}
        <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
          {pv.clientTenantId ? t("cab.pv.doc.kicker", { client }) : t("cab.pv.doc.sansClient")}
        </p>
        <h2 className="mt-3 text-[21px] font-semibold leading-[1.25] tracking-[-0.01em]">
          {t("cab.pv.doc.titre", { date: dateLongue(arrete) })}
        </h2>
        <p className="num mt-2.5 text-[11.5px] leading-[1.5] text-text-2">
          {t("cab.pv.doc.presents", { presents: pv.participants ?? "—" })}
        </p>

        {reprise ? (
          <div className="mt-5 space-y-4 border-t border-border pt-4">
            {sections.map((s, i) => (
              <div key={i} className="space-y-2">
                <label className="block">
                  <span className={ETIQUETTE}>{t("cab.pv.section.kicker")}</span>
                  <input
                    value={s.kicker}
                    onChange={(e) =>
                      setSections((liste) =>
                        liste.map((x, k) => (k === i ? { ...x, kicker: e.target.value } : x)),
                      )
                    }
                    className={cn(CHAMP, "mt-1.5")}
                  />
                </label>
                <label className="block">
                  <span className={ETIQUETTE}>{t("cab.pv.section.corps")}</span>
                  <textarea
                    rows={5}
                    value={s.corps}
                    onChange={(e) =>
                      setSections((liste) =>
                        liste.map((x, k) => (k === i ? { ...x, corps: e.target.value } : x)),
                      )
                    }
                    className={cn(CHAMP, "mt-1.5 leading-[1.6]")}
                  />
                </label>
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={BOUTON_ENCRE}
                disabled={enCours || texteIncomplet}
                onClick={() => {
                  onEnregistrer(texteRepris);
                  setReprise(false);
                }}
              >
                {t("cab.pv.reprendre.enregistrer")}
              </button>
              <button
                type="button"
                className={BOUTON_PIERRE}
                onClick={() => {
                  setSections(pv.sections);
                  setReprise(false);
                }}
              >
                {t("cab.pv.reprendre.annuler")}
              </button>
            </div>
          </div>
        ) : pv.sections.length === 0 ? (
          <p className="mt-5 border-t border-border pt-4 text-[13px] text-muted-foreground">
            {redaction ? t("cab.pv.rediger.encours") : t("cab.pv.sansTexte")}
          </p>
        ) : (
          pv.sections.map((s, i) => (
            <div key={i} className="mt-5 border-t border-border pt-3.5">
              <p className="text-[9.5px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
                {s.kicker}
              </p>
              <p className="mt-2 whitespace-pre-line text-[13.5px] leading-[1.65]">{s.corps}</p>
            </div>
          ))
        )}

        {/* ---- les chiffres et leurs moteurs */}
        <div className="mt-5 border-t border-border pt-3.5">
          <p className="text-[9.5px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
            {t("cab.pv.chiffres.titre")}
          </p>
          {pv.chiffres.length === 0 ? (
            <p className="mt-2 text-[12.5px] text-muted-foreground">{t("cab.pv.chiffres.vide")}</p>
          ) : (
            <table className="mt-2.5 w-full border-collapse text-[12.5px]">
              <caption className="sr-only">{t("cab.pv.chiffres.titre")}</caption>
              <thead className="sr-only">
                <tr>
                  <th scope="col">{t("cab.pv.col.chiffre")}</th>
                  <th scope="col">{t("cab.pv.col.valeur")}</th>
                  <th scope="col">{t("cab.pv.col.source")}</th>
                </tr>
              </thead>
              <tbody>
                {pv.chiffres.map((c, i) => (
                  <tr key={`${c.label}-${i}`} className="border-b border-border last:border-b-0">
                    <td className="py-1.5 pe-3 text-text-2">{libelleDe(c)}</td>
                    <td className="num py-1.5 text-end font-medium">{valeurDe(c)}</td>
                    <td className="whitespace-nowrap py-1.5 ps-3.5 text-end text-[9px] font-semibold uppercase tracking-[0.14em] text-signal-info">
                      {t(sourceDuChiffre(c.source))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {/* ---- la marge */}
      <aside className="flex min-w-0 flex-col gap-3.5">
        {pv.redigeParMalica ? (
          <div className="border border-s-2 border-border border-s-foreground bg-card p-3.5">
            <p className="text-[9.5px] font-semibold uppercase tracking-[0.2em] text-foreground">
              {t("cab.pv.malica.kicker")}
            </p>
            <p className="mt-2 text-[12.5px] leading-[1.55]">{t("cab.pv.malica.corps")}</p>
          </div>
        ) : pv.sections.length > 0 ? (
          <div className="border border-s-2 border-border border-s-foreground bg-card p-3.5">
            <p className="text-[9.5px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
              {t("cab.pv.cabinet.kicker")}
            </p>
            <p className="mt-2 text-[12.5px] leading-[1.55]">{t("cab.pv.cabinet.corps")}</p>
          </div>
        ) : null}

        <div className="flex flex-col gap-2">
          {modifiable ? (
            <button
              type="button"
              className={BOUTON_ENCRE}
              disabled={enCours || pv.sections.length === 0 || !pv.clientTenantId || texteIncomplet}
              onClick={() => setAConfirmer(true)}
            >
              {t("cab.pv.envoyer")}
            </button>
          ) : !envoye ? (
            <p className="cb-surtitre">{t("cab.archive.badge")}</p>
          ) : (
            <>
              <p className="num border border-signal-ok px-3 py-2.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-signal-ok">
                {t("cab.pv.envoye", { date: dateCourte(pv.envoyeLe ?? pv.at) })}
              </p>
              <ReceptionPv id={pv.id} />
            </>
          )}
          <button
            type="button"
            className={BOUTON_PIERRE}
            disabled={pv.sections.length === 0}
            onClick={() => window.print()}
          >
            {t("cab.pv.exporter")}
          </button>
          {modifiable ? (
            <>
              <button
                type="button"
                className={BOUTON_PIERRE}
                disabled={enCours || pv.sections.length === 0 || reprise}
                onClick={() => setReprise(true)}
              >
                {t("cab.pv.reprendre")}
              </button>
              <button
                type="button"
                className={BOUTON_PIERRE}
                disabled={enCours || !pv.clientTenantId}
                onClick={onRerediger}
              >
                {redaction ? t("cab.pv.rediger.encours") : t("cab.pv.rerediger")}
              </button>
            </>
          ) : null}
        </div>

        <div className="border border-border bg-card p-3.5">
          <p className="text-[9.5px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
            {t("cab.pv.decisions.titre")}
          </p>
          {modifiable ? (
            <>
              <textarea
                rows={4}
                value={decisions}
                onChange={(e) => setDecisions(e.target.value)}
                aria-label={t("cab.pv.decisions.titre")}
                className={cn(CHAMP, "mt-2.5 text-[12.5px] leading-[1.5]")}
              />
              <div className="mt-2 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  className={BOUTON_PIERRE}
                  disabled={enCours || !decisionsChangees}
                  onClick={() => onEnregistrer(decisionsSaisies)}
                >
                  {t("cab.pv.decisions.enregistrer")}
                </button>
                <span className="text-[11px] text-muted-foreground">
                  {t("cab.pv.decisions.hint")}
                </span>
              </div>
            </>
          ) : lignesDeDecision.length === 0 ? (
            <p className="mt-2 text-[12.5px] text-muted-foreground">{t("cab.pv.decisions.vide")}</p>
          ) : (
            <ul className="mt-2.5 space-y-2">
              {lignesDeDecision.map((d, i) => (
                <li key={i} className="flex items-start gap-2 text-[12.5px] leading-[1.5]">
                  <span
                    aria-hidden
                    className="mt-[3px] inline-block h-[11px] w-[11px] shrink-0 border border-foreground bg-foreground"
                  />
                  <span>{d}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>
      {aConfirmer ? (
        <ConfirmerUnGeste
          titre={t("cab.pv.envoyer")}
          effet={t("cab.pv.envoyer.effet", { client })}
          confirmer={t("cab.pv.envoyer")}
          onConfirmer={() => onEnvoyer(enSaisie)}
          onFermer={() => setAConfirmer(false)}
        />
      ) : null}
    </div>
  );
}
