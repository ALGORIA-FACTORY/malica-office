/**
 * Tour › Plafond des modèles : ce que les modèles ont coûté ce mois-ci, et les organisations tenues plus bas
 * que le plafond général (maquette approuvée le 25 décembre 2026).
 *
 * La base additionne et refuse : un plafond propre baisse le général, il ne le relève pas
 * (`app.plafond_ia_de`). L'écran transmet le geste et dit son retour.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useGesteUnique } from "@/hooks/use-geste-unique";
import { useI18n } from "@/i18n";
import { montant, quantite } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";
import type { OrganisationEmettrice, PlafondPropre } from "@malica/socle/ports/repositories";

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
  montantTape,
} from "./commun";
import { duree } from "./duree";
import { Squelette, Tableau } from "./ui";

export function LaDepenseDuMois() {
  const { t, locale } = useI18n();
  const depense = useQuery({
    queryKey: ["tour-depense-ia"],
    queryFn: () => office().tour.depenseIaDuMois(),
  });
  const { data, isPending } = depense;
  const n = (v: number) => quantite(String(v), locale);
  const usd = (v: number) => montant(Number(v).toFixed(2), locale);
  const part = data?.plafond ? Math.min(100, (data.total / data.plafond) * 100) : null;
  return (
    <section className={CARTE}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className={TITRE}>{t("tour.depense.titre")}</h2>
        {data ? (
          <p className="num text-[13px] font-medium">
            {data.plafond === null
              ? t("tour.depense.total", { total: ltr(usd(data.total)) })
              : t("tour.depense.surPlafond", {
                  total: ltr(usd(data.total)),
                  plafond: ltr(usd(data.plafond)),
                })}
          </p>
        ) : null}
      </div>
      <LectureEnEchec lectures={[depense]} ou={`${OU}/depense-des-modeles`} />
      {isPending ? <Squelette lignes={3} /> : null}
      {part !== null ? (
        <div
          role="meter"
          aria-label={t("tour.depense.titre")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(part)}
          className="h-2 bg-muted"
        >
          <div
            className={part >= 100 ? "h-full bg-etat-warn" : "h-full bg-foreground"}
            style={{ width: `${part}%` }}
          />
        </div>
      ) : null}
      {data && data.modeles.length === 0 ? <p className={TEXTE}>{t("tour.depense.vide")}</p> : null}
      {data && data.modeles.length > 0 ? (
        <Tableau
          legende={t("tour.depense.titre")}
          colonnes={[
            { libelle: t("tour.depense.col.modele") },
            { libelle: t("tour.depense.col.appels"), fin: true },
            { libelle: t("tour.depense.col.echecs"), fin: true },
            { libelle: t("tour.depense.col.latence"), fin: true },
            { libelle: t("tour.nuit.col.cout"), fin: true },
          ]}
        >
          {data.modeles.map((m) => (
            <tr key={m.modele} data-modele={m.modele}>
              <td className="break-all" dir="ltr">
                {m.modele}
              </td>
              <td className="num text-end">{n(m.appels)}</td>
              <td className="num text-end">{n(m.echecs)}</td>
              <td className="num whitespace-nowrap text-end">
                {m.latence_ms === null ? "—" : duree(m.latence_ms, t, locale)}
              </td>
              <td className="num text-end">{usd(m.cout)}</td>
            </tr>
          ))}
        </Tableau>
      ) : null}
    </section>
  );
}

const CLE = ["tour-plafonds-propres"] as const;
/** Huit chiffres avant la virgule, au plus : ce que l'écran laisse partir. */
const PLAFOND_LISIBLE = 1e8;

export function LesPlafondsPropres() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const { retour, setRetour, echec, classe, role } = useRetour();
  const plafonds = useQuery({ queryKey: CLE, queryFn: () => office().tour.plafondsPropres() });
  const [organisation, setOrganisation] = useState<OrganisationEmettrice | null>(null);
  const [plafond, setPlafond] = useState("");
  const [motif, setMotif] = useState("");
  const propre = montantTape(plafond, 2);
  const valide = propre !== null && Number(propre) > 0 && Number(propre) < PLAFOND_LISIBLE;
  const poser = (liste: PlafondPropre[]) => {
    qc.setQueryData(CLE, liste);
    setRetour(t("tour.fait"));
  };
  const regler = useGesteUnique({
    mutationFn: (o: OrganisationEmettrice) =>
      office().tour.reglerPlafondPropre(o.organisation_id, propre ?? "", motif.trim()),
    onSuccess: (liste) => {
      poser(liste);
      setOrganisation(null);
      setPlafond("");
      setMotif("");
    },
    onError: echec,
  });
  const prete = organisation !== null && valide && motif.trim() !== "" && !regler.isPending;
  return (
    <section className={CARTE}>
      <h2 className={TITRE}>{t("tour.plafondPropre.titre")}</h2>
      <p className={TEXTE}>{t("tour.plafondPropre.aide")}</p>
      <LectureEnEchec lectures={[plafonds]} ou={`${OU}/depense-des-modeles`} />
      <form
        className="grid items-end gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,2fr)_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          if (prete) regler.mutate(organisation);
        }}
      >
        <ChoisirUneOrganisation
          choisie={organisation}
          choisir={(o) => {
            setOrganisation(o);
            setPlafond("");
            setMotif("");
            setRetour(null);
          }}
        />
        <label className="min-w-0 space-y-1 text-[12.5px]">
          <span>{t("tour.plafondPropre.plafond")}</span>
          <input
            value={plafond}
            onChange={(e) => setPlafond(e.target.value)}
            inputMode="decimal"
            dir="ltr"
            className={`${CHAMP} num min-h-[44px] w-full`}
          />
        </label>
        <label className="min-w-0 space-y-1 text-[12.5px]">
          <span>{t("common.motif")}</span>
          <input
            value={motif}
            onChange={(e) => setMotif(e.target.value)}
            className={`${CHAMP} min-h-[44px] w-full`}
          />
        </label>
        <button type="submit" disabled={!prete} className={`${BOUTON} min-h-[44px]`}>
          {t("tour.enregistrer")}
        </button>
      </form>
      {retour ? (
        <p role={role} className={classe}>
          {retour}
        </p>
      ) : null}
      <ul className="divide-y divide-border">
        {(plafonds.data ?? []).map((p) => (
          <UnPlafond key={p.organisation_id} plafond={p} surRetrait={poser} surEchec={echec} />
        ))}
      </ul>
    </section>
  );
}

/** Retirer un plafond se motive comme le poser : le motif s'ouvre au clic, puis se confirme. */
function UnPlafond({
  plafond: p,
  surRetrait,
  surEchec,
}: {
  plafond: PlafondPropre;
  surRetrait: (liste: PlafondPropre[]) => void;
  surEchec: (e: unknown) => void;
}) {
  const { t, locale } = useI18n();
  const [ouvert, setOuvert] = useState(false);
  const [motif, setMotif] = useState("");
  const retirer = useGesteUnique({
    mutationFn: () => office().tour.retirerPlafondPropre(p.organisation_id, motif.trim()),
    onSuccess: surRetrait,
    onError: surEchec,
  });
  return (
    <li className="space-y-2 py-3" data-plafond-propre={p.organisation_id}>
      <div className="flex flex-wrap items-center gap-4 text-[13px]">
        <span className="min-w-[10rem] flex-1 break-words font-medium">{p.nom}</span>
        <span className="num" dir="ltr">
          {montant(Number(p.plafond).toFixed(2), locale)} USD
        </span>
        <span className="text-muted-foreground">
          {t("tour.plafondPropre.depuis", { date: ltr(dateLisible(p.depuis)) })}
        </span>
        <button
          type="button"
          aria-expanded={ouvert}
          onClick={() => setOuvert(!ouvert)}
          className={`${SECONDAIRE} min-h-[44px]`}
        >
          {t(ouvert ? "common.cancel" : "tour.plafondPropre.retirer")}
        </button>
      </div>
      {ouvert ? (
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-[14rem] flex-1 space-y-1 text-[12.5px]">
            <span>{t("common.motif")}</span>
            <input
              value={motif}
              onChange={(e) => setMotif(e.target.value)}
              className={`${CHAMP} min-h-[44px] w-full`}
            />
          </label>
          <button
            type="button"
            disabled={motif.trim() === "" || retirer.isPending}
            onClick={() => retirer.mutate()}
            className={`${BOUTON} min-h-[44px]`}
          >
            {t("tour.plafondPropre.retirer")}
          </button>
        </div>
      ) : null}
    </li>
  );
}
