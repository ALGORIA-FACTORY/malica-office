/**
 * Le pluriel se choisit, il ne s'écrit pas entre parenthèses.
 *
 * Ces épreuves portent sur DEUX choses, et la seconde est la plus fragile :
 *
 *   1. le moteur choisit la bonne forme selon la langue et le nombre ;
 *   2. le dictionnaire porte réellement ces formes, dans les trois langues.
 *
 * La seconde se casse silencieusement : ajouter `clé#one` en français et
 * oublier l'arabe ne fait échouer aucun rendu — la chaîne de repli le masque.
 * Le test, lui, le voit, et il demande à chaque langue SES formes : deux en
 * français et en anglais, six en arabe.
 */
import { describe, expect, it } from "vitest";

import { LOCALES, MESSAGES, type Locale } from "@malica/socle/messages";

/** Le choix de forme du moteur, isolé de React. */
function forme(locale: Locale, n: number): string {
  return new Intl.PluralRules(locale).select(n);
}

/** Ce que `t()` rendrait : la variante, son repli, puis la clé nue. */
function rendu(locale: Locale, cle: string, n: number): string {
  const dict = MESSAGES[locale] as Record<string, string>;
  for (const suffixe of [forme(locale, n), "other"]) {
    const v = dict[`${cle}#${suffixe}`];
    if (v !== undefined) return v.replaceAll("{count}", String(n));
  }
  return (dict[cle] ?? cle).replaceAll("{count}", String(n));
}

/** Toutes les clés qui déclarent une forme de pluriel. */
const CLES_PLURIELLES = [
  ...new Set(
    Object.keys(MESSAGES.fr)
      .filter((k) => k.includes("#"))
      .map((k) => k.slice(0, k.indexOf("#"))),
  ),
];

describe("le moteur choisit la forme selon la langue", () => {
  it("le français distingue un et plusieurs", () => {
    expect(rendu("fr", "pme.doc.compte", 1)).toBe("1 pièce");
    expect(rendu("fr", "pme.doc.compte", 4)).toBe("4 pièces");
  });

  it("zéro se dit au singulier en français, au pluriel en anglais", () => {
    // « 0 pièce » et « 0 items » : ce n'est pas une inconséquence, c'est la
    // règle de chaque langue, et c'est exactement ce qu'Intl encode.
    expect(rendu("fr", "pme.doc.compte", 0)).toBe("0 pièce");
    expect(rendu("en", "pme.doc.compte", 0)).toBe("0 items");
  });

  it("l'anglais distingue un et plusieurs", () => {
    expect(rendu("en", "pme.doc.compte", 1)).toBe("1 item");
    expect(rendu("en", "pme.doc.compte", 7)).toBe("7 items");
  });

  it("l'arabe distingue un, deux, quelques-uns, beaucoup et la centaine", () => {
    const attendu: [number, string][] = [
      [0, "0 وثيقة"],
      [1, "وثيقة واحدة"],
      [2, "وثيقتان"],
      [3, "3 وثائق"],
      [10, "10 وثائق"],
      [11, "11 وثيقة"],
      [99, "99 وثيقة"],
      [100, "100 وثيقة"],
      [103, "103 وثائق"],
    ];
    for (const [n, texte] of attendu) expect(rendu("ar", "pme.doc.compte", n), `${n}`).toBe(texte);
  });

  it("un nom masculin prend l'accusatif de 11 à 99, et le perd à 100", () => {
    const attendu: [number, string][] = [
      [0, "0 سطر"],
      [1, "سطر واحد"],
      [2, "سطران"],
      [3, "3 أسطر"],
      [10, "10 أسطر"],
      [11, "11 سطرًا"],
      [99, "99 سطرًا"],
      [100, "100 سطر"],
    ];
    for (const [n, texte] of attendu)
      expect(rendu("ar", "cab.ecriture.lignes", n), `${n}`).toBe(texte);
  });

  it("le duel suit sa fonction : sujet, complément, et le verbe avec lui", () => {
    expect(rendu("ar", "pme.capture.lire.q", 2)).toBe("أقرأ وثيقتين…");
    expect(rendu("ar", "pme.home.voix.attendent", 2)).toBe("فاتورتان تنتظران ردّك.");
  });

  it("zéro a sa phrase là où « il en reste 0 » ne se dit pas", () => {
    expect(rendu("ar", "pme.capture.fin.reste", 0)).toBe("لم تبقَ لك أي قراءة هذا الشهر.");
    expect(rendu("ar", "pme.capture.fin.reste", 5)).toBe("بقيت لك 5 قراءات هذا الشهر.");
  });
});

/**
 * Les formes qu'un nombre affiché appelle dans cette langue. Calculées, jamais
 * récitées : « many » existe aussi en français, mais seulement à partir du
 * million, qu'aucun compte d'écran n'atteint.
 */
const COMPTES_AFFICHES = Array.from({ length: 10_000 }, (_, n) => n);
const FORMES: Record<Locale, readonly string[]> = Object.fromEntries(
  LOCALES.map((locale) => {
    const regles = new Intl.PluralRules(locale);
    return [locale, [...new Set(COMPTES_AFFICHES.map((n) => regles.select(n)))].sort()];
  }),
) as Record<Locale, string[]>;
/** Une forme qui a le droit de manquer : « 0 وثيقة » est la forme générale. */
const FACULTATIVES: Partial<Record<Locale, readonly string[]>> = { ar: ["zero"] };

const variables = (texte: string) => new Set(texte.match(/\{\w+\}/g) ?? []);

describe("le dictionnaire porte ses formes dans les trois langues", () => {
  it("déclare au moins une clé plurielle", () => {
    expect(CLES_PLURIELLES.length).toBeGreaterThan(0);
  });

  it("les formes de chaque langue sont celles d'Intl.PluralRules", () => {
    expect(FORMES.fr).toEqual(["one", "other"]);
    expect(FORMES.en).toEqual(["one", "other"]);
    expect(FORMES.ar).toEqual(["few", "many", "one", "other", "two", "zero"]);
  });

  it.each(LOCALES)("« %s » porte toutes ses formes, et aucune autre", (locale) => {
    const dict = MESSAGES[locale] as Record<string, string>;
    const permises = new Set(
      CLES_PLURIELLES.flatMap((c) => FORMES[locale].map((f) => `${c}#${f}`)),
    );
    const exigees = [...permises].filter(
      (k) => !FACULTATIVES[locale]?.some((f) => k.endsWith(`#${f}`)),
    );
    expect(exigees.filter((k) => !dict[k])).toEqual([]);
    expect(Object.keys(dict).filter((k) => k.includes("#") && !permises.has(k))).toEqual([]);
  });

  it("aucune forme arabe ne perd une variable, hors le nombre qu'elle écrit en lettres", () => {
    // Le nombre sous son nom d'écran, quand il arrive déjà mis en forme.
    const NOMBRES = new Set(["{count}", "{n}", "{actives}"]);
    /** Le nombre n'est pas le compte : « 3 sur 12 » le garde dans toutes ses formes. */
    const N_EST_PAS_LE_COMPTE = new Set(["cab.ind.prouvees.ctx"]);
    /** La phrase au singulier nomme la pièce au lieu de la compter. */
    const EN_PLUS: Record<string, string> = { "pme.coffre.mis.quoi#one": "{piece}" };
    const dict = MESSAGES.ar as Record<string, string>;
    const fautes: string[] = [];
    for (const cle of CLES_PLURIELLES) {
      const general = variables(dict[`${cle}#other`]!);
      for (const forme of FORMES.ar) {
        const nom = `${cle}#${forme}`;
        const texte = dict[nom];
        if (texte === undefined) continue;
        const ici = variables(texte);
        for (const v of general) {
          const nombre = NOMBRES.has(v) && !(v === "{n}" && N_EST_PAS_LE_COMPTE.has(cle));
          if (!ici.has(v) && !(nombre && ["zero", "one", "two"].includes(forme)))
            fautes.push(`${nom} perd ${v}`);
        }
        for (const v of ici)
          if (!general.has(v) && EN_PLUS[nom] !== v) fautes.push(`${nom} invente ${v}`);
      }
    }
    expect(fautes).toEqual([]);
  });

  it("l'arabe accorde le nom : l'accusatif de 11 à 99 ne se lit ni avant, ni après", () => {
    const dict = MESSAGES.ar as Record<string, string>;
    const TANWIN_APRES_LE_NOMBRE = /\{(?:count|n|actives)\} \p{L}+ً/u;
    const fautes = CLES_PLURIELLES.flatMap((cle) =>
      ["few", "other"]
        .map((forme) => `${cle}#${forme}`)
        .filter((k) => TANWIN_APRES_LE_NOMBRE.test(dict[k]!)),
    );
    expect(fautes).toEqual([]);
  });

  it.each(LOCALES)("« %s » ne laisse aucun pluriel entre parenthèses", (locale) => {
    const fautives = Object.entries(MESSAGES[locale])
      .filter(([, v]) => /\((e|es|s|ies)\)/.test(v))
      .map(([k]) => k);
    expect(fautives).toEqual([]);
  });

  it("chaque clé plurielle a bien ses deux formes, et elles diffèrent", () => {
    const dict = MESSAGES.fr as Record<string, string>;
    for (const cle of CLES_PLURIELLES) {
      expect(dict[`${cle}#one`], `${cle}#one`).toBeDefined();
      expect(dict[`${cle}#other`], `${cle}#other`).toBeDefined();
      // Deux formes identiques trahissent un accord oublié — sauf quand la
      // langue ne varie pas, ce que l'anglais fait légitimement.
      expect(dict[`${cle}#one`]).not.toBe(dict[`${cle}#other`]);
    }
  });

  it("la clé nue existe encore : c'est le dernier repli", () => {
    const dict = MESSAGES.fr as Record<string, string>;
    for (const cle of CLES_PLURIELLES) {
      expect(dict[cle], cle).toBeDefined();
    }
  });
});

/** Une phrase, telle que l'écran la rend. */
function phrase(locale: Locale, cle: string, count: number, vars: Record<string, string> = {}) {
  return Object.entries(vars).reduce(
    (texte, [nom, valeur]) => texte.replaceAll(`{${nom}}`, valeur),
    rendu(locale, cle, count),
  );
}

describe("un seul élément se dit au singulier", () => {
  it.each<[string, number, string, string, Record<string, string>?]>([
    ["cab.notif.infos.voir", 1, "Voir l’information", "Show the update"],
    ["cab.notif.infos.voir", 3, "Voir les 3 informations", "Show 3 updates"],
    [
      "cab.echeances.voirSuite",
      1,
      "Voir l’échéance suivante, le 28/01/2027",
      "See the next deadline, on 28/01/2027",
      { date: "28/01/2027" },
    ],
    [
      "pme.echeances.voice.next",
      1,
      "Prochaine : TVA, demain.",
      "Next: TVA, tomorrow.",
      { label: "TVA" },
    ],
    [
      "pme.echeances.voice.next",
      2,
      "Prochaine : TVA, dans 2 jours.",
      "Next: TVA, in 2 days.",
      { label: "TVA" },
    ],
    [
      "pme.echeances.voice.next.aujourdhui",
      0,
      "Prochaine : TVA, aujourd’hui.",
      "Next: TVA, today.",
      { label: "TVA" },
    ],
    ["pme.bloc.pieces.plus", 1, "… et une autre", "… and 1 more"],
    ["cab.prop.masse.equilibre", 1, "Équilibre — 1 retenue", "Balance — 1 selected"],
    [
      "pme.home.abo.utilisateurs",
      1,
      "1 / 1 utilisateur",
      "1 / 1 user",
      { occupes: "1", inclus: "1" },
    ],
    [
      "pme.home.abo.utilisateurs",
      3,
      "1 / 3 utilisateurs",
      "1 / 3 users",
      { occupes: "1", inclus: "3" },
    ],
    ["cab.cli.abo.inclus", 0, "+0 place · 70 lectures", "+0 seats · 70 reads", { lectures: "70" }],
    ["cab.cli.abo.inclus", 1, "+1 place · 70 lectures", "+1 seat · 70 reads", { lectures: "70" }],
    ["pme.dossier.avancement", 1, "0 / 1 prise en charge", "0 / 1 taken in charge", { fait: "0" }],
    ["cab.ind.prouvees.ctx", 1, "1 sur 1 pièce jugée", "1 of 1 document judged", { n: "1" }],
    ["cab.biblio.carte.trou", 1, "Trou · 1 mois", "1-month gap"],
  ])("%s, %i", (cle, n, fr, en, vars) => {
    expect(phrase("fr", cle, n, vars)).toBe(fr);
    expect(phrase("en", cle, n, vars)).toBe(en);
  });

  /** Les variables qui portent un compte : devant un nom, il s'accorde. */
  const COMPTES =
    "apres|chiffres|count|days|delai|droit|duree|ecart|gratuites|inclus|jours|lectures|limite|max|min|minutes|mois|mots|n|offerts|pages|payes|places|sieges|societes|suite|total";
  /** Un compte, un mot éventuel, puis un nom qui se lit au pluriel. */
  const COMPTE_PUIS_PLURIEL = new RegExp(
    `\\{(?:${COMPTES})\\}\\s+(?:\\p{L}+\\s+)?(?!(?:sous|vous|dans|plus|is|has|was|this|does)\\b)\\p{L}+[sx](?!\\p{L})`,
    "u",
  );

  /** Ce qui ne vaut jamais un (ni zéro en français), et pourquoi. */
  const JAMAIS_UN: Record<string, readonly string[]> = {
    "un mot invariable : « mois », « ms »": ["cab.biblio.carte.trou", "tour.duree.ms"],
    "une règle de longueur, toujours de plusieurs": [
      "auth.error.passwordTooShort",
      "auth.error.weakPassword",
      "auth.password.hint",
      "libelle.remarque.long",
      "refus.avoir.raison_trop_courte",
      "refus.precision.identifiant_trop_long",
      "refus.precision.libelle_trop_long",
      "refus.precision.nom_trop_long",
      "refus.telephone.longueur",
      "refus.telephone.longueur_plage",
    ],
    "un plafond ou un seuil livré, toujours de plusieurs": [
      "cab.biblio.imprimer.trop",
      "refus.bibliotheque.choix_volumineux",
      "refus.bibliotheque.dossier_volumineux",
      "refus.bibliotheque.mois_volumineux",
      "cab.biblio.imprimer.volume",
      "jugement.c.date_aberrante",
      "jugement.c.date_ancienne",
      "pme.aLire.plafond",
      "refus.facturation_auto.rattrapage_trop_long",
      "refus.piece.image_trop_grande",
      "tour.secours.pages",
      "tour.secours.payant",
      "tour.suivi.alerteApres",
    ],
    "une grille livrée : durées d'essai, lectures, mois payés, années du pack": [
      "arrivee.offre.essai",
      "arrivee.offre.note.essai",
      "arrivee.offre.pieces",
      "cab.immo.fromPack",
      "pme.home.abo.ligne",
      "pme.reglages.annuel.detail",
      "pme.reglages.annuel.enCours.sous",
      "pme.reglages.offres.lectures",
      "pme.reglages.recharges.acheterPalier",
      "pme.reglages.recharges.palier",
      "pme.reglages.recharges.retirer.laquelle",
      "tour.avantage.duree.jours",
      "tour.avantage.effet.lectures",
      "tour.avantage.effet.parMois",
      "tour.don.lectures.nombre",
      "tour.licences.ligne",
    ],
    "l'écran choisit une autre phrase quand il n'y en a qu'un": [
      "cab.logiciel.historique.fichiersZip",
      "cab.nature.lignes",
      "cab.nature.memeNature",
      "jugement.c.immo_illisibles",
      "pme.accompagne.recu.atteste.plusieurs",
      "pme.essai.bandeau",
      "pme.essai.bandeau.alerte",
      "pme.export.parSociete",
      "pme.home.ecart.suite",
      "pme.vue.lignes",
      "pme.vue.lignes.manquantes",
    ],
    "le devis d'un mois entamé se dit par ses dates": [
      "pme.reglages.offres.devis",
      "pme.reglages.offres.devis.timbre",
    ],
    "le compte part de deux : la société ou la place s'ajoute à une première": [
      "pme.inviter.cout.compris",
      "pme.societe.rejointInclus",
    ],
    "le mot qui suit n'est pas un nom au pluriel": [
      "cab.cli.import.corriger",
      "jugement.conversion.ecart",
      "pme.home.ecart.simple",
    ],
    "toujours douze mois": ["cab.ind.mois.total"],
    "une pièce lue porte toujours plusieurs mots, et plusieurs mentions": [
      "jugement.c.mentions_ok",
      "pme.lecture.releve",
    ],
  };
  const EXCUSEES = Object.values(JAMAIS_UN).flat();

  const sansSingulier = (locale: Locale) => {
    const dict = MESSAGES[locale] as Record<string, string>;
    return Object.entries(dict)
      .filter(
        ([cle, texte]) =>
          !cle.includes("#") && !(`${cle}#one` in dict) && COMPTE_PUIS_PLURIEL.test(texte),
      )
      .map(([cle]) => cle);
  };

  it.each(["fr", "en"] as const)(
    "« %s » : un compte devant un nom a sa forme au singulier",
    (locale) => {
      expect(sansSingulier(locale).filter((cle) => !EXCUSEES.includes(cle))).toEqual([]);
    },
  );

  it("chaque exception sert encore", () => {
    const vues = new Set([...sansSingulier("fr"), ...sansSingulier("en")]);
    expect(EXCUSEES.filter((cle) => !vues.has(cle))).toEqual([]);
  });

  it("l'écran passe son nombre sous le nom `count` à toute phrase qui s'accorde", () => {
    const sources = import.meta.glob<string>(["../../**/*.{ts,tsx}", "!../../**/*.test.{ts,tsx}"], {
      query: "?raw",
      import: "default",
      eager: true,
    });
    const fautes: string[] = [];
    for (const [fichier, texte] of Object.entries(sources))
      for (const [, cle, vars] of texte.matchAll(
        /\bt\(\s*"([^"]+)"(?:,\s*(\{[^;]*?\}\s*\)|[^,()]+\)))?/g,
      ))
        if (CLES_PLURIELLES.includes(cle!) && !/\bcount\b/.test(vars ?? ""))
          fautes.push(`${fichier} : ${cle}`);
    expect(fautes).toEqual([]);
  });
});
