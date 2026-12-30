/**
 * Une carte d'identification fiscale de la DGI se lit telle qu'elle s'imprime (11 décembre 2026).
 *
 * Le plan de jetons est celui d'une carte FICTIVE (« ATLAS VERGER CONSEIL »), posée sur la mise en
 * page d'une vraie carte relevée le 11 décembre 2026 : les lignes à leur place sur la page (boîtes
 * normalisées), dans l'ordre où le lecteur OCR les rend — de haut en bas, la valeur imprimée sur
 * sa ligne de points AU-DESSUS de son libellé, le matricule en tableau de quatre cases, l'adresse
 * coupée par son libellé, aucune forme juridique. Aucune donnée d'une vraie société.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/malica/lecture/la-carte-de-la-dgi-se-lit-telle-qu-elle-s-imprime.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { lettreDeControle, normaliserMatricule } from "@malica/socle/matricule";
import { moteurDisponible } from "@malica/sudoku";
import type { PageToken } from "@malica/socle/ports/malica";

import { ClientEnFile } from "../../client-en-file.ts";
import { porteDEnvoi } from "./envoi-externe.ts";
import { executerRpc } from "../../rpc.ts";
import { lireParLesMotifs } from "./hors-facture/lecture-par-motifs.ts";
import { jetonsDuSudoku } from "./sudoku.ts";
import {
  GRILLE_DE_LA_CARTE,
  lireCarteFiscale,
  lireLaCarteSurLePlan,
  type ContexteDeLaCarte,
  type RegimeDisponible,
} from "./lire-carte.ts";

const BASE = process.env["DATABASE_URL_ADMIN"];

/** Une ligne relevée : son texte et sa boîte (x0, y0, x1, y1), normalisés sur la page. */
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

const MATRICULE = "1234567";
const ENTETE: readonly Ligne[] = [
  ["République Tunisienne", 0.221, 0.1775, 0.374, 0.1925],
  ["Ministère des Finances", 0.237, 0.1994, 0.359, 0.2106],
  ["Structure de Contrôle des Impôts", 0.206, 0.2175, 0.388, 0.23],
  ["Ce service est gratuit", 0.241, 0.2469, 0.38, 0.26],
  ["Carte d'Identification Fiscale", 0.219, 0.265, 0.55, 0.2869],
  ["Soumis au régime réel", 0.412, 0.2881, 0.567, 0.3044],
  ["Assujetti obligatoire pour toute l'activité", 0.352, 0.3075, 0.628, 0.3263],
  ["N° établissement secondaire", 0.228, 0.3494, 0.386, 0.3644],
  ["Code Catégorie", 0.417, 0.3494, 0.505, 0.36],
  ["Code TVA", 0.548, 0.3481, 0.61, 0.3625],
  ["Matricule Fiscal", 0.66, 0.3481, 0.78, 0.3625],
];
const CORPS: readonly Ligne[] = [
  ["ATLAS VERGER CONSEIL", 0.424, 0.4025, 0.585, 0.4169],
  ["Nom et prénom", 0.209, 0.4069, 0.304, 0.4206],
  ["ou raison sociale", 0.209, 0.4219, 0.307, 0.4369],
  ["14 RUE DES ORANGERS, La Marsa,", 0.258, 0.4331, 0.744, 0.4525],
  ["Adresse", 0.214, 0.45, 0.261, 0.4613],
  ["Tunis, 2070", 0.464, 0.4513, 0.543, 0.4619],
  ["Conseil en gestion (15/03/2024)", 0.363, 0.4719, 0.655, 0.4894],
  ["Activité principal", 0.214, 0.4875, 0.312, 0.5],
  ["15/03/2024", 0.463, 0.4956, 0.547, 0.5125],
  ["A compter du", 0.215, 0.5094, 0.294, 0.5238],
  ["CONSEIL EN GESTION DES ENTREPRISES", 0.348, 0.5213, 0.66, 0.5375],
  ["Description", 0.216, 0.5331, 0.284, 0.5456],
  ["Activités secondaires", 0.364, 0.5513, 0.635, 0.5706],
  ["Activité", 0.406, 0.5888, 0.47, 0.6031],
  ["A compter du", 0.679, 0.5875, 0.787, 0.6019],
  ["Le Chef de la Structure", 0.27, 0.73, 0.404, 0.7388],
];

/** La ligne des cases du matricule, telle que le lecteur la rend. */
const cases = (matricule: string | null): Ligne[] => [
  ["000", 0.284, 0.3594, 0.314, 0.3713],
  ["M", 0.43, 0.3594, 0.445, 0.3713],
  ["A", 0.57, 0.3594, 0.585, 0.3713],
  ...(matricule ? [[matricule, 0.7, 0.3594, 0.77, 0.3713] as Ligne] : []),
];

describe(
  "une carte de la DGI se lit telle qu'elle s'imprime",
  { skip: !(BASE && moteurDisponible()) },
  () => {
    let pool: pg.Pool;
    let contexte: ContexteDeLaCarte;
    let regimes: RegimeDisponible[];
    let complet: string;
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
      // La lettre de contrôle juste, calculée par la règle du pack : rien n'est écrit ici.
      const format = contexte.contexte.regles.matricule;
      const cle = Object.values(format.controle?.alphabet ?? "").find(
        (l) =>
          lettreDeControle(normaliserMatricule(`${MATRICULE}${l}`, format), format) === "conforme",
      );
      assert.ok(cle, "la règle du pack donne une lettre de contrôle");
      complet = `${MATRICULE}${cle}`;
    });
    after(async () => {
      await pool.end();
    });

    /*
     * Lot 1 (11 décembre 2026) : le matricule s'imprime en petit par-dessus son libellé, et ne se
     * voyait pas à 1600 px. La grille de la carte porte sa borne (2339 px), lue en base, et c'est
     * elle que le second lecteur reçoit.
     */
    it("la carte se lit à la borne de sa grille, envoyée au second lecteur", async () => {
      assert.equal(contexte.contexte.coteDeLecture, 2339);
      assert.notEqual(contexte.contexte.regles.cotes.lecture, 2339, "la grille surcharge le pack");
      const ancienne = process.env["OCR_URL"];
      const vrai = globalThis.fetch;
      const demandes: string[] = [];
      process.env["OCR_URL"] = "http://ocr.invalid";
      globalThis.fetch = (async (url: string | URL | Request) => {
        demandes.push(String(url instanceof Request ? url.url : url));
        throw new Error("arret de l'epreuve");
      }) as typeof fetch;
      try {
        await lireCarteFiscale({
          envoi: porteDEnvoi("texte_et_image"),
          dataUrl: "data:image/png;base64,AA==",
          mime: "image/png",
          regimes,
          contexte,
        }).catch(() => undefined);
      } finally {
        globalThis.fetch = vrai;
        if (ancienne === undefined) delete process.env["OCR_URL"];
        else process.env["OCR_URL"] = ancienne;
      }
      const lire = demandes.map((d) => new URL(d)).find((u) => u.pathname === "/lire");
      assert.equal(lire?.searchParams.get("cote"), "2339");
    });

    it("chaque rubrique imprimée se lit, la valeur au-dessus de son libellé", () => {
      const tokens = plan([...ENTETE, ...cases(complet), ...CORPS]);
      const lue = lireLaCarteSurLePlan(tokens, contexte, regimes);
      assert.equal(lue.carte.raison_sociale, "ATLAS VERGER CONSEIL");
      assert.equal(lue.carte.adresse, "14 RUE DES ORANGERS, La Marsa, Tunis, 2070");
      assert.equal(lue.carte.activite, "Conseil en gestion");
      assert.equal(lue.carte.debut_activite, "2024-03-15");
      assert.equal(lue.carte.matricule_fiscal, `${complet}/A/M/000`);
      assert.ok(!lue.flags.some((f) => f.code === "LETTRE_DE_CONTROLE_DISCORDANTE"));
      // Les deux boutons du régime se cochent seuls, chacun cité sur la carte.
      assert.equal(lue.carte.regime_imposition, "reel");
      assert.equal(lue.carte.regime_tva, "assujetti");
      for (const champ of ["regime_imposition", "regime_tva", "matricule_fiscal", "activite"])
        assert.ok(
          lue.citations.some((c) => c.field === champ),
          `${champ} sans citation`,
        );
      assert.deepEqual(lue.vides, []);
    });

    it("le matricule imprimé par-dessus son intitulé : les autres cases cochent le régime", () => {
      // La carte relevée le 11 décembre : la case « Matricule Fiscal » ne se lit pas.
      const sansEncadre = ENTETE.filter(
        ([t]) => !t.startsWith("Soumis") && !t.startsWith("Assujetti"),
      );
      const lue = lireLaCarteSurLePlan(
        plan([...sansEncadre, ...cases(null), ...CORPS]),
        contexte,
        regimes,
      );
      assert.equal(lue.carte.matricule_fiscal, null);
      assert.ok(lue.vides.includes("matricule_fiscal"));
      // Sans encadré, la lettre de chaque case décide : M, une personne morale, est au réel ;
      // A est assujetti.
      assert.equal(lue.carte.regime_imposition, "reel");
      assert.equal(lue.carte.regime_tva, "assujetti");
      // Le reste de la carte se lit toujours.
      assert.equal(lue.carte.raison_sociale, "ATLAS VERGER CONSEIL");
      assert.equal(lue.carte.debut_activite, "2024-03-15");
    });

    it("the Arabic label on the address line does not hide the address", () => {
      // Pilot, 12 December 2026: Paddle reads the Arabic labels too, and « العنوان » lands on the
      // line of « Adresse » and of the end of the address, between the two. The values here are
      // fictive; the labels and their places are those of the real card.
      const bilingue = CORPS.flatMap((l): Ligne[] => {
        if (l[0] === "ou raison sociale")
          return [l, ["أو الاسم الاجتماعي", 0.693, 0.417, 0.803, 0.4331]];
        if (l[0] === "Adresse") return [l, ["العنوان", 0.745, 0.4405, 0.803, 0.461]];
        return [l];
      });
      const lue = lireLaCarteSurLePlan(
        plan([...ENTETE, ...cases(complet), ...bilingue]),
        contexte,
        regimes,
      );
      assert.equal(lue.carte.adresse, "14 RUE DES ORANGERS, La Marsa, Tunis, 2070");
      assert.equal(lue.carte.raison_sociale, "ATLAS VERGER CONSEIL");
      assert.ok(lue.citations.some((c) => c.field === "adresse"));
    });

    it("an Arabic label at the end of the first address line is not read into the address", () => {
      // The label may close the first line of the address instead (motif 7, `adresse_debut`):
      // the address stops before it, and the end of the address is still read after « Adresse ».
      const bilingue = CORPS.flatMap((l): Ligne[] =>
        l[0].startsWith("14 RUE") ? [l, ["العنوان", 0.76, 0.4331, 0.803, 0.4525]] : [l],
      );
      const lue = lireLaCarteSurLePlan(
        plan([...ENTETE, ...cases(complet), ...bilingue]),
        contexte,
        regimes,
      );
      assert.equal(lue.carte.adresse, "14 RUE DES ORANGERS, La Marsa, Tunis, 2070");
      assert.equal(lue.carte.raison_sociale, "ATLAS VERGER CONSEIL");
    });

    it("forty glued Arabic letters after « Adresse » are read in linear time", async () => {
      // 12 December 2026: a nested quantifier over Arabic words backtracked exponentially
      // (26 letters: 1.7 s, four times more every two letters). PaddleOCR often glues Arabic
      // words, and the image comes from the user: the address motifs must fail fast.
      const { rows } = await pool.query<{ ordre: number; motif: string }>(
        `select ordre, motif from ref.grille_motifs
          where grille_code = 'carte_identification_fiscale' and ordre in (7, 8) order by ordre`,
      );
      assert.equal(rows.length, 2);
      const texte = `ou raison sociale ATLAS\n14 RUE DES ORANGERS\nAdresse ${"ب".repeat(40)}:`;
      for (const { ordre, motif } of rows) {
        const expression = new RegExp(motif, "iu");
        for (let passe = 0; passe < 3; passe++) {
          const debut = performance.now();
          expression.exec(texte);
          const duree = performance.now() - debut;
          assert.ok(duree < 50, `motif ${ordre}: ${duree.toFixed(0)} ms`);
        }
      }
    });

    it("a category letter misread and a VAT letter lost: no matriculation number is made up", () => {
      // Pilot, 12 December 2026: the « M » of the category box read « V », the « A » of the VAT
      // box not seen. The number is not composed from what is left; the rest of the card reads.
      const abimees = cases(complet).flatMap((l): Ligne[] =>
        l[0] === "M" ? [["V", l[1], l[2], l[3], l[4]]] : l[0] === "A" ? [] : [l],
      );
      const lue = lireLaCarteSurLePlan(plan([...ENTETE, ...abimees, ...CORPS]), contexte, regimes);
      assert.equal(lue.carte.matricule_fiscal, null);
      assert.equal(lue.carte.adresse, "14 RUE DES ORANGERS, La Marsa, Tunis, 2070");
      assert.equal(lue.carte.regime_imposition, "reel");
      assert.equal(lue.carte.regime_tva, "assujetti");
    });

    it("une phrase et une lettre qui se contredisent ne cochent rien : la personne tranche", () => {
      const contraire = ENTETE.map((l): Ligne =>
        l[0].startsWith("Assujetti") ? ["Non Assujetti A La TVA", l[1], l[2], l[3], l[4]] : l,
      );
      const lue = lireLaCarteSurLePlan(
        plan([...contraire, ...cases(complet), ...CORPS]),
        contexte,
        regimes,
      );
      assert.equal(lue.carte.regime_tva, null);
      assert.ok(
        lue.flags.some((f) => f.field === "regime_tva" && f.code === "DESIGNATION_AMBIGUE"),
      );
    });

    it("une carte de la DGE « Non Assujetti A La TVA », lettre N : non assujettie", () => {
      const dge = ENTETE.map((l): Ligne =>
        l[0].startsWith("Assujetti") ? ["Non Assujetti A La TVA", l[1], l[2], l[3], l[4]] : l,
      );
      const lettreN = cases(complet).map((l): Ligne =>
        l[0] === "A" ? ["N", l[1], l[2], l[3], l[4]] : l,
      );
      const lue = lireLaCarteSurLePlan(plan([...dge, ...lettreN, ...CORPS]), contexte, regimes);
      assert.equal(lue.carte.regime_tva, "non_assujetti");
      assert.equal(lue.carte.matricule_fiscal, `${complet}/N/M/000`);
    });

    it("la carte n'imprime pas de forme juridique : rien n'est lu à sa place", () => {
      const { contexte: grille, devise } = contexte;
      const lus = lireParLesMotifs(
        jetonsDuSudoku(plan([...ENTETE, ...cases(complet), ...CORPS]), devise, grille, false),
        grille,
        devise.decimales,
      ).champs;
      assert.equal(lus["forme_juridique"], undefined);
      assert.equal(lus["nom_commercial"], undefined);
      assert.equal(lus["code_tva"]?.valeur, "A");
      assert.equal(lus["code_categorie"]?.valeur, "M");
      assert.equal(lus["numero_etablissement"]?.valeur, "000");
    });

    it("toute lettre de contrôle se lit : le format du pack n'en exclut aucune", () => {
      const { contexte: grille, devise } = contexte;
      for (const lettre of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") {
        const lus = lireParLesMotifs(
          jetonsDuSudoku(
            plan([...ENTETE, ...cases(`${MATRICULE}${lettre}`), ...CORPS]),
            devise,
            grille,
            false,
          ),
          grille,
          devise.decimales,
        ).champs;
        assert.equal(lus["cle_controle"]?.valeur, lettre, `lettre ${lettre}`);
        assert.equal(lus["code_tva"]?.valeur, "A", `lettre ${lettre}`);
      }
    });

    it("un OCR qui perd les accents, les lettres des cases et garde les pointillés", () => {
      // Ce que l'OCR local rend d'une carte de ce modèle (relevé du 11 décembre 2026) : sans
      // accents, « No » pour « N° », les lettres M et A des cases perdues, la case du matricule
      // illisible, les points de la ligne de l'adresse autour de la ville.
      const abime = (l: Ligne): Ligne => {
        const texte = l[0]
          .normalize("NFD")
          .replace(/\p{M}/gu, "")
          .replace("N°", "No")
          .replace("l'activite", "I'activite")
          .replace("Tunis, 2070", "..Tunis...2070.");
        return [texte, l[1], l[2], l[3], l[4]];
      };
      const sansLettres = cases(null).filter(([t]) => /\d/u.test(t));
      const tokens = plan([...ENTETE, ...sansLettres, ...CORPS].map(abime));
      const lue = lireLaCarteSurLePlan(tokens, contexte, regimes);
      assert.equal(lue.carte.raison_sociale, "ATLAS VERGER CONSEIL");
      assert.equal(lue.carte.adresse, "14 RUE DES ORANGERS, La Marsa, Tunis 2070");
      assert.equal(lue.carte.debut_activite, "2024-03-15");
      assert.equal(lue.carte.matricule_fiscal, null);
      // L'encadré seul coche les deux boutons, quand les lettres des cases manquent.
      assert.equal(lue.carte.regime_imposition, "reel");
      assert.equal(lue.carte.regime_tva, "assujetti");
      const { contexte: grille, devise } = contexte;
      const lus = lireParLesMotifs(
        jetonsDuSudoku(tokens, devise, grille, false),
        grille,
        devise.decimales,
      ).champs;
      assert.equal(lus["numero_etablissement"]?.valeur, "000");
      // L'écran de la pièce montre le régime lu dans l'encadré : un code du domaine.
      assert.equal(lus["regime_fiscal"]?.valeur, "reel");
    });
  },
);
