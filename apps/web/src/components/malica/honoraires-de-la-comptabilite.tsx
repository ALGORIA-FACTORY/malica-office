/**
 * Les honoraires du cabinet — facturation, trésorerie, mandats.
 *
 * ============================================================== POURQUOI
 *
 * Ce que chaque mandat doit produire, ce qui est facturé, ce qui est encaissé.
 * Un montant n'est jamais deviné : il vient du barème du mandat ou de la
 * facture émise, et toute somme est faite en base. L'écran lit, filtre,
 * compare des dates ; il n'additionne rien.
 *
 * Trois onglets, un seul état de mois : la facturation du mois, la trésorerie
 * (retards, à échoir, encaissements), et les mandats — mode, fréquence, jour,
 * forfait, taux, délai, couverture. Un mandat ne se corrige pas : on le clôt
 * et on en ouvre un autre, daté.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";

import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { BoutonDEnregistrement } from "@/components/malica/bouton-d-enregistrement";
import { Fleche } from "@/components/malica/fleche";
import { useCabinet } from "@/components/malica/cabinet-context";
import { ConfirmationDuGeste } from "@/components/malica/confirmation-du-geste";
import { CHAMP, CHAMP_NUM, LignesEditables } from "@/components/malica/lignes-d-honoraires";
import { Chip, EmptyState, SectionTitle } from "@/components/malica/office-ui";
import { SaisieNonEnregistree } from "@/components/malica/saisie-non-enregistree";
import { useI18n } from "@/i18n";
import type { MessageKey } from "@/i18n";
import { useMonAcces } from "@/hooks/use-mon-acces";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import { finDuMois } from "@malica/socle/exercice";
import { jourLocal, montant } from "@/lib/lisible";
import { estNul, sommeDecimale } from "@malica/socle/somme-decimale";
import { cn } from "@/lib/utils";
import { useGesteUnique } from "@/hooks/use-geste-unique";
import { office } from "@/verticals/malica-office/composition";
import type {
  FactureHonoraires,
  LigneHonorairesSaisie,
  MandatHonoraires,
} from "@malica/socle/ports/repositories";

const JOUR_MS = 86_400_000;
export type OngletDesHonoraires = "facturation" | "tresorerie";
type Onglet = OngletDesHonoraires;
const ONGLETS: Array<{ id: Onglet; cle: MessageKey }> = [
  { id: "facturation", cle: "cab.hono.tab.facturation" },
  { id: "tresorerie", cle: "cab.hono.tab.tresorerie" },
];
const MODES: Record<string, { cle: MessageKey; hint: MessageKey }> = {
  forfait: { cle: "cab.hono.mode.forfait", hint: "cab.hono.mode.forfait.hint" },
  temps: { cle: "cab.hono.mode.temps", hint: "cab.hono.mode.temps.hint" },
  mixte: { cle: "cab.hono.mode.mixte", hint: "cab.hono.mode.mixte.hint" },
};
const FREQUENCES: Record<string, MessageKey> = {
  mensuelle: "cab.hono.freq.mensuelle",
  trimestrielle: "cab.hono.freq.trimestrielle",
  annuelle: "cab.hono.freq.annuelle",
};
const STATUTS: Record<string, MessageKey> = {
  brouillon: "cab.hono.statut.brouillon",
  emise: "cab.hono.statut.emise",
  payee: "cab.hono.statut.payee",
  annulee: "cab.hono.statut.annulee",
};
const MOYENS: Record<string, MessageKey> = {
  virement: "cab.hono.moyen.virement",
  cheque: "cab.hono.moyen.cheque",
  especes: "cab.hono.moyen.especes",
  carte: "cab.hono.moyen.carte",
  autre: "cab.hono.moyen.autre",
};
const BOUTON_ENCRE =
  "border border-foreground bg-foreground px-4 py-2 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-background hover:bg-foreground/85 disabled:opacity-40";
const BOUTON_PIERRE =
  "border border-border bg-card px-4 py-2 text-[10.5px] font-semibold uppercase tracking-[0.14em] hover:bg-accent disabled:opacity-40";

/** Émise, non soldée, échue — un avoir n'attend aucun règlement : il n'est jamais en retard. */
function enRetard(f: FactureHonoraires, today: string): boolean {
  return f.statut === "emise" && !f.avoirDe && f.echeanceLe !== null && f.echeanceLe < today;
}

function tonDuStatut(f: FactureHonoraires, today: string): string {
  if (f.statut === "payee") return "bg-signal-ok";
  if (f.statut === "annulee") return "bg-muted-foreground";
  if (f.statut === "brouillon") return "bg-foreground";
  return enRetard(f, today) ? "bg-signal-stop" : "bg-marigold";
}

/**
 * Les honoraires de la comptabilité, page Honoraires : les chiffres du mois, les factures à
 * émettre et la trésorerie. Le mandat de chaque client se règle dans sa fiche (`MandatDuClient`).
 * La page choisit l'onglet (Facturation ou Trésorerie, maquette du 13 décembre) : sans lui, la
 * section porte ses propres onglets.
 */
export function HonorairesDeLaComptabilite({ vue }: { vue?: Onglet } = {}) {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const today = jourLocal(new Date());
  const [mois, setMois] = useState(today.slice(0, 7));
  const [ongletChoisi, setOnglet] = useState<Onglet>("facturation");
  const onglet = vue ?? ongletChoisi;

  const synthese = useQuery({
    queryKey: ["cab-hono-synthese", org.id, mois],
    queryFn: () => office().honoraires.synthese(org.id, mois),
  });

  const dateLongue = (iso: string) =>
    new Intl.DateTimeFormat(langueDesNombres(locale), {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${iso}T00:00:00Z`));
  const moisLong = (ym: string) =>
    new Intl.DateTimeFormat(langueDesNombres(locale), {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${ym}-01T00:00:00Z`));
  const jours = (iso: string) =>
    Math.round(
      (new Date(`${iso}T00:00:00Z`).getTime() - new Date(`${today}T00:00:00Z`).getTime()) / JOUR_MS,
    );
  const compteADate = (iso: string) => {
    const d = jours(iso);
    if (d === 0) return t("cab.echeances.jour");
    return d < 0 ? t("cab.echeances.jplus", { days: -d }) : t("cab.echeances.jmoins", { days: d });
  };
  const somme = (valeur: string, devise: string) => `${montant(valeur, locale)} ${devise}`;

  const s = synthese.data;
  const devise = s?.devise || org.currency;
  const kpis = [
    {
      key: "facture",
      label: t("cab.hono.kpi.facture"),
      value: s ? montant(s.factureHt, locale) : "—",
      context: s
        ? [
            t("cab.hono.kpi.facture.ctx", { count: s.nbFactures, devise }),
            ...(s.nbAvoirs > 0 ? [t("cab.hono.kpi.avoirs", { count: s.nbAvoirs })] : []),
          ].join(" · ")
        : "",
      tone: "",
    },
    {
      key: "encaisse",
      label: t("cab.hono.kpi.encaisse"),
      value: s ? montant(s.encaisse, locale) : "—",
      context: s
        ? [
            t("cab.hono.kpi.encaisse.ctx", { count: s.nbEncaissements, devise }),
            ...(estNul(s.retenu)
              ? []
              : [t("cab.hono.kpi.retenu", { montant: montant(s.retenu, locale) })]),
          ].join(" · ")
        : "",
      tone: "text-signal-ok",
    },
    {
      key: "reste",
      label: t("cab.hono.kpi.reste"),
      value: s ? montant(s.resteDu, locale) : "—",
      context: s ? t("cab.hono.kpi.reste.ctx", { count: s.nbOuvertes, devise }) : "",
      tone: "text-etat-warn",
    },
    {
      key: "retard",
      label: t("cab.hono.kpi.retard"),
      value: s ? montant(s.enRetard, locale) : "—",
      context: s ? t("cab.hono.kpi.retard.ctx", { count: s.nbRetard, devise }) : "",
      tone: s && s.nbRetard > 0 ? "text-signal-stop" : "",
    },
  ];

  return (
    <div className="space-y-8">
      {/* ---- le mois */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[17px] font-semibold">{t("cab.hono.title")}</h2>
          <p className="mt-1 max-w-[70ch] text-[12.5px] text-muted-foreground">
            {t("cab.hono.lede")}
          </p>
        </div>
        <label className="flex items-center gap-2">
          <span className="text-[9px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            {t("cab.dos.mois")}
          </span>
          <input
            type="month"
            value={mois}
            onChange={(e) => e.target.value && setMois(e.target.value)}
            aria-label={t("cab.dos.mois")}
            className={cn(CHAMP, "num")}
          />
        </label>
      </div>

      {/* ---- les chiffres du mois */}
      <div className="grid gap-px border border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
        {kpis.map((k) => (
          <div key={k.key} className="bg-card px-4 py-4">
            <p className="text-[9.5px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
              {k.label}
            </p>
            <p
              className={cn("num mt-3 text-[26px] font-medium leading-none tracking-tight", k.tone)}
            >
              {k.value}
            </p>
            <p className="mt-2 text-[11px] text-muted-foreground">{k.context}</p>
          </div>
        ))}
      </div>
      {s ? (
        <p className="num -mt-4 text-[11px] text-muted-foreground">
          {s.tauxEncaissement === null
            ? t(s.nbFactures > 0 ? "cab.hono.taux.annulees" : "cab.hono.taux.aucun", {
                mois: moisLong(mois),
              })
            : t("cab.hono.taux", {
                mois: moisLong(mois),
                taux: new Intl.NumberFormat(langueDesNombres(locale), {
                  style: "percent",
                  maximumFractionDigits: 1,
                }).format(Number(s.tauxEncaissement)),
              })}
          {s.nbARendre > 0 ? (
            <span className="block text-signal-stop">
              {t("cab.hono.aRendre.mois", {
                count: s.nbARendre,
                montant: somme(s.aRendre, devise),
              })}
            </span>
          ) : null}
        </p>
      ) : null}

      {/* ---- les onglets, quand la page ne les porte pas */}
      <nav
        aria-label={t("cab.hono.title")}
        hidden={vue !== undefined}
        className="flex flex-wrap gap-1 border-b border-border"
      >
        {ONGLETS.map((o) => (
          <button
            key={o.id}
            type="button"
            onClick={() => setOnglet(o.id)}
            aria-current={onglet === o.id ? "page" : undefined}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.14em]",
              onglet === o.id
                ? "border-foreground text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t(o.cle)}
          </button>
        ))}
      </nav>

      {onglet === "facturation" ? (
        <Facturation
          mois={mois}
          today={today}
          dateLongue={dateLongue}
          compteADate={compteADate}
          somme={somme}
          moisLong={moisLong}
        />
      ) : (
        <Tresorerie
          mois={mois}
          today={today}
          dateLongue={dateLongue}
          compteADate={compteADate}
          somme={somme}
          moisLong={moisLong}
        />
      )}
    </div>
  );
}

interface Outils {
  mois: string;
  today: string;
  dateLongue: (iso: string) => string;
  compteADate: (iso: string) => string;
  somme: (valeur: string, devise: string) => string;
  moisLong: (ym: string) => string;
}

/* ------------------------------------------------------------ facturation */
function Facturation({ mois, today, dateLongue, compteADate, somme, moisLong }: Outils) {
  const { t } = useI18n();
  const { org } = useCabinet();
  const droits = useMonAcces(org.id).data?.droits ?? [];
  const [filtre, setFiltre] = useState<string>("");
  const [nouvelle, setNouvelle] = useState(false);

  const factures = useQuery({
    queryKey: ["cab-hono-factures", org.id, mois],
    queryFn: () => office().honoraires.factures(org.id, { mois }),
  });
  const rows = useMemo(() => factures.data ?? [], [factures.data]);
  const comptes = useMemo(() => {
    const c: Record<string, number> = { "": rows.length };
    for (const f of rows) c[f.statut] = (c[f.statut] ?? 0) + 1;
    return c;
  }, [rows]);
  const visibles = filtre ? rows.filter((f) => f.statut === filtre) : rows;

  return (
    <section className="space-y-3">
      <SectionTitle
        action={
          droits.includes("honoraires.facturer") ? (
            <button type="button" onClick={() => setNouvelle((v) => !v)} className={BOUTON_ENCRE}>
              {nouvelle ? t("common.cancel") : t("cab.hono.nouvelle")}
            </button>
          ) : null
        }
      >
        {t("cab.hono.factures.titre", { mois: moisLong(mois) })}
      </SectionTitle>

      {nouvelle ? <NouvelleFacture mois={mois} onCree={() => setNouvelle(false)} /> : null}

      <div className="flex flex-wrap items-center gap-1.5">
        {["", "brouillon", "emise", "payee", "annulee"].map((k) => (
          <Chip key={k} active={filtre === k} onClick={() => setFiltre(k)}>
            {k ? t(STATUTS[k]!) : t("cab.hono.filtre.toutes")}
            <span className="num ms-1.5">{comptes[k] ?? 0}</span>
          </Chip>
        ))}
      </div>

      {factures.isPending ? (
        <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
      ) : visibles.length === 0 ? (
        <EmptyState>{t("cab.hono.factures.vide")}</EmptyState>
      ) : (
        <TableFactures
          rows={visibles}
          today={today}
          dateLongue={dateLongue}
          compteADate={compteADate}
          somme={somme}
        />
      )}
    </section>
  );
}

function TableFactures({
  rows,
  today,
  dateLongue,
  compteADate,
  somme,
}: {
  rows: FactureHonoraires[];
  today: string;
  dateLongue: (iso: string) => string;
  compteADate: (iso: string) => string;
  somme: (valeur: string, devise: string) => string;
}) {
  const { t } = useI18n();
  return (
    <div className="overflow-x-auto border border-border bg-card">
      <table className="min-w-full border-collapse text-[12.5px]">
        <caption className="sr-only">{t("cab.hono.factures.caption")}</caption>
        <thead>
          <tr className="border-b border-foreground">
            {[
              t("cab.hono.col.facture"),
              t("cab.hono.col.periode"),
              t("cab.hono.col.ttc"),
              t("cab.hono.col.echeance"),
              t("cab.hono.col.etat"),
            ].map((h, i) => (
              <th
                key={h}
                scope="col"
                className={cn(
                  "px-3 py-2 text-[9.5px] font-semibold uppercase tracking-[0.16em] text-muted-foreground",
                  i === 2 || i === 3 ? "text-end" : "text-start",
                )}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((f) => (
            <tr key={f.id} className="border-b border-border hover:bg-secondary/60">
              <td className="whitespace-nowrap px-3 py-2">
                <Link
                  to="/cabinet/facture/$factureId"
                  params={{ factureId: f.id }}
                  className="block"
                >
                  <span className="num block text-[12.5px] text-signal-info underline underline-offset-2">
                    {f.numero ?? t("cab.hono.statut.brouillon")}
                  </span>
                  <span className="mt-0.5 block text-[13px] font-medium">{f.clientName}</span>
                </Link>
              </td>
              <td className="px-3 py-2">
                <span className="num block text-[11px] text-muted-foreground">
                  {dateLongue(f.periodeDu)} <Fleche /> {dateLongue(f.periodeAu)}
                </span>
                {f.avoirDe ? (
                  <span className="mt-0.5 block text-[10.5px] text-muted-foreground">
                    {t("cab.hono.avoir.de")}
                  </span>
                ) : null}
              </td>
              <td
                className={cn(
                  "num whitespace-nowrap px-3 py-2 text-end text-[13px]",
                  f.statut === "payee" || f.statut === "annulee" ? "text-muted-foreground" : "",
                )}
              >
                {somme(f.totalTtc, f.devise)}
              </td>
              <td className="whitespace-nowrap px-3 py-2 text-end">
                {f.echeanceLe ? (
                  <>
                    <span className="num block text-[12px]">{dateLongue(f.echeanceLe)}</span>
                    {f.statut === "emise" && !f.avoirDe ? (
                      <span
                        className={cn(
                          "mt-0.5 block text-[10px] font-semibold tracking-[0.06em]",
                          enRetard(f, today) ? "text-signal-stop" : "text-muted-foreground",
                        )}
                      >
                        {compteADate(f.echeanceLe)}
                      </span>
                    ) : null}
                  </>
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </td>
              <td className="whitespace-nowrap px-3 py-2">
                <span className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden
                    className={cn("inline-block h-[7px] w-[7px]", tonDuStatut(f, today))}
                  />
                  <span className="text-[10px] font-semibold uppercase tracking-[0.1em]">
                    {enRetard(f, today)
                      ? t("cab.hono.statut.retard")
                      : t(STATUTS[f.statut] ?? "cab.hono.statut.brouillon")}
                    {f.statut === "payee" && f.certificatAttendu
                      ? ` · ${t("cab.hono.certificat.attendu")}`
                      : ""}
                  </span>
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Un brouillon : le client, la période, le taux du pack, les lignes — rien n'est calculé ici. */
function NouvelleFacture({ mois, onCree }: { mois: string; onCree: () => void }) {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const today = jourLocal(new Date());

  // Seul un mandat actif se facture : la base refuse les autres, autant ne pas les proposer.
  const clients = useQuery({
    queryKey: ["cab-clients", org.id],
    queryFn: () => office().supervision.listClients(org.id),
    select: (liste) => liste.filter((c) => c.engagementStatus === "actif"),
  });
  const mandats = useQuery({
    queryKey: ["cab-hono-mandats", org.id],
    queryFn: () => office().honoraires.mandats(org.id),
  });
  const pack = useQuery({
    queryKey: ["ref-pack", org.jurisdiction],
    queryFn: () => office().referential.activePack(org.jurisdiction),
  });
  const taux = useQuery({
    queryKey: ["ref-taux", pack.data?.id, org.jurisdiction],
    queryFn: () => office().referential.taxRates(pack.data!.id, org.jurisdiction, locale),
    enabled: Boolean(pack.data),
  });
  const tauxEnVigueur = (taux.data ?? []).filter(
    (r) => r.validFrom <= today && (!r.validTo || r.validTo >= today),
  );

  const [client, setClient] = useState("");
  const [du, setDu] = useState(`${mois}-01`);
  const [au, setAu] = useState(finDuMois(mois));
  const [code, setCode] = useState("");
  const [lignes, setLignes] = useState<LigneHonorairesSaisie[]>([]);
  const [erreur, setErreur] = useState<string | null>(null);
  // Ce que la personne a saisi, pas ce que le mandat ou le mois ont proposé.
  const [saisie, setSaisie] = useState(false);

  useEffect(() => {
    if (!code && tauxEnVigueur.length > 0) setCode(tauxEnVigueur[0]!.code);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taux.data]);

  // Le mandat du client propose sa ligne de forfait ; l'expert la garde ou non.
  const mandat = (mandats.data ?? []).find((m) => m.clientTenantId === client) ?? null;
  useEffect(() => {
    if (mandat?.forfait) {
      setLignes([
        {
          libelle:
            mandat.couverture.length > 0
              ? t("cab.hono.ligne.forfait.couvre", { couverture: mandat.couverture.join(" · ") })
              : t("cab.hono.ligne.forfait"),
          quantite: "1",
          prixUnitaire: mandat.forfait,
        },
      ]);
    } else {
      setLignes([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, mandats.data]);

  const creer = useGesteUnique({
    mutationFn: () =>
      office().honoraires.creerBrouillon({
        cabinetTenantId: org.id,
        clientTenantId: client,
        periodeDu: du,
        periodeAu: au,
        tauxTvaCode: code,
        lignes,
      }),
    onSuccess: ({ id }) => {
      void qc.invalidateQueries({ queryKey: ["cab-hono-factures"] });
      void qc.invalidateQueries({ queryKey: ["cab-hono-synthese"] });
      onCree();
      void navigate({
        to: "/cabinet/facture/$factureId",
        params: { factureId: id },
        ignoreBlocker: true,
      });
    },
    onError: (e) => setErreur(texteDeLErreur(e, "components/malica/honoraires", t("common.error"))),
  });

  const modifierLigne = (i: number, patch: Partial<LigneHonorairesSaisie>) =>
    setLignes((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setErreur(null);
        creer.mutate();
      }}
      onChange={() => setSaisie(true)}
      className="space-y-4 border border-foreground bg-card p-4"
    >
      <SaisieNonEnregistree saisie={saisie} />
      <p className="text-[9.5px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
        {t("cab.hono.nouvelle.titre")}
      </p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block">
          <span className={ETIQUETTE}>{t("cab.queue.client")}</span>
          <select
            value={client}
            onChange={(e) => setClient(e.target.value)}
            required
            className={cn(CHAMP, "mt-1.5 w-full")}
          >
            <option value="">—</option>
            {(clients.data ?? []).map((c) => (
              <option key={c.tenantId} value={c.tenantId}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={ETIQUETTE}>{t("cab.hono.periode.du")}</span>
          <input
            type="date"
            value={du}
            onChange={(e) => setDu(e.target.value)}
            required
            className={cn(CHAMP, "num mt-1.5 w-full")}
          />
        </label>
        <label className="block">
          <span className={ETIQUETTE}>{t("cab.hono.periode.au")}</span>
          <input
            type="date"
            value={au}
            onChange={(e) => setAu(e.target.value)}
            required
            className={cn(CHAMP, "num mt-1.5 w-full")}
          />
        </label>
        <label className="block">
          <span className={ETIQUETTE}>{t("cab.hono.tva")}</span>
          <select
            value={code}
            onChange={(e) => setCode(e.target.value)}
            required
            className={cn(CHAMP, "mt-1.5 w-full")}
          >
            {tauxEnVigueur.map((r) => (
              <option key={r.code} value={r.code}>
                {r.label}
              </option>
            ))}
          </select>
          {pack.isFetched && !pack.data ? (
            <span className="mt-1 block text-[11px] text-signal-stop">
              {t("cab.settings.packActif.absent")}
            </span>
          ) : null}
        </label>
      </div>

      <LignesEditables
        lignes={lignes}
        onChange={modifierLigne}
        onSet={(ls) => {
          setLignes(ls);
          setSaisie(true);
        }}
        devise={org.currency}
      />

      {mandat ? (
        <p className="text-[11.5px] text-muted-foreground">
          {t("cab.hono.nouvelle.mandat", {
            mode: t(MODES[mandat.mode]?.cle ?? "cab.hono.mode.forfait"),
            frequence: t(FREQUENCES[mandat.frequence] ?? "cab.hono.freq.mensuelle"),
            delai: mandat.delaiPaiementJours,
          })}
        </p>
      ) : client ? (
        <p className="text-[11.5px] text-etat-warn">{t("cab.hono.nouvelle.sansMandat")}</p>
      ) : null}

      {erreur ? <p className="text-[12px] text-signal-stop">{erreur}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={!client || !code || creer.isPending}
          className={BOUTON_ENCRE}
        >
          {t("cab.hono.nouvelle.creer")}
        </button>
        <span className="self-center text-[11px] text-muted-foreground">
          {t("cab.hono.nouvelle.note")}
        </span>
      </div>
    </form>
  );
}

const ETIQUETTE =
  "block text-[9.5px] font-semibold uppercase tracking-[0.16em] text-muted-foreground";

/* ------------------------------------------------------------ trésorerie */
function Tresorerie({ mois, today, dateLongue, compteADate, somme, moisLong }: Outils) {
  const { t } = useI18n();
  const { org } = useCabinet();
  const emises = useQuery({
    queryKey: ["cab-hono-factures", org.id, "emise"],
    queryFn: () => office().honoraires.factures(org.id, { statut: "emise" }),
  });
  const encaissements = useQuery({
    queryKey: ["cab-hono-encaissements", org.id, mois],
    queryFn: () => office().honoraires.encaissements(org.id, mois),
  });
  const ouvertes = (emises.data ?? []).filter((f) => !f.avoirDe);
  const retards = ouvertes.filter((f) => f.echeanceLe !== null && f.echeanceLe < today);
  const aEchoir = ouvertes.filter((f) => f.echeanceLe === null || f.echeanceLe >= today);

  // Une fonction de rendu, pas un composant : définie dans le rendu, elle
  // serait remontée à chaque passage.
  const liste = (titre: string, rows: FactureHonoraires[], vide: string) => (
    <section className="space-y-3">
      <SectionTitle
        action={<span className="num text-[10.5px] text-muted-foreground">{rows.length}</span>}
      >
        {titre}
      </SectionTitle>
      {emises.isPending ? (
        <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
      ) : rows.length === 0 ? (
        <EmptyState>{vide}</EmptyState>
      ) : (
        <div className="overflow-x-auto border border-border bg-card">
          <table className="min-w-full border-collapse text-[12.5px]">
            <thead>
              <tr className="border-b border-foreground">
                {[
                  t("cab.hono.col.facture"),
                  t("cab.hono.col.ttc"),
                  t("cab.hono.col.encaisse"),
                  t("cab.hono.col.reste"),
                  t("cab.hono.col.echeance"),
                ].map((h, i) => (
                  <th
                    key={h}
                    scope="col"
                    className={cn(
                      "px-3 py-2 text-[9.5px] font-semibold uppercase tracking-[0.16em] text-muted-foreground",
                      i === 0 ? "text-start" : "text-end",
                    )}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((f) => (
                <tr key={f.id} className="border-b border-border hover:bg-secondary/60">
                  <td className="whitespace-nowrap px-3 py-2">
                    <Link
                      to="/cabinet/facture/$factureId"
                      params={{ factureId: f.id }}
                      className="block"
                    >
                      <span className="num block text-[12.5px] text-signal-info underline underline-offset-2">
                        {f.numero}
                      </span>
                      <span className="mt-0.5 block text-[13px] font-medium">{f.clientName}</span>
                    </Link>
                  </td>
                  <td className="num whitespace-nowrap px-3 py-2 text-end">
                    {somme(f.totalTtc, f.devise)}
                  </td>
                  <td className="num whitespace-nowrap px-3 py-2 text-end text-signal-ok">
                    {somme(f.encaisse, f.devise)}
                  </td>
                  <td className="num whitespace-nowrap px-3 py-2 text-end font-medium">
                    {somme(f.reste, f.devise)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-end">
                    {f.echeanceLe ? (
                      <>
                        <span className="num block text-[12px]">{dateLongue(f.echeanceLe)}</span>
                        <span
                          className={cn(
                            "mt-0.5 block text-[10px] font-semibold tracking-[0.06em]",
                            f.echeanceLe < today ? "text-signal-stop" : "text-muted-foreground",
                          )}
                        >
                          {compteADate(f.echeanceLe)}
                        </span>
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );

  return (
    <div className="space-y-8">
      {liste(t("cab.hono.retards.titre"), retards, t("cab.hono.retards.vide"))}
      {liste(t("cab.hono.aEchoir.titre"), aEchoir, t("cab.hono.aEchoir.vide"))}

      <section className="space-y-3">
        <SectionTitle
          action={
            <span className="num text-[10.5px] text-muted-foreground">
              {(encaissements.data ?? []).length}
            </span>
          }
        >
          {t("cab.hono.encaissements.titre", { mois: moisLong(mois) })}
        </SectionTitle>
        {encaissements.isPending ? (
          <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
        ) : (encaissements.data ?? []).length === 0 ? (
          <EmptyState>{t("cab.hono.encaissements.vide")}</EmptyState>
        ) : (
          <div className="overflow-x-auto border border-border bg-card">
            <table className="min-w-full border-collapse text-[12.5px]">
              <thead>
                <tr className="border-b border-foreground">
                  {[
                    t("cab.hono.col.date"),
                    t("cab.hono.col.facture"),
                    t("cab.hono.col.moyen"),
                    t("cab.hono.col.montant"),
                  ].map((h, i) => (
                    <th
                      key={h}
                      scope="col"
                      className={cn(
                        "px-3 py-2 text-[9.5px] font-semibold uppercase tracking-[0.16em] text-muted-foreground",
                        i === 3 ? "text-end" : "text-start",
                      )}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(encaissements.data ?? []).map((e) => (
                  <tr key={e.id} className="border-b border-border">
                    <td className="num whitespace-nowrap px-3 py-2">{dateLongue(e.encaisseLe)}</td>
                    <td className="whitespace-nowrap px-3 py-2">
                      <Link
                        to="/cabinet/facture/$factureId"
                        params={{ factureId: e.factureId }}
                        className="hover:underline"
                      >
                        <span className="num text-signal-info">{e.numero}</span> · {e.clientName}
                      </Link>
                    </td>
                    <td className="px-3 py-2">
                      {t(MOYENS[e.moyen] ?? "cab.hono.moyen.autre")}
                      {e.reference ? (
                        <span className="num ms-2 text-[11px] text-muted-foreground">
                          {e.reference}
                        </span>
                      ) : null}
                    </td>
                    <td className="num whitespace-nowrap px-3 py-2 text-end text-signal-ok">
                      {somme(e.montant, org.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

/* ------------------------------------------------------------ mandats */
/**
 * Le mandat d'un client, dans l'onglet « Mandat et honoraires » de sa fiche :
 * le même formulaire, pour ce client seul.
 */
export function MandatDuClient({
  clientTenantId,
  clientName,
}: {
  clientTenantId: string;
  clientName: string;
}) {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const today = jourLocal(new Date());
  // L'instant du dernier enregistrement vit ici, pas dans le formulaire :
  // enregistrer ouvre un mandat NOUVEAU, le formulaire renaît sur lui (sa clé),
  // et le retour mourait avec l'ancien (recette du 11 novembre 2026). Le bouton
  // du formulaire renaissant rejoue la coche depuis cet instant.
  const [faitLe, setFaitLe] = useState(0);
  const mandats = useQuery({
    queryKey: ["cab-hono-mandats", org.id],
    queryFn: () => office().honoraires.mandats(org.id),
  });
  const dateLongue = (iso: string) =>
    new Intl.DateTimeFormat(langueDesNombres(locale), {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${iso}T00:00:00Z`));
  const compteADate = (iso: string) => {
    const d = Math.round(
      (new Date(`${iso}T00:00:00Z`).getTime() - new Date(`${today}T00:00:00Z`).getTime()) / JOUR_MS,
    );
    if (d === 0) return t("cab.echeances.jour");
    return d < 0 ? t("cab.echeances.jplus", { days: -d }) : t("cab.echeances.jmoins", { days: d });
  };
  const somme = (valeur: string, devise: string) => `${montant(valeur, locale)} ${devise}`;
  if (mandats.isPending)
    return <p className="text-sm text-muted-foreground">{t("common.loading")}</p>;
  if (mandats.isError)
    return <LectureEnEchec lectures={[mandats]} ou="components/malica/honoraires" />;
  const mandat = (mandats.data ?? []).find((m) => m.clientTenantId === clientTenantId) ?? null;
  return (
    <FormulaireMandat
      key={`${clientTenantId}-${mandat?.id ?? "aucun"}`}
      clientTenantId={clientTenantId}
      clientName={clientName}
      mandat={mandat}
      dateLongue={dateLongue}
      compteADate={compteADate}
      somme={somme}
      dansLaFiche
      faitLe={faitLe}
      setFaitLe={setFaitLe}
    />
  );
}

function FormulaireMandat({
  clientTenantId,
  clientName,
  mandat,
  dateLongue,
  compteADate,
  somme,
  dansLaFiche = false,
  faitLe,
  setFaitLe,
}: {
  /** L'instant du dernier enregistrement (0 sinon), tenu au-dessus du formulaire, qui renaît. */
  faitLe: number;
  setFaitLe: (v: number) => void;
  clientTenantId: string;
  clientName: string;
  mandat: MandatHonoraires | null;
  /** Dans la fiche du client, son nom est déjà en tête. */
  dansLaFiche?: boolean;
  dateLongue: (iso: string) => string;
  compteADate: (iso: string) => string;
  somme: (valeur: string, devise: string) => string;
}) {
  const { t } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();
  const [mode, setMode] = useState(mandat?.mode ?? "forfait");
  const [frequence, setFrequence] = useState(mandat?.frequence ?? "mensuelle");
  const [jour, setJour] = useState(String(mandat?.jourFacturation ?? 1));
  const [forfait, setForfait] = useState(mandat?.forfait ?? "");
  const [tauxHoraire, setTauxHoraire] = useState(mandat?.tauxHoraire ?? "");
  const [delai, setDelai] = useState(mandat ? String(mandat.delaiPaiementJours) : "");
  const [couverture, setCouverture] = useState<string[]>(mandat?.couverture ?? []);
  const [nouvelle, setNouvelle] = useState("");
  // Une prestation tapée compte, même sans « + » : enregistrer la garde.
  const tapee = nouvelle.trim();
  const couvertureSaisie =
    tapee && !couverture.includes(tapee) ? [...couverture, tapee] : couverture;
  const [confirmer, setConfirmer] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  const rafraichir = () => {
    void qc.invalidateQueries({ queryKey: ["cab-hono-mandats"] });
  };
  const definir = useGesteUnique({
    mutationFn: () =>
      office().honoraires.definirMandat({
        cabinetTenantId: org.id,
        clientTenantId,
        mode,
        frequence,
        jourFacturation: Number(jour),
        forfait: mode === "temps" ? null : forfait || null,
        tauxHoraire: mode === "forfait" ? null : tauxHoraire || null,
        delaiPaiementJours: Number(delai),
        // La couverture dit ce que le forfait couvre : sans forfait, elle ne dit rien.
        couverture: mode === "temps" ? [] : couvertureSaisie,
      }),
    onSuccess: () => {
      setFaitLe(Date.now());
      rafraichir();
    },
    onError: (e) => setErreur(texteDeLErreur(e, "components/malica/honoraires", t("common.error"))),
  });
  const clore = useGesteUnique({
    mutationFn: () => office().honoraires.cloreMandat(mandat!.id),
    onSuccess: () => {
      // Le formulaire renaît sans mandat : la coche d'un enregistrement passé ne s'y rejoue pas.
      setFaitLe(0);
      setConfirmer(false);
      rafraichir();
    },
    onError: (e) => setErreur(texteDeLErreur(e, "components/malica/honoraires", t("common.error"))),
  });

  // Un mandat ne se corrige pas : réenregistrer le même clôt l'un pour rouvrir son double.
  const inchange =
    mandat !== null &&
    mode === mandat.mode &&
    frequence === mandat.frequence &&
    jour === String(mandat.jourFacturation) &&
    forfait === (mandat.forfait ?? "") &&
    tauxHoraire === (mandat.tauxHoraire ?? "") &&
    delai === String(mandat.delaiPaiementJours) &&
    couvertureSaisie.join("\n") === mandat.couverture.join("\n");
  const avecForfait = mode === "forfait" || mode === "mixte";
  const avecTaux = mode === "temps" || mode === "mixte";
  const ajouterCouverture = () => {
    setCouverture(couvertureSaisie);
    setNouvelle("");
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setErreur(null);
        setFaitLe(0);
        if (!inchange) definir.mutate();
      }}
      className="min-w-0 space-y-4"
    >
      <div className="border border-foreground bg-card">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border p-4">
          <div className="min-w-0">
            {dansLaFiche ? null : (
              <h2 className="text-[21px] font-semibold leading-tight tracking-[-0.02em]">
                {clientName}
              </h2>
            )}
            <p className="num mt-1.5 text-[11px] text-muted-foreground">
              {mandat
                ? t("cab.hono.mandat.depuis", { date: dateLongue(mandat.validFrom) })
                : t("cab.hono.mandat.aucun.lede")}
              {mandat?.prochaine
                ? ` · ${t("cab.hono.mandat.prochaine", { date: dateLongue(mandat.prochaine) })} (${compteADate(mandat.prochaine)})`
                : ""}
            </p>
          </div>
          {mandat ? (
            <button
              type="button"
              onClick={() => setConfirmer(true)}
              className="border border-border bg-card px-3 py-2 text-[9.5px] font-semibold uppercase tracking-[0.12em] text-muted-foreground hover:border-signal-stop hover:text-signal-stop"
            >
              {t("cab.hono.mandat.resilier")}
            </button>
          ) : null}
        </div>

        {confirmer && mandat ? (
          <ConfirmationDuGeste
            titre={t("cab.hono.mandat.resilier")}
            confirmer={t("cab.hono.mandat.resilier.confirmer", { client: clientName })}
            renoncer={t("cab.hono.mandat.garder")}
            enCours={clore.isPending}
            onConfirmer={() => clore.mutate()}
            onRenoncer={() => setConfirmer(false)}
          >
            <p>{t("cab.hono.mandat.resilier.lede")}</p>
          </ConfirmationDuGeste>
        ) : null}

        <div className="p-4">
          <p className="text-[9.5px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
            {t("cab.hono.mode")}
          </p>
          <div className="mt-3 grid gap-px border border-border bg-border sm:grid-cols-3">
            {Object.entries(MODES).map(([code, m]) => {
              const on = mode === code;
              return (
                <button
                  key={code}
                  type="button"
                  onClick={() => setMode(code)}
                  aria-pressed={on}
                  className={cn(
                    "p-4 text-start",
                    on ? "bg-foreground text-background" : "bg-card hover:bg-secondary/60",
                  )}
                >
                  <span className="flex items-center gap-2">
                    <span
                      aria-hidden
                      className={cn(
                        "h-[11px] w-[11px] border",
                        on ? "border-background bg-background" : "border-border bg-card",
                      )}
                    />
                    <span className="text-[11px] font-semibold uppercase tracking-[0.12em]">
                      {t(m.cle)}
                    </span>
                  </span>
                  <span
                    className={cn(
                      "mt-2 block text-[11.5px] leading-[1.55]",
                      on ? "text-background/80" : "text-muted-foreground",
                    )}
                  >
                    {t(m.hint)}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <label className="block">
              <span className={ETIQUETTE}>{t("cab.hono.frequence")}</span>
              <select
                value={frequence}
                onChange={(e) => setFrequence(e.target.value)}
                className={cn(CHAMP, "mt-1.5 w-full")}
              >
                {Object.entries(FREQUENCES).map(([code, cle]) => (
                  <option key={code} value={code}>
                    {t(cle)}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className={ETIQUETTE}>{t("cab.hono.jour")}</span>
              <select
                value={jour}
                onChange={(e) => setJour(e.target.value)}
                className={cn(CHAMP, "num mt-1.5 w-full")}
              >
                {Array.from({ length: 28 }, (_, i) => String(i + 1)).map((j) => (
                  <option key={j} value={j}>
                    {t("cab.hono.jour.le", { jour: j })}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className={ETIQUETTE}>{t("cab.hono.delai")}</span>
              <span className="mt-1.5 flex items-center gap-1.5">
                <input
                  type="number"
                  min={0}
                  max={365}
                  step={1}
                  required
                  value={delai}
                  onChange={(e) => setDelai(e.target.value)}
                  aria-label={t("cab.hono.delai")}
                  className={cn(CHAMP_NUM, "w-[90px]")}
                />
                <span className="text-[11px] text-muted-foreground">
                  {t("cab.hono.delai.jours")}
                </span>
              </span>
            </label>
          </div>
        </div>
      </div>

      {avecForfait || avecTaux ? (
        <div className="border border-border bg-card p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h3 className="text-[12.5px] font-semibold uppercase tracking-[0.16em]">
              {avecForfait ? t("cab.hono.forfait.titre") : t("cab.hono.temps.titre")}
            </h3>
            <span className="text-[11px] text-muted-foreground">
              {avecForfait ? t("cab.hono.forfait.lede") : t("cab.hono.temps.lede")}
            </span>
          </div>
          <div className="mt-4 flex flex-wrap items-start gap-5">
            {avecForfait ? (
              <label className="block">
                <span className={ETIQUETTE}>{t("cab.hono.forfait.montant")}</span>
                <span className="mt-2 flex items-baseline gap-2">
                  <input
                    type="number"
                    min={0}
                    step="0.001"
                    required
                    value={forfait}
                    onChange={(e) => setForfait(e.target.value)}
                    aria-label={t("cab.hono.forfait.montant")}
                    className={cn(CHAMP_NUM, "w-[190px] text-[20px]")}
                  />
                  <span className="num text-[12px] text-muted-foreground">{org.currency}</span>
                </span>
              </label>
            ) : null}
            {avecTaux ? (
              <label className="block">
                <span className={ETIQUETTE}>{t("cab.hono.temps.taux")}</span>
                <span className="mt-2 flex items-baseline gap-2">
                  <input
                    type="number"
                    min={0}
                    step="0.001"
                    required
                    value={tauxHoraire}
                    onChange={(e) => setTauxHoraire(e.target.value)}
                    aria-label={t("cab.hono.temps.taux")}
                    className={cn(CHAMP_NUM, "w-[190px] text-[20px]")}
                  />
                  <span className="num text-[12px] text-muted-foreground">
                    {t("cab.hono.temps.unite", { montant: org.currency })}
                  </span>
                </span>
              </label>
            ) : null}
            {avecForfait ? (
              <div className="min-w-0 flex-1 border-s border-border ps-5">
                <p className={ETIQUETTE}>{t("cab.hono.couverture")}</p>
                <ul className="mt-2 flex flex-wrap gap-1.5">
                  {couverture.map((c) => (
                    <li key={c}>
                      <button
                        type="button"
                        onClick={() => setCouverture(couverture.filter((x) => x !== c))}
                        title={t("cab.hono.ligne.retirer")}
                        className="inline-flex items-center gap-2 border border-foreground bg-foreground px-2.5 py-1.5 text-[11.5px] text-background"
                      >
                        <span aria-hidden className="h-2 w-2 bg-marigold" />
                        {c}
                        <span aria-hidden>×</span>
                      </button>
                    </li>
                  ))}
                  <li className="flex items-center gap-1">
                    <input
                      value={nouvelle}
                      onChange={(e) => setNouvelle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          ajouterCouverture();
                        }
                      }}
                      placeholder={t("cab.hono.couverture.ajouter")}
                      aria-label={t("cab.hono.couverture")}
                      className={cn(CHAMP, "w-[200px]")}
                    />
                    <button
                      type="button"
                      onClick={ajouterCouverture}
                      aria-label={t("cab.hono.couverture.ajouter")}
                      className={BOUTON_PIERRE}
                    >
                      +
                    </button>
                  </li>
                </ul>
                <p className="mt-2 text-[11px] leading-[1.55] text-muted-foreground">
                  {t("cab.hono.couverture.note")}
                </p>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="border border-foreground bg-foreground p-4 text-background">
        <p className="text-[9.5px] font-semibold uppercase tracking-[0.2em] text-background">
          {t("cab.hono.mandat.resume.titre", { client: clientName })}
        </p>
        <p className="mt-2 max-w-[60ch] text-[13px] leading-[1.65] text-background/80">
          {avecForfait && forfait
            ? t("cab.hono.mandat.resume.forfait", {
                montant: somme(forfait, org.currency),
                frequence: t(FREQUENCES[frequence] ?? "cab.hono.freq.mensuelle"),
                jour,
              })
            : ""}{" "}
          {avecTaux && tauxHoraire
            ? t("cab.hono.mandat.resume.temps", { montant: somme(tauxHoraire, org.currency) })
            : ""}{" "}
          {delai ? t("cab.hono.mandat.resume.delai", { count: Number(delai) }) : ""}
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-background/20 pt-4">
          <BoutonDEnregistrement
            libelle={t("cab.hono.mandat.enregistrer")}
            fait={t("cab.hono.mandat.enregistre")}
            enCours={definir.isPending}
            faitLe={faitLe}
            inchange={inchange}
            classe="border border-background bg-background px-4 py-2 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-foreground hover:bg-background/85 disabled:opacity-40"
          />
          {/* La note reste : ce qu'elle dit (le précédent se clôt, un nouveau s'ouvre,
              daté) est vrai avant comme après, et l'en-tête montre la date du nouveau. */}
          <span className="text-[11px] text-background/80">{t("cab.hono.mandat.note")}</span>
        </div>
      </div>
      {erreur ? (
        <p role="alert" className="text-[12px] text-etat-stop">
          {erreur}
        </p>
      ) : null}
    </form>
  );
}
