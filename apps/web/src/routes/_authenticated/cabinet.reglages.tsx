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
import { montant } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";
import type { ReglagesCabinet } from "@malica/socle/ports/repositories";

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
      {ouverte ? <FenetreDIdentite onFermer={() => setOuverte(false)} /> : null}
    </section>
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
