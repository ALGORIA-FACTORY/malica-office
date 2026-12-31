/**
 * La TVA du mois (PME) — ce que le dirigeant encaisse, récupère et reverse.
 *
 * Route `/pme/tva`, `?mois=AAAA-MM` ouvre un mois précis (un mois mal formé ou à venir est
 * ignoré). Un chiffre : le solde, à payer ou reporté ; puis ses deux termes et le détail par
 * taux. Les données viennent de `useTvaPeriod` : extraits transmis du mois et taux gouvernés du
 * pack, passés au moteur de TVA du Socle.
 *
 * R3 : l'écran lit ce que le moteur rend, il ne calcule rien ; il lit seulement de quel côté de
 * zéro tombe le solde. R4 : aucun taux ni échéance écrits ici, tout vient du pack. Ce que le
 * dessin demande et que les données ne servent pas s'affiche « — », jamais inventé.
 */
import { sensDuSolde } from "@/lib/sens-du-solde";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import { CONVERSION_REFUSEE, EXTRAIT_EN_DEVISE } from "@malica/socle/engines/tva/des-extraits";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import type { CSSProperties } from "react";

import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { usePme } from "@/components/malica/pme-context";
import { useDecimales } from "@/hooks/use-decimales";
import { useDeclarationsDeTva, useMotsDeLaTva } from "@/hooks/use-declarations-de-tva";
import { tvaDuMois } from "@malica/socle/engines/tva/declaree";
import { useMonCabinet } from "@/hooks/use-mon-cabinet";
import { useNonAssujetti } from "@/hooks/use-regime-tva";
import { mentionsDeLaTva } from "@/lib/mentions-de-la-tva";
import { currentPeriod, useTvaPeriod } from "@/hooks/use-tva";
import { Aide } from "@/components/malica/aide";
import { UneSocieteALaFois } from "@/components/malica/societes-a-la-ligne";
import { useI18n } from "@/i18n";
import { isoleEnLtr, montant } from "@/lib/lisible";
import { moisDeLAdresse } from "@/lib/mois-de-l-adresse";
import { office } from "@/verticals/malica-office/composition";
import { useRevenir } from "@/hooks/use-revenir";
import { ClasseurDesMois } from "@/components/malica/classeur-des-mois";
import { useMoisDeLExercice } from "@/hooks/use-mois-de-l-exercice";

const OU = "routes/_authenticated/pme.tva";

export const Route = createFileRoute("/_authenticated/pme/tva")({
  staticData: { titre: "pme.tva.titre" },
  head: () => ({
    meta: [
      {
        name: "description",
        content: "Ce que vous encaissez, ce que vous récupérez, ce que vous reversez.",
      },
      { property: "og:title", content: "Votre TVA — Malica Office" },
      {
        property: "og:description",
        content: "Ce que vous encaissez, ce que vous récupérez, ce que vous reversez.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  // Le mois que la carte de l'accueil montrait : la page s'ouvre sur le même chiffre.
  validateSearch: moisDeLAdresse,
  component: TvaDesSocietes,
});

/**
 * Sous « Toutes les sociétés » : une société par ligne, avec le solde que le moteur rend pour
 * elle ce mois-là (planche B, 13 novembre 2026). Le mois est celui de l'écran.
 */
function TvaDesSocietes() {
  const periode = Route.useSearch().mois ?? currentPeriod();
  return (
    <UneSocieteALaFois chiffre={{ nature: "tva", periode }}>
      <PmeTva />
    </UneSocieteALaFois>
  );
}

/**
 * TVA du mois — le dessin validé (`livraison/ecrans/malica-manquants.html`,
 * écran « TVA »), porté sur la route qui portait déjà le calcul.
 *
 * ============================================== CE QUE CET ÉCRAN DIT, ET D'OÙ
 *
 * Un chiffre : le solde du mois, à payer ou reporté. Puis ses deux termes en
 * histogramme, puis le détail par taux, puis ce qui le ferait bouger.
 *
 * Tout vient de `useTvaPeriod`, qui assemble les extraits TRANSMIS du mois et
 * les taux gouvernés du pack, puis invoque `computeTva` du Socle. L'écran ne
 * calcule rien : il lit `totals`, `collectee[]`, `deductible[]` et
 * `refused[]` tels que le moteur les rend.
 *
 * ================================================= R3 — ELLE APPELLE, ELLE NE CALCULE PAS
 *
 * Trois calculs vivaient dans ce fichier, tous au service de la vue « année »
 * que le dessin ne porte pas :
 *
 *   — `totalAnnuel`, une somme des douze mois par `reduce` ;
 *   — `haut`, un `Math.max` sur la série ;
 *   — `part = (v / haut) * 100`, la largeur des barres de l'année.
 *
 * La vue « année » n'est pas dans le dessin — il n'y a ni `.seg` ni rangée de
 * douze mois dans le balisage rendu. Elle disparaît donc, et les trois
 * calculs avec elle. C'est la consigne tenue à la lettre : on ne les étend
 * pas, et ici on n'avait même pas à les porter.
 *
 * Reste `aReverser`, qui lit le SIGNE du solde rendu par le moteur
 * (`Number(solde) > 0`). Une comparaison n'est pas un calcul : rien n'est
 * dérivé, on lit de quel côté de zéro le Socle a posé son résultat. C'est ce
 * qui choisit `.chiffre.cr` et le libellé de l'unité.
 *
 * ========================================= R4 — AUCUNE CONSTANTE RÉGLEMENTAIRE
 *
 * Le « 19 % » du dessin n'est écrit NULLE PART dans ce fichier, pas même en
 * libellé. Chaque taux vient de `bucket.rate`, que `computeTva` recopie des
 * taux gouvernés du pack (`referentiel.taxRates`, lu par le hook). Le moteur
 * rend une fraction — « 0.1900 » — et `Intl` la REND en pourcentage : c'est
 * un formatage de locale, du même ordre que `montant()`, pas une
 * multiplication écrite ici.
 *
 * Même règle pour l'échéance de dépôt : voir le commentaire de `pme.tva.sous`
 * dans `packages/socle/src/messages.ts`.
 *
 * =========================================== LE BLOC D'ENCRE, ET POURQUOI IL N'Y EST PLUS
 *
 * L'ancien balisage peignait le chiffre du mois en `bg-foreground
 * text-background` — encre sur papier. Sur les jetons sombres de la surface
 * PME, ce bloc s'inversait en DALLE BLANCHE, et il portait donc
 * `data-bloc="encre"` pour que la feuille le rattrape en `#141416`.
 *
 * Le dessin ne renverse plus rien : `.chiffre` (feuille, ligne 1433) ne pose
 * AUCUN fond, et le grand nombre s'écrit à même la page. Le marqueur n'est
 * donc pas reposé — et ce n'est pas un oubli : `#141416` sur un fond
 * `--bg: #0A0A0A` dessinerait une dalle plus claire que le dessin ne veut
 * pas. Le défaut est corrigé par la cause, pas par la béquille.
 *
 * ================================================= CE QUE LE DESSIN DEMANDE ET QU'ON NE SERT PAS
 *
 * Nommé, jamais comblé : l'échéance de dépôt, l'évolution sur le mois
 * précédent, le compte de factures par taux, le montant de TVA porté par les
 * pièces non transmises, et le solde par société. Chacun s'affiche « — » ou
 * se dit en mots, et aucun n'est inventé.
 */
function PmeTva() {
  const { t, locale } = useI18n();
  const pme = usePme();
  const nonAssujetti = useNonAssujetti();
  const revenir = useRevenir();
  const periode = Route.useSearch().mois ?? currentPeriod();

  const { tva, estimation, isPending, lectures } = useTvaPeriod(periode);
  // Le mois vit dans l'adresse (`?mois=`) : la carte de l'accueil y mène, le classeur y écrit.
  const moisDeLExercice = useMoisDeLExercice(periode);
  const allerAuMois = useNavigate();

  // Les pièces parties sans date d'envoi : elles ne sont dans aucun mois, et
  // l'écran doit pouvoir le dire plutôt que de les laisser disparaître.
  // C'est le câblage que cette conversion devait conserver — il est intact.
  const sansDate = useQuery({
    queryKey: ["transmises-sans-date", pme.tenantId],
    queryFn: () => office().office.transmisesSansDate(pme.tenantId),
    staleTime: 5 * 60 * 1000,
  });

  /** « Octobre 2026 » — un formatage de locale, pas un calcul. */
  const moisEtAnnee = (() => {
    const rendu = new Intl.DateTimeFormat(langueDesNombres(locale), {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${periode}-01T00:00:00Z`));
    // En tête de titre, un nom de mois prend la majuscule.
    return rendu.charAt(0).toUpperCase() + rendu.slice(1);
  })();

  /**
   * Une fraction gouvernée, rendue en pourcentage par la locale. `Number()`
   * sert à FORMATER, jamais à arithmétiser : la valeur reste celle du pack.
   */
  const pourcent = (taux: string) =>
    new Intl.NumberFormat(langueDesNombres(locale), {
      style: "percent",
      maximumFractionDigits: 2,
    }).format(Number(taux));

  // Déposée, la déclaration donne le chiffre ; avant, le calcul du mois en est l'estimation.
  const deposees = useDeclarationsDeTva(pme.tenantId);
  const decimales = useDecimales();
  const duMois = tvaDuMois(periode, tva?.totals ?? null, deposees.data ?? [], decimales ?? 0);
  const solde = deposees.data ? duMois.solde : null;
  const sens = sensDuSolde(solde);
  const mots = useMotsDeLaTva()({ ...duMois, solde });

  /** Les deux sens du détail, dans l'ordre du dessin : collectée puis déductible. */
  const detail = nonAssujetti
    ? []
    : [
        ...(tva?.collectee ?? []).map((b) => ({
          cote: "collectee" as const,
          sens: t("pme.tva.col.collectee"),
          seau: b,
        })),
        ...(tva?.deductible ?? []).map((b) => ({
          cote: "deductible" as const,
          sens: t("pme.tva.col.deductible"),
          seau: b,
        })),
      ];

  /*
   * Les pièces écartées, par ce qui les écarte (revue de #148). Une pièce en
   * devise qui attend son cours, ou dont la conversion est à revoir, n'est
   * pas une TVA « non récupérable » : elle a sa ligne, et le dit.
   */
  const motifDe = (r: { reason: string }) => r.reason.split(":")[0];
  const refusesPar = (motif: string) => (tva?.refused ?? []).filter((r) => motifDe(r) === motif);
  const enAttenteDeCours = refusesPar(EXTRAIT_EN_DEVISE);
  const conversionsRefusees = refusesPar(CONVERSION_REFUSEE);
  const refusees = (tva?.refused ?? []).filter(
    (r) => motifDe(r) !== EXTRAIT_EN_DEVISE && motifDe(r) !== CONVERSION_REFUSEE,
  );

  /*
   * La déclaration, ligne par ligne, dans l'ordre et sous les libellés du
   * référentiel (`ref.tva_declaration_lignes`) : la TVA des immobilisations à
   * part de celle des autres biens et services. Le moteur la remplit ; l'écran
   * la lit. Un dossier non assujetti n'en dépose pas.
   */
  const declaration = nonAssujetti ? [] : (tva?.declaration ?? []);
  /** Les lignes de TVA, puis les achats que la déclaration demande pour information. */
  const lignesDeTva = declaration.filter((l) => l.sens !== "information");
  const indications = declaration.filter((l) => l.sens === "information");
  /** La ligne de la déclaration qui a reçu un seau : son libellé nomme la nature. */
  const ligneDuSeau = (code: string | null) => declaration.find((l) => l.code === code);
  const parDefaut = tva?.par_defaut.length ?? 0;

  /**
   * L'axe Premium du dessin. La licence appartient à la personne, et
   * `ouvertures.societes` est décidé à UN SEUL endroit (`lib/forfait.ts`) :
   * on ne compare aucun nom d'offre ici. Les noms viennent de `pme.dossiers`,
   * que la coque a déjà lus ; le SOLDE par société, lui, n'est pas servi —
   * `computeTva` tourne sur un dossier à la fois, et une requête par société
   * contredirait « un écran, une fenêtre de données ». (Sous « Toutes les sociétés », la liste
   * par société le sert : `lib/chiffre-par-societe`, une lecture par société, même moteur.)
   */
  const parSociete = pme.forfait.ouvertures.societes;
  // Qui dépose, et si c'est une estimation : la même lecture du cabinet que les charges.
  const cabinet = useMonCabinet(pme.tenantId);
  const mentions = mentionsDeLaTva({
    parSociete,
    sansCabinet: cabinet.isSuccess && cabinet.data === null,
    estimation,
  });

  return (
    /*
     * Les deux marqueurs. `data-famille="papiers"` fait descendre les 126
     * règles de la famille ; `data-ecran="tva"` est l'identité que l'audit
     * recense et que la règle d'en-tête unique interroge. Le dessin porte un
     * `.top` : cet écran fournit donc son propre en-tête, et celui du layout
     * s'efface tout seul par `.app:has([data-ecran] .top) > header`.
     *
     * `data-surface="pme"` est posé par le layout, sur un ancêtre. Jamais ici.
     */
    <div
      data-ecran="tva"
      data-famille="papiers"
      className="-mx-4 -my-5 flex min-h-0 flex-1 flex-col"
    >
      {/* ── la barre du haut ───────────────────────────────────────────── */}
      <div className="top">
        <button
          type="button"
          className="bk"
          /*
           * L'ancien `MOTS.retour` disait « Retour » en dur, en francais seulement : en
           * arabe et en anglais, le lecteur d'ecran annoncait « Retour ».
           * `pme.regler.retour` est la meme etiquette, traduite, et c'est
           * celle que portent les neuf autres retours du produit. Le mot en
           * dur est parti du dictionnaire local avec son dernier appel. R9.
           */
          aria-label={t("pme.regler.retour")}
          onClick={() => revenir("/pme")}
        >
          <svg viewBox="0 0 24 24" className="g" aria-hidden>
            <path d="M14.5 5.5L8 12l6.5 6.5" />
          </svg>
        </button>
        <span className="ttl">{parSociete ? t("pme.tva.barreGroupe") : t("cab.dos.kpi.tva")}</span>
        <span className="ic" aria-hidden>
          <IconeHistogramme />
        </span>
      </div>

      <div className="pad">
        {/*
         * Deux enveloppes sans style au téléphone : sur ordinateur, la colonne
         * du chiffre et de la déclaration, et celle de ce qui le ferait bouger
         * (`styles-pme-bureau-chiffres.css`).
         */}
        <div className="tv-principal">
          {/*
           * 23 octobre 2026 (« trop d'écriture, simplifier sans rien perdre ») :
           * la règle de rattachement et la source des montants, qui
           * s'affichaient en permanence, sont derrière le ⓘ du mois.
           */}
          <h1>
            {moisEtAnnee}
            <Aide
              titre={moisEtAnnee}
              paragraphes={[{ texte: t("pme.tva.rangee") }, { texte: t("pme.tva.source") }]}
            />
          </h1>
          <p className="sub">
            {mots.lignes.length > 0
              ? mots.lignes.join(" · ")
              : t(mentions.sous, { count: pme.dossiers.length })}
          </p>
          {/* Sans comptabilité, la même mention qu'aux charges (24 novembre 2026). */}
          {mentions.estimation ? (
            <p className="sub" data-estimation>
              {t("pme.charges.estimation")}
            </p>
          ) : null}
          <ClasseurDesMois
            mois={moisDeLExercice}
            periode={periode}
            choisir={(mois) => void allerAuMois({ to: "/pme/tva", search: { mois } })}
            libelle={t("pme.charges.period")}
          />

          {/*
           * LE CHIFFRE. `.cr` quand le solde est un crédit reporté : la feuille
           * le passe en `var(--acc)`. Le signe vient du moteur ; on le retire de
           * l'affichage parce que l'unité dit déjà le sens.
           */}
          {/*
           * Un dossier NON assujetti n'a ni TVA à reverser ni crédit à reporter
           * (ANO-LIVE-001) : la TVA de ses achats est un coût, comprise dans ses
           * charges. On le dit, au lieu d'un chiffre qu'il n'a pas.
           */}
          {nonAssujetti ? (
            <p className="regle">
              <IconeInfo />
              <span>{t("pme.tva.nonAssujetti")}</span>
            </p>
          ) : (
            <div className={sens === "credit" ? "chiffre cr" : "chiffre"}>
              {sens === "inconnu" ? "—" : montant(solde!.replace(/^-/, ""), locale)}{" "}
              <u>
                {tva?.currency ?? pme.currency} {mots.sens}
              </u>
            </div>
          )}

          {duMois.credit ? (
            <div className="rw">
              <i aria-hidden>
                <IconePiece />
              </i>
              <span className="bd">
                <b>{t("cab.tva.credit")}</b>
              </span>
              <span className="rt">
                <span className="vl">{montant(duMois.credit, locale)}</span>
              </span>
            </div>
          ) : null}

          {/* Due à l'État en plus du solde : la taxe retenue à un fournisseur non établi (CTVA art. 19). */}
          {tva?.tva_retenue ? (
            <div className="rw">
              <i aria-hidden>
                <IconePiece />
              </i>
              <span className="bd">
                <b>{t("tva.retenue.enPlus")}</b>
                <span>{t("tva.retenue.fournisseur")}</span>
              </span>
              <span className="rt">
                <span className="vl">{montant(tva.tva_retenue, locale)}</span>
              </span>
            </div>
          ) : null}

          {/*
           * La comparaison avec le mois précédent n'est pas servie : la ligne
           * disait « — » en permanence. Elle reviendra avec sa donnée.
           */}

          <LectureEnEchec lectures={[...lectures, deposees, sansDate]} ou={OU} surface="societe" />
          {isPending ? (
            <p className="regle">
              <span>{t("common.loading")}</span>
            </p>
          ) : !tva ? null : (
            <>
              {/*
               * ─────────────────────────────────── L'HISTOGRAMME, ET SA LARGEUR
               *
               * Les deux LIBELLÉS et les deux MONTANTS sont servis : ce sont
               * `totals.collectee` et `totals.deductible`, tels quels.
               *
               * La LARGEUR, elle, est une proportion entre ces deux montants, et
               * R3 interdit de la calculer en JavaScript. Elle n'est donc pas
               * calculée ici : les deux décimales gouvernées sont passées à la
               * feuille comme propriétés personnalisées, et c'est `calc()` — le
               * moteur de rendu — qui divise. Aucune arithmétique n'est écrite
               * dans ce composant, et aucun nombre dérivé n'est affiché : la
               * barre est un encodage visuel de deux valeurs citables.
               *
               * La collectée est la référence du dessin, à 100 % par
               * construction (le dessin l'écrit ainsi) : ce n'est pas un calcul,
               * c'est le haut de l'échelle. `min()` borne le dépassement si la
               * déductible excède la collectée, et la barre n'est posée que si la
               * référence est non nulle — une division par zéro ne rendrait rien.
               *
               * C'EST LE SEUL ARBITRAGE DE CETTE CONVERSION. Si la lecture de R3
               * doit être plus stricte, la barre déductible se retire en
               * supprimant le `<i className="d">` : les deux montants restent
               * lisibles dans `.l b`, et l'écran ne perd aucun chiffre.
               */}
              <div className="bars">
                <div>
                  <span className="l">
                    <u>{t("pme.tva.collectee")}</u>
                    <b dir="ltr">{montant(duMois.collectee ?? tva.totals.collectee, locale)}</b>
                  </span>
                  <span className="b">
                    {Number(duMois.collectee ?? tva.totals.collectee) > 0 ? (
                      <i style={{ width: "100%" }} />
                    ) : null}
                  </span>
                </div>
                <div>
                  <span className="l">
                    <u>{t("pme.tva.deductible")}</u>
                    <b dir="ltr">{montant(duMois.deductible ?? tva.totals.deductible, locale)}</b>
                  </span>
                  <span className="b">
                    {Number(duMois.collectee ?? tva.totals.collectee) > 0 ? (
                      <i
                        className="d"
                        style={
                          {
                            "--col": duMois.collectee ?? tva.totals.collectee,
                            "--ded": duMois.deductible ?? tva.totals.deductible,
                            width: "min(100%, calc(var(--ded) / var(--col) * 100%))",
                          } as CSSProperties
                        }
                      />
                    ) : null}
                  </span>
                </div>
              </div>

              {/* ── le détail, par taux — un titre sans ligne ne dit rien ──── */}
              {detail.length > 0 || refusees.length > 0 ? (
                <div className="sec">
                  <h2>{t("pme.tva.detail")}</h2>
                  <span>{t("pme.tva.parTaux")}</span>
                </div>
              ) : null}

              {/*
               * Une ligne par seau du moteur. Pas un `<button>` : aucun
               * détail par taux n'est servi, et un bouton qui ne mène nulle part
               * promet une pièce à voir qui n'existe pas. La feuille ne demande
               * pas `button` — `.rw` est agnostique de l'élément.
               */}
              {detail.map(({ cote, sens, seau }) => (
                // Un seau par taux ET par nature : la nature entre dans la clé.
                <div className="rw" key={`${cote}-${seau.tax_code}-${seau.nature ?? ""}`}>
                  <i aria-hidden>
                    <IconePiece />
                  </i>
                  <span className="bd">
                    <b>
                      {sens} {pourcent(seau.rate)}
                    </b>
                    <span>
                      {t("cab.immo.base")} {isoleEnLtr(montant(seau.base, locale))}
                      {cote === "deductible" && ligneDuSeau(seau.ligne)
                        ? ` · ${ligneDuSeau(seau.ligne)!.label}`
                        : null}
                    </span>
                  </span>
                  <span className="rt">
                    <span className="vl" dir="ltr">
                      {montant(seau.vat, locale)}
                    </span>
                  </span>
                </div>
              ))}

              {/*
               * « Non récupérable » du dessin. `refused[]` rend une RAISON et un
               * `item_id` par ligne écartée — jamais un montant. Le compte est
               * donc vrai, et la valeur s'écrit « — » : afficher « 0,000 »
               * dirait que ces lignes ne portent pas de TVA, ce qu'on ne sait
               * pas. Les raisons sont des codes techniques
               * (`MISSING_TAX_RATE:…`) et ne sont pas montrées au dirigeant.
               */}
              {refusees.length > 0 ? (
                <div className="rw">
                  <i aria-hidden>
                    <IconePiece />
                  </i>
                  <span className="bd">
                    <b>{t("pme.tva.nonRecuperable")}</b>
                    <span>{t("pme.tva.refusees", { count: refusees.length })}</span>
                  </span>
                  <span className="rt">
                    <span className="vl">—</span>
                  </span>
                </div>
              ) : null}

              {/*
               * Les pièces en devise hors du calcul : celles qui attendent leur
               * cours (le cabinet le saisit, ou l'import l'apporte), et celles
               * dont la conversion est à revoir par le cabinet. Leur TVA n'est
               * pas perdue : elle n'est pas encore comptée. « — », jamais 0.
               */}
              {enAttenteDeCours.length > 0 ? (
                <div className="rw">
                  <i aria-hidden>
                    <IconePiece />
                  </i>
                  <span className="bd">
                    <b className="flex items-center gap-1">
                      {t("pme.tva.enAttenteDeCours")}
                      <Aide
                        titre={t("pme.tva.enAttenteDeCours")}
                        paragraphes={[{ texte: t("pme.tva.enAttenteDeCours.aide") }]}
                      />
                    </b>
                    <span>{t("pme.tva.piecesEnDevise", { count: enAttenteDeCours.length })}</span>
                  </span>
                  <span className="rt">
                    <span className="vl">—</span>
                  </span>
                </div>
              ) : null}
              {conversionsRefusees.length > 0 ? (
                <div className="rw">
                  <i aria-hidden>
                    <IconePiece />
                  </i>
                  <span className="bd">
                    <b className="flex items-center gap-1">
                      {t("pme.tva.conversionARevoir")}
                      <Aide
                        titre={t("pme.tva.conversionARevoir")}
                        paragraphes={[{ texte: t("pme.tva.conversionARevoir.aide") }]}
                      />
                    </b>
                    <span>
                      {t("pme.tva.piecesEnDevise", { count: conversionsRefusees.length })}
                    </span>
                  </span>
                  <span className="rt">
                    <span className="vl">—</span>
                  </span>
                </div>
              ) : null}

              {/*
               * ── la déclaration, ligne par ligne ──────────────────────────
               *
               * Les lignes du référentiel, toutes, même à zéro : c'est la forme
               * du formulaire. L'explication (la nature, et que ces lignes sont
               * un défaut à confirmer) est dans le ⓘ, jamais dans la carte.
               */}
              {declaration.length > 0 ? (
                <>
                  <div className="sec">
                    <h2>
                      {t("tva.declaration.titre")}
                      <Aide
                        titre={t("tva.declaration.titre")}
                        paragraphes={[
                          { texte: t("tva.declaration.aide") },
                          ...(declaration.some((l) => l.incertain)
                            ? [{ texte: t("tva.declaration.aConfirmer") }]
                            : []),
                        ]}
                      />
                    </h2>
                  </div>
                  {lignesDeTva.map((l) => (
                    <div className="rw" key={l.code}>
                      <i aria-hidden>
                        <IconePiece />
                      </i>
                      <span className="bd">
                        <b>{l.label}</b>
                        <span>
                          {t("cab.immo.base")} {isoleEnLtr(montant(l.base, locale))}
                        </span>
                      </span>
                      <span className="rt">
                        <span className="vl" dir="ltr">
                          {montant(l.vat, locale)}
                        </span>
                      </span>
                    </div>
                  ))}
                  {/*
                   * Ce qui est rangé par défaut, faute d'avoir pu attribuer la
                   * nature : compté et dit, jamais muet. Le montant est déjà
                   * dans la ligne par défaut ; on n'en écrit pas un second.
                   */}
                  {parDefaut > 0 ? (
                    <div className="rw">
                      <i aria-hidden>
                        <IconeInfo />
                      </i>
                      <span className="bd">
                        <b>
                          {t("tva.declaration.parDefaut", { count: parDefaut })}
                          <Aide
                            titre={t("tva.declaration.parDefaut", { count: parDefaut })}
                            paragraphes={[{ texte: t("tva.declaration.parDefaut.aide") }]}
                          />
                        </b>
                      </span>
                    </div>
                  ) : null}
                  {/* Un référentiel incomplet : compté dans les totaux, nommé à part. */}
                  {(tva?.sans_ligne.length ?? 0) > 0 ? (
                    <div className="rw">
                      <i aria-hidden>
                        <IconeInfo />
                      </i>
                      <span className="bd">
                        <b>
                          {t("tva.declaration.sansLigne", { count: tva!.sans_ligne.length })}
                          <Aide
                            titre={t("tva.declaration.sansLigne", {
                              count: tva!.sans_ligne.length,
                            })}
                            paragraphes={[{ texte: t("tva.declaration.sansLigne.aide") }]}
                          />
                        </b>
                      </span>
                    </div>
                  ) : null}
                  {indications.length > 0 ? (
                    <div className="sec">
                      <h2>
                        {t("tva.declaration.indications")}
                        <Aide
                          titre={t("tva.declaration.indications")}
                          paragraphes={[{ texte: t("tva.declaration.indications.aide") }]}
                        />
                      </h2>
                    </div>
                  ) : null}
                  {indications.map((l) => (
                    <div className="rw" key={l.code}>
                      <i aria-hidden>
                        <IconePiece />
                      </i>
                      <span className="bd">
                        <b>{l.label}</b>
                        {l.a_completer ? (
                          <span>{t("tva.declaration.aCompleter", { count: l.a_completer })}</span>
                        ) : null}
                      </span>
                      <span className="rt">
                        <span className="vl" dir="ltr">
                          {montant(l.base, locale)}
                        </span>
                      </span>
                    </div>
                  ))}
                </>
              ) : null}
            </>
          )}
        </div>

        <div className="tv-cote">
          {/*
           * ── ce qui changerait le chiffre ────────────────────────────────
           *
           * Le dessin y met « 3 pièces lues, pas transmises » et chiffre le
           * contrefactuel (« vous payez 400,000 au lieu de 812,000 »). Ce
           * chiffre est une SOUSTRACTION sur des pièces que le moteur n'a pas
           * vues — il ne tourne que sur les extraits transmis — donc R3 l'exclut
           * et aucune méthode ne le sert.
           *
           * Ce que la route sert vraiment, et qu'elle servait déjà, c'est
           * `transmisesSansDate` : des pièces parties sans date d'envoi, qui ne
           * pèsent dans AUCUN mois. Elles changent bel et bien le chiffre, et la
           * phrase qui les explique est au dictionnaire, déjà traduite. La carte
           * dit donc ce fait-là, et le montant qu'elles portent s'écrit « — ».
           *
           * Les deux boutons du dessin — « Les transmettre », « Les voir » — ne
           * sont pas posés : aucun geste de transmission ni de filtre sur ces
           * pièces n'est au contrat depuis cet écran.
           */}
          {sansDate.data ? (
            <>
              <div className="sec">
                <h2>{t("pme.tva.ceQuiChange")}</h2>
              </div>
              <div className="card">
                <div className="hd">
                  <b>
                    {t("pme.tva.sansDateCompte", { count: sansDate.data })}
                    <Aide
                      titre={t("pme.tva.ceQuiChange")}
                      paragraphes={[{ texte: t("pme.tva.sansDate", { count: sansDate.data }) }]}
                    />
                  </b>
                </div>
              </div>
            </>
          ) : null}

          {/*
           * ── l'axe par société, et lui seul ──────────────────────────────
           *
           * C'est le SEUL bloc que le diff `tva.solo` / `tva.premium` montre, en
           * plus du titre et du sous-titre. `basic`, `solo` et `team` sont
           * identiques : rien d'autre n'est conditionné.
           */}
          {parSociete ? (
            <>
              <div className="sec">
                <h2>{t("pme.tva.parSociete")}</h2>
                <span>{pme.dossiers.length}</span>
              </div>
              {pme.dossiers.map((d) => (
                <div className="rw" key={d.id}>
                  <i aria-hidden>
                    <IconeHistogramme />
                  </i>
                  {/* Le solde par société n'est pas servi : le nom seul, sans « — » muet. */}
                  <span className="bd">
                    <b>{d.name}</b>
                  </span>
                </div>
              ))}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/* ===========================================================================
 *
 *   LES SIGNES DU DESSIN
 *
 * Repris trait pour trait de `malica-manquants.html`. Ils portent
 * `class="g"` — `stroke:currentColor`, `fill:none`, bouts arrondis. La taille
 * vient toujours du contexte (`.top .ic svg`, `.rw i svg`, `.regle svg`),
 * jamais de l'icône.
 */

/** L'histogramme — le signe de cet écran. */
function IconeHistogramme() {
  return (
    <svg viewBox="0 0 24 24" className="g">
      <path d="M4 20h16" />
      <path d="M7 16v-4M12 16V7M17 16v-6" />
    </svg>
  );
}

/** Une pièce — la feuille au coin plié. */
function IconePiece() {
  return (
    <svg viewBox="0 0 24 24" className="g">
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4" />
      <path d="M9 12h6M9 15.5h6" />
    </svg>
  );
}

/** Le cercle d'information — il ouvre une règle, jamais une alerte. */
function IconeInfo() {
  return (
    <svg viewBox="0 0 24 24" className="g" aria-hidden>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5.5M12 7.8v.3" />
    </svg>
  );
}
