/**
 * « Donner » (maquette approuvée le 26 décembre 2026) : un package complet du… au…, des mois gratuits,
 * l'essai d'une offre, un délai de paiement ou des lectures en plus, à une société ou à plusieurs.
 *
 * « Ce que ça change » vient de la base, société par société, AVANT le geste : elle joue l'avantage
 * puis l'annule. L'écran ne refait aucune règle ; un refus se lit en face de la société concernée et
 * n'arrête pas les autres. Chaque geste exige un motif et s'inscrit (`plateforme.interventions`).
 */
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, CircleAlert } from "lucide-react";
import { useState } from "react";

import type {
  AvantageDeLaTour,
  EffetDUnAvantage,
  LigneDOffre,
  PmeDeLaTour,
  ResultatDUnAvantage,
} from "@malica/socle/ports/repositories";

import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useGesteUnique } from "@/hooks/use-geste-unique";
import { useI18n } from "@/i18n";
import {
  avantageSaisi,
  effetsParPme,
  finEnMois,
  friseDe,
  GESTES_D_AVANTAGE,
  JOURS_D_ESSAI,
  licencesDe,
  MOIS_D_UN_PACKAGE,
  MOIS_GRATUITS,
  parParts,
  type GesteDAvantage,
  type SaisieDAvantage,
} from "@/lib/avantages-de-la-tour";
import { phraseDuRefus, texteDeLErreur } from "@/lib/erreur-lisible";
import { jourLocal, moisLocal, montantEtDevise, quantite } from "@/lib/lisible";
import { cn } from "@/lib/utils";
import { office } from "@/verticals/malica-office/composition";

import { CLE_CLIENTS, CLE_GRILLE, CLE_LICENCES, dateCourte } from "./donnees";
import { CHAMP_DU_PANNEAU, FOCUS, MotifDuGeste, PanneauLateral } from "./ui";

const CLE_APERCU = ["tour-avantage-apercu"];
const OU = "components/malica/tour/avantage";
const ETIQUETTE = "block text-[11.5px] text-muted-foreground";
const CHAMP = cn(CHAMP_DU_PANNEAU, "num mt-1 text-foreground dark:[color-scheme:dark]");
const CHOISI = "border-foreground bg-foreground text-background";
const LIBRE = "border-border bg-card hover:bg-accent";

/** Donner à une société ou à plusieurs : le panneau du bouton « Donner » de la liste. */
export function PanneauDAvantage({
  pme,
  fermer,
}: {
  pme: PmeDeLaTour[];
  fermer: (accorde: boolean) => void;
}) {
  const { t } = useI18n();
  const [accorde, setAccorde] = useState(false);
  const seule = pme.length === 1 ? pme[0]! : null;
  return (
    <PanneauLateral
      titre={seule ? seule.nom : t("tour.don.plusieurs", { count: pme.length })}
      sousTitre={seule?.matricule ?? null}
      fermer={() => fermer(accorde)}
    >
      <FormulaireDAvantage pme={pme} accordeA={() => setAccorde(true)} />
      {accorde ? (
        <button
          type="button"
          onClick={() => fermer(true)}
          className={cn("h-11 w-full border border-border bg-card px-4 text-[13px]", FOCUS)}
        >
          {t("tour.fermer")}
        </button>
      ) : null}
    </PanneauLateral>
  );
}

/** Ce qu'on donne, ses champs, son motif, son effet sur chaque société, puis le geste. */
export function FormulaireDAvantage({
  pme,
  gestes = GESTES_D_AVANTAGE,
  accordeA,
}: {
  pme: readonly PmeDeLaTour[];
  /** Ce que l'état de l'abonnement permet de donner. */
  gestes?: readonly GesteDAvantage[];
  accordeA?: () => void;
}) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [voulu, setGeste] = useState<GesteDAvantage>(gestes[0]!);
  const geste = gestes.includes(voulu) ? voulu : gestes[0]!;
  const [motif, setMotif] = useState("");
  const [saisie, setSaisie] = useState<SaisieDAvantage>(() => {
    const du = jourLocal(new Date());
    return {
      offre: "",
      du,
      au: finEnMois(du, 3),
      mois: 3,
      jours: 15,
      delai: "",
      nombre: "",
      moisDesLectures: moisLocal(new Date()),
    };
  });
  const changer = (suite: Partial<SaisieDAvantage>) => setSaisie((s) => ({ ...s, ...suite }));
  // Un formulaire, un envoi : renvoyé après une coupure, il n'accorde rien une seconde fois.
  const [envoi] = useState(() => crypto.randomUUID());
  const [faits, setFaits] = useState<ResultatDUnAvantage[] | null>(null);

  const complete = geste === "package" || geste === "essai";
  const grille = useQuery({
    queryKey: CLE_GRILLE,
    queryFn: () => office().tour.grilleEnVigueur(),
    enabled: complete,
  });
  const offres = [...(grille.data?.offres ?? [])].sort((a, b) => a.rang - b.rang);
  // L'offre la plus complète d'abord : c'est elle qu'un package fait découvrir.
  const offre = saisie.offre || (offres.at(-1)?.code ?? "");

  const licences = licencesDe(pme);
  const avantage = avantageSaisi(geste, { ...saisie, offre });
  const apercu = useQuery({
    queryKey: [...CLE_APERCU, licences, avantage],
    queryFn: () =>
      parParts(licences, (part) => office().tour.avantagesApercu(part, avantage!, envoi)),
    enabled: avantage !== null && licences.length > 0 && faits === null,
    placeholderData: keepPreviousData,
    gcTime: 0,
  });

  const accorder = useGesteUnique({
    mutationFn: (a: AvantageDeLaTour) =>
      parParts(licences, (part) => office().tour.avantagesAccorder(part, a, motif.trim(), envoi)),
    onSuccess: (r) => {
      setFaits(r);
      setMotif("");
      accordeA?.();
    },
    // Coupé en route aussi : une partie des sociétés peut déjà avoir son avantage, tout se relit.
    onError: () => qc.invalidateQueries({ queryKey: CLE_APERCU }),
    onSettled: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: CLE_CLIENTS }),
        qc.invalidateQueries({ queryKey: CLE_LICENCES }),
        qc.invalidateQueries({ queryKey: ["tour-interventions"] }),
      ]);
    },
  });

  const resultats = faits ?? (avantage ? apercu.data : undefined) ?? [];
  const concernes = resultats.filter((r) => r.ok).length;
  const aJour = apercu.isSuccess && !apercu.isPlaceholderData;
  const echec = accorder.error;

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (avantage && aJour && concernes > 0 && motif.trim() !== "") accorder.mutate(avantage);
      }}
    >
      {faits ? (
        <p role="status" className="text-[13px] font-medium text-etat-ok">
          {t("tour.avantage.accorde")}
        </p>
      ) : (
        <section aria-labelledby="donner-titre" className="space-y-3">
          <h3 id="donner-titre" className="text-[13px] font-semibold">
            {t("tour.don.quoi")}
          </h3>
          <div role="radiogroup" aria-labelledby="donner-titre" className="border border-border">
            {gestes.map((g) => (
              <button
                key={g}
                type="button"
                role="radio"
                aria-checked={geste === g}
                onClick={() => setGeste(g)}
                className={cn(
                  "grid w-full grid-cols-[18px_minmax(0,1fr)] items-center gap-x-3 px-3.5 py-2.5 text-start hover:bg-accent [&:not(:first-child)]:border-t [&:not(:first-child)]:border-border",
                  FOCUS,
                  geste === g && "bg-accent",
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "row-span-2 block h-4 w-4 rounded-full border-foreground",
                    geste === g ? "border-[5px]" : "border-[1.5px] opacity-55",
                  )}
                />
                <span className="text-[13px] font-medium">{t(`tour.don.${g}`)}</span>
                <span className="text-[11.5px] text-muted-foreground">
                  {t(`tour.don.${g}.aide`)}
                </span>
              </button>
            ))}
          </div>
          {complete ? (
            <ChoixDeLOffre offres={offres} choisie={offre} choisir={(o) => changer({ offre: o })} />
          ) : null}
          {geste === "package" ? (
            <>
              <div className="grid grid-cols-2 gap-2">
                <ChampDeDate
                  libelle={t("tour.avantage.du")}
                  valeur={saisie.du}
                  changer={(du) => changer({ du })}
                />
                <ChampDeDate
                  libelle={t("tour.avantage.au")}
                  valeur={saisie.au}
                  min={saisie.du}
                  changer={(au) => changer({ au })}
                />
              </div>
              {saisie.du ? (
                <Puces
                  valeurs={MOIS_D_UN_PACKAGE}
                  choisie={(m) => saisie.au === finEnMois(saisie.du, m)}
                  choisir={(m) => changer({ au: finEnMois(saisie.du, m) })}
                  libelle={(count) => t("tour.avantage.duree.mois", { count })}
                />
              ) : null}
            </>
          ) : null}
          {geste === "offrir" ? (
            <Puces
              valeurs={MOIS_GRATUITS}
              choisie={(m) => saisie.mois === m}
              choisir={(mois) => changer({ mois })}
              libelle={(count) => t("tour.avantage.duree.mois", { count })}
            />
          ) : null}
          {geste === "essai" ? (
            <Puces
              valeurs={JOURS_D_ESSAI}
              choisie={(j) => saisie.jours === j}
              choisir={(jours) => changer({ jours })}
              libelle={(count) => t("tour.avantage.duree.jours", { count })}
            />
          ) : null}
          {geste === "offrir" || geste === "essai" ? (
            <ChampDeDate
              libelle={t("tour.avantage.aPartir")}
              valeur={saisie.du}
              changer={(du) => changer({ du })}
            />
          ) : null}
          {geste === "delai" ? (
            <ChampDeDate
              libelle={t("tour.avantage.ouvert")}
              valeur={saisie.delai}
              changer={(delai) => changer({ delai })}
            />
          ) : null}
          {geste === "lectures" ? (
            <div className="grid grid-cols-2 gap-2">
              <label className={ETIQUETTE}>
                {t("tour.geste.nombre")}
                <input
                  inputMode="numeric"
                  value={saisie.nombre}
                  onChange={(e) => changer({ nombre: e.target.value })}
                  className={CHAMP}
                />
              </label>
              <label className={ETIQUETTE}>
                {t("tour.geste.mois")}
                <input
                  type="month"
                  value={saisie.moisDesLectures}
                  onChange={(e) => changer({ moisDesLectures: e.target.value })}
                  className={CHAMP}
                />
              </label>
            </div>
          ) : null}
          <MotifDuGeste motif={motif} setMotif={setMotif} />
        </section>
      )}

      <h3 className="pt-3 text-[13px] font-semibold">{t("tour.avantage.change")}</h3>
      {!faits && !avantage ? (
        <p className="text-[12.5px] text-muted-foreground">{t("tour.avantage.aCompleter")}</p>
      ) : !faits && apercu.isPending && licences.length > 0 ? (
        <p role="status" className="text-[12.5px] text-muted-foreground">
          {t("common.loading")}
        </p>
      ) : (
        <ul
          aria-live="polite"
          data-effets
          className={cn(
            "divide-y divide-border border-y border-border",
            !faits && apercu.isPlaceholderData && "opacity-60",
          )}
        >
          {effetsParPme(pme, resultats).map(({ pme: p, meme, resultat }) => {
            const accordable = !meme && resultat?.ok === true;
            const Icone = accordable || meme ? Check : CircleAlert;
            return (
              <li key={p.id} data-effet={p.id} className="flex gap-2.5 py-2.5">
                <Icone
                  size={16}
                  aria-hidden
                  className={cn(
                    "mt-0.5 shrink-0",
                    accordable
                      ? faits
                        ? "text-etat-ok"
                        : "text-foreground"
                      : meme
                        ? "text-muted-foreground"
                        : "text-etat-warn",
                  )}
                />
                <div className="min-w-0 flex-1 text-[12.5px]">
                  <p className="truncate text-[13px] font-medium">{p.nom}</p>
                  {meme ? (
                    <p className="text-muted-foreground">
                      {t("tour.avantage.meme", { nom: meme.nom })}
                    </p>
                  ) : !p.licence_id ? (
                    <p className="text-muted-foreground">{t("tour.etat.sans_licence")}</p>
                  ) : resultat?.ok ? (
                    <Effet effet={resultat.effet} />
                  ) : resultat ? (
                    <p className="text-muted-foreground">
                      {phraseDuRefus(resultat.refus) ?? t("common.error")}
                    </p>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {complete ? (
        <p className="text-[11.5px] text-muted-foreground">{t("tour.avantage.terme")}</p>
      ) : null}
      <LectureEnEchec lectures={faits ? [grille] : [grille, apercu]} ou={OU} />
      {echec ? (
        <p role="alert" className="text-[12.5px] text-etat-stop">
          {texteDeLErreur(echec, OU, t("common.error"))}
        </p>
      ) : null}
      {faits ? null : (
        <button
          type="submit"
          disabled={
            !avantage || !aJour || concernes === 0 || motif.trim() === "" || accorder.isPending
          }
          className={cn(
            "h-11 w-full bg-foreground px-4 text-[13px] font-medium text-background disabled:opacity-40",
            FOCUS,
          )}
        >
          {accorder.isPending
            ? t("common.loading")
            : aJour && concernes === 0
              ? t("tour.avantage.aucun")
              : t("tour.avantage.confirmer", { count: aJour ? concernes : licences.length })}
        </button>
      )}
    </form>
  );
}

/** Les offres de la grille en vigueur, avec ce qu'elles comprennent. */
function ChoixDeLOffre({
  offres,
  choisie,
  choisir,
}: {
  offres: readonly LigneDOffre[];
  choisie: string;
  choisir: (code: string) => void;
}) {
  const { t, locale } = useI18n();
  return (
    <div role="radiogroup" aria-label={t("tour.col.offre")} className="grid grid-cols-2 gap-2">
      {offres.map((o) => {
        const societes = Number(o["organisations_incluses"]);
        const places = Number(o["sieges_inclus"]);
        const comprend = [
          t("tour.don.lectures.nombre", {
            n: quantite(String(Number(o["lectures_par_organisation"]) * societes), locale),
          }),
          ...(places > 0 ? [t("tour.don.places", { count: places })] : []),
          t("pme.societes.nombre", { count: societes }),
        ];
        return (
          <button
            key={o.code}
            type="button"
            role="radio"
            aria-checked={choisie === o.code}
            onClick={() => choisir(o.code)}
            className={cn(
              "min-h-16 border px-3 py-2.5 text-start",
              FOCUS,
              choisie === o.code ? CHOISI : LIBRE,
            )}
          >
            <span className="block text-[13px] font-medium">{String(o["libelle"])}</span>
            <span
              className={cn(
                "block text-[11.5px]",
                choisie === o.code ? "opacity-80" : "text-muted-foreground",
              )}
            >
              {comprend.join(" · ")}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Des durées toutes faites, une seule choisie. */
function Puces<N extends number>({
  valeurs,
  choisie,
  choisir,
  libelle,
}: {
  valeurs: readonly N[];
  choisie: (n: N) => boolean;
  choisir: (n: N) => void;
  libelle: (n: N) => string;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {valeurs.map((n) => (
        <button
          key={n}
          type="button"
          aria-pressed={choisie(n)}
          onClick={() => choisir(n)}
          className={cn("h-11 border px-3.5 text-[12.5px]", FOCUS, choisie(n) ? CHOISI : LIBRE)}
        >
          {libelle(n)}
        </button>
      ))}
    </div>
  );
}

function ChampDeDate({
  libelle,
  valeur,
  min,
  changer,
}: {
  libelle: string;
  valeur: string;
  min?: string;
  changer: (jour: string) => void;
}) {
  return (
    <label className={ETIQUETTE}>
      {libelle}
      <input
        type="date"
        value={valeur}
        min={min || jourLocal(new Date())}
        onChange={(e) => changer(e.target.value)}
        className={CHAMP}
      />
    </label>
  );
}

const TON_DU_MOMENT = {
  paye: "bg-etat-ok",
  offert: "bg-etat-info",
  a_payer: "bg-foreground/30",
} as const;

/** L'effet d'un avantage : ses jours, un moment par ligne, puis ce qu'ils entraînent. */
function Effet({ effet }: { effet: EffetDUnAvantage }) {
  const { t, locale } = useI18n();
  const jour = (iso: string) => dateCourte(iso, locale);
  if (!("du" in effet)) {
    return typeof effet.apres === "number" ? (
      <p>
        {t("tour.avantage.effet.lectures", {
          avant: quantite(String(effet.avant), locale),
          apres: quantite(String(effet.apres), locale),
        })}
      </p>
    ) : (
      <p>
        {t("tour.avantage.effet.delai", {
          avant: jour(String(effet.avant)),
          apres: jour(effet.apres),
        })}
      </p>
    );
  }
  return (
    <>
      <ol className="mt-1 space-y-0.5">
        {friseDe(effet, jourLocal(new Date())).map((m) => (
          <li
            key={m.cle}
            data-moment={m.ton}
            className={cn(
              "grid grid-cols-[9px_minmax(0,1fr)] items-baseline gap-2.5",
              m.cle === "tour.avantage.frise.offert" && "font-medium",
            )}
          >
            <span aria-hidden className={cn("h-[9px] w-[9px]", TON_DU_MOMENT[m.ton])} />
            <span>
              {t(m.cle, {
                offre: m.offre,
                du: m.dates.du ? jour(m.dates.du) : "",
                au: m.dates.au ? jour(m.dates.au) : "",
              })}
            </span>
          </li>
        ))}
      </ol>
      {effet.lectures !== null ? (
        <p className="mt-1 text-muted-foreground">
          {t("tour.avantage.effet.parMois", { n: quantite(String(effet.lectures), locale) })}
        </p>
      ) : null}
      {effet.retiree ? (
        <p>
          {t("tour.avantage.effet.retiree", {
            montant: montantEtDevise(effet.retiree.ttc, effet.retiree.devise),
          })}
        </p>
      ) : null}
      {effet.comptabilite ? (
        <p className="text-muted-foreground">
          {t("tour.avantage.effet.comptabilite", { nom: effet.comptabilite })}
        </p>
      ) : null}
    </>
  );
}
