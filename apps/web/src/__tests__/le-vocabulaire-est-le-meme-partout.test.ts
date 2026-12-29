/**
 * Recette v29 (UX-07) — audit lexical COMPLET : « un seul mot par chose ; aucun jargon technique côté
 * utilisateur », dans les trois langues, sur TOUT le dictionnaire (pme., cab., tour., refus., …), pas sur un
 * préfixe. Le test de la PME (`vocabulaire-de-la-pme.test.ts`) reste : celui-ci le prolonge.
 *
 * Le glossaire ci-dessous dit, par notion, le mot de chaque langue et ce qui est interdit à sa place. Une
 * variable `{cabinet}` porte un nom propre : elle n'est pas le mot, on la retire avant de lire.
 *
 *   - la structure qui tient la comptabilité : « comptabilité » / « accounting team » / « محاسبة » — jamais
 *     « cabinet », « firm », « accounting practice » (côté PME, en arabe, jamais « المكتب » : voir
 *     `vocabulaire-de-la-pme.test.ts`) ;
 *   - la société cliente : « société » / « company » — jamais « entreprise », « my/your business » ;
 *   - le client : en arabe « حريف », jamais « عميل » ;
 *   - le mandat : « mandat » / « mandate » — jamais « engagement », « assignment », « appointed » à sa place
 *     (l'« engagement annuel » d'un abonnement est une autre chose, il n'est pas touché : on ne juge que les
 *     clés dont le français dit « mandat ») ;
 *   - le jargon technique d'ingénierie (tenant, RLS, JWT…) : nulle part.
 *
 * Mot technique toléré, parce qu'il NOMME l'objet d'un écran de spécialiste et non une panne : « API »
 * (l'intégration s'appelle ainsi). Les mots de fabrication (« socle », « pack », « corpus », « jeton ») sont
 * tenus à part, avec leurs exceptions : `packages/socle/src/__tests__/les-mots-de-fabrication.test.ts`.
 *
 * Reste ouvert, dit (un `it.todo`, visible à chaque exécution, et deux épreuves d'inventaire qui plafonnent la dérive) : côté PME l'arabe est déjà tenu par
 * `vocabulaire-de-la-pme.test.ts`, mais la tour et l'adresse disent encore « مكتب محاسبة » ; et l'arabe de « mandat » porte trois mots (التكليف, الوكالة, التفويض) — choix du mot et accords à
 * faire valider par un relecteur arabe.
 */
import { MESSAGES } from "@malica/socle/messages";
import { describe, expect, it } from "vitest";

type L = "fr" | "en" | "ar";
const LANGUES: readonly L[] = ["fr", "en", "ar"];

const SANS_VARIABLES = (s: string) => s.replace(/\{[^}]*\}/g, "");
const dict = (l: L) => MESSAGES[l] as Record<string, string>;
/** Un mot entier, lettres de toute écriture comprises (le `\b` de JavaScript ne voit pas l'arabe). */
const mot = (alternatives: string, flags = "iu") =>
  new RegExp(`(?<![\\p{L}\\p{N}_])(?:${alternatives})(?![\\p{L}\\p{N}_])`, flags);

interface Regle {
  notion: string;
  langue: L;
  interdit: RegExp;
}

const REGLES: readonly Regle[] = [
  { notion: "structure comptable", langue: "fr", interdit: mot("cabinets?") },
  {
    notion: "structure comptable",
    langue: "en",
    interdit: mot("firms?|cabinets?|(?:accounting|my|your|our)\\s+practices?"),
  },
  { notion: "société cliente", langue: "fr", interdit: mot("entreprises?") },
  { notion: "société cliente", langue: "en", interdit: mot("(?:my|your|our)\\s+business(?:es)?") },
  {
    notion: "client",
    langue: "ar",
    interdit: mot("\\p{L}{0,3}عميل\\p{L}*|\\p{L}{0,3}عملا[ءئ]\\p{L}*"),
  },
  {
    notion: "jargon d'ingénierie",
    langue: "fr",
    interdit: mot("tenants?|RLS|RPC|JWT|UUID|payloads?|endpoints?|webhooks?|NaN|undefined|null"),
  },
  {
    notion: "jargon d'ingénierie",
    langue: "en",
    interdit: mot("tenants?|RLS|RPC|JWT|UUID|payloads?|endpoints?|webhooks?|NaN|undefined|null"),
  },
  {
    notion: "jargon d'ingénierie",
    langue: "ar",
    interdit: mot("(?:ال)?مستأجر|RLS|RPC|JWT|UUID|payload|endpoint|webhook|NaN|undefined|null"),
  },
];

/** Où le français parle de mandat, l'anglais ne parle ni d'engagement, ni d'assignment, ni de nomination. */
const MANDAT_FR = mot("mandat\\p{L}*");
const MANDAT_EN_INTERDIT = mot("engagements?|engaged|assignments?|appointed");

describe("le vocabulaire est le même partout (UX-07)", () => {
  it("les dictionnaires sont lus en entier, et les trois langues ont les mêmes clés", () => {
    for (const l of LANGUES) expect(Object.keys(dict(l)).length).toBeGreaterThan(5000);
    expect(Object.keys(dict("en")).sort()).toEqual(Object.keys(dict("fr")).sort());
    // L'arabe a des formes de nombre que le français n'a pas : `pluriel.test.ts` les exige, une par une.
    const sansFormesArabes = Object.keys(dict("ar")).filter(
      (k) => !/#(?:zero|two|few|many)$/.test(k),
    );
    expect(sansFormesArabes.sort()).toEqual(Object.keys(dict("fr")).sort());
  });

  it("les motifs du glossaire reconnaissent ce qu'ils interdisent (l'audit n'est pas muet)", () => {
    const exemples: Array<[string, L, string]> = [
      ["structure comptable", "fr", "Le cabinet répond."],
      ["structure comptable", "en", "Your accounting firm."],
      ["structure comptable", "en", "Create my accounting practice"],
      ["société cliente", "fr", "Votre entreprise."],
      ["société cliente", "en", "Your business is registered."],
      ["jargon d'ingénierie", "fr", "La frontière du tenant."],
      ["jargon d'ingénierie", "en", "Tenant isolation."],
      ["jargon d'ingénierie", "ar", "حدود المستأجر"],
    ];
    for (const [notion, langue, texte] of exemples) {
      const r = REGLES.find((x) => x.notion === notion && x.langue === langue)!;
      expect(r.interdit.test(texte), `${notion} / ${langue}`).toBe(true);
    }
    expect(MANDAT_EN_INTERDIT.test("The engagement ended.")).toBe(true);
    expect(MANDAT_EN_INTERDIT.test("The mandate ended.")).toBe(false);
    expect(MANDAT_FR.test("Comptabilité mandatée")).toBe(true);
  });

  for (const r of REGLES) {
    it(`${r.notion} — ${r.langue} : aucun mot interdit, dans aucune clé`, () => {
      const fautes = Object.entries(dict(r.langue))
        .filter(([, v]) => r.interdit.test(SANS_VARIABLES(v)))
        .map(([k]) => k);
      expect(fautes).toEqual([]);
    });
  }

  it("mandat — en : là où le français dit « mandat », l'anglais ne dit ni engagement, ni assignment, ni appointed", () => {
    const fautes = Object.keys(dict("fr"))
      .filter((k) => MANDAT_FR.test(SANS_VARIABLES(dict("fr")[k]!)))
      .filter((k) => MANDAT_EN_INTERDIT.test(SANS_VARIABLES(dict("en")[k]!)));
    expect(fautes).toEqual([]);
  });

  /*
   * Arabe : le CHOIX du mot revient à un relecteur arabe (décision déclarée, jamais prise ici). Ces deux épreuves
   * tiennent ce qui se tient sans lui : l'inventaire de ce qui reste dit autrement ne grossit pas. Ajouter une
   * clé qui dit « مكتب محاسبة » ou un quatrième mot pour « mandat » fait rougir : on le décide alors, on ne le subit pas.
   */
  it("structure comptable — ar hors PME : « مكتب محاسبة » reste confiné aux quatre clés de la tour déjà recensées", () => {
    const recensees = [
      "tour.abonnement.releve.aide",
      "tour.assistant.relecture.aide",
      "tour.facturation.cabinets.aide",
      "tour.factures.payeur.cabinet",
    ];
    const portent = Object.entries(dict("ar"))
      .filter(([, v]) => SANS_VARIABLES(v).includes("مكتب محاسبة"))
      .map(([k]) => k)
      .sort();
    expect(portent).toEqual(recensees);
    // côté PME, jamais : « المكتب » est tenu par vocabulaire-de-la-pme.test.ts, et cette locution n'y entre pas non plus
    expect(portent.filter((k) => k.startsWith("pme."))).toEqual([]);
  });

  it("mandat — ar : trois mots recensés (تكليف, وكالة, تفويض), et rien de plus dispersé qu'aujourd'hui", () => {
    // « وكال » : le singulier وكالة et le pluriel وكالات sont le même mot ; selon le nombre, la phrase dit l'un ou l'autre.
    const MOTS = ["تكليف", "وكال", "تفويض"] as const;
    const portent = Object.keys(dict("fr")).filter((k) =>
      MANDAT_FR.test(SANS_VARIABLES(dict("fr")[k]!)),
    );
    const parMot = Object.fromEntries(
      MOTS.map((m) => [
        m,
        portent.filter((k) => SANS_VARIABLES(dict("ar")[k]!).includes(m)).length,
      ]),
    );
    const sansAucun = portent.filter(
      (k) => !MOTS.some((m) => SANS_VARIABLES(dict("ar")[k]!).includes(m)),
    ).length;
    // plafonds = l'état relevé le 02/12/2026 ; en dessous, c'est une unification en marche (bienvenue), au-dessus une dérive
    // 44 depuis le 03/12/2026 : un refus nouveau (refus.abonnement.sans_mandat_accepte)
    // porte ce mot, sans en ajouter un quatrième.
    // 46 depuis le 03/12/2026 (D-01) : l'origine exacte du client se dit
    // (cab.cli.abo.mandatNonAccepte, cab.cli.abo.ligne.apresMandat), avec ce même mot.
    // 47 depuis le 03/12/2026 : la règle du comptable interne sous mandat externe se dit
    // avant l'invitation (pme.inviterCompta.interneSousMandat), avec ce même mot.
    expect(parMot["تكليف"]).toBeLessThanOrEqual(47);
    expect(parMot["وكال"]).toBeLessThanOrEqual(58);
    expect(parMot["تفويض"]).toBeLessThanOrEqual(7);
    expect(sansAucun).toBeLessThanOrEqual(20);
    expect(portent.length).toBeGreaterThanOrEqual(1);
  });

  it.todo(
    "mandat et structure comptable — ar : UN seul mot par notion — le choix (et les accords) à faire valider par un relecteur arabe avant de rien changer",
  );
});
