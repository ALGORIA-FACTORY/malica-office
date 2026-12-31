/**
 * Judges a grid rule on what was read. Deterministic, exact, and silent when it does not know:
 * a value not read or not certain, a linked document we do not hold, a threshold the base does
 * not date, all give `non_evaluable` with its reason, never a contradiction.
 *
 * It signals; it proves nothing and removes no proof.
 */
import { D, type Decimal } from "../../domain/decimal.ts";
import { chiffreDouteuxColle } from "../../caractere-douteux.ts";
import { cleDeControle, type ControleDeCle } from "../../cle-de-controle.ts";
import type { Comparateur, Grain, Jointure, Noeud } from "./langage.ts";
import { parcourir } from "./langage.ts";
import { finDuMoisDe, type Periode } from "./periode.ts";
import {
  auGrain,
  estSure,
  lier,
  periodeDe,
  plusJours,
  plusMois,
  type DefinitionDeChamp,
  type Definitions,
  type Lexique,
  type PieceLiee,
  type PieceLue,
  type Relation,
  type ValeurLue,
} from "./lier.ts";
import {
  contraire,
  FAUX,
  inconnu,
  inconnue,
  memeTexte,
  mots,
  nombre,
  SANS_OBJET,
  selon,
  serre,
  tous,
  un,
  VRAI,
  type Inconnue,
  type Nombre,
  type Raison,
  type Valeur,
  type Verite,
} from "./valeurs.ts";

export interface FormatDIdentifiant {
  readonly motifs: readonly string[];
  readonly controle: Pick<ControleDeCle, "algorithme" | "modulo"> | null;
}

export interface Contexte extends Lexique {
  readonly piece: PieceLue;
  readonly definitions: Definitions;
  /** Relations by source grid. */
  readonly relations: ReadonlyMap<string, readonly Relation[]>;
  /** Documents of the same file, by grid: the candidates a join chooses from. */
  readonly pieces: ReadonlyMap<string, readonly PieceLue[]>;
  /** Grids of which not every document could be loaded. */
  readonly tronquees: ReadonlySet<string>;
  readonly parametres: ReadonlyMap<string, Decimal>;
  readonly faits: ReadonlyMap<string, string>;
  readonly formats: ReadonlyMap<string, FormatDIdentifiant>;
  /** Forgiven gap on an amount, in smallest units (`lecture.tolerance_arrondi_mineure`). */
  readonly toleranceMineure: number;
}

export type Issue = "respectee" | "contredite" | "sans_objet" | "non_evaluable";

export interface Jugement {
  readonly issue: Issue;
  readonly raisons: readonly Raison[];
}

/** Where we stand: the row being judged, and the linked document of each grid being walked. */
interface Place {
  readonly rang: number | null;
  readonly liees: ReadonlyMap<string, PieceLiee>;
}

type Champ = Extract<Noeud, { n: "champ" }>;
type DeGrille = Extract<Noeud, { n: "champ" | "grille" }>;

const estInconnue = (v: Valeur | Inconnue): v is Inconnue => v.k === "inconnue";
const unique = <T>(v: Iterable<T>): T[] => [...new Set(v)];
const MOTS_COURTS = 3;

class Juge {
  private readonly c: Contexte;
  constructor(contexte: Contexte) {
    this.c = contexte;
  }

  // ------------------------------------------------------------------ fields

  private definition(grille: string, code: string): DefinitionDeChamp {
    const d = this.c.definitions.get(grille)?.get(code);
    if (!d) throw new Error(`regle.champ_inconnu: ${grille}.${code}`);
    return d;
  }

  private valeurDe(
    lue: ValeurLue,
    d: DefinitionDeChamp,
    piece: PieceLue,
    grain: Grain | null,
  ): Valeur | Inconnue {
    const v = lue.valeur!;
    const mal = inconnue(`forme_inattendue:${lue.champ}`);
    if (grain) {
      const p = periodeDe(v, d.type, piece, this.c);
      const g = p && auGrain(p, grain);
      return g ? { k: "texte", v: g, nature: "code" } : mal;
    }
    switch (d.type) {
      case "montant":
        if (!/^-?\d+$/u.test(v)) return mal;
        return nombre(D(v).div(D(10).pow(piece.exposant)), {
          tolerance: D(this.c.toleranceMineure).div(D(10).pow(piece.exposant)),
        });
      case "nombre": {
        const n = v.replace(",", ".");
        return /^-?\d+(?:\.\d+)?$/u.test(n) ? nombre(n) : mal;
      }
      case "taux": {
        const n = this.tauxImprime(v);
        return n ? nombre(n.v.div(100), { pas: n.pas.div(100) }) : mal;
      }
      case "date":
        return /^\d{4}-\d{2}-\d{2}/u.test(v) ? { k: "date", v: v.slice(0, 10) } : mal;
      case "periode": {
        const p = periodeDe(v, "periode", piece, this.c);
        return p ? { k: "periode", ...p } : { k: "texte", v, nature: "nom" };
      }
      default:
        return { k: "texte", v, nature: d.type === "identifiant" ? "code" : "nom", noyau: d.noyau };
    }
  }

  /** « 19 », « 19,5 » or the code of a rate (« TVA19 »): the number, and its last printed digit. */
  private tauxImprime(v: string): { v: Decimal; pas: Decimal } | null {
    const m = /(\d+)(?:[.,](\d+))?\s*%?$/u.exec(v.trim());
    // « l9 % » : a look-alike of a digit against the number, and the rate may be another one.
    if (!m || chiffreDouteuxColle(m.input, m.index, m.index, this.c.glyphes).avant) return null;
    return { v: D(`${m[1]}.${m[2] ?? "0"}`), pas: D(10).pow(-(m[2]?.length ?? 0)) };
  }

  /** The readings of a field in one document, on the current row when it is a table's. */
  private lues(
    piece: PieceLue,
    code: string,
    rang: number | null,
    rangs: ReadonlySet<number> | null,
  ) {
    const d = this.definition(piece.grille, code);
    return piece.valeurs.filter((v) => {
      if (v.champ !== code || v.statut === "absent") return false;
      if (!d.repetee || v.rang === null) return true;
      return rang !== null ? v.rang === rang : rangs === null || rangs.has(v.rang);
    });
  }

  /** One field of one document: a value, « nothing printed » when optional, or why we do not know. */
  private lireDans(
    piece: PieceLue,
    champ: Champ,
    rang: number | null,
    rangs: ReadonlySet<number> | null,
  ): Valeur | Inconnue {
    const nom = champ.grille ? `${champ.grille}.${champ.code}` : champ.code;
    const d = this.definition(piece.grille, champ.code);
    const lues = this.lues(piece, champ.code, rang, rangs);
    if (lues.some((v) => !estSure(v))) return inconnue(`valeur_incertaine:${nom}`);
    if (lues.length === 0) return this.nonLue(piece, champ, d, nom);
    const valeurs = lues.map((v) => this.valeurDe(v, d, piece, champ.grain));
    return this.laSeule(valeurs, `ensemble_incomplet:${nom}`);
  }

  private nonLue(piece: PieceLue, champ: Champ, d: DefinitionDeChamp, nom: string) {
    if (!champ.souple || piece.annonces?.has(champ.code)) return inconnue(`champ_non_lu:${nom}`);
    const chiffre = d.type === "montant" || d.type === "nombre" || d.type === "taux";
    if (!chiffre) return { k: "rien" } as const;
    // Zero is certain when the words that announce the field were looked for and not found.
    const certain = piece.annonces !== null && d.annonce && !d.repetee;
    return certain
      ? nombre(0)
      : nombre(0, { borne: "suppose", reserves: [`valeur_supposee:${nom}`] });
  }

  private laSeule(valeurs: readonly (Valeur | Inconnue)[], sinon: Raison): Valeur | Inconnue {
    const ko = valeurs.filter(estInconnue);
    if (ko.length > 0) return inconnue(...unique(ko.flatMap((v) => v.raisons)));
    const [premiere, ...autres] = valeurs as Valeur[];
    if (!premiere) return inconnue(sinon);
    return autres.every((v) => this.comparer("=", premiere, v).t === "vrai")
      ? premiere
      : inconnue(sinon);
  }

  // -------------------------------------------------------- linked documents

  private jointures(g: DeGrille): readonly Jointure[] {
    if (g.jointure) return [g.jointure];
    const deLaGrille = (this.c.relations.get(this.c.piece.grille) ?? []).filter((r) =>
      r.vers.includes(g.grille!),
    );
    if (deLaGrille.length === 0)
      throw new Error(`regle.sans_jointure: ${this.c.piece.grille} -> ${g.grille!}`);
    return deLaGrille.map((r) => r.jointure);
  }

  private liens(g: DeGrille, place: Place): { liees: readonly PieceLiee[]; raison: Raison } {
    const grille = g.grille!;
    const deja = place.liees.get(grille);
    if (deja) return { liees: [deja], raison: `piece_liee_absente:${grille}` };
    const candidates = this.c.pieces.get(grille) ?? [];
    const jointures = this.jointures(g);
    const liees = new Map<string, PieceLiee>();
    let raison: Raison = `piece_liee_absente:${grille}`;
    for (const j of jointures) {
      const l = lier(this.c.piece, candidates, j, this.c.definitions, this.c, place.rang);
      if (l.cleManquante) raison = `champ_non_lu:${l.cleManquante}`;
      for (const x of l.liees) if (!liees.has(x.piece.id)) liees.set(x.piece.id, x);
    }
    if (this.c.tronquees.has(grille)) raison = `trop_de_pieces:${grille}`;
    return { liees: [...liees.values()], raison };
  }

  private champ(n: Champ, place: Place): Valeur | Inconnue {
    if (n.grille === null) {
      const v = this.lireDans(this.c.piece, n, place.rang, null);
      return v;
    }
    const { liees, raison } = this.liens(n, place);
    if (liees.length === 0) return inconnue(raison);
    if (this.c.tronquees.has(n.grille)) return inconnue(raison);
    return this.laSeule(
      liees.map((l) => this.lireDans(l.piece, n, this.rangLie(l, n), l.rangs)),
      `plusieurs_pieces:${n.grille}`,
    );
  }

  /** The row being walked in a linked document (see `rangees`). */
  private rangLie(l: PieceLiee, n: Champ): number | null {
    const seul = l.rangs?.size === 1 ? [...l.rangs][0]! : null;
    return this.definition(l.piece.grille, n.code).repetee ? seul : null;
  }

  // ------------------------------------------------------------------ values

  valeur(n: Noeud, place: Place): Valeur | Inconnue {
    switch (n.n) {
      case "nombre":
        return nombre(n.v);
      case "texte":
        return { k: "texte", v: n.v, nature: "nom" };
      case "parametre": {
        const p = this.c.parametres.get(n.code);
        return p === undefined ? inconnue(`parametre_absent:${n.code}`) : nombre(p);
      }
      case "fait": {
        const f = this.c.faits.get(n.code);
        if (f === undefined) return inconnue(`fait_absent:${n.code}`);
        return /^\d{4}-\d{2}-\d{2}$/u.test(f)
          ? { k: "date", v: f }
          : { k: "texte", v: f, nature: n.code === "nom" ? "nom" : "code" };
      }
      case "champ":
        return this.champ(n, place);
      case "calcul":
        return this.calcul(n.op, this.valeur(n.a, place), this.valeur(n.b, place));
      case "appel":
        return this.appel(n.nom, n.args, place);
      default:
        throw new Error("regle.valeur_attendue");
    }
  }

  private calcul(
    op: "+" | "-" | "*" | "/",
    a: Valeur | Inconnue,
    b: Valeur | Inconnue,
  ): Valeur | Inconnue {
    const ko = [a, b].filter(estInconnue);
    if (ko.length > 0) return inconnue(...unique(ko.flatMap((v) => v.raisons)));
    if (a.k !== "nombre" || b.k !== "nombre") return inconnue("calcul_impossible");
    if (op === "/" && b.v.isZero()) return inconnue("calcul_impossible");
    const min = a.borne === "min" || b.borne === "min";
    const suppose = a.borne === "suppose" || b.borne === "suppose";
    // A lower bound stays one through a sum; taken away or multiplied, it says nothing sure.
    const borne = suppose || (min && op !== "+") ? "suppose" : min ? "min" : null;
    const commun = { borne, reserves: unique([...a.reserves, ...b.reserves]) } as const;
    const tolerance = a.tolerance.gt(b.tolerance) ? a.tolerance : b.tolerance;
    switch (op) {
      case "+":
        return nombre(a.v.plus(b.v), { ...commun, tolerance });
      case "-":
        return nombre(a.v.minus(b.v), { ...commun, tolerance });
      case "*":
        return nombre(a.v.times(b.v), {
          ...commun,
          // An exchange rate is printed rounded: its last digit weighs on the product.
          tolerance: tolerance.plus(
            a.quotient || b.quotient
              ? a.v.abs().times(b.pas).plus(b.v.abs().times(a.pas)).div(2)
              : 0,
          ),
        });
      case "/":
        return nombre(a.v.div(b.v), { ...commun, quotient: true });
    }
  }

  // ------------------------------------------------------------- comparisons

  comparer(op: Comparateur, a: Valeur, b: Valeur): Verite {
    if (a.k === "rien" || b.k === "rien") return VRAI;
    if (a.k === "nombre" && b.k === "nombre") return this.comparerNombres(op, a, b);
    if (a.k === "texte" && b.k === "texte") {
      const nature = a.nature === "code" || b.nature === "code" ? "code" : "nom";
      const meme = memeTexte(a.v, b.v, nature, a.noyau ?? b.noyau ?? null);
      return op === "=" ? selon(meme) : op === "<>" ? selon(!meme) : inconnu(["calcul_impossible"]);
    }
    const [x, y] = [this.enPeriode(a), this.enPeriode(b)];
    if (!x || !y) return inconnu(["calcul_impossible"]);
    if (a.k === "periode" && b.k === "periode" && (op === "=" || op === "<>"))
      return selon((x.de === y.de && x.a === y.a) === (op === "="));
    return selon(this.ordre(op, x.a < y.a ? -1 : x.a > y.a ? 1 : 0));
  }

  private enPeriode(v: Valeur): Periode | null {
    if (v.k === "date") return { de: v.v, a: v.v };
    return v.k === "periode" ? v : null;
  }

  private ordre(op: Comparateur, s: number): boolean {
    switch (op) {
      case "=":
        return s === 0;
      case "<>":
        return s !== 0;
      case "<=":
        return s <= 0;
      case ">=":
        return s >= 0;
      case "<":
        return s < 0;
      case ">":
        return s > 0;
    }
  }

  private comparerNombres(op: Comparateur, a: Nombre, b: Nombre): Verite {
    const max = (x: Decimal, y: Decimal) => (x.gt(y) ? x : y);
    const quotient = a.quotient || b.quotient;
    const tolerance = max(
      max(a.tolerance, b.tolerance),
      quotient ? max(max(a.pas, b.pas), D("0.0001")) : D(0),
    );
    const ecart = a.v.minus(b.v);
    const egaux = ecart.abs().lte(tolerance);
    const s = egaux ? 0 : ecart.isNeg() ? -1 : 1;
    // A strict order is judged on the figures themselves.
    const strict = op === "<" || op === ">";
    const tient = this.ordre(op, strict ? ecart.cmp(0) : s);
    if (tient) return VRAI;
    const reserves = unique([...a.reserves, ...b.reserves]);
    if (a.borne === "suppose" || b.borne === "suppose") return inconnu(reserves);
    if (a.borne === "min" && b.borne === "min") return inconnu(reserves);
    // The missing documents can only raise the sum: they may still close this gap.
    if (a.borne === "min" && s < 0 && op !== "<" && op !== "<=") return inconnu(reserves);
    if (b.borne === "min" && s > 0 && op !== ">" && op !== ">=") return inconnu(reserves);
    return FAUX;
  }

  // -------------------------------------------------------------- conditions

  verite(n: Noeud, place: Place): Verite {
    switch (n.n) {
      case "et":
        return tous(n.termes.map((t) => this.verite(t, place)));
      case "ou":
        return un(n.termes.map((t) => this.verite(t, place)));
      case "non":
        return contraire(this.verite(n.a, place));
      case "si": {
        const c = this.verite(n.condition, place);
        if (c.t === "vrai") return this.verite(n.alors, place);
        if (c.t === "inconnu") return c;
        return n.sinon ? this.verite(n.sinon, place) : SANS_OBJET;
      }
      case "comparaison": {
        const [a, b] = [this.valeur(n.a, place), this.valeur(n.b, place)];
        const ko = [a, b].filter(estInconnue);
        if (ko.length > 0) return inconnu(unique(ko.flatMap((v) => v.raisons)));
        return this.comparer(n.op, a as Valeur, b as Valeur);
      }
      case "appel":
        return this.predicat(n.nom, n.args, place);
      default:
        throw new Error("regle.condition_attendue");
    }
  }

  private present(n: Noeud, place: Place): Verite {
    if (n.n !== "champ") throw new Error("regle.champ_attendu");
    const nom = n.grille ? `${n.grille}.${n.code}` : n.code;
    const juger = (piece: PieceLue, rang: number | null, rangs: ReadonlySet<number> | null) => {
      const lues = this.lues(piece, n.code, rang, rangs).filter((v) => v.valeur !== null);
      if (lues.length > 0) return selon(lues.some((v) => v.valeur !== "false"));
      const d = this.definition(piece.grille, n.code);
      const cherche = piece.annonces !== null && d.annonce && !d.repetee;
      return cherche &&
        !piece.annonces.has(n.code) &&
        this.lues(piece, n.code, rang, rangs).length === 0
        ? FAUX
        : inconnu([`champ_non_lu:${nom}`]);
    };
    if (n.grille === null) return juger(this.c.piece, place.rang, null);
    const { liees, raison } = this.liens(n, place);
    return liees.length === 0
      ? inconnu([raison])
      : un(liees.map((l) => juger(l.piece, this.rangLie(l, n), l.rangs)));
  }

  /** The words of a text: a short word is met whole, a longer one by its beginning. */
  private dit(texte: string, cherches: readonly string[]): boolean {
    const m = ` ${mots(texte)} `;
    return cherches.some((c) => {
      const x = mots(c);
      return m.includes(x.length <= MOTS_COURTS ? ` ${x} ` : ` ${x}`);
    });
  }

  private litteral(n: Noeud): string {
    if (n.n !== "texte") throw new Error("regle.texte_attendu");
    return n.v;
  }

  /** Rows of our own document that carry one of the fields an expression names. */
  private rangees(noeuds: readonly Noeud[], piece: PieceLue, grille: string | null): number[] {
    const codes = new Set<string>();
    for (const n of noeuds)
      parcourir(n, (x) => {
        if (grille === null && (x.n === "champ" || x.n === "grille") && x.grille !== null)
          // A row may only carry the key of a linked document.
          for (const e of this.jointures(x).flat(2))
            if (this.c.definitions.get(piece.grille)?.get(e.source.champ)?.repetee)
              codes.add(e.source.champ);
        if (x.n !== "champ") return;
        const ici = grille === null ? x.grille === null : x.grille === grille;
        if (ici && this.definition(piece.grille, x.code).repetee) codes.add(x.code);
      });
    return unique(
      piece.valeurs.flatMap((v) => (codes.has(v.champ) && v.rang !== null ? [v.rang] : [])),
    ).sort((a, b) => a - b);
  }

  private premierChamp(noeuds: readonly Noeud[]): string {
    let nom = "";
    for (const n of noeuds)
      parcourir(n, (x) => {
        if (x.n === "champ" && nom === "") nom = x.grille ? `${x.grille}.${x.code}` : x.code;
      });
    return nom;
  }

  private predicat(nom: string, args: readonly Noeud[], place: Place): Verite {
    const [a, b] = args as [Noeud, Noeud];
    switch (nom) {
      case "present":
        return this.present(a, place);
      case "vide": {
        if (a.n !== "champ" || a.grille !== null) throw new Error("regle.champ_attendu");
        return selon(this.lues(this.c.piece, a.code, place.rang, null).length === 0);
      }
      case "presents":
        return tous(args.map((x) => this.present(x, place)));
      case "dit":
      case "commence": {
        const v = this.valeur(a, place);
        if (estInconnue(v)) return inconnu(v.raisons);
        const texte = v.k === "texte" ? v.v : v.k === "nombre" ? v.v.toString() : null;
        if (texte === null) return inconnu(["calcul_impossible"]);
        const cherches = args.slice(1).map((x) => this.litteral(x));
        return selon(
          nom === "dit"
            ? this.dit(texte, cherches)
            : cherches.some((c) => serre(texte).startsWith(serre(c))),
        );
      }
      case "motif":
      case "forme": {
        const v = this.valeur(a, place);
        if (estInconnue(v)) return inconnu(v.raisons);
        if (v.k !== "texte") return inconnu(["calcul_impossible"]);
        return nom === "motif"
          ? selon(this.suit(v.v, [this.litteral(b)]))
          : this.forme(v.v, this.litteral(b));
      }
      case "parmi": {
        const v = this.valeur(a, place);
        if (estInconnue(v)) return inconnu(v.raisons);
        return un(
          args.slice(1).map((x) => {
            const w = this.valeur(x, place);
            return estInconnue(w) ? inconnu(w.raisons) : this.comparer("=", v, w);
          }),
        );
      }
      case "dans":
        return this.dans(a, b, place);
      case "chaque": {
        const rangs = this.rangees([a], this.c.piece, null);
        if (rangs.length === 0) return inconnu([`champ_non_lu:${this.premierChamp([a])}`]);
        const juges = rangs.map((rang) => this.verite(a, { ...place, rang }));
        // The first row has no row before it: it is not judged on one.
        const utiles = juges.filter(
          (v) => v.t !== "inconnu" || v.raisons.some((r) => r !== "premiere_rangee"),
        );
        return tous(utiles.length > 0 ? utiles : juges);
      }
      case "existe":
      case "chacune":
      case "aucune": {
        const g = a as DeGrille;
        const { liees, raison } = this.liens(g, place);
        if (nom === "existe") return liees.length > 0 ? VRAI : inconnu([raison]);
        if (liees.length === 0) return inconnu([raison]);
        const juges = liees.map((l) =>
          this.verite(b, { ...place, liees: new Map([...place.liees, [g.grille!, l]]) }),
        );
        return tous(nom === "chacune" ? juges : juges.map(contraire));
      }
      case "distincts":
      case "croissant":
        return this.parRangee(nom, args, place);
      case "equilibre":
        return this.equilibre(args, place);
      case "unique":
        return this.unique(args, place);
      default:
        throw new Error(`regle.condition_attendue: ${nom}`);
    }
  }

  private suit(texte: string, motifs: readonly string[]): boolean {
    const t = texte.replace(/\s+/gu, "");
    return motifs.some((m) => new RegExp(`^(?:${m})$`, "iu").test(t));
  }

  private forme(texte: string, genre: string): Verite {
    const f = this.c.formats.get(genre);
    if (!f) return inconnu([`format_absent:${genre}`]);
    if (!this.suit(texte, f.motifs) && !this.suit(serre(texte), f.motifs)) return FAUX;
    if (!f.controle) return VRAI;
    return selon(cleDeControle(texte, f.controle) !== "discordante");
  }

  private dans(a: Noeud, b: Noeud, place: Place): Verite {
    if (b.n !== "champ" || b.grille === null) throw new Error("regle.champ_lie_attendu");
    const v = this.valeur(a, place);
    if (estInconnue(v)) return inconnu(v.raisons);
    const { liees, raison } = this.liens(b, place);
    if (liees.length === 0) return inconnu([raison]);
    const nom = `${b.grille}.${b.code}`;
    const d = this.definition(b.grille, b.code);
    const lues = liees.flatMap((l) =>
      this.lues(l.piece, b.code, null, null).map((x) =>
        estSure(x)
          ? this.valeurDe(x, d, l.piece, b.grain)
          : inconnue(`valeur_incertaine:${nom}` as const),
      ),
    );
    if (lues.length === 0) return inconnu([`champ_non_lu:${nom}`]);
    return un(lues.map((w) => (estInconnue(w) ? inconnu(w.raisons) : this.comparer("=", v, w))));
  }

  private dire(v: Valeur): string {
    switch (v.k) {
      case "nombre":
        return v.v.toString();
      case "texte":
        return serre(v.v);
      case "date":
        return v.v;
      case "periode":
        return `${v.de}/${v.a}`;
      case "rien":
        return "";
    }
  }

  private parRangee(nom: "distincts" | "croissant", args: readonly Noeud[], place: Place): Verite {
    const rangs = this.rangees(args, this.c.piece, null);
    if (rangs.length === 0) return inconnu([`champ_non_lu:${this.premierChamp(args)}`]);
    const lignes = rangs.map((rang) => args.map((x) => this.valeur(x, { ...place, rang })));
    const manque = unique(lignes.flat().flatMap((v) => (estInconnue(v) ? v.raisons : [])));
    const lues = lignes.filter((l) => !l.some(estInconnue)) as Valeur[][];
    if (nom === "distincts") {
      const vus = lues.map((l) => l.map((v) => this.dire(v)).join("\u0000"));
      if (new Set(vus).size < vus.length) return FAUX;
    } else {
      for (let i = 1; i < lues.length; i += 1) {
        const o = this.comparer("<=", lues[i - 1]![0]!, lues[i]![0]!);
        if (o.t !== "vrai") return o;
      }
    }
    return manque.length > 0 ? inconnu(manque) : VRAI;
  }

  /** Σ debit = Σ credit in every group that carries the same mark. */
  private equilibre(args: readonly Noeud[], place: Place): Verite {
    const [marque, debit, credit] = args as [Noeud, Noeud, Noeud];
    const rangs = this.rangees([marque], this.c.piece, null);
    if (rangs.length === 0) return inconnu([`champ_non_lu:${this.premierChamp([marque])}`]);
    const groupes = new Map<string, Decimal>();
    let tolerance = D(0);
    for (const rang of rangs) {
      const ici = { ...place, rang };
      const m = this.valeur(marque, ici);
      if (estInconnue(m)) return inconnu(m.raisons);
      const s = this.solde(debit, credit, ici);
      if (estInconnue(s)) return inconnu(s.raisons);
      if (s.k !== "nombre") return inconnu(["calcul_impossible"]);
      tolerance = s.tolerance;
      const cle = this.dire(m);
      groupes.set(cle, (groupes.get(cle) ?? D(0)).plus(s.v));
    }
    return selon([...groupes.values()].every((v) => v.abs().lte(tolerance)));
  }

  /** Two columns of which a row fills one: the other is blank by nature, not unread. */
  private solde(debit: Noeud, credit: Noeud, place: Place): Valeur | Inconnue {
    const [d, c] = [this.valeur(debit, place), this.valeur(credit, place)];
    const vide = (v: Valeur | Inconnue): boolean =>
      estInconnue(v) && v.raisons.every((r) => r.startsWith("champ_non_lu:"));
    if (vide(d) && !estInconnue(c)) return this.calcul("-", nombre(0), c);
    if (vide(c) && !estInconnue(d)) return d;
    return this.calcul("-", d, c);
  }

  /** No other document of the same grid carries the same key. */
  private unique(args: readonly Noeud[], place: Place): Verite {
    const grille = this.c.piece.grille;
    const champs = args.map((x) => {
      if (x.n !== "champ" || x.grille !== null) throw new Error("regle.champ_attendu");
      return x;
    });
    const miennes = champs.map((x) => this.champ(x, place));
    const ko = miennes.filter(estInconnue);
    if (ko.length > 0) return inconnu(unique(ko.flatMap((v) => v.raisons)));
    const memes = (this.c.pieces.get(grille) ?? []).filter(
      (p) =>
        p.id !== this.c.piece.id &&
        champs.every((x, i) => {
          const v = this.lireDans(p, x, null, null);
          return !estInconnue(v) && this.dire(v) === this.dire(miennes[i] as Valeur);
        }),
    );
    if (memes.length > 0) return FAUX;
    return this.c.tronquees.has(grille) ? inconnu([`trop_de_pieces:${grille}`]) : VRAI;
  }

  // --------------------------------------------------------------- functions

  private appel(nom: string, args: readonly Noeud[], place: Place): Valeur | Inconnue {
    const [a, b, c] = args as [Noeud, Noeud, Noeud];
    switch (nom) {
      case "somme":
      case "total":
        return this.somme(nom, a, b ?? null, place);
      case "solde":
        return this.solde(a, b, place);
      case "nombre":
        return this.compter(a, b ?? null, place);
      case "dernier": {
        const rangs = this.rangees([a], this.c.piece, null);
        return rangs.length === 0
          ? inconnue(`champ_non_lu:${this.premierChamp([a])}`)
          : this.valeur(a, { ...place, rang: rangs.at(-1)! });
      }
      case "precedent": {
        if (place.rang === null) throw new Error("regle.precedent_hors_rangee");
        return this.rangees([a], this.c.piece, null)[0] === place.rang
          ? inconnue("premiere_rangee")
          : this.valeur(a, { ...place, rang: place.rang - 1 });
      }
      case "cours": {
        if (a.n !== "champ" || a.grille !== null) throw new Error("regle.champ_attendu");
        const lue = this.lues(this.c.piece, a.code, place.rang, null);
        if (lue.length !== 1) return inconnue(`champ_non_lu:${a.code}`);
        if (!estSure(lue[0]!)) return inconnue(`valeur_incertaine:${a.code}`);
        const t = this.tauxImprime(lue[0]!.valeur!);
        return t
          ? nombre(t.v, { pas: t.pas, quotient: true })
          : inconnue(`forme_inattendue:${a.code}`);
      }
      default:
        break;
    }
    const v = args.map((x) => this.valeur(x, place));
    const ko = v.filter(estInconnue);
    if (ko.length > 0) return inconnue(...unique(ko.flatMap((x) => x.raisons)));
    return this.surValeurs(nom, v as Valeur[], c !== undefined);
  }

  private surValeurs(nom: string, v: readonly Valeur[], trois: boolean): Valeur | Inconnue {
    const impossible = inconnue("calcul_impossible");
    const [a, b] = v as [Valeur, Valeur | undefined];
    if (nom === "max" || nom === "min") {
      const n = v.filter((x) => x.k === "nombre");
      if (n.length !== v.length) return impossible;
      const choisi = n.reduce((x, y) => ((nom === "max" ? y.v.gt(x.v) : y.v.lt(x.v)) ? y : x));
      const reserves = unique(n.flatMap((x) => x.reserves));
      return { ...choisi, borne: reserves.length > 0 ? "suppose" : null, reserves };
    }
    if (nom === "date_du") {
      if (!trois || v.some((x) => x.k !== "nombre")) return impossible;
      const [y, m, d] = (v as Nombre[]).map((x) => x.v.toNumber()) as [number, number, number];
      const fin = finDuMoisDe(y, m);
      return {
        k: "date",
        v: `${fin.slice(0, 8)}${String(Math.min(d, Number(fin.slice(8)))).padStart(2, "0")}`,
      };
    }
    if (a.k === "rien") return a;
    if (nom === "longueur") return a.k === "texte" ? nombre(serre(a.v).length) : impossible;
    if (nom === "nombre_dans") {
      const m = a.k === "texte" ? /\d+/u.exec(mots(a.v)) : null;
      return m ? nombre(m[0]) : a.k === "nombre" ? a : impossible;
    }
    const p = this.enPeriode(a);
    if (!p) return impossible;
    switch (nom) {
      case "debut":
        return { k: "date", v: p.de };
      case "fin":
        return { k: "date", v: p.a };
      case "fin_de_mois":
        return { k: "date", v: finDuMoisDe(Number(p.a.slice(0, 4)), Number(p.a.slice(5, 7))) };
      case "annee":
        return nombre(p.a.slice(0, 4));
      case "jour":
        return nombre(p.a.slice(8, 10));
      case "jours": {
        const q = b ? this.enPeriode(b) : null;
        if (!q) return b?.k === "rien" ? b : impossible;
        return nombre((Date.parse(q.a) - Date.parse(p.a)) / 86_400_000);
      }
      case "plus_jours":
      case "plus_mois": {
        if (b?.k !== "nombre" || !b.v.isInteger()) return impossible;
        const n = b.v.toNumber();
        return { k: "date", v: nom === "plus_jours" ? plusJours(p.a, n) : plusMois(p.a, n) };
      }
      default:
        throw new Error(`regle.valeur_attendue: ${nom}`);
    }
  }

  /** The rows an aggregate walks: ours, or those of each linked document. */
  private *parcours(
    noeuds: readonly Noeud[],
    place: Place,
  ): Generator<Place | Inconnue, void, undefined> {
    let lie: Champ | null = null;
    for (const n of noeuds)
      parcourir(n, (x) => {
        if (x.n === "champ" && x.grille !== null) lie ??= x;
      });
    const de = lie as Champ | null;
    if (!de) {
      const rangs = this.rangees(noeuds, this.c.piece, null);
      for (const rang of rangs) yield { ...place, rang };
      if (rangs.length === 0) yield { ...place, rang: null };
      return;
    }
    const { liees, raison } = this.liens(de, place);
    if (liees.length === 0) yield inconnue(raison);
    for (const l of liees) {
      const rangs = this.rangees(noeuds, l.piece, de.grille).filter((r) => l.rangs?.has(r) ?? true);
      const lieA = (r: ReadonlySet<number> | null): Place => ({
        ...place,
        liees: new Map([...place.liees, [de.grille!, { piece: l.piece, rangs: r }]]),
      });
      for (const r of rangs) yield lieA(new Set([r]));
      if (rangs.length === 0) yield lieA(l.rangs);
    }
  }

  private somme(
    nom: "somme" | "total",
    terme: Noeud,
    condition: Noeud | null,
    place: Place,
  ): Valeur | Inconnue {
    const champLie = this.grilleDe(terme);
    const plusieurs = champLie !== null && !place.liees.has(champLie.grille!);
    if (nom === "total" && champLie && this.liens(champLie, place).liees.length > 1)
      return inconnue(`plusieurs_pieces:${champLie.grille!}`);
    let v = D(0);
    let tolerance = D(0);
    let suppose = false;
    const reserves: Raison[] = [];
    const noeuds = condition ? [terme, condition] : [terme];
    for (const ici of this.parcours(noeuds, place)) {
      if ("k" in ici) return ici;
      if (condition) {
        const c = this.verite(condition, ici);
        if (c.t === "inconnu") return inconnue(...c.raisons);
        if (c.t !== "vrai") continue;
      }
      const t =
        terme.n === "champ" ? this.toutes(terme, condition !== null, ici) : this.valeur(terme, ici);
      if (estInconnue(t)) return t;
      if (t.k !== "nombre") return inconnue("calcul_impossible");
      v = v.plus(t.v);
      tolerance =
        terme.n === "champ"
          ? tolerance.gt(t.tolerance)
            ? tolerance
            : t.tolerance
          : tolerance.plus(t.tolerance);
      suppose ||= t.borne === "suppose";
      reserves.push(...t.reserves);
    }
    if (suppose) return nombre(v, { tolerance, borne: "suppose", reserves: unique(reserves) });
    if (plusieurs && nom === "somme")
      return nombre(v, {
        tolerance,
        borne: "min",
        reserves: [`ensemble_incomplet:${champLie.grille!}`],
      });
    return nombre(v, { tolerance });
  }

  /**
   * Every reading of a field where we stand: a tax is printed once per rate. A cell left blank on
   * a row a condition keeps is a zero we suppose, so the sum may only confirm.
   */
  private toutes(champ: Champ, filtre: boolean, place: Place): Valeur | Inconnue {
    const lien = champ.grille === null ? null : place.liees.get(champ.grille);
    const piece = lien?.piece ?? this.c.piece;
    const lues =
      champ.grille !== null && !lien
        ? []
        : this.lues(piece, champ.code, lien ? null : place.rang, lien?.rangs ?? null);
    if (lues.length < 2) return this.valeur(filtre ? { ...champ, souple: true } : champ, place);
    if (lues.some((v) => !estSure(v))) return inconnue(`valeur_incertaine:${champ.code}`);
    const d = this.definition(piece.grille, champ.code);
    return lues
      .map((v) => this.valeurDe(v, d, piece, null))
      .reduce((x, y) => this.calcul("+", x, y));
  }

  private grilleDe(n: Noeud): Champ | null {
    let trouve: Champ | null = null;
    parcourir(n, (x) => {
      if (x.n === "champ" && x.grille !== null) trouve ??= x;
    });
    return trouve;
  }

  private compter(terme: Noeud, condition: Noeud | null, place: Place): Valeur | Inconnue {
    if (terme.n !== "champ" || terme.grille !== null) throw new Error("regle.champ_attendu");
    const rangs = this.rangees([terme], this.c.piece, null);
    if (rangs.length === 0) return inconnue(`champ_non_lu:${terme.code}`);
    let n = 0;
    for (const rang of rangs) {
      const c = condition ? this.verite(condition, { ...place, rang }) : VRAI;
      if (c.t === "inconnu") return inconnue(...c.raisons);
      if (c.t === "vrai") n += 1;
    }
    let suppose = false;
    if (condition)
      parcourir(condition, (x) => {
        suppose ||= x.n === "appel" && x.nom === "vide";
      });
    // A blank cell is not proof that nothing was printed: the count may only confirm.
    return suppose
      ? nombre(n, { borne: "suppose", reserves: [`valeur_supposee:${terme.code}`] })
      : nombre(n);
  }
}

/** The issue of a rule on a document. */
export function juger(regle: Noeud, contexte: Contexte): Jugement {
  const v = new Juge(contexte).verite(regle, { rang: null, liees: new Map() });
  switch (v.t) {
    case "vrai":
      return { issue: "respectee", raisons: [] };
    case "faux":
      return { issue: "contredite", raisons: [] };
    case "sans_objet":
      return { issue: "sans_objet", raisons: [] };
    case "inconnu":
      return { issue: "non_evaluable", raisons: v.raisons };
  }
}
