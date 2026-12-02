/**
 * Les familles de scénarios de la RÈGLE SIMPLE et leur balayage.
 *
 * Chaque cas écrit UN script (`Scenario` : les passages du robot, les gestes du client) que la
 * base rejoue par ses vraies portes (`jouer.ts`) et que la référence rejoue à part (`simuler`).
 * Ce fichier ne décide de rien : le jugement est dans `invariants.ts`.
 *
 * Deux façons de poser un geste à une date voulue, parce que la base ne remonte pas le temps :
 *
 *  - « héritée » : la licence naît n jours AVANT aujourd'hui, de sorte qu'« aujourd'hui » tombe au
 *    jour n de sa première échéance. Les gestes du client passent par les portes de l'écran, qui
 *    datent d'aujourd'hui ; le robot passe ensuite aux jours qu'on veut. Le délai de fermeture est
 *    réglé à 45 jours quand le cas veut que le premier paiement garde l'ancre (jour n de la période).
 *  - « future » : l'ancre est une date future, choisie pour que la première échéance ait 28, 29, 30
 *    ou 31 jours (ancres 29, 30, 31 et 29 février). Seul le robot passe aux jours littéraux ; les
 *    gestes du client, datés d'aujourd'hui, n'y ont pas de sens.
 *
 * Les familles :
 *   a l'abonnement simple          b la montée (période qui repart)    c la montée sans période payée
 *   d la descente                  e la comptabilité arrive, la montée f la comptabilité part
 *   g la comptabilité seule        h résiliation, réactivation, suspension
 *   i l'essai gratuit              j le retard et la réactivation       k l'annuel
 *   l la demande périmée ou remplacée   m deux paiements le même jour (montées, places)
 *   n le double clic et le webhook rejoué   o la loi de finances        p le changement de prix
 *   q le référentiel manquant   u une société archivée libère sa place (SOC-05)
 *
 * Ce que ces cas ne couvrent PAS est dit dans l'en-tête de `les-invariants-de-facturation.test.ts`.
 */
import {
  demander,
  enPersonne,
  jourDe,
  passer,
  payer,
  unePme,
  type Pme,
  type Socle,
} from "../decor-d-avance.ts";
import { commeLApi, payerEnLigne } from "../decor-de-facture.ts";

import {
  armer,
  changerLePrix,
  fixerLeFuseauDeLaPlateforme,
  immediat,
  monde,
  reglerLeDelaiDeFermeture,
  retirerLeReferentiel,
  tour,
  uneComptabilite,
  uneEntree,
  voterUneLoiDeFinances,
  type Db,
} from "./decor.ts";
import type { Attributs, Execution } from "./invariants.ts";
import { jouer, NonJouable } from "./jouer.ts";
import {
  ajouterJours,
  ajouterMois,
  joursEntre,
  prochaineAncre,
  type Etape,
  type Jour,
  type Scenario,
} from "./reference.ts";

export { NonJouable };

export interface Cas {
  id: string;
  famille: string;
  attributs: Attributs;
  /** Le cas fait partie du sous-ensemble rapide. */
  rapide: boolean;
  executer: (db: Db) => Promise<Execution>;
}

const GRILLE_DU_17_OCTOBRE = "2026-10-17";
/** Le premier jour où la base accepte une comptabilité (les règles de canal). */
const PREMIER_ACCES_DE_COMPTABILITE = "2026-10-20";
/** Le délai de fermeture qui laisse le premier paiement garder l'ancre pendant tout un mois. */
const DELAI_LARGE = 45;

/** Les jours d'une licence héritée : le jour n de sa première période, n de 0 à 30. */
const TOUS_LES_N = Array.from({ length: 31 }, (_, n) => n);
const N_RAPIDES = [0, 1, 2, 14, 15, 29, 30];
/**
 * Le balayage long des licences héritées, pour le mode complet : 96 jours, comme l'ancienne suite,
 * de la première période jusqu'à plus de trois mois de retard (réactivations, ancres avant et
 * après les deux grilles d'octobre 2026).
 */
const LES_96_JOURS = Array.from({ length: 96 }, (_, n) => n);

interface SpecAncre {
  id: string;
  mois: number;
  jour: number;
  bissextile: boolean;
  rapide: boolean;
}
/** La première échéance de chaque ancre a 28, 29, 30 ou 31 jours, et les ancres 29, 30, 31, 29/02. */
const ANCRES_FUTURES: SpecAncre[] = [
  { id: "1er-fevrier", mois: 2, jour: 1, bissextile: false, rapide: true },
  { id: "1er-fevrier-bissextile", mois: 2, jour: 1, bissextile: true, rapide: false },
  { id: "1er-avril", mois: 4, jour: 1, bissextile: false, rapide: false },
  { id: "1er-decembre", mois: 12, jour: 1, bissextile: false, rapide: true },
  { id: "ancre-31", mois: 1, jour: 31, bissextile: false, rapide: true },
  { id: "ancre-31-bissextile", mois: 1, jour: 31, bissextile: true, rapide: false },
  { id: "ancre-30", mois: 1, jour: 30, bissextile: false, rapide: false },
  { id: "ancre-29", mois: 1, jour: 29, bissextile: false, rapide: false },
  { id: "29-fevrier", mois: 2, jour: 29, bissextile: true, rapide: true },
  { id: "20-decembre", mois: 12, jour: 20, bissextile: false, rapide: false },
];

export interface Contexte {
  /** Aujourd'hui (UTC), pour choisir des ancres futures. */
  aujourdhui: Jour;
  plein: boolean;
}

interface AncreFuture {
  id: string;
  ancre: Jour;
  longueur: number;
  rapide: boolean;
}

function ancresFutures(ctx: Contexte): AncreFuture[] {
  const apres = ajouterJours(ctx.aujourdhui, 3);
  return ANCRES_FUTURES.filter((s) => ctx.plein || s.rapide).map((s) => {
    const ancre = prochaineAncre(s, apres);
    return {
      id: s.id,
      ancre,
      longueur: joursEntre(ancre, ajouterMois(ancre, 1)),
      rapide: s.rapide,
    };
  });
}

const nSelon = (ctx: Contexte): number[] => (ctx.plein ? TOUS_LES_N : N_RAPIDES);

// ------------------------------------------------------------------------------------ les scripts

const passage = (jour: Jour, payer = true): Etape => ({ jour, quoi: "passage", payer });

/** Les passages du robot aux jours donnés, sans doublon : un jour ne passe qu'une fois. */
function passages(...jours: Jour[]): Etape[] {
  return [...new Set(jours)].sort().map((j) => passage(j));
}

/** Les premiers de mois de `apres` (exclu) à `jusqua` (inclus) : le robot y établit les relevés. */
function premiersDuMois(apres: Jour, jusqua: Jour): Jour[] {
  const sortie: Jour[] = [];
  const [a, m] = apres.split("-").map(Number) as [number, number];
  let mois = ajouterMois(`${String(a).padStart(4, "0")}-${String(m).padStart(2, "0")}-01`, 1);
  while (mois <= jusqua) {
    sortie.push(mois);
    mois = ajouterMois(mois, 1);
  }
  return sortie;
}

/** Tri stable par jour, un seul passage par jour. */
function enOrdre(etapes: Etape[]): Etape[] {
  const tries = etapes
    .map((e, i) => ({ e, i }))
    .sort((a, b) => (a.e.jour < b.e.jour ? -1 : a.e.jour > b.e.jour ? 1 : a.i - b.i))
    .map((x) => x.e);
  const vus = new Set<Jour>();
  return tries.filter((e) => {
    if (e.quoi !== "passage") return true;
    if (vus.has(e.jour)) return false;
    vus.add(e.jour);
    return true;
  });
}

// ------------------------------------------------------------------------------------ les mondes

interface Heritee {
  s: Socle;
  p: Pme;
  T: Jour;
  ancre: Jour;
}

interface OptionsDeLaLicenceHeritee {
  offre: string;
  delai?: number;
  /** Une comptabilité entre en jeu : les périmètres de cabinet s'ouvrent après son inscription. */
  cabinets?: boolean;
  /** Le fuseau de la plateforme (T14) : le jour de la plateforme n'est pas le jour UTC. */
  fuseau?: string;
  /** Le fuseau que lit la session de chaque geste du client : un autre que celui de la plateforme. */
  fuseauDeSession?: string;
  /** Refuse le cas si la première période est déjà finie (n ≥ sa longueur). */
  dansLaPremierePeriode?: boolean;
}

/** Une licence née n jours avant aujourd'hui : aujourd'hui est le jour n de sa première période. */
async function licenceHeritee(db: Db, n: number, o: OptionsDeLaLicenceHeritee): Promise<Heritee> {
  const s = await monde(db, 1, !!o.cabinets, !o.cabinets);
  if (o.fuseau) await fixerLeFuseauDeLaPlateforme(db, o.fuseau);
  const T = await jourDe(db);
  const ancre = await jourDe(db, -n);
  if (o.dansLaPremierePeriode && n >= joursEntre(ancre, ajouterMois(ancre, 1)))
    throw new NonJouable(`le jour ${n} n'est plus dans la première période née le ${ancre}`);
  if (o.delai !== undefined) await reglerLeDelaiDeFermeture(db, s.operateur, o.delai);
  const p = await unePme(db, ancre, o.offre);
  await immediat(db);
  return { s, p, T, ancre };
}

/**
 * Une licence héritée a payé sa première période le jour de sa naissance : le script commence donc
 * par ce passage, que la référence rejoue et que la base ne peut plus dater que d'aujourd'hui.
 */
const execution = (
  db: Db,
  h: Heritee,
  sc: Scenario,
  attributs: Attributs,
  cabinets = false,
): Promise<Execution> =>
  jouer(
    db,
    {
      ...sc,
      ...(h.ancre < GRILLE_DU_17_OCTOBRE ? { sansTarifALaNaissance: true } : {}),
      etapes: sc.etapes.some((e) => e.quoi === "passage" && e.jour <= h.ancre)
        ? sc.etapes
        : [
            ...sc.etapes.filter((e) => e.quoi === "cabinet_en_place" && e.jour <= h.ancre),
            passage(h.ancre),
            ...sc.etapes.filter((e) => !(e.quoi === "cabinet_en_place" && e.jour <= h.ancre)),
          ],
    },
    { s: h.s, p: h.p, armerLesCabinets: cabinets ? (d) => armer(d, h.s, 1, true) : undefined },
    attributs,
  ).then((e) => (h.ancre < GRILLE_DU_17_OCTOBRE ? { ...e, sansTarifDeclare: true } : e));

const attributsDeLAncre = (ancre: Jour): Attributs => ({
  avant_grille: ancre < GRILLE_DU_17_OCTOBRE,
});

/** Un cas « héritée » : une licence née n jours avant aujourd'hui, un script construit sur T. */
function heriteeDe(
  ctx: Contexte,
  famille: string,
  variante: string,
  ns: number[],
  o: OptionsDeLaLicenceHeritee,
  script: (h: Heritee, n: number) => Etape[],
  attributsEnPlus: Attributs = {},
  prefixe = "",
): Cas[] {
  return ns.map((n) => ({
    id: `${famille}.${variante}${prefixe}/n=${n}`,
    famille,
    attributs: { variante, payeur: o.cabinets ? "hybride" : "titulaire", n, ...attributsEnPlus },
    rapide: ctx.plein ? false : N_RAPIDES.includes(n) || ns.length <= 4,
    executer: async (db) => {
      const h = await licenceHeritee(db, n, o);
      const sc: Scenario = {
        ancre: h.ancre,
        offre: o.offre,
        etapes: enOrdre(script(h, n)),
        ...(o.fuseauDeSession ? { fuseauDeSession: o.fuseauDeSession } : {}),
      };
      return execution(
        db,
        h,
        sc,
        {
          ...attributsDeLAncre(h.ancre),
          dernier_jour: n === joursEntre(h.ancre, ajouterMois(h.ancre, 1)) - 1,
          ...attributsEnPlus,
        },
        !!o.cabinets,
      );
    },
  }));
}

// -------------------------------------------------------------------------- (a) l'abonnement simple

function familleA(ctx: Contexte): Cas[] {
  const cas = heriteeDe(
    ctx,
    "a",
    "heritee",
    ctx.plein ? LES_96_JOURS : [0, 1, 13, 14, 15, 27],
    { offre: "solo" },
    (h) => passages(h.T, ajouterMois(h.ancre, 1)),
    {},
  );
  // L'ancre est une date littérale ancienne : avant la grille du 17 octobre, aucun prix, aucune
  // période ; après, la première période est payée à la naissance, au prix du jour de l'ancre.
  // Le 19 octobre est absent : sa première période est déjà finie, et le robot ne rattrape qu'une
  // période par passage.
  // Le 31 octobre n'entre que tant qu'aujourd'hui est dans sa première période.
  const litterales = ["2026-10-10", "2026-10-16", "2026-10-31"].filter(
    (ancre) => ancre < GRILLE_DU_17_OCTOBRE || ctx.aujourdhui < ajouterMois(ancre, 1),
  );
  for (const ancre of litterales) {
    for (const offre of ["solo", "team"]) {
      cas.push({
        id: `a.litterale/${ancre}/${offre}`,
        famille: "a",
        attributs: { variante: "litterale", payeur: "titulaire", ancre, offre },
        rapide: true,
        executer: async (db) => {
          const s = await monde(db);
          const T = await jourDe(db);
          const p = await unePme(db, ancre, offre);
          await immediat(db);
          const sansTarif = ancre < GRILLE_DU_17_OCTOBRE;
          const sc: Scenario = {
            ancre,
            offre,
            etapes: sansTarif ? [] : [passage(ancre), ...passages(T, ajouterMois(ancre, 1))],
          };
          const exec = await jouer(
            db,
            sc,
            { s, p },
            {
              ...attributsDeLAncre(ancre),
              offre,
            },
          );
          if (sansTarif)
            exec.robotSansFacture = (await tour(db, p.licence, T)) && exec.robotSansFacture;
          return { ...exec, sansTarifAttendu: sansTarif };
        },
      });
    }
  }
  for (const a of ancresFutures(ctx)) {
    cas.push({
      id: `a.future/${a.id}`,
      famille: "a",
      attributs: { variante: "future", payeur: "titulaire", ancre: a.id, longueur: a.longueur },
      rapide: a.rapide,
      executer: async (db) => {
        const s = await monde(db);
        const p = await unePme(db, a.ancre, "solo");
        await immediat(db);
        // Trois échéances : le robot passe au jour d'échéance et dix jours plus tard (aucun doublon).
        const jours = [0, 1, 2].flatMap((m) => [
          ajouterMois(a.ancre, m),
          ajouterJours(ajouterMois(a.ancre, m), 10),
        ]);
        const sc: Scenario = { ancre: a.ancre, offre: "solo", etapes: passages(...jours) };
        return jouer(db, sc, { s, p }, {});
      },
    });
  }
  return cas;
}

// ------------------------------------------------------------------------------- (b) la montée

function familleB(ctx: Contexte): Cas[] {
  const offres: Array<[string, string]> = [
    ["basic", "team"],
    ["solo", "premium"],
    ["basic", "solo"],
    ["basic", "premium"],
    ["solo", "team"],
    ["team", "premium"],
  ];
  return offres.flatMap(([de, vers], k) =>
    heriteeDe(
      ctx,
      "b",
      "ui",
      k === 0 ? nSelon(ctx) : ctx.plein ? TOUS_LES_N : k === 1 ? [0, 14, 30] : [0, 30],
      { offre: de, delai: DELAI_LARGE, dansLaPremierePeriode: true },
      (h) => [
        passage(h.T),
        { jour: h.T, quoi: "monter", offre: vers },
        ...passages(ajouterMois(h.T, 1), ajouterMois(h.T, 2)),
      ],
      { de, vers },
      `/${de}-${vers}`,
    ),
  );
}

// -------------------------------------------- (c) la montée quand le renouvellement n'est pas payé

function familleC(ctx: Contexte): Cas[] {
  return heriteeDe(
    ctx,
    "c",
    "ui",
    ctx.plein ? LES_96_JOURS : [0, 1, 14, 27],
    { offre: "basic" },
    (h) => [
      passage(h.T, false),
      { jour: h.T, quoi: "monter", offre: "team" },
      ...passages(ajouterMois(h.T, 1)),
    ],
  );
}

// ------------------------------------------------------------------------------- (d) la descente

function familleD(ctx: Contexte): Cas[] {
  const ns = ctx.plein ? TOUS_LES_N : [0, 13, 14, 15, 27];
  return [
    ...heriteeDe(ctx, "d", "ui", ns, { offre: "team" }, (h) => [
      passage(h.T),
      { jour: h.T, quoi: "descendre", offre: "basic" },
      ...passages(ajouterMois(h.ancre, 1), ajouterMois(h.ancre, 2)),
    ]),
    // C20 : la descente annulée par son titulaire, sans effet financier.
    ...heriteeDe(ctx, "d", "descente-annulee", ctx.plein ? ns : [5, 20], { offre: "team" }, (h) => [
      passage(h.T),
      { jour: h.T, quoi: "descendre", offre: "basic" },
      { jour: h.T, quoi: "annuler_la_descente" },
      ...passages(ajouterMois(h.ancre, 1), ajouterMois(h.ancre, 2)),
    ]),
    // C21, décision proposée au CEO : une descente est refusée à la frontière si l'usage du jour
    // dépasse les limites de l'offre visée (ici deux places pour une offre qui n'en inclut pas).
    ...heriteeDe(ctx, "d", "descente-refusee", ctx.plein ? ns : [5, 20], { offre: "team" }, (h) => [
      passage(h.T),
      { jour: h.T, quoi: "place" },
      { jour: h.T, quoi: "place" },
      { jour: h.T, quoi: "descendre", offre: "basic" },
      ...passages(ajouterMois(h.T, 1), ajouterMois(h.T, 2)),
    ]),
    ...heriteeDe(
      ctx,
      "d",
      "descente-refusee-au-jour",
      ctx.plein ? ns : [5, 20],
      { offre: "team" },
      (h) => [
        passage(h.T),
        { jour: h.T, quoi: "descendre", offre: "basic" },
        { jour: h.T, quoi: "place" },
        ...passages(ajouterMois(h.ancre, 1), ajouterMois(h.ancre, 2)),
      ],
    ),
    // La montée annule la descente programmée, puis la période repart.
    ...heriteeDe(
      ctx,
      "d",
      "montee-annule",
      ctx.plein ? ns : [5, 20],
      { offre: "team", delai: DELAI_LARGE, dansLaPremierePeriode: true },
      (h) => [
        passage(h.T),
        { jour: h.T, quoi: "descendre", offre: "basic" },
        { jour: h.T, quoi: "monter", offre: "premium" },
        ...passages(ajouterMois(h.T, 1)),
      ],
    ),
    // Après une montée, la descente vise la fin de la NOUVELLE période.
    ...heriteeDe(
      ctx,
      "d",
      "apres-montee",
      ctx.plein ? ns : [5, 20],
      { offre: "basic", delai: DELAI_LARGE, dansLaPremierePeriode: true },
      (h) => [
        passage(h.T),
        { jour: h.T, quoi: "monter", offre: "team" },
        { jour: h.T, quoi: "descendre", offre: "basic" },
        ...passages(ajouterMois(h.T, 1), ajouterMois(h.T, 2)),
      ],
    ),
  ];
}

// ---------------------- (e) la comptabilité arrive en cours de période, la montée avec comptabilité

function familleE(ctx: Contexte): Cas[] {
  const ns = ctx.plein ? TOUS_LES_N.filter((n) => n <= 27) : [0, 10, 14, 27];
  const cab = { cabinets: true } as const;
  const horizon = (h: Heritee): Jour => ajouterMois(h.T, 3);
  const releves = (h: Heritee): Jour[] => premiersDuMois(h.T, horizon(h));
  const dateOk = (h: Heritee) => {
    if (h.ancre < PREMIER_ACCES_DE_COMPTABILITE)
      throw new NonJouable(`la base refuse une comptabilité datée du ${h.ancre}`);
  };
  const garde =
    (script: (h: Heritee) => Etape[]) =>
    (h: Heritee): Etape[] => {
      dateOk(h);
      return script(h);
    };
  return [
    // La société paie Team ; la comptabilité attribue Solo : elle n'agit qu'au renouvellement.
    ...heriteeDe(
      ctx,
      "e",
      "arrive",
      ns,
      { offre: "team", ...cab },
      garde((h) => [
        passage(h.T),
        { jour: h.T, quoi: "cabinet_arrive", offre: "solo" },
        ...passages(ajouterMois(h.ancre, 1), ajouterMois(h.ancre, 2), ...releves(h)),
      ]),
    ),
    // Cas 9 : la comptabilité est déjà en place ; le titulaire monte sur sa part.
    ...heriteeDe(
      ctx,
      "e",
      "en-place-puis-montee",
      ctx.plein ? ns : [0, 5, 14],
      { offre: "team", delai: DELAI_LARGE, dansLaPremierePeriode: true, ...cab },
      garde((h) => [
        { jour: h.ancre, quoi: "cabinet_en_place", offre: "solo" },
        passage(h.T),
        { jour: h.T, quoi: "monter", offre: "premium" },
        ...passages(ajouterMois(h.T, 1), ...releves(h)),
      ]),
    ),
    // Cas 11 : accepté, puis le titulaire monte avant la frontière : l'effet suit la nouvelle fin.
    ...heriteeDe(
      ctx,
      "e",
      "arrive-puis-montee",
      ctx.plein ? ns : [5, 20],
      { offre: "basic", delai: DELAI_LARGE, dansLaPremierePeriode: true, ...cab },
      garde((h) => [
        passage(h.T),
        { jour: h.T, quoi: "cabinet_arrive", offre: "solo" },
        { jour: h.T, quoi: "monter", offre: "team" },
        ...passages(ajouterMois(h.T, 1), ajouterMois(h.T, 2), ...releves(h)),
      ]),
    ),
  ];
}

// ------------------------------------------------------------ (f) la comptabilité part

function familleF(ctx: Contexte): Cas[] {
  const D4 = { decision: "D4-cabinet-a-la-frontiere" };
  const nF = ctx.plein ? [0, 5, 10, 14, 20, 27] : [0, 10];
  const depart = heriteeDe(
    ctx,
    "f",
    "depart",
    ctx.plein ? [0, 5, 10, 14, 20, 27] : [0, 10],
    { offre: "team", cabinets: true, delai: DELAI_LARGE, dansLaPremierePeriode: true },
    (h) => {
      if (h.ancre < PREMIER_ACCES_DE_COMPTABILITE)
        throw new NonJouable(`la base refuse une comptabilité datée du ${h.ancre}`);
      return [
        { jour: h.ancre, quoi: "cabinet_en_place", offre: "solo" },
        passage(h.T),
        { jour: h.T, quoi: "cabinet_part" },
        ...passages(
          ajouterMois(h.T, 1),
          ajouterMois(h.T, 2),
          ...premiersDuMois(h.T, ajouterMois(h.T, 3)),
        ),
      ];
    },
    { decision: "D4-cabinet-a-la-frontiere" },
  );
  const enPlace = (h: Heritee): void => {
    if (h.ancre < PREMIER_ACCES_DE_COMPTABILITE)
      throw new NonJouable(`la base refuse une comptabilité datée du ${h.ancre}`);
  };
  const opt = (offre: string) =>
    ({ offre, cabinets: true, delai: DELAI_LARGE, dansLaPremierePeriode: true }) as const;
  const suite = (h: Heritee): Etape[] =>
    passages(ajouterMois(h.T, 1), ajouterMois(h.T, 2), ...premiersDuMois(h.T, ajouterMois(h.T, 3)));
  // D4 : la comptabilité qui monte (hausse) ou descend (baisse, accord du dirigeant) ne change de
  // part qu'à la frontière de période ; le relevé garde une ligne par offre.
  const hausse = heriteeDe(
    ctx,
    "f",
    "hausse",
    nF,
    opt("team"),
    (h) => {
      enPlace(h);
      return [
        { jour: h.ancre, quoi: "cabinet_en_place", offre: "solo" },
        passage(h.T),
        { jour: h.T, quoi: "cabinet_change", offre: "team" },
        ...suite(h),
      ];
    },
    D4,
  );
  const baisse = heriteeDe(
    ctx,
    "f",
    "baisse",
    nF,
    opt("premium"),
    (h) => {
      enPlace(h);
      return [
        { jour: h.ancre, quoi: "cabinet_en_place", offre: "team" },
        passage(h.T),
        { jour: h.T, quoi: "cabinet_change", offre: "solo" },
        ...suite(h),
      ];
    },
    D4,
  );
  // C44 : la comptabilité paie tout puis part : la société reprend à la frontière, sans facture avant.
  const seule = heriteeDe(
    ctx,
    "f",
    "depart-sans-facture",
    nF,
    opt("solo"),
    (h) => {
      enPlace(h);
      return [
        { jour: h.ancre, quoi: "cabinet_en_place", offre: "solo" },
        passage(h.T),
        { jour: h.T, quoi: "cabinet_part" },
        ...suite(h),
      ];
    },
    D4,
  );
  return [...depart, ...hausse, ...baisse, ...seule];
}

// --------------------------------------------- (g) la comptabilité seule, l'hybride, sur ancre future

function familleG(ctx: Contexte): Cas[] {
  const cas: Cas[] = [];
  for (const a of ancresFutures(ctx)) {
    const E = [0, 1, 2].map((m) => ajouterMois(a.ancre, m));
    for (const [variante, offre] of [
      ["comptabilite-seule", "solo"],
      ["hybride", "team"],
    ] as const) {
      cas.push({
        id: `g.${variante}/${a.id}`,
        famille: "g",
        attributs: {
          variante,
          payeur: variante === "hybride" ? "hybride" : "cabinet",
          ancre: a.id,
        },
        rapide: a.rapide,
        executer: async (db) => {
          const s = await monde(db, 1, true, false);
          const p = await unePme(db, a.ancre, offre);
          await immediat(db);
          const sc: Scenario = {
            ancre: a.ancre,
            offre,
            etapes: enOrdre([
              { jour: a.ancre, quoi: "cabinet_en_place", offre: "solo" },
              ...passages(...E, ...premiersDuMois(a.ancre, ajouterJours(E[2]!, 31))),
            ]),
          };
          return jouer(db, sc, { s, p, armerLesCabinets: (d) => armer(d, s, 1, true) }, {});
        },
      });
    }
  }
  return cas;
}

// ----------------------------------- (h) la résiliation, la réactivation, la suspension

function familleH(ctx: Contexte): Cas[] {
  const ns = ctx.plein ? TOUS_LES_N : [0, 10];
  const base = { offre: "solo", delai: DELAI_LARGE, dansLaPremierePeriode: true } as const;
  return [
    // La résiliation prend effet à la fin de la période payée : aucun renouvellement, aucun avoir.
    ...heriteeDe(ctx, "h", "resiliation", ns, base, (h) => [
      passage(h.T),
      { jour: h.T, quoi: "resilier" },
      ...passages(ajouterMois(h.T, 1), ajouterMois(h.T, 2)),
    ]),
    // Cas 8 : une montée est refusée tant qu'une résiliation est programmée.
    ...heriteeDe(ctx, "h", "resiliation-puis-montee", ns, base, (h) => [
      passage(h.T),
      { jour: h.T, quoi: "resilier" },
      { jour: h.T, quoi: "monter", offre: "team" },
      ...passages(ajouterMois(h.T, 1)),
    ]),
    // Une résiliation annulée n'empêche plus rien.
    ...heriteeDe(ctx, "h", "resiliation-annulee", ns, base, (h) => [
      passage(h.T),
      { jour: h.T, quoi: "resilier" },
      { jour: h.T, quoi: "annuler_la_resiliation" },
      { jour: h.T, quoi: "monter", offre: "team" },
      ...passages(ajouterMois(h.T, 1)),
    ]),
    // Décision du CEO du 29/11 (R3, R4, D2) : une descente programmée puis une résiliation effective
    // puis une réactivation. La descente reste valable ; la réactivation est un renouvellement
    // d'ancre neuve (D2) : la période neuve naît à l'offre basse, sans facture de descente, sans
    // crédit. « immediate » : le jour même de la fermeture ; « lendemain » ; « apres-mois » : trois mois
    // plus tard. Avec ou sans descente, mensuel ou annuel.
    ...(["immediate", "lendemain", "apres-mois"] as const).flatMap((quand) =>
      (["avec", "sans"] as const).flatMap((descente) => [
        ...heriteeDe(
          ctx,
          "h",
          `reactivation-${quand}-${descente}-descente`,
          ns,
          { ...base, offre: "team" },
          (h) => {
            const fin = ajouterMois(h.ancre, 1);
            const jour =
              quand === "immediate"
                ? fin
                : quand === "lendemain"
                  ? ajouterJours(fin, 1)
                  : ajouterMois(fin, 3);
            return [
              passage(h.T),
              ...(descente === "avec"
                ? [{ jour: h.T, quoi: "descendre", offre: "basic" } as Etape]
                : []),
              { jour: h.T, quoi: "resilier" },
              passage(fin),
              { jour, quoi: "reactiver" },
              ...passages(ajouterMois(jour, 1), ajouterMois(jour, 2)),
            ];
          },
          { cycle: "mensuel", quand, descente },
        ),
        ...heriteeDe(
          ctx,
          "h",
          `reactivation-${quand}-${descente}-descente-annuel`,
          ctx.plein ? [0, 10, 20, 30] : [0, 30],
          { ...base, offre: "team" },
          (h) => {
            const fin = ajouterMois(h.T, 12);
            const jour =
              quand === "immediate"
                ? fin
                : quand === "lendemain"
                  ? ajouterJours(fin, 1)
                  : ajouterMois(fin, 3);
            return [
              passage(h.T),
              { jour: h.T, quoi: "annuel" },
              ...(descente === "avec"
                ? [{ jour: h.T, quoi: "descendre", offre: "basic" } as Etape]
                : []),
              { jour: h.T, quoi: "resilier" },
              passage(fin),
              { jour, quoi: "reactiver" },
              ...passages(ajouterMois(jour, 1)),
            ];
          },
          { cycle: "annuel", quand, descente, decision: "D5-annuel-en-cours-de-periode" },
        ),
      ]),
    ),
    // Cas 23 : la suspension de la tour ne touche pas la période payée, et la reprise ne crédite rien.
    ...heriteeDe(ctx, "h", "suspension", ns, base, (h) => [
      passage(h.T),
      { jour: h.T, quoi: "suspendre" },
      { jour: h.T, quoi: "reprendre" },
      ...passages(ajouterMois(h.T, 1)),
    ]),
  ];
}

// -------------------------------------------------------------------------- (i) l'essai gratuit

function familleI(ctx: Contexte): Cas[] {
  const ages = ctx.plein ? Array.from({ length: 26 }, (_, m) => m) : [0, 1, 7, 13, 14, 15, 25];
  const variantes: Array<[string, string]> = [
    ["essai", "basic"],
    ["essai-team", "team"],
  ];
  return variantes.flatMap(([variante, offre]) =>
    ages
      .filter((m) => variante === "essai" || [0, 7, 15, 25].includes(m))
      .map((m) => ({
        id: `i.${variante}/age=${m}`,
        famille: "i",
        attributs: { variante, payeur: "titulaire", age: m },
        rapide: variante === "essai" ? [0, 1, 7, 13, 14, 15, 25].includes(m) : [0, 15].includes(m),
        executer: async (db: Db): Promise<Execution> => {
          const s = await monde(db);
          const T = await jourDe(db);
          await enPersonne(db, s.operateur);
          await db.query(
            "select plateforme.abonnement_regler(1::smallint, true, 2::smallint, 14::smallint, 14::smallint, 14::smallint, 30::smallint, 'Essai gratuit')",
          );
          await db.query("reset role");
          const p = await uneEntree(db, await jourDe(db, -m));
          // Pendant l'essai, le robot passe chaque jour : il ne doit rien faire naître. Le paiement
          // d'un abonnement convertit l'essai : la première période commence le jour du paiement.
          const veilles = Array.from({ length: m }, (_, k) => ajouterJours(T, -m + k));
          const sc: Scenario = {
            ancre: T,
            offre,
            etapes: [
              ...passages(...veilles),
              { jour: T, quoi: "monter", offre },
              ...passages(ajouterMois(T, 1)),
            ],
          };
          return jouer(db, sc, { s, p: { ...p } }, { age: m });
        },
      })),
  );
}

// ---------------------------------------------------------------- (j) le retard et la réactivation

function familleJ(ctx: Contexte): Cas[] {
  const cas: Cas[] = [];
  const tousLesRetards = Array.from({ length: 32 }, (_, k) => k);
  // Les quatre longueurs de mois (28, 29, 30, 31 jours) reçoivent tous les retards ; les autres
  // ancres (29, 30, 31, 20 décembre) ceux qui touchent les bornes du délai de 14 jours.
  const LONGUEURS_DE_MOIS = ["1er-fevrier", "1er-fevrier-bissextile", "1er-avril", "1er-decembre"];
  for (const a of ancresFutures(ctx)) {
    const retards = !ctx.plein
      ? [0, 14, 15]
      : LONGUEURS_DE_MOIS.includes(a.id)
        ? tousLesRetards
        : [0, 1, 13, 14, 15, 16, 28, 30, 31];
    const E1 = ajouterMois(a.ancre, 1);
    for (const k of retards) {
      cas.push({
        id: `j.retard/${a.id}/k=${k}`,
        famille: "j",
        attributs: {
          variante: "retard",
          payeur: "titulaire",
          ancre: a.id,
          k,
          retard: k <= 14 ? "dans_le_delai" : "apres_fermeture",
        },
        rapide: a.rapide || k === 15,
        executer: async (db) => {
          const s = await monde(db);
          const p = await unePme(db, a.ancre, "solo");
          await immediat(db);
          const sc: Scenario = {
            ancre: a.ancre,
            offre: "solo",
            etapes: passages(a.ancre, ajouterJours(E1, k), ajouterMois(ajouterJours(E1, k), 1)),
          };
          return jouer(db, sc, { s, p }, {});
        },
      });
    }
    // Le robot était à l'arrêt trois échéances : un seul passage ; plus de rattrapage de mois.
    for (const rattrapage of [1, 3]) {
      for (const k of ctx.plein ? [0, 1, 7, 14, 15, 30] : [0, 15]) {
        const jour = ajouterJours(ajouterMois(a.ancre, 2), k);
        cas.push({
          id: `j.arret/${a.id}/r=${rattrapage}/k=${k}`,
          famille: "j",
          attributs: { variante: "arret", payeur: "titulaire", ancre: a.id, rattrapage, k },
          rapide: a.rapide && rattrapage === 3,
          executer: async (db) => {
            const s = await monde(db, rattrapage);
            const p = await unePme(db, a.ancre, "solo");
            await immediat(db);
            const sc: Scenario = { ancre: a.ancre, offre: "solo", etapes: passages(jour) };
            return jouer(db, sc, { s, p }, {});
          },
        });
      }
    }
  }
  return cas;
}

// ------------------------------------------------------------------------------------ (k) l'annuel

function familleK(ctx: Contexte): Cas[] {
  const decidee = { decision: "D5-annuel-en-cours-de-periode" };
  const base = { offre: "solo", delai: DELAI_LARGE, dansLaPremierePeriode: true } as const;
  return [
    // Décision D5 du CEO : l'annuel en cours de période est une montée, avec la déduction exacte.
    ...["solo", "team", "premium"].flatMap((offre) =>
      heriteeDe(
        ctx,
        "k",
        "annuel",
        ctx.plein ? TOUS_LES_N : offre === "solo" ? [0, 3, 14, 27, 30] : [0, 30],
        { ...base, offre },
        (h) => [
          passage(h.T),
          { jour: h.T, quoi: "annuel" },
          ...passages(ajouterMois(h.T, 1), ajouterMois(h.T, 2)),
        ],
        { ...decidee, offre },
        `/${offre}`,
      ),
    ),
    // C30 : au bout des 12 mois le robot renouvelle ; rien n'est rattrapé sur l'année payée.
    ...heriteeDe(
      ctx,
      "k",
      "annuel-fin",
      ctx.plein ? [0, 10, 20, 30] : [0, 30],
      base,
      (h) => [
        passage(h.T),
        { jour: h.T, quoi: "annuel" },
        ...passages(ajouterMois(h.T, 11), ajouterMois(h.T, 12), ajouterMois(h.T, 13)),
      ],
      decidee,
    ),
    // C29 : une descente demandée pendant l'année vise la fin de l'année payée (règle 3).
    ...heriteeDe(
      ctx,
      "k",
      "annuel-puis-descente",
      ctx.plein ? [0, 10, 20, 30] : [0, 30],
      { ...base, offre: "team" },
      (h) => [
        passage(h.T),
        { jour: h.T, quoi: "annuel" },
        { jour: h.T, quoi: "descendre", offre: "solo" },
        ...passages(ajouterMois(h.T, 12)),
      ],
      decidee,
    ),
    // Une montée sur l'annuel relance les 12 mois (le même jour : r = n).
    ...heriteeDe(
      ctx,
      "k",
      "annuel-puis-montee",
      ctx.plein ? [0, 5, 10, 20, 27] : [0, 10],
      base,
      (h) => [
        passage(h.T),
        { jour: h.T, quoi: "annuel" },
        { jour: h.T, quoi: "monter", offre: "premium" },
        ...passages(ajouterMois(h.T, 1)),
      ],
      decidee,
    ),
    // T04 : la comptabilité attribuée en pleine année ne prend effet qu'à la fin de l'année payée.
    ...heriteeDe(
      ctx,
      "k",
      "annuel-puis-comptabilite",
      ctx.plein ? [0, 5, 10, 20, 27] : [0, 10],
      { offre: "team", cabinets: true, delai: DELAI_LARGE, dansLaPremierePeriode: true },
      (h) => {
        if (h.ancre < PREMIER_ACCES_DE_COMPTABILITE)
          throw new NonJouable(`la base refuse une comptabilité datée du ${h.ancre}`);
        return [
          passage(h.T),
          { jour: h.T, quoi: "annuel" },
          { jour: h.T, quoi: "cabinet_arrive", offre: "solo" },
          ...passages(
            ajouterMois(h.T, 1),
            ajouterMois(h.T, 2),
            ...premiersDuMois(h.T, ajouterMois(h.T, 3)),
          ),
        ];
      },
      decidee,
    ),
  ];
}

// --------------------------------------------- (l) la demande périmée ou remplacée

function familleL(): Cas[] {
  return [
    {
      // Une société amenée par une comptabilité naît avec une demande de base. La comptabilité
      // prend ensuite l'offre en charge le même jour : la demande n'a plus d'objet.
      id: "l.demande-perimee/prise-en-charge",
      famille: "l",
      attributs: { variante: "demande-perimee", payeur: "cabinet" },
      rapide: true,
      executer: async (db) => {
        const s = await monde(db, 1, true, false);
        const T = await jourDe(db);
        const p = await unePme(db, T, "solo");
        await immediat(db);
        const sc: Scenario = {
          ancre: T,
          offre: "solo",
          etapes: enOrdre([
            { jour: T, quoi: "cabinet_en_place", offre: "solo" },
            ...passages(T, ...premiersDuMois(T, ajouterMois(T, 2))),
          ]),
        };
        return jouer(db, sc, { s, p, armerLesCabinets: (d) => armer(d, s, 1, true) }, {});
      },
    },
    {
      // Le renouvellement est demandé, pas payé ; la société monte : l'ancienne demande est
      // remplacée. Son ancien lien, payé quand même, ne règle aucune facture.
      id: "l.lien-remplace/montee",
      famille: "l",
      attributs: { variante: "lien-remplace", payeur: "titulaire" },
      rapide: true,
      executer: async (db) => {
        const s = await monde(db);
        const T = await jourDe(db);
        const p = await unePme(db, T, "basic");
        await immediat(db);
        await passer(db, T);
        const { rows } = await db.query<{ paiement_id: string }>(
          "select paiement_id from facturation.demande_due_ouverte($1)",
          [p.licence],
        );
        const ancien = rows[0]?.paiement_id;
        if (!ancien) throw new Error("aucune demande de renouvellement n'a été posée");
        // Le robot a déjà passé le jour T (sans que rien soit payé) : le script ne le rejoue pas.
        const sc: Scenario = {
          ancre: T,
          offre: "basic",
          etapes: [{ jour: T, quoi: "monter", offre: "team" }, ...passages(ajouterMois(T, 1))],
        };
        const exec = await jouer(db, sc, { s, p }, {});
        await db.query("savepoint ancien_lien");
        try {
          await payerEnLigne(db, p.titulaire, ancien, "REF-ANCIEN-LIEN");
        } catch {
          await db.query("rollback to savepoint ancien_lien");
        }
        await db.query("reset role");
        await immediat(db);
        return exec;
      },
    },
    {
      // La comptabilité arrête entre la demande de montée et son paiement : la facture est le devis.
      id: "l.demande-remplacee/detachement",
      famille: "l",
      attributs: { variante: "demande-remplacee", payeur: "hybride" },
      rapide: true,
      executer: async (db) => {
        const s = await monde(db, 1, true, false);
        const T = await jourDe(db);
        const ancre = await jourDe(db, -10);
        if (ancre < PREMIER_ACCES_DE_COMPTABILITE)
          throw new NonJouable(`la base refuse une comptabilité datée du ${ancre}`);
        await reglerLeDelaiDeFermeture(db, s.operateur, DELAI_LARGE);
        const p = await unePme(db, ancre, "team");
        await immediat(db);
        const cab = await uneComptabilite(db, p, ancre, "solo");
        await armer(db, s, 1, true);
        let robotSansFacture = await tour(db, p.licence, T, cab);
        const demande = await demander(db, p, "premium");
        if (!demande.paiement)
          throw new Error("la montée vers premium ne fait naître aucune demande");
        await enPersonne(db, cab.expert);
        await db.query("select public.acces_arreter($1)", [cab.acces]);
        await db.query("reset role");
        await immediat(db);
        // Le moteur peut refuser de régler une demande devenue sans objet : le refus est permis.
        await db.query("savepoint demande_remplacee");
        try {
          await payer(db, p, demande.paiement.paiement_id);
        } catch {
          await db.query("rollback to savepoint demande_remplacee");
          await db.query("reset role");
        }
        robotSansFacture = (await tour(db, p.licence, ajouterMois(T, 1), cab)) && robotSansFacture;
        const sc: Scenario = {
          ancre,
          offre: "team",
          etapes: [
            { jour: ancre, quoi: "cabinet_en_place", offre: "solo" },
            passage(T),
            { jour: T, quoi: "monter", offre: "premium" },
            { jour: T, quoi: "cabinet_part" },
            passage(ajouterMois(T, 1)),
          ],
        };
        return {
          licence: p.licence,
          scenario: sc,
          comptabilite: cab,
          robotSansFacture,
          attributs: { decision: "D4-cabinet-a-la-frontiere" },
        };
      },
    },
  ];
}

// ----------------------------------------------- (m) deux paiements le même jour

function familleM(ctx: Contexte): Cas[] {
  const ns = ctx.plein ? TOUS_LES_N : [0, 1, 15, 30];
  // Les variantes d'une même journée : tous les jours pour la double montée, les jours aux bornes
  // et au milieu du mois pour les autres (le temps du balayage complet reste sous un quart d'heure).
  const nsDesVariantes = ctx.plein ? N_RAPIDES : ns;
  const base = { delai: DELAI_LARGE, dansLaPremierePeriode: true } as const;
  return [
    // Cas 4 : Basic → Solo → Team le même jour : la seconde déduit la valeur ENTIÈRE de la première.
    ...heriteeDe(ctx, "m", "deux-montees", ns, { offre: "basic", ...base }, (h) => [
      passage(h.T),
      { jour: h.T, quoi: "monter", offre: "solo" },
      { jour: h.T, quoi: "monter", offre: "team" },
      ...passages(ajouterMois(h.T, 1)),
    ]),
    // Trois montées le même jour : l'égalité avec le saut direct tient, aucune tolérance.
    ...heriteeDe(
      ctx,
      "m",
      "trois-montees",
      ctx.plein ? nsDesVariantes : [0, 15],
      { offre: "basic", ...base },
      (h) => [
        passage(h.T),
        { jour: h.T, quoi: "monter", offre: "solo" },
        { jour: h.T, quoi: "monter", offre: "team" },
        { jour: h.T, quoi: "monter", offre: "premium" },
        ...passages(ajouterMois(h.T, 1)),
      ],
    ),
    // INCERTAIN (D3) : des places payantes le même jour se comptent comme des montées.
    ...heriteeDe(
      ctx,
      "m",
      "places",
      ctx.plein ? nsDesVariantes : [0, 15],
      { offre: "team", ...base },
      (h) => [
        passage(h.T),
        ...Array.from({ length: 4 }, (): Etape => ({ jour: h.T, quoi: "place" })),
        ...passages(ajouterMois(h.T, 1)),
      ],
      { incertain: "D3-places-en-plus" },
    ),
    // C25 : une place qui part ne rend rien ; le renouvellement se chiffre à l'état du jour.
    ...heriteeDe(
      ctx,
      "m",
      "place-retiree",
      ctx.plein ? nsDesVariantes : [0, 15],
      { offre: "team", ...base },
      (h) => [
        passage(h.T),
        ...Array.from({ length: 3 }, (): Etape => ({ jour: h.T, quoi: "place" })),
        { jour: h.T, quoi: "place_retiree" },
        ...passages(ajouterMois(h.T, 1)),
      ],
      { incertain: "D3-places-en-plus" },
    ),
    // Une montée puis une place le même jour.
    ...heriteeDe(
      ctx,
      "m",
      "montee-et-place",
      ctx.plein ? nsDesVariantes : [0, 15],
      { offre: "solo", ...base },
      (h) => [
        passage(h.T),
        { jour: h.T, quoi: "monter", offre: "team" },
        ...Array.from({ length: 3 }, (): Etape => ({ jour: h.T, quoi: "place" })),
        ...passages(ajouterMois(h.T, 1)),
      ],
      { incertain: "D3-places-en-plus" },
    ),
  ];
}

// -------------------------------------------- (n) le double clic et le webhook rejoué

function familleN(): Cas[] {
  const unePaye = async (
    db: Db,
    rejouer: (db: Db, p: Pme, id: string, execution: Execution) => Promise<void>,
    doubleClic: boolean,
  ): Promise<Execution> => {
    const h = await licenceHeritee(db, 10, { offre: "basic" });
    const exec = await jouer(
      db,
      { ancre: h.ancre, offre: "basic", etapes: [passage(h.T)] },
      { s: h.s, p: h.p },
      {},
    );
    const points = exec.points ?? [];
    const r1 = await demander(db, h.p, "solo");
    if (!r1.paiement) throw new Error("la montée ne fait naître aucune demande");
    if (doubleClic) {
      const r2 = await demander(db, h.p, "solo");
      points.push({
        invariant: "I8",
        etape: "un double clic rend la même demande",
        attendu: r1.paiement.paiement_id,
        observe: r2.paiement?.paiement_id ?? "aucune",
      });
    }
    await payer(db, h.p, r1.paiement.paiement_id);
    const sc: Scenario = {
      ancre: h.ancre,
      offre: "basic",
      etapes: [passage(h.T), { jour: h.T, quoi: "monter", offre: "solo" }],
    };
    const complete = { ...exec, scenario: sc, points };
    await rejouer(db, h.p, r1.paiement.paiement_id, complete);
    return complete;
  };
  const nombreDeFactures = async (db: Db, p: { licence: string }) =>
    Number(
      (
        await db.query<{ n: string }>(
          "select count(*)::text as n from facturation.factures where licence_id = $1",
          [p.licence],
        )
      ).rows[0]!.n,
    );
  return [
    {
      id: "n.double-clic",
      famille: "n",
      attributs: { variante: "double-clic", payeur: "titulaire" },
      rapide: true,
      executer: (db) => unePaye(db, async () => {}, true),
    },
    {
      id: "n.webhook-rejoue",
      famille: "n",
      attributs: { variante: "webhook-rejoue", payeur: "titulaire" },
      rapide: true,
      executer: (db) =>
        unePaye(
          db,
          async (d, p, id, exec) => {
            const avant = await nombreDeFactures(d, p);
            // Le prestataire rejoue deux fois le même « payé », avec la même référence.
            await payerEnLigne(d, p.titulaire, id);
            await payerEnLigne(d, p.titulaire, id);
            await immediat(d);
            exec.points!.push({
              invariant: "I8",
              etape: "un webhook rejoué n'ajoute aucune facture",
              attendu: String(avant),
              observe: String(await nombreDeFactures(d, p)),
            });
          },
          false,
        ),
    },
    {
      // Un second lien, d'une autre référence, payé pour la même demande : c'est de l'argent en
      // trop, que rien ne rend. Le filet voulu (le solde créditeur) le garde.
      id: "n.second-lien",
      famille: "n",
      attributs: { variante: "second-lien", payeur: "titulaire" },
      rapide: true,
      executer: (db) =>
        unePaye(
          db,
          async (d, p, id, exec) => {
            // R1 et décision du CEO du 25/11 (solde créditeur) : ce second paiement fait partie du
            // scénario. Sans lui la référence attendrait « reçu 0 » alors que la base reçoit l'argent ;
            // avec lui elle attend un solde créditeur que I3 juge imputé ou rendu, jamais perdu.
            const jour = exec.scenario.etapes.at(-1)!.jour;
            exec.scenario = {
              ...exec.scenario,
              etapes: [...exec.scenario.etapes, { jour, quoi: "paiement_en_double" }],
            };
            await d.query("savepoint second_lien");
            try {
              await payerEnLigne(d, p.titulaire, id, "REF-SECOND-LIEN");
            } catch {
              await d.query("rollback to savepoint second_lien");
            }
            await immediat(d);
          },
          false,
        ),
    },
  ];
}

// ------------------------------------------------------------------- (o) la loi de finances

/** Le prochain 1er janvier strictement après `jour` : la loi de test ne dépend pas de la date du jour. */
const premierJanvierApres = (jour: Jour): Jour => `${Number(jour.slice(0, 4)) + 1}-01-01`;

function familleO(ctx: Contexte): Cas[] {
  const premier = premierJanvierApres(ctx.aujourdhui);
  const cas: Cas[] = [];
  const jours = ctx.plein
    ? Array.from({ length: 71 }, (_, i) => i - 35)
    : [-35, -31, -30, -17, -1, 0, 1, 17, 30, 35];
  for (const d of jours) {
    const ancre = ajouterJours(premier, d);
    // Le temps de la base ne recule pas : une ancre déjà passée n'est pas jouable aujourd'hui.
    if (ancre < ajouterJours(ctx.aujourdhui, 3)) continue;
    cas.push({
      id: `o.periodes/d=${d}`,
      famille: "o",
      attributs: { variante: "periodes", payeur: "titulaire", d, ancre },
      rapide: true,
      executer: async (db) => {
        const s = await monde(db);
        await voterUneLoiDeFinances(db, premier);
        const p = await unePme(db, ancre, "solo");
        await immediat(db);
        const sc: Scenario = {
          ancre,
          offre: "solo",
          etapes: passages(ancre, ajouterMois(ancre, 1), ajouterMois(ancre, 2)),
        };
        return jouer(db, sc, { s, p }, { loi: true });
      },
    });
  }
  // L'annuel souscrit aujourd'hui est à cheval sur le 1er janvier : un seul taux, celui du premier jour.
  cas.push({
    id: "o.annuel-a-cheval",
    famille: "o",
    attributs: { variante: "annuel-a-cheval", payeur: "titulaire" },
    rapide: true,
    executer: async (db) => {
      const s = await monde(db);
      await voterUneLoiDeFinances(db, premier);
      const T = await jourDe(db);
      const p = await unePme(db, T, "team");
      await immediat(db);
      const sc: Scenario = { ancre: T, offre: "team", etapes: [{ jour: T, quoi: "annuel" }] };
      return jouer(db, sc, { s, p }, { loi: true, decision: "D5-annuel-en-cours-de-periode" });
    },
  });
  return cas;
}

// -------------------------------------------------------------- (p) le changement de prix

function familleP(ctx: Contexte): Cas[] {
  const cas: Cas[] = [];
  for (const a of ancresFutures(ctx).filter((x) => x.rapide || ctx.plein)) {
    const E1 = ajouterMois(a.ancre, 1);
    // Payé avant la date d'effet : l'ancien prix jusqu'à la fin de la période payée ; le
    // renouvellement qui commence le jour d'effet ou après prend le nouveau.
    for (const [nom, effet] of [
      ["milieu", ajouterJours(a.ancre, 10)],
      ["jour-du-renouvellement", E1],
      ["lendemain-du-renouvellement", ajouterJours(E1, 1)],
    ] as const) {
      cas.push({
        id: `p.renouvellement/${a.id}/${nom}`,
        famille: "p",
        attributs: { variante: "renouvellement", payeur: "titulaire", ancre: a.id, effet: nom },
        rapide: a.rapide && (nom !== "lendemain-du-renouvellement" || a.id === "1er-decembre"),
        executer: async (db) => {
          const s = await monde(db);
          await changerLePrix(db, "solo", 21, effet);
          const p = await unePme(db, a.ancre, "solo");
          await immediat(db);
          const sc: Scenario = {
            ancre: a.ancre,
            offre: "solo",
            etapes: passages(a.ancre, E1, ajouterMois(a.ancre, 2)),
          };
          return jouer(db, sc, { s, p }, { prix_change: true });
        },
      });
    }
  }
  // Chevauchement : la période est payée avant la date d'effet ; la montée vient après. La
  // déduction porte sur le prix BRUT payé (jamais recalculé à la nouvelle grille).
  for (const n of ctx.plein ? [3, 5, 10, 13] : [5, 10]) {
    cas.push({
      id: `p.montee-apres-la-date/n=${n}`,
      famille: "p",
      attributs: { variante: "montee-apres-la-date", payeur: "titulaire", n, prix_change: true },
      rapide: true,
      executer: async (db) => {
        const h = await licenceHeritee(db, n, {
          offre: "basic",
          delai: DELAI_LARGE,
          dansLaPremierePeriode: true,
        });
        const effet = ajouterJours(h.T, -2);
        if (h.ancre >= effet) throw new NonJouable("la période commence après la date d'effet");
        await changerLePrix(db, "basic", 9.5, effet);
        await changerLePrix(db, "team", 36, effet);
        const sc: Scenario = {
          ancre: h.ancre,
          offre: "basic",
          etapes: [
            passage(h.T),
            { jour: h.T, quoi: "monter", offre: "team" },
            ...passages(ajouterMois(h.T, 1)),
          ],
        };
        return execution(db, h, sc, { prix_change: true });
      },
    });
  }
  return cas;
}

// -------------------------------------------------- (q) le référentiel manquant : aucun repli

function familleQ(): Cas[] {
  return (["taux", "timbre"] as const).map((quoi) => ({
    id: `q.sans-${quoi}`,
    famille: "q",
    attributs: { variante: `sans-${quoi}`, payeur: "titulaire" },
    rapide: true,
    executer: async (db: Db): Promise<Execution> => {
      const h = await licenceHeritee(db, 5, { offre: "basic" });
      // La première période est facturée avant que le référentiel manque : le taux de son jour existe.
      await tour(db, h.p.licence, h.T);
      await retirerLeReferentiel(db, quoi, h.T);
      const points = [] as NonNullable<Execution["points"]>;
      await db.query("savepoint devis");
      let observe = "aucun refus";
      try {
        await demander(db, h.p, "team");
      } catch (e) {
        observe = (e as Error).message.split("\n")[0]!;
        await db.query("rollback to savepoint devis");
      }
      await db.query("reset role");
      points.push({
        invariant: "I32",
        etape: `le devis sans ${quoi} est refusé, nommément`,
        attendu: "refus.referentiel.manquant",
        observe,
      });
      let robotSansFacture = true;
      await db.query("savepoint robot");
      try {
        robotSansFacture = await tour(db, h.p.licence, ajouterMois(h.ancre, 1));
      } catch {
        await db.query("rollback to savepoint robot");
      }
      await db.query("reset role");
      const sc: Scenario = { ancre: h.ancre, offre: "basic", etapes: passages(h.T) };
      return { licence: h.p.licence, scenario: sc, robotSansFacture, points, attributs: {} };
    },
  }));
}

// ------------------------------------------------------------- (r) l'argent qui ne colle pas

/** C59 : un paiement dont le montant diffère de la demande est refusé, nommément, et ne facture rien. */
function familleR(): Cas[] {
  return [
    {
      id: "r.montant-different",
      famille: "r",
      attributs: { variante: "montant-different", payeur: "titulaire" },
      rapide: true,
      executer: async (db) => {
        const h = await licenceHeritee(db, 5, {
          offre: "basic",
          delai: DELAI_LARGE,
          dansLaPremierePeriode: true,
        });
        // La première période est facturée ; la demande de montée reste ensuite à régler.
        const robotSansFacture = await tour(db, h.p.licence, h.T);
        const demande = await demander(db, h.p, "team");
        if (!demande.paiement) throw new Error("la montée ne fait naître aucune demande");
        const paiementId = demande.paiement.paiement_id;
        await db.query("savepoint mauvais_montant");
        let observe = "aucun refus";
        try {
          await enPersonne(db, h.p.titulaire);
          await db.query(
            `with cgv as (select public.paiement_cgv_accepter($1::uuid, (plateforme.cgv_en_vigueur()).id))
             select public.paiement_inscrire($1::uuid, 'lien_cree', 'clictopay', 'REF-MONTANT', 'https://test.clictopay.com/pay/REF-MONTANT', '{}', 'visa') from cgv`,
            [paiementId],
          );
          // L'argent se constate par la porte de service de l'API (F-02), jamais sous le rôle du payeur.
          await commeLApi(db, () =>
            db.query(
              `select public.paiement_constat_de_l_api($1::uuid, 'clictopay', 'REF-MONTANT',
                    jsonb_build_object('unites_encaissees',
                      (select (trunc(v.montant_ttc * power(10::numeric, d.exposant))::bigint - 1000)::text
                         from facturation.paiements_en_ligne_v v
                         join ref.devises d on d.code = v.devise
                        where v.paiement_id = $1::uuid)))`,
              [paiementId],
            ),
          );
        } catch (e) {
          observe = (e as Error).message.split("\n")[0]!;
          await db.query("rollback to savepoint mauvais_montant");
        }
        await db.query("reset role");
        const sc: Scenario = { ancre: h.ancre, offre: "basic", etapes: passages(h.T) };
        return {
          licence: h.p.licence,
          scenario: sc,
          robotSansFacture,
          points: [
            {
              invariant: "I8",
              etape: "un paiement de montant différent de la demande est refusé",
              attendu: "refus.paiement.montant_different",
              observe,
            },
          ],
          attributs: {},
        };
      },
    },
  ];
}

/**
 * Une comptabilité arrive PENDANT l'essai gratuit de 14 jours : son effet est posé à la fin de
 * l'essai (C54, D10, DÉCISION PROPOSÉE AU CEO). `enPlus` ajoute des gestes dans l'essai.
 */
function cabinetPendantLEssai(
  ctx: Contexte,
  famille: string,
  variante: string,
  enPlus: Array<(T: Jour) => Etape>,
): Cas[] {
  return (ctx.plein ? [0, 5, 10, 13] : [5]).map((m): Cas => ({
    id: `${famille}.${variante}/age=${m}`,
    famille,
    attributs: { variante, payeur: "hybride", age: m },
    rapide: m === 5,
    executer: async (db: Db): Promise<Execution> => {
      const s = await monde(db, 1, true, false);
      const T = await jourDe(db);
      await enPersonne(db, s.operateur);
      await db.query(
        "select plateforme.abonnement_regler(1::smallint, true, 2::smallint, 14::smallint, 14::smallint, 14::smallint, 30::smallint, 'Essai gratuit')",
      );
      await db.query("reset role");
      const naissance = await jourDe(db, -m);
      if (naissance < PREMIER_ACCES_DE_COMPTABILITE)
        throw new NonJouable(`la base refuse une comptabilité datée du ${naissance}`);
      const p = await uneEntree(db, naissance);
      const finDeLEssai = ajouterJours(naissance, 14);
      const sc: Scenario = {
        ancre: naissance,
        offre: "basic",
        essaiJusqua: finDeLEssai,
        etapes: enOrdre([
          { jour: T, quoi: "cabinet_arrive", offre: "solo" },
          ...enPlus.map((f) => f(T)),
          ...passages(
            finDeLEssai,
            ajouterMois(finDeLEssai, 1),
            ...premiersDuMois(finDeLEssai, ajouterMois(finDeLEssai, 3)),
          ),
        ]),
      };
      return jouer(
        db,
        sc,
        { s, p: { ...p }, armerLesCabinets: (d) => armer(d, s, 1, true) },
        { age: m },
      );
    },
  }));
}

// ------------------------------------------- (s) les gestes que la règle simple n'avait pas écrits

/**
 * Chaque règle par défaut de cette famille est une DÉCISION PROPOSÉE AU CEO (voir
 * decisions-restantes.md) : relevé impayé ou payé deux fois (C51, C52), périmètres coupés (C36,
 * T17bis), transmission du titulaire (C33), fuseau de la plateforme (C68, T14).
 */
function familleS(ctx: Contexte): Cas[] {
  const ns = ctx.plein ? [0, 1, 14, 15, 29, 30] : [0, 15];
  const cabinetSeul = (
    variante: string,
    script: (a: AncreFuture, E: Jour[], premiers: Jour[]) => Etape[],
  ): Cas[] =>
    ancresFutures(ctx)
      .filter((a) => ctx.plein || a.rapide)
      .map((a) => {
        const E = [0, 1, 2].map((m) => ajouterMois(a.ancre, m));
        const premiers = premiersDuMois(a.ancre, ajouterJours(E[2]!, 31));
        return {
          id: `s.${variante}/${a.id}`,
          famille: "s",
          attributs: { variante, payeur: "cabinet", ancre: a.id },
          rapide: a.rapide,
          executer: async (db: Db) => {
            const s = await monde(db, 1, true, false);
            const p = await unePme(db, a.ancre, "solo");
            await immediat(db);
            const sc: Scenario = {
              ancre: a.ancre,
              offre: "solo",
              etapes: enOrdre([
                { jour: a.ancre, quoi: "cabinet_en_place", offre: "solo" },
                ...script(a, E, premiers),
              ]),
            };
            return jouer(db, sc, { s, p, armerLesCabinets: (d) => armer(d, s, 1, true) }, {});
          },
        };
      });
  return [
    // C51 : un relevé impayé ne facture rien et ne bloque rien ; la comptabilité le paie plus tard.
    ...cabinetSeul("releve-impaye", (_a, E, premiers) => [
      ...passages(E[0]!, E[1]!),
      passage(premiers[0]!, false),
      ...passages(...premiers.slice(1)),
    ]),
    // C52 : le même relevé payé deux fois : le second paiement est refusé, rien n'est reçu en trop.
    ...cabinetSeul("releve-paye-deux-fois", (_a, E, premiers) => [
      ...passages(E[0]!, E[1]!, ...premiers),
      { jour: premiers[0]!, quoi: "releve_repaye" },
    ]),
    // T15 : un relevé manqué (le robot saute un mois) est établi à la première occasion, un par mois.
    ...cabinetSeul("releve-manque", (_a, E, premiers) => [
      ...passages(E[0]!, E[1]!),
      ...passages(...premiers.filter((_, k) => k !== 1)),
    ]),
    // C36 : un périmètre PME coupé fige la facturation ; la montée est refusée, nommément.
    ...heriteeDe(ctx, "s", "perimetre-pme-coupe", ns, { offre: "basic" }, (h) => [
      passage(h.T),
      { jour: h.T, quoi: "perimetre_coupe", perimetre: "pme" },
      { jour: h.T, quoi: "monter", offre: "team" },
      ...passages(ajouterMois(h.ancre, 1), ajouterMois(h.ancre, 2)),
    ]),
    // T17bis : un périmètre cabinet coupé n'établit plus aucun relevé.
    ...cabinetSeul("perimetre-cabinets-coupe", (_a, E, premiers) => [
      passage(E[0]!),
      { jour: E[0]!, quoi: "perimetre_coupe", perimetre: "cabinets" },
      ...passages(E[1]!, ...premiers),
    ]),
    // C22 et T21 : une descente sans période payée en cours vaut pour la prochaine période.
    ...heriteeDe(
      ctx,
      "s",
      "descente-sans-periode",
      ctx.plein ? [32, 34, 38, 42] : [34],
      { offre: "team" },
      (h) => [
        passage(h.T, false),
        { jour: h.T, quoi: "descendre", offre: "basic" },
        ...passages(ajouterJours(h.T, 1), ajouterMois(h.ancre, 2)),
      ],
    ),
    // C54 et D10 : une comptabilité qui arrive pendant l'essai prend effet à la fin de l'essai.
    ...cabinetPendantLEssai(ctx, "s", "cabinet-pendant-l-essai", []),
    // C24 et D3, DÉCISION PROPOSÉE AU CEO : une société payante suit le mécanisme de la montée.
    ...heriteeDe(
      ctx,
      "s",
      "societes-en-plus",
      ns,
      { offre: "premium", delai: DELAI_LARGE, dansLaPremierePeriode: true },
      (h) => [
        passage(h.T),
        ...Array.from({ length: 3 }, (): Etape => ({ jour: h.T, quoi: "societe" })),
        ...passages(ajouterMois(h.T, 1)),
      ],
      { incertain: "D3-places-en-plus" },
    ),
    // C57 : le surplus d'un paiement en double est imputé à la période suivante, qui naît réglée.
    ...heriteeDe(
      ctx,
      "s",
      "solde-applique",
      ns,
      { offre: "basic", delai: DELAI_LARGE, dansLaPremierePeriode: true },
      (h) => [
        passage(h.T),
        { jour: h.T, quoi: "monter", offre: "solo" },
        { jour: h.T, quoi: "paiement_en_double" },
        ...passages(ajouterMois(h.T, 1)),
      ],
    ),
    // C58 : la tour rend le surplus d'un paiement en double ; aucun autre remboursement n'existe.
    ...heriteeDe(
      ctx,
      "s",
      "solde-rembourse",
      ns,
      { offre: "basic", delai: DELAI_LARGE, dansLaPremierePeriode: true },
      (h) => [
        passage(h.T),
        { jour: h.T, quoi: "monter", offre: "solo" },
        { jour: h.T, quoi: "paiement_en_double" },
        { jour: h.T, quoi: "solde_rembourse" },
        ...passages(ajouterMois(h.T, 1)),
      ],
    ),
    // C33 : le nouveau titulaire paie une période neuve dès le jour de la reprise.
    ...heriteeDe(ctx, "s", "transmission", ns, { offre: "team" }, (h) => [
      passage(h.T),
      { jour: h.T, quoi: "transmettre" },
      ...passages(ajouterMois(h.T, 1), ajouterMois(h.T, 2)),
    ]),
    // C68 et T14 : la plateforme lit le jour dans son fuseau, la session dans un autre ; le TÉMOIN
    // rejoue le même cas avec la session au fuseau de la plateforme.
    ...(
      [
        ["fuseau-decale", "Pacific/Pago_Pago"],
        ["fuseau-decale-temoin", "Pacific/Kiritimati"],
      ] as const
    ).flatMap(([variante, fuseauDeSession]) =>
      heriteeDe(
        ctx,
        "s",
        variante,
        ctx.plein ? [0, 10, 14, 27] : [0, 14],
        {
          offre: "team",
          cabinets: true,
          fuseau: "Pacific/Kiritimati",
          fuseauDeSession,
        },
        (h) => {
          if (h.ancre < PREMIER_ACCES_DE_COMPTABILITE)
            throw new NonJouable(`la base refuse une comptabilité datée du ${h.ancre}`);
          return [
            passage(h.T),
            { jour: h.T, quoi: "cabinet_arrive", offre: "solo" },
            ...passages(
              ajouterMois(h.ancre, 1),
              ajouterMois(h.ancre, 2),
              ...premiersDuMois(h.T, ajouterMois(h.T, 3)),
            ),
          ];
        },
      ),
    ),
  ];
}

// ------------------------- (t) les règles par défaut croisées avec les autres dimensions du balayage

/**
 * Chaque règle de la famille s rejouée contre une autre dimension : l'annuel, le payeur hybride
 * (titulaire ET comptabilité), un autre fuseau pour CHAQUE geste (montée, descente, résiliation,
 * place) et non plus la seule arrivée du cabinet. Mêmes DÉCISIONS PROPOSÉES AU CEO que la famille s.
 */
/** Les gestes d'une licence à comptabilité, communs aux familles qui croisent la règle avec le cabinet. */
const dateOk = (h: Heritee): void => {
  if (h.ancre < PREMIER_ACCES_DE_COMPTABILITE)
    throw new NonJouable(`la base refuse une comptabilité datée du ${h.ancre}`);
};
const hybride = (offre: string) =>
  ({ offre, cabinets: true, delai: DELAI_LARGE, dansLaPremierePeriode: true }) as const;
const suite = (h: Heritee): Etape[] =>
  passages(ajouterMois(h.T, 1), ajouterMois(h.T, 2), ...premiersDuMois(h.T, ajouterMois(h.T, 3)));
const enPlace = (h: Heritee): Etape => ({
  jour: h.ancre,
  quoi: "cabinet_en_place",
  offre: "solo",
});

function familleT(ctx: Contexte): Cas[] {
  const ns = ctx.plein ? [0, 1, 14, 15, 29, 30] : [0, 15];
  const sensDuFuseau: Array<[string, string, string]> = [
    // La plateforme est au plus tard (Kiritimati, UTC+14), la session au plus tôt (UTC-11).
    ["session-en-retard", "Pacific/Kiritimati", "Pacific/Pago_Pago"],
    // L'inverse : la session est un à deux jours AVANT le jour de la plateforme.
    ["session-en-avance", "Pacific/Pago_Pago", "Pacific/Kiritimati"],
  ];
  return [
    // C68 et T14 : TOUS les gestes du client lisent un autre fuseau : devis et montée payée,
    // descente et son annulation, place, résiliation et son annulation, puis le robot au jour dit.
    // Le TÉMOIN rejoue les mêmes gestes avec la session au fuseau de la plateforme : un verdict
    // différent entre le cas décalé et son témoin ne peut venir que du fuseau (voir le test de
    // les-invariants-de-facturation.test.ts).
    ...sensDuFuseau.flatMap(([sens, plateforme, session]) =>
      [
        [`fuseau-gestes-${sens}`, session],
        [`fuseau-gestes-temoin-${sens}`, plateforme],
      ].flatMap(([variante, fuseauDeSession]) =>
        heriteeDe(
          ctx,
          "t",
          variante!,
          ctx.plein ? [0, 10, 14, 27] : [0, 14],
          {
            offre: "team",
            delai: DELAI_LARGE,
            dansLaPremierePeriode: true,
            fuseau: plateforme,
            fuseauDeSession: fuseauDeSession!,
          },
          (h) => [
            passage(h.T),
            { jour: h.T, quoi: "monter", offre: "premium" },
            { jour: h.T, quoi: "descendre", offre: "team" },
            { jour: h.T, quoi: "annuler_la_descente" },
            { jour: h.T, quoi: "place" },
            { jour: h.T, quoi: "resilier" },
            { jour: h.T, quoi: "annuler_la_resiliation" },
            ...passages(ajouterMois(h.T, 1), ajouterMois(h.T, 2)),
          ],
        ),
      ),
    ),
    // C36 croisé avec l'annuel : le périmètre PME coupé refuse la montée sur l'année payée.
    ...heriteeDe(
      ctx,
      "t",
      "perimetre-pme-coupe-annuel",
      ns,
      { offre: "solo", delai: DELAI_LARGE, dansLaPremierePeriode: true },
      (h) => [
        passage(h.T),
        { jour: h.T, quoi: "annuel" },
        { jour: h.T, quoi: "perimetre_coupe", perimetre: "pme" },
        { jour: h.T, quoi: "monter", offre: "team" },
        ...passages(ajouterMois(h.T, 1), ajouterMois(h.T, 2)),
      ],
    ),
    // T17bis croisé avec le payeur hybride : le périmètre cabinet coupé, la PME continue de payer.
    ...heriteeDe(ctx, "t", "perimetre-cabinets-coupe-hybride", ns, hybride("team"), (h) => {
      dateOk(h);
      return [
        enPlace(h),
        passage(h.T),
        { jour: h.T, quoi: "perimetre_coupe", perimetre: "cabinets" },
        ...suite(h),
      ];
    }),
    // C57 et C58 croisés avec l'annuel : le paiement en double d'une année payée, rendu par la tour.
    ...heriteeDe(
      ctx,
      "t",
      "solde-annuel",
      ns,
      { offre: "solo", delai: DELAI_LARGE, dansLaPremierePeriode: true },
      (h) => [
        passage(h.T),
        { jour: h.T, quoi: "annuel" },
        { jour: h.T, quoi: "paiement_en_double" },
        { jour: h.T, quoi: "solde_rembourse" },
        ...passages(ajouterMois(h.T, 1)),
      ],
    ),
    // C24 et D3 croisés avec la comptabilité : la part du cabinet est plafonnée au prix du total.
    ...heriteeDe(ctx, "t", "societes-avec-comptabilite", ns, hybride("premium"), (h) => {
      dateOk(h);
      return [
        enPlace(h),
        passage(h.T),
        ...Array.from({ length: 3 }, (): Etape => ({ jour: h.T, quoi: "societe" })),
        ...suite(h),
      ];
    }),
    // C33 croisé avec la comptabilité : la reprise du titulaire ne touche pas au relevé.
    ...heriteeDe(ctx, "t", "transmission-avec-comptabilite", ns, hybride("team"), (h) => {
      dateOk(h);
      return [enPlace(h), passage(h.T), { jour: h.T, quoi: "transmettre" }, ...suite(h)];
    }),
    // C51 : un relevé impayé, quand la PME paie aussi sa part (payeur hybride).
    ...heriteeDe(ctx, "t", "releve-impaye-hybride", ns, hybride("team"), (h) => {
      dateOk(h);
      const premiers = premiersDuMois(h.T, ajouterMois(h.T, 3));
      return [
        enPlace(h),
        passage(h.T),
        ...passages(ajouterMois(h.T, 1), ajouterMois(h.T, 2)),
        ...(premiers[0] ? [passage(premiers[0], false)] : []),
        ...passages(...premiers.slice(1)),
      ];
    }),
    // T15 : un relevé manqué (le robot saute un mois), quand la PME paie aussi sa part.
    ...heriteeDe(ctx, "t", "releve-manque-hybride", ns, hybride("team"), (h) => {
      dateOk(h);
      return [
        enPlace(h),
        passage(h.T),
        ...passages(ajouterMois(h.T, 1), ajouterMois(h.T, 2)),
        ...passages(...premiersDuMois(h.T, ajouterMois(h.T, 3)).filter((_, k) => k !== 1)),
      ];
    }),
    // C52 : le même relevé payé deux fois, quand la PME paie aussi sa part.
    ...heriteeDe(ctx, "t", "releve-paye-deux-fois-hybride", ns, hybride("team"), (h) => {
      dateOk(h);
      const premiers = premiersDuMois(h.T, ajouterMois(h.T, 3));
      return [
        enPlace(h),
        passage(h.T),
        ...passages(ajouterMois(h.T, 1), ajouterMois(h.T, 2), ...premiers),
        ...(premiers[0] ? [{ jour: premiers[0], quoi: "releve_repaye" } satisfies Etape] : []),
      ];
    }),
    // C22 et T21 croisés avec la comptabilité : la descente sans période payée, un cabinet en place.
    ...heriteeDe(
      ctx,
      "t",
      "descente-sans-periode-hybride",
      ctx.plein ? [32, 34, 38] : [34],
      { offre: "team", cabinets: true },
      (h) => {
        dateOk(h);
        return [
          enPlace(h),
          passage(h.T, false),
          { jour: h.T, quoi: "descendre", offre: "basic" },
          ...passages(ajouterJours(h.T, 1), ajouterMois(h.ancre, 2)),
        ];
      },
    ),
    // C54 et D4 croisés : la comptabilité arrivée pendant l'essai change de part avant sa fin.
    ...cabinetPendantLEssai(ctx, "t", "cabinet-essai-puis-hausse", [
      (T) => ({ jour: T, quoi: "cabinet_change", offre: "team" }),
    ]),
    // C21 croisé avec la place : la descente est refusée si une place payante est occupée.
    ...heriteeDe(
      ctx,
      "t",
      "descente-refusee-place",
      ns,
      { offre: "team", delai: DELAI_LARGE, dansLaPremierePeriode: true },
      (h) => [
        passage(h.T),
        { jour: h.T, quoi: "place" },
        { jour: h.T, quoi: "descendre", offre: "solo" },
        ...passages(ajouterMois(h.T, 1)),
      ],
    ),
  ];
}

// ---------------------------------------------- (u) une société archivée libère sa place (SOC-05)

/**
 * Décision du CEO (SOC-05) : une société archivée ne compte plus dans le prix ni dans les places ;
 * elle sort du prix à la PROCHAINE période, jamais d'une période déjà facturée. Les cas jouent la
 * règle par la porte d'archivage de la plateforme (`plateforme_organisation_archiver`) et jugent,
 * période par période, ce que la référence attend : une société archivée avant le début d'une
 * période n'y est pas comptée ; archivée pendant une période déjà facturée, le facturé ne change
 * pas ; rétablie (par la porte de rétablissement de la plateforme), elle recompte. Les gestes sont
 * datés d'aujourd'hui, le robot passe aux jours littéraux : une société rétablie APRÈS un
 * renouvellement qui l'excluait se joue en plaçant le passage du renouvellement, puis le geste,
 * puis le passage du lendemain, qui lit le compte vivant (D3 : une société payante de plus est
 * une montée).
 */
function familleU(ctx: Contexte): Cas[] {
  const ns = ctx.plein ? [0, 1, 14, 15, 29, 30] : [0, 15];
  const premium = { offre: "premium", delai: DELAI_LARGE, dansLaPremierePeriode: true } as const;
  const D3 = { incertain: "D3-places-en-plus" };
  const societe = (h: Heritee): Etape => ({ jour: h.T, quoi: "societe" });
  const archivee = (h: Heritee): Etape => ({ jour: h.T, quoi: "societe_archivee" });
  const retablie = (h: Heritee): Etape => ({ jour: h.T, quoi: "societe_retablie" });
  return [
    // Archivée pendant la période que sa montée vient de facturer : le facturé ne change pas, le
    // renouvellement ne la compte plus (premium inclut deux sociétés : la troisième est payante).
    ...heriteeDe(
      ctx,
      "u",
      "archivee-pendant-la-periode-facturee",
      ns,
      premium,
      (h) => [
        passage(h.T),
        societe(h),
        societe(h),
        archivee(h),
        ...passages(ajouterMois(h.T, 1), ajouterMois(h.T, 2)),
      ],
      D3,
    ),
    // Deux sociétés payantes, deux archivées : le renouvellement ne porte plus aucun supplément.
    ...heriteeDe(
      ctx,
      "u",
      "toutes-les-payantes-archivees",
      ns,
      premium,
      (h) => [
        passage(h.T),
        societe(h),
        societe(h),
        societe(h),
        archivee(h),
        archivee(h),
        ...passages(ajouterMois(h.T, 1), ajouterMois(h.T, 2)),
      ],
      D3,
    ),
    // Archivée avant toute société payante : rien à facturer de plus, rien à retirer.
    ...heriteeDe(
      ctx,
      "u",
      "archivee-dans-l-inclus",
      ns,
      premium,
      (h) => [passage(h.T), societe(h), archivee(h), ...passages(ajouterMois(h.T, 1))],
      D3,
    ),
    // Rétablie dans la période : la période facturée la compte déjà, elle ne relance rien.
    ...heriteeDe(
      ctx,
      "u",
      "retablie-dans-la-periode",
      ns,
      premium,
      (h) => [
        passage(h.T),
        societe(h),
        societe(h),
        archivee(h),
        retablie(h),
        ...passages(ajouterMois(h.T, 1), ajouterMois(h.T, 2)),
      ],
      D3,
    ),
    // Cas 2 : rétablie APRÈS le renouvellement qui l'excluait. La période neuve a figé un compte sans
    // elle : la société payante de retour est une montée (D3), le lendemain du renouvellement.
    ...heriteeDe(
      ctx,
      "u",
      "retablie-apres-le-renouvellement",
      ns,
      premium,
      (h) => {
        // Les deux sociétés payantes relancent la période à T : sa frontière est T + 1 mois.
        const frontiere = ajouterMois(h.T, 1);
        const lendemain = ajouterJours(frontiere, 1);
        return [
          passage(h.T),
          societe(h),
          societe(h),
          archivee(h),
          ...passages(frontiere),
          { jour: lendemain, quoi: "societe_retablie" },
          ...passages(lendemain, ajouterMois(frontiere, 1)),
        ];
      },
      D3,
    ),
    // Cas 2, société incluse : la société rétablie après le renouvellement tient dans les sociétés
    // incluses de l'offre, aucune montée ; le renouvellement suivant la compte.
    ...heriteeDe(
      ctx,
      "u",
      "retablie-apres-le-renouvellement-dans-l-inclus",
      ns,
      premium,
      (h) => {
        const frontiere = ajouterMois(h.ancre, 1);
        const lendemain = ajouterJours(frontiere, 1);
        return [
          passage(h.T),
          societe(h),
          archivee(h),
          ...passages(frontiere),
          { jour: lendemain, quoi: "societe_retablie" },
          ...passages(lendemain, ajouterMois(frontiere, 1)),
        ];
      },
      D3,
    ),
    // Cas 1, variante : la place libérée est reprise, puis la société revient. La capacité payée ne
    // suffit plus : ce n'est pas « la période suivante », c'est une montée (D3).
    ...heriteeDe(
      ctx,
      "u",
      "retablie-apres-la-reprise-de-sa-place",
      ns,
      premium,
      (h) => [
        passage(h.T),
        societe(h),
        societe(h),
        archivee(h),
        societe(h),
        retablie(h),
        ...passages(ajouterMois(h.T, 1), ajouterMois(h.T, 2)),
      ],
      D3,
    ),
    // Cas 3 : rétablie tout de suite, dans l'inclus, sans rien entre-temps : aucune facture.
    ...heriteeDe(
      ctx,
      "u",
      "retablie-aussitot-dans-l-inclus",
      ns,
      premium,
      (h) => [passage(h.T), societe(h), archivee(h), retablie(h), ...passages(ajouterMois(h.T, 1))],
      D3,
    ),
    // La place libérée est reprise par une société qui arrive : la capacité payée suffit, aucune montée.
    ...heriteeDe(
      ctx,
      "u",
      "la-place-liberee-est-reprise",
      ns,
      premium,
      (h) => [
        passage(h.T),
        societe(h),
        societe(h),
        archivee(h),
        societe(h),
        ...passages(ajouterMois(h.T, 1), ajouterMois(h.T, 2)),
      ],
      D3,
    ),
    // Croisé avec la comptabilité : la part du cabinet se plafonne au prix, qui baisse au renouvellement.
    ...heriteeDe(
      ctx,
      "u",
      "archivee-avec-comptabilite",
      ns,
      hybride("premium"),
      (h) => {
        dateOk(h);
        return [enPlace(h), passage(h.T), societe(h), societe(h), archivee(h), ...suite(h)];
      },
      D3,
    ),
  ];
}

export function construireLesCas(ctx: Contexte): Cas[] {
  return [
    ...familleA(ctx),
    ...familleB(ctx),
    ...familleC(ctx),
    ...familleD(ctx),
    ...familleE(ctx),
    ...familleF(ctx),
    ...familleG(ctx),
    ...familleH(ctx),
    ...familleI(ctx),
    ...familleJ(ctx),
    ...familleK(ctx),
    ...familleL(),
    ...familleM(ctx),
    ...familleN(),
    ...familleO(ctx),
    ...familleP(ctx),
    ...familleQ(),
    ...familleR(),
    ...familleS(ctx),
    ...familleT(ctx),
    ...familleU(ctx),
  ].filter((c) => ctx.plein || c.rapide);
}
