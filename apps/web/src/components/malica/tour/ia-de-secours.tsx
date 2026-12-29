/**
 * Tour › Plafond des modèles : les IA de secours (maquette approuvée le 27 décembre 2026).
 *
 * Notre lecteur passe toujours en premier. S'il échoue, Google relit la photo, un modèle comprend
 * le texte lu, dans l'ordre réglé ici, chacun avec son modèle et son budget. Les trois se règlent en
 * un geste, sous un motif ; la base refuse deux modèles d'un même fournisseur et un modèle sans
 * tarif, et l'écran relaie son refus.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useState } from "react";

import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useGesteUnique } from "@/hooks/use-geste-unique";
import { useI18n } from "@/i18n";
import { montant, quantite } from "@/lib/lisible";
import { cn } from "@/lib/utils";
import { office } from "@/verticals/malica-office/composition";
import type { EtatDesSecours, IaDeSecours } from "@malica/socle/ports/repositories";

import {
  ALERTE,
  BOUTON,
  CARTE,
  CHAMP,
  TEXTE,
  TITRE,
  OU,
  ltr,
  useRetour,
  montantTape,
} from "./commun";
import { Squelette } from "./ui";

const CLE = ["tour-secours"] as const;

/** Le nom sous lequel on connaît une IA ; un fournisseur que la tour branche garde le sien. */
const NOMS: Readonly<Record<string, string>> = {
  google: "Google",
  anthropic: "Claude",
  deepseek: "DeepSeek",
  "vertex-eu": "Gemini",
};
const nomDe = (fournisseur: string) => NOMS[fournisseur] ?? fournisseur;

/** Une IA pendant qu'on la règle : la limite est telle que tapée, pages ou dollars. */
interface Saisie {
  ia: IaDeSecours;
  enMarche: boolean;
  /** `modele|role` ; sans objet pour Google. */
  choix: string;
  limite: string;
}
const saisieDe = (ia: IaDeSecours): Saisie => ({
  ia,
  enMarche: ia.en_marche,
  choix: ia.lecteur === "google" ? "" : `${ia.modele}|${ia.role}`,
  limite: String(ia.lecteur === "google" ? ia.pages_par_mois : ia.plafond),
});
const limiteNette = (s: Saisie) => montantTape(s.limite, s.ia.lecteur === "google" ? 0 : 4) ?? "";
const limiteValide = (s: Saisie) =>
  limiteNette(s) !== "" && Number(limiteNette(s)) < (s.ia.lecteur === "google" ? 1e6 : 1e8);

export function LesIaDeSecours() {
  const { t } = useI18n();
  const secours = useQuery({ queryKey: CLE, queryFn: () => office().tour.secours() });
  const { data, isPending } = secours;
  return (
    <section className={CARTE} data-ia-de-secours>
      <h2 className={TITRE}>{t("tour.secours.titre")}</h2>
      <p className={TEXTE}>{t("tour.secours.aide")}</p>
      <LectureEnEchec lectures={[secours]} ou={`${OU}/ia-de-secours`} />
      {data ? <LeReglage etat={data} /> : isPending ? <Squelette lignes={6} /> : null}
    </section>
  );
}

function LeReglage({ etat }: { etat: EtatDesSecours }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const { retour, setRetour, echec, classe, role } = useRetour();
  const [ordre, setOrdre] = useState(() => etat.ordre.map(saisieDe));
  const [motif, setMotif] = useState("");
  const regler = useGesteUnique({
    mutationFn: () =>
      office().tour.reglerSecours(
        ordre.map((s) => {
          if (s.ia.lecteur === "google")
            return {
              lecteur: "google",
              en_marche: s.enMarche,
              pages_par_mois: Number(limiteNette(s)),
            } as const;
          const [modele = "", roleDuModele = ""] = s.choix.split("|");
          return {
            lecteur: "modele",
            modele,
            role: roleDuModele,
            en_marche: s.enMarche,
            plafond: limiteNette(s),
          } as const;
        }),
        motif.trim(),
      ),
    onSuccess: (nouveau) => {
      setRetour(t("tour.fait"));
      setMotif("");
      setOrdre(nouveau.ordre.map(saisieDe));
      qc.setQueryData(CLE, nouveau);
    },
    onError: echec,
  });
  const pret = ordre.every(limiteValide) && motif.trim() !== "" && !regler.isPending;
  const deplacer = (i: number, pas: 1 | -1) =>
    setOrdre((avant) => {
      const apres = [...avant];
      const [prise] = apres.splice(i, 1);
      if (prise) apres.splice(i + pas, 0, prise);
      return apres;
    });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (pret) regler.mutate();
      }}
    >
      <ol>
        {ordre.map((s, i) => (
          <UneIa
            key={s.ia.lecteur === "google" ? "google" : s.ia.fournisseur}
            saisie={s}
            rang={i + 1}
            dernier={i === ordre.length - 1}
            modeles={etat.modeles}
            changer={(suite) =>
              setOrdre((avant) => avant.map((x) => (x.ia === s.ia ? { ...x, ...suite } : x)))
            }
            monter={() => deplacer(i, -1)}
            descendre={() => deplacer(i, 1)}
          />
        ))}
      </ol>
      <div className="flex flex-wrap gap-3 border-t border-border pt-4">
        <input
          value={motif}
          onChange={(e) => setMotif(e.target.value)}
          placeholder={t("common.motif")}
          aria-label={t("common.motif")}
          className={cn(CHAMP, "h-11 flex-1 basis-60")}
        />
        <button type="submit" className={cn(BOUTON, "h-11")} disabled={!pret}>
          {t("tour.enregistrer")}
        </button>
      </div>
      {retour ? (
        <p className={cn(classe, "mt-3")} role={role}>
          {retour}
        </p>
      ) : null}
    </form>
  );
}

const FLECHE =
  "flex h-11 w-11 items-center justify-center border border-border hover:bg-accent disabled:opacity-40";

function UneIa({
  saisie,
  rang,
  dernier,
  modeles,
  changer,
  monter,
  descendre,
}: {
  saisie: Saisie;
  rang: number;
  dernier: boolean;
  modeles: EtatDesSecours["modeles"];
  changer: (suite: Partial<Saisie>) => void;
  monter: () => void;
  descendre: () => void;
}) {
  const { t, locale } = useI18n();
  const { ia } = saisie;
  const n = (v: number) => ltr(quantite(String(v), locale));
  const usd = (v: number) => ltr(montant(v.toFixed(2), locale));
  const google = ia.lecteur === "google" ? ia : null;
  const fournisseur =
    ia.lecteur === "google"
      ? "google"
      : (modeles.find((m) => `${m.modele}|${m.role}` === saisie.choix)?.fournisseur ??
        ia.fournisseur);
  const nom = nomDe(fournisseur);
  const [pris, limite] =
    ia.lecteur === "google"
      ? [ia.pages, ia.pages_par_mois]
      : [Number(ia.depense), Number(ia.plafond)];
  const part = ia.epuise ? 100 : Math.min(100, (pris / limite) * 100);
  const payantes =
    google && limiteValide(saisie)
      ? Math.max(0, Number(limiteNette(saisie)) - google.pages_gratuites)
      : 0;
  return (
    <li className="border-t border-border py-4 first:border-t-0" data-ia={fournisseur}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <span className="num flex h-11 w-11 shrink-0 items-center justify-center border border-border text-[15px] font-semibold">
          {n(rang)}
        </span>
        <div className="min-w-0 flex-1 basis-40">
          <h3 className={TITRE}>{nom}</h3>
          <p className={TEXTE}>{t(google ? "tour.secours.photo" : "tour.secours.texte")}</p>
        </div>
        <div className="flex gap-3 max-[599px]:w-full max-[599px]:justify-between">
          <div className="flex">
            <button
              type="button"
              className={FLECHE}
              disabled={rang === 1}
              onClick={monter}
              aria-label={t("tour.secours.monter", { nom })}
            >
              <ArrowUp size={18} aria-hidden />
            </button>
            <button
              type="button"
              className={cn(FLECHE, "-ms-px")}
              disabled={dernier}
              onClick={descendre}
              aria-label={t("tour.secours.descendre", { nom })}
            >
              <ArrowDown size={18} aria-hidden />
            </button>
          </div>
          <div role="radiogroup" aria-label={nom} className="flex">
            {[true, false].map((v) => (
              <button
                key={String(v)}
                type="button"
                role="radio"
                aria-checked={saisie.enMarche === v}
                onClick={() => changer({ enMarche: v })}
                className={cn(
                  "h-11 border border-border px-3 text-[13px] font-medium",
                  saisie.enMarche === v ? "bg-foreground text-background" : "hover:bg-accent",
                )}
              >
                {t(v ? "tour.secours.enMarche" : "tour.secours.arrete")}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="mt-3 grid gap-3 min-[600px]:grid-cols-2">
        <label className={TEXTE}>
          {t("tour.secours.modele")}
          <select
            value={saisie.choix}
            onChange={(e) => changer({ choix: e.target.value })}
            className={cn(CHAMP, "mt-1 block h-11 w-full text-foreground")}
          >
            {google ? (
              <option value="">{t("tour.secours.lecteurDImages")}</option>
            ) : (
              [...new Set(modeles.map((m) => m.fournisseur))].map((f) => (
                <optgroup key={f} label={nomDe(f)}>
                  {modeles
                    .filter((m) => m.fournisseur === f)
                    .map((m, _, memes) => (
                      <option key={`${m.modele}|${m.role}`} value={`${m.modele}|${m.role}`}>
                        {memes.filter((x) => x.modele === m.modele).length > 1
                          ? `${m.modele} (${m.role})`
                          : m.modele}
                      </option>
                    ))}
                </optgroup>
              ))
            )}
          </select>
        </label>
        <label className={TEXTE}>
          {t(google ? "tour.secours.pagesParMois" : "tour.secours.budget")}
          <input
            value={saisie.limite}
            onChange={(e) => changer({ limite: e.target.value })}
            inputMode={google ? "numeric" : "decimal"}
            dir="ltr"
            aria-invalid={!limiteValide(saisie)}
            className={cn(CHAMP, "num mt-1 block h-11 w-full text-foreground")}
          />
        </label>
      </div>
      <div className="mt-3 flex items-center gap-3">
        <div
          role="meter"
          aria-label={nom}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(part)}
          className="h-2 min-w-0 flex-1 bg-muted"
        >
          <div
            className={cn("h-full", ia.epuise ? "bg-etat-warn" : "bg-foreground")}
            style={{ width: `${part}%` }}
          />
        </div>
        <p className="num whitespace-nowrap text-[13px] font-medium">
          {google
            ? t("tour.secours.pages", { pris: n(pris), limite: n(limite) })
            : t("tour.secours.depense", { pris: usd(pris), limite: usd(limite) })}
        </p>
      </div>
      {ia.epuise ? <p className={cn(ALERTE, "mt-2")}>{t("tour.secours.epuise")}</p> : null}
      {google && payantes > 0 ? (
        <p className={cn(ALERTE, "mt-2")}>
          {t("tour.secours.payant", {
            gratuites: n(google.pages_gratuites),
            cout: usd((payantes * google.prix_mille_usd) / 1000),
          })}
        </p>
      ) : null}
    </li>
  );
}
