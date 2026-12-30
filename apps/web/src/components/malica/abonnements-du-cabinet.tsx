/**
 * Abonnements — la comptabilité revendeur (règles du 20 octobre 2026).
 *
 * ============================================================== POURQUOI
 *
 * Campagne de validation du 21 octobre 2026, ANO-011 : la base et l'API
 * savaient attribuer un abonnement à un client, le lui faire accepter et
 * facturer le cabinet chaque mois — aucun écran ne le permettait.
 *
 * Trois blocs, dans l'ordre où l'expert en a besoin :
 *   1. proposer une offre à un dossier sous mandat, au prix public du jour
 *      (`offresDuCabinet`) — la société accepte ou refuse dans ses réglages ;
 *   2. ce que le cabinet propose ou couvre, et où en est chaque dossier ;
 *   3. ses factures mensuelles, une ligne par société cliente.
 *
 * Proposer est l'affaire de l'expert : la base refuse tout autre rôle, et
 * l'écran ne propose le formulaire qu'à lui. Le paiement des factures se fait
 * depuis la facture (web et PWA seulement), pas d'ici.
 *
 * Déplacé de la route le 2 novembre 2026 : la tour montre le MÊME écran
 * (« Voir comme le cabinet »), sans un second dessin à tenir aligné.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Users } from "lucide-react";

import { Fleche } from "@/components/malica/fleche";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { VirementALEmetteur } from "@/components/malica/virement-a-l-emetteur";
import { useTelechargerLaFacture } from "@/hooks/use-telecharger-la-facture";
import { useMonAcces } from "@/hooks/use-mon-acces";
import {
  EmptyState,
  InkCell,
  InkTable,
  InkTableRow,
  SectionTitle,
} from "@/components/malica/office-ui";
import { useI18n, type MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { isoleEnLtr, jourLocal, montant as montantDuSocle, montantEtDevise } from "@/lib/lisible";
import { ETAT_DE_FACTURE } from "@/lib/paiement";
import { cn } from "@/lib/utils";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import { sommeDecimale } from "@malica/socle/somme-decimale";
import { initialesDe } from "@/lib/initiales";
import { office } from "@/verticals/malica-office/composition";
import type { Organization } from "@malica/socle/ports/repositories";

const OU = "components/malica/abonnements-du-cabinet";

const STATUT: Record<string, MessageKey> = {
  propose: "cab.abo.statut.propose",
  accepte: "cab.abo.statut.accepte",
  actif: "cab.abo.statut.actif",
  suspendu: "cab.abo.statut.suspendu",
  termine: "cab.abo.statut.termine",
};
const TON: Record<string, string> = {
  propose: "text-etat-warn",
  accepte: "text-etat-warn",
  actif: "text-signal-ok",
  suspendu: "text-signal-warn",
  termine: "text-muted-foreground",
};

/**
 * L'écran des abonnements d'un cabinet. Le cabinet le lit chez lui
 * (`/cabinet/abonnements`) ; la tour le lit tel quel, en LECTURE, quand elle
 * « voit comme le cabinet » : mêmes lectures (`acces_du_cabinet` et les
 * factures ouvrent la plateforme), aucun geste — ni proposer, ni payer.
 */
export function AbonnementsDuCabinet({
  cabinet: org,
  lecture = false,
  facturesSeules = false,
}: {
  cabinet: Pick<Organization, "id" | "name" | "currency">;
  /** La page Clients, vue Facturation : seulement les factures Malica. */
  facturesSeules?: boolean;
  /** La tour regarde : aucun geste, et le client mène à sa fiche dans la tour. */
  lecture?: boolean;
}) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();

  const acces = useMonAcces(org.id);
  const clients = useQuery({
    queryKey: ["cab-clients", org.id],
    queryFn: () => office().supervision.listClients(org.id),
  });
  const offres = useQuery({
    queryKey: ["cab-abo-offres"],
    queryFn: () => office().facturation.offresDuCabinet(),
  });
  const attribues = useQuery({
    queryKey: ["cab-abo-attribues", org.id],
    queryFn: () => office().facturation.abonnementsDuCabinet(org.id),
  });
  const factures = useQuery({
    queryKey: ["cab-abo-factures", org.id],
    queryFn: () => office().facturation.facturesDuCabinet(org.id),
  });

  // En lecture, aucun geste : la tour regarde, elle ne propose ni ne paie.
  const expert = !lecture && acces.data?.role === "expert";
  // Le relevé du mois écoulé (D8) : à régler, en ligne ou par virement ; sa facture naît
  // au paiement, et rejoint alors la liste ci-dessous.
  const releves = useQuery({
    queryKey: ["cab-abo-releves", org.id],
    queryFn: () => office().facturation.relevesDuCabinet(org.id),
  });
  // Les rôles qui engagent le cabinet, ceux que `facturation.peut_payer` admet.
  const peutPayer = !lecture && (expert || acces.data?.role === "dirigeant");
  const { telecharger, erreur: erreurDuPdf } = useTelechargerLaFacture();
  const [refusDePaiement, setRefusDePaiement] = useState<string | null>(null);
  const navigate = useNavigate();
  // La facture du cabinet se paie en ligne (23 octobre 2026) : le reste dû, en
  // entier, depuis la page de choix du moyen, qui vérifie aussi le retour.
  const payerFacture = useMutation({
    mutationFn: (factureId: string) => office().facturation.payerFacture(factureId),
    onSuccess: async (p) => {
      await qc.invalidateQueries({ queryKey: ["mes-paiements"] });
      await navigate({ to: "/cabinet/payer/$paiementId", params: { paiementId: p.paiement_id } });
    },
    onError: (e: unknown) => setRefusDePaiement(texteDeLErreur(e, OU, t("common.error"))),
  });
  const actifs = (clients.data ?? []).filter((c) => c.engagementStatus === "actif");
  const [vue, setVue] = useState<"clients" | "factures">("clients");
  const [formulaire, setFormulaire] = useState(false);
  const [recherche, setRecherche] = useState("");
  const [statut, setStatut] = useState<string | null>(null);
  const [client, setClient] = useState("");
  const [offre, setOffre] = useState("");
  const [retour, setRetour] = useState<{ ok: boolean; texte: string } | null>(null);

  const proposer = useMutation({
    mutationFn: () => office().facturation.proposerAbonnement(org.id, client, offre),
    onSuccess: async () => {
      const nom = actifs.find((c) => c.tenantId === client)?.name ?? "";
      setRetour({ ok: true, texte: t("cab.abo.propose.ok", { client: nom }) });
      setClient("");
      await qc.invalidateQueries({ queryKey: ["cab-abo-attribues", org.id] });
    },
    onError: (e: unknown) =>
      setRetour({ ok: false, texte: texteDeLErreur(e, OU, t("common.error")) }),
  });

  const libelleOffre = (code: string) =>
    (offres.data ?? []).find((o) => o.code === code)?.libelle ?? code;
  // Un seul formateur (le Socle) ; l'échelle est celle que la base sert pour la devise.
  const montant = (v: string, devise = org.currency) =>
    montantEtDevise(montantDuSocle(v, locale), devise);
  const date = (iso: string | null) =>
    iso
      ? new Intl.DateTimeFormat(langueDesNombres(locale), {
          day: "numeric",
          month: "short",
          year: "numeric",
        }).format(new Date(`${iso.slice(0, 10)}T12:00:00`))
      : "—";

  const lignes = attribues.data ?? [];
  const couverts = lignes.filter((a) => a.statut === "actif").length;
  const enAttente = lignes.filter((a) => a.statut === "propose").length;
  const derniere =
    (factures.data ?? [])
      .filter((f) => f.origine_numero === null)
      .sort((a, b) => b.periode.localeCompare(a.periode))[0] ?? null;
  const visibles = lignes.filter(
    (a) =>
      (!statut || a.statut === statut) &&
      a.client_nom.toLocaleLowerCase(locale).includes(recherche.toLocaleLowerCase(locale)),
  );

  const aujourdHui = jourLocal(new Date());
  const aRegler = (releves.data?.releves ?? []).filter((r) => r.facture_id === null);
  const banque = releves.data?.banque ?? null;
  // Dans Honoraires, le premier relevé à régler se paie depuis la carte de la facture : un seul bouton.
  const payeDepuisLaCarte = facturesSeules ? (aRegler[0]?.releve_id ?? null) : null;
  /* Ce que la comptabilité doit, puis les factures nées de ses paiements. */
  const sectionFactures = (
    <section className="space-y-3">
      {/* Dans Honoraires, la carte de la facture dit déjà ces lectures-là. */}
      {facturesSeules ? null : (
        <LectureEnEchec lectures={[releves]} ou={OU} surface="comptabilite" />
      )}
      {aRegler.map((r) => {
        const suspendu = r.suspendu_le !== null && r.suspendu_le <= aujourdHui;
        const bloque = r.bloque_le !== null && r.bloque_le <= aujourdHui;
        return (
          <div
            key={r.releve_id}
            className={cn(
              "rounded-md border px-4 py-3",
              suspendu ? "border-signal-stop" : bloque ? "border-signal-warn" : "border-border",
            )}
            data-releve={r.releve_id}
          >
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <p className="min-w-[220px] flex-1 text-sm font-medium">
                {t("cab.releve.ligne", {
                  periode: r.periode.slice(0, 7),
                  montant: montant(r.montant_ttc, r.devise),
                })}
              </p>
              {peutPayer && r.paiement_id && r.releve_id !== payeDepuisLaCarte ? (
                <Link
                  to="/cabinet/payer/$paiementId"
                  params={{ paiementId: r.paiement_id }}
                  className="rounded-md border border-foreground px-3 py-1.5 text-[12.5px] font-medium hover:bg-foreground hover:text-background"
                >
                  {t("cab.releve.payer")}
                </Link>
              ) : null}
            </div>
            <p className="mt-1 text-[12.5px] text-muted-foreground">{t("cab.releve.aide")}</p>
            <VirementALEmetteur
              banque={banque}
              aRegler={r.montant_ttc}
              devise={r.devise}
              resume
              className="mt-1 text-[12.5px] text-muted-foreground"
            />
            {suspendu || bloque || r.bloque_le ? (
              <p
                role={suspendu || bloque ? "alert" : undefined}
                className={cn(
                  "mt-1 text-[12.5px]",
                  suspendu
                    ? "text-signal-stop"
                    : bloque
                      ? "text-signal-warn"
                      : "text-muted-foreground",
                )}
                data-echeance
              >
                {suspendu
                  ? t("cab.releve.suspendu", { date: date(r.suspendu_le) })
                  : bloque
                    ? t("cab.releve.bloque", { date: date(r.suspendu_le) })
                    : t("cab.releve.avant", { date: date(r.bloque_le) })}
              </p>
            ) : null}
            <details className="mt-2">
              <summary className="cursor-pointer text-[12.5px] text-muted-foreground">
                {t("cab.releve.detail", { count: r.lignes.length })}
              </summary>
              <ul className="mt-1 space-y-1">
                {r.lignes.map((l) => (
                  <li key={l.libelle} className="flex justify-between gap-4 text-[12.5px]">
                    <span>{l.libelle}</span>
                    <span className="num">{montant(l.montant_ht, r.devise)}</span>
                  </li>
                ))}
              </ul>
            </details>
          </div>
        );
      })}
      <SectionTitle>{t("cab.abo.factures.titre")}</SectionTitle>
      {(refusDePaiement ?? erreurDuPdf) ? (
        <p role="alert" className="text-[12.5px] text-signal-stop">
          {refusDePaiement ?? erreurDuPdf}
        </p>
      ) : null}
      {factures.isPending ? (
        <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
      ) : factures.isError && !factures.data ? (
        <LectureEnEchec lectures={[factures]} ou={OU} surface="comptabilite" />
      ) : (factures.data ?? []).length === 0 ? (
        <EmptyState>{t("cab.abo.factures.vide")}</EmptyState>
      ) : (
        <InkTable
          caption={t("cab.abo.factures.titre")}
          head={[
            t("cab.abo.fac.numero"),
            t("cab.abo.fac.periode"),
            t("cab.abo.fac.societes"),
            t("cab.abo.fac.ttc"),
            t("cab.abo.fac.echeance"),
            t("cab.abo.fac.statut"),
            t("cab.abo.fac.reste"),
          ]}
        >
          {(factures.data ?? []).map((f) => (
            <InkTableRow key={f.id}>
              <InkCell>
                <span className="num font-medium">{f.numero}</span>
                {f.origine_numero || f.avoirs.length > 0 ? (
                  <span className="block text-[12px] text-muted-foreground">
                    {f.origine_numero
                      ? t("cab.abo.fac.corrige", { numero: isoleEnLtr(f.origine_numero) })
                      : t("pme.reglages.factures.corrigee_par", {
                          numeros: f.avoirs.map(isoleEnLtr).join(", "),
                        })}
                  </span>
                ) : null}
                <button
                  type="button"
                  className="mt-1 block rounded-md border border-border px-2.5 py-1 text-[12px] font-medium disabled:opacity-40"
                  aria-label={t("pme.reglages.factures.telecharger", { numero: f.numero })}
                  disabled={telecharger.isPending}
                  onClick={() => telecharger.mutate({ factureId: f.id })}
                >
                  {t("pme.reglages.factures.pdf")}
                </button>
              </InkCell>
              <InkCell>
                <span className="num">{f.periode.slice(0, 7)}</span>
              </InkCell>
              <InkCell numeric>{f.organisations}</InkCell>
              <InkCell numeric>{montant(f.montant_ttc, f.devise)}</InkCell>
              <InkCell>
                <span className="num">{f.origine_numero ? "—" : date(f.echeance_le)}</span>
              </InkCell>
              <InkCell>
                <span
                  className={cn(
                    "text-[12px]",
                    f.etat === "en_retard" && "text-signal-warn",
                    f.etat === "payee" && "text-signal-ok",
                  )}
                >
                  {t(f.etat ? ETAT_DE_FACTURE[f.etat] : "pme.reglages.factures.etat.avoir")}
                </span>
              </InkCell>
              <InkCell numeric>
                {Number(f.reste_du) > 0 &&
                (f.etat === "a_echoir" || f.etat === "en_retard" || f.etat === "partielle") ? (
                  <span className="inline-flex items-center gap-2">
                    <span className="num">{montant(f.reste_du, f.devise)}</span>
                    {peutPayer ? (
                      <button
                        type="button"
                        className="rounded-md border border-foreground px-2.5 py-1 text-[12px] font-medium hover:bg-foreground hover:text-background disabled:opacity-40"
                        disabled={payerFacture.isPending}
                        onClick={() => payerFacture.mutate(f.id)}
                      >
                        {t("pme.reglages.paiement.payer")}
                      </button>
                    ) : null}
                  </span>
                ) : (
                  <span className="num text-muted-foreground">—</span>
                )}
              </InkCell>
            </InkTableRow>
          ))}
        </InkTable>
      )}
    </section>
  );

  // Honoraires › Facture Malica (maquette 5c) : qui paie chaque abonnement, puis la
  // facture du mois — le relevé à régler s'il existe, sinon la somme des abonnements couverts.
  if (facturesSeules) {
    const facturees = lignes.filter((a) => a.statut !== "termine");
    const prixDe = (code: string) =>
      (offres.data ?? []).find((o) => o.code === code)?.prix_mensuel_ht ?? null;
    const actives = facturees.filter((a) => a.statut === "actif");
    const prixCouverts = actives
      .map((a) => prixDe(a.offre_code))
      .filter((p): p is string => p !== null);
    const releve = aRegler[0] ?? null;
    // La facture du mois : `null` tant qu'une lecture ou le prix d'un seul abonnement manque.
    const abonnementsLus = releves.data !== undefined && attribues.data !== undefined;
    const totalDuMois =
      releve?.montant_ht ??
      (abonnementsLus && prixCouverts.length === actives.length
        ? sommeDecimale(prixCouverts)
        : null);
    const abonnementsDuMois = releve?.abonnements ?? (abonnementsLus ? actives.length : null);
    const mois = new Intl.DateTimeFormat(langueDesNombres(locale), { month: "long" }).format(
      new Date(`${(releve?.periode ?? aujourdHui).slice(0, 7)}-15T12:00:00`),
    );
    return (
      <div className="space-y-6">
        <LectureEnEchec lectures={[attribues, offres, releves]} ou={OU} surface="comptabilite" />
        <div className="cb-hono-malica">
          <div className="cb-hono-table" role="table" aria-label={t("cab.hono.malica.titre")}>
            <div className="cb-hono-ligne" role="row" data-tete="">
              <span role="columnheader">{t("cab.abo.col.client")}</span>
              <span role="columnheader">{t("cab.abo.propose.offre")}</span>
              <span role="columnheader">{t("cab.hono.malica.payePar")}</span>
              <span role="columnheader">{t("cab.hono.malica.mois")}</span>
            </div>
            {attribues.isPending ? (
              <p role="status" className="cb-hono-vide">
                {t("common.loading")}
              </p>
            ) : attribues.data === undefined ? (
              <p className="cb-hono-vide">—</p>
            ) : facturees.length === 0 ? (
              <p className="cb-hono-vide">{t("cab.abo.liste.vide")}</p>
            ) : (
              facturees.map((a) => {
                const prix = a.statut === "actif" ? prixDe(a.offre_code) : null;
                return (
                  <div key={a.acces_id} className="cb-hono-ligne" role="row">
                    <span role="cell">{a.client_nom}</span>
                    <span role="cell">{libelleOffre(a.offre_code)}</span>
                    <span role="cell">
                      {a.statut === "actif"
                        ? t("cab.hono.malica.vous")
                        : t(STATUT[a.statut] ?? "cab.abo.statut.termine")}
                    </span>
                    <span role="cell" className="num">
                      {prix ? montantDuSocle(prix, locale) : "—"}
                    </span>
                  </div>
                );
              })
            )}
          </div>
          <aside className="cb-hono-facture" aria-label={t("cab.hono.malica.carte", { mois })}>
            <span className="cb-hono-facture-sur">{t("cab.hono.malica.carte", { mois })}</span>
            <b className="num">
              {totalDuMois === null ? "—" : montantDuSocle(totalDuMois, locale)}
            </b>
            {abonnementsDuMois === null ? null : (
              <span>
                {t("cab.hono.malica.resume", {
                  count: abonnementsDuMois,
                  devise: releve?.devise ?? org.currency,
                })}
              </span>
            )}
            <span className="cb-hono-facture-vide" />
            {peutPayer && releve?.paiement_id ? (
              <Link to="/cabinet/payer/$paiementId" params={{ paiementId: releve.paiement_id }}>
                {t("cab.releve.payer")}
              </Link>
            ) : null}
          </aside>
        </div>
        {sectionFactures}
      </div>
    );
  }

  return (
    <div className="cab-library space-y-6">
      <header className="cab-library-header">
        <div>
          <p className="cab-eyebrow">{org.name}</p>
          <h1>{t("cab.abo.title")}</h1>
        </div>
        {expert ? (
          <button
            type="button"
            className="cab-button cab-button-primary"
            aria-expanded={formulaire}
            aria-controls="cab-abonnement-formulaire"
            onClick={() => setFormulaire(!formulaire)}
          >
            <span aria-hidden>{formulaire ? "−" : "+"}</span>
            {t("cab.abo.propose.titre")}
          </button>
        ) : null}
      </header>

      <div
        className="cab-summary-grid"
        data-empty={
          attribues.isSuccess && lignes.length === 0 && factures.data?.length === 0 ? "" : undefined
        }
      >
        {[
          {
            key: "actif",
            label: t("cab.abo.kpi.couverts"),
            value: attribues.isPending || attribues.isError ? "—" : String(couverts),
            tone: "green",
            symbol: "↗",
          },
          {
            key: "propose",
            label: t("cab.abo.kpi.attente"),
            value: attribues.isPending || attribues.isError ? "—" : String(enAttente),
            tone: "violet",
            symbol: "◷",
          },
          {
            key: "factures",
            label: t("cab.abo.kpi.derniere"),
            value: derniere ? montant(derniere.montant_ttc, derniere.devise) : "—",
            tone: "peach",
            symbol: "↗",
          },
        ].map((k) => (
          <button
            key={k.key}
            type="button"
            className="cab-summary-card"
            data-color={k.tone}
            aria-pressed={
              k.key === "factures" ? vue === "factures" : vue === "clients" && statut === k.key
            }
            onClick={() => {
              setVue(k.key === "factures" ? "factures" : "clients");
              setStatut(statut === k.key ? null : k.key);
            }}
          >
            <span className="cab-summary-label">{k.label}</span>
            <strong className="cab-summary-value num">{k.value}</strong>
            <span className="cab-summary-symbol" aria-hidden>
              {k.symbol}
            </span>
          </button>
        ))}
      </div>

      {/* 1. Proposer — à l'expert seul */}
      {expert && formulaire ? (
        <section id="cab-abonnement-formulaire" className="cab-surface space-y-3">
          <div className="space-y-3">
            <SectionTitle>{t("cab.abo.propose.titre")}</SectionTitle>
            <p className="max-w-[70ch] text-[12.5px] leading-[1.55] text-muted-foreground">
              {t("cab.abo.propose.regle")}
            </p>
            {clients.isPending || offres.isPending ? (
              <p role="status">{t("common.loading")}</p>
            ) : clients.isError || offres.isError ? (
              <p role="alert" className="text-signal-stop">
                {texteDeLErreur(clients.error ?? offres.error, OU, t("common.error"))}
              </p>
            ) : actifs.length === 0 ? (
              <EmptyState>{t("cab.abo.propose.aucunClient")}</EmptyState>
            ) : (
              <form
                className="flex flex-wrap items-end gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  setRetour(null);
                  proposer.mutate();
                }}
              >
                <label className="flex flex-col gap-1">
                  <span className="text-[9px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                    {t("cab.abo.propose.client")}
                  </span>
                  <select
                    value={client}
                    onChange={(e) => setClient(e.target.value)}
                    required
                    className="min-w-[16rem] border border-border bg-card px-2.5 py-1.5 text-[12.5px]"
                  >
                    <option value="">{t("cab.abo.propose.choisir")}</option>
                    {actifs.map((c) => (
                      <option key={c.tenantId} value={c.tenantId}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
                <fieldset className="flex flex-wrap gap-2">
                  <legend className="mb-1 text-[9px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                    {t("cab.abo.propose.offre")}
                  </legend>
                  {(offres.data ?? []).map((o) => (
                    <label
                      key={o.code}
                      className={cn(
                        "cursor-pointer border px-3 py-2 text-[12px]",
                        offre === o.code
                          ? "border-foreground bg-foreground text-background"
                          : "border-border bg-card hover:bg-accent",
                      )}
                    >
                      <input
                        type="radio"
                        name="offre"
                        value={o.code}
                        checked={offre === o.code}
                        onChange={() => setOffre(o.code)}
                        className="sr-only"
                      />
                      <span className="block font-semibold">{o.libelle}</span>
                      <span className="num block text-[10.5px]">
                        {t("cab.abo.propose.prix", { prix: montant(o.prix_mensuel_ht) })}
                      </span>
                    </label>
                  ))}
                </fieldset>
                <button
                  type="submit"
                  disabled={!client || !offre || proposer.isPending}
                  className="h-9 bg-foreground px-4 text-[11px] font-semibold uppercase tracking-[0.14em] text-background disabled:opacity-40"
                >
                  {proposer.isPending ? t("common.loading") : t("cab.abo.propose.bouton")}
                </button>
              </form>
            )}
            {retour ? (
              <p
                role={retour.ok ? "status" : "alert"}
                className={cn("text-[12.5px]", retour.ok ? "text-signal-ok" : "text-signal-stop")}
              >
                {retour.texte}
              </p>
            ) : null}
          </div>
        </section>
      ) : null}

      <div className="cab-library-toolbar">
        <nav className="cab-view-switch" aria-label={t("cab.abo.title")}>
          <button
            type="button"
            aria-pressed={vue === "clients"}
            onClick={() => {
              setVue("clients");
              setStatut(null);
            }}
          >
            {t("cab.abo.liste.titre")}
          </button>
          <button
            type="button"
            aria-pressed={vue === "factures"}
            onClick={() => setVue("factures")}
          >
            {t("cab.abo.factures.titre")}
          </button>
        </nav>
        {vue === "clients" ? (
          <input
            type="search"
            value={recherche}
            onChange={(e) => setRecherche(e.target.value)}
            aria-label={t("cab.abo.col.client")}
            placeholder={t("cab.abo.col.client")}
            className="cab-library-search"
          />
        ) : null}
      </div>

      {/* 2. Ce que le cabinet propose ou couvre */}
      {vue === "clients" ? (
        <section className="space-y-3">
          <SectionTitle
            action={
              attribues.data ? (
                <span className="num text-[11px] text-muted-foreground">
                  {t("cab.abo.liste.count", { count: lignes.length })}
                </span>
              ) : undefined
            }
          >
            {t("cab.abo.liste.titre")}
          </SectionTitle>
          {attribues.isPending ? (
            <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
          ) : attribues.isError && !attribues.data ? (
            <LectureEnEchec lectures={[attribues]} ou={OU} surface="comptabilite" />
          ) : lignes.length === 0 ? (
            <div className="cab-start-panel">
              <span className="cab-start-icon" aria-hidden>
                <Users size={30} strokeWidth={1.6} />
              </span>
              <h3>{t("cab.abo.liste.vide")}</h3>
              {clients.isPending ? (
                <p role="status">{t("common.loading")}</p>
              ) : clients.isError ? (
                <p role="alert">{texteDeLErreur(clients.error, OU, t("common.error"))}</p>
              ) : actifs.length === 0 ? (
                <>
                  <p>{t("cab.abo.propose.aucunClient")}</p>
                  {lecture ? null : (
                    <Link to="/cabinet/clients" className="cab-button cab-button-primary">
                      {t("cab.nav.clients")}
                    </Link>
                  )}
                </>
              ) : expert ? (
                <button
                  type="button"
                  className="cab-button cab-button-primary"
                  onClick={() => setFormulaire(true)}
                >
                  {t("cab.abo.propose.titre")}
                </button>
              ) : null}
            </div>
          ) : (
            <>
              {statut ? (
                <button type="button" className="cab-filter-chip" onClick={() => setStatut(null)}>
                  {STATUT[statut] ? t(STATUT[statut]!) : statut} <span aria-hidden>×</span>
                </button>
              ) : null}
              <ul className="cab-client-grid">
                {visibles.map((a) => (
                  <li key={a.acces_id} className="cab-client-tile">
                    <div className="cab-client-cover" data-status={a.statut}>
                      <span className="cab-client-monogram" aria-hidden>
                        {initialesDe(a.client_nom)}
                      </span>
                      <span className={cn("cab-plan-badge", TON[a.statut] ?? "")}>
                        {STATUT[a.statut] ? t(STATUT[a.statut]!) : a.statut}
                      </span>
                    </div>
                    {lecture ? (
                      <Link
                        to="/tour/pme"
                        search={{ cabinet: org.id, pme: a.client_tenant_id }}
                        className="cab-client-title"
                      >
                        {a.client_nom}
                      </Link>
                    ) : (
                      <Link
                        to="/cabinet/dossier/$clientId"
                        params={{ clientId: a.client_tenant_id }}
                        className="cab-client-title"
                      >
                        {a.client_nom}
                      </Link>
                    )}
                    <p className="cab-client-plan">{libelleOffre(a.offre_code)}</p>
                    <dl className="cab-client-dates">
                      <div>
                        <dt>{t("cab.abo.col.propose")}</dt>
                        <dd>{date(a.propose_le)}</dd>
                      </div>
                      <div>
                        <dt>{t("cab.abo.col.effet")}</dt>
                        <dd>
                          {date(a.effet_du)}
                          {a.effet_au ? (
                            <>
                              {" "}
                              <Fleche /> {date(a.effet_au)}
                            </>
                          ) : null}
                        </dd>
                      </div>
                    </dl>
                    {a.client_legal_id ? (
                      <p className="cab-client-legal num">{a.client_legal_id}</p>
                    ) : null}
                  </li>
                ))}
              </ul>
              {visibles.length === 0 ? (
                <EmptyState>{t("cab.abo.liste.count", { count: 0 })}</EmptyState>
              ) : null}
            </>
          )}
        </section>
      ) : (
        sectionFactures
      )}
    </div>
  );
}
