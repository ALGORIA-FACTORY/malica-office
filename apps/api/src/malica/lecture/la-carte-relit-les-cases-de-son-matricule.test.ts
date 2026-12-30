/**
 * La carte de la DGI relit en grand les cases de son matricule (19 décembre 2026, PR C1).
 *
 * Le générateur « vraie carte DGI » : une carte FICTIVE (« HSB JEWELRY SUARL », matricule
 * 0909090/S/A/M/000) posée sur la mise en page relevée le 11 décembre 2026, le tableau des
 * quatre cases à sa place. Le plan de jetons est ce que la page a lu (le matricule fondu dans
 * son intitulé, donc absent) ; le second lecteur est SIMULÉ : il rend, pour chaque boîte relue,
 * ce que la carte imprime dedans (au moins 60 % de la hauteur d'une ligne dans la boîte), avec
 * les confusions que chaque essai lui donne. On y éprouve la géométrie (en-têtes, colonnes,
 * fenêtres, sous-bandes), les deux lectures et la porte du zéro faux. Aucune donnée réelle.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/malica/lecture/la-carte-relit-les-cases-de-son-matricule.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { memeMatricule } from "@malica/socle/matricule";
import { moteurDisponible } from "@malica/sudoku";
import type { PageToken } from "@malica/socle/ports/malica";

import { ClientEnFile } from "../../client-en-file.ts";
import { porteDEnvoi } from "./envoi-externe.ts";
import { executerRpc } from "../../rpc.ts";
import {
  casesARelire,
  relireLesCasesDuMatricule,
  situerLesEntetes,
  type Relire,
} from "./cases-de-la-carte.ts";
import {
  GRILLE_DE_LA_CARTE,
  lireCarteFiscale,
  type ContexteDeLaCarte,
  type RegimeDisponible,
} from "./lire-carte.ts";
import type { BornesDeRelecture } from "./paddle.ts";
import type { LectureDeCellule } from "./relecture.ts";
import { creerLeSudoku, lireLeContexteDuSudoku } from "./sudoku.ts";
import type { PageLue, Releve } from "./vision.ts";

const BASE = process.env["DATABASE_URL_ADMIN"];
const JOUR = "2026-12-27";

type Boite = readonly [number, number, number, number];
/** Une ligne imprimée : son texte et sa boîte, normalisés sur la page. */
type Ligne = readonly [string, number, number, number, number];

/** Les jetons d'un relevé : chaque ligne découpée en mots, posés dans sa boîte. */
function plan(lignes: readonly Ligne[]): PageToken[] {
  const tokens: PageToken[] = [];
  for (const [texte, x0, y0, x1, y1] of lignes) {
    const mots = texte.split(/\s+/u).filter((m) => m.length > 0);
    const total = mots.reduce((n, m) => n + m.length + 1, -1);
    let x = x0;
    for (const mot of mots) {
      const largeur = ((x1 - x0) * mot.length) / total;
      tokens.push({ page: 1, ordinal: tokens.length, text: mot, x0: x, y0, x1: x + largeur, y1 });
      x += largeur + (x1 - x0) / total;
    }
  }
  return tokens;
}

/**
 * Le matricule de la carte HSB, tel que l'énoncé l'écrit (« 0909090/S/A/M/000 », la lettre dans
 * sa case), et sous la forme pleine du pack, la lettre collée au noyau : le même matricule
 * (`memeMatricule`), rendu dans la forme que la fiche inscrit.
 */
const ENONCE = "0909090/S/A/M/000";
const MATRICULE = "0909090S/A/M/000";

/** La rangée des en-têtes du tableau, à sa place sur la carte relevée. */
const Y0 = 0.3481;
const Y1 = 0.3625;
const H = Y1 - Y0;
const ENTETES: readonly Ligne[] = [
  ["N° établissement secondaire", 0.228, 0.3494, 0.386, 0.3644],
  ["Code Catégorie", 0.417, 0.3494, 0.505, 0.36],
  ["Code TVA", 0.548, Y0, 0.61, Y1],
  ["Matricule Fiscal", 0.66, Y0, 0.78, Y1],
];
const HAUT: readonly Ligne[] = [
  ["République Tunisienne", 0.221, 0.1775, 0.374, 0.1925],
  ["Ministère des Finances", 0.237, 0.1994, 0.359, 0.2106],
  ["Carte d'Identification Fiscale", 0.219, 0.265, 0.55, 0.2869],
  ["Soumis au régime réel", 0.412, 0.2881, 0.567, 0.3044],
  ["Assujetti obligatoire pour toute l'activité", 0.352, 0.3075, 0.628, 0.3263],
];
const CORPS: readonly Ligne[] = [
  ["HSB JEWELRY SUARL", 0.424, 0.4025, 0.585, 0.4169],
  ["Nom et prénom", 0.209, 0.4069, 0.304, 0.4206],
  ["ou raison sociale", 0.209, 0.4219, 0.307, 0.4369],
  ["9 RUE DU JASMIN, Tunis,", 0.258, 0.4331, 0.744, 0.4525],
  ["Adresse", 0.214, 0.45, 0.261, 0.4613],
  ["Tunis, 1000", 0.464, 0.4513, 0.543, 0.4619],
];

/** Les valeurs des quatre cases, sous leurs en-têtes ; la clé décalée de `decalage` hauteurs. */
function valeurs(
  options: { cle?: string; decalage?: number; glissement?: number; groupes?: string[] } = {},
): Ligne[] {
  const {
    cle = "0909090S",
    decalage = 0.78,
    glissement = 0,
    groupes = ["A", "M", "000"],
  } = options;
  const hv = 0.0119;
  const y = (d: number) => [Y0 + d * H, Y0 + d * H + hv] as const;
  const [ya, yb] = y(0.78);
  const [ca, cb] = y(decalage);
  return [
    [groupes[2]!, 0.284, ya, 0.314, yb],
    [groupes[1]!, 0.43, ya, 0.445, yb],
    [groupes[0]!, 0.57, ya, 0.585, yb],
    [cle, 0.7 + glissement, ca, 0.77 + glissement, cb],
  ];
}

/** Une ligne imprimée lue dans une boîte : au moins 60 % de sa hauteur, son centre en largeur. */
function lueDans(l: Ligne, b: Boite): boolean {
  const [, x0, y0, x1, y1] = l;
  const dedans = Math.min(y1, b[3]) - Math.max(y0, b[1]);
  const cx = (x0 + x1) / 2;
  return dedans >= 0.6 * (y1 - y0) && cx >= b[0] && cx <= b[2];
}

/**
 * Le second lecteur simulé : pour chaque boîte, les lignes que la carte y imprime, de haut en
 * bas. `alterer` change le texte d'une ligne selon la lecture (A : la fenêtre, détection ;
 * B : la sous-bande) ; `probabilite` est celle de chaque caractère. `noires` : ce que la carte
 * imprime en NOIR, rendu quand l'encre noire est demandée ; absent, rien ne s'y sépare (une
 * photocopie) et la boîte se lit comme sans la demande.
 */
function lecteurSimule(
  carte: readonly Ligne[],
  options: {
    alterer?: (texte: string, lecture: "A" | "B", encre: 0 | 1 | 2 | 3) => string;
    noires?: readonly Ligne[];
    probabilite?: number;
    appels?: BornesDeRelecture[];
  } = {},
): Relire {
  const { alterer = (t) => t, probabilite = 0.97 } = options;
  return async (_image, boites, bornes) => {
    options.appels?.push(bornes);
    // les filets du tableau : sans les effacer, la relecture lit un « | » collé à la valeur
    const filet = bornes.effacerTraits ? "" : "|";
    const encre = options.noires ? (bornes.encreNoire ?? 0) : 0;
    const imprimees = encre ? options.noires! : carte;
    const separee = encre ? { encreNoire: true as const } : {};
    const lecture = bornes.detecter ? "A" : "B";
    return boites.map((b): LectureDeCellule => {
      const lignes = imprimees
        .filter((l) => lueDans(l, b))
        .sort((p, q) => p[2] - q[2] || p[1] - q[1])
        .map(([texte, x0, y0, x1, y1]) => {
          const t = `${filet}${alterer(texte, lecture, encre)}`;
          return {
            texte: t,
            confiance: probabilite,
            caracteres: Array.from({ length: t.length }, () => probabilite),
            boite: [x0, y0, x1, y1] as const,
          };
        });
      const texte = lignes.map((l) => l.texte).join(" ");
      return bornes.detecter
        ? { texte, confiance: probabilite, lignes, ...separee }
        : {
            ...separee,
            texte,
            confiance: probabilite,
            caracteres: Array.from({ length: texte.length }, () => probabilite),
            manques: Array.from({ length: texte.length }, () => 0),
          };
    });
  };
}

const PAGE: PageLue = { dataUrl: "data:image/png;base64,AA==", page: 1, cote: 2339, cadrer: true };

describe(
  "la carte de la DGI relit les cases de son matricule",
  { skip: !(BASE && moteurDisponible()) },
  () => {
    let pool: pg.Pool;
    let contexte: ContexteDeLaCarte;
    let regimes: RegimeDisponible[];
    before(async () => {
      pool = new pg.Pool({ Client: ClientEnFile, connectionString: BASE });
      const c = await pool.connect();
      try {
        const appeler = <T>(depot: string, methode: string, args: unknown[]) =>
          executerRpc(c, { depot, methode, args }, "serveur") as Promise<T>;
        contexte = await appeler<ContexteDeLaCarte>("capture", "contexteHorsDossier", [
          "TN",
          GRILLE_DE_LA_CARTE,
        ]);
        regimes = await appeler<RegimeDisponible[]>("identite", "regimesDisponibles", ["TN"]);
      } finally {
        c.release();
      }
    });
    after(async () => {
      await pool.end();
    });

    /** La relecture des cases sur la carte générée, ce que la page a lu des groupes donné. */
    const relire = (
      carte: readonly Ligne[],
      options: Parameters<typeof lecteurSimule>[1] & {
        lusSurLaPage?: Record<number, string>;
        relire?: Relire;
        entetes?: readonly Ligne[];
      } = {},
    ) =>
      relireLesCasesDuMatricule({
        tokens: plan([...HAUT, ...(options.entetes ?? ENTETES), ...CORPS]),
        page: PAGE,
        octets: new Uint8Array([1]),
        cases: contexte.cases!,
        format: contexte.contexte.regles.matricule,
        coteDeRelecture: contexte.contexte.regles.cotes.relecture,
        seuil: contexte.contexte.pack.confiance_du_caractere!,
        lusSurLaPage: options.lusSurLaPage ?? {},
        relire: options.relire ?? lecteurSimule(carte, options),
      });

    it("le pack porte les quatre cases, leurs en-têtes et la feuille cadrée", () => {
      assert.ok(contexte.cases, "ref.grille_cases");
      assert.deepEqual(
        contexte.cases.cases.map((c) => [c.groupe, c.champ, c.rang]),
        [
          [0, "identifiant_unique", 4],
          [1, "code_tva", 3],
          [2, "code_categorie", 2],
          [3, "numero_etablissement", 1],
        ],
      );
      assert.ok(contexte.cases.cases[0]!.entetes.includes("المعرف الجبائي"));
      assert.equal(contexte.contexte.cadrerLaFeuille, true);
      assert.equal(contexte.contexte.regles.cotes.relecture, 3200);
    });

    it("les en-têtes se situent et les colonnes s'ordonnent de gauche à droite", () => {
      const situes = situerLesEntetes(plan([...HAUT, ...ENTETES, ...CORPS]), contexte.cases!.cases);
      const colonnes = casesARelire(situes, contexte.cases!.fenetre);
      assert.deepEqual(
        colonnes.map((c) => c.case.groupe),
        [3, 2, 1, 0],
        "000 | M | A | clé",
      );
      for (let i = 1; i < colonnes.length; i++)
        assert.ok(colonnes[i - 1]!.colonne[1] <= colonnes[i]!.colonne[0], "colonnes disjointes");
    });

    it("HSB JEWELRY : 0909090/S/A/M/000, sans rien lu des cases sur la page", async () => {
      const r = await relire([...ENTETES, ...valeurs()]);
      assert.equal(r?.complet, MATRICULE);
      assert.ok(memeMatricule(r?.complet, ENONCE, contexte.contexte.regles.matricule));
      assert.equal(r?.cle, "0909090S");
      assert.deepEqual(r?.groupes, ["A", "M", "000"]);
    });

    it("la relecture se fait à 3200 px, filets effacés, la feuille cadrée comme à la lecture", async () => {
      const toutes: BornesDeRelecture[] = [];
      await relire([...ENTETES, ...valeurs()], { appels: toutes });
      assert.equal(toutes[0]?.encreNoire, 1, "l'encre noire se demande d'abord");
      const appels = toutes.slice(1);
      assert.equal(appels.length, 2, "rien ne s'y sépare : la relecture par les intitulés");
      for (const b of appels) {
        assert.equal(b.cote, 3200);
        assert.equal(b.coteLue, 2339);
        assert.equal(b.cadrer, true);
        assert.equal(b.effacerTraits, true);
      }
      assert.deepEqual(
        appels.map((b) => b.detecter === true),
        [true, false],
        "la fenêtre détecte, la sous-bande non",
      );
    });

    for (const decalage of [0.5, 0.78, 1.2, 1.6, -0.5, -0.8]) {
      it(`la clé décalée de ${String(decalage)} hauteur d'en-tête se relit`, async () => {
        const r = await relire([...ENTETES, ...valeurs({ decalage })]);
        assert.equal(r?.complet, MATRICULE);
      });
    }

    for (const decalage of [0.3, -0.3, 0]) {
      it(`la clé fondue dans son intitulé (${String(decalage)}) : rien n'est composé`, async () => {
        // la sous-bande ne la voit pas : deux lectures ne concordent pas, aucun faux
        const r = await relire([...ENTETES, ...valeurs({ decalage })]);
        assert.equal(r?.complet ?? null, null);
      });
    }

    it("la clé à cheval sur le filet de sa colonne se relit", async () => {
      const r = await relire([...ENTETES, ...valeurs({ glissement: 0.02 })]);
      assert.equal(r?.complet, MATRICULE);
    });

    it("l'intitulé collé à la clé dans la fenêtre : l'étiquette se retire", async () => {
      const carte = [
        ...ENTETES.filter(([t]) => t !== "Matricule Fiscal"),
        ["Matricule Fiscal0909090S", 0.66, Y0, 0.78, Y1] as Ligne,
        ...valeurs(),
      ];
      const r = await relire(carte);
      assert.equal(r?.complet, MATRICULE);
    });

    it("les confusions dans les deux sens se normalisent : O pour 0, 5 pour S", async () => {
      const r = await relire([...ENTETES, ...valeurs()], {
        alterer: (t, l) => (t === "0909090S" ? (l === "A" ? "09O9090S" : "09090905") : t),
      });
      assert.equal(r?.complet, MATRICULE);
    });

    it("une seule lecture fausse d'un chiffre : les lectures ne concordent pas, rien n'est rendu", async () => {
      for (const k of [0, 3, 6]) {
        const mute = (t: string) =>
          t === "0909090S" ? `${t.slice(0, k)}${t[k] === "0" ? "8" : "1"}${t.slice(k + 1)}` : t;
        for (const lecture of ["A", "B"] as const) {
          const r = await relire([...ENTETES, ...valeurs()], {
            alterer: (t, l) => (l === lecture ? mute(t) : t),
          });
          assert.equal(r?.complet ?? null, null, `position ${String(k)}, lecture ${lecture}`);
        }
      }
    });

    it("zéro faux : une carte dont le noyau imprimé est muté d'un chiffre ne rend jamais de matricule", async () => {
      const noyau = "0909090";
      let essais = 0;
      for (let k = 0; k < noyau.length; k++) {
        for (let d = 0; d <= 9; d++) {
          if (String(d) === noyau[k]) continue;
          const cle = `${noyau.slice(0, k)}${String(d)}${noyau.slice(k + 1)}S`;
          const r = await relire([...ENTETES, ...valeurs({ cle })]);
          assert.equal(r?.complet ?? null, null, cle);
          assert.equal(r?.cle ?? null, null, cle);
          essais++;
        }
      }
      assert.equal(essais, 63);
    });

    it("des caractères sous le seuil du pack ne se croient pas", async () => {
      const r = await relire([...ENTETES, ...valeurs()], { probabilite: 0.5 });
      assert.equal(r?.complet ?? null, null);
      assert.equal(r?.cle ?? null, null);
    });

    it("un groupe lu sur la page et contredit par la relecture : rien n'est composé", async () => {
      const r = await relire([...ENTETES, ...valeurs()], { lusSurLaPage: { 1: "N" } });
      assert.equal(r?.complet ?? null, null);
      assert.deepEqual(r?.groupes, [null, null, null]);
    });

    it("un groupe lu sur la page et confirmé se garde", async () => {
      const r = await relire([...ENTETES, ...valeurs()], {
        lusSurLaPage: { 1: "A", 2: "M", 3: "000" },
      });
      assert.equal(r?.complet, MATRICULE);
    });

    it("la clé relue, un groupe illisible : la clé seule se rend, le matricule ne se compose pas", async () => {
      const r = await relire([...ENTETES, ...valeurs({ groupes: ["A", "M", "0?0"] })]);
      assert.equal(r?.complet ?? null, null);
      assert.equal(r?.cle, "0909090S");
      assert.deepEqual(r?.groupes, ["A", "M", null]);
    });

    it("l'en-tête de la clé absent de la page : rien n'est relu", async () => {
      const r = await relire([...ENTETES, ...valeurs()], {
        entetes: ENTETES.filter(([t]) => t !== "Matricule Fiscal"),
      });
      assert.equal(r, null);
    });

    it("l'en-tête arabe seul situe la case de la clé", async () => {
      const arabe: Ligne = ["المعرف الجبائي", 0.68, Y0, 0.76, Y1];
      const entetes = [...ENTETES.filter(([t]) => t !== "Matricule Fiscal"), arabe];
      const r = await relire([...entetes, ...valeurs()], { entetes });
      assert.equal(r?.complet, MATRICULE);
    });

    // ------------------------------------------------ l'encre noire (26 décembre 2026)
    //
    // La carte réelle : les valeurs noires tombent SUR les intitulés bleus. La page lit
    // « Mofiscal » ; en gris, la fenêtre de la clé aussi. L'encre noire seule porte la rangée.
    const FONDUS: readonly Ligne[] = [
      ...ENTETES.filter(([t]) => t !== "Matricule Fiscal"),
      ["Mofiscal", 0.66, Y0, 0.78, Y1],
    ];
    const surLIntitule = (options: Parameters<typeof valeurs>[0] = {}) =>
      valeurs({ decalage: 0.5, ...options });

    it("l'intitulé de la clé détruit par la surimpression : l'encre noire rend le matricule", async () => {
      const r = await relire(FONDUS, { entetes: FONDUS, noires: surLIntitule() });
      assert.equal(r?.complet, MATRICULE);
      assert.deepEqual(r?.groupes, ["A", "M", "000"]);
      assert.ok(r?.boite, "la clé est située : elle se surligne");
    });

    it("sans l'encre noire (l'ancien service), la même carte ne rend rien", async () => {
      assert.equal(await relire(FONDUS, { entetes: FONDUS }), null);
    });

    it("aucun intitulé lu : la rangée se trouve dans la page, chaque valeur à son rang", async () => {
      const r = await relire([], { entetes: [], noires: [...surLIntitule(), ...CORPS] });
      assert.equal(r?.complet, MATRICULE);
    });

    it("aucun intitulé lu, une valeur de la rangée absente : aucun groupe ne se devine", async () => {
      const r = await relire([], { entetes: [], noires: surLIntitule().slice(1) });
      assert.equal(r?.complet ?? null, null);
      assert.equal(r?.cle, "0909090S");
      assert.deepEqual(r?.groupes, [null, null, null]);
    });

    it("trois lectures de chaque valeur, trois séparations différentes de l'encre", async () => {
      const appels: BornesDeRelecture[] = [];
      await relire(FONDUS, { entetes: FONDUS, noires: surLIntitule(), appels });
      assert.deepEqual(
        appels.map((b) => [b.detecter === true, b.encreNoire, b.cote]),
        [
          [true, 1, 3200],
          [false, 2, 3200],
          [false, 3, 2339],
        ],
      );
    });

    it("deux séparations se contredisent : ni la clé ni le groupe ne se retiennent", async () => {
      const contre = (de: string, vers: string) =>
        relire(FONDUS, {
          entetes: FONDUS,
          noires: surLIntitule(),
          alterer: (t, _l, encre) => (encre === 2 && t === de ? vers : t),
        });
      const groupe = await contre("A", "N");
      assert.equal(groupe?.complet ?? null, null);
      assert.deepEqual(groupe?.groupes, [null, "M", "000"]);
      // un autre matricule bien formé, sa lettre conforme : la forme seule ne départage pas
      const cle = await contre("0909090S", "1234567R");
      assert.equal(cle?.cle ?? null, null);
      assert.equal(cle?.complet ?? null, null);
    });

    it("zéro faux dans l'encre noire : un noyau muté d'un chiffre ne rend jamais de matricule", async () => {
      const noyau = "0909090";
      for (let k = 0; k < noyau.length; k++) {
        for (let d = 0; d <= 9; d++) {
          if (String(d) === noyau[k]) continue;
          const cle = `${noyau.slice(0, k)}${String(d)}${noyau.slice(k + 1)}S`;
          const r = await relire(FONDUS, { entetes: FONDUS, noires: surLIntitule({ cle }) });
          assert.equal(r?.cle ?? null, null, cle);
        }
      }
    });

    it("l'encre noire se contredit, les intitulés répondent : la contradiction ne se perd pas", async () => {
      const contre = (de: string, vers: string) =>
        relire([...ENTETES, ...valeurs()], {
          noires: valeurs(),
          alterer: (t, _l, encre) => (encre === 2 && t === de ? vers : t),
        });
      const groupe = await contre("A", "N");
      assert.equal(groupe?.complet ?? null, null);
      assert.deepEqual(groupe?.groupes, [null, "M", "000"]);
      const cle = await contre("0909090S", "1234567R");
      assert.equal(cle?.complet ?? null, null);
      assert.equal(cle?.cle ?? null, null);
    });

    it("un groupe sans lettre de contrôle : une lecture discordante, même peu sûre, l'écarte", async () => {
      // « F » deux fois, sûr ; « E » une fois, sous le seuil : la carte imprime peut-être « E »
      const simule = lecteurSimule([], {
        noires: surLIntitule({ groupes: ["F", "M", "000"] }),
        alterer: (t, _l, encre) => (encre === 1 && t === "F" ? "E" : t),
      });
      const r = await relire(FONDUS, {
        entetes: FONDUS,
        relire: async (image, boites, bornes) =>
          ((await simule(image, boites, bornes)) ?? []).map((l) => ({
            ...l,
            ...(l.lignes
              ? { lignes: l.lignes.map((x) => (x.texte === "E" ? { ...x, confiance: 0.4 } : x)) }
              : {}),
          })),
      });
      assert.deepEqual(r?.groupes, [null, "M", "000"]);
      assert.equal(r?.complet ?? null, null);
    });

    it("une tache au bord de la feuille, même sûre, n'est pas une case", async () => {
      const [, , ya, , yb] = surLIntitule()[0]!;
      const taches: Ligne[] = [
        ["G", 0.05, ya, 0.06, yb],
        ["N", 0.93, ya, 0.94, yb],
      ];
      const r = await relire([], { entetes: [], noires: [...surLIntitule(), ...taches] });
      assert.equal(r?.complet, MATRICULE);
    });

    it("une tache DANS le tableau, à la place d'une valeur manquée : aucun groupe", async () => {
      const [, , ya, , yb] = surLIntitule()[0]!;
      const noires: Ligne[] = [...surLIntitule(), ["G", 0.5, ya, 0.51, yb]];
      const r = await relire([], { entetes: [], noires });
      assert.equal(r?.complet ?? null, null);
      assert.deepEqual(r?.groupes, [null, null, null]);
    });

    for (const noires of [true, false]) {
      it(`l'intitulé d'une voisine illisible : sa valeur ne passe pas à la case d'à côté (${noires ? "encre noire" : "intitulés"})`, async () => {
        // « Code TVA » illisible, la catégorie non détectée : le « A » de la TVA est la seule
        // lettre de la rangée, la colonne de la catégorie s'étendrait jusqu'à lui
        const entetes = ENTETES.filter(([t]) => t !== "Code TVA");
        const lues = surLIntitule({ decalage: 0.78 }).filter(([t]) => t !== "M");
        const r = await relire([...entetes, ...lues], {
          entetes,
          ...(noires ? { noires: lues } : {}),
        });
        assert.equal(r?.complet ?? null, null);
        assert.equal(r?.groupes[1] ?? null, null, "la catégorie n'est pas « A »");
      });
    }

    it("« P » et « p » se partagent la probabilité : la lettre se juge sans sa casse", async () => {
      const simule = lecteurSimule([], { noires: surLIntitule() });
      const partage = (l: LectureDeCellule) =>
        l.texte === "A" ? { ...l, confiance: 0.6, lettres: [0.98] } : l;
      const r = await relire(FONDUS, {
        entetes: FONDUS,
        relire: async (image, boites, bornes) =>
          ((await simule(image, boites, bornes)) ?? []).map(partage),
      });
      assert.equal(r?.complet, MATRICULE);
    });

    it("deux clés différentes dans la page : aucune n'est choisie", async () => {
      const autre: Ligne = ["1234567R", 0.3, 0.6, 0.4, 0.612];
      const r = await relire([], { entetes: [], noires: [...surLIntitule(), autre] });
      assert.equal(r, null);
    });

    it("l'encre noire sous le seuil du pack ne se croit pas", async () => {
      const r = await relire(FONDUS, {
        entetes: FONDUS,
        noires: surLIntitule(),
        probabilite: 0.5,
      });
      assert.equal(r?.cle ?? null, null);
      assert.equal(r?.complet ?? null, null);
    });

    it("un groupe lu sur la page et contredit par l'encre noire : rien n'est composé", async () => {
      const r = await relire(FONDUS, {
        entetes: FONDUS,
        noires: surLIntitule(),
        lusSurLaPage: { 1: "N" },
      });
      assert.equal(r?.complet ?? null, null);
    });

    it("« À » lu pour « A » : l'accent est du bruit, une lettre de case n'en porte pas", async () => {
      const r = await relire(FONDUS, {
        entetes: FONDUS,
        noires: surLIntitule(),
        alterer: (t, _l, encre) => (encre === 1 && t === "A" ? "À" : t),
      });
      assert.equal(r?.complet, MATRICULE);
    });

    it("le jeton relu se surligne sur la photo, comme les jetons de sa page", async () => {
      // La page cadrée est décalée de 0,1 dans la photo (`vers_la_photo`) : la citation du
      // matricule relu l'est aussi.
      const ancienne = process.env["OCR_URL"];
      const vrai = globalThis.fetch;
      process.env["OCR_URL"] = "http://ocr.invalid";
      const lignes = [...HAUT, ...ENTETES, ...CORPS].map(([texte, x0, y0, x1, y1]) => ({
        texte,
        boite: [x0, y0, x1, y1],
        confiance: 0.99,
      }));
      const versLaPhoto = [1, 0, 0.1, 0, 1, 0, 0, 0, 1];
      const lire = async (homographie: number[] | null) => {
        globalThis.fetch = (async () =>
          new Response(
            JSON.stringify({ vague: 1, lignes: [] }) +
              "\n" +
              JSON.stringify({
                vague: 2,
                lignes,
                modele: "simule",
                millisecondes: 1,
                cote: 2339,
                ...(homographie ? { vers_la_photo: homographie } : {}),
              }) +
              "\n",
            { status: 200 },
          )) as typeof fetch;
        const lu = await lireCarteFiscale({
          envoi: porteDEnvoi("texte_et_image"),
          dataUrl: "data:image/png;base64,AA==",
          mime: "image/png",
          regimes,
          contexte,
          relire: lecteurSimule([...ENTETES, ...valeurs()]),
        });
        return lu.citations.find((c) => c.field === "matricule_fiscal")?.bbox;
      };
      try {
        const droite = await lire(null);
        const decalee = await lire(versLaPhoto);
        assert.ok(droite && decalee, "le matricule relu est cité dans les deux cas");
        assert.ok(
          Math.abs(decalee.x0 - droite.x0 - 0.1) < 1e-9,
          JSON.stringify({ droite, decalee }),
        );
        assert.ok(Math.abs(decalee.y0 - droite.y0) < 1e-9);
      } finally {
        globalThis.fetch = vrai;
        if (ancienne === undefined) delete process.env["OCR_URL"];
        else process.env["OCR_URL"] = ancienne;
      }
    });

    it("de bout en bout : la carte lue dit 0909090/S/A/M/000, cité sur un jeton relu", async () => {
      const ancienne = process.env["OCR_URL"];
      const vrai = globalThis.fetch;
      const demandes: string[] = [];
      process.env["OCR_URL"] = "http://ocr.invalid";
      // `/lire` rend la page telle que la carte réelle se lit : la clé fondue, absente du plan
      const lignes = [...HAUT, ...ENTETES, ...CORPS].map(([texte, x0, y0, x1, y1]) => ({
        texte,
        boite: [x0, y0, x1, y1],
        confiance: 0.99,
      }));
      globalThis.fetch = (async (url: string | URL | Request) => {
        const u = String(url instanceof Request ? url.url : url);
        demandes.push(u);
        if (new URL(u).pathname !== "/lire") throw new Error(`inattendu : ${u}`);
        const corps =
          JSON.stringify({ vague: 1, lignes: [] }) +
          "\n" +
          JSON.stringify({ vague: 2, lignes, modele: "simule", millisecondes: 1, cote: 2339 }) +
          "\n";
        return new Response(corps, { status: 200 });
      }) as typeof fetch;
      try {
        const lu = await lireCarteFiscale({
          envoi: porteDEnvoi("texte_et_image"),
          dataUrl: "data:image/png;base64,AA==",
          mime: "image/png",
          regimes,
          contexte,
          relire: lecteurSimule([...ENTETES, ...valeurs()]),
        });
        assert.equal(lu.carte.matricule_fiscal, MATRICULE);
        assert.deepEqual(lu.carte.matricule_cases, { cle: "0909090S", groupes: ["A", "M", "000"] });
        assert.ok(!lu.flags.some((f) => f.field === "matricule_fiscal"));
        const cite = lu.citations.find((c) => c.field === "matricule_fiscal");
        assert.ok(cite?.bbox, "le matricule relu est cité, avec sa boîte");
        assert.equal(lu.carte.raison_sociale, "HSB JEWELRY SUARL");
      } finally {
        globalThis.fetch = vrai;
        if (ancienne === undefined) delete process.env["OCR_URL"];
        else process.env["OCR_URL"] = ancienne;
      }
      const lire = demandes.map((d) => new URL(d)).find((u) => u.pathname === "/lire");
      assert.equal(lire?.searchParams.get("cadrer"), "1", "la carte se lit la feuille cadrée");
    });

    it("une carte importée par « Capturer » relit aussi les cases de son matricule", async () => {
      const { rows } = await pool.query<{ id: string }>(
        `select id from ref_packs_v where jurisdiction = 'TN' order by effective_from desc limit 1`,
      );
      const sudoku = creerLeSudoku(
        {
          async rpc<T>(_d: string, methode: string, args: unknown[] = []): Promise<T> {
            if (methode !== "contexteSudoku") return undefined as T;
            const c = await pool.connect();
            try {
              return {
                ...(await lireLeContexteDuSudoku(c, rows[0]!.id, String(args[2]), "TND", JOUR)),
                cases: contexte.cases,
                mode: "observe",
                relectureDesCellules: false,
                zonesParIa: 0,
              } as T;
            } finally {
              c.release();
            }
          },
          contenu: () => Promise.reject(new Error("hors base")),
        },
        {
          pieceId: "p",
          dossierId: "d",
          packId: rows[0]!.id,
          recueLe: JOUR,
          dates: contexte.contexte.regles.dates,
          devise: contexte.devise,
          dossier: { matricule: null, raisonSociale: "SOCIETE ESSAI SARL" },
          tiers: [],
        },
        lecteurSimule([...ENTETES, ...valeurs()]),
      );
      const tokens = plan([...HAUT, ...ENTETES, ...CORPS]);
      const releve = { tokens, marques: [], lecteur: "paddle", pages: [PAGE] } as unknown as Releve;
      const relus = await sudoku.relireLesCasesDuType(GRILLE_DE_LA_CARTE, tokens, releve);
      assert.equal(relus.length, tokens.length + 1);
      assert.deepEqual([relus.at(-1)!.text, relus.at(-1)!.relu], [MATRICULE, true]);
      // Un autre lecteur a relu la page : ses mots ne se redécoupent pas dans l'image locale.
      const google = { ...releve, lecteur: "google" } as Releve;
      assert.equal(
        (await sudoku.relireLesCasesDuType(GRILLE_DE_LA_CARTE, tokens, google)).length,
        tokens.length,
      );
    });

    it("la case ne se relit pas : les IA de secours, dans l'ordre de la tour", async () => {
      const ancienne = process.env["OCR_URL"];
      const vrai = globalThis.fetch;
      process.env["OCR_URL"] = "http://ocr.invalid";
      const imprimees = [...HAUT, ...ENTETES, ...CORPS];
      const lignes = imprimees.map(([texte, x0, y0, x1, y1]) => ({
        texte,
        boite: [x0, y0, x1, y1],
        confiance: 0.99,
      }));
      globalThis.fetch = (async () =>
        new Response(
          `${JSON.stringify({ vague: 2, lignes, modele: "simule", millisecondes: 1, cote: 2339 })}\n`,
        )) as typeof fetch;
      const jouer = async (rang: number, lit: boolean, reste = true) => {
        const appels: string[] = [];
        const lu = await lireCarteFiscale({
          envoi: porteDEnvoi("texte_et_image"),
          dataUrl: "data:image/png;base64,AA==",
          mime: "image/png",
          regimes,
          contexte,
          relire: lecteurSimule(ENTETES),
          google: {
            modele: "ocr-essai",
            rang,
            disponible: () => reste,
            reserver: async () => true,
            lire: async () => {
              appels.push("google");
              if (!lit) throw new Error("Google en panne");
              return plan([...imprimees, ...valeurs()]);
            },
          },
          chaine: async () =>
            ["claude", "deepseek"].map((modele, i) => ({
              rang: i + 1,
              fournisseur: ["anthropic", "deepseek"][i]!,
              modele,
              role: "chat",
              periode: "mois",
              plafond: 5,
              depense: 0,
              epuise: false,
            })),
          appeler: async (m) => {
            appels.push(m.modele);
            return { answer: "{}", tokensIn: 1, tokensOut: 1, latencyMs: 1 };
          },
        });
        return { appels, lu: lu.carte };
      };
      try {
        const premier = await jouer(1, true);
        assert.equal(premier.lu.matricule_fiscal, MATRICULE);
        assert.equal(premier.lu.raison_sociale, "HSB JEWELRY SUARL", "la première lecture reste");
        assert.equal(premier.appels[0], "google");
        const panne = await jouer(1, false);
        assert.deepEqual(panne.appels, ["google", "claude", "deepseek"]);
        assert.equal(panne.lu.matricule_fiscal, null, "rien n'est inventé");
        assert.equal(panne.lu.raison_sociale, "HSB JEWELRY SUARL");
        assert.deepEqual((await jouer(2, false)).appels, ["claude", "google", "deepseek"]);
        assert.deepEqual((await jouer(3, false)).appels, ["claude", "deepseek", "google"]);
        assert.deepEqual((await jouer(1, true, false)).appels, ["claude", "deepseek"]);
      } finally {
        globalThis.fetch = vrai;
        if (ancienne === undefined) delete process.env["OCR_URL"];
        else process.env["OCR_URL"] = ancienne;
      }
    });
  },
);
