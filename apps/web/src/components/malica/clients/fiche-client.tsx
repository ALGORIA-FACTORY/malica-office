/**
 * La fiche d'un client : un seul endroit, la page de son dossier.
 *
 * Après l'onglet « Dossier », cinq onglets, tout modifiable à tout
 * moment : la société et sa fiche fiscale, le propriétaire et ses places, le
 * mandat et les honoraires, l'abonnement, les factures. Un point orange
 * signale ce qui manque. Pour un client nouveau, un seul onglet suffit : trois
 * champs, puis la fiche s'ouvre sur le reste.
 *
 * Rien ne se décide ici : chaque geste passe par une porte de la base, qui
 * refuse ce que la règle refuse (A2, montée et descente, places).
 */
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import {
  Building2,
  CreditCard,
  FileSignature,
  FolderOpen,
  Receipt,
  Users,
  type LucideIcon,
} from "lucide-react";
import { Link } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useId, useRef, useState, type ReactNode } from "react";

import { AdresseAProuver } from "@/components/malica/adresse-du-compte";
import { useAdresseDuCompte } from "@/hooks/use-adresse-du-compte";
import { ChampDecimal } from "@/components/malica/champ-decimal";
import { ChampDuMatricule } from "@/components/malica/champ-du-matricule";
import { BoutonDEnregistrement } from "@/components/malica/bouton-d-enregistrement";
import { useCabinet } from "@/components/malica/cabinet-context";
import { LienDInvitation } from "@/components/malica/lien-d-invitation";
import { VerificationsDuJour } from "@/components/malica/verifications-du-jour";
import { estComptabiliteInterne } from "@/lib/comptabilite-interne";
import { LANGUE_PROPOSEE, LangueDeLInvitation } from "@/components/malica/langue-de-l-invitation";
import { MandatDuClient } from "@/components/malica/honoraires-de-la-comptabilite";
import { LettreAuConfrere } from "@/components/malica/lettre-au-confrere";
import { JourEtMois } from "@/components/malica/jour-et-mois";
import { LectureEnEchec, type LectureSuivie } from "@/components/malica/lecture-en-echec";
import { useMatriculeExamine } from "@/hooks/use-matricule-examine";
import { useMonAcces } from "@/hooks/use-mon-acces";
import { useSuperposition } from "@/hooks/use-superposition";
import { useI18n, type MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { ficheComplete } from "@/lib/etat-des-clients";
import { montant } from "@/lib/lisible";
import { useNotesDHonoraires } from "@/lib/notes-d-honoraires";
import {
  champsDeLaFiche,
  choixDe,
  ficheChangee,
  PARTIEL,
  questionsDeLaForme,
  saisieDepuis,
  type SaisieDeLaFiche,
} from "@/lib/saisie-de-la-fiche";
import { cn } from "@/lib/utils";
import { libelleDuRegime } from "@/lib/libelle-du-regime";
import { office } from "@/verticals/malica-office/composition";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import type {
  ClientSummary,
  EtatDuClient,
  FicheCourante,
  InvitationEnvoyee,
  MandatHonoraires,
  OffreAuCatalogue,
  LangueDInvitation,
} from "@malica/socle/ports/repositories";

const OU = "components/malica/clients/fiche-client";

/**
 * L'abonnement se vend sur le web seulement (`COMMERCE`) : son onglet est un
 * module à part, absent du paquet de l'application installée.
 */
const OngletAbonnement = __COMMERCE__
  ? lazy(() => import("./abonnement-du-client").then((m) => ({ default: m.OngletAbonnement })))
  : null;

/**
 * Le lien d'invitation n'est rendu qu'une fois, à l'envoi. Gardé ici le temps
 * de la session, pour que la fiche le montre juste après l'ajout du client.
 */
const liensRecents = new Map<string, string>();
/**
 * L'invitation refusée à la création d'un client : le client existe, son invitation reste à
 * renvoyer. Gardée ici, elle aussi, pour que sa fiche dise la raison et reprenne l'adresse tapée.
 */
const invitationsARenvoyer = new Map<
  string,
  { email: string; langue: LangueDInvitation; raison: string }
>();
const lienDe = (r: { lien: string | null; jeton: string }) =>
  r.lien ?? `${window.location.origin}/invitation#${r.jeton}`;

export type OngletFiche = "societe" | "acces" | "mandat" | "abo" | "factures";

export const CHAMP =
  "mt-1.5 w-full rounded-lg border border-border bg-background px-3 py-2 text-[13.5px] focus:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const ETIQUETTE = "block text-[11px] font-semibold text-text-2";
const AIDE = "mt-1 block text-[11.5px] leading-[1.45] text-muted-foreground";

/* ------------------------------------------------------------------ tiroir */

function Tiroir({
  titre,
  sousTitre,
  fermer,
  children,
  pied,
}: {
  titre: ReactNode;
  sousTitre?: ReactNode;
  fermer: () => void;
  children: ReactNode;
  pied?: ReactNode;
}) {
  const { t } = useI18n();
  const panneau = useRef<HTMLDivElement | null>(null);
  useSuperposition(true, fermer, panneau);
  return (
    <div className="fixed inset-0 z-50">
      <button
        type="button"
        aria-label={t("cab.cli.fermer")}
        onClick={fermer}
        className="cab-voile absolute inset-0 cursor-default bg-black/30"
      />
      <div
        ref={panneau}
        role="dialog"
        aria-modal="true"
        aria-labelledby="fiche-client-titre"
        className="cab-tiroir absolute inset-y-0 end-0 flex w-full max-w-[680px] flex-col border-s border-border bg-card shadow-[-12px_0_40px_rgba(10,10,10,0.12)]"
      >
        <div className="flex items-start justify-between gap-3 px-6 pb-1 pt-5">
          <div className="min-w-0">
            <h2
              id="fiche-client-titre"
              className="truncate text-[21px] font-bold tracking-[-0.01em]"
            >
              {titre}
            </h2>
            {sousTitre ? <div className="mt-1">{sousTitre}</div> : null}
          </div>
          <button
            type="button"
            onClick={fermer}
            aria-label={t("cab.cli.fermer")}
            className="h-9 w-9 shrink-0 rounded-lg border border-border text-[18px] leading-none hover:bg-accent"
          >
            ×
          </button>
        </div>
        {children}
        {pied ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-6 py-3">
            {pied}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function Onglets({
  onglets,
  courant,
  aller,
}: {
  onglets: ReadonlyArray<{
    id: OngletFiche | "dossier";
    titre: string;
    icone: LucideIcon;
    alerte?: boolean;
    grise?: string | undefined;
    /** L'onglet n'est pas encore ouvert : grisé, non cliquable, « Bientôt ». */
    bientot?: boolean;
  }>;
  courant: OngletFiche | "dossier";
  aller: (o: OngletFiche | "dossier") => void;
}) {
  const { t } = useI18n();
  // Les mêmes pilules que l'en-tête (`cb-onglets`) : un seul langage d'onglets.
  return (
    <div role="tablist" className="cb-onglets cb-onglets-fiche">
      <span className="cb-onglets-piste">
        {onglets.map((o) => {
          const ferme = o.grise !== undefined || o.bientot === true;
          const Icone = o.icone;
          return (
            <button
              key={o.id}
              type="button"
              role="tab"
              className="cb-onglet"
              aria-selected={courant === o.id}
              onClick={() => (ferme ? undefined : aller(o.id))}
              disabled={ferme}
              aria-disabled={ferme || undefined}
              title={o.grise ?? (o.bientot ? t("cab.hono.bientot") : undefined)}
            >
              <Icone size={16} strokeWidth={1.8} aria-hidden />
              {o.titre}
              {o.bientot ? (
                <span className="cb-etiq ko" aria-hidden="true">
                  {t("cab.hono.bientot")}
                </span>
              ) : null}
              {o.alerte && !ferme ? <span aria-hidden className="cb-onglet-alerte" /> : null}
            </button>
          );
        })}
      </span>
    </div>
  );
}

export function Retour({ ok, texte }: { ok: boolean; texte: string | null }) {
  if (!texte) return null;
  return (
    <p
      role={ok ? "status" : "alert"}
      className={cn("text-[12.5px]", ok ? "text-signal-ok" : "text-signal-stop")}
    >
      {texte}
    </p>
  );
}

/* ------------------------------------------------------------ nouveau client */

export function NouveauClient({
  fermer,
  ouvrir,
  annoncer,
}: {
  fermer: () => void;
  /** Le dossier est ouvert : sa fiche prend le relais, sur l'onglet donné. */
  ouvrir: (tenantId: string, onglet: OngletFiche) => void;
  annoncer: (texte: string) => void;
}) {
  const { t } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();
  const [mf, setMf] = useState("");
  const [nom, setNom] = useState("");
  const adresseDuCompte = useAdresseDuCompte({ attendre: true }).data;
  const [email, setEmail] = useState("");
  const [adresse, setAdresse] = useState("");
  const [langue, setLangue] = useState(LANGUE_PROPOSEE);
  const [erreur, setErreur] = useState<string | null>(null);
  const [existant, setExistant] = useState(false);
  // Le matricule s'examine en base dès la frappe (3.8) : une société déjà dans Malica se
  // reconnaît sans attendre la raison sociale ni un clic.
  const { vu, refus, restantes } = useMatriculeExamine(org.id, mf);
  const dejaDansMalica = existant || vu?.societe === "existante";

  const rafraichir = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["cab-clients", org.id] }),
      qc.invalidateQueries({ queryKey: ["cab-etat-clients", org.id] }),
    ]);
  };

  const creer = useMutation({
    mutationFn: async () => {
      const d = await office().identity.ouvrirDossier({
        cabinetTenantId: org.id,
        name: nom.trim(),
        legalId: mf.trim(),
        adresse: adresse.trim() || null,
      });
      if (!email.trim()) return { id: d.id, courriel: null };
      try {
        const inv = await office().identity.inviterContact(d.id, email.trim(), langue);
        liensRecents.set(d.id, lienDe(inv));
        return { id: d.id, courriel: inv.courriel };
      } catch (e) {
        // Le client est créé : le redire par un échec ferait recommencer, et buter sur lui-même.
        invitationsARenvoyer.set(d.id, {
          email: email.trim(),
          langue,
          raison: texteDeLErreur(e, OU, t("common.error")),
        });
        return { id: d.id, courriel: null };
      }
    },
    onSuccess: async (r) => {
      await rafraichir();
      // L'invitation refusée se dit dans la fiche, à côté de l'adresse à corriger.
      if (invitationsARenvoyer.has(r.id)) return ouvrir(r.id, "acces");
      annoncer(
        r.courriel === null
          ? t("cab.cli.nouveau.ok.sans")
          : r.courriel === "envoye"
            ? t("cab.cli.nouveau.ok")
            : t("cab.cli.nouveau.ok.lien"),
      );
      // Sans courriel parti, le lien est à transmettre : la fiche l'ouvre.
      ouvrir(r.id, r.courriel === null || r.courriel === "envoye" ? "mandat" : "acces");
    },
    onError: (e: unknown) => {
      // Un seul message : la société existante se dit par son encadré.
      const existe = String((e as { message?: string })?.message ?? "").includes(
        "matricule_existant",
      );
      setExistant(existe);
      setErreur(existe ? null : texteDeLErreur(e, OU, t("common.error")));
    },
  });

  const demander = useMutation({
    mutationFn: () => office().identity.proposerMandat(org.id, mf.trim()),
    onSuccess: async () => {
      await rafraichir();
      annoncer(t("cab.cli.nouveau.mandat.ok"));
      fermer();
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  // Une société archivée porte ce matricule (F-04) : elle se réactive par la Tour, ne se recrée pas.
  const archivee = vu?.societe === "archivee";
  // Un e-mail partira au client, ou une demande de mandat à la société : l'adresse se prouve avant.
  const ecrit = email.trim() !== "" || dejaDansMalica;
  const pret =
    mf.trim() !== "" &&
    nom.trim() !== "" &&
    !dejaDansMalica &&
    !archivee &&
    vu?.societe !== "deja_cliente";

  return (
    <Tiroir
      titre={t("cab.cli.nouveau.titre")}
      sousTitre={<p className="text-[12.5px] text-muted-foreground">{t("cab.cli.nouveau.lede")}</p>}
      fermer={fermer}
      pied={
        <>
          <span className="text-[12px] text-muted-foreground">{t("cab.cli.nouveau.requis")}</span>
          <span className="flex gap-2">
            <button type="button" onClick={fermer} className="cab-button cab-button-secondary">
              {t("common.cancel")}
            </button>
            {dejaDansMalica ? null : (
              <button
                type="submit"
                form="nouveau-client"
                disabled={!pret || creer.isPending || (ecrit && adresseDuCompte?.attendue)}
                className="cab-button cab-button-primary"
              >
                {email.trim() ? t("cab.cli.nouveau.creer") : t("cab.cli.nouveau.creer.sans")}
              </button>
            )}
          </span>
        </>
      }
    >
      <form
        id="nouveau-client"
        className="flex-1 space-y-4 overflow-y-auto px-6 py-5"
        onSubmit={(e) => {
          e.preventDefault();
          setErreur(null);
          setExistant(false);
          if (pret && !creer.isPending) creer.mutate();
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className={ETIQUETTE}>{t("cab.cli.champ.mf")} *</span>
            <ChampDuMatricule
              required
              jurisdiction={org.jurisdiction}
              value={mf}
              onChange={setMf}
              className={cn(CHAMP, "num")}
              autoFocus
            />
            <span className={AIDE}>{t("cab.cli.champ.mf.aide")}</span>
          </label>
          <VerificationsDuJour refus={refus} restantes={restantes} ou={OU} />
          {vu?.lettre === "discordante" ? (
            <p role="status" className="text-[12px] text-etat-warn sm:col-span-2">
              {t("cab.cli.matricule.lettre")}
            </p>
          ) : null}
          {vu?.societe === "deja_cliente" ? (
            <p role="status" className="text-[12.5px] text-muted-foreground sm:col-span-2">
              {t("cab.cli.nouveau.dejaCliente")}
            </p>
          ) : null}
          {archivee ? (
            <p
              role="status"
              data-matricule-archive
              className="text-[12.5px] text-etat-warn sm:col-span-2"
            >
              {t("cab.cli.nouveau.archivee")}
            </p>
          ) : null}
          {/* Une société déjà dans Malica : aucun autre champ, une demande de mandat. */}
          {dejaDansMalica ? null : (
            <>
              <label className="block">
                <span className={ETIQUETTE}>{t("cab.cli.champ.nom")} *</span>
                <input
                  required
                  value={nom}
                  onChange={(e) => setNom(e.target.value)}
                  className={CHAMP}
                />
              </label>
              <label className="block">
                <span className={ETIQUETTE}>{t("cab.cli.champ.email")}</span>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className={CHAMP}
                />
                <span className={AIDE}>{t("cab.cli.champ.email.aide")}</span>
              </label>
              {email.trim() ? (
                <LangueDeLInvitation
                  langue={langue}
                  onChange={setLangue}
                  classes={{ champ: "block", titre: ETIQUETTE, liste: CHAMP }}
                />
              ) : null}
              <label className="block">
                <span className={ETIQUETTE}>{t("cab.cli.champ.adresse")}</span>
                <input
                  value={adresse}
                  onChange={(e) => setAdresse(e.target.value)}
                  className={CHAMP}
                />
              </label>
            </>
          )}
        </div>
        {dejaDansMalica ? null : (
          <p className="rounded-lg bg-secondary p-3 text-[12.5px] leading-[1.5] text-text-2">
            {t("cab.cli.nouveau.note")}
          </p>
        )}
        {ecrit ? <AdresseAProuver etat={adresseDuCompte} /> : null}
        <Retour ok={false} texte={erreur} />
        {dejaDansMalica ? (
          <div className="rounded-lg border border-border p-3">
            <p className="text-[12.5px]">{t("cab.cli.nouveau.existant")}</p>
            <button
              type="button"
              disabled={demander.isPending || adresseDuCompte?.attendue}
              onClick={() => demander.mutate()}
              className="cab-button cab-button-secondary mt-2"
            >
              {t("cab.cli.nouveau.demander")}
            </button>
          </div>
        ) : null}
      </form>
    </Tiroir>
  );
}

/* -------------------------------------------------------------- client connu */

/** Ce que la fiche d'un client reçoit, sur la page de son dossier. */
type DonneesDeLaFiche = {
  /** L'offre payée sur la licence partagée, quand la société n'a pas d'abonnement à elle. */
  parLaLicence?: string | null;
  client: ClientSummary;
  /** Absent tant que `lectureDeLEtat` ne l'a pas rendu : rien ne s'affirme à sa place. */
  etat: EtatDuClient | undefined;
  lectureDeLEtat?: LectureSuivie & { readonly isSuccess: boolean };
  mandat: MandatHonoraires | undefined;
  /** L'onglet du mandat dit lui-même sa panne ; ici, elle éteint son point orange. */
  lectureDuMandat?: { readonly isSuccess: boolean };
  offres: readonly OffreAuCatalogue[];
  expert: boolean;
  annoncer: (texte: string) => void;
  societesDeLaLicence: readonly string[];
};

/**
 * Les onglets de la fiche et leur contenu. La page du dossier y ajoute son
 * onglet « Dossier » en tête (maquette du 13/12, fiche complète).
 */
export function ContenuDeLaFiche({
  courant,
  aller,
  dossier,
  ...donnees
}: DonneesDeLaFiche & {
  courant: OngletFiche | "dossier";
  aller: (o: OngletFiche | "dossier") => void;
  /** Le contenu de l'onglet « Dossier », quand la fiche est la page du dossier. */
  dossier?: ReactNode;
}) {
  const { client, etat, mandat, offres, expert, annoncer, societesDeLaLicence } = donnees;
  const parLaLicence = donnees.parLaLicence ?? null;
  const { lectureDeLEtat, lectureDuMandat } = donnees;
  const etatInconnu = !etat && lectureDeLEtat?.isSuccess === false;
  const { t } = useI18n();
  const { org } = useCabinet();
  // Le mandat se fixe avec son droit ; la base refuse les autres.
  const droits = useMonAcces(org.id).data?.droits ?? [];
  // L'onglet « Factures » est celui des notes d'honoraires : éteintes à la
  // tour, il disparaît, et une adresse qui le demandait ouvre la société.
  const notes = useNotesDHonoraires();
  // Le mandat les facture aussi : tant qu'elles sont éteintes, il est « Bientôt » et son
  // adresse ouvre le dossier.
  const onglet: OngletFiche | "dossier" =
    (courant === "factures" || courant === "mandat") && !notes.ouvertes
      ? dossier
        ? "dossier"
        : "societe"
      : courant;
  // La comptabilité interne ne tient ni honoraires ni abonnements : ces onglets
  // restent visibles, grisés, avec la raison (point 2 de la décision du 12 novembre).
  const greyeExterne = estComptabiliteInterne(org) ? t("cab.cli.grise.externe") : undefined;

  const fiche = useQuery({
    queryKey: ["fiche", client.tenantId],
    queryFn: () => office().identity.ficheCourante(client.tenantId),
  });

  return (
    <>
      <Onglets
        courant={onglet}
        aller={aller}
        onglets={[
          ...(dossier
            ? [{ id: "dossier" as const, titre: t("cab.cli.onglet.dossier"), icone: FolderOpen }]
            : []),
          {
            id: "societe",
            titre: t("cab.cli.onglet.societe"),
            icone: Building2,
            alerte: fiche.isSuccess && !ficheComplete(fiche.data),
          },
          {
            id: "acces",
            titre: t("cab.cli.onglet.acces"),
            icone: Users,
            alerte: !etatInconnu && !etat?.dirigeantPresent,
          },
          {
            id: "mandat",
            titre: t("cab.cli.onglet.mandat"),
            icone: FileSignature,
            alerte: !mandat && lectureDuMandat?.isSuccess !== false,
            grise: greyeExterne ?? (notes.lecture.isError ? t("common.error") : undefined),
            // Le mandat facture les honoraires : tant que la tour ne les ouvre pas, « Bientôt ».
            bientot: !notes.ouvertes && !notes.lecture.isError,
          },
          {
            id: "abo",
            titre: t("cab.cli.onglet.abo"),
            icone: CreditCard,
            alerte: !etatInconnu && !etat?.accesStatut && !parLaLicence,
            grise: greyeExterne,
          },
          ...(notes.ouvertes
            ? [
                {
                  id: "factures" as const,
                  titre: t("cab.cli.onglet.factures"),
                  icone: Receipt,
                  grise: greyeExterne,
                },
              ]
            : []),
        ]}
      />
      <LectureEnEchec lectures={[notes.lecture]} ou="components/malica/clients/fiche-client" />
      <div className="pt-6">
        {onglet !== "dossier" && lectureDeLEtat ? (
          <div className="mb-5 empty:hidden">
            <LectureEnEchec lectures={[lectureDeLEtat]} ou={OU} />
          </div>
        ) : null}
        {onglet === "dossier" ? (
          dossier
        ) : greyeExterne && onglet !== "societe" && onglet !== "acces" ? (
          <p className="text-[13px] text-muted-foreground">{t("cab.cli.grise.externe")}</p>
        ) : onglet === "societe" ? (
          <OngletSociete client={client} etat={etat} fiche={fiche} expert={expert} />
        ) : (onglet === "acces" || onglet === "mandat") && client.engagementStatus === "propose" ? (
          // Un mandat seulement demandé : ni accès ni honoraires avant l'acceptation (D-08).
          <p className="text-[13px] text-muted-foreground">
            {t("cab.cli.mandat.demande")} · {t("cab.cli.mandat.attenteSociete")}
          </p>
        ) : etatInconnu && (onglet === "acces" || onglet === "abo") ? (
          lectureDeLEtat?.isError ? null : (
            <p className="text-[13px] text-muted-foreground">{t("common.loading")}</p>
          )
        ) : onglet === "acces" ? (
          <OngletAcces
            client={client}
            etat={etat}
            expert={expert}
            annoncer={annoncer}
            societes={societesDeLaLicence}
          />
        ) : onglet === "mandat" ? (
          droits.includes("honoraires.mandat") ? (
            <>
              <LettreAuConfrere cabinetId={org.id} clientTenantId={client.tenantId} />
              <MandatDuClient clientTenantId={client.tenantId} clientName={client.name} />
            </>
          ) : (
            <p className="text-[13px] text-muted-foreground">{t("cab.cli.reserve.expert")}</p>
          )
        ) : onglet === "abo" ? (
          OngletAbonnement ? (
            <Suspense fallback={<p className="text-muted-foreground">{t("common.loading")}</p>}>
              <OngletAbonnement
                client={client}
                etat={etat}
                catalogue={offres}
                parLaLicence={parLaLicence}
                expert={expert}
                annoncer={annoncer}
              />
            </Suspense>
          ) : (
            <p className="text-[13px] text-muted-foreground">{t("cab.cli.abo.web")}</p>
          )
        ) : (
          <OngletFactures client={client} />
        )}
      </div>
    </>
  );
}

/* --------------------------------------------------- 1. société et fiche */

const AXES_FICHE = [
  { axe: "imposition", champ: "regimeImposition", label: "fiche.champ.imposition" },
  { axe: "tva", champ: "regimeTva", label: "fiche.champ.tva" },
] as const;

/** Une question de la fiche, répondue par un choix du référentiel ou par « à compléter ». */
function Choix({
  label,
  valeur,
  onChange,
  vide,
  options,
  classe,
  aide,
}: {
  label: string;
  valeur: string;
  onChange: (v: string) => void;
  vide: string;
  options: ReadonlyArray<{ code: string; libelle: string }>;
  classe: string;
  aide?: string | undefined;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className={ETIQUETTE}>
        {label}
      </label>
      <select
        id={id}
        value={valeur}
        onChange={(e) => onChange(e.target.value)}
        className={classe}
        aria-describedby={aide ? `${id}-aide` : undefined}
      >
        <option value="">{vide}</option>
        {options.map((o) => (
          <option key={o.code} value={o.code}>
            {o.libelle}
          </option>
        ))}
      </select>
      {aide ? (
        <span id={`${id}-aide`} className={AIDE}>
          {aide}
        </span>
      ) : null}
    </div>
  );
}

function OngletSociete({
  client,
  etat,
  fiche,
  expert,
}: {
  client: ClientSummary;
  etat: EtatDuClient | undefined;
  fiche: UseQueryResult<FicheCourante | null>;
  expert: boolean;
}) {
  const { t } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();
  const [nom, setNom] = useState(client.name);
  const [mf, setMf] = useState(client.legalId ?? "");
  // L'adresse se lit à part, et parfois après l'ouverture : tant qu'elle n'est pas lue, elle ne se
  // saisit pas et la société ne s'enregistre pas, sinon son adresse partirait vide.
  const [adresseSaisie, setAdresse] = useState<string | null>(null);
  const adresse = adresseSaisie ?? etat?.adresse ?? "";
  // Ce que la personne change se pose par-dessus la fiche en place.
  const [change, setChange] = useState<Partial<SaisieDeLaFiche>>({});
  const saisie = { ...saisieDepuis(fiche.data), ...change };
  const poser = (champs: Partial<SaisieDeLaFiche>) =>
    setChange((avant) => ({ ...avant, ...champs }));
  const idCloture = useId();
  const [clotureIncomplete, setClotureIncomplete] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  // Le matricule se fige à la première pièce reçue : la base le dit, par la
  // règle de sa porte. Tant qu'elle n'a pas répondu, le champ reste gris.
  const fige = useQuery({
    queryKey: ["matricule-fige", org.id, client.tenantId],
    queryFn: () => office().identity.matriculeFige(org.id, client.tenantId),
    // Un mandat seulement demandé ne dit rien du dossier : la base refuserait (D-08).
    enabled: expert && client.engagementStatus !== "propose",
  });
  const matriculeFige = fige.data !== false;

  const listeRegimes = useQuery({
    queryKey: ["regimes", org.jurisdiction],
    queryFn: () => office().identity.regimesDisponibles(org.jurisdiction),
  });
  const listeFormes = useQuery({
    queryKey: ["formes", org.jurisdiction],
    queryFn: () => office().identity.formesDisponibles(org.jurisdiction),
  });

  const formes = listeFormes.data ?? [];

  // Figé, le matricule part tel qu'il est en base : il ne peut plus faire
  // refuser le reste de la fiche (recette du 11 novembre 2026, 5.1).
  const legalId = matriculeFige ? (client.legalId ?? "") : mf.trim();
  const societeChange =
    etat !== undefined &&
    (nom.trim() !== client.name ||
      legalId.toUpperCase() !== (client.legalId ?? "").toUpperCase() ||
      (adresse.trim() || null) !== etat.adresse);
  // Rien ne s'enregistre par-dessus une fiche qu'on n'a pas lue.
  const ficheChange = fiche.isSuccess && ficheChangee(saisie, fiche.data);
  const aEnregistrer = (societeChange || ficheChange) && !clotureIncomplete;

  const enregistrer = useMutation({
    mutationFn: async () => {
      if (societeChange) {
        await office().identity.modifierDossier({
          cabinetId: org.id,
          pmeId: client.tenantId,
          nom: nom.trim(),
          legalId,
          adresse: adresse.trim() || null,
        });
      }
      if (ficheChange) {
        await office().identity.etablirFiche({
          tenantId: client.tenantId,
          ...champsDeLaFiche(saisie),
          source: "saisie",
        });
      }
    },
    // Le retour est le bouton lui-même, dans la fiche (l'annonce de la page passait
    // sous le tiroir, recette du 11 novembre) : il se fait coche, et s'éteint tant
    // que rien n'a changé — « Rien n'a changé » n'a plus d'occasion d'être dit.
    onSuccess: async () => {
      setErreur(null);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["fiche", client.tenantId] }),
        qc.invalidateQueries({ queryKey: ["cab-clients", org.id] }),
        qc.invalidateQueries({ queryKey: ["cab-etat-clients", org.id] }),
      ]);
      setChange({});
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  const champ = (complet: boolean) => cn(CHAMP, !complet && "border-etat-warn bg-card");

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (expert && !enregistrer.isPending && aEnregistrer) enregistrer.mutate();
      }}
    >
      <fieldset disabled={!expert} className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className={ETIQUETTE}>{t("cab.cli.champ.nom")}</span>
          <input required value={nom} onChange={(e) => setNom(e.target.value)} className={CHAMP} />
        </label>
        <label className="block">
          <span className={ETIQUETTE}>{t("cab.cli.champ.mf")}</span>
          <ChampDuMatricule
            required
            jurisdiction={org.jurisdiction}
            value={mf}
            onChange={setMf}
            disabled={matriculeFige}
            aria-describedby="fiche-mf-aide"
            className={cn(
              CHAMP,
              "num",
              matriculeFige && "cursor-not-allowed bg-secondary text-text-2",
            )}
          />
          <span id="fiche-mf-aide" className={AIDE}>
            {t(fige.data ? "cab.cli.champ.mf.figeDepuis" : "cab.cli.champ.mf.fige")}
          </span>
        </label>
        <label className="block sm:col-span-2">
          <span className={ETIQUETTE}>{t("cab.cli.champ.adresse")}</span>
          <input
            value={adresse}
            onChange={(e) => setAdresse(e.target.value)}
            disabled={!etat}
            placeholder={etat ? t("cab.cli.a.completer") : "—"}
            className={champ(!etat || adresse.trim() !== "")}
          />
        </label>
        {fiche.isSuccess ? (
          <>
            {AXES_FICHE.map(({ axe, champ: nomDuChamp, label }) => (
              <Choix
                key={axe}
                label={t(label)}
                valeur={saisie[nomDuChamp]}
                onChange={(v) => poser({ [nomDuChamp]: v })}
                vide={t("cab.cli.a.completer")}
                classe={champ(saisie[nomDuChamp] !== "")}
                options={(listeRegimes.data ?? [])
                  .filter((r) => r.axe === axe)
                  .map((r) => ({ code: r.code, libelle: libelleDuRegime(r, t) }))}
              />
            ))}
            {/* Le prorata n'existe que pour une TVA partielle. */}
            {saisie.regimeTva === PARTIEL ? (
              <label className="block">
                <span className={ETIQUETTE}>{t("fiche.champ.prorata")}</span>
                <ChampDecimal
                  decimales={2}
                  borne={{ max: 100, message: t("fiche.aide.prorata") }}
                  valeur={saisie.prorata}
                  onChange={(v) => poser({ prorata: v })}
                  className={cn(champ(saisie.prorata !== ""), "num")}
                />
                <span className={AIDE}>{t("fiche.aide.prorata")}</span>
              </label>
            ) : null}
            <Choix
              label={t("fiche.champ.forme")}
              valeur={saisie.forme}
              onChange={(forme) => poser({ forme })}
              vide={t("cab.cli.a.completer")}
              classe={champ(saisie.forme !== "")}
              options={choixDe(formes, "forme", t)}
            />
            <div>
              <span id={idCloture} className={ETIQUETTE}>
                {t("fiche.champ.cloture")}
              </span>
              <JourEtMois
                valeur={saisie.cloture}
                onChange={(cloture, incomplete) => {
                  poser({ cloture });
                  setClotureIncomplete(incomplete);
                }}
                nomme={idCloture}
                classe={champ(saisie.cloture !== "")}
                rangee="grid grid-cols-[2fr_3fr] gap-2"
              />
              <span className={AIDE}>{t("fiche.aide.clotureJourMois")}</span>
            </div>
            {/* Ce que la forme ouvre décide des échéances de l'année. */}
            {questionsDeLaForme(saisie.forme, formes, t).map((q) => (
              <Choix
                key={q.champ}
                label={q.label}
                valeur={saisie[q.champ]}
                onChange={(v) => poser({ [q.champ]: v })}
                vide={t("cab.cli.a.completer")}
                classe={champ(saisie[q.champ] !== "")}
                options={q.options}
                aide={q.aide}
              />
            ))}
            <Choix
              label={t("fiche.champ.mode")}
              valeur={saisie.mode}
              onChange={(mode) => poser({ mode })}
              vide="—"
              classe={CHAMP}
              options={choixDe(formes, "mode", t)}
            />
            <label className="block">
              <span className={ETIQUETTE}>{t("fiche.champ.secteur")}</span>
              <input
                value={saisie.secteur}
                onChange={(e) => poser({ secteur: e.target.value })}
                className={CHAMP}
              />
            </label>
            <label className="block">
              <span className={ETIQUETTE}>{t("fiche.champ.debut")}</span>
              <input
                type="date"
                value={saisie.debut}
                onChange={(e) => poser({ debut: e.target.value })}
                className={cn(CHAMP, "num")}
              />
            </label>
          </>
        ) : fiche.isPending ? (
          <p className="text-muted-foreground sm:col-span-2">{t("common.loading")}</p>
        ) : null}
      </fieldset>
      <LectureEnEchec lectures={[fiche, listeRegimes, listeFormes, fige]} ou={OU} />
      <p className="text-[12px] leading-[1.5] text-muted-foreground">{t("cab.cli.societe.note")}</p>
      <Retour ok={false} texte={erreur} />
      {expert ? (
        <BoutonDEnregistrement
          libelle={t("cab.cli.enregistrer")}
          fait={t("cab.cli.enregistre")}
          enCours={enregistrer.isPending}
          faitLe={enregistrer.isSuccess ? enregistrer.submittedAt : 0}
          inchange={!aEnregistrer}
          classe="cab-button cab-button-primary"
        />
      ) : (
        <p className="text-[12.5px] text-muted-foreground">{t("cab.cli.reserve.expert")}</p>
      )}
    </form>
  );
}

/* ------------------------------------------------ 2. propriétaire et places */

function OngletAcces({
  client,
  etat,
  expert,
  annoncer,
  societes,
}: {
  client: ClientSummary;
  etat: EtatDuClient | undefined;
  expert: boolean;
  annoncer: (texte: string) => void;
  societes: readonly string[];
}) {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();
  const adresseDuCompte = useAdresseDuCompte({ attendre: true }).data;
  const aRenvoyer = invitationsARenvoyer.get(client.tenantId);
  const [email, setEmail] = useState(aRenvoyer?.email ?? etat?.invitationEmail ?? "");
  const [langue, setLangue] = useState(aRenvoyer?.langue ?? LANGUE_PROPOSEE);
  const [place, setPlace] = useState("");
  const [erreur, setErreur] = useState<string | null>(
    aRenvoyer ? t("cab.cli.nouveau.sansInvitation", { raison: aRenvoyer.raison }) : null,
  );
  const [lien, setLien] = useState<string | null>(liensRecents.get(client.tenantId) ?? null);
  /** La place donnée dont le courriel n'est pas parti : son lien se transmet. */
  const [aTransmettre, setATransmettre] = useState<InvitationEnvoyee | null>(null);
  const paye = etat?.accesStatut === "actif";
  const renvoi = email.trim().toLowerCase() === etat?.invitationEmail?.toLowerCase();

  const rafraichir = () => qc.invalidateQueries({ queryKey: ["cab-etat-clients", org.id] });

  const inviter = useMutation({
    // Un renvoi à la même adresse ne redemande pas la langue : la base reprend la sienne.
    mutationFn: () =>
      office().identity.inviterContact(client.tenantId, email.trim(), renvoi ? undefined : langue),
    onSuccess: async (r) => {
      setErreur(null);
      invitationsARenvoyer.delete(client.tenantId);
      const l = lienDe(r);
      liensRecents.set(client.tenantId, l);
      setLien(l);
      await rafraichir();
      annoncer(
        r.courriel === "envoye"
          ? t("cab.cli.relance.ok", { email: r.email })
          : t("cab.cli.relance.lien"),
      );
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });
  const donner = useMutation({
    mutationFn: () => office().identity.placePourLeClient(org.id, client.tenantId, place.trim()),
    onSuccess: async (r) => {
      setErreur(null);
      setPlace("");
      await rafraichir();
      const nonPartie = r.mode === "donnee" && r.courriel !== "envoye" ? r : null;
      setATransmettre(nonPartie);
      if (!nonPartie)
        annoncer(r.mode === "donnee" ? t("cab.cli.place.donnee") : t("cab.cli.place.suggeree"));
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  const date = (iso: string | null) =>
    iso
      ? new Intl.DateTimeFormat(langueDesNombres(locale), {
          day: "numeric",
          month: "short",
        }).format(new Date(iso))
      : "";
  const jauge =
    etat?.siegesInclus && etat.siegesOccupes !== null
      ? Math.min(100, Math.round((etat.siegesOccupes / Math.max(etat.siegesInclus, 1)) * 100))
      : 0;

  return (
    <div className="space-y-3 text-[13px]">
      {/* le propriétaire principal */}
      <section className="rounded-xl border border-border p-4">
        <h3 className="font-semibold">{t("cab.cli.acces.proprietaire")}</h3>
        {etat?.dirigeantPresent ? (
          <p className="mt-1 text-muted-foreground">
            {t("cab.cli.acces.rejoint", { nom: etat.titulaireNom ?? "—" })}
          </p>
        ) : (
          <>
            <p className="mt-1 text-etat-warn">
              {etat?.invitationEmail
                ? etat.invitationExpiree
                  ? t("cab.cli.acces.expiree", { email: etat.invitationEmail })
                  : t("cab.cli.acces.invite", {
                      email: etat.invitationEmail,
                      date: date(etat.invitationEnvoyee),
                    })
                : t("cab.cli.acces.personne")}
            </p>
            {expert ? <AdresseAProuver etat={adresseDuCompte} /> : null}
            {expert ? (
              <form
                className="mt-3 flex flex-wrap gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (email.trim() && !inviter.isPending) inviter.mutate();
                }}
              >
                <label className="sr-only" htmlFor="acces-email">
                  {t("cab.cli.champ.email")}
                </label>
                <input
                  id="acces-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t("cab.cli.champ.email")}
                  className={cn(CHAMP, "mt-0 min-w-[220px] flex-1")}
                />
                {renvoi ? null : (
                  <LangueDeLInvitation
                    langue={langue}
                    onChange={setLangue}
                    classes={{ titre: "sr-only", liste: cn(CHAMP, "mt-0") }}
                  />
                )}
                <button
                  type="submit"
                  disabled={inviter.isPending || adresseDuCompte?.attendue}
                  className="cab-button cab-button-secondary"
                >
                  {etat?.invitationEmail ? t("cab.cli.relancer") : t("cab.cli.inviter")}
                </button>
              </form>
            ) : null}
            {erreur ? (
              <div className="mt-2">
                <Retour ok={false} texte={erreur} />
              </div>
            ) : null}
            {lien ? (
              <div className="mt-2 flex items-center gap-2">
                <input
                  readOnly
                  value={lien}
                  aria-label={t("cab.cli.lien")}
                  className={cn(CHAMP, "mt-0 num text-[11.5px]")}
                />
                <button
                  type="button"
                  className="cab-button cab-button-secondary"
                  onClick={() => void navigator.clipboard?.writeText(lien)}
                >
                  {t("cab.cli.copier")}
                </button>
              </div>
            ) : null}
          </>
        )}
      </section>

      {/* les sociétés sous sa licence */}
      <section className="rounded-xl border border-border p-4">
        <h3 className="font-semibold">
          {t("cab.cli.acces.societes")}
          {etat?.organisationsIncluses ? (
            <span className="num ms-2 font-normal text-muted-foreground">
              {etat.organisations ?? 1} / {etat.organisationsIncluses}
            </span>
          ) : null}
        </h3>
        <p className="mt-1">{(societes.length ? societes : [client.name]).join(" · ")}</p>
        <p className="mt-1 text-[12px] text-muted-foreground">{t("cab.cli.acces.regroupement")}</p>
      </section>

      {/* les places */}
      <section className="rounded-xl border border-border p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-semibold">
            {t("cab.cli.acces.places")}
            {etat?.siegesInclus !== null && etat?.siegesInclus !== undefined ? (
              <span className="num ms-2 font-normal text-muted-foreground">
                {etat.siegesOccupes ?? 0} / {etat.siegesInclus}
              </span>
            ) : null}
          </h3>
          <span className="text-[12px] text-muted-foreground">
            {etat?.placesEnAttente
              ? `${t("cab.cli.acces.places.attente.n", { count: etat.placesEnAttente })} · `
              : ""}
            {paye ? t("cab.cli.acces.places.paye") : t("cab.cli.acces.places.propose")}
          </span>
        </div>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-secondary">
          <div className="cab-jauge h-1.5 bg-etat-ok" style={{ width: `${jauge}%` }} />
        </div>
        {etat?.dirigeantPresent ? (
          expert ? (
            <form
              className="mt-3 flex flex-wrap gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (place.trim() && !donner.isPending) donner.mutate();
              }}
            >
              <label className="sr-only" htmlFor="place-email">
                {t("cab.cli.acces.place.email")}
              </label>
              <input
                id="place-email"
                type="email"
                required
                value={place}
                onChange={(e) => setPlace(e.target.value)}
                placeholder={t("cab.cli.acces.place.email")}
                className={cn(CHAMP, "mt-0 min-w-[220px] flex-1")}
              />
              <button
                type="submit"
                disabled={donner.isPending}
                className="cab-button cab-button-primary"
              >
                {paye ? t("cab.cli.acces.donner") : t("cab.cli.acces.suggerer")}
              </button>
            </form>
          ) : null
        ) : (
          <p className="mt-2 text-[12.5px] text-muted-foreground">
            {t("cab.cli.acces.places.attente")}
          </p>
        )}
        {aTransmettre ? (
          <div className="mt-3 space-y-2">
            <p role="status" className="text-etat-warn">
              {t("pme.inviterCompta.nonPartie", { email: aTransmettre.email })}
            </p>
            <LienDInvitation
              key={aTransmettre.jeton}
              emis={aTransmettre}
              className="cab-button cab-button-secondary"
            />
          </div>
        ) : null}
        {etat?.dirigeantPresent && erreur ? (
          <div className="mt-2">
            <Retour ok={false} texte={erreur} />
          </div>
        ) : null}
      </section>
    </div>
  );
}

/* -------------------------------------------------------------- 5. factures */

function OngletFactures({ client }: { client: ClientSummary }) {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const droits = useMonAcces(org.id).data?.droits ?? [];
  const factures = useQuery({
    queryKey: ["cab-hono-factures-client", org.id, client.tenantId],
    queryFn: () => office().honoraires.factures(org.id, { clientTenantId: client.tenantId }),
  });
  const date = (iso: string | null) =>
    iso
      ? new Intl.DateTimeFormat(langueDesNombres(locale), {
          day: "numeric",
          month: "short",
          year: "numeric",
          timeZone: "UTC",
        }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`))
      : "";
  if (factures.isPending) return <p className="text-muted-foreground">{t("common.loading")}</p>;
  if (factures.isError)
    return (
      <p role="alert" className="text-signal-stop">
        {texteDeLErreur(factures.error, OU, t("common.error"))}
      </p>
    );
  const liste = factures.data ?? [];
  return (
    <div className="space-y-1 text-[13px]">
      {liste.length === 0 ? (
        <p className="text-muted-foreground">{t("cab.cli.factures.vide")}</p>
      ) : (
        <ul className="divide-y divide-border">
          {liste.map((f) => (
            <li key={f.id}>
              <Link
                to="/cabinet/facture/$factureId"
                params={{ factureId: f.id }}
                className="flex items-baseline justify-between gap-3 py-3 hover:bg-accent/40"
              >
                <span>
                  <span className="num font-medium">
                    {f.numero ?? t("cab.hono.statut.brouillon")}
                  </span>
                  <span className="ms-2 text-muted-foreground">
                    {t(`cab.hono.statut.${f.statut}` as MessageKey)}
                  </span>
                </span>
                <span className="num text-muted-foreground">
                  {montant(f.totalTtc, locale)} {f.devise} · {date(f.emiseLe ?? f.createdAt)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {/* Le prototype : une facture se fait dans Honoraires, où le mandat la prépare. */}
      {droits.includes("honoraires.facturer") ? (
        <Link
          to="/cabinet/honoraires"
          search={{ vue: "facturation" }}
          className="cb-bouton mt-3 inline-flex"
        >
          {t("cab.hono.nouvelle")}
        </Link>
      ) : null}
    </div>
  );
}
