// @vitest-environment node
/**
 * Le contraste AAA — l'exigence de la marque (UX-03, UX-22, UX-28 ; recette du 27 novembre 2026).
 *
 * « Contraste AAA » : 7:1 pour tout texte courant. La mesure du 27 novembre, sur la seule page Réglages,
 * donnait 5,30 et 5,78 en clair, 5,47 et 6,06 en sombre : AA tenu, AAA manqué. Le texte secondaire
 * (`--muted-foreground`), les quatre couleurs fonctionnelles employées EN TEXTE (Evergreen succès, Vermilion
 * erreur, Amber alerte, Azure en cours) et les encres de l'espace PME sont donc mesurés ici, dans chaque
 * palette que le produit porte — jamais sur une seule page :
 *
 *   clair, sombre           `styles.css` (:root, .dark) ;
 *   cabinet clair / sombre  `.cabinet-workspace` (clair même quand la page est sombre : il redéfinit ses jetons) ;
 *   PME clair / sombre      `[data-surface="pme"]` et sa variante `.dark`.
 *
 * Les jetons sont lus dans les feuilles de style, jamais recopiés : changer une valeur change la mesure.
 * Les couleurs de remplissage (fonds, filets, pastilles) ne sont pas du texte et ne sont pas mesurées ici :
 * les teintes de la marque (#3A8F54, #BF4424, #B58614, #2968A5) y restent. Le Marigold #D97757 est un accent
 * rare (< 1 %), jamais le seul porteur d'un texte de lecture : il est mesuré en non-texte (3:1) seulement.
 *
 * Ce que l'épreuve ne mesure PAS : les textes posés sur une image ou sur un fond calculé à l'exécution, et les
 * écrans non rendus. La mesure au navigateur (luminance WCAG sur le DOM) reste celle de la recette.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..");
const lire = (f: string) => readFileSync(join(SRC, f), "utf8");
const STYLES = lire("styles.css");
const PME = lire("styles-pme.css");
const CABINET = lire("styles-comptabilite.css");
const BUREAU = lire("styles-comptabilite-bureau.css");
const ARRIVEE = lire("styles-arrivee.css");

type Rgb = [number, number, number];

// ---- lecture des jetons -----------------------------------------------------------------------------

/** Les déclarations `--x: v` des blocs dont le sélecteur est exactement `selecteur`, dans l'ordre du fichier. */
function jetons(source: string, selecteur: string): Record<string, string> {
  const sortie: Record<string, string> = {};
  const motif = new RegExp(
    `^${selecteur.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([\\s\\S]*?)^\\}`,
    "gm",
  );
  for (const bloc of source.matchAll(motif))
    // Sans les commentaires : « --d2 : #6E6E76 n'y tenait que… » en est un, et se lirait comme un jeton.
    for (const d of (bloc[1] ?? "")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g))
      sortie[d[1]!] = d[2]!.trim();
  return sortie;
}

const lineaire = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/** Une couleur opaque en sRGB linéaire ; `null` si elle n'est pas lisible ici (transparente, calculée). */
function couleur(texte: string): Rgb | null {
  const t = texte.trim();
  let m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(t);
  if (m) {
    const h = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join("") : m[1]!;
    return [0, 2, 4].map((i) => lineaire(parseInt(h.slice(i, i + 2), 16) / 255)) as Rgb;
  }
  m = /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\)$/.exec(t);
  if (m) {
    const L = Number(m[1]);
    const C = Number(m[2]);
    const h = (Number(m[3]) * Math.PI) / 180;
    const a = C * Math.cos(h);
    const b = C * Math.sin(h);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const mm = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const clip = (x: number) => Math.min(1, Math.max(0, x));
    return [
      clip(4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s),
      clip(-1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s),
      clip(-0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s),
    ];
  }
  return null;
}

const luminance = (c: Rgb) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
function rapport(a: Rgb, b: Rgb): number {
  const [haut, bas] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (haut + 0.05) / (bas + 0.05);
}

/** Un jeton, ses `var(--autre)` suivis jusqu'à une couleur lisible. */
function valeur(portee: Record<string, string>, nom: string, profondeur = 0): Rgb | null {
  const brut = portee[nom];
  if (brut === undefined || profondeur > 8) return null;
  const renvoi = /^var\((--[\w-]+)\)$/.exec(brut);
  return renvoi ? valeur(portee, renvoi[1]!, profondeur + 1) : couleur(brut);
}

// ---- les palettes -----------------------------------------------------------------------------------

const racine = jetons(STYLES, ":root");
const sombre = { ...racine, ...jetons(STYLES, ".dark") };
const cabinet = jetons(CABINET, ".cabinet-workspace");
const pme = jetons(PME, '[data-surface="pme"]');
const pmeSombre = jetons(PME, '.dark [data-surface="pme"]');

interface Palette {
  nom: string;
  jetons: Record<string, string>;
  /** Les plans sur lesquels le texte se pose. */
  plans: string[];
  /** Les encres de lecture : AAA (7:1) sur chaque plan. */
  encres: string[];
}

const ETATS = ["destructive", "signal-ok", "signal-warn", "signal-stop", "signal-info"];
const ETATS_TEXTE = ["etat-ok", "etat-warn", "etat-stop", "etat-info"];
const PLANS = ["background", "card", "secondary", "muted"];

const PALETTES: Palette[] = [
  {
    nom: "clair",
    jetons: racine,
    plans: PLANS,
    encres: ["foreground", "muted-foreground", "text-2", ...ETATS, ...ETATS_TEXTE],
  },
  {
    nom: "sombre",
    jetons: sombre,
    plans: PLANS,
    encres: ["foreground", "muted-foreground", "text-2", ...ETATS, ...ETATS_TEXTE],
  },
  {
    nom: "cabinet (page claire)",
    jetons: { ...racine, ...cabinet },
    plans: PLANS,
    encres: ["foreground", "muted-foreground", "text-2", ...ETATS, ...ETATS_TEXTE],
  },
  {
    nom: "cabinet (page sombre : il garde ses plans clairs)",
    jetons: { ...sombre, ...cabinet },
    plans: PLANS,
    encres: ["foreground", "muted-foreground", "text-2", ...ETATS, ...ETATS_TEXTE],
  },
  {
    nom: "PME clair",
    jetons: { ...racine, ...pme },
    plans: ["bg", "d0", "d1", "d2", "prive"],
    encres: ["tx", "t2", "t3", "am", "ve", "az", "acc"],
  },
  {
    nom: "PME sombre",
    jetons: { ...sombre, ...pme, ...pmeSombre },
    plans: ["bg", "d0", "d1", "d2", "prive"],
    encres: ["tx", "t2", "t3", "am", "ve", "az", "acc"],
  },
];

describe("le texte tient 7:1 dans chaque palette du produit", () => {
  for (const p of PALETTES) {
    it(`${p.nom} : chaque encre de lecture sur chaque plan`, () => {
      const fautes: string[] = [];
      for (const encre of p.encres) {
        const e = valeur(p.jetons, `--${encre}`);
        for (const plan of p.plans) {
          const f = valeur(p.jetons, `--${plan}`);
          if (e === null || f === null) {
            fautes.push(`--${encre} sur --${plan} : jeton illisible`);
            continue;
          }
          const r = rapport(e, f);
          if (r < 7) fautes.push(`--${encre} sur --${plan} : ${r.toFixed(2)}:1`);
        }
      }
      expect(fautes).toEqual([]);
    });
  }

  it("le texte secondaire reste lisible au survol (plan accentué) : 7:1 aussi", () => {
    for (const p of PALETTES.slice(0, 4)) {
      const e = valeur(p.jetons, "--muted-foreground")!;
      const f = valeur(p.jetons, "--accent")!;
      expect(rapport(e, f), p.nom).toBeGreaterThanOrEqual(7);
    }
  });

  it("le Marigold, accent rare, tient 3:1 sur la page et la carte (non-texte, WCAG 1.4.11)", () => {
    for (const p of PALETTES) {
      const mg = valeur(p.jetons, p.jetons["--mg"] ? "--mg" : "--marigold");
      if (mg === null) continue;
      for (const plan of p.plans.filter((x) =>
        ["background", "card", "bg", "d0", "d1"].includes(x),
      )) {
        const f = valeur(p.jetons, `--${plan}`)!;
        expect(rapport(mg, f), `${p.nom} ${plan}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("le focus se voit : l'anneau tient 3:1 sur le fond (WCAG 1.4.11)", () => {
    for (const p of PALETTES) {
      const anneau = valeur(p.jetons, "--ring");
      const fond = valeur(p.jetons, p.jetons["--bg"] ? "--bg" : "--background");
      if (anneau === null || fond === null) continue;
      expect(rapport(anneau, fond), p.nom).toBeGreaterThanOrEqual(3);
    }
  });
});

// ---- les textes en transparence ---------------------------------------------------------------------

function fichiersTsx(dossier: string): string[] {
  return readdirSync(dossier).flatMap((nom) => {
    const chemin = join(dossier, nom);
    if (statSync(chemin).isDirectory()) return nom === "__tests__" ? [] : fichiersTsx(chemin);
    return /\.tsx$/.test(nom) && !/\.test\.tsx$/.test(nom) ? [chemin] : [];
  });
}

const encode = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
/** Le mélange que fait le navigateur : sur les valeurs codées, pas sur la lumière. */
function melange(texte: Rgb, fond: Rgb, alpha: number): Rgb {
  return texte.map((t, i) => lineaire(alpha * encode(t) + (1 - alpha) * encode(fond[i]!))) as Rgb;
}

describe("un texte en transparence sur un bloc d'encre tient 7:1", () => {
  const usages = fichiersTsx(SRC).flatMap((f) =>
    [...readFileSync(f, "utf8").matchAll(/text-background\/(\d+)/g)].map((m) => ({
      f: f.slice(SRC.length + 1),
      alpha: Number(m[1]) / 100,
    })),
  );
  it("`text-background/NN` : le bloc est `bg-foreground`, le texte est le fond à NN %", () => {
    expect(usages.length).toBeGreaterThan(0);
    const fautes: string[] = [];
    for (const u of usages) {
      for (const p of PALETTES.slice(0, 2)) {
        const texte = valeur(p.jetons, "--background")!;
        const bloc = valeur(p.jetons, "--foreground")!;
        const r = rapport(melange(texte, bloc, u.alpha), bloc);
        if (r < 7)
          fautes.push(`${u.f} text-background/${u.alpha * 100} (${p.nom}) : ${r.toFixed(2)}:1`);
      }
    }
    expect(fautes).toEqual([]);
  });
});

// ---- les encres sur leur propre fond teinté ---------------------------------------------------------

describe("une étiquette tient 7:1 : l'encre d'un état sur son fond sourd", () => {
  const cabinetSombre = {
    ...sombre,
    ...cabinet,
    ...jetons(CABINET, '.dark .cabinet-workspace[data-surface="comptabilite"]'),
  };
  const PME_COUPLES = [
    ["--acc", "--accs"],
    ["--am", "--am-d"],
    ["--az", "--az-d"],
    ["--me-tx", "--me"],
    ["--on-acc", "--acc"],
    ["--bg", "--am"],
  ] as const;
  const CABINET_COUPLES = [
    ["--cb-ok", "--cb-accs"],
    ["--cb-am", "--cb-ams"],
    ["--cb-az", "--cb-azs"],
    ["--cb-ko", "--cb-kos"],
    ["--cb-on", "--cb-acc"],
    ["--cb-acc", "--secondary"],
    ["--etat-warn", "--signal-soft"],
    ["--etat-info", "--secondary"],
    ["--signal-stop", "--secondary"],
    ["--background", "--signal-stop"],
    ["--background", "--foreground"],
  ] as const;
  const CAS = [
    ["PME clair", { ...racine, ...pme }, PME_COUPLES],
    ["PME sombre", { ...sombre, ...pme, ...pmeSombre }, PME_COUPLES],
    ["comptabilité claire", { ...racine, ...cabinet }, CABINET_COUPLES],
    ["comptabilité sombre", cabinetSombre, CABINET_COUPLES],
  ] as const;
  it.each(CAS)("%s", (_nom, portee, couples) => {
    const fautes = couples.flatMap(([encre, fond]) => {
      const [e, f] = [valeur(portee, encre), valeur(portee, fond)];
      if (e === null || f === null) return [`${encre} sur ${fond} : jeton illisible`];
      const r = rapport(e, f);
      return r < 7 ? [`${encre} sur ${fond} : ${r.toFixed(2)}:1`] : [];
    });
    expect(fautes).toEqual([]);
  });

  it("les pastilles de la tour : l'encre sur sa teinte à 8 %, posée sur la carte", () => {
    const table = /export const PASTILLE = \{([\s\S]*?)\} as const/.exec(
      lire("components/malica/tour/ui.tsx"),
    )![1]!;
    const pastilles = [
      ...table.matchAll(
        /text-(etat-\w+) bg-\[color-mix\(in_srgb,var\(--(etat-\w+)\)_(\d+)%,var\(--card\)\)\]/g,
      ),
    ];
    expect(pastilles.length).toBe(4);
    for (const portee of [racine, sombre])
      for (const [, encre, teinte, part] of pastilles) {
        const fond = melange(
          valeur(portee, `--${teinte}`)!,
          valeur(portee, "--card")!,
          Number(part) / 100,
        );
        expect(rapport(valeur(portee, `--${encre}`)!, fond), encre).toBeGreaterThanOrEqual(7);
      }
  });

  it("la coche d'un rang fait est une icône : 3:1 sur son aplat (WCAG 1.4.11)", () => {
    expect(BUREAU).toMatch(/border-color: #3a8f54;\s*background: #3a8f54;/);
    expect(rapport([1, 1, 1], couleur("#3a8f54")!)).toBeGreaterThanOrEqual(3);
  });
});

describe("le Marigold n'écrit aucun texte, et aucune classe de couleur n'est inventée", () => {
  it("les feuilles de style n'écrivent rien en `var(--mg)`", () => {
    for (const source of [PME, CABINET, BUREAU, ARRIVEE])
      expect(source.match(/(?<![\w-])color:\s*var\(--(?:mg|marigold)\)/g)).toBeNull();
  });
  it("les composants", () => {
    const fautes = fichiersTsx(SRC).flatMap((f) =>
      [
        ...readFileSync(f, "utf8").matchAll(
          /(?<![\w-])(?:text-marigold(?![\w-])|text-marigold-on-paper|text-signal-ko|text-text-3)/g,
        ),
      ].map((m) => `${f.slice(SRC.length + 1)} ${m[0]}`),
    );
    expect(fautes).toEqual([]);
  });
  it("la page Clients et ses fenêtres n'ont aucune couleur écrite en dur", () => {
    // Le scanner et l'écran sans cadrage restent sur leur plan toujours noir : ils ne suivent aucun thème.
    const fautes = [
      "routes/_authenticated/cabinet.clients.tsx",
      "components/malica/clients/import-clients.tsx",
      "components/malica/clients/abonnement-du-client.tsx",
      "components/malica/clients/fiche-client.tsx",
      "components/malica/inviter-l-equipe.tsx",
    ].flatMap((f) =>
      [...lire(f).matchAll(/[\w-]+-\[#[0-9a-f]{3,8}\]/gi)].map((m) => `${f} ${m[0]}`),
    );
    expect(fautes).toEqual([]);
  });
});

// ---- les couleurs écrites en dur dans les feuilles --------------------------------------------------

describe("une couleur de texte écrite en dur tient 7:1 sur le plan le plus clair (ou le plus sombre)", () => {
  const BLANC: Rgb = [1, 1, 1];
  const PLAN_SOMBRE = couleur("#242424")!;
  /** `color: #xxxxxx` hors `background-color`, `border-color`, `outline-color`. */
  function litteraux(source: string) {
    return source.split("\n").flatMap((ligne, i) => {
      const dansDark = ligne.trimStart().startsWith(".dark");
      return [...ligne.matchAll(/(?<![\w-])color:\s*(#[0-9a-fA-F]{6}|#[0-9a-fA-F]{3})\b/g)].map(
        (m) => ({ ligne: i + 1, hex: m[1]!, dark: dansDark, rgb: couleur(m[1]!)! }),
      );
    });
  }
  for (const [nom, source] of [
    ["styles-comptabilite.css", CABINET],
    ["styles-pme.css", PME],
    ["styles-comptabilite-bureau.css", BUREAU],
    ["styles-arrivee.css", ARRIVEE],
  ] as const) {
    it(`${nom}`, () => {
      const fautes: string[] = [];
      for (const l of litteraux(source)) {
        const clair = luminance(l.rgb) > 0.5;
        // Du texte clair sur un plan sombre, ou du texte sombre sur un plan clair : l'autre cas est un défaut.
        const r = l.dark || clair ? rapport(l.rgb, PLAN_SOMBRE) : rapport(l.rgb, BLANC);
        const ecrit_pour_plan_sombre = l.dark || clair;
        if (ecrit_pour_plan_sombre && !l.dark) continue; // texte clair d'un bloc sombre à fond fixe : mesuré au navigateur
        if (r < 7) fautes.push(`${nom}:${l.ligne} ${l.hex} : ${r.toFixed(2)}:1`);
      }
      expect(fautes).toEqual([]);
    });
  }
});

// ---- les courriels et les PDF -----------------------------------------------------------------------

describe("les courriels et les PDF tiennent 7:1 comme l'écran", () => {
  const RACINE = join(SRC, "..", "..", "..");
  /** Les couleurs d'une palette nommée (`CLAIR`, `SOMBRE`) de la charte des courriels. */
  function palette(source: string, nom: string): Record<string, string> {
    const bloc =
      new RegExp(`export const ${nom}: Palette = \\{([\\s\\S]*?)\\n\\};`).exec(source)?.[1] ?? "";
    return Object.fromEntries(
      [...bloc.matchAll(/(\w+):\s*"(#[0-9A-Fa-f]{6})"/g)].map((m) => [m[1]!, m[2]!]),
    );
  }
  const charte = readFileSync(join(RACINE, "apps/api/src/courriel/charte.ts"), "utf8");

  for (const nom of ["CLAIR", "SOMBRE"]) {
    it(`courriel ${nom} : les encres sur le fond, la carte et le bloc`, () => {
      const p = palette(charte, nom);
      expect(Object.keys(p).length).toBeGreaterThan(10);
      const fautes: string[] = [];
      for (const encre of [
        "texte",
        "texte2",
        "texte3",
        "accent",
        "fait",
        "attend",
        "retard",
        "info",
      ]) {
        for (const plan of ["fond", "carte", "bloc"]) {
          const r = rapport(couleur(p[encre]!)!, couleur(p[plan]!)!);
          if (r < 7) fautes.push(`${encre} sur ${plan} : ${r.toFixed(2)}:1`);
        }
      }
      // Une pastille : l'encre d'un état sur son propre fond sourd.
      for (const [encre, fond] of [
        ["fait", "faitFond"],
        ["attend", "attendFond"],
        ["retard", "retardFond"],
        ["info", "infoFond"],
      ] as const) {
        const r = rapport(couleur(p[encre]!)!, couleur(p[fond]!)!);
        if (r < 7) fautes.push(`${encre} sur ${fond} : ${r.toFixed(2)}:1`);
      }
      expect(fautes).toEqual([]);
    });
  }

  it("les PDF : le gris des libellés tient 7:1 sur le papier", () => {
    for (const f of ["facture-pdf.ts", "bloc-pdf.ts"]) {
      const source = readFileSync(join(SRC, "capabilities", f), "utf8");
      const gris = /const GRIS = "(#[0-9A-Fa-f]{6})"/.exec(source)?.[1];
      expect(gris, f).toBeDefined();
      expect(rapport(couleur(gris!)!, [1, 1, 1]), f).toBeGreaterThanOrEqual(7);
    }
  });
});

// ---- les couleurs de texte écrites en dur dans les composants ---------------------------------------

describe("un texte `text-[#xxxxxx]` écrit dans un composant tient 7:1 sur son fond (UX-13, UX-28)", () => {
  /*
   * Recette du 27 novembre 2026 : « couleur fonctionnelle, jamais décorative ». Un vert écrit en dur (#168b50)
   * faisait 4,2:1 sur le papier et moins sur sa pastille ; la couleur de fonction est un jeton (`text-etat-ok`),
   * AAA dans chaque palette. Le fond est celui que la même chaîne de classes déclare (`bg-[#xxxxxx]`) ; à défaut,
   * un texte clair se lit sur Ink et un texte foncé sur le papier.
   */
  const PAPIER = couleur("#fafafa")!;
  const NOIR = couleur("#0a0a0a")!;
  /** Un fond plein déclaré tel quel : ni variante (`hover:`, `active:`), ni transparence, ni voile (`opacity-`). */
  const FOND = /(?<=[\s"'`])bg-(?:\[#([0-9a-fA-F]{6})\]|(black|foreground|white))(?![\w/-])/g;
  const fondDe = (texte: string): Rgb | null => {
    const trouves = [
      ...texte
        .split("\n")
        .filter((l) => !/\bopacity-|pointer-events-none/.test(l))
        .join("\n")
        .matchAll(FOND),
    ];
    const dernier = trouves[trouves.length - 1];
    if (!dernier) return null;
    return dernier[1]
      ? couleur(`#${dernier[1]}`)!
      : dernier[2] === "white"
        ? ([1, 1, 1] as Rgb)
        : NOIR;
  };
  const fautes: string[] = [];
  for (const f of fichiersTsx(SRC)) {
    const source = readFileSync(f, "utf8");
    source.split("\n").forEach((ligne, i) => {
      for (const t of ligne.matchAll(
        /(?<![\w-])((?:hover:|focus:|focus-visible:)?)text-\[#([0-9a-fA-F]{6})\]/g,
      )) {
        const texte = couleur(`#${t[2]}`)!;
        // Un texte clair est écrit pour un plan sombre (écran de caméra, bandeau d'actions) : Ink, au pire.
        const fond = fondDe(ligne) ?? (luminance(texte) >= 0.3 ? NOIR : PAPIER);
        const r = rapport(texte, fond);
        if (r < 7)
          fautes.push(
            `${f.slice(SRC.length + 1)}:${i + 1} ${t[1]}text-[#${t[2]}] : ${r.toFixed(2)}:1`,
          );
      }
    });
  }
  it("aucun texte en dur sous 7:1", () => {
    expect(fautes).toEqual([]);
  });
});

// ---- l'opacité -----------------------------------------------------------------------------------------

/**
 * Un texte pâli par `opacity` échappe à la mesure des jetons : 7:1 en tombe à 4,5. Un texte second prend
 * une encre de la palette. Restent permis : ce qui est éteint, au repos, décoratif, ou en mouvement.
 */
describe("aucun texte n'est pâli par une opacité", () => {
  const fichiers = (dossier: string): string[] =>
    readdirSync(dossier).flatMap((nom) => {
      const chemin = join(dossier, nom);
      if (statSync(chemin).isDirectory()) return nom === "__tests__" ? [] : fichiers(chemin);
      return [chemin];
    });
  const tous = fichiers(SRC);

  it("dans les écrans", () => {
    const fautes = tous
      .filter((f) => f.endsWith(".tsx"))
      .flatMap((f) =>
        [...readFileSync(f, "utf8").matchAll(/<(?:span|p|b|small|em|dd|dt)\b[^>]*>/g)]
          .map(([balise]) => balise)
          .filter(
            (b) => /["\s]opacity-[4-9]\d?["\s]/.test(b) && !/aria-hidden|border-current/.test(b),
          )
          .map((b) => `${f.slice(SRC.length)} ${b.replace(/\s+/g, " ")}`),
      );
    expect(fautes).toEqual([]);
  });

  it("dans les feuilles de style", () => {
    const ETEINT =
      /disabled|\.off\b|:hover|::?(?:before|after)|^(?:from|to|[\d.]+%)|data-(?:repos|vide|archive|mien|courant)|\b(?:img|svg|i|path|stroke)$|\.(?:ln|ini)$|google-cadre/;
    const fautes = tous
      .filter((f) => f.endsWith(".css"))
      .flatMap((f) =>
        [
          ...readFileSync(f, "utf8")
            .replace(/\/\*[\s\S]*?\*\//g, "")
            .matchAll(/([^{};]+)\{([^{}]*)\}/g),
        ]
          .filter(([, , corps]) => /(?:^|[;\s])opacity:\s*0?\.[4-9]/.test(corps!))
          .map(([, selecteur]) => selecteur!.trim().replace(/\s+/g, " "))
          .filter((s) => !ETEINT.test(s))
          .map((s) => `${f.slice(SRC.length)} ${s}`),
      );
    expect(fautes).toEqual([]);
  });
});
