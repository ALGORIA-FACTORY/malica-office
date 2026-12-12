/**
 * Le pied de facture de « Ce que j'ai lu, ligne par ligne ».
 *
 * ================================================================= POURQUOI
 *
 * 10 novembre 2026, facture manuscrite scannée sur le staging : la TVA et le
 * total sortaient « — », et l'écran disait « Les montants lus ne vérifient pas
 * ce total » — d'un total qu'il n'avait pas lu. La source de la TVA existait
 * pourtant : le lecteur avait trouvé le jeton, sans pouvoir le lire comme un
 * montant.
 *
 * Deux choses distinctes se disent donc à part :
 *   - un montant NON LU : on le nomme, et s'il a une source on y mène ;
 *   - un total LU que la somme des montants lus ne donne pas : le message
 *     d'avant, inchangé.
 *
 * Rien n'est calculé ici (R2, R3) : un montant non lu reste non lu. La TVA de chaque taux et
 * leur somme viennent du jugement (`tvaDuJugement`, 12 décembre 2026), qui ne compose rien
 * d'une base non prouvée.
 */
import { Fragment, type ReactNode } from "react";

import { MotDuChamp } from "@/components/malica/mot-du-champ";
import { useI18n } from "@/i18n";
import type { EtatDuChamp } from "@/lib/fiche-de-la-piece";
import { cn } from "@/lib/utils";

export interface MontantDuPied {
  /** Le chemin du champ dans la lecture (« totals.vat ») : celui de sa source. */
  champ: string;
  libelle: string;
  /** Le montant déjà lisible, ou `null` s'il n'a pas été lu. */
  valeur: string | null;
  /** Le lecteur a-t-il situé ce montant sur la pièce ? */
  aUneSource: boolean;
  /** Son état, le même que dans l'onglet Lecture (`etatDuChamp`). */
  etat?: EtatDuChamp;
  /** Ce que la lecture avait lu, montré sous un montant corrigé. */
  lue?: string | null;
  /** D'où vient un montant que la pièce n'imprime pas tel quel (« Somme des taux »). */
  note?: string | null;
}

/** Un taux de TVA : sa base et sa TVA, chacune avec son crayon (12 décembre 2026). */
export interface TauxDuPied {
  cle: string;
  base: MontantDuPied;
  tva: MontantDuPied;
}

/** Un droit du pied : son chemin de citation, pour que le crayon le désigne. */
export interface DroitDuPied {
  cle: string;
  champ: string;
  libelle: string;
  valeur: string | null;
  etat?: EtatDuChamp;
  lue?: string | null;
}

/** Le crayon d'un champ : 44 px, nommé par le champ qu'il corrige. */
function Crayon({ libelle, onClick }: { libelle: string; onClick: () => void }) {
  const { t } = useI18n();
  const nom = t("pme.crayon.modifier", { champ: libelle });
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={nom}
      title={nom}
      className="-my-2 -me-2.5 inline-flex h-11 w-11 flex-none items-center justify-center rounded-full text-text-2 hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-foreground"
    >
      <svg viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current stroke-2" aria-hidden>
        <path d="M4 20h4L19 9l-4-4L4 16z" />
      </svg>
    </button>
  );
}

export function PiedDeLecture({
  base,
  tva,
  taux = [],
  droits,
  total,
  retenue,
  remise,
  ttcImprime,
  totalAvantRetenue,
  devise,
  parLeCabinet,
  totalNeFermePas,
  onVoirLaSource,
  onCorriger,
}: {
  base: MontantDuPied;
  tva: MontantDuPied;
  /** Les taux d'une pièce à plusieurs taux, sous la TVA ; vide : un seul taux, rien à détailler. */
  taux?: ReadonlyArray<TauxDuPied>;
  droits: ReadonlyArray<DroitDuPied>;
  total: MontantDuPied;
  /**
   * La retenue à la source (pilote, 22 novembre 2026). Présente avec une valeur, le total
   * lu est le NET À PAYER, et `totalAvantRetenue` — le dû que le moteur a jugé — s'affiche
   * au-dessus. Sans valeur, la ligne se montre vide avec son crayon : on la dit.
   */
  retenue?: MontantDuPied | undefined;
  /**
   * La remise globale lue au pied (9 décembre 2026), montrée SANS crayon : la base HT lue est
   * déjà nette, la corriger ne changerait aucun total. Absente : aucune ligne.
   */
  remise?: { libelle: string; valeur: string; prouvee: boolean } | null | undefined;
  /**
   * Le TTC que la pièce imprime avant son timbre (12 décembre 2026), montré SANS crayon entre la
   * TVA et les droits ; le total est alors le net à payer. Absent : aucune ligne.
   */
  ttcImprime?: { libelle: string; valeur: string; prouvee: boolean } | null | undefined;
  totalAvantRetenue?: string | null | undefined;
  devise: string;
  /** Les montants viennent de l'écriture du cabinet : ils n'ont pas à être « lus ». */
  parLeCabinet: boolean;
  /** Le jugement dit que les montants lus ne ferment pas le total. */
  totalNeFermePas: boolean;
  onVoirLaSource: (champ: string) => void;
  /**
   * Le crayon : corriger ce champ. Absent quand la pièce n'est plus à la
   * personne (engagée : la correction passe par le cabinet).
   */
  onCorriger?: ((champ: string, libelle: string) => void) | undefined;
}) {
  const { t, locale } = useI18n();
  const nonLus = parLeCabinet ? [] : [base, tva, total].filter((m) => m.valeur === null);
  const valeur = (m: MontantDuPied, suffixe = "") =>
    m.valeur !== null ? (
      `${m.valeur}${suffixe}`
    ) : parLeCabinet ? (
      "—"
    ) : m.aUneSource ? (
      <button
        type="button"
        onClick={() => onVoirLaSource(m.champ)}
        className="min-h-[44px] text-signal-warn underline underline-offset-2"
      >
        {t("pme.detail.nonLuVoir")}
      </button>
    ) : (
      <span className="text-signal-warn">{t("pme.detail.nonLu")}</span>
    );

  /** Une ligne du pied : le libellé et son état, la valeur et son crayon. */
  const ligne = (
    champ: string,
    libelle: string,
    contenu: ReactNode,
    m: {
      etat?: EtatDuChamp | undefined;
      lue?: string | null | undefined;
      note?: string | null | undefined;
    },
    classes: { ligne: string; libelle: string; valeur: string },
    crayon = true,
  ) => (
    <div
      data-retour-cle={champ}
      className={cn(
        "-mx-2 flex items-baseline justify-between gap-3 rounded-lg px-2",
        classes.ligne,
      )}
    >
      <span className="grid">
        <span className={classes.libelle}>{libelle}</span>
        {!parLeCabinet && m.etat ? (
          <MotDuChamp etat={m.etat} lue={m.lue ? `${m.lue} ${devise}`.trim() : null} />
        ) : null}
        {!parLeCabinet && m.note ? (
          <span className="text-[11.5px] text-text-2">{m.note}</span>
        ) : null}
      </span>
      <span className="flex items-baseline gap-1">
        <span className={cn("num whitespace-nowrap", classes.valeur)}>{contenu}</span>
        {!parLeCabinet && onCorriger && crayon ? (
          <Crayon libelle={libelle} onClick={() => onCorriger(champ, libelle)} />
        ) : null}
      </span>
    </div>
  );

  return (
    <>
      {remise && !parLeCabinet
        ? ligne(
            "remise",
            remise.libelle,
            `${remise.valeur} ${devise}`,
            { etat: remise.prouvee ? { genre: "prouve" } : { genre: "lu" } },
            {
              ligne: "border-t border-foreground pt-3",
              libelle: "text-[13.5px] text-text-2",
              valeur: "text-[13.5px] text-text-2",
            },
            false,
          )
        : null}
      {ligne(base.champ, base.libelle, valeur(base), base, {
        ligne: remise && !parLeCabinet ? "pt-1.5" : "border-t border-foreground pt-3",
        libelle: "text-[13.5px] font-semibold",
        valeur: "text-[13.5px] font-semibold",
      })}
      {ligne(tva.champ, tva.libelle, valeur(tva), tva, {
        ligne: "pt-1.5",
        libelle: "text-[13.5px]",
        valeur: "text-[13.5px]",
      })}
      {parLeCabinet
        ? null
        : taux.map((x) => (
            <Fragment key={x.cle}>
              {[x.base, x.tva].map((m) => (
                <Fragment key={m.champ}>
                  {ligne(m.champ, m.libelle, valeur(m), m, {
                    ligne: "ps-5 pt-1",
                    libelle: "text-[12.5px] text-text-2",
                    valeur: "text-[12.5px] text-text-2",
                  })}
                </Fragment>
              ))}
            </Fragment>
          ))}
      {ttcImprime && !parLeCabinet
        ? ligne(
            "ttc_imprime",
            ttcImprime.libelle,
            `${ttcImprime.valeur} ${devise}`,
            { etat: ttcImprime.prouvee ? { genre: "prouve" } : { genre: "lu" } },
            {
              ligne: "pt-1.5",
              libelle: "text-[13.5px] font-semibold",
              valeur: "text-[13.5px] font-semibold",
            },
            false,
          )
        : null}
      {droits.map((d) => (
        <Fragment key={d.cle}>
          {ligne(d.champ, d.libelle, d.valeur ?? "—", d, {
            ligne: "pt-1.5",
            libelle: "text-[13.5px]",
            valeur: "text-[13.5px]",
          })}
        </Fragment>
      ))}
      {retenue && retenue.valeur !== null && totalAvantRetenue ? (
        <>
          {/* Le dû avant la retenue : jugé par le moteur, il ne se corrige pas ici. */}
          <div className="mt-2 flex items-baseline justify-between gap-3 border-t border-foreground pt-3">
            <span className="text-[13.5px] font-semibold">
              {t("pme.extract.totalAvantRetenue")}
            </span>
            <span className="num text-[13.5px] font-semibold">
              {totalAvantRetenue} {devise}
            </span>
          </div>
          {ligne(retenue.champ, retenue.libelle, `− ${retenue.valeur}`, retenue, {
            ligne: "pt-1.5",
            libelle: "text-[13.5px]",
            valeur: "text-[13.5px]",
          })}
        </>
      ) : null}
      {ligne(
        total.champ,
        total.libelle,
        <span
          className={cn(
            "text-[15px] font-semibold",
            totalNeFermePas && total.valeur !== null && "text-[color:var(--am)]",
          )}
        >
          {valeur(total, ` ${devise}`)}
        </span>,
        total,
        {
          ligne: "mt-2 border-t border-foreground pt-3",
          libelle: "text-[14px] font-semibold",
          valeur: "",
        },
      )}
      {retenue && retenue.valeur === null && !parLeCabinet
        ? /*
           * Rien de lu (9 décembre 2026) : la ligne le dit en mots, et ne porte pas « Lu sur la
           * pièce » — rien ne l'a été. Le crayon reste : la personne pose le taux.
           */
          ligne(
            retenue.champ,
            retenue.libelle,
            t("pme.extract.retenue.rienDeLu"),
            {
              ...retenue,
              etat:
                retenue.etat?.genre === "lu" || retenue.etat?.genre === "prouve"
                  ? undefined
                  : retenue.etat,
            },
            {
              ligne: "pt-1.5",
              libelle: "text-[13.5px] text-text-2",
              valeur: "text-[13.5px] text-text-2",
            },
          )
        : null}
      {nonLus.length > 0 ? (
        <p role="alert" className="mt-1.5 text-[12px] leading-[1.45] text-signal-warn">
          {t("pme.detail.montantsNonLus", {
            champs: new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(
              nonLus.map((m) => m.libelle),
            ),
          })}
        </p>
      ) : totalNeFermePas ? (
        /*
         * Un total que la somme des montants lus ne donne pas (2 novembre
         * 2026 : « 510,000 » relevé « 810,000 ») : le jugement le refuse, et
         * l'écran ne l'affiche plus comme s'il était juste.
         */
        /*
         * À revoir, pas une erreur (8 décembre 2026) : l'ambre, avec son « ! » ; le vermillon
         * reste aux refus.
         */
        <p
          role="alert"
          className="mt-3 flex gap-2 rounded-xl bg-[color:var(--am-d)] px-3 py-2 text-[12.5px] font-medium leading-[1.45] text-[color:var(--am)]"
        >
          <span aria-hidden className="font-bold">
            !
          </span>
          {t("pme.detail.totalNeFermePas")}
        </p>
      ) : null}
    </>
  );
}
