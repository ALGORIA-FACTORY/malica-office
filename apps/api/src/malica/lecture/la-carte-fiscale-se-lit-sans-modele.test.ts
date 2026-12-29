/**
 * La carte d'identification fiscale se lit sans modèle : le moteur, la grille du pack, le contrat
 * `carte_fiscale.v1` (décision du dirigeant, 7 décembre 2026).
 *
 * Les plans de jetons sont ceux des pièces FICTIVES du jeu d'ALGORIA — la carte (cas 150) et
 * l'attestation d'immatriculation (cas 151) —, posés depuis leur spécification et les boîtes du
 * rendu (`rendus/NNN.boites.json`) : chaque valeur imprimée dans sa boîte, chaque libellé juste à
 * sa gauche (ou au-dessus d'une cellule), dans l'ordre logique de la page. Aucun OCR : ce banc
 * éprouve le moteur et la grille, pas le relevé. La vérité est `attendu.concepts` du cas.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/malica/lecture/la-carte-fiscale-se-lit-sans-modele.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { moteurDisponible } from "@malica/sudoku";
import type { PageToken } from "@malica/socle/ports/malica";

import { ClientEnFile } from "../../client-en-file.ts";
import { executerRpc } from "../../rpc.ts";
import { lireParLesMotifs } from "./hors-facture/lecture-par-motifs.ts";
import { jetonsDuSudoku } from "./sudoku.ts";
import {
  GRILLE_DE_LA_CARTE,
  lireLaCarteSurLePlan,
  type ContexteDeLaCarte,
  type RegimeDisponible,
} from "./lire-carte.ts";

const BASE = process.env["DATABASE_URL_ADMIN"];
const JEU = new URL("../../../../../outils/jeu-algoria/", import.meta.url);

type Morceau = string | { c: string } | { br: true };
interface Bloc {
  k: string;
  blocs?: Bloc[];
  gauche?: unknown;
  droite?: unknown;
  texte?: string[];
  sous?: string[];
  lignes?: unknown[][];
  morceaux?: Morceau[];
  entetes?: string[];
}
interface Boite {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Le plan de jetons d'un cas du jeu, posé depuis sa spécification et les boîtes du rendu. */
function planDuCas(id: string): { tokens: PageToken[]; attendu: Record<string, unknown> } {
  const cas = JSON.parse(readFileSync(new URL(`cas/${id}.json`, JEU), "utf8")) as {
    piece: { blocs: Bloc[]; imprime: Record<string, string> };
    attendu: { concepts: Record<string, unknown> };
  };
  const boites = (
    JSON.parse(readFileSync(new URL(`rendus/${id}.boites.json`, JEU), "utf8")) as {
      champs: Record<string, Boite>;
    }
  ).champs;
  const tokens: PageToken[] = [];
  const LARGEUR_D_UN_CARACTERE = 0.008;
  let basDuPlan = 0.04;
  const poser = (texte: string, x0: number, b: Pick<Boite, "y0" | "y1">) => {
    let x = x0;
    for (const mot of texte.split(/\s+/u).filter((m) => m.length > 0)) {
      const largeur = mot.length * LARGEUR_D_UN_CARACTERE;
      tokens.push({
        page: 1,
        ordinal: tokens.length,
        text: mot,
        x0: x,
        y0: b.y0,
        x1: x + largeur,
        y1: b.y1,
      });
      x += largeur + LARGEUR_D_UN_CARACTERE;
    }
    basDuPlan = Math.max(basDuPlan, b.y1);
  };
  const largeur = (t: string) => t.length * LARGEUR_D_UN_CARACTERE;
  const ligneLibre = (texte: string) => {
    if (texte.trim() === "") return;
    const y0 = basDuPlan + 0.006;
    poser(texte, 0.1, { y0, y1: y0 + 0.014 });
  };
  const valeur = (c: string): Boite => {
    const b = boites[c]!;
    poser(cas.piece.imprime[c]!, b.x0, b);
    return b;
  };
  const avant = (texte: string, b: Boite) => poser(texte, b.x0 - 0.006 - largeur(texte), b);
  const apres = (texte: string, b: Boite) => poser(texte, b.x1 + 0.006, b);
  const lignesDe = (v: unknown): string[] =>
    Array.isArray(v)
      ? v.map((l) => (Array.isArray(l) ? l.join(" ") : String(l)))
      : v
        ? [String(v)]
        : [];

  const parcourir = (blocs: Bloc[]) => {
    for (const b of blocs) {
      switch (b.k) {
        case "cadre":
          parcourir(b.blocs ?? []);
          break;
        case "duo":
          parcourir([...((b.gauche as Bloc[]) ?? []), ...((b.droite as Bloc[]) ?? [])]);
          break;
        case "entete": {
          const g = lignesDe(b.gauche);
          const d = lignesDe(b.droite);
          for (let i = 0; i < Math.max(g.length, d.length); i++) {
            if (g[i]) ligneLibre(g[i]!);
            if (d[i]) ligneLibre(d[i]!);
          }
          break;
        }
        case "titre":
          for (const l of [...(b.texte ?? []), ...(b.sous ?? [])]) ligneLibre(l);
          break;
        case "signatures":
          ligneLibre(lignesDe(b.droite).join(" "));
          break;
        case "champs":
          for (const [libelle, v] of b.lignes as [string, { c: string }][]) {
            const boite = boites[v.c]!;
            avant(libelle, boite);
            valeur(v.c);
          }
          break;
        case "tableau": {
          const cellules = (b.lignes ?? [])[0] as { c: string }[];
          (b.entetes ?? []).forEach((h, i) => {
            const boite = boites[cellules[i]!.c]!;
            poser(h, boite.x0, { y0: boite.y0 - 0.022, y1: boite.y0 - 0.008 });
          });
          for (const ligne of b.lignes as { c: string }[][]) for (const v of ligne) valeur(v.c);
          break;
        }
        case "texte": {
          const m = b.morceaux ?? [];
          let derniere: Boite | null = null;
          m.forEach((x, i) => {
            if (typeof x === "string") {
              const suivant = m[i + 1];
              if (derniere) apres(x, derniere);
              else if (suivant && typeof suivant === "object" && "c" in suivant)
                avant(x, boites[suivant.c]!);
              else ligneLibre(x);
            } else if ("br" in x) derniere = null;
            else derniere = valeur(x.c);
          });
          break;
        }
        default:
          throw new Error(`bloc inconnu du plan d'essai : ${b.k}`);
      }
    }
  };
  parcourir(cas.piece.blocs);
  return { tokens, attendu: cas.attendu.concepts };
}

describe(
  "la carte d'identification fiscale se lit sans modèle",
  { skip: !(BASE && moteurDisponible()) },
  () => {
    let pool: pg.Pool;
    let contexte: ContexteDeLaCarte;
    let regimes: RegimeDisponible[];
    before(async () => {
      pool = new pg.Pool({ Client: ClientEnFile, connectionString: BASE });
      const c = await pool.connect();
      try {
        // Par la porte du serveur, comme la route : la méthode est réservée au serveur.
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

    /** Le contrat attendu, depuis la vérité du cas (`attendu.concepts`, par champ de la grille). */
    const contratAttendu = (a: Record<string, unknown>) => ({
      raison_sociale: a["raison_sociale"],
      matricule_fiscal: a["matricule_fiscal_complet"],
      adresse: a["adresse"],
      activite: a["activite"],
      debut_activite: a["date_debut_activite"],
      regime_imposition: a["regime_fiscal"],
    });

    for (const id of ["150", "151"]) {
      it(`cas ${id} : chaque champ du contrat se lit, cité au plan, sans aucun modèle`, () => {
        const { tokens, attendu } = planDuCas(id);
        const lue = lireLaCarteSurLePlan(tokens, contexte, regimes);
        const voulu = contratAttendu(attendu);
        const lu = Object.fromEntries(
          Object.keys(voulu).map((k) => [k, lue.carte[k as keyof typeof voulu]]),
        );
        assert.deepEqual(lu, voulu);
        // Chaque valeur pointe les jetons qui la portent (R2).
        for (const champ of Object.keys(voulu))
          assert.ok(
            lue.citations.some((c) => c.field === champ),
            `${champ} sans citation : ${JSON.stringify(lue.citations)}`,
          );
        // Ni la carte ni l'attestation n'impriment la phrase du régime de TVA : il se lit sur la
        // lettre du code TVA du matricule (« A », décision du dirigeant du 11 décembre 2026),
        // cité sur le matricule.
        assert.equal(lue.carte.regime_tva, "assujetti");
        assert.ok(lue.citations.some((c) => c.field === "regime_tva"));
        assert.ok(!lue.flags.some((f) => f.code === "LETTRE_DE_CONTROLE_DISCORDANTE"));
        // Rien n'appelle le départage : aucun modèle ne serait sollicité.
        assert.deepEqual(lue.vides, []);
      });
    }

    it("cas 150 : la forme juridique et le nom commercial imprimés se lisent par leur phrase", () => {
      const { tokens, attendu } = planDuCas("150");
      const { contexte: grille, devise } = contexte;
      const lus = lireParLesMotifs(
        jetonsDuSudoku(tokens, devise, grille, false),
        grille,
        devise.decimales,
      ).champs;
      assert.equal(lus["forme_juridique"]?.valeur, attendu["forme_juridique"]);
      assert.equal(lus["nom_commercial"]?.valeur, attendu["nom_commercial"]);
      // L'attestation 151 n'imprime pas de nom commercial : il reste vide.
      const attestation = planDuCas("151").tokens;
      assert.equal(
        lireParLesMotifs(
          jetonsDuSudoku(attestation, devise, grille, false),
          grille,
          devise.decimales,
        ).champs["nom_commercial"],
        undefined,
      );
    });

    it("une lettre de contrôle discordante avertit : le matricule reste, le drapeau le dit", (t) => {
      if (!contexte.contexte.regles.matricule.controle) {
        t.skip("le pack ne porte pas la règle de la lettre de contrôle");
        return;
      }
      const { tokens } = planDuCas("150");
      const lettreFausse = tokens.map((x) =>
        x.text === "1958330V/A/M/000" ? { ...x, text: "1958330W/A/M/000" } : x,
      );
      const lue = lireLaCarteSurLePlan(lettreFausse, contexte, regimes);
      assert.equal(lue.carte.matricule_fiscal, "1958330W/A/M/000");
      assert.ok(
        lue.flags.some(
          (f) => f.field === "matricule_fiscal" && f.code === "LETTRE_DE_CONTROLE_DISCORDANTE",
        ),
        JSON.stringify(lue.flags),
      );
    });

    it("le régime de TVA n'est rendu que si son libellé est imprimé, entier et seul", () => {
      // Un code TVA « B », dont le sens n'est pas établi (INCERTAIN) : seule la phrase décide.
      const tokens = planDuCas("150").tokens.map((x) =>
        x.text === "1958330V/A/M/000" ? { ...x, text: "1958330V/B/M/000" } : x,
      );
      const avec = (texte: string): PageToken[] => [
        ...tokens,
        ...texte.split(" ").map((mot, k) => ({
          page: 1,
          ordinal: tokens.length + k,
          text: mot,
          x0: 0.1 + k * 0.06,
          y0: 0.9,
          x1: 0.15 + k * 0.06,
          y1: 0.914,
        })),
      ];
      const libelle = (code: string) =>
        regimes.find((r) => r.axe === "tva" && r.code === code)!.libelle;
      assert.equal(
        lireLaCarteSurLePlan(avec(libelle("assujetti")), contexte, regimes).carte.regime_tva,
        "assujetti",
      );
      // « Assujetti à la TVA » pris dans « Non assujetti à la TVA » n'est pas un second régime.
      const non = lireLaCarteSurLePlan(avec(libelle("non_assujetti")), contexte, regimes);
      assert.equal(non.carte.regime_tva, "non_assujetti");
      assert.ok(non.citations.some((c) => c.field === "regime_tva"));
      // Deux régimes imprimés : aucun n'est choisi.
      const deux = avec(`${libelle("assujetti")} ${libelle("partiel")}`);
      assert.equal(lireLaCarteSurLePlan(deux, contexte, regimes).carte.regime_tva, null);
    });

    it("lue en image sans le second alphabet : l'arabe mal lu ne devient jamais une valeur", () => {
      // Pilote du 8 décembre 2026 : le lecteur latin du service OCR rend chaque libellé arabe en
      // lettres latines au hasard (« Adresse / jlgiel 14, rue… »). Ici, chaque mot arabe du plan
      // de la carte 150 devient un tel mot latin, de la même longueur.
      const { tokens, attendu } = planDuCas("150");
      const arabe = /\p{Script=Arabic}/u;
      const brouille = tokens.map((t) =>
        arabe.test(t.text) ? { ...t, text: "jlgiel".repeat(3).slice(0, t.text.length) } : t,
      );
      assert.ok(
        brouille.some((t, k) => t.text !== tokens[k]!.text),
        "le plan porte de l'arabe",
      );
      const lue = lireLaCarteSurLePlan(brouille, contexte, regimes);
      // Les valeurs à format strict se lisent derrière le libellé mal lu.
      assert.equal(lue.carte.matricule_fiscal, attendu["matricule_fiscal_complet"]);
      assert.equal(lue.carte.debut_activite, attendu["date_debut_activite"]);
      // Les autres se taisent plutôt que d'emporter le libellé mal lu : jamais « / jlgiel … ».
      for (const champ of ["raison_sociale", "adresse", "activite"] as const) {
        const v = lue.carte[champ];
        assert.ok(v === null || v === attendu[champ], `${champ} : ${String(v)}`);
      }
    });

    it("un plan qui n'est pas une carte ne rend rien : tout est vide, et dit", () => {
      const tokens: PageToken[] = ["Bon", "de", "livraison", "n°", "42"].map((text, ordinal) => ({
        page: 1,
        ordinal,
        text,
        x0: 0.1 + ordinal * 0.1,
        y0: 0.1,
        x1: 0.18 + ordinal * 0.1,
        y1: 0.12,
      }));
      const lue = lireLaCarteSurLePlan(tokens, contexte, regimes);
      for (const [k, v] of Object.entries(lue.carte))
        if (k !== "contract" && k !== "field_confidence") assert.equal(v, null, k);
      assert.equal(lue.citations.length, 0);
      assert.ok(lue.vides.includes("raison_sociale") && lue.vides.includes("matricule_fiscal"));
    });
  },
);
