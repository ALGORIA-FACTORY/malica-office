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
import { useTelephoneDeLaSociete } from "@/hooks/use-telephone-de-la-societe";
import { ChampDecimal } from "@/components/malica/champ-decimal";
import { useCabinet, useMalicaPanel } from "@/components/malica/cabinet-context";
import { ChampDuMatricule } from "@/components/malica/champ-du-matricule";
import { VerificationsDuJour } from "@/components/malica/verifications-du-jour";
import { ChampDuTelephone } from "@/components/malica/champ-du-telephone";
import { EnteteDesReglages } from "@/components/malica/entete-des-reglages";
import {
  BOUTON_PRINCIPAL,
  BOUTON_SECOND,
  CHAMP,
  ETIQUETTE,
  SEGMENT,
  SEGMENT_ACTIF,
  SEGMENT_REPOS,
  SEGMENTS,
} from "@/components/malica/dessin-de-fenetre";
import { FenetreDuGeste } from "@/components/malica/fenetre-du-geste";
import { ListeDeReglages } from "@/components/malica/liste-de-reglages";
import { Interrupteur } from "@/components/malica/interrupteur";
import { MalicaNote } from "@/components/malica/office-ui";
import {
  definirPanneauParDefaut,
  panneauOuvertParDefaut,
} from "@/components/malica/panneau-malica";
import { useI18n } from "@/i18n";
import type { MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { oterLeLogo, poserLeLogo } from "@/lib/logo-de-l-organisation";
import { montant } from "@/lib/lisible";
import { cn, laMoletteDefile } from "@/lib/utils";
import { office } from "@/verticals/malica-office/composition";
import type { ParametrageRepository, ReglagesCabinet } from "@malica/socle/ports/repositories";

export const Route = createFileRoute("/_authenticated/cabinet/reglages")({
  staticData: { titre: "cab.nav.settings" },
  head: () => ({
    meta: [
      {
        name: "description",
        content:
          "Identité, seuils de supervision, pack de juridiction, ton de Malica et équipe de la comptabilité.",
      },
      { property: "og:title", content: "Réglages de la comptabilité — Malica Office" },
      {
        property: "og:description",
        content: "Identité, seuils, règles fiscales et équipe de la comptabilité.",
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
    <div className="cb-page">
      <EnteteDesReglages />
      <ListeDuCabinet />
    </div>
  );
}

/* ====================================================== identité */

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
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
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
  const { vu, incomplet, refus, restantes } = useMatriculeExamine(org.id, matricule, !fige);
  const tel = useTelephoneDeLaSociete(
    org.telephone,
    org.telephonePays,
    org.telephoneAConfirmer ?? false,
  );
  const [essaye, setEssaye] = useState(false);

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
      if (tel.aEnregistrer) {
        await office().identity.poserTelephone({
          tenantId: org.id,
          pays: tel.value.pays,
          saisie: tel.value.saisie,
        });
      }
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["my-cabinets"] });
      onFermer();
    },
  });

  return (
    <FenetreDuGeste titre={t("cab.identite.titre")} onFermer={onFermer}>
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          setEssaye(true);
          if (tel.refuse) return;
          if (!enregistrer.isPending) enregistrer.mutate();
        }}
        noValidate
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
                  <span className="text-etat-warn">{t("cab.cli.matricule.lettre")}</span>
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
        <VerificationsDuJour refus={refus} restantes={restantes} ou={OU} />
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
        <div>
          <ChampDuTelephone
            juridiction={org.jurisdiction}
            value={tel.value}
            onChange={tel.onChange}
            onExamen={tel.onExamen}
            montrerErreur={essaye && tel.refuse}
            variante="ecran"
          />
        </div>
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
              !(nomChange || matriculeChange || adresseChange || tel.aEnregistrer || tel.refuse)
            }
          >
            {t("cab.identite.enregistrer")}
          </button>
          <button type="button" className={BOUTON_SECOND} onClick={onFermer}>
            {t("common.cancel")}
          </button>
        </div>
      </form>
    </FenetreDuGeste>
  );
}

/* ====================================================== réglages et équipe */

/** Ce que la porte des réglages reçoit. */
type EntreeDesReglages = Parameters<ParametrageRepository["definirReglagesCabinet"]>[0];
type FenetreOuverte =
  "identite" | "fuseau" | "logo" | "supervision" | "secondRegard" | "malica" | "capacite";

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
/**
 * La comptabilité, comme l'onglet « Cabinet » de la maquette : une liste. L'identité, le fuseau,
 * le logo et le second regard d'abord, puis la supervision, Malica, la capacité et le pack.
 * Chaque geste ouvre son réglage dans une fenêtre ; l'expert seul modifie.
 */
function ListeDuCabinet() {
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
  const fuseau = useQuery({
    queryKey: ["cab-fuseau", org.id],
    queryFn: () => office().parametrage.fuseauDuCabinet(org.id),
  });
  const { version: logo } = useLogoDeLOrganisation(org.id);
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
  const geste = (fenetre: FenetreOuverte, titre: string, texte = t("relation.modifier")) =>
    expert ? { texte, nom: `${texte} · ${titre}`, onClick: () => setOuverte(fenetre) } : undefined;
  const identiteComplete = !!org.legalId && !!org.adresse;
  const fuseauLu = fuseau.data?.regle ? fuseau.data.fuseau : fuseau.data?.defaut;

  const titres = {
    identite: t("cab.identite.titre"),
    fuseau: t("cab.settings.fuseau.titre"),
    logo: t("cab.identite.logo"),
    supervision: t("cab.settings.g.supervision"),
    secondRegard: t("cab.settings.doubleValidation.titre"),
    malica: t("cab.settings.g.malica"),
    capacite: t("cab.settings.capacite"),
  };

  return (
    <>
      {!expert && acces.data ? (
        <p role="status" className="cb-note">
          {t("cab.settings.lectureSeule")}
        </p>
      ) : null}
      {!r.regle ? (
        <p role="status" className="cb-note" data-ton="am">
          {t("cab.settings.defauts")}
        </p>
      ) : null}

      <ListeDeReglages
        legende={t("cab.settings.tab.cabinet")}
        lignes={[
          {
            cle: "identite",
            titre: org.name,
            precision: [
              org.legalId ?? `${t("cab.identite.matricule")} · ${t("cab.identite.vide")}`,
              org.adresse ?? `${t("cab.identite.adresse")} · ${t("cab.identite.vide")}`,
            ].join(" · "),
            etat: identiteComplete
              ? { texte: t("cab.settings.etat.complet"), ton: "ok" }
              : { texte: t("cab.settings.etat.aFaire"), ton: "am" },
            geste: geste("identite", titres.identite),
          },
          {
            cle: "fuseau",
            titre: titres.fuseau,
            precision: fuseauLu ?? t("cab.settings.fuseau.aucun"),
            etat: fuseau.data
              ? fuseauLu
                ? { texte: t("cab.settings.etat.regle"), ton: "ok" }
                : { texte: t("cab.settings.etat.aFaire"), ton: "am" }
              : undefined,
            geste: geste("fuseau", titres.fuseau),
          },
          {
            cle: "logo",
            titre: titres.logo,
            precision: logo ? undefined : t("cab.identite.vide"),
            etat: logo
              ? { texte: t("cab.settings.etat.ajoute"), ton: "ok" }
              : { texte: t("cab.settings.etat.aFaire"), ton: "am" },
            geste: geste(
              "logo",
              titres.logo,
              t(logo ? "cab.settings.logo.remplacer" : "cab.settings.logo.ajouter"),
            ),
          },
          {
            cle: "secondRegard",
            titre: titres.secondRegard,
            precision: t("cab.settings.doubleValidation.hint"),
            etat: {
              texte: r.doubleValidationAuDela
                ? `${montant(r.doubleValidationAuDela, locale)} ${org.currency}`
                : t("cab.settings.doubleValidation.jamais"),
              ton: "az",
            },
            geste: geste("secondRegard", titres.secondRegard, t("cab.settings.regler")),
          },
          {
            cle: "supervision",
            titre: titres.supervision,
            precision: `${t("cab.settings.seuilLot")} · ${t("cab.settings.seuilRevue")}`,
            etat: {
              texte: `${enPourcent(r.seuilConfianceLot)} % · ${enPourcent(r.seuilConfianceRevue)} %`,
            },
            geste: geste("supervision", titres.supervision, t("cab.settings.regler")),
          },
          {
            cle: "malica",
            titre: titres.malica,
            precision: `${t("cab.settings.proactives")} : ${etat(r.propositionsProactives)} · ${t(
              "cab.settings.panneau",
            )} : ${etat(panneauOuvertParDefaut("cabinet"))}`,
            etat: { texte: TONS[r.ton] ? t(TONS[r.ton]!) : r.ton },
            geste: geste("malica", titres.malica, t("cab.settings.regler")),
          },
          {
            cle: "capacite",
            titre: titres.capacite,
            precision: t("cab.settings.capacite.hint"),
            etat: { texte: t("cab.settings.capacite.valeur", { count: r.capaciteDossiers }) },
            geste: geste("capacite", titres.capacite, t("cab.settings.regler")),
          },
          {
            cle: "pack",
            titre: t("cab.settings.g.pack"),
            precision: `${t("cab.settings.g.pack.lede")} ${t("cab.settings.extensions")} : ${
              plan.isPending ? "…" : extensions
            }`,
            etat: {
              texte: pack.data
                ? `${org.jurisdiction} ${pack.data.version}`
                : t("cab.settings.packActif.absent"),
            },
          },
        ]}
      />

      {ouverte === "identite" ? (
        <FenetreDIdentite onFermer={fermer} />
      ) : ouverte === "fuseau" ? (
        <FenetreDuGeste titre={titres.fuseau} onFermer={fermer}>
          <FuseauDuCabinet />
        </FenetreDuGeste>
      ) : ouverte === "logo" ? (
        <FenetreDuGeste titre={titres.logo} onFermer={fermer}>
          <LogoDuCabinet expert={expert} />
        </FenetreDuGeste>
      ) : ouverte === "supervision" ? (
        <FenetreSupervision courant={r} titre={titres.supervision} onFermer={fermer} />
      ) : ouverte === "secondRegard" ? (
        <FenetreSecondRegard courant={r} titre={titres.secondRegard} onFermer={fermer} />
      ) : ouverte === "malica" ? (
        <FenetreMalica courant={r} titre={titres.malica} onFermer={fermer} />
      ) : ouverte === "capacite" ? (
        <FenetreCapacite courant={r} titre={titres.capacite} onFermer={fermer} />
      ) : null}
    </>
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
  lede,
  onFermer,
  enregistrer,
  bornes,
  inchange,
  onEnregistrer,
  children,
}: {
  titre: string;
  lede?: string;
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
    <FenetreDuGeste titre={titre} lede={lede} onFermer={onFermer}>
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
    </FenetreDuGeste>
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
      lede={t("cab.settings.g.supervision.lede")}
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
      <p className="cb-fen-note">{t("cab.settings.seuilLot.hint")}</p>
      <ChampPourcent label={t("cab.settings.seuilRevue")} valeur={revue} onChange={setRevue} />
      <p className="cb-fen-note">{t("cab.settings.seuilRevue.hint")}</p>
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
      <div role="radiogroup" aria-label={titre} className={SEGMENTS}>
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
            <ChampDecimal
              valeur={seuil}
              onChange={setSeuil}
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
      lede={t("cab.settings.g.malica.lede")}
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
      <p className="cb-fen-note">{t("cab.settings.panneau.hint")}</p>
      <div className="flex items-center justify-between gap-4">
        <span className="text-[13px]">{t("cab.settings.proactives")}</span>
        <Interrupteur
          actif={proactives}
          label={t("cab.settings.proactives")}
          onChange={setProactives}
        />
      </div>
      <p className="cb-fen-note">{t("cab.settings.proactives.hint")}</p>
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
      <p className="cb-fen-note">{t("cab.settings.ton.hint")}</p>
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
          onWheel={laMoletteDefile}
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
          onWheel={laMoletteDefile}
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
    <div className="grid gap-3">
      <p className="cb-fen-note">{t("cab.settings.fuseau.lede")}</p>
      {expert ? (
        <div className="grid gap-2">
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
    </div>
  );
}
