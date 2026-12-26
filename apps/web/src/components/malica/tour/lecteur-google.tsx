/**
 * Tour › Plafond des modèles : le lecteur Google, en marche ou arrêté, et ses pages par mois
 * (maquette approuvée le 26 décembre 2026).
 *
 * Google compte des PAGES et ne sait pas s'arrêter seul : la base réserve chaque page avant son
 * envoi et refuse au-delà de la limite. L'écran montre ce qui est pris, dit ce que Google facture
 * au-delà de sa partie gratuite, et transmet le réglage.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { useGesteUnique } from "@/hooks/use-geste-unique";
import { useI18n } from "@/i18n";
import { enDebutDePhrase, montant, quantite } from "@/lib/lisible";
import { cn } from "@/lib/utils";
import { office } from "@/verticals/malica-office/composition";
import type { EtatDuLecteurGoogle } from "@malica/socle/ports/repositories";

import { ALERTE, BOUTON, CARTE, CHAMP, TEXTE, TITRE, ltr, useRetour } from "./commun";
import { Squelette } from "./ui";

const CLE = ["tour-lecteur-google"] as const;

export function LeLecteurGoogle() {
  const { t, locale } = useI18n();
  const { data } = useQuery({ queryKey: CLE, queryFn: () => office().tour.lecteurGoogle() });
  const n = (v: number) => ltr(quantite(String(v), locale));
  const part = data
    ? data.epuise
      ? 100
      : Math.min(100, (data.pages / data.pages_par_mois) * 100)
    : 0;
  const mois = (m: string) =>
    enDebutDePhrase(
      new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(
        new Date(`${m}T00:00:00Z`),
      ),
      locale,
    );
  return (
    <section className={CARTE} data-lecteur-google>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className={TITRE}>{t("tour.google.titre")}</h2>
        {data ? (
          <p className="num text-[13px] font-medium">
            {t("tour.google.pages", { pages: n(data.pages), limite: n(data.pages_par_mois) })}
          </p>
        ) : null}
      </div>
      {!data ? (
        <Squelette lignes={3} />
      ) : (
        <>
          <div
            role="meter"
            aria-label={t("tour.google.titre")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(part)}
            className="h-2 bg-muted"
          >
            <div
              className={data.epuise ? "h-full bg-etat-warn" : "h-full bg-foreground"}
              style={{ width: `${part}%` }}
            />
          </div>
          <p className={TEXTE}>{mois(data.mois)}</p>
          {data.epuise ? <p className={ALERTE}>{t("tour.google.limiteAtteinte")}</p> : null}
          <p className={TEXTE}>{t("tour.google.aide")}</p>
          <LeReglage etat={data} />
        </>
      )}
    </section>
  );
}

function LeReglage({ etat }: { etat: EtatDuLecteurGoogle }) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const { retour, setRetour, echec, classe, role } = useRetour();
  const [enMarche, setEnMarche] = useState(etat.en_marche);
  const [limite, setLimite] = useState(String(etat.pages_par_mois));
  const [motif, setMotif] = useState("");
  const saisie = limite.replace(/\s/g, "");
  const valide = /^\d{1,6}$/.test(saisie);
  const payantes = valide ? Math.max(0, Number(saisie) - etat.pages_gratuites) : 0;
  const gratuites = ltr(quantite(String(etat.pages_gratuites), locale));
  const regler = useGesteUnique({
    mutationFn: () => office().tour.reglerLecteurGoogle(enMarche, Number(saisie), motif.trim()),
    onSuccess: (nouveau) => {
      setRetour(t("tour.fait"));
      setMotif("");
      qc.setQueryData(CLE, nouveau);
    },
    onError: echec,
  });
  return (
    <form
      className="flex flex-col gap-3 border-t border-border pt-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (valide && motif.trim() !== "" && !regler.isPending) regler.mutate();
      }}
    >
      <div role="radiogroup" aria-label={t("tour.google.titre")} className="flex">
        {[true, false].map((v) => (
          <button
            key={String(v)}
            type="button"
            role="radio"
            aria-checked={enMarche === v}
            onClick={() => setEnMarche(v)}
            className={cn(
              "h-11 border border-border px-4 text-[13px] font-medium",
              enMarche === v ? "bg-foreground text-background" : "hover:bg-accent",
            )}
          >
            {t(v ? "tour.google.enMarche" : "tour.google.arrete")}
          </button>
        ))}
      </div>
      <label className={TEXTE}>
        {t("tour.google.limite")}
        <input
          value={limite}
          onChange={(e) => setLimite(e.target.value)}
          inputMode="numeric"
          dir="ltr"
          className={cn(CHAMP, "num mt-1 block h-11 w-full max-w-56 text-foreground")}
        />
      </label>
      {payantes > 0 ? (
        <p className={ALERTE}>
          {t("tour.google.payant", {
            gratuites,
            cout: ltr(montant(((payantes * etat.prix_mille_usd) / 1000).toFixed(2), locale)),
          })}
        </p>
      ) : (
        <p className={TEXTE}>{t("tour.google.gratuit", { gratuites })}</p>
      )}
      <input
        value={motif}
        onChange={(e) => setMotif(e.target.value)}
        placeholder={t("common.motif")}
        aria-label={t("common.motif")}
        className={cn(CHAMP, "h-11 flex-none")}
      />
      <button
        type="submit"
        className={cn(BOUTON, "h-11 self-start")}
        disabled={!valide || motif.trim() === "" || regler.isPending}
      >
        {t("tour.enregistrer")}
      </button>
      {retour ? (
        <p className={classe} role={role}>
          {retour}
        </p>
      ) : null}
    </form>
  );
}
