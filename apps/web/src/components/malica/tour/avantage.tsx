/**
 * « Accorder un avantage » (26 décembre 2026) : une durée offerte, un délai de paiement ou des
 * lectures en plus, à une société (fiche « Gérer ») ou à plusieurs (liste des PME).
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
  PmeDeLaTour,
  ResultatDUnAvantage,
} from "@malica/socle/ports/repositories";

import { useGesteUnique } from "@/hooks/use-geste-unique";
import { useI18n } from "@/i18n";
import {
  avantageSaisi,
  DUREES,
  effetsParPme,
  GESTES_D_AVANTAGE,
  licencesDe,
  LIBELLE_DE_L_AVANTAGE,
  parParts,
  type GesteDAvantage,
} from "@/lib/avantages-de-la-tour";
import { phraseDuRefus, texteDeLErreur } from "@/lib/erreur-lisible";
import { jourLocal, moisLocal, montantEtDevise, quantite } from "@/lib/lisible";
import { cn } from "@/lib/utils";
import { office } from "@/verticals/malica-office/composition";

import { CLE_CLIENTS, CLE_GRILLE, CLE_LICENCES, dateCourte } from "./donnees";
import { CHAMP_DU_PANNEAU, ChoixDuGeste, FOCUS, MotifDuGeste, PanneauLateral } from "./ui";

const CLE_APERCU = ["tour-avantage-apercu"];
const OU = "components/malica/tour/avantage";
const ETIQUETTE = "block text-[11.5px] text-muted-foreground";
const CHOIX = cn(CHAMP_DU_PANNEAU, "mt-1 text-foreground");
const CHAMP = cn(CHOIX, "num dark:[color-scheme:dark]");

/** Accorder à plusieurs : le panneau que la sélection de la liste ouvre. */
export function PanneauDAvantage({
  pme,
  fermer,
}: {
  pme: PmeDeLaTour[];
  fermer: (accorde: boolean) => void;
}) {
  const { t } = useI18n();
  const [geste, setGeste] = useState<GesteDAvantage>("offrir");
  const [motif, setMotif] = useState("");
  const [accorde, setAccorde] = useState(false);
  return (
    <PanneauLateral
      titre={t("tour.avantage.titre")}
      sousTitre={t("tour.avantage.pme", { count: pme.length })}
      fermer={() => fermer(accorde)}
    >
      <section className="space-y-3">
        {accorde ? null : (
          <ChoixDuGeste
            libelle={t("tour.avantage.titre")}
            gestes={GESTES_D_AVANTAGE.map((g) => ({
              cle: g,
              libelle: t(LIBELLE_DE_L_AVANTAGE[g]),
            }))}
            choisi={geste}
            choisir={setGeste}
          />
        )}
        <FormulaireDAvantage
          key={geste}
          geste={geste}
          pme={pme}
          motif={motif}
          setMotif={setMotif}
          accordeA={() => setAccorde(true)}
        />
        {accorde ? (
          <button
            type="button"
            onClick={() => fermer(true)}
            className={cn("h-11 w-full border border-border bg-card px-4 text-[13px]", FOCUS)}
          >
            {t("tour.fermer")}
          </button>
        ) : null}
      </section>
    </PanneauLateral>
  );
}

/** Un avantage : ses champs, son motif, son effet sur chaque société, puis le geste. */
export function FormulaireDAvantage({
  geste,
  pme,
  motif,
  setMotif,
  accordeA,
}: {
  geste: GesteDAvantage;
  pme: readonly PmeDeLaTour[];
  motif: string;
  setMotif: (v: string) => void;
  accordeA?: () => void;
}) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [duree, setDuree] = useState<number | null>(1);
  const [jour, setJour] = useState("");
  const [offre, setOffre] = useState("");
  const [nombre, setNombre] = useState("");
  const [mois, setMois] = useState(() => moisLocal(new Date()));
  // Un formulaire, un envoi : renvoyé après une coupure, il n'accorde rien une seconde fois.
  const [envoi] = useState(() => crypto.randomUUID());
  const [faits, setFaits] = useState<ResultatDUnAvantage[] | null>(null);

  const licences = licencesDe(pme);
  const avantage = avantageSaisi({ geste, duree, jour, offre, nombre, mois });
  const apercu = useQuery({
    queryKey: [...CLE_APERCU, licences, avantage],
    queryFn: () =>
      parParts(licences, (part) => office().tour.avantagesApercu(part, avantage!, envoi)),
    enabled: avantage !== null && licences.length > 0 && faits === null,
    placeholderData: keepPreviousData,
    gcTime: 0,
  });
  const grille = useQuery({
    queryKey: CLE_GRILLE,
    queryFn: () => office().tour.grilleEnVigueur(),
    enabled: geste === "offrir",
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
  const echec = accorder.error ?? (faits ? null : apercu.error);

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
        <>
          {geste === "offrir" ? (
            <>
              <div className="grid grid-cols-2 gap-2">
                <label className={ETIQUETTE}>
                  {t("tour.col.offre")}
                  <select
                    value={offre}
                    onChange={(e) => setOffre(e.target.value)}
                    className={CHOIX}
                  >
                    <option value="">{t("tour.avantage.celle")}</option>
                    {(grille.data?.offres ?? []).map((o) => (
                      <option key={String(o["code"])} value={String(o["code"])}>
                        {String(o["libelle"])}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={ETIQUETTE}>
                  {t("tour.avantage.duree")}
                  <select
                    value={duree === null ? "date" : String(duree)}
                    onChange={(e) =>
                      setDuree(e.target.value === "date" ? null : Number(e.target.value))
                    }
                    className={CHOIX}
                  >
                    {DUREES.map((d, i) => (
                      <option key={i} value={String(i)}>
                        {"jours" in d
                          ? t("tour.avantage.duree.jours", { count: d.jours })
                          : t("tour.avantage.duree.mois", { count: d.mois })}
                      </option>
                    ))}
                    <option value="date">{t("tour.avantage.duree.date")}</option>
                  </select>
                </label>
              </div>
              {offre ? (
                <p className="text-[11.5px] text-muted-foreground">
                  {t("tour.avantage.offre.aide")}
                </p>
              ) : null}
            </>
          ) : null}
          {geste === "delai" || (geste === "offrir" && duree === null) ? (
            <label className={ETIQUETTE}>
              {t(geste === "delai" ? "tour.avantage.ouvert" : "tour.avantage.jusquau")}
              <input
                type="date"
                value={jour}
                min={jourLocal(new Date())}
                onChange={(e) => setJour(e.target.value)}
                className={CHAMP}
              />
            </label>
          ) : null}
          {geste === "lectures" ? (
            <div className="grid grid-cols-2 gap-2">
              <label className={ETIQUETTE}>
                {t("tour.geste.nombre")}
                <input
                  inputMode="numeric"
                  value={nombre}
                  onChange={(e) => setNombre(e.target.value)}
                  className={CHAMP}
                />
              </label>
              <label className={ETIQUETTE}>
                {t("tour.geste.mois")}
                <input
                  type="month"
                  value={mois}
                  onChange={(e) => setMois(e.target.value)}
                  className={CHAMP}
                />
              </label>
            </div>
          ) : null}
          <MotifDuGeste motif={motif} setMotif={setMotif} />
        </>
      )}

      <h4 className="pt-2 text-[12px] text-muted-foreground">{t("tour.avantage.change")}</h4>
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

/** L'effet d'un avantage, en phrases : la durée d'abord, puis ce qu'elle entraîne. */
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
      <p>
        {t(effet.essai ? "tour.avantage.effet.essai" : "tour.avantage.effet.offert", {
          offre: effet.offre,
          du: jour(effet.du),
          au: jour(effet.au),
        })}
      </p>
      {effet.lectures_de && effet.lectures !== null ? (
        <p>
          {t("tour.avantage.effet.lecturesDe", {
            offre: effet.lectures_de,
            du: jour(effet.du),
            au: jour(effet.au),
            n: quantite(String(effet.lectures), locale),
          })}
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
