/**
 * Une facture d'honoraires — brouillon modifiable, puis pièce figée.
 *
 * ============================================================== POURQUOI
 *
 * Tant qu'elle est brouillon, la facture se réécrit : lignes, période, taux
 * du pack. Émise, elle prend son numéro et ne bouge plus (R7) : elle
 * s'encaisse jusqu'à être soldée, ou s'annule par un avoir qui la reprend en
 * négatif. Les totaux viennent de la base à chaque enregistrement — l'écran
 * ne multiplie rien, n'additionne rien.
 *
 * Numérotée, la note se télécharge en PDF (recette E-02) par la mise en page de la facture de
 * Malica (`useTelechargerLaNoteDHonoraires`) : la comptabilité en est l'émetteur. L'envoi au
 * client n'existe pas : c'est une décision à prendre, pas un bouton à inventer.
 */
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, Navigate, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";

import { ChampDecimal } from "@/components/malica/champ-decimal";
import { useCabinet, useMalicaPanel } from "@/components/malica/cabinet-context";
import { ConfirmationDuGeste } from "@/components/malica/confirmation-du-geste";
import { useGesteUnique } from "@/hooks/use-geste-unique";
import { useMonAcces } from "@/hooks/use-mon-acces";
import { useTelechargerLaNoteDHonoraires } from "@/hooks/use-telecharger-la-facture";
import { EmptyState, MalicaNote } from "@/components/malica/office-ui";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { SaisieNonEnregistree } from "@/components/malica/saisie-non-enregistree";
import { useI18n } from "@/i18n";
import type { MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { jourLocal, montant } from "@/lib/lisible";
import { useNotesDHonoraires } from "@/lib/notes-d-honoraires";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import { estNul, sommeDecimale } from "@malica/socle/somme-decimale";
import { unChampRefuse } from "@/lib/refus-de-saisie";
import { cn, resteDansLeChamp } from "@/lib/utils";
import { office } from "@/verticals/malica-office/composition";
import type {
  EncaissementDeLaNote,
  FactureHonorairesDossier,
  LigneHonorairesSaisie,
  ReglementHonoraires,
} from "@malica/socle/ports/repositories";

import { LignesEditables } from "@/components/malica/lignes-d-honoraires";

export const Route = createFileRoute("/_authenticated/cabinet/facture/$factureId")({
  staticData: { titre: "cab.hono.facture.entete" },
  head: () => ({
    meta: [
      {
        name: "description",
        content:
          "Une facture d'honoraires de la comptabilité : brouillon modifiable, puis pièce numérotée et figée, encaissée ou annulée par avoir.",
      },
      { property: "og:title", content: "Facture d'honoraires — Malica Office" },
      {
        property: "og:description",
        content:
          "Une facture d'honoraires de la comptabilité : brouillon modifiable, puis pièce numérotée et figée, encaissée ou annulée par avoir.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  /*
   * Une autre pièce, un autre écran : sans cela, le routeur garde le
   * composant et son état d'une pièce à l'autre (« Validée » affiché sur la
   * suivante, boutons disparus — audit du 27 octobre 2026).
   */
  remountDeps: ({ params }) => params,
  component: LaFactureSiLesNotesSontAllumees,
});

/**
 * Les notes d'honoraires s'allument à la tour (éteintes le 12 novembre 2026).
 * Éteintes, cette adresse ne montre rien : elle ramène à la page Clients. La
 * note, elle, reste en base, avec son numéro.
 */
function LaFactureSiLesNotesSontAllumees() {
  const { t } = useI18n();
  const notes = useNotesDHonoraires();
  if (notes.chargement) {
    return <p className="text-sm text-muted-foreground">{t("common.loading")}</p>;
  }
  if (notes.lecture.isError) return <LectureEnEchec lectures={[notes.lecture]} ou={OU} />;
  if (!notes.ouvertes) return <Navigate to="/cabinet/honoraires" replace />;
  return <CabinetFacture />;
}

const OU = "routes/_authenticated/cabinet.facture";
const STATUTS: Record<string, MessageKey> = {
  brouillon: "cab.hono.statut.brouillon",
  emise: "cab.hono.statut.emise",
  payee: "cab.hono.statut.payee",
  annulee: "cab.hono.statut.annulee",
};
const MODES: Record<string, MessageKey> = {
  forfait: "cab.hono.mode.forfait",
  temps: "cab.hono.mode.temps",
  mixte: "cab.hono.mode.mixte",
};
const FREQUENCES: Record<string, MessageKey> = {
  mensuelle: "cab.hono.freq.mensuelle",
  trimestrielle: "cab.hono.freq.trimestrielle",
  annuelle: "cab.hono.freq.annuelle",
};
const MOYENS: Record<string, MessageKey> = {
  virement: "cab.hono.moyen.virement",
  cheque: "cab.hono.moyen.cheque",
  especes: "cab.hono.moyen.especes",
  carte: "cab.hono.moyen.carte",
  autre: "cab.hono.moyen.autre",
};
/** Ce que le client est pour l'impôt : ce qu'il faut sur la note, et ce qu'il peut retenir. */
const STATUTS_DU_CLIENT: Record<string, MessageKey> = {
  professionnel: "cab.hono.client.statut.professionnel",
  public: "cab.hono.client.statut.public",
  particulier: "cab.hono.client.statut.particulier",
  non_etabli: "cab.hono.client.statut.non_etabli",
};
const FAMILLES_DE_RETENUE: Record<string, MessageKey> = {
  ir: "cab.hono.retenue.source",
  tva: "cab.hono.retenue.tva",
};
const CHAMP =
  "border border-border bg-card px-2.5 py-1.5 text-[12.5px] focus:outline-none focus-visible:ring-1 focus-visible:ring-ring";
const ETIQUETTE =
  "block text-[9.5px] font-semibold uppercase tracking-[0.16em] text-muted-foreground";
const BOUTON_ENCRE =
  "border border-foreground bg-foreground px-4 py-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-background hover:bg-foreground/85 disabled:opacity-40";
const BOUTON_PIERRE =
  "border border-border bg-card px-4 py-2 text-[10px] font-semibold uppercase tracking-[0.14em] hover:bg-accent disabled:opacity-40";

function CabinetFacture() {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  // Chaque geste suit son droit ; la base refuse les mêmes.
  const droits = useMonAcces(org.id).data?.droits ?? [];
  const { factureId } = Route.useParams();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const today = jourLocal(new Date());

  const facture = useQuery({
    queryKey: ["cab-hono-facture", factureId],
    queryFn: () => office().honoraires.facture(factureId),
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

  useMalicaPanel(<MalicaNote>{t("cab.hono.facture.panel")}</MalicaNote>, [locale]);

  const f = facture.data ?? null;

  /* ---- le brouillon, tel qu'on le saisit */
  const [lignes, setLignes] = useState<LigneHonorairesSaisie[]>([]);
  const [du, setDu] = useState("");
  const [au, setAu] = useState("");
  const [code, setCode] = useState("");
  const [statutDuClient, setStatutDuClient] = useState("");
  const [modifie, setModifie] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [aConfirmer, setAConfirmer] = useState<"emettre" | "supprimer" | "avoir" | null>(null);
  const [encaisser, setEncaisser] = useState(false);

  useEffect(() => {
    if (!f) return;
    setLignes(
      f.lignes.map((l) => ({
        libelle: l.libelle,
        quantite: l.quantite,
        prixUnitaire: l.prixUnitaire,
      })),
    );
    setDu(f.periodeDu);
    setAu(f.periodeAu);
    setCode(f.tauxTvaCode);
    setStatutDuClient(f.client.statut);
    setModifie(false);
  }, [f]);

  const rafraichir = () => {
    void qc.invalidateQueries({ queryKey: ["cab-hono-facture", factureId] });
    void qc.invalidateQueries({ queryKey: ["cab-hono-factures"] });
    void qc.invalidateQueries({ queryKey: ["cab-hono-synthese"] });
    void qc.invalidateQueries({ queryKey: ["cab-hono-encaissements"] });
  };
  const surErreur = (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error")));

  const enregistrer = useGesteUnique({
    mutationFn: async () => {
      if (f && statutDuClient !== f.client.statut)
        await office().honoraires.qualifierLeClient({
          cabinetTenantId: f.tenantId,
          clientTenantId: f.clientTenantId,
          statut: statutDuClient,
        });
      return office().honoraires.modifierBrouillon({
        id: factureId,
        periodeDu: du,
        periodeAu: au,
        tauxTvaCode: code,
        lignes,
      });
    },
    onSuccess: () => {
      // Ce qui est à l'écran est désormais ce qui est en base — même si la
      // relecture rend une facture identique et ne repasse pas par l'effet.
      setModifie(false);
      rafraichir();
    },
    onError: surErreur,
  });
  const emettre = useGesteUnique({
    mutationFn: () => office().honoraires.emettre(factureId),
    onSuccess: rafraichir,
    onError: surErreur,
    onSettled: () => setAConfirmer(null),
  });
  const supprimer = useGesteUnique({
    mutationFn: () => office().honoraires.supprimerBrouillon(factureId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["cab-hono-factures"] });
      void qc.invalidateQueries({ queryKey: ["cab-hono-synthese"] });
      void navigate({
        to: "/cabinet/honoraires",
        search: { vue: "facturation" },
        ignoreBlocker: true,
      });
    },
    onError: surErreur,
    onSettled: () => setAConfirmer(null),
  });
  const { telecharger, erreur: erreurDuPdf } = useTelechargerLaNoteDHonoraires();
  // L'avoir part une fois (N-02) : le verrou se pose au clic, il se lève à la réponse.
  const avoir = useGesteUnique({
    mutationFn: () => office().honoraires.avoir(factureId),
    onSuccess: ({ id }) => {
      rafraichir();
      setAConfirmer(null);
      void navigate({ to: "/cabinet/facture/$factureId", params: { factureId: id } });
    },
    onError: (e) => {
      surErreur(e);
      rafraichir();
    },
  });

  const dateLongue = (iso: string) =>
    new Intl.DateTimeFormat(langueDesNombres(locale), {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${iso}T00:00:00Z`));
  const somme = (valeur: string) => `${montant(valeur, locale)} ${f?.devise ?? org.currency}`;

  if (facture.isPending) {
    return <p className="text-sm text-muted-foreground">{t("common.loading")}</p>;
  }
  if (facture.isError) return <LectureEnEchec lectures={[facture]} ou={OU} />;
  if (!f) {
    return <EmptyState>{t("cab.hono.facture.introuvable")}</EmptyState>;
  }

  const brouillon = f.statut === "brouillon";
  const modifiable = brouillon && droits.includes("honoraires.facturer");
  // Un avoir n'attend aucun règlement : il n'est jamais en retard.
  const enRetard =
    f.statut === "emise" && !f.avoirDe && f.echeanceLe !== null && f.echeanceLe < today;
  const aRendre = !estNul(f.aRendre);
  const retenu = !estNul(f.retenu);
  const exportation = f.client.statut === "non_etabli" && estNul(f.totalTva);
  const libelleTaux =
    (taux.data ?? []).find((r) => r.code === f.tauxTvaCode)?.label ?? f.tauxTvaCode;
  const modifierLigne = (i: number, patch: Partial<LigneHonorairesSaisie>) => {
    setLignes((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
    setModifie(true);
  };

  // Sans identifiant : un particulier et un client étranger n'en portent pas sur la note.
  const clientSansIdentifiant = ["particulier", "non_etabli"].includes(f.client.statut)
    ? (STATUTS_DU_CLIENT[f.client.statut] ?? null)
    : null;
  const manque = (cle: MessageKey) => f.manques.some((m) => m.cle === cle);
  const emissionRefusee = f.manques.some((m) => m.bloque);

  // Ce que Malica vérifie : des faits, jamais une règle inventée. Ce qui manque au brouillon
  // vient de la base, qui refuse l'émission pour les mêmes raisons.
  const verifications: Array<{ key: string; ok: boolean; label: string }> = [
    ...(manque("refus.honoraires.matricule_emetteur")
      ? []
      : [
          {
            key: "cabinet",
            ok: f.cabinet.legalId !== null,
            label: f.cabinet.legalId
              ? t("cab.hono.verif.cabinet.ok")
              : t("cab.hono.verif.cabinet.manque"),
          },
        ]),
    ...(manque("refus.honoraires.matricule_client")
      ? []
      : [
          {
            key: "client",
            ok: f.client.legalId !== null || clientSansIdentifiant !== null,
            label: f.client.legalId
              ? t("cab.hono.verif.client.ok")
              : clientSansIdentifiant
                ? `${t("cab.hono.client.statut")} : ${t(clientSansIdentifiant)}`
                : t("cab.hono.verif.client.manque"),
          },
        ]),
    {
      key: "lignes",
      ok: f.lignes.length > 0,
      label:
        f.lignes.length > 0 ? t("cab.hono.verif.lignes.ok") : t("cab.hono.verif.lignes.manque"),
    },
    {
      key: "mandat",
      ok: f.mandat !== null,
      label: f.mandat
        ? t("cab.hono.verif.mandat.ok", { count: f.mandat.delaiPaiementJours })
        : t("cab.hono.verif.mandat.manque"),
    },
    ...f.manques.map((m) => ({ key: m.cle, ok: false, label: t(m.cle as MessageKey) })),
  ];

  return (
    <div className="space-y-0">
      {/* ---- la barre */}
      <div className="border-b border-foreground bg-background pb-3">
        <div className="flex flex-wrap items-center gap-3">
          <Link
            to="/cabinet/honoraires"
            search={{ vue: "facturation" }}
            aria-label={t("cab.hono.facture.retour")}
            className="flex h-8 w-8 shrink-0 items-center justify-center border border-border bg-card hover:bg-accent"
          >
            <svg
              viewBox="0 0 24 24"
              width="14"
              height="14"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden
            >
              <path d="M15 6l-6 6 6 6" />
            </svg>
          </Link>
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
              {brouillon
                ? t("cab.hono.facture.kicker.brouillon")
                : enRetard
                  ? t("cab.hono.statut.retard")
                  : t(STATUTS[f.statut] ?? "cab.hono.statut.emise")}
              {f.statut === "payee" && f.certificatAttendu
                ? ` · ${t("cab.hono.certificat.attendu")}`
                : ""}
              {f.avoirDe ? ` · ${t("cab.hono.avoir.de")}` : ""}
            </p>
            <h1 className="mt-1 truncate text-[24px] font-semibold tracking-[-0.02em] sm:text-[30px]">
              {f.numero
                ? t(f.avoirDe ? "cab.hono.facture.titre.avoir" : "cab.hono.facture.titre", {
                    numero: f.numero,
                  })
                : t("cab.hono.facture.titre.brouillon")}
            </h1>
          </div>
          <span className="flex-1" />
          <div className="flex flex-wrap gap-2">
            {modifiable ? (
              <>
                <button
                  type="button"
                  disabled={supprimer.isPending}
                  onClick={() => {
                    setErreur(null);
                    setAConfirmer("supprimer");
                  }}
                  className={cn(BOUTON_PIERRE, "text-muted-foreground hover:text-signal-stop")}
                >
                  {t("cab.hono.facture.supprimer")}
                </button>
                <button
                  type="button"
                  disabled={!modifie || enregistrer.isPending}
                  onClick={() => {
                    setErreur(null);
                    if (!unChampRefuse()) enregistrer.mutate();
                  }}
                  className={BOUTON_PIERRE}
                >
                  {t("cab.hono.facture.enregistrer")}
                </button>
                <button
                  type="button"
                  disabled={
                    modifie || emettre.isPending || f.lignes.length === 0 || emissionRefusee
                  }
                  onClick={() => {
                    setErreur(null);
                    setAConfirmer("emettre");
                  }}
                  className={BOUTON_ENCRE}
                >
                  {t("cab.hono.facture.emettre")}
                </button>
              </>
            ) : null}
            {f.statut === "emise" && !f.avoirDe && droits.includes("honoraires.encaisser") ? (
              <button
                type="button"
                onClick={() => setEncaisser((v) => !v)}
                className={BOUTON_ENCRE}
              >
                {t("cab.hono.facture.encaisser")}
              </button>
            ) : null}
            {aRendre && droits.includes("honoraires.encaisser") ? (
              <button
                type="button"
                onClick={() => setEncaisser((v) => !v)}
                className={BOUTON_ENCRE}
              >
                {t("cab.hono.rendre")}
              </button>
            ) : null}
            {f.numero ? (
              <button
                type="button"
                disabled={telecharger.isPending}
                onClick={() => telecharger.mutate({ note: f, aujourdhui: today })}
                className={BOUTON_PIERRE}
              >
                {t("cab.hono.facture.pdf")}
              </button>
            ) : null}
            {(f.statut === "emise" || f.statut === "payee") &&
            !f.avoirDe &&
            droits.includes("honoraires.avoir") ? (
              <button
                type="button"
                onClick={() => setAConfirmer("avoir")}
                className={BOUTON_PIERRE}
              >
                {t("cab.hono.facture.avoir")}
              </button>
            ) : null}
          </div>
        </div>
        {erreur || erreurDuPdf ? (
          <p className="mt-2 text-[12px] text-signal-stop">{erreur ?? erreurDuPdf}</p>
        ) : null}
        {brouillon && modifie ? (
          <p className="mt-2 text-[11px] text-etat-warn">{t("cab.hono.facture.nonEnregistre")}</p>
        ) : null}
      </div>

      <SaisieNonEnregistree saisie={brouillon && modifie} />

      {aConfirmer === "emettre" && brouillon ? (
        <ConfirmationDuGeste
          titre={t("cab.hono.facture.emettre")}
          confirmer={t("cab.hono.facture.emettre")}
          enCours={emettre.isPending}
          onConfirmer={() => emettre.mutate()}
          onRenoncer={() => setAConfirmer(null)}
        >
          <p>{t("cab.hono.emettre.lede", { client: f.client.name, total: somme(f.totalTtc) })}</p>
        </ConfirmationDuGeste>
      ) : null}
      {aConfirmer === "supprimer" && brouillon ? (
        <ConfirmationDuGeste
          titre={t("cab.hono.facture.supprimer")}
          confirmer={t("cab.hono.facture.supprimer")}
          enCours={supprimer.isPending}
          onConfirmer={() => supprimer.mutate()}
          onRenoncer={() => setAConfirmer(null)}
        >
          <p>{t("cab.hono.supprimer.lede", { client: f.client.name })}</p>
        </ConfirmationDuGeste>
      ) : null}
      {aConfirmer === "avoir" ? (
        <ConfirmationDuGeste
          titre={t("cab.hono.facture.avoir")}
          confirmer={t("cab.hono.facture.avoir.confirmer")}
          enCours={avoir.isPending}
          onConfirmer={() => avoir.mutate()}
          onRenoncer={() => setAConfirmer(null)}
        >
          <p>{t("cab.hono.facture.avoir.lede", { numero: f.numero ?? "" })}</p>
          {estNul(f.encaisse) ? null : (
            <p>{t("cab.hono.avoir.recu", { montant: somme(f.encaisse) })}</p>
          )}
        </ConfirmationDuGeste>
      ) : null}

      {encaisser && (f.statut === "emise" || aRendre) ? (
        <FormulaireEncaissement
          facture={f}
          rendre={aRendre}
          today={today}
          onFait={() => {
            setEncaisser(false);
            rafraichir();
          }}
          onErreur={(e) => {
            // Un refus dit que la note a pu changer ailleurs (soldée, annulée) : on la relit (N-01).
            surErreur(e);
            rafraichir();
          }}
        />
      ) : null}

      <div className="grid gap-6 py-6 lg:grid-cols-[minmax(0,2fr)_minmax(260px,1fr)]">
        {/* ---- la pièce */}
        <section className="min-w-0 border border-border bg-card p-5 sm:p-7">
          <div className="flex flex-wrap items-start justify-between gap-6">
            <div className="min-w-0">
              <p className="text-[18px] font-semibold tracking-[-0.015em]">{f.cabinet.name}</p>
              {f.cabinet.adresse ? (
                <p className="mt-1.5 whitespace-pre-line text-[11.5px] leading-[1.65] text-text-2">
                  {f.cabinet.adresse}
                </p>
              ) : null}
              <p className="num mt-1.5 text-[11.5px] leading-[1.65] text-text-2">
                {f.cabinet.legalId
                  ? t("cab.hono.facture.identifiant", { id: f.cabinet.legalId })
                  : t("cab.hono.verif.cabinet.manque")}
              </p>
            </div>
            <div className="text-end">
              <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-muted-foreground">
                {f.avoirDe ? t("cab.hono.facture.avoir.entete") : t("cab.hono.facture.entete")}
              </p>
              <p className="num mt-2 text-[20px] font-medium">
                {f.numero ?? t("cab.hono.statut.brouillon")}
              </p>
              {f.origine ? (
                <p className="num mt-2 text-[11.5px] leading-[1.65] text-text-2">
                  {t("cab.hono.avoir.origine", {
                    numero: f.origine.numero,
                    date: dateLongue(f.origine.emiseLe),
                  })}
                </p>
              ) : null}
              <p className="num mt-2 text-[11.5px] leading-[1.65] text-text-2">
                {f.emiseLe ? t("cab.hono.facture.emiseLe", { date: dateLongue(f.emiseLe) }) : ""}
                {f.emiseLe ? <br /> : null}
                {/* Un avoir n'attend aucun règlement : pas d'échéance (N-05). */}
                {f.echeanceLe && !f.avoirDe
                  ? t("cab.hono.facture.echeance", { date: dateLongue(f.echeanceLe) })
                  : ""}
                {f.echeanceLe && !f.avoirDe ? <br /> : null}
                {t("cab.hono.facture.periode", {
                  du: dateLongue(f.periodeDu),
                  au: dateLongue(f.periodeAu),
                })}
              </p>
            </div>
          </div>

          <div className="mt-7 flex flex-wrap gap-9 border-b border-border border-t border-t-foreground py-4">
            <div>
              <p className={ETIQUETTE}>{t("cab.hono.facture.factureA")}</p>
              <p className="mt-2 text-[15px] font-semibold tracking-[-0.01em]">{f.client.name}</p>
              {f.client.adresse ? (
                <p className="mt-1 whitespace-pre-line text-[11.5px] leading-[1.65] text-text-2">
                  {f.client.adresse}
                </p>
              ) : null}
              <p className="num mt-1 text-[11.5px] text-text-2">
                {f.client.legalId
                  ? t("cab.hono.facture.identifiant", { id: f.client.legalId })
                  : t(clientSansIdentifiant ?? "cab.hono.verif.client.manque")}
              </p>
            </div>
            <div>
              <p className={ETIQUETTE}>{t("cab.hono.facture.mandat")}</p>
              <p className="mt-2 max-w-[36ch] text-[13px] leading-[1.6] text-text-2">
                {f.mandat
                  ? t("cab.hono.facture.mandat.resume", {
                      mode: t(MODES[f.mandat.mode] ?? "cab.hono.mode.forfait"),
                      frequence: t(FREQUENCES[f.mandat.frequence] ?? "cab.hono.freq.mensuelle"),
                      couverture: f.mandat.couverture.join(" · ") || "—",
                    })
                  : t("cab.hono.nouvelle.sansMandat")}
              </p>
            </div>
          </div>

          {/* ---- les lignes */}
          <div className="mt-6">
            {modifiable ? (
              <LignesEditables
                lignes={lignes}
                onChange={modifierLigne}
                onSet={(ls) => {
                  setLignes(ls);
                  setModifie(true);
                }}
                devise={f.devise}
                totaux={modifie ? undefined : f.lignes.map((l) => l.montantHt)}
              />
            ) : (
              <table className="w-full border-collapse text-[13px]">
                <caption className="sr-only">{t("cab.hono.lignes.caption")}</caption>
                <thead>
                  <tr className="border-b border-foreground">
                    {[
                      t("cab.hono.col.prestation"),
                      t("cab.hono.col.quantite"),
                      t("cab.hono.col.pu"),
                      t("cab.hono.col.ht"),
                    ].map((h, i) => (
                      <th
                        key={h}
                        scope="col"
                        className={cn(
                          "pb-2 text-[9.5px] font-semibold uppercase tracking-[0.16em] text-muted-foreground",
                          i === 0 ? "text-start" : "ps-3 text-end",
                        )}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {f.lignes.map((l) => (
                    <tr key={l.id} className="border-b border-border">
                      <td className="py-2.5">{l.libelle}</td>
                      <td className="num whitespace-nowrap ps-3 py-2.5 text-end">
                        {montant(l.quantite, locale)}
                      </td>
                      <td className="num whitespace-nowrap ps-3 py-2.5 text-end">
                        {montant(l.prixUnitaire, locale)}
                      </td>
                      <td className="num whitespace-nowrap ps-3 py-2.5 text-end">
                        {montant(l.montantHt, locale)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* ---- les totaux, tels que la base les a posés */}
          <div className="mt-5 flex justify-end">
            <table className="min-w-[290px] border-collapse text-[13px]">
              <tbody>
                <tr>
                  <td className="py-1 pe-6 text-text-2">{t("cab.hono.total.ht")}</td>
                  <td className="num py-1 text-end">{somme(f.totalHt)}</td>
                </tr>
                <tr>
                  <td className="py-1 pe-6 text-text-2">{libelleTaux}</td>
                  <td className="num py-1 text-end">{somme(f.totalTva)}</td>
                </tr>
                {f.droitsLibelle ? (
                  <tr>
                    <td className="py-1 pe-6 text-text-2">{f.droitsLibelle}</td>
                    <td className="num py-1 text-end">{somme(f.droitsFixes)}</td>
                  </tr>
                ) : null}
                <tr>
                  <td className="border-t border-foreground pt-2.5 pe-6 font-semibold">
                    {t("cab.hono.total.ttc")}
                  </td>
                  <td className="num border-t border-foreground pt-2.5 text-end text-[18px] font-semibold">
                    {somme(f.totalTtc)}
                  </td>
                </tr>
                {f.statut === "emise" && !f.avoirDe ? (
                  <LigneDuTotal libelle={t("cab.hono.col.encaisse")} classe="text-signal-ok">
                    {somme(f.encaisse)}
                  </LigneDuTotal>
                ) : null}
                {f.statut === "annulee" && !estNul(f.encaisse) ? (
                  <LigneDuTotal libelle={t("cab.hono.recu")}>{somme(f.encaisse)}</LigneDuTotal>
                ) : null}
                {retenu ? (
                  <LigneDuTotal libelle={t("cab.hono.retenue.retenu")}>
                    {somme(f.retenu)}
                  </LigneDuTotal>
                ) : null}
                {f.statut === "emise" && !f.avoirDe ? (
                  <LigneDuTotal
                    fort
                    libelle={t("cab.hono.col.reste")}
                    classe={enRetard ? "text-signal-stop" : ""}
                  >
                    {somme(f.reste)}
                  </LigneDuTotal>
                ) : null}
                {f.statut === "annulee" && !estNul(f.encaisse) ? (
                  <LigneDuTotal fort libelle={t("cab.hono.aRendre")}>
                    {somme(f.aRendre)}
                  </LigneDuTotal>
                ) : null}
              </tbody>
            </table>
          </div>
          {exportation ? (
            <p className="mt-2 text-end text-[11.5px] text-text-2">{t("cab.hono.exportation")}</p>
          ) : null}
          {brouillon && modifie ? (
            <p className="mt-2 text-end text-[11px] text-muted-foreground">
              {t("cab.hono.facture.totaux.note")}
            </p>
          ) : null}

          {/* ---- les encaissements */}
          {f.encaissements.length > 0 ? (
            <div className="mt-6 border border-border bg-background px-4 py-3">
              <p className={ETIQUETTE}>{t("cab.hono.facture.encaissements")}</p>
              <ul className="mt-2 divide-y divide-border">
                {f.encaissements.map((e) => (
                  <li key={e.id} className="py-1.5 text-[12.5px]">
                    <MouvementDArgent
                      le={dateLongue(e.encaisseLe)}
                      moyen={e.moyen}
                      reference={e.reference}
                      montant={somme(e.montant)}
                      classe="text-signal-ok"
                    />
                    <RetenuesDeLEncaissement
                      encaissement={e}
                      somme={somme}
                      dateLongue={dateLongue}
                      today={today}
                      peutEnregistrer={droits.includes("honoraires.encaisser")}
                      onFait={rafraichir}
                      onErreur={surErreur}
                    />
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {f.remboursements.length > 0 ? (
            <div className="mt-6 border border-border bg-background px-4 py-3">
              <p className={ETIQUETTE}>{t("cab.hono.remboursements")}</p>
              <ul className="mt-2 divide-y divide-border">
                {f.remboursements.map((e) => (
                  <li key={e.id} className="py-1.5 text-[12.5px]">
                    <MouvementDArgent
                      le={dateLongue(e.renduLe)}
                      moyen={e.moyen}
                      reference={e.reference}
                      montant={somme(e.montant)}
                    />
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {/* ---- les mentions que le pack exige */}
          {f.mentions.length > 0 ? (
            <div className="mt-6 border-t border-border pt-4">
              <p className={ETIQUETTE}>{t("cab.hono.facture.mentions")}</p>
              <p className="mt-2 text-[11px] leading-[1.7] text-muted-foreground">
                {f.mentions.map((m) => m.label).join(" · ")}
              </p>
            </div>
          ) : null}
        </section>

        {/* ---- la colonne */}
        <aside className="min-w-0 space-y-4">
          {modifiable ? (
            <div className="border border-border bg-card p-4">
              <p className={ETIQUETTE}>{t("cab.hono.facture.parametres")}</p>
              <div className="mt-3 grid gap-3">
                <label className="block">
                  <span className={ETIQUETTE}>{t("cab.hono.client.statut")}</span>
                  <select
                    value={statutDuClient}
                    onChange={(e) => {
                      setStatutDuClient(e.target.value);
                      setModifie(true);
                    }}
                    className={cn(CHAMP, "mt-1.5 w-full")}
                  >
                    {Object.entries(STATUTS_DU_CLIENT).map(([statut, cle]) => (
                      <option key={statut} value={statut}>
                        {t(cle)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className={ETIQUETTE}>{t("cab.hono.tva")}</span>
                  <select
                    value={code}
                    onChange={(e) => {
                      setCode(e.target.value);
                      setModifie(true);
                    }}
                    className={cn(CHAMP, "mt-1.5 w-full")}
                  >
                    {tauxEnVigueur.map((r) => (
                      <option key={r.code} value={r.code}>
                        {r.label}
                      </option>
                    ))}
                    {tauxEnVigueur.every((r) => r.code !== code) ? (
                      <option value={code}>{code}</option>
                    ) : null}
                  </select>
                </label>
                <label className="block">
                  <span className={ETIQUETTE}>{t("cab.hono.periode.du")}</span>
                  <input
                    type="date"
                    value={du}
                    onChange={(e) => {
                      setDu(e.target.value);
                      setModifie(true);
                    }}
                    className={cn(CHAMP, "num mt-1.5 w-full")}
                  />
                </label>
                <label className="block">
                  <span className={ETIQUETTE}>{t("cab.hono.periode.au")}</span>
                  <input
                    type="date"
                    value={au}
                    onChange={(e) => {
                      setAu(e.target.value);
                      setModifie(true);
                    }}
                    className={cn(CHAMP, "num mt-1.5 w-full")}
                  />
                </label>
              </div>
              {f.mandat?.forfait ? (
                <button
                  type="button"
                  onClick={() => {
                    setLignes([
                      ...lignes,
                      {
                        libelle:
                          f.mandat!.couverture.length > 0
                            ? t("cab.hono.ligne.forfait.couvre", {
                                couverture: f.mandat!.couverture.join(" · "),
                              })
                            : t("cab.hono.ligne.forfait"),
                        quantite: "1",
                        prixUnitaire: f.mandat!.forfait!,
                      },
                    ]);
                    setModifie(true);
                  }}
                  className={cn(BOUTON_PIERRE, "mt-3 w-full text-start")}
                >
                  + {t("cab.hono.facture.ajouterForfait", { montant: somme(f.mandat.forfait) })}
                </button>
              ) : null}
            </div>
          ) : null}

          <div className="border border-border border-s-2 border-s-marigold bg-card p-4">
            <p className="text-[9.5px] font-semibold uppercase tracking-[0.2em] text-foreground">
              {t("cab.hono.verif.titre")}
            </p>
            <ul className="mt-3 space-y-2">
              {verifications.map((v) => (
                <li key={v.key} className="flex items-start gap-2 text-[12.5px] leading-[1.5]">
                  <span
                    aria-hidden
                    className={cn(
                      "mt-[5px] inline-block h-[7px] w-[7px] shrink-0",
                      v.ok ? "bg-signal-ok" : "bg-marigold",
                    )}
                  />
                  <span>{v.label}</span>
                </li>
              ))}
            </ul>
          </div>

          {f.avoirDe ? (
            <Link
              to="/cabinet/facture/$factureId"
              params={{ factureId: f.avoirDe }}
              className="block border border-border bg-card p-4 text-[12.5px] hover:bg-accent"
            >
              {t("cab.hono.facture.voirAnnulee")}
            </Link>
          ) : null}
        </aside>
      </div>
    </div>
  );
}

/**
 * Ce que l'écran refuse avant d'envoyer : un montant nul ou négatif, ou au-delà du
 * reste dû. La base refuse les mêmes (`refus.honoraires.*`) ; une saisie illisible
 * part telle quelle et c'est elle qui la refuse.
 */
function refusDuMontant(saisi: string, reste: string): "positif" | "trop" | null {
  try {
    if (estNul(saisi) || sommeDecimale([saisi]).startsWith("-")) return "positif";
    const ecart = sommeDecimale([saisi, `-${reste}`]);
    return !ecart.startsWith("-") && !estNul(ecart) ? "trop" : null;
  } catch {
    return null;
  }
}

function LigneDuTotal({
  libelle,
  classe = "",
  fort = false,
  children,
}: {
  libelle: string;
  classe?: string;
  fort?: boolean;
  children: ReactNode;
}) {
  return (
    <tr>
      <td className={cn("py-1 pe-6", fort ? "font-medium" : "text-text-2")}>{libelle}</td>
      <td className={cn("num py-1 text-end", fort ? "font-medium" : "", classe)}>{children}</td>
    </tr>
  );
}

/** Une somme qui a bougé, reçue ou rendue : son jour, son moyen, sa référence. */
function MouvementDArgent({
  le,
  moyen,
  reference,
  montant,
  classe = "",
}: {
  le: string;
  moyen: string;
  reference: string | null;
  montant: string;
  classe?: string;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-3">
      <span>
        <span className="num">{le}</span> · {t(MOYENS[moyen] ?? "cab.hono.moyen.autre")}
        {reference ? (
          <span className="num ms-2 text-[11px] text-muted-foreground">{reference}</span>
        ) : null}
      </span>
      <span className={cn("num", classe)}>{montant}</span>
    </div>
  );
}

/** Ce que le client a retenu sur cet encaissement, et le certificat qui le prouve. */
function RetenuesDeLEncaissement({
  encaissement,
  somme,
  dateLongue,
  today,
  peutEnregistrer,
  onFait,
  onErreur,
}: {
  encaissement: EncaissementDeLaNote;
  somme: (valeur: string) => string;
  dateLongue: (iso: string) => string;
  today: string;
  /** Le certificat s'inscrit avec le droit d'encaisser ; sans lui, il se lit. */
  peutEnregistrer: boolean;
  onFait: () => void;
  onErreur: (e: unknown) => void;
}) {
  const { t, locale } = useI18n();
  const [ouvert, setOuvert] = useState(false);
  const [reference, setReference] = useState("");
  const [le, setLe] = useState(today);
  const recevoir = useGesteUnique({
    mutationFn: () =>
      office().honoraires.recevoirCertificat({
        encaissementId: encaissement.id,
        reference: reference.trim(),
        le,
      }),
    onSuccess: () => {
      setOuvert(false);
      onFait();
    },
    onError: onErreur,
  });
  if (encaissement.retenues.length === 0) return null;
  const { certificat } = encaissement;
  return (
    <div className="mt-1 text-[11.5px] text-text-2">
      {encaissement.retenues.map((r) => (
        <div key={r.famille} className="flex flex-wrap items-baseline justify-between gap-3">
          <span>
            {t(FAMILLES_DE_RETENUE[r.famille] ?? "cab.hono.retenue.source")}{" "}
            <span className="num">{tauxLisible(r.taux, locale)}</span>
          </span>
          <span className="num">{somme(r.montant)}</span>
        </div>
      ))}
      {certificat ? (
        <p className="num mt-1 text-muted-foreground">
          {t("cab.hono.certificat.recu", {
            reference: certificat.reference,
            date: dateLongue(certificat.le),
          })}
        </p>
      ) : peutEnregistrer ? (
        <button
          type="button"
          aria-expanded={ouvert}
          onClick={() => setOuvert((v) => !v)}
          className="mt-1 underline underline-offset-2"
        >
          {t("cab.hono.certificat.enregistrer")}
        </button>
      ) : null}
      {ouvert && !certificat ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            recevoir.mutate();
          }}
          className="mt-2 grid items-end gap-3 sm:grid-cols-3"
        >
          <ChampsDuCertificat
            reference={reference}
            le={le}
            onReference={setReference}
            onDate={setLe}
          />
          <button type="submit" disabled={recevoir.isPending} className={BOUTON_PIERRE}>
            {t("cab.hono.certificat.enregistrer")}
          </button>
        </form>
      ) : null}
    </div>
  );
}

function ChampsDuCertificat({
  reference,
  le,
  onReference,
  onDate,
}: {
  reference: string;
  le: string;
  onReference: (v: string) => void;
  onDate: (v: string) => void;
}) {
  const { t } = useI18n();
  return (
    <>
      <label className="block">
        <span className={ETIQUETTE}>{t("cab.hono.certificat.reference")}</span>
        <input
          value={reference}
          onChange={(e) => onReference(e.target.value)}
          className={cn(CHAMP, "mt-1.5 w-full")}
        />
      </label>
      <label className="block">
        <span className={ETIQUETTE}>{t("cab.hono.certificat.date")}</span>
        <input
          type="date"
          value={le}
          onChange={(e) => onDate(e.target.value)}
          className={cn(CHAMP, "num mt-1.5 w-full")}
        />
      </label>
    </>
  );
}

const tauxLisible = (taux: string, locale: string) =>
  new Intl.NumberFormat(langueDesNombres(locale), {
    style: "percent",
    maximumFractionDigits: 2,
  }).format(Number(taux));

/**
 * De l'argent reçu, ou rendu quand la note est annulée : un fait daté, qui s'ajoute et ne se
 * corrige pas. Reçu, il dit aussi ce que le client a retenu : la base propose l'assiette, calcule
 * la retenue et l'argent qui reste à recevoir ; l'écran ne calcule rien.
 */
function FormulaireEncaissement({
  facture,
  rendre,
  today,
  onFait,
  onErreur,
}: {
  facture: FactureHonorairesDossier;
  rendre: boolean;
  today: string;
  onFait: () => void;
  onErreur: (e: unknown) => void;
}) {
  const { t, locale } = useI18n();
  const reste = rendre ? facture.aRendre : facture.reste;
  const depuis = (rendre ? facture.annuleeLe : facture.emiseLe) ?? today;
  const [montantSaisi, setMontantSaisi] = useState(reste);
  const [date, setDate] = useState(depuis > today ? depuis : today);
  const [moyen, setMoyen] = useState("virement");
  const [reference, setReference] = useState("");
  // L'écran dit lui-même un montant hors limites, dans sa langue : pas la bulle du navigateur.
  const [horsLimites, setHorsLimites] = useState<string | null>(null);

  /* ---- ce que le client a retenu */
  const [retient, setRetient] = useState(false);
  const [codeChoisi, setCodeChoisi] = useState<string | null>(null);
  const [avecTva, setAvecTva] = useState(true);
  const [assiettes, setAssiettes] = useState<Record<string, string>>({});
  /** Un champ qu'on masque ne garde pas une saisie illisible : il reviendrait vide. */
  const masquer = (...familles: string[]) =>
    setAssiettes((a) =>
      Object.fromEntries(Object.entries(a).filter(([f, v]) => v || !familles.includes(f))),
    );
  const [certificat, setCertificat] = useState({ reference: "", le: "" });
  const [possibles, setPossibles] = useState<ReglementHonoraires["possibles"]>([]);
  const surLImpot = possibles.filter((p) => p.famille === "ir");
  const surLaTva = possibles.find((p) => p.famille === "tva");
  const code = codeChoisi ?? (surLImpot.find((p) => p.parDefaut) ?? surLImpot[0])?.code ?? "";
  const retenues = !retient
    ? []
    : [
        ...(code ? [{ code, assiette: assiettes["ir"] || null }] : []),
        ...(surLaTva && avecTva
          ? [{ code: surLaTva.code, assiette: assiettes["tva"] || null }]
          : []),
      ];
  const reglement = useQuery({
    queryKey: ["cab-hono-reglement", facture.id, date, montantSaisi, retenues, locale],
    queryFn: () =>
      office().honoraires.calculerReglement({
        factureId: facture.id,
        encaisseLe: date,
        regle: montantSaisi,
        retenues,
        locale,
      }),
    enabled: !rendre && date !== "" && refusDuMontant(montantSaisi, reste) === null,
    placeholderData: keepPreviousData,
    retry: false,
    // Un règlement inscrit change le calcul suivant : rien ne se garde d'une ouverture à l'autre.
    gcTime: 0,
  });
  useEffect(() => {
    if (reglement.data) setPossibles(reglement.data.possibles);
  }, [reglement.data]);
  const calcule = retenues.length > 0 ? reglement.data : undefined;
  // Tant que la base n'a pas répondu à CETTE saisie, rien ne part.
  const enAttente = retenues.length > 0 && (reglement.isPlaceholderData || !reglement.isSuccess);

  // Un mouvement part une fois (E-01) : le verrou se pose au clic, il se lève à la réponse.
  const enregistrer = useGesteUnique({
    mutationFn: async () => {
      const commun = { factureId: facture.id, moyen, reference: reference.trim() || null };
      if (rendre) {
        await office().honoraires.rendre({ ...commun, montant: montantSaisi, renduLe: date });
        return;
      }
      await office().honoraires.encaisser({
        ...commun,
        montant: calcule ? calcule.argent : montantSaisi,
        encaisseLe: date,
        ...(calcule
          ? {
              retenues: calcule.retenues.map((r) => ({ code: r.code, assiette: r.assiette })),
              certificat:
                certificat.reference.trim() || certificat.le
                  ? { reference: certificat.reference.trim(), le: certificat.le }
                  : null,
            }
          : {}),
      });
    },
    onSuccess: onFait,
    onError: onErreur,
  });
  const champAssiette = (famille: string) => (
    <label className="block">
      <span className={ETIQUETTE}>{t("cab.hono.retenue.assiette")}</span>
      <ChampDecimal
        valeur={
          assiettes[famille] ?? calcule?.retenues.find((r) => r.famille === famille)?.assiette ?? ""
        }
        onChange={(saisie) => setAssiettes((a) => ({ ...a, [famille]: saisie }))}
        // Vidé puis quitté, le champ reprend l'assiette calculée ; vidé, il attend la frappe.
        // Illisible, il garde ce qui est tapé : l'envoi s'y arrête.
        onBlur={(e) => {
          if (resteDansLeChamp(e) || e.target.value.trim()) return;
          setAssiettes((a) => {
            const { [famille]: saisie, ...autres } = a;
            return saisie === "" ? autres : a;
          });
        }}
        className={cn(CHAMP, "num mt-1.5 w-full text-end rtl:text-left")}
      />
    </label>
  );
  const lu = (valeur: string | undefined) =>
    valeur === undefined ? "—" : `${montant(valeur, locale)} ${facture.devise}`;
  const montantRetenu = (famille: string) => (
    <div>
      <p className={ETIQUETTE}>{t("cab.hono.retenue.retenu")}</p>
      <p className="num mt-1.5 py-1.5 text-[12.5px]">
        {lu(calcule?.retenues.find((r) => r.famille === famille)?.montant)}
      </p>
    </div>
  );

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (unChampRefuse(e.currentTarget)) return;
        const refus = refusDuMontant(montantSaisi, reste);
        if (refus === "positif") {
          setHorsLimites(t("refus.honoraires.montant_positif"));
          return;
        }
        if (refus === "trop") {
          setHorsLimites(
            t(rendre ? "refus.honoraires.trop_rendu" : "refus.honoraires.trop_percu", {
              montant: montant(montantSaisi, locale),
              reste: montant(reste, locale),
            }),
          );
          return;
        }
        setHorsLimites(null);
        enregistrer.mutate();
      }}
      noValidate
      className="border-b border-border bg-card p-4"
    >
      <p className={ETIQUETTE}>
        {t(rendre ? "cab.hono.rendre.titre" : "cab.hono.encaisser.titre", {
          reste: `${montant(reste, locale)} ${facture.devise}`,
        })}
      </p>
      <div className="mt-3 grid gap-3 sm:grid-cols-4">
        <label className="block">
          <span className={ETIQUETTE}>{t("cab.hono.col.montant")}</span>
          <ChampDecimal
            required
            valeur={montantSaisi}
            onChange={setMontantSaisi}
            className={cn(CHAMP, "num mt-1.5 w-full text-end rtl:text-left")}
          />
        </label>
        <label className="block">
          <span className={ETIQUETTE}>{t("cab.hono.col.date")}</span>
          <input
            type="date"
            required
            min={depuis}
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className={cn(CHAMP, "num mt-1.5 w-full")}
          />
        </label>
        <label className="block">
          <span className={ETIQUETTE}>{t("cab.hono.col.moyen")}</span>
          <select
            value={moyen}
            onChange={(e) => setMoyen(e.target.value)}
            className={cn(CHAMP, "mt-1.5 w-full")}
          >
            {Object.entries(MOYENS).map(([code, cle]) => (
              <option key={code} value={code}>
                {t(cle)}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={ETIQUETTE}>{t("cab.hono.encaisser.reference")}</span>
          <input
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            className={cn(CHAMP, "mt-1.5 w-full")}
          />
        </label>
      </div>

      {possibles.length > 0 ? (
        <fieldset className="mt-4 border-t border-border pt-3">
          <label className="flex items-center gap-2 text-[12.5px]">
            <input
              type="checkbox"
              checked={retient}
              onChange={(e) => {
                setRetient(e.target.checked);
                masquer("ir", "tva");
              }}
            />
            {t("cab.hono.retenue")}
          </label>
          {retient ? (
            <>
              <p className="mt-1 text-[11px] text-muted-foreground">{t("cab.hono.retenue.lede")}</p>
              {surLImpot.length > 0 ? (
                <div className="mt-3 grid gap-3 sm:grid-cols-4">
                  <label className="block sm:col-span-2">
                    <span className={ETIQUETTE}>{t("cab.hono.retenue.source")}</span>
                    <select
                      value={code}
                      onChange={(e) => {
                        setCodeChoisi(e.target.value);
                        if (!e.target.value) masquer("ir");
                      }}
                      className={cn(CHAMP, "mt-1.5 w-full")}
                    >
                      {surLImpot.map((p) => (
                        <option key={p.code} value={p.code}>
                          {tauxLisible(p.taux, locale)} · {p.libelle}
                        </option>
                      ))}
                      <option value="">—</option>
                    </select>
                  </label>
                  {code ? champAssiette("ir") : null}
                  {code ? montantRetenu("ir") : null}
                </div>
              ) : null}
              {surLaTva ? (
                <div className="mt-3 grid gap-3 sm:grid-cols-4">
                  <label className="flex items-center gap-2 self-end py-1.5 text-[12.5px] sm:col-span-2">
                    <input
                      type="checkbox"
                      checked={avecTva}
                      onChange={(e) => {
                        setAvecTva(e.target.checked);
                        masquer("tva");
                      }}
                    />
                    <span>
                      {t("cab.hono.retenue.tva")}{" "}
                      <span className="num">{tauxLisible(surLaTva.taux, locale)}</span>
                    </span>
                  </label>
                  {avecTva ? champAssiette("tva") : null}
                  {avecTva ? montantRetenu("tva") : null}
                </div>
              ) : null}
              <div className="mt-3 grid gap-3 sm:grid-cols-4">
                <ChampsDuCertificat
                  reference={certificat.reference}
                  le={certificat.le}
                  onReference={(v) => setCertificat((c) => ({ ...c, reference: v }))}
                  onDate={(v) => setCertificat((c) => ({ ...c, le: v }))}
                />
                <div className="sm:col-span-2">
                  <p className={ETIQUETTE}>{t("cab.hono.retenue.argent")}</p>
                  <p className="num mt-1.5 text-[15px] font-medium text-signal-ok">
                    {lu(calcule?.argent)}
                  </p>
                </div>
              </div>
            </>
          ) : null}
        </fieldset>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="submit"
          disabled={enregistrer.isPending || enAttente}
          className={BOUTON_ENCRE}
        >
          {t(rendre ? "cab.hono.rendre" : "cab.hono.encaisser.valider")}
        </button>
        <span className="text-[11px] text-muted-foreground">
          {t(rendre ? "cab.hono.rendre.note" : "cab.hono.encaisser.note")}
        </span>
      </div>
      {(horsLimites ?? (retient && reglement.isError)) ? (
        <p role="alert" className="mt-2 text-[12px] text-signal-stop">
          {horsLimites ?? texteDeLErreur(reglement.error, OU, t("common.error"))}
        </p>
      ) : null}
    </form>
  );
}
