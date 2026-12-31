/**
 * Tour › Questions à Malica (maquette approuvée le 31 décembre 2026) : les nombres et les prix, les questions
 * données une société ou une comptabilité à la fois, et ce que le mois a coûté.
 *
 * Rien n'est compté ici : la base tient le solde de chacun et refuse un réglage qui ne se tient pas. Le coût
 * d'un don se lit avant de valider ; le nombre donné n'a pas de maximum.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useGesteUnique } from "@/hooks/use-geste-unique";
import { useI18n } from "@/i18n";
import { montant, montantASaisir, quantite } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";
import type { OrganisationEmettrice, QuestionsDeLaTour } from "@malica/socle/ports/repositories";

import { ChoisirUneOrganisation } from "./choisir-une-organisation";
import {
  BOUTON,
  CARTE,
  CHAMP,
  OU,
  SECONDAIRE,
  TEXTE,
  TITRE,
  ltr,
  montantTape,
  useRetour,
} from "./commun";
import { Tableau } from "./ui";

const CLE = ["tour-questions"] as const;
const LIEU = `${OU}/questions`;
/** Les lots de la maquette : quatre places, plus si le réglage en porte davantage. */
const PLACES_DE_LOT = 4;

const useQuestions = () =>
  useQuery({ queryKey: CLE, queryFn: () => office().tour.questions(), staleTime: 0 });

/** Un nombre entier tapé, zéro compris ; `null` s'il ne se lit pas. */
function entier(texte: string): number | null {
  const n = Number(texte.trim());
  return /^\d+$/.test(texte.trim()) && Number.isSafeInteger(n) ? n : null;
}

function Champ({
  libelle,
  valeur,
  poser,
  decimal = false,
}: {
  libelle: string;
  valeur: string;
  poser: (v: string) => void;
  decimal?: boolean;
}) {
  return (
    <label className={`${TEXTE} flex min-w-0 flex-col gap-1`}>
      {libelle}
      <input
        value={valeur}
        onChange={(e) => poser(e.target.value)}
        inputMode={decimal ? "decimal" : "numeric"}
        dir="ltr"
        className={`${CHAMP} num mt-auto w-full flex-none`}
      />
    </label>
  );
}

/** Le motif et le bouton : le pied des deux cartes qui enregistrent. */
function Pied({
  motif,
  poser,
  pret,
  retour,
}: {
  motif: string;
  poser: (v: string) => void;
  pret: boolean;
  retour: ReturnType<typeof useRetour>;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-2 pt-1">
      <input
        value={motif}
        onChange={(e) => poser(e.target.value)}
        placeholder={t("common.motif")}
        aria-label={t("common.motif")}
        className={`${CHAMP} flex-none`}
      />
      <button type="submit" disabled={!pret} className={BOUTON}>
        {t("tour.enregistrer")}
      </button>
      {retour.retour ? (
        <p role={retour.role} className={retour.classe}>
          {retour.retour}
        </p>
      ) : null}
    </div>
  );
}

/* --------------------------------------------------------- nombres et prix */

export function NombresEtPrix() {
  const { t } = useI18n();
  const questions = useQuestions();
  return (
    <section className={CARTE}>
      <h2 className={TITRE}>{t("tour.questions.reglage")}</h2>
      <p className={TEXTE}>{t("tour.questions.reglage.aide")}</p>
      <LectureEnEchec lectures={[questions]} ou={LIEU} />
      {questions.isPending ? <p className={TEXTE}>{t("common.loading")}</p> : null}
      {questions.data ? <Reglage reglage={questions.data.reglage} /> : null}
    </section>
  );
}

function Reglage({ reglage }: { reglage: QuestionsDeLaTour["reglage"] }) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const retour = useRetour();
  const [offres, setOffres] = useState<Record<string, string>>({});
  const [essai, setEssai] = useState("");
  const [comptabilite, setComptabilite] = useState("");
  const [lots, setLots] = useState<{ questions: string; prix: string }[]>([]);
  const [motif, setMotif] = useState("");

  useEffect(() => {
    setOffres(Object.fromEntries(reglage.offres.map((o) => [o.code, String(o.questions)])));
    setEssai(String(reglage.essai));
    setComptabilite(String(reglage.comptabilite));
    setLots(
      Array.from({ length: Math.max(PLACES_DE_LOT, reglage.lots.length) }, (_, i) => {
        const lot = reglage.lots[i];
        return {
          questions: lot ? String(lot.questions) : "",
          // « 12.000 » se relit « 12 », « 12.500 » se relit « 12,5 ».
          prix: lot ? montantASaisir(String(Number(lot.prix_ht)), locale) : "",
        };
      }),
    );
  }, [reglage, locale]);

  const parOffre = Object.fromEntries(
    reglage.offres.map((o) => [o.code, entier(offres[o.code] ?? "")]),
  );
  const vendus = lots
    .filter((l) => l.questions.trim() !== "" || l.prix.trim() !== "")
    .map((l) => ({ questions: entier(l.questions), prix_ht: montantTape(l.prix, 3) }));
  const lisible =
    entier(essai) !== null &&
    entier(comptabilite) !== null &&
    Object.values(parOffre).every((n) => n !== null) &&
    vendus.every((l) => l.questions && l.prix_ht !== null && Number(l.prix_ht) > 0);

  const regler = useGesteUnique({
    mutationFn: () =>
      office().tour.reglerQuestions(
        {
          parOffre: parOffre as Record<string, number>,
          essai: entier(essai)!,
          comptabilite: entier(comptabilite)!,
          lots: vendus as { questions: number; prix_ht: string }[],
        },
        motif.trim(),
      ),
    onSuccess: async () => {
      retour.setRetour(t("tour.fait"));
      setMotif("");
      await qc.invalidateQueries({ queryKey: CLE });
    },
    onError: retour.echec,
  });
  const pret = lisible && motif.trim() !== "" && !regler.isPending;
  const majLot = (i: number, de: Partial<(typeof lots)[number]>) =>
    setLots((avant) => avant.map((l, j) => (j === i ? { ...l, ...de } : l)));

  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (pret) regler.mutate();
      }}
    >
      <p className={`${TEXTE} font-semibold`}>{t("tour.questions.societes")}</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {reglage.offres.map((o) => (
          <Champ
            key={o.code}
            libelle={o.libelle}
            valeur={offres[o.code] ?? ""}
            poser={(v) => setOffres((avant) => ({ ...avant, [o.code]: v }))}
          />
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="flex flex-col">
          <p className={`${TEXTE} font-semibold`}>{t("tour.questions.essai")}</p>
          <Champ libelle={t("tour.questions.essai.champ")} valeur={essai} poser={setEssai} />
        </div>
        <div className="flex flex-col">
          <p className={`${TEXTE} font-semibold`}>{t("tour.questions.comptabilites")}</p>
          <Champ
            libelle={t("tour.questions.comptabilites.champ")}
            valeur={comptabilite}
            poser={setComptabilite}
          />
        </div>
      </div>
      <p className={`${TEXTE} font-semibold`}>{t("tour.questions.lots")}</p>
      <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-4">
        {lots.map((l, i) => (
          <div key={i} data-lot={i} className="grid grid-cols-2 gap-2">
            <Champ
              libelle={t("tour.questions.nombre")}
              valeur={l.questions}
              poser={(questions) => majLot(i, { questions })}
            />
            <Champ
              libelle={t("tour.champ.prix_ht")}
              valeur={l.prix}
              poser={(prix) => majLot(i, { prix })}
              decimal
            />
          </div>
        ))}
      </div>
      <Pied motif={motif} poser={setMotif} pret={pret} retour={retour} />
    </form>
  );
}

/* --------------------------------------------------------- donner des questions */

export function DonnerDesQuestions() {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const questions = useQuestions();
  const retour = useRetour();
  const [organisation, setOrganisation] = useState<OrganisationEmettrice | null>(null);
  const [nombre, setNombre] = useState("");
  const [chaqueMois, setChaqueMois] = useState(true);
  const [motif, setMotif] = useState("");
  const n = entier(nombre);

  const fait = async () => {
    retour.setRetour(t("tour.fait"));
    await qc.invalidateQueries({ queryKey: CLE });
  };
  const donner = useGesteUnique({
    mutationFn: (o: OrganisationEmettrice) =>
      office().tour.donnerQuestions(o.organisation_id, n!, chaqueMois, motif.trim()),
    onSuccess: async () => {
      setOrganisation(null);
      setNombre("");
      setMotif("");
      await fait();
    },
    onError: retour.echec,
  });
  const pret = organisation !== null && !!n && motif.trim() !== "" && !donner.isPending;
  const dons = questions.data?.dons ?? [];

  return (
    <section className={CARTE}>
      <h2 className={TITRE}>{t("tour.questions.donner")}</h2>
      <p className={TEXTE}>{t("tour.questions.donner.aide")}</p>
      <LectureEnEchec lectures={[questions]} ou={LIEU} />
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (pret) donner.mutate(organisation);
        }}
      >
        <div className="grid grid-cols-1 items-start gap-2 sm:grid-cols-3">
          <div className={`${TEXTE} flex min-w-0 flex-col gap-1`}>
            {t("tour.questions.qui")}
            <ChoisirUneOrganisation
              // Un don enregistré vide la recherche avec le reste.
              key={dons.length}
              choisie={organisation}
              choisir={(o) => {
                setOrganisation(o);
                retour.setRetour(null);
              }}
            />
          </div>
          <label className={`${TEXTE} flex min-w-0 flex-col gap-1`}>
            {t("tour.questions.nombre")}
            <input
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              inputMode="numeric"
              dir="ltr"
              className={`${CHAMP} num min-h-[44px] w-full flex-none`}
            />
          </label>
          <label className={`${TEXTE} flex min-w-0 flex-col gap-1`}>
            {t("tour.questions.quand")}
            <select
              value={chaqueMois ? "mois" : "une"}
              onChange={(e) => setChaqueMois(e.target.value === "mois")}
              className={`${CHAMP} min-h-[44px] w-full flex-none`}
            >
              <option value="mois">{t("tour.questions.chaqueMois")}</option>
              <option value="une">{t("tour.questions.uneFois")}</option>
            </select>
          </label>
        </div>
        {n && questions.data ? (
          <p className="text-[13px] font-medium" aria-live="polite" data-cout>
            {t(chaqueMois ? "tour.questions.cout.mois" : "tour.questions.cout", {
              count: n,
              n: quantite(String(n), locale),
              cout: ltr(montant((n * Number(questions.data.cout_par_question)).toFixed(2), locale)),
            })}
          </p>
        ) : null}
        <Pied motif={motif} poser={setMotif} pret={pret} retour={retour} />
      </form>
      {dons.length > 0 ? (
        <>
          <p className={`${TEXTE} pt-3 font-semibold`}>{t("tour.questions.dons")}</p>
          <ul className="divide-y divide-border">
            {dons.map((d) => (
              <UnDon key={d.id} don={d} surArret={fait} surEchec={retour.echec} />
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

/** Arrêter un don se motive comme le donner : le motif s'ouvre au clic, puis se confirme. */
function UnDon({
  don: d,
  surArret,
  surEchec,
}: {
  don: QuestionsDeLaTour["dons"][number];
  surArret: () => Promise<void>;
  surEchec: (e: unknown) => void;
}) {
  const { t, locale } = useI18n();
  const [ouvert, setOuvert] = useState(false);
  const [motif, setMotif] = useState("");
  const arreter = useGesteUnique({
    mutationFn: () => office().tour.arreterDonDeQuestions(d.id, motif.trim()),
    onSuccess: surArret,
    onError: surEchec,
  });
  const pret = motif.trim() !== "" && !arreter.isPending;
  return (
    <li className="space-y-2 py-3" data-don={d.id}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px]">
        <span className="min-w-[10rem] flex-1 break-words">
          <span className="font-medium">{d.nom}</span>
          <span className="block text-muted-foreground">{d.motif}</span>
        </span>
        <span className="text-muted-foreground">
          {t(d.chaque_mois ? "tour.questions.don.mois" : "tour.questions.don.une", {
            n: quantite(String(d.nombre), locale),
            utilisees: quantite(String(d.utilisees), locale),
          })}
        </span>
        <button
          type="button"
          aria-expanded={ouvert}
          onClick={() => setOuvert(!ouvert)}
          className={SECONDAIRE}
        >
          {t(ouvert ? "common.cancel" : "tour.don.arreter")}
        </button>
      </div>
      {ouvert ? (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (pret) arreter.mutate();
          }}
        >
          <input
            value={motif}
            onChange={(e) => setMotif(e.target.value)}
            placeholder={t("common.motif")}
            aria-label={t("common.motif")}
            className={CHAMP}
          />
          <button type="submit" disabled={!pret} className={BOUTON}>
            {t("tour.don.arreter")}
          </button>
        </form>
      ) : null}
    </li>
  );
}

/* --------------------------------------------------------- utilisées ce mois */

export function QuestionsDuMois() {
  const { t, locale } = useI18n();
  const questions = useQuestions();
  return (
    <section className={CARTE}>
      <h2 className={TITRE}>{t("tour.questions.mois")}</h2>
      <LectureEnEchec lectures={[questions]} ou={LIEU} />
      {questions.isPending ? <p className={TEXTE}>{t("common.loading")}</p> : null}
      {questions.data ? (
        <Tableau
          legende={t("tour.questions.mois")}
          colonnes={[
            { libelle: t("tour.questions.origine") },
            { libelle: t("tour.questions.nombre"), fin: true },
            { libelle: t("tour.questions.coutIa"), fin: true },
          ]}
        >
          {questions.data.mois.map((m) => (
            <tr key={m.origine}>
              <td>{t(`tour.questions.origine.${m.origine}`)}</td>
              <td className="num text-end">{quantite(String(m.questions), locale)}</td>
              <td className="num text-end">
                {ltr(`${montant(Number(m.cout).toFixed(2), locale)} $`)}
              </td>
            </tr>
          ))}
        </Tableau>
      ) : null}
    </section>
  );
}
