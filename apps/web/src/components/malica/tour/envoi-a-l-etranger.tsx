/**
 * Tour › Envoi à l'étranger : ce qu'un dossier laisse partir vers une IA hébergée hors de Tunisie.
 *
 * Un défaut pour tous, et des dossiers réglés à part. La base date, motive et n'efface rien
 * (`plateforme.envoi_lecture_regler`) ; l'écran transmet le geste et dit son retour.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useGesteUnique } from "@/hooks/use-geste-unique";
import { useI18n, type MessageKey } from "@/i18n";
import { cn } from "@/lib/utils";
import { office } from "@/verticals/malica-office/composition";
import type {
  EnvoiPropre,
  NiveauDEnvoi,
  OrganisationEmettrice,
} from "@malica/socle/ports/repositories";

import { ChoisirUneOrganisation } from "./choisir-une-organisation";
import {
  BOUTON,
  CARTE,
  CHAMP,
  SECONDAIRE,
  TEXTE,
  TITRE,
  OU,
  dateLisible,
  ltr,
  useRetour,
} from "./commun";
import { FOCUS, Squelette } from "./ui";

const NIVEAUX: ReadonlyArray<{ niveau: NiveauDEnvoi; nom: MessageKey; effet: MessageKey }> = [
  {
    niveau: "texte_et_image",
    nom: "tour.envoi.texte_et_image",
    effet: "tour.envoi.texte_et_image.effet",
  },
  { niveau: "texte", nom: "tour.envoi.texte", effet: "tour.envoi.texte.effet" },
  { niveau: "aucun", nom: "tour.envoi.aucun", effet: "tour.envoi.aucun.effet" },
];
const niveauDe = (n: NiveauDEnvoi) => NIVEAUX.find((x) => x.niveau === n)!;
const CLE = ["tour-envois"] as const;

/** Les trois niveaux côte à côte, et ce que fait celui qu'on choisit. */
function ChoisirLeNiveau({
  niveau,
  choisir,
  libelle,
}: {
  niveau: NiveauDEnvoi;
  choisir: (n: NiveauDEnvoi) => void;
  libelle: string;
}) {
  const { t } = useI18n();
  return (
    <div className="space-y-2">
      <div role="radiogroup" aria-label={libelle} className="flex flex-wrap gap-2">
        {NIVEAUX.map((n) => (
          <button
            key={n.niveau}
            type="button"
            role="radio"
            aria-checked={niveau === n.niveau}
            onClick={() => choisir(n.niveau)}
            className={cn(
              "min-h-[44px] border px-3 text-[13px]",
              FOCUS,
              niveau === n.niveau
                ? "border-foreground bg-foreground text-background"
                : "border-border bg-card hover:bg-accent",
            )}
          >
            {t(n.nom)}
          </button>
        ))}
      </div>
      <p className={TEXTE}>{t(niveauDe(niveau).effet)}</p>
    </div>
  );
}

function LeMotif({ motif, setMotif }: { motif: string; setMotif: (m: string) => void }) {
  const { t } = useI18n();
  return (
    <label className="min-w-[14rem] flex-1 space-y-1 text-[12.5px]">
      <span>{t("common.motif")}</span>
      <input
        value={motif}
        onChange={(e) => setMotif(e.target.value)}
        className={`${CHAMP} min-h-[44px] w-full`}
      />
    </label>
  );
}

export function LEnvoiPourTous() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const { retour, setRetour, echec, classe, role } = useRetour();
  const envois = useQuery({ queryKey: CLE, queryFn: () => office().tour.envois() });
  const [choix, setChoix] = useState<NiveauDEnvoi | null>(null);
  const [motif, setMotif] = useState("");
  const enVigueur = envois.data?.defaut.niveau;
  const niveau = choix ?? enVigueur;
  const change = choix !== null && choix !== enVigueur;
  const regler = useGesteUnique({
    mutationFn: (n: NiveauDEnvoi) => office().tour.reglerEnvoiDeLaLecture(null, n, motif.trim()),
    onSuccess: async () => {
      setRetour(t("tour.fait"));
      setChoix(null);
      setMotif("");
      await qc.invalidateQueries({ queryKey: CLE });
    },
    onError: echec,
  });
  return (
    <section className={CARTE}>
      <h2 className={TITRE}>{t("tour.envoi.tous")}</h2>
      <p className={TEXTE}>{t("tour.envoi.aide")}</p>
      <LectureEnEchec lectures={[envois]} ou={`${OU}/envoi-a-l-etranger`} />
      {niveau ? (
        <ChoisirLeNiveau niveau={niveau} choisir={setChoix} libelle={t("tour.envoi.tous")} />
      ) : envois.isPending ? (
        <Squelette lignes={2} />
      ) : null}
      {change ? (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (motif.trim() !== "" && !regler.isPending) regler.mutate(choix);
          }}
        >
          <LeMotif motif={motif} setMotif={setMotif} />
          <button
            type="submit"
            disabled={motif.trim() === "" || regler.isPending}
            className={`${BOUTON} min-h-[44px]`}
          >
            {t("tour.enregistrer")}
          </button>
        </form>
      ) : null}
      {retour ? (
        <p role={role} className={classe}>
          {retour}
        </p>
      ) : null}
    </section>
  );
}

export function LesEnvoisPropres() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const { retour, setRetour, echec, classe, role } = useRetour();
  const envois = useQuery({ queryKey: CLE, queryFn: () => office().tour.envois() });
  const [organisation, setOrganisation] = useState<OrganisationEmettrice | null>(null);
  const [niveau, setNiveau] = useState<NiveauDEnvoi>("texte");
  const [motif, setMotif] = useState("");
  const fait = async () => {
    setRetour(t("tour.fait"));
    await qc.invalidateQueries({ queryKey: CLE });
  };
  const regler = useGesteUnique({
    mutationFn: (o: OrganisationEmettrice) =>
      office().tour.reglerEnvoiDeLaLecture(o.organisation_id, niveau, motif.trim()),
    onSuccess: async () => {
      setOrganisation(null);
      setMotif("");
      await fait();
    },
    onError: echec,
  });
  const prete = organisation !== null && motif.trim() !== "" && !regler.isPending;
  return (
    <section className={CARTE}>
      <h2 className={TITRE}>{t("tour.envoi.propres")}</h2>
      <LectureEnEchec lectures={[envois]} ou={`${OU}/envoi-a-l-etranger`} />
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (prete) regler.mutate(organisation);
        }}
      >
        <ChoisirUneOrganisation
          choisie={organisation}
          choisir={(o) => {
            setOrganisation(o);
            setMotif("");
            setRetour(null);
          }}
        />
        {organisation ? (
          <>
            <ChoisirLeNiveau niveau={niveau} choisir={setNiveau} libelle={organisation.nom} />
            <div className="flex flex-wrap items-end gap-3">
              <LeMotif motif={motif} setMotif={setMotif} />
              <button type="submit" disabled={!prete} className={`${BOUTON} min-h-[44px]`}>
                {t("tour.enregistrer")}
              </button>
            </div>
          </>
        ) : null}
      </form>
      {retour ? (
        <p role={role} className={classe}>
          {retour}
        </p>
      ) : null}
      <ul className="divide-y divide-border">
        {(envois.data?.propres ?? []).map((e) => (
          <UnEnvoi key={e.organisation_id} envoi={e} surRetrait={fait} surEchec={echec} />
        ))}
      </ul>
    </section>
  );
}

/** Rendre un dossier au réglage commun se motive comme le régler. */
function UnEnvoi({
  envoi: e,
  surRetrait,
  surEchec,
}: {
  envoi: EnvoiPropre;
  surRetrait: () => Promise<void>;
  surEchec: (e: unknown) => void;
}) {
  const { t } = useI18n();
  const [ouvert, setOuvert] = useState(false);
  const [motif, setMotif] = useState("");
  const rendre = useGesteUnique({
    mutationFn: () => office().tour.reglerEnvoiDeLaLecture(e.organisation_id, null, motif.trim()),
    onSuccess: surRetrait,
    onError: surEchec,
  });
  return (
    <li className="space-y-2 py-3" data-envoi-propre={e.organisation_id}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px]">
        <span className="min-w-[10rem] flex-1 break-words font-medium">{e.nom}</span>
        <span>{t(niveauDe(e.niveau).nom)}</span>
        <span className="text-muted-foreground">
          {t("tour.plafondPropre.depuis", { date: ltr(dateLisible(e.depuis)) })}
        </span>
        <button
          type="button"
          aria-expanded={ouvert}
          onClick={() => setOuvert(!ouvert)}
          className={`${SECONDAIRE} min-h-[44px]`}
        >
          {t(ouvert ? "common.cancel" : "tour.envoi.rendre")}
        </button>
      </div>
      {ouvert ? (
        <div className="flex flex-wrap items-end gap-3">
          <LeMotif motif={motif} setMotif={setMotif} />
          <button
            type="button"
            disabled={motif.trim() === "" || rendre.isPending}
            onClick={() => rendre.mutate(undefined)}
            className={`${BOUTON} min-h-[44px]`}
          >
            {t("tour.envoi.rendre")}
          </button>
        </div>
      ) : null}
    </li>
  );
}
