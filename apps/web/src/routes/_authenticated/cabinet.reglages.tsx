/**
 * Les réglages du cabinet — ce qu'il délègue, ce qu'il garde à la main.
 *
 * ============================================================== POURQUOI
 *
 * Deux onglets. « Cabinet et équipe » lit les seuils en base et les défauts
 * du Socle quand rien n'est réglé ; chaque valeur affichée vient d'une
 * requête, jamais d'une constante. « Calendrier des échéances » dit quelles
 * obligations du pack le cabinet suit, par secteur et par exercice, avec
 * quel rappel — et lui laisse ajouter une obligation qui n'existe que pour
 * ses mandats. Le nombre de mandats concernés se compte depuis les fiches.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useId, useMemo, useState } from "react";

import { BoutonDEnregistrement } from "@/components/malica/bouton-d-enregistrement";
import { Fleche } from "@/components/malica/fleche";
import { useMonAcces } from "@/hooks/use-mon-acces";
import { Aide, type ParagrapheDAide } from "@/components/malica/aide";
import { useCabinet, useMalicaPanel } from "@/components/malica/cabinet-context";
import { IntegrationsEtApi } from "@/components/malica/integrations-panel";
import { InviterLEquipe } from "@/components/malica/inviter-l-equipe";
import { RetirerDeLEquipe } from "@/components/malica/retirer-de-l-equipe";
import { ReglagesComptables } from "@/components/malica/reglages-comptables";
import { EmptyState, MalicaNote, SectionTitle, EnTeteCabinet } from "@/components/malica/office-ui";
import {
  definirPanneauParDefaut,
  panneauOuvertParDefaut,
} from "@/components/malica/panneau-malica";
import { useI18n } from "@/i18n";
import type { MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { dateEnChiffres, montant } from "@/lib/lisible";
import { cn } from "@/lib/utils";
import { office } from "@/verticals/malica-office/composition";
import type { ObligationDuCalendrier, ReglagesCabinet } from "@malica/socle/ports/repositories";

export const Route = createFileRoute("/_authenticated/cabinet/reglages")({
  head: () => ({
    meta: [
      { title: "Réglages de la comptabilité — Malica Office" },
      {
        name: "description",
        content:
          "Seuils de supervision, pack de juridiction, ton de Malica, équipe et calendrier des obligations de la comptabilité.",
      },
      { property: "og:title", content: "Réglages de la comptabilité — Malica Office" },
      {
        property: "og:description",
        content: "Seuils, pack, équipe et calendrier des obligations de la comptabilité.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: CabinetReglages,
});

type Onglet = "cabinet" | "comptabilite" | "calendrier" | "integrations";
const TOUTES = "*";
const PERIODICITES: Record<string, MessageKey> = {
  mensuelle: "cab.settings.cal.periodicite.mensuelle",
  trimestrielle: "cab.settings.cal.periodicite.trimestrielle",
  annuelle: "cab.settings.cal.periodicite.annuelle",
};
const TONS: Record<string, MessageKey> = {
  sobre: "cab.settings.ton.sobre",
  chaleureux: "cab.settings.ton.chaleureux",
};
/**
 * Les rappels que le cabinet peut choisir, en jours avant la date limite.
 * Un choix d'écran, pas un défaut : le défaut vient de la base, et il figure
 * toujours dans la liste parce qu'on y ajoute la valeur réglée.
 */
/** Les formes et modes que le référentiel des obligations distingue. */
const VISEES: Record<string, MessageKey> = {
  physique: "cab.settings.cal.vise.physique",
  morale: "cab.settings.cal.vise.morale",
  papier: "cab.settings.cal.vise.papier",
  electronique: "cab.settings.cal.vise.electronique",
};

/** À qui l'obligation s'applique, dans la langue de la personne — ou « tous ». */
function viseeDe(
  o: ObligationDuCalendrier,
  t: (k: MessageKey, v?: Record<string, string | number>) => string,
): string {
  const parts = [o.formeJuridique, o.modeDepot]
    .filter((v): v is string => Boolean(v))
    .map((v) => (VISEES[v] ? t(VISEES[v]!) : v));
  if (o.regime) parts.push(t("cab.settings.cal.vise.regime", { regime: o.regime }));
  return parts.length > 0 ? parts.join(" · ") : t("cab.settings.cal.vise.tous");
}
const RAPPELS = [15, 10, 7, 3];
const OU = "routes/_authenticated/cabinet.reglages";

function CabinetReglages() {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const [onglet, setOnglet] = useState<Onglet>("cabinet");

  useMalicaPanel(<MalicaNote>{t("cab.settings.panel")}</MalicaNote>, [locale]);

  const classeOnglet = (actif: boolean) =>
    cn(
      "whitespace-nowrap border-b-2 py-2.5 text-[12.5px]",
      actif
        ? "border-foreground text-foreground"
        : "border-transparent text-muted-foreground hover:text-foreground",
    );

  return (
    <div className="cab-lisible space-y-8">
      <EnTeteCabinet
        surtitre={<>{t("cab.settings.kicker", { cabinet: org.name })}</>}
        titre={<>{t("cab.settings.title")}</>}
      >
        <nav
          className="cab-defile mt-6 flex gap-5 overflow-x-auto"
          aria-label={t("cab.settings.title")}
        >
          <button
            type="button"
            className={classeOnglet(onglet === "cabinet")}
            aria-current={onglet === "cabinet" ? "page" : undefined}
            onClick={() => setOnglet("cabinet")}
          >
            {t("cab.settings.tab.cabinet")}
          </button>
          <button
            type="button"
            className={classeOnglet(onglet === "comptabilite")}
            aria-current={onglet === "comptabilite" ? "page" : undefined}
            onClick={() => setOnglet("comptabilite")}
          >
            {t("cab.settings.tab.comptabilite")}
          </button>
          <button
            type="button"
            className={classeOnglet(onglet === "calendrier")}
            aria-current={onglet === "calendrier" ? "page" : undefined}
            onClick={() => setOnglet("calendrier")}
          >
            {t("cab.settings.tab.calendrier")}
          </button>
          <button
            type="button"
            className={classeOnglet(onglet === "integrations")}
            aria-current={onglet === "integrations" ? "page" : undefined}
            onClick={() => setOnglet("integrations")}
          >
            {t("cab.settings.tab.integrations")}
          </button>
        </nav>
      </EnTeteCabinet>

      {onglet === "cabinet" ? (
        <CabinetEtEquipe />
      ) : onglet === "comptabilite" ? (
        <Comptabilite />
      ) : onglet === "calendrier" ? (
        <CalendrierDesEcheances />
      ) : (
        <IntegrationsEtApi />
      )}
    </div>
  );
}

/* ====================================================== comptabilité */

/**
 * Les réglages comptables du cabinet (R10) : au pack de sa juridiction, au
 * jour de son fuseau — les décisions valent à partir de lui.
 */
function Comptabilite() {
  const { t } = useI18n();
  const { org } = useCabinet();
  const pack = useQuery({
    queryKey: ["ref-pack", org.jurisdiction],
    queryFn: () => office().referential.activePack(org.jurisdiction),
  });
  const fuseau = useQuery({
    queryKey: ["cab-fuseau", org.id],
    queryFn: () => office().parametrage.fuseauDuCabinet(org.id),
  });
  const erreur = pack.error ?? fuseau.error;
  if (erreur)
    return (
      <p role="alert" className="text-[12.5px] text-signal-stop">
        {texteDeLErreur(erreur, OU, t("common.error"))}
      </p>
    );
  if (pack.data === null) return <EmptyState>{t("reglages.compta.vide")}</EmptyState>;
  // Sans fuseau, le cabinet n'a pas de jour : il le choisit d'abord (onglet du cabinet).
  if (fuseau.data && !fuseau.data.aujourdhui)
    return <EmptyState>{t("cab.settings.fuseau.aucun")}</EmptyState>;
  const jour = fuseau.data?.aujourdhui;
  if (!pack.data || !jour) return null;
  return <ReglagesComptables cabinetId={org.id} packId={pack.data.id} jour={jour} />;
}

/* ====================================================== cabinet et équipe */

/**
 * Le formulaire tel que la base le rend : il sème les champs, et dit si la saisie
 * diffère encore de ce qui est enregistré (rien de changé, rien à enregistrer).
 */
function formulaireDesReglages(r: ReglagesCabinet) {
  return {
    seuilLot: String(Math.round(r.seuilConfianceLot * 100)),
    seuilRevue: String(Math.round(r.seuilConfianceRevue * 100)),
    doubleValidation: r.doubleValidationAuDela ?? "",
    proactives: r.propositionsProactives,
    capacite: String(r.capaciteDossiers),
    ton: r.ton,
    panneau: panneauOuvertParDefaut("cabinet"),
  };
}

function CabinetEtEquipe() {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();

  const reglages = useQuery({
    queryKey: ["cab-reglages", org.id],
    queryFn: () => office().parametrage.reglagesCabinet(org.id),
  });
  const pack = useQuery({
    queryKey: ["ref-pack", org.jurisdiction],
    queryFn: () => office().referential.activePack(org.jurisdiction),
  });
  const plan = useQuery({
    queryKey: ["plan", org.id, null],
    queryFn: () => office().parametrage.plan(org.id, null),
  });
  const membres = useQuery({
    queryKey: ["cab-members", org.id],
    queryFn: () => office().collab.members(org.id),
  });
  const invitations = useQuery({
    queryKey: ["cab-invitations", org.id],
    queryFn: () => office().collab.invitations(org.id),
  });
  const enAttente = (invitations.data ?? []).filter(
    (i) => !i.acceptedAt && i.expiresAt > new Date().toISOString(),
  );
  // Régler, inviter, retirer : la base les réserve à l'expert
  // (`refus.reserve.expert`). L'écran suit la même garde (recette H-01) :
  // rien n'est promis tant que le rôle n'est pas lu.
  const acces = useMonAcces(org.id);
  const expert = acces.data?.role === "expert";

  /* ---- le formulaire, semé une fois depuis la base */
  const [invitation, setInvitation] = useState(false);
  const [seuilLot, setSeuilLot] = useState("");
  const [seuilRevue, setSeuilRevue] = useState("");
  const [doubleValidation, setDoubleValidation] = useState("");
  const [proactives, setProactives] = useState(true);
  const [capacite, setCapacite] = useState("");
  const [ton, setTon] = useState("");
  const [panneau, setPanneau] = useState(true);
  const [seme, setSeme] = useState(false);
  const [edition, setEdition] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    const r = reglages.data;
    if (!r || seme) return;
    const f = formulaireDesReglages(r);
    setSeuilLot(f.seuilLot);
    setSeuilRevue(f.seuilRevue);
    setDoubleValidation(f.doubleValidation);
    setProactives(f.proactives);
    setCapacite(f.capacite);
    setTon(f.ton);
    setPanneau(f.panneau);
    setSeme(true);
  }, [reglages.data, seme]);

  const enregistrer = useMutation({
    // Les réglages lus sont passés en argument : on ne réenregistre jamais
    // sans les avoir lus, et le seuil du conseil — réglé depuis l'écran
    // Conseil — se reconduit tel que la base le rend.
    mutationFn: (courant: ReglagesCabinet) =>
      office().parametrage.definirReglagesCabinet({
        tenantId: org.id,
        seuilConfianceLot: Number(seuilLot) / 100,
        seuilConfianceRevue: Number(seuilRevue) / 100,
        doubleValidationAuDela: doubleValidation.trim() === "" ? null : doubleValidation.trim(),
        propositionsProactives: proactives,
        capaciteDossiers: Number(capacite),
        ton,
        seuilCertitudeConseil: courant.seuilCertitudeConseil,
      }),
    // L'édition se referme quand la coche du bouton a fini (`auRepos`) : refermée
    // aussitôt, le bouton disparaissait avant d'avoir dit que c'était fait.
    onSuccess: async () => {
      setErreur(null);
      definirPanneauParDefaut("cabinet", panneau);
      await qc.invalidateQueries({ queryKey: ["cab-reglages", org.id] });
      setSeme(false);
    },
    onError: (e: unknown) => {
      setErreur(texteDeLErreur(e, OU, t("common.error")));
    },
  });

  const extensions = (plan.data ?? []).filter((c) => c.origine === "cabinet").length;
  // L'équipe se nomme : le nom donné, l'adresse seulement à défaut (4.4).
  const emails = (membres.data ?? []).map((m) => m.nom ?? m.email);

  if (reglages.isPending) {
    return <p className="text-sm text-muted-foreground">{t("common.loading")}</p>;
  }
  if (reglages.isError) {
    return (
      <p role="alert" className="text-[12.5px] text-signal-stop">
        {texteDeLErreur(reglages.error, OU, t("common.error"))}
      </p>
    );
  }
  const courant = reglages.data;
  // Chaque borne se dit, champ par champ : un bouton gris sans raison laissait
  // la personne deviner (500 % pour un seuil, recette du 11 novembre 2026).
  const pourcent = (v: string) => v.trim() !== "" && Number(v) >= 0 && Number(v) <= 100;
  const bornes: string[] = [
    ...(pourcent(seuilLot)
      ? []
      : [t("cab.settings.borne.pourcentage", { champ: t("cab.settings.seuilLot") })]),
    ...(pourcent(seuilRevue)
      ? []
      : [t("cab.settings.borne.pourcentage", { champ: t("cab.settings.seuilRevue") })]),
    ...(Number.isInteger(Number(capacite)) && Number(capacite) >= 1 && capacite.trim() !== ""
      ? []
      : [t("cab.settings.borne.capacite", { champ: t("cab.settings.capacite") })]),
    ...(doubleValidation.trim() === "" || Number(doubleValidation) >= 0
      ? []
      : [t("cab.settings.borne.montant", { champ: t("cab.settings.doubleValidation") })]),
  ];
  const seuilsValides =
    pourcent(seuilLot) && pourcent(seuilRevue) && Number(seuilRevue) <= Number(seuilLot);

  const verrou = !edition || enregistrer.isPending;
  const enBase = formulaireDesReglages(courant);
  const inchange =
    seuilLot === enBase.seuilLot &&
    seuilRevue === enBase.seuilRevue &&
    doubleValidation.trim() === enBase.doubleValidation &&
    proactives === enBase.proactives &&
    capacite === enBase.capacite &&
    ton === enBase.ton &&
    panneau === enBase.panneau;

  return (
    <div className="space-y-8">
      <div className="flex items-center justify-between gap-3">
        <p role="status" className="text-sm text-muted-foreground">
          {expert
            ? t(edition ? "relation.edition" : "relation.consultation")
            : acces.data
              ? t("cab.settings.lectureSeule")
              : null}
        </p>
        {expert && !edition ? (
          <button
            type="button"
            className="border border-foreground px-4 py-2 text-sm font-semibold"
            onClick={() => {
              setErreur(null);
              setEdition(true);
            }}
          >
            {t("relation.modifier")}
          </button>
        ) : null}
      </div>
      {!courant.regle ? (
        <p className="border border-s-2 border-border border-s-marigold bg-card px-3 py-2 text-[12.5px]">
          {t("cab.settings.defauts")}
        </p>
      ) : null}

      <div className="grid min-w-0 gap-6 xl:grid-cols-2">
        {/* ---- supervision */}
        <Groupe
          titre={t("cab.settings.g.supervision")}
          aides={[
            { texte: t("cab.settings.g.supervision.lede") },
            { titre: t("cab.settings.seuilLot"), texte: t("cab.settings.seuilLot.hint") },
            { titre: t("cab.settings.seuilRevue"), texte: t("cab.settings.seuilRevue.hint") },
          ]}
          verrouille={verrou}
        >
          <Ligne label={t("cab.settings.seuilLot")}>
            <Pourcentage
              valeur={seuilLot}
              onChange={setSeuilLot}
              label={t("cab.settings.seuilLot")}
            />
          </Ligne>
          <Ligne label={t("cab.settings.seuilRevue")}>
            <Pourcentage
              valeur={seuilRevue}
              onChange={setSeuilRevue}
              label={t("cab.settings.seuilRevue")}
            />
          </Ligne>
        </Groupe>

        {/* ---- pack */}
        <Groupe
          titre={t("cab.settings.g.pack")}
          aides={[
            { texte: t("cab.settings.g.pack.lede") },
            { titre: t("cab.settings.packActif"), texte: t("cab.settings.packActif.hint") },
            { titre: t("cab.settings.extensions"), texte: t("cab.settings.extensions.hint") },
          ]}
          verrouille={verrou}
        >
          <Ligne label={t("cab.settings.packActif")}>
            <span className="num text-[13px]">
              {pack.data
                ? `${org.jurisdiction} ${pack.data.version}`
                : t("cab.settings.packActif.absent")}
            </span>
          </Ligne>
          <Ligne label={t("cab.settings.extensions")}>
            <span className="num text-[13px]">{plan.isPending ? "…" : extensions}</span>
          </Ligne>
        </Groupe>

        {/* ---- Malica */}
        <Groupe
          titre={t("cab.settings.g.malica")}
          aides={[
            { texte: t("cab.settings.g.malica.lede") },
            { titre: t("cab.settings.panneau"), texte: t("cab.settings.panneau.hint") },
            { titre: t("cab.settings.proactives"), texte: t("cab.settings.proactives.hint") },
            { titre: t("cab.settings.ton"), texte: t("cab.settings.ton.hint") },
          ]}
          verrouille={verrou}
        >
          <Ligne label={t("cab.settings.panneau")}>
            <Interrupteur
              actif={panneau}
              label={t("cab.settings.panneau")}
              onChange={(v) => {
                setPanneau(v);
              }}
            />
          </Ligne>
          <Ligne label={t("cab.settings.proactives")}>
            <Interrupteur
              actif={proactives}
              label={t("cab.settings.proactives")}
              onChange={setProactives}
            />
          </Ligne>
          <Ligne label={t("cab.settings.ton")}>
            <select
              value={ton}
              onChange={(e) => setTon(e.target.value)}
              aria-label={t("cab.settings.ton")}
              className="border border-border bg-card px-2.5 py-1.5 text-[12.5px]"
            >
              {Object.keys(TONS).map((code) => (
                <option key={code} value={code}>
                  {t(TONS[code]!)}
                </option>
              ))}
            </select>
          </Ligne>
        </Groupe>

        {/* ---- équipe */}
        <Groupe
          titre={t("cab.settings.g.equipe")}
          apres={
            <div className="space-y-3">
              {expert && invitation ? (
                <div id="inviter-l-equipe">
                  <InviterLEquipe fermer={() => setInvitation(false)} />
                </div>
              ) : null}
              {expert ? <RetirerDeLEquipe membres={membres.data ?? []} /> : null}
            </div>
          }
          aides={[
            { texte: t("cab.settings.g.equipe.lede") },
            { titre: t("cab.settings.invitations"), texte: t("cab.settings.invitations.hint") },
            {
              titre: t("cab.settings.doubleValidation"),
              texte: t("cab.settings.doubleValidation.hint"),
            },
            { titre: t("cab.settings.capacite"), texte: t("cab.settings.capacite.hint") },
          ]}
          verrouille={verrou}
        >
          <Ligne label={t("cab.settings.collaborateurs")} hint={emails.join(" · ")}>
            <span className="num text-[13px]">{membres.isPending ? "…" : emails.length}</span>
          </Ligne>
          <Ligne
            label={t("cab.settings.invitations")}
            hint={enAttente.length > 0 ? enAttente.map((i) => i.email).join(" · ") : undefined}
          >
            <span className="flex items-center gap-3">
              <span className="num text-[13px]">
                {invitations.isPending ? "…" : enAttente.length}
              </span>
              {/*
               * Un lien, pas un bouton : inviter ne règle rien, et le verrou
               * des réglages (un `fieldset` désactivé) ne doit pas l'empêcher.
               */}
              {expert ? (
                <a
                  href="#inviter-l-equipe"
                  role="button"
                  aria-expanded={invitation}
                  onClick={(e) => {
                    e.preventDefault();
                    setInvitation(!invitation);
                  }}
                  className="cab-cible border border-border px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] hover:border-foreground"
                >
                  {t("cab.settings.inviter")}
                </a>
              ) : null}
            </span>
          </Ligne>
          <Ligne label={t("cab.settings.doubleValidation")}>
            <span className="flex items-center gap-1.5">
              <input
                type="number"
                min={0}
                step="0.001"
                value={doubleValidation}
                onChange={(e) => setDoubleValidation(e.target.value)}
                aria-label={t("cab.settings.doubleValidation")}
                className="num w-[120px] border border-border bg-card px-2 py-1.5 text-end text-[12.5px]"
              />
              <span className="text-[11px] text-muted-foreground">{org.currency}</span>
            </span>
          </Ligne>
          <Ligne label={t("cab.settings.capacite")}>
            <input
              type="number"
              min={1}
              step={1}
              value={capacite}
              onChange={(e) => setCapacite(e.target.value)}
              aria-label={t("cab.settings.capacite")}
              className="num w-[72px] border border-border bg-card px-2 py-1.5 text-end text-[12.5px]"
            />
          </Ligne>
        </Groupe>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {expert && edition ? (
          <>
            <BoutonDEnregistrement
              libelle={t("cab.settings.enregistrer")}
              fait={t("cab.settings.enregistre")}
              enCours={enregistrer.isPending}
              faitLe={enregistrer.isSuccess ? enregistrer.submittedAt : 0}
              inchange={inchange}
              incomplet={
                !seuilLot || !seuilRevue || !capacite || !ton || !seuilsValides || bornes.length > 0
              }
              onClick={() => enregistrer.mutate(courant)}
              auRepos={() => {
                enregistrer.reset();
                setEdition(false);
              }}
              classe="border border-foreground bg-foreground px-4 py-2.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-background hover:bg-marigold hover:text-foreground disabled:opacity-40"
            />
            <button
              type="button"
              className="border border-border px-4 py-2.5 text-sm"
              disabled={enregistrer.isPending}
              onClick={() => {
                setEdition(false);
                setSeme(false);
                setErreur(null);
              }}
            >
              {t("common.cancel")}
            </button>
          </>
        ) : null}
        {edition && bornes.length > 0 ? (
          <span role="alert" className="text-sm text-signal-stop">
            {bornes.join(" ")}
          </span>
        ) : edition && !seuilsValides ? (
          <span role="alert" className="text-sm text-signal-stop">
            {t("relation.seuilsInvalides")}
          </span>
        ) : null}
        {erreur ? (
          <span role="alert" className="text-[12.5px] text-signal-stop">
            {erreur}
          </span>
        ) : null}
        {courant.doubleValidationAuDela ? (
          <span className="num text-[11px] text-muted-foreground">
            {montant(courant.doubleValidationAuDela, locale)} {org.currency}
          </span>
        ) : null}
      </div>

      <FuseauDuCabinet />
    </div>
  );
}

/**
 * Le fuseau horaire du cabinet (décision du dirigeant, 29 octobre 2026) : le
 * jour du journal, le numéro de ses exports et leur comparaison s'y lisent.
 * Le référentiel de la juridiction livre le défaut ; l'expert l'arrête ici.
 *
 * Quatre cents fuseaux ne se déroulent pas : on TAPE (« Tunis », « Dakar »),
 * la liste propose — le même geste que la saisie d'un compte
 * (`saisie-compte.tsx`). Les autres rôles le lisent sans le changer, et la
 * base refuse de toute façon un autre que l'expert, et un fuseau inconnu.
 */
function FuseauDuCabinet() {
  const { t } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();
  const listeId = useId();
  const fuseau = useQuery({
    queryKey: ["cab-fuseau", org.id],
    queryFn: () => office().parametrage.fuseauDuCabinet(org.id),
  });
  const acces = useMonAcces(org.id);
  const [saisie, setSaisie] = useState<string | null>(null);
  const enregistrer = useMutation({
    mutationFn: (valeur: string | null) =>
      office().parametrage.definirFuseauDuCabinet(org.id, valeur),
    onSuccess: async () => {
      setSaisie(null);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["cab-fuseau", org.id] }),
        qc.invalidateQueries({ queryKey: ["cab-journal-du-jour", org.id] }),
      ]);
    },
  });
  if (!fuseau.data) return null;
  const expert = acces.data?.role === "expert";
  const regle = fuseau.data.regle ? (fuseau.data.fuseau ?? "") : "";
  const valeur = saisie ?? regle;
  const defaut = fuseau.data.defaut
    ? t("cab.settings.fuseau.defaut", { fuseau: fuseau.data.defaut })
    : t("cab.settings.fuseau.aucun");

  return (
    <section className="border border-border bg-card p-4">
      <p className="flex items-center text-[9.5px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
        {t("cab.settings.fuseau.titre")}
        <Aide
          titre={t("cab.settings.fuseau.titre")}
          paragraphes={[{ texte: t("cab.settings.fuseau.lede") }]}
        />
      </p>
      {expert ? (
        <div className="mt-3 grid max-w-xl gap-2">
          <input
            list={listeId}
            value={valeur}
            placeholder={defaut}
            onChange={(e) => setSaisie(e.target.value)}
            aria-label={t("cab.settings.fuseau.titre")}
            className="min-h-[48px] border border-border bg-background px-3 text-[13px]"
          />
          <datalist id={listeId}>
            {Intl.supportedValuesOf("timeZone").map((z) => (
              <option key={z} value={z} />
            ))}
          </datalist>
          <div className="grid grid-cols-2 gap-2">
            {/* Pas « Enregistrer les réglages » : deux boutons du même nom
                sur la page, et un seul enregistrait les réglages. La coche ne
                répond qu'à ce bouton ; « Rétablir » s'annonce à part, plus bas. */}
            <BoutonDEnregistrement
              libelle={t("cab.settings.fuseau.enregistrer")}
              fait={t("cab.settings.enregistre")}
              enCours={enregistrer.isPending}
              faitLe={
                enregistrer.isSuccess && enregistrer.variables !== null
                  ? enregistrer.submittedAt
                  : 0
              }
              inchange={valeur.trim() === regle}
              incomplet={valeur.trim() === ""}
              onClick={() => enregistrer.mutate(valeur.trim())}
              classe="w-full min-h-[48px] border border-foreground bg-foreground px-4 text-[11px] font-semibold uppercase tracking-[0.14em] text-background disabled:opacity-40"
            />
            <button
              type="button"
              disabled={!fuseau.data.regle || enregistrer.isPending}
              onClick={() => enregistrer.mutate(null)}
              className="min-h-[48px] border border-foreground bg-card px-4 text-[11px] font-semibold uppercase tracking-[0.14em] disabled:opacity-40"
            >
              {t("cab.settings.fuseau.retablir")}
            </button>
          </div>
        </div>
      ) : (
        <p className="num mt-3 text-[13px]">{fuseau.data.regle ? fuseau.data.fuseau : defaut}</p>
      )}
      {/* Rétablir le défaut se voit (le champ revient au défaut, le bouton s'éteint) ;
          il s'entend ici, faute de coche sur son propre bouton. */}
      <span className="sr-only" role="status" aria-live="polite">
        {enregistrer.isSuccess && enregistrer.variables === null
          ? t("cab.settings.enregistre")
          : ""}
      </span>
      {enregistrer.isError ? (
        <p role="alert" className="mt-2 text-[12.5px] text-signal-stop">
          {texteDeLErreur(enregistrer.error, OU, t("common.error"))}
        </p>
      ) : null}
    </section>
  );
}

/**
 * Un groupe de réglages. Son explication et celle de chaque réglage
 * s'ouvrent par un seul ⓘ (Wissem, 5 novembre 2026 : « sans trop
 * d'écriture, les explications doivent être dans le i »). Le verrou de la
 * consultation porte sur les champs seulement : un ⓘ dans un `fieldset`
 * désactivé ne s'ouvrirait plus.
 */
function Groupe({
  titre,
  aides,
  verrouille,
  children,
  apres,
}: {
  titre: string;
  aides: ParagrapheDAide[];
  verrouille: boolean;
  children: React.ReactNode;
  /** Un geste qui ne règle rien (inviter) : hors du verrou des réglages. */
  apres?: React.ReactNode;
}) {
  return (
    // `min-w-0` : un élément de grille ne rétrécit pas sous son contenu. Les
    // lignes tronquées (les adresses) l'élargissaient à 686 px sur un écran
    // de 360, et les champs sortaient de l'écran (mesure du 5 novembre 2026).
    <section className="min-w-0 border border-border bg-card">
      <div className="flex items-center border-b border-border px-4 py-3">
        <p className="text-[9.5px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
          {titre}
        </p>
        <Aide titre={titre} paragraphes={aides} />
      </div>
      <fieldset disabled={verrouille} className="min-w-0 disabled:cursor-default">
        <dl className="divide-y divide-border">{children}</dl>
      </fieldset>
      {apres ? <div className="border-t border-border p-3">{apres}</div> : null}
    </section>
  );
}

/** Une ligne : le réglage, et dessous une donnée (les adresses), jamais une explication. */
function Ligne({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string | undefined;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3">
      <div className="min-w-0">
        <dt className="text-[13px]">{label}</dt>
        {hint ? (
          <dd className="mt-0.5 truncate text-[11px] text-muted-foreground">{hint}</dd>
        ) : null}
      </div>
      <dd className="shrink-0">{children}</dd>
    </div>
  );
}

function Pourcentage({
  valeur,
  onChange,
  label,
}: {
  valeur: string;
  onChange: (v: string) => void;
  label: string;
}) {
  return (
    <span className="flex items-center gap-1.5">
      <input
        type="number"
        min={0}
        max={100}
        step={1}
        value={valeur}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label}
        className="num w-[64px] border border-border bg-card px-2 py-1.5 text-end text-[12.5px]"
      />
      <span className="text-[11px] text-muted-foreground">%</span>
    </span>
  );
}

function Interrupteur({
  actif,
  label,
  onChange,
}: {
  actif: boolean;
  label: string;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={actif}
      aria-label={label}
      onClick={() => onChange(!actif)}
      className={cn(
        "relative h-[20px] w-[36px] border transition-colors",
        actif ? "border-foreground bg-foreground" : "border-border bg-card",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "absolute top-[3px] h-[12px] w-[12px] transition-[inset-inline-start]",
          actif ? "bg-marigold" : "bg-border",
        )}
        style={{ insetInlineStart: actif ? "20px" : "3px" }}
      />
    </button>
  );
}

/* ================================================== calendrier des échéances */

function CalendrierDesEcheances() {
  const { t } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();
  const anneeCourante = new Date().getUTCFullYear();
  const exercices = useMemo(
    () => [anneeCourante - 1, anneeCourante, anneeCourante + 1],
    [anneeCourante],
  );
  const [exercice, setExercice] = useState(anneeCourante);
  const [secteur, setSecteur] = useState(TOUTES);
  const [erreur, setErreur] = useState<string | null>(null);

  const secteurs = useQuery({
    queryKey: ["cab-secteurs", org.id],
    queryFn: () => office().parametrage.secteursDuCabinet(org.id),
  });
  const calendrier = useQuery({
    queryKey: ["cab-calendrier", org.id, exercice, secteur],
    queryFn: () => office().parametrage.calendrierCabinet(org.id, exercice, secteur),
  });

  const rafraichir = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["cab-calendrier", org.id] }),
      // Les calendriers des dossiers en dépendent : ils se redérivent.
      qc.invalidateQueries({ queryKey: ["cab-echeances-derivation"] }),
      qc.invalidateQueries({ queryKey: ["cab-echeances"] }),
    ]);

  const regler = useMutation({
    mutationFn: (input: { code: string; active: boolean; rappelJours: number }) =>
      office().parametrage.definirObligation({
        tenantId: org.id,
        code: input.code,
        exercice,
        secteur,
        active: input.active,
        rappelJours: input.rappelJours,
      }),
    onSuccess: async () => {
      setErreur(null);
      await rafraichir();
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  // Qui règle le calendrier : l'expert seul. Les autres le consultent.
  const acces = useMonAcces(org.id);
  const lectureSeule = acces.data?.role !== "expert";

  const rows = calendrier.data ?? [];
  const actives = rows.filter((o) => o.active).length;
  // Une lecture qui échoue se dit ; sinon l'écran ressemblerait à un calendrier vide.
  const echec = calendrier.error ?? secteurs.error ?? null;

  const baseLegale = (o: ObligationDuCalendrier) =>
    o.propre
      ? t("cab.settings.cal.scope.propre")
      : [o.article, o.texteSource].filter(Boolean).join(" · ");
  const jourLimite = (o: ObligationDuCalendrier) =>
    o.echeanceMois
      ? `${String(o.echeanceJour).padStart(2, "0")}/${String(o.echeanceMois).padStart(2, "0")}`
      : String(o.echeanceJour);

  // Les colonnes : l'en-tête au bureau, le nom de chaque valeur sur la carte
  // du téléphone.
  const col = {
    active: t("cab.settings.cal.col.active"),
    obligation: t("cab.settings.cal.col.obligation"),
    legal: t("cab.settings.cal.col.legal"),
    periodicite: t("cab.settings.cal.col.periodicite"),
    jour: t("cab.settings.cal.col.jour"),
    rappel: t("cab.settings.cal.col.rappel"),
    mandats: t("cab.settings.cal.col.mandats"),
  };

  return (
    <div className="space-y-8">
      <p className="max-w-[70ch] text-[13.5px] leading-[1.55] text-text-2">
        {t("cab.settings.cal.lede")}
      </p>
      {lectureSeule && acces.data ? (
        <p className="max-w-[70ch] border-s-2 border-marigold ps-3 text-[12.5px] text-muted-foreground">
          {t("cab.settings.cal.lectureSeule")}
        </p>
      ) : null}

      <div className="flex flex-wrap items-end gap-4">
        <label className="flex flex-col gap-1">
          <span className="text-[9px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            {t("cab.settings.cal.exercice")}
          </span>
          <select
            value={exercice}
            onChange={(e) => setExercice(Number(e.target.value))}
            className="num border border-border bg-card px-2.5 py-1.5 text-[12.5px]"
          >
            {exercices.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[9px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            {t("cab.settings.cal.secteur")}
          </span>
          <select
            value={secteur}
            onChange={(e) => setSecteur(e.target.value)}
            className="border border-border bg-card px-2.5 py-1.5 text-[12.5px]"
          >
            <option value={TOUTES}>{t("cab.settings.cal.general")}</option>
            {(secteurs.data ?? []).map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <p className="text-[12px] text-muted-foreground">
          {secteur === TOUTES
            ? t("cab.settings.cal.lede.general", { exercice })
            : t("cab.settings.cal.lede.secteur", { secteur, exercice })}
        </p>
      </div>

      <section className="space-y-3">
        <SectionTitle
          action={
            <span className="num text-[10.5px] text-muted-foreground">
              {t("cab.settings.cal.resume", {
                count: actives,
                actives,
                total: rows.length,
                exercice,
              })}
            </span>
          }
        >
          {t("cab.settings.cal.titre")}
        </SectionTitle>

        {echec ? (
          <p role="alert" className="text-[12.5px] text-signal-stop">
            {texteDeLErreur(echec, OU, t("common.error"))}
          </p>
        ) : null}
        {erreur ? (
          <p role="alert" className="text-[12.5px] text-signal-stop">
            {erreur}
          </p>
        ) : null}

        {calendrier.isPending ? (
          <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
        ) : rows.length === 0 ? (
          <EmptyState>{t("cab.settings.cal.vide")}</EmptyState>
        ) : (
          <fieldset disabled={lectureSeule} className="contents">
            {/* Au téléphone, une obligation par carte (`cab-table-empile`). */}
            <div className="cab-table-empile overflow-x-auto border border-border bg-card">
              <table className="min-w-full border-collapse text-[12.5px]">
                <caption className="sr-only">{t("cab.settings.cal.titre")}</caption>
                <thead>
                  <tr className="border-b border-foreground">
                    {[
                      col.active,
                      col.obligation,
                      col.legal,
                      col.periodicite,
                      col.jour,
                      col.rappel,
                      col.mandats,
                    ].map((h, i) => (
                      <th
                        key={h}
                        scope="col"
                        className={cn(
                          "px-3 py-2 text-[9.5px] font-semibold uppercase tracking-[0.16em] text-muted-foreground",
                          i >= 4 ? "text-end" : "text-start",
                        )}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((o) => (
                    <tr
                      key={o.code}
                      className={cn(
                        "border-b border-border",
                        o.active ? "" : "text-muted-foreground",
                      )}
                    >
                      <td className="px-3 py-2">
                        <Interrupteur
                          actif={o.active}
                          label={o.libelle}
                          onChange={(v) =>
                            regler.mutate({ code: o.code, active: v, rappelJours: o.rappelJours })
                          }
                        />
                      </td>
                      <td className="px-3 py-2">
                        <span className="block font-medium">{o.libelle}</span>
                        <span
                          className={cn(
                            "block text-[10.5px]",
                            o.propre ? "text-marigold-on-paper" : "text-muted-foreground",
                          )}
                        >
                          {o.propre
                            ? t("cab.settings.cal.scope.propre")
                            : o.secteur === TOUTES
                              ? t("cab.settings.cal.scope.toutes")
                              : t("cab.settings.cal.scope.secteur")}
                        </span>
                        {/* Trois « Déclaration mensuelle TVA » ne se distinguent que
                          par qui elles visent : la forme, le mode de dépôt, le régime. */}
                        {o.propre ? null : (
                          <span className="block text-[10.5px] text-muted-foreground">
                            {viseeDe(o, t)}
                          </span>
                        )}
                      </td>
                      <td data-label={col.legal} className="px-3 py-2" title={o.regle}>
                        <span className="num block text-[11px] text-signal-info">
                          {baseLegale(o)}
                        </span>
                        <span className="block max-w-[34ch] text-[10.5px] leading-[1.35] text-muted-foreground">
                          {o.regle}
                        </span>
                      </td>
                      <td data-label={col.periodicite} className="whitespace-nowrap px-3 py-2">
                        {PERIODICITES[o.periodicite]
                          ? t(PERIODICITES[o.periodicite]!)
                          : o.periodicite}
                      </td>
                      <td
                        data-label={col.jour}
                        className="num whitespace-nowrap px-3 py-2 text-end"
                      >
                        {jourLimite(o)}
                      </td>
                      <td data-label={col.rappel} className="whitespace-nowrap px-3 py-2 text-end">
                        <select
                          value={o.rappelJours}
                          disabled={!o.active}
                          aria-label={col.rappel}
                          onChange={(e) =>
                            regler.mutate({
                              code: o.code,
                              active: o.active,
                              rappelJours: Number(e.target.value),
                            })
                          }
                          className="num border border-border bg-card px-1.5 py-1 text-[11px] disabled:opacity-50"
                        >
                          {[...new Set([...RAPPELS, o.rappelJours])]
                            .sort((a, b) => b - a)
                            .map((j) => (
                              <option key={j} value={j}>
                                {t("cab.settings.cal.rappel.j", { days: j })}
                              </option>
                            ))}
                        </select>
                      </td>
                      <td
                        data-label={col.mandats}
                        className="num whitespace-nowrap px-3 py-2 text-end"
                      >
                        {o.mandats}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </fieldset>
        )}
      </section>

      {/* Le calendrier du cabinet est une décision de l'expert : la base le
          refuse à tout autre rôle (ANO-012), l'écran ne le propose pas. */}
      {lectureSeule ? null : (
        <>
          <ObligationPropre secteur={secteur} onAjoutee={rafraichir} />
          <ReportsExceptionnels obligations={rows} onChange={rafraichir} />
        </>
      )}
    </div>
  );
}

/**
 * Les reports exceptionnels : une prorogation de l'administration, un report
 * accordé pour une période. La date légale ne change pas ; le calendrier des
 * dossiers suit la date reportée, et la date légale reste affichée à côté.
 */
function ReportsExceptionnels({
  obligations,
  onChange,
}: {
  obligations: ObligationDuCalendrier[];
  onChange: () => Promise<unknown>;
}) {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();
  const [code, setCode] = useState("");
  const [periode, setPeriode] = useState("");
  const [date, setDate] = useState("");
  const [motif, setMotif] = useState("");
  const [source, setSource] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  const reports = useQuery({
    queryKey: ["cab-reports", org.id],
    queryFn: () => office().parametrage.reportsDuCabinet(org.id),
  });
  // Une obligation ne paraît qu'une fois, même déclinée par forme ou par mode.
  const choix = useMemo(() => {
    const vus = new Map<string, string>();
    for (const o of obligations) if (!vus.has(o.code)) vus.set(o.code, o.libelle);
    return [...vus.entries()].sort((a, b) => a[1].localeCompare(b[1], locale));
  }, [obligations, locale]);

  const apres = async () => {
    await qc.invalidateQueries({ queryKey: ["cab-reports", org.id] });
    await onChange();
  };
  const poser = useMutation({
    mutationFn: () =>
      office().parametrage.poserReport({
        tenantId: org.id,
        code,
        periode: periode.trim(),
        nouvelleDate: date,
        motif: motif.trim(),
        source: source.trim() || null,
      }),
    onSuccess: async () => {
      setErreur(null);
      setMessage(t("cab.settings.cal.reports.pose"));
      setPeriode("");
      setDate("");
      setMotif("");
      setSource("");
      await apres();
    },
    onError: (e: unknown) => {
      setMessage(null);
      setErreur(texteDeLErreur(e, OU, t("common.error")));
    },
  });
  const retirer = useMutation({
    mutationFn: (id: string) => office().parametrage.retirerReport(org.id, id),
    onSuccess: apres,
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  const pret = code !== "" && periode.trim() !== "" && date !== "" && motif.trim() !== "";
  const champ =
    "border border-border bg-card px-2.5 py-1.5 text-[12.5px] focus:outline-none focus-visible:ring-1 focus-visible:ring-ring";
  const etiquette = "text-[9px] font-semibold uppercase tracking-[0.18em] text-muted-foreground";
  const lignes = reports.data ?? [];

  return (
    <section className="space-y-3">
      <SectionTitle aide={t("cab.settings.cal.reports.lede")}>
        {t("cab.settings.cal.reports.titre")}
      </SectionTitle>

      {reports.isError ? (
        <p role="alert" className="text-[12.5px] text-signal-stop">
          {texteDeLErreur(reports.error, OU, t("common.error"))}
        </p>
      ) : null}
      {lignes.length === 0 ? (
        <EmptyState>{t("cab.settings.cal.reports.vide")}</EmptyState>
      ) : (
        <ul className="divide-y divide-border border border-border bg-card">
          {lignes.map((r) => (
            <li
              key={r.id}
              className="flex flex-wrap items-baseline justify-between gap-3 px-3 py-2.5"
            >
              <div className="min-w-0">
                <p className="text-[13px] font-medium">
                  {r.libelle ?? r.code}{" "}
                  <span className="num text-[11px] font-normal text-muted-foreground">
                    {r.periode} <Fleche /> {dateEnChiffres(r.nouvelleDate, locale)}
                  </span>
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {t(`cab.settings.cal.reports.origine.${r.origine}`)} · {r.motif}
                  {r.source ? ` · ${r.source}` : ""}
                </p>
              </div>
              {r.origine === "report_cabinet" ? (
                <button
                  type="button"
                  disabled={retirer.isPending}
                  onClick={() => retirer.mutate(r.id)}
                  className="border border-border px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] hover:border-foreground disabled:opacity-40"
                >
                  {t("common.retirer")}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <div className="border border-s-2 border-border border-s-marigold bg-card p-4">
        <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-[2fr_1fr_1fr]">
          <label className="flex flex-col gap-1">
            <span className={etiquette}>{t("cab.settings.cal.reports.obligation")}</span>
            <select value={code} onChange={(e) => setCode(e.target.value)} className={champ}>
              <option value="" />
              {choix.map(([c, l]) => (
                <option key={c} value={c}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className={etiquette}>{t("common.periode")}</span>
            <input
              value={periode}
              onChange={(e) => setPeriode(e.target.value)}
              placeholder={t("cab.settings.cal.reports.periode.aide")}
              className={cn(champ, "num")}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className={etiquette}>{t("cab.settings.cal.reports.date")}</span>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className={cn(champ, "num")}
            />
          </label>
          <label className="flex flex-col gap-1 sm:col-span-2 xl:col-span-2">
            <span className={etiquette}>{t("common.motif")}</span>
            <input value={motif} onChange={(e) => setMotif(e.target.value)} className={champ} />
          </label>
          <label className="flex flex-col gap-1">
            <span className={etiquette}>{t("common.source")}</span>
            <input
              value={source}
              onChange={(e) => setSource(e.target.value)}
              placeholder={t("cab.settings.cal.reports.source.aide")}
              className={champ}
            />
          </label>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={!pret || poser.isPending}
            onClick={() => poser.mutate()}
            className="border border-foreground px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.14em] hover:bg-foreground hover:text-background disabled:opacity-40"
          >
            {t("cab.settings.cal.reports.poser")}
          </button>
          {message ? <span className="text-[12.5px] text-signal-ok">{message}</span> : null}
          {erreur ? (
            <span role="alert" className="text-[12.5px] text-signal-stop">
              {erreur}
            </span>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function ObligationPropre({
  secteur,
  onAjoutee,
}: {
  secteur: string;
  onAjoutee: () => Promise<unknown>;
}) {
  const { t } = useI18n();
  const { org } = useCabinet();
  const [libelle, setLibelle] = useState("");
  const [periodicite, setPeriodicite] = useState("mensuelle");
  const [jour, setJour] = useState("");
  const [mois, setMois] = useState("");
  const [regle, setRegle] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  const creer = useMutation({
    mutationFn: () =>
      office().parametrage.creerObligationPropre({
        tenantId: org.id,
        libelle: libelle.trim(),
        periodicite,
        echeanceJour: Number(jour),
        echeanceMois: periodicite === "annuelle" ? Number(mois) : null,
        regle: regle.trim(),
        secteur,
      }),
    onSuccess: async () => {
      setErreur(null);
      setMessage(t("cab.settings.cal.propre.ajoutee"));
      setLibelle("");
      setJour("");
      setMois("");
      setRegle("");
      await onAjoutee();
    },
    onError: (e: unknown) => {
      setMessage(null);
      setErreur(texteDeLErreur(e, OU, t("common.error")));
    },
  });

  const pret =
    libelle.trim() !== "" &&
    regle.trim() !== "" &&
    jour !== "" &&
    (periodicite !== "annuelle" || mois !== "");
  const champ =
    "border border-border bg-card px-2.5 py-1.5 text-[12.5px] focus:outline-none focus-visible:ring-1 focus-visible:ring-ring";

  return (
    <section className="border border-s-2 border-border border-s-marigold bg-card p-4">
      <p className="flex items-center text-[9.5px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
        {t("cab.settings.cal.propre.titre")}
        <Aide
          titre={t("cab.settings.cal.propre.titre")}
          paragraphes={[{ texte: t("cab.settings.cal.propre.lede") }]}
        />
      </p>
      <div className="mt-3 grid gap-2.5 sm:grid-cols-2 xl:grid-cols-[2fr_1fr_1fr_1fr]">
        <label className="flex flex-col gap-1">
          <span className="text-[9px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            {t("cab.settings.cal.propre.libelle")}
          </span>
          <input value={libelle} onChange={(e) => setLibelle(e.target.value)} className={champ} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[9px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            {t("cab.settings.cal.col.periodicite")}
          </span>
          <select
            value={periodicite}
            onChange={(e) => setPeriodicite(e.target.value)}
            className={champ}
          >
            {Object.keys(PERIODICITES).map((p) => (
              <option key={p} value={p}>
                {t(PERIODICITES[p]!)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[9px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            {t("cab.settings.cal.propre.jour")}
          </span>
          <input
            type="number"
            min={1}
            max={28}
            value={jour}
            onChange={(e) => setJour(e.target.value)}
            className={cn(champ, "num")}
          />
        </label>
        {periodicite === "annuelle" ? (
          <label className="flex flex-col gap-1">
            <span className="text-[9px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
              {t("cab.settings.cal.propre.mois")}
            </span>
            <input
              type="number"
              min={1}
              max={12}
              value={mois}
              onChange={(e) => setMois(e.target.value)}
              className={cn(champ, "num")}
            />
          </label>
        ) : null}
        <label className="flex flex-col gap-1 sm:col-span-2 xl:col-span-4">
          <span className="text-[9px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            {t("cab.settings.cal.propre.regle")}
          </span>
          <input value={regle} onChange={(e) => setRegle(e.target.value)} className={champ} />
        </label>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={!pret || creer.isPending}
          onClick={() => creer.mutate()}
          className="border border-foreground px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.14em] hover:bg-foreground hover:text-background disabled:opacity-40"
        >
          {t("cab.settings.cal.propre.ajouter")}
        </button>
        {message ? <span className="text-[12.5px] text-signal-ok">{message}</span> : null}
        {erreur ? (
          <span role="alert" className="text-[12.5px] text-signal-stop">
            {erreur}
          </span>
        ) : null}
      </div>
    </section>
  );
}
