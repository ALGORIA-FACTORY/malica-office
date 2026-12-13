/**
 * Comptabilité et équipe — l'onglet des Réglages où la comptabilité se décrit et dit ce
 * qu'elle délègue.
 *
 * ============================================================== POURQUOI
 *
 * L'identité (raison sociale, matricule, adresse) s'ouvre dans une fenêtre de côté, le
 * matricule examiné en base dès la frappe. Les seuils, le ton de Malica et l'équipe se
 * lisent en base, avec les défauts du Socle quand rien n'est réglé ; chaque valeur affichée
 * vient d'une requête, jamais d'une constante. Le calendrier, les règles comptables et les
 * intégrations ont chacun leur onglet (lot 8, 13 décembre 2026).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useId, useState } from "react";

import { BoutonDEnregistrement } from "@/components/malica/bouton-d-enregistrement";
import { cleDuLogo, useLogoDeLOrganisation } from "@/hooks/use-logo-de-l-organisation";
import { useMatriculeExamine } from "@/hooks/use-matricule-examine";
import { useMonAcces } from "@/hooks/use-mon-acces";
import { Aide, type ParagrapheDAide } from "@/components/malica/aide";
import { useCabinet, useMalicaPanel } from "@/components/malica/cabinet-context";
import { ChampDuMatricule } from "@/components/malica/champ-du-matricule";
import {
  BOUTON_PRINCIPAL,
  BOUTON_SECOND,
  CHAMP,
  ETIQUETTE,
  SEGMENT,
  SEGMENT_ACTIF,
  SEGMENT_REPOS,
} from "@/components/malica/dessin-de-fenetre";
import { FenetreLaterale } from "@/components/malica/fenetre-laterale";
import { Interrupteur } from "@/components/malica/interrupteur";
import { InviterLEquipe } from "@/components/malica/inviter-l-equipe";
import { RetirerDeLEquipe } from "@/components/malica/retirer-de-l-equipe";
import { MalicaNote, EnTeteCabinet } from "@/components/malica/office-ui";
import {
  definirPanneauParDefaut,
  panneauOuvertParDefaut,
} from "@/components/malica/panneau-malica";
import { useI18n } from "@/i18n";
import type { MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { oterLeLogo, poserLeLogo } from "@/lib/logo-de-l-organisation";
import { montant } from "@/lib/lisible";
import { cn } from "@/lib/utils";
import { office } from "@/verticals/malica-office/composition";
import type { ParametrageRepository, ReglagesCabinet } from "@malica/socle/ports/repositories";

export const Route = createFileRoute("/_authenticated/cabinet/reglages")({
  head: () => ({
    meta: [
      { title: "Réglages de la comptabilité — Malica Office" },
      {
        name: "description",
        content:
          "Identité, seuils de supervision, pack de juridiction, ton de Malica et équipe de la comptabilité.",
      },
      { property: "og:title", content: "Réglages de la comptabilité — Malica Office" },
      {
        property: "og:description",
        content: "Identité, seuils, pack et équipe de la comptabilité.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: CabinetReglages,
});

const TONS: Record<string, MessageKey> = {
  sobre: "cab.settings.ton.sobre",
  chaleureux: "cab.settings.ton.chaleureux",
};
const OU = "routes/_authenticated/cabinet.reglages";

function CabinetReglages() {
  const { t, locale } = useI18n();
  const { org } = useCabinet();

  useMalicaPanel(<MalicaNote>{t("cab.settings.panel")}</MalicaNote>, [locale]);

  return (
    <div className="cab-lisible space-y-8">
      <EnTeteCabinet
        surtitre={<>{t("cab.settings.kicker", { cabinet: org.name })}</>}
        titre={<>{t("cab.settings.tab.cabinet")}</>}
      />
      <IdentiteDuCabinet />
      <CabinetEtEquipe />
    </div>
  );
}

/* ====================================================== identité */

/**
 * L'identité de la comptabilité : raison sociale, matricule fiscal, adresse. Lue telle que
 * la base la rend ; modifiée dans une fenêtre de côté par l'expert, que la porte
 * `organisation_definir` est seule à admettre. Le matricule s'inscrit une fois, puis ne
 * change plus (`refus.organisation.matricule_fige`) : l'écran le montre figé.
 */
function IdentiteDuCabinet() {
  const { t } = useI18n();
  const { org } = useCabinet();
  const acces = useMonAcces(org.id);
  const [ouverte, setOuverte] = useState(false);
  const expert = acces.data?.role === "expert";
  const vide = <span className="text-muted-foreground">{t("cab.identite.vide")}</span>;

  return (
    <section className="min-w-0 border border-border bg-card">
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <p className="text-[9.5px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
          {t("cab.identite.titre")}
        </p>
        {expert ? (
          <button
            type="button"
            className={BOUTON_SECOND}
            aria-label={`${t("relation.modifier")} · ${t("cab.identite.titre")}`}
            onClick={() => setOuverte(true)}
          >
            {t("relation.modifier")}
          </button>
        ) : null}
      </div>
      <dl className="grid divide-y divide-border sm:grid-cols-3 sm:divide-x sm:divide-y-0 rtl:sm:divide-x-reverse">
        <div className="min-w-0 px-4 py-3">
          <dt className="text-[11px] text-muted-foreground">{t("cab.identite.raisonSociale")}</dt>
          <dd className="mt-0.5 truncate text-[13px]">{org.name}</dd>
        </div>
        <div className="min-w-0 px-4 py-3">
          <dt className="text-[11px] text-muted-foreground">{t("cab.identite.matricule")}</dt>
          <dd className="num mt-0.5 truncate text-[13px]">{org.legalId ?? vide}</dd>
        </div>
        <div className="min-w-0 px-4 py-3">
          <dt className="text-[11px] text-muted-foreground">{t("cab.identite.adresse")}</dt>
          <dd className="mt-0.5 truncate text-[13px]">{org.adresse ?? vide}</dd>
        </div>
      </dl>
      <LogoDuCabinet expert={expert} />
      {ouverte ? <FenetreDIdentite onFermer={() => setOuverte(false)} /> : null}
    </section>
  );
}

/**
 * Le logo, en tête des procès-verbaux imprimés. Le serveur le réduit et le ré-encode ; la
 * porte réserve l'écriture à l'expert (ou aux dirigeants, pour une société).
 */
function LogoDuCabinet({ expert }: { expert: boolean }) {
  const { t } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();
  const champId = useId();
  const { version, adresse } = useLogoDeLOrganisation(org.id);
  const changer = useMutation({
    mutationFn: async (fichier: File | null) => {
      if (fichier) await poserLeLogo(org.id, fichier);
      else await oterLeLogo(org.id);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: cleDuLogo(org.id) }),
  });

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3">
      <div className="min-w-0">
        <p className="text-[11px] text-muted-foreground">{t("cab.identite.logo")}</p>
        {adresse ? (
          <img src={adresse} alt={t("cab.identite.logo")} className="mt-1 max-h-12 max-w-[220px]" />
        ) : (
          <p className="mt-0.5 text-[13px] text-muted-foreground">
            {version ? t("common.loading") : t("cab.identite.vide")}
          </p>
        )}
        {changer.isError ? (
          <p role="alert" className="mt-1 text-[12px] text-signal-stop">
            {texteDeLErreur(changer.error, OU, t("common.error"))}
          </p>
        ) : null}
      </div>
      {expert ? (
        <div className="flex flex-wrap gap-2">
          <label
            htmlFor={champId}
            className={cn(BOUTON_SECOND, "inline-flex cursor-pointer items-center")}
          >
            {t("cab.identite.logo.choisir")}
          </label>
          <input
            id={champId}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            disabled={changer.isPending}
            onChange={(e) => {
              const fichier = e.target.files?.[0];
              e.target.value = "";
              if (fichier) changer.mutate(fichier);
            }}
          />
          {version ? (
            <button
              type="button"
              className={BOUTON_SECOND}
              disabled={changer.isPending}
              onClick={() => changer.mutate(null)}
            >
              {t("cab.identite.logo.retirer")}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function FenetreDIdentite({ onFermer }: { onFermer: () => void }) {
  const { t } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();
  const fige = org.legalId !== null;
  const [nom, setNom] = useState(org.name);
  const [matricule, setMatricule] = useState(org.legalId ?? "");
  const [adresse, setAdresse] = useState(org.adresse ?? "");
  const { vu, incomplet } = useMatriculeExamine(org.id, matricule, !fige);

  const nomChange = nom.trim() !== org.name;
  const matriculeChange = !fige && matricule.trim() !== "";
  const adresseChange = adresse.trim() !== (org.adresse ?? "");

  const enregistrer = useMutation({
    mutationFn: async () => {
      if (nomChange || matriculeChange) {
        await office().identity.definirOrganisation({
          tenantId: org.id,
          name: nom.trim(),
          legalId: fige ? org.legalId : matricule.trim() || null,
          jurisdiction: org.jurisdiction,
        });
      }
      if (adresseChange) await office().identity.poserAdresse(org.id, adresse.trim());
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["my-cabinets"] });
      onFermer();
    },
  });

  return (
    <FenetreLaterale titre={t("cab.identite.titre")} onFermer={onFermer}>
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!enregistrer.isPending) enregistrer.mutate();
        }}
      >
        <label className="block">
          <span className={ETIQUETTE}>{t("cab.identite.raisonSociale")}</span>
          <input
            required
            value={nom}
            onChange={(e) => setNom(e.target.value)}
            className={CHAMP}
            autoComplete="organization"
          />
        </label>
        <label className="block">
          <span className={ETIQUETTE}>{t("cab.identite.matricule")}</span>
          {fige ? (
            <>
              <input readOnly value={matricule} className={`${CHAMP} num bg-muted`} />
              <span className="mt-1 block text-[11.5px] text-muted-foreground">
                {t("cab.identite.matricule.fige")}
              </span>
            </>
          ) : (
            <>
              <ChampDuMatricule
                jurisdiction={org.jurisdiction}
                value={matricule}
                onChange={setMatricule}
                className={`${CHAMP} num`}
              />
              <span role="status" className="mt-1 block text-[11.5px]">
                {vu?.lettre === "discordante" ? (
                  <span className="text-marigold">{t("cab.cli.matricule.lettre")}</span>
                ) : vu ? (
                  <span className="text-signal-ok">{t("cab.identite.matricule.conforme")}</span>
                ) : incomplet ? (
                  <span className="text-muted-foreground">
                    {t("cab.identite.matricule.incomplet")}
                  </span>
                ) : null}
              </span>
            </>
          )}
        </label>
        <label className="block">
          <span className={ETIQUETTE}>{t("cab.identite.adresse")}</span>
          <textarea
            rows={3}
            value={adresse}
            onChange={(e) => setAdresse(e.target.value)}
            className={CHAMP}
            autoComplete="street-address"
          />
        </label>
        {enregistrer.isError ? (
          <p role="alert" className="text-[12.5px] text-signal-stop">
            {texteDeLErreur(enregistrer.error, OU, t("common.error"))}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            className={BOUTON_PRINCIPAL}
            disabled={
              enregistrer.isPending ||
              nom.trim() === "" ||
              !(nomChange || matriculeChange || adresseChange)
            }
          >
            {t("cab.identite.enregistrer")}
          </button>
          <button type="button" className={BOUTON_SECOND} onClick={onFermer}>
            {t("common.cancel")}
          </button>
        </div>
      </form>
    </FenetreLaterale>
  );
}

/* ====================================================== réglages et équipe */

/** Ce que la porte des réglages reçoit. */
type EntreeDesReglages = Parameters<ParametrageRepository["definirReglagesCabinet"]>[0];
type FenetreOuverte = "supervision" | "secondRegard" | "malica" | "capacite";

/**
 * L'entrée de la porte telle que la base l'a rendue : une fenêtre n'en change qu'une part, le
 * reste (dont le seuil du conseil, réglé depuis l'écran Conseil) se reconduit tel quel.
 */
function entreeDepuis(tenantId: string, r: ReglagesCabinet): EntreeDesReglages {
  return {
    tenantId,
    seuilConfianceLot: r.seuilConfianceLot,
    seuilConfianceRevue: r.seuilConfianceRevue,
    doubleValidationAuDela: r.doubleValidationAuDela,
    propositionsProactives: r.propositionsProactives,
    capaciteDossiers: r.capaciteDossiers,
    ton: r.ton,
    seuilCertitudeConseil: r.seuilCertitudeConseil,
  };
}

const enPourcent = (taux: number) => String(Math.round(taux * 100));
const pourcentValide = (v: string) => v.trim() !== "" && Number(v) >= 0 && Number(v) <= 100;

/**
 * Les réglages en lignes : chacune dit sa valeur lue en base, et l'expert l'ouvre dans une
 * fenêtre de côté (maquette du 13 décembre 2026). La base réserve ces écritures à l'expert
 * (`refus.reserve.expert`) ; l'écran suit la même garde, et ne promet rien tant que le rôle
 * n'est pas lu (recette H-01).
 */
function CabinetEtEquipe() {
  const { t, locale } = useI18n();
  const { org } = useCabinet();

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
  const acces = useMonAcces(org.id);
  const expert = acces.data?.role === "expert";
  const [ouverte, setOuverte] = useState<FenetreOuverte | null>(null);
  const fermer = () => setOuverte(null);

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
  const r = reglages.data;
  const etat = (v: boolean) => t(v ? "cab.settings.actif" : "cab.settings.inactif");
  const extensions = (plan.data ?? []).filter((c) => c.origine === "cabinet").length;
  const modifier = (fenetre: FenetreOuverte, titre: string) =>
    expert ? (
      <button
        type="button"
        className={BOUTON_SECOND}
        aria-label={`${t("relation.modifier")} · ${titre}`}
        onClick={() => setOuverte(fenetre)}
      >
        {t("relation.modifier")}
      </button>
    ) : null;

  const titres = {
    supervision: t("cab.settings.g.supervision"),
    secondRegard: t("cab.settings.doubleValidation.titre"),
    malica: t("cab.settings.g.malica"),
    capacite: t("cab.settings.capacite"),
  };

  return (
    <div className="space-y-8">
      <p role="status" className="text-sm text-muted-foreground">
        {!expert && acces.data ? t("cab.settings.lectureSeule") : null}
      </p>
      {!r.regle ? (
        <p className="border border-s-2 border-border border-s-marigold bg-card px-3 py-2 text-[12.5px]">
          {t("cab.settings.defauts")}
        </p>
      ) : null}

      <section className="min-w-0 divide-y divide-border border border-border bg-card">
        <LigneDeReglage
          titre={titres.supervision}
          valeur={`${enPourcent(r.seuilConfianceLot)} % · ${enPourcent(r.seuilConfianceRevue)} %`}
          detail={`${t("cab.settings.seuilLot")} · ${t("cab.settings.seuilRevue")}`}
          aides={[
            { texte: t("cab.settings.g.supervision.lede") },
            { titre: t("cab.settings.seuilLot"), texte: t("cab.settings.seuilLot.hint") },
            { titre: t("cab.settings.seuilRevue"), texte: t("cab.settings.seuilRevue.hint") },
          ]}
          action={modifier("supervision", titres.supervision)}
        />
        <LigneDeReglage
          titre={titres.secondRegard}
          valeur={
            r.doubleValidationAuDela
              ? `${montant(r.doubleValidationAuDela, locale)} ${org.currency}`
              : t("cab.settings.doubleValidation.jamais")
          }
          aides={[{ texte: t("cab.settings.doubleValidation.hint") }]}
          action={modifier("secondRegard", titres.secondRegard)}
        />
        <LigneDeReglage
          titre={titres.malica}
          valeur={TONS[r.ton] ? t(TONS[r.ton]!) : r.ton}
          detail={`${t("cab.settings.proactives")} : ${etat(r.propositionsProactives)} · ${t(
            "cab.settings.panneau",
          )} : ${etat(panneauOuvertParDefaut("cabinet"))}`}
          aides={[
            { texte: t("cab.settings.g.malica.lede") },
            { titre: t("cab.settings.panneau"), texte: t("cab.settings.panneau.hint") },
            { titre: t("cab.settings.proactives"), texte: t("cab.settings.proactives.hint") },
            { titre: t("cab.settings.ton"), texte: t("cab.settings.ton.hint") },
          ]}
          action={modifier("malica", titres.malica)}
        />
        <LigneDeReglage
          titre={titres.capacite}
          valeur={t("cab.settings.capacite.valeur", { count: r.capaciteDossiers })}
          aides={[{ texte: t("cab.settings.capacite.hint") }]}
          action={modifier("capacite", titres.capacite)}
        />
        <LigneDeReglage
          titre={t("cab.settings.g.pack")}
          valeur={
            pack.data
              ? `${org.jurisdiction} ${pack.data.version}`
              : t("cab.settings.packActif.absent")
          }
          detail={`${t("cab.settings.extensions")} : ${plan.isPending ? "…" : extensions}`}
          aides={[
            { texte: t("cab.settings.g.pack.lede") },
            { titre: t("cab.settings.packActif"), texte: t("cab.settings.packActif.hint") },
            { titre: t("cab.settings.extensions"), texte: t("cab.settings.extensions.hint") },
          ]}
        />
      </section>

      <FuseauDuCabinet />
      <EquipeEtAcces expert={expert} />

      {ouverte === "supervision" ? (
        <FenetreSupervision courant={r} titre={titres.supervision} onFermer={fermer} />
      ) : ouverte === "secondRegard" ? (
        <FenetreSecondRegard courant={r} titre={titres.secondRegard} onFermer={fermer} />
      ) : ouverte === "malica" ? (
        <FenetreMalica courant={r} titre={titres.malica} onFermer={fermer} />
      ) : ouverte === "capacite" ? (
        <FenetreCapacite courant={r} titre={titres.capacite} onFermer={fermer} />
      ) : null}
    </div>
  );
}

/** Une ligne de réglage : son titre et son ⓘ, la valeur lue en base, et le geste qui l'ouvre. */
function LigneDeReglage({
  titre,
  valeur,
  detail,
  aides,
  action,
}: {
  titre: string;
  valeur: string;
  detail?: string;
  aides: ParagrapheDAide[];
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div className="min-w-0">
        <p className="flex items-center text-[13px] font-semibold">
          {titre}
          <Aide titre={titre} paragraphes={aides} />
        </p>
        {detail ? (
          <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{detail}</p>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-3">
        <span className="num text-[13px]">{valeur}</span>
        {action}
      </div>
    </div>
  );
}

/**
 * L'écriture partagée des fenêtres : l'entrée lue en base, la part changée par-dessus. La
 * fenêtre se referme quand la coche du bouton a fini (`auRepos`), pas avant : refermée
 * aussitôt, le bouton disparaissait avant d'avoir dit que c'était fait.
 */
function useEnregistrerLesReglages(courant: ReglagesCabinet, apres?: () => void) {
  const { org } = useCabinet();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (part: Partial<EntreeDesReglages>) =>
      office().parametrage.definirReglagesCabinet({ ...entreeDepuis(org.id, courant), ...part }),
    onSuccess: async () => {
      apres?.();
      await qc.invalidateQueries({ queryKey: ["cab-reglages", org.id] });
    },
  });
}

/** La coque d'une fenêtre de réglage : la saisie, ses bornes dites, Enregistrer, Annuler. */
function FenetreDeReglage({
  titre,
  onFermer,
  enregistrer,
  bornes,
  inchange,
  onEnregistrer,
  children,
}: {
  titre: string;
  onFermer: () => void;
  enregistrer: ReturnType<typeof useEnregistrerLesReglages>;
  /** Chaque borne franchie se dit : un bouton gris sans raison laissait deviner (5.2). */
  bornes: string[];
  inchange: boolean;
  onEnregistrer: () => void;
  children: React.ReactNode;
}) {
  const { t } = useI18n();
  return (
    <FenetreLaterale titre={titre} onFermer={onFermer}>
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (bornes.length === 0 && !inchange && !enregistrer.isPending) onEnregistrer();
        }}
      >
        {children}
        {bornes.length > 0 ? (
          <p role="alert" className="text-[12.5px] text-signal-stop">
            {bornes.join(" ")}
          </p>
        ) : null}
        {enregistrer.isError ? (
          <p role="alert" className="text-[12.5px] text-signal-stop">
            {texteDeLErreur(enregistrer.error, OU, t("common.error"))}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <BoutonDEnregistrement
            libelle={t("cab.settings.enregistrer")}
            fait={t("cab.settings.enregistre")}
            enCours={enregistrer.isPending}
            faitLe={enregistrer.isSuccess ? enregistrer.submittedAt : 0}
            inchange={inchange}
            incomplet={bornes.length > 0}
            auRepos={onFermer}
            classe={BOUTON_PRINCIPAL}
          />
          <button
            type="button"
            className={BOUTON_SECOND}
            disabled={enregistrer.isPending}
            onClick={onFermer}
          >
            {t("common.cancel")}
          </button>
        </div>
      </form>
    </FenetreLaterale>
  );
}

interface FenetreProps {
  courant: ReglagesCabinet;
  titre: string;
  onFermer: () => void;
}

function FenetreSupervision({ courant, titre, onFermer }: FenetreProps) {
  const { t } = useI18n();
  const [lot, setLot] = useState(enPourcent(courant.seuilConfianceLot));
  const [revue, setRevue] = useState(enPourcent(courant.seuilConfianceRevue));
  const enregistrer = useEnregistrerLesReglages(courant);
  const bornes = [
    ...(pourcentValide(lot)
      ? []
      : [t("cab.settings.borne.pourcentage", { champ: t("cab.settings.seuilLot") })]),
    ...(pourcentValide(revue)
      ? []
      : [t("cab.settings.borne.pourcentage", { champ: t("cab.settings.seuilRevue") })]),
    ...(pourcentValide(lot) && pourcentValide(revue) && Number(revue) > Number(lot)
      ? [t("relation.seuilsInvalides")]
      : []),
  ];
  return (
    <FenetreDeReglage
      titre={titre}
      onFermer={onFermer}
      enregistrer={enregistrer}
      bornes={bornes}
      inchange={
        lot === enPourcent(courant.seuilConfianceLot) &&
        revue === enPourcent(courant.seuilConfianceRevue)
      }
      onEnregistrer={() =>
        enregistrer.mutate({
          seuilConfianceLot: Number(lot) / 100,
          seuilConfianceRevue: Number(revue) / 100,
        })
      }
    >
      <ChampPourcent label={t("cab.settings.seuilLot")} valeur={lot} onChange={setLot} />
      <ChampPourcent label={t("cab.settings.seuilRevue")} valeur={revue} onChange={setRevue} />
    </FenetreDeReglage>
  );
}

function FenetreSecondRegard({ courant, titre, onFermer }: FenetreProps) {
  const { t } = useI18n();
  const { org } = useCabinet();
  const [auDela, setAuDela] = useState(courant.doubleValidationAuDela !== null);
  const [seuil, setSeuil] = useState(courant.doubleValidationAuDela ?? "");
  const enregistrer = useEnregistrerLesReglages(courant);
  const voulu = auDela ? seuil.trim() : null;
  const bornes =
    auDela && (seuil.trim() === "" || !(Number(seuil) >= 0))
      ? [t("cab.settings.borne.montant", { champ: t("cab.settings.doubleValidation") })]
      : [];
  return (
    <FenetreDeReglage
      titre={titre}
      onFermer={onFermer}
      enregistrer={enregistrer}
      bornes={bornes}
      inchange={voulu === courant.doubleValidationAuDela}
      onEnregistrer={() => enregistrer.mutate({ doubleValidationAuDela: voulu })}
    >
      <div role="radiogroup" aria-label={titre} className="inline-flex border border-border">
        {[false, true].map((v) => (
          <button
            key={String(v)}
            type="button"
            role="radio"
            aria-checked={auDela === v}
            onClick={() => setAuDela(v)}
            className={cn(SEGMENT, auDela === v ? SEGMENT_ACTIF : SEGMENT_REPOS)}
          >
            {t(v ? "cab.settings.doubleValidation.auDela" : "cab.settings.doubleValidation.jamais")}
          </button>
        ))}
      </div>
      {auDela ? (
        <label className="block">
          <span className={ETIQUETTE}>{t("cab.settings.doubleValidation")}</span>
          <span className="flex items-center gap-2">
            <input
              type="number"
              min={0}
              step="0.001"
              value={seuil}
              onChange={(e) => setSeuil(e.target.value)}
              aria-label={t("cab.settings.doubleValidation")}
              className={cn(CHAMP, "num")}
            />
            <span className="mt-1.5 text-[12px] text-muted-foreground">{org.currency}</span>
          </span>
        </label>
      ) : null}
    </FenetreDeReglage>
  );
}

function FenetreMalica({ courant, titre, onFermer }: FenetreProps) {
  const { t } = useI18n();
  const panneauLu = panneauOuvertParDefaut("cabinet");
  const [panneau, setPanneau] = useState(panneauLu);
  const [proactives, setProactives] = useState(courant.propositionsProactives);
  const [ton, setTon] = useState(courant.ton);
  // Le panneau est un choix de cet appareil : il se range une fois la base d'accord.
  const enregistrer = useEnregistrerLesReglages(courant, () =>
    definirPanneauParDefaut("cabinet", panneau),
  );
  return (
    <FenetreDeReglage
      titre={titre}
      onFermer={onFermer}
      enregistrer={enregistrer}
      bornes={[]}
      inchange={
        panneau === panneauLu &&
        proactives === courant.propositionsProactives &&
        ton === courant.ton
      }
      onEnregistrer={() => enregistrer.mutate({ propositionsProactives: proactives, ton })}
    >
      <div className="flex items-center justify-between gap-4">
        <span className="text-[13px]">{t("cab.settings.panneau")}</span>
        <Interrupteur actif={panneau} label={t("cab.settings.panneau")} onChange={setPanneau} />
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-[13px]">{t("cab.settings.proactives")}</span>
        <Interrupteur
          actif={proactives}
          label={t("cab.settings.proactives")}
          onChange={setProactives}
        />
      </div>
      <label className="block">
        <span className={ETIQUETTE}>{t("cab.settings.ton")}</span>
        <select value={ton} onChange={(e) => setTon(e.target.value)} className={CHAMP}>
          {Object.keys(TONS).map((code) => (
            <option key={code} value={code}>
              {t(TONS[code]!)}
            </option>
          ))}
        </select>
      </label>
    </FenetreDeReglage>
  );
}

function FenetreCapacite({ courant, titre, onFermer }: FenetreProps) {
  const { t } = useI18n();
  const [capacite, setCapacite] = useState(String(courant.capaciteDossiers));
  const enregistrer = useEnregistrerLesReglages(courant);
  const valide =
    capacite.trim() !== "" && Number.isInteger(Number(capacite)) && Number(capacite) >= 1;
  return (
    <FenetreDeReglage
      titre={titre}
      onFermer={onFermer}
      enregistrer={enregistrer}
      bornes={valide ? [] : [t("cab.settings.borne.capacite", { champ: titre })]}
      inchange={capacite === String(courant.capaciteDossiers)}
      onEnregistrer={() => enregistrer.mutate({ capaciteDossiers: Number(capacite) })}
    >
      <label className="block">
        <span className={ETIQUETTE}>{titre}</span>
        <input
          type="number"
          min={1}
          step={1}
          value={capacite}
          onChange={(e) => setCapacite(e.target.value)}
          className={cn(CHAMP, "num")}
        />
      </label>
    </FenetreDeReglage>
  );
}

function ChampPourcent({
  label,
  valeur,
  onChange,
}: {
  label: string;
  valeur: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="block">
      <span className={ETIQUETTE}>{label}</span>
      <span className="flex items-center gap-2">
        <input
          type="number"
          min={0}
          max={100}
          step={1}
          value={valeur}
          onChange={(e) => onChange(e.target.value)}
          aria-label={label}
          className={cn(CHAMP, "num")}
        />
        <span className="mt-1.5 text-[12px] text-muted-foreground">%</span>
      </span>
    </label>
  );
}

/**
 * L'équipe et ses accès : qui en est, les invitations en attente, inviter et retirer (à
 * l'expert). Elle rejoindra la page Équipe au lot 9 de la refonte.
 */
function EquipeEtAcces({ expert }: { expert: boolean }) {
  const { t } = useI18n();
  const { org } = useCabinet();
  const [invitation, setInvitation] = useState(false);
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
  // L'équipe se nomme : le nom donné, l'adresse seulement à défaut (4.4).
  const noms = (membres.data ?? []).map((m) => m.nom ?? m.email);
  const titre = t("cab.settings.g.equipe");

  return (
    <section className="min-w-0 border border-border bg-card">
      <div className="flex items-center border-b border-border px-4 py-3">
        <p className="text-[9.5px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
          {titre}
        </p>
        <Aide
          titre={titre}
          paragraphes={[
            { texte: t("cab.settings.g.equipe.lede") },
            { titre: t("cab.settings.invitations"), texte: t("cab.settings.invitations.hint") },
          ]}
        />
      </div>
      <dl className="divide-y divide-border">
        <Ligne label={t("cab.settings.collaborateurs")} hint={noms.join(" · ")}>
          <span className="num text-[13px]">{membres.isPending ? "…" : noms.length}</span>
        </Ligne>
        <Ligne
          label={t("cab.settings.invitations")}
          hint={enAttente.length > 0 ? enAttente.map((i) => i.email).join(" · ") : undefined}
        >
          <span className="flex items-center gap-3">
            <span className="num text-[13px]">
              {invitations.isPending ? "…" : enAttente.length}
            </span>
            {expert ? (
              <button
                type="button"
                aria-expanded={invitation}
                onClick={() => setInvitation(!invitation)}
                className="cab-cible border border-border px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] hover:border-foreground"
              >
                {t("cab.settings.inviter")}
              </button>
            ) : null}
          </span>
        </Ligne>
      </dl>
      {expert ? (
        <div className="space-y-3 border-t border-border p-3">
          {invitation ? (
            <div id="inviter-l-equipe">
              <InviterLEquipe fermer={() => setInvitation(false)} />
            </div>
          ) : null}
          <RetirerDeLEquipe membres={membres.data ?? []} />
        </div>
      ) : null}
    </section>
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
