/**
 * The language of a grid rule: one line an accountant can read back, parsed into a tree.
 *
 *   total_ttc = total_ht + montant_tva + droit_timbre?
 *   si dit(statuts.forme_juridique, 'suarl') alors statuts.nombre_associes = 1
 *
 * `champ?` is an optional field (nothing printed counts as zero), `grille.champ` a field of a
 * linked document (the join is the one of `ref.grille_relations`, or written between brackets),
 * `$CODE` a dated parameter of `ref.fiscal_parameters`, `@matricule` a fact of the file.
 *
 * Pure: it knows no field, no grid and no threshold; the database names them.
 */

/** How a key of a join is read before it is compared. */
export type Grain = "annee" | "mois" | "trimestre";

export interface CleDeJointure {
  readonly champ: string;
  readonly grain: Grain | null;
  /** Shift before comparing: `exercice:annee-1` is the previous year, `periode_debut-1` the day before. */
  readonly decalage: number;
}

export interface EgaliteDeJointure {
  readonly source: CleDeJointure;
  readonly cible: CleDeJointure;
  /** `=` equal, `contient` the source text holds the target's, `contenu` the reverse. */
  readonly mode: "egal" | "contient" | "contenu";
}

/** Every clause must hold; in a clause, the first alternative both documents carry decides. */
export type Jointure = readonly (readonly EgaliteDeJointure[])[];

export type Comparateur = "=" | "<>" | "<=" | ">=" | "<" | ">";

export type Noeud =
  | { readonly n: "nombre"; readonly v: string }
  | { readonly n: "texte"; readonly v: string }
  | { readonly n: "parametre"; readonly code: string }
  | { readonly n: "fait"; readonly code: string }
  | {
      readonly n: "champ";
      readonly grille: string | null;
      readonly jointure: Jointure | null;
      readonly code: string;
      readonly souple: boolean;
      readonly grain: Grain | null;
    }
  | {
      readonly n: "grille";
      readonly grille: string;
      readonly jointure: Jointure | null;
    }
  | {
      readonly n: "calcul";
      readonly op: "+" | "-" | "*" | "/";
      readonly a: Noeud;
      readonly b: Noeud;
    }
  | { readonly n: "comparaison"; readonly op: Comparateur; readonly a: Noeud; readonly b: Noeud }
  | { readonly n: "et" | "ou"; readonly termes: readonly Noeud[] }
  | { readonly n: "non"; readonly a: Noeud }
  | {
      readonly n: "si";
      readonly condition: Noeud;
      readonly alors: Noeud;
      readonly sinon: Noeud | null;
    }
  | { readonly n: "appel"; readonly nom: string; readonly args: readonly Noeud[] };

/** Name of a function, and how many arguments it takes. */
const FONCTIONS: Readonly<Record<string, readonly [min: number, max: number]>> = {
  annee: [1, 1],
  aucune: [2, 2],
  chacune: [2, 2],
  chaque: [1, 1],
  commence: [2, 20],
  cours: [1, 1],
  croissant: [1, 1],
  dans: [2, 2],
  date_du: [3, 3],
  debut: [1, 1],
  dernier: [1, 1],
  distincts: [1, 5],
  dit: [2, 20],
  equilibre: [3, 3],
  existe: [1, 1],
  fin: [1, 1],
  fin_de_mois: [1, 1],
  forme: [2, 2],
  jour: [1, 1],
  jours: [2, 2],
  longueur: [1, 1],
  max: [2, 5],
  motif: [2, 2],
  nombre: [1, 2],
  nombre_dans: [1, 1],
  parmi: [2, 30],
  plus_jours: [2, 2],
  plus_mois: [2, 2],
  precedent: [1, 1],
  present: [1, 1],
  presents: [2, 20],
  solde: [2, 2],
  somme: [1, 2],
  total: [1, 2],
  unique: [1, 6],
  vide: [1, 1],
};

export class RegleIllisible extends Error {
  constructor(regle: string, position: number, attendu: string) {
    super(`regle.illisible: ${attendu} attendu à ${position} dans « ${regle} »`);
    this.name = "RegleIllisible";
  }
}

const JETON =
  /\s+|(\d+(?:\.\d+)?)|'([^']*)'|\$([A-Za-z_][A-Za-z0-9_]*)|@([a-z_]+)|([a-z][a-z0-9_]*)|(<>|<=|>=|~@|[=<>+\-*/(),.?:;[\]|~])/uy;

interface Jeton {
  readonly t: "nombre" | "texte" | "parametre" | "fait" | "mot" | "signe" | "fin";
  readonly v: string;
  readonly p: number;
}

function jetons(regle: string): Jeton[] {
  const sortie: Jeton[] = [];
  let p = 0;
  while (p < regle.length) {
    JETON.lastIndex = p;
    const m = JETON.exec(regle);
    if (!m) throw new RegleIllisible(regle, p, "un signe connu");
    const [tout, nombre, texte, parametre, fait, mot, signe] = m;
    if (nombre !== undefined) sortie.push({ t: "nombre", v: nombre, p });
    else if (texte !== undefined) sortie.push({ t: "texte", v: texte, p });
    else if (parametre !== undefined) sortie.push({ t: "parametre", v: parametre, p });
    else if (fait !== undefined) sortie.push({ t: "fait", v: fait, p });
    else if (mot !== undefined) sortie.push({ t: "mot", v: mot, p });
    else if (signe !== undefined) sortie.push({ t: "signe", v: signe, p });
    p += tout.length;
  }
  sortie.push({ t: "fin", v: "", p });
  return sortie;
}

const GRAINS: ReadonlySet<string> = new Set<Grain>(["annee", "mois", "trimestre"]);
const COMPARATEURS: ReadonlySet<string> = new Set<Comparateur>(["=", "<>", "<=", ">=", "<", ">"]);

class Lecteur {
  private i = 0;
  private readonly j: Jeton[];
  private readonly regle: string;
  constructor(regle: string) {
    this.regle = regle;
    this.j = jetons(regle);
  }
  private get c(): Jeton {
    return this.j[this.i]!;
  }
  private refuser(attendu: string): never {
    throw new RegleIllisible(this.regle, this.c.p, attendu);
  }
  private est(t: Jeton["t"], v?: string): boolean {
    return this.c.t === t && (v === undefined || this.c.v === v);
  }
  private prendre(t: Jeton["t"], v?: string): boolean {
    if (!this.est(t, v)) return false;
    this.i += 1;
    return true;
  }
  private exiger(t: Jeton["t"], v?: string): string {
    const pris = this.c.v;
    if (!this.prendre(t, v)) this.refuser(v ?? t);
    return pris;
  }
  finir<T>(v: T): T {
    if (!this.est("fin")) this.refuser("la fin");
    return v;
  }

  condition(): Noeud {
    if (this.prendre("mot", "si")) {
      const condition = this.disjonction();
      this.exiger("mot", "alors");
      const alors = this.condition();
      const sinon = this.prendre("mot", "sinon") ? this.condition() : null;
      return { n: "si", condition, alors, sinon };
    }
    return this.disjonction();
  }
  private disjonction(): Noeud {
    const termes = [this.conjonction()];
    while (this.prendre("mot", "ou")) termes.push(this.conjonction());
    return termes.length === 1 ? termes[0]! : { n: "ou", termes };
  }
  private conjonction(): Noeud {
    const termes = [this.negation()];
    while (this.prendre("mot", "et")) termes.push(this.negation());
    return termes.length === 1 ? termes[0]! : { n: "et", termes };
  }
  private negation(): Noeud {
    if (this.prendre("mot", "non")) return { n: "non", a: this.negation() };
    const a = this.somme();
    if (this.c.t !== "signe" || !COMPARATEURS.has(this.c.v)) return a;
    const op = this.exiger("signe") as Comparateur;
    return { n: "comparaison", op, a, b: this.somme() };
  }
  private somme(): Noeud {
    let a = this.produit();
    while (this.est("signe", "+") || this.est("signe", "-")) {
      const op = this.exiger("signe") as "+" | "-";
      a = { n: "calcul", op, a, b: this.produit() };
    }
    return a;
  }
  private produit(): Noeud {
    let a = this.atome();
    while (this.est("signe", "*") || this.est("signe", "/")) {
      const op = this.exiger("signe") as "*" | "/";
      a = { n: "calcul", op, a, b: this.atome() };
    }
    return a;
  }
  private atome(): Noeud {
    if (this.est("nombre")) return { n: "nombre", v: this.exiger("nombre") };
    if (this.est("texte")) return { n: "texte", v: this.exiger("texte") };
    if (this.est("parametre")) return { n: "parametre", code: this.exiger("parametre") };
    if (this.est("fait")) return { n: "fait", code: this.exiger("fait") };
    if (this.prendre("signe", "(")) {
      const v = this.condition();
      this.exiger("signe", ")");
      return v;
    }
    const mot = this.exiger("mot");
    if (this.prendre("signe", "(")) return this.appel(mot);
    if (this.prendre("signe", "[")) {
      const jointure = this.jointure();
      this.exiger("signe", "]");
      return this.prendre("signe", ".")
        ? this.champ(mot, jointure, this.exiger("mot"))
        : { n: "grille", grille: mot, jointure };
    }
    if (this.prendre("signe", ".")) return this.champ(mot, null, this.exiger("mot"));
    return this.champ(null, null, mot);
  }
  private champ(grille: string | null, jointure: Jointure | null, code: string): Noeud {
    const grain = this.grain();
    const souple = this.prendre("signe", "?");
    return { n: "champ", grille, jointure, code, souple, grain };
  }
  private grain(): Grain | null {
    if (!this.prendre("signe", ":")) return null;
    if (!GRAINS.has(this.c.v)) this.refuser("annee, mois ou trimestre");
    return this.exiger("mot") as Grain;
  }
  private appel(nom: string): Noeud {
    const arite = Object.hasOwn(FONCTIONS, nom) ? FONCTIONS[nom] : undefined;
    if (!arite) this.refuser(`une fonction connue (pas ${nom})`);
    const args: Noeud[] = [];
    do args.push(this.condition());
    while (this.prendre("signe", ","));
    this.exiger("signe", ")");
    if (args.length < arite[0] || args.length > arite[1])
      this.refuser(`${arite[0]} à ${arite[1]} arguments pour ${nom}`);
    // The first argument of these three names a grid, not a field.
    if (nom === "existe" || nom === "chacune" || nom === "aucune") {
      const g = args[0]!;
      if (g.n === "champ" && g.grille === null && !g.souple && g.grain === null)
        args[0] = { n: "grille", grille: g.code, jointure: null };
      else if (g.n !== "grille") this.refuser(`une grille en tête de ${nom}`);
    }
    return { n: "appel", nom, args };
  }

  jointure(): Jointure {
    const clauses: EgaliteDeJointure[][] = [];
    do {
      const alternatives: EgaliteDeJointure[] = [];
      do {
        const source = this.cle();
        const mode = this.prendre("signe", "=")
          ? "egal"
          : this.prendre("signe", "~@")
            ? "contenu"
            : this.prendre("signe", "~")
              ? "contient"
              : this.refuser("=, ~ ou ~@");
        alternatives.push({ source, cible: this.cle(), mode });
      } while (this.prendre("signe", "|"));
      clauses.push(alternatives);
    } while (this.prendre("signe", ";"));
    return clauses;
  }
  private cle(): CleDeJointure {
    const champ = this.exiger("mot");
    const grain = this.grain();
    const signe = this.prendre("signe", "-") ? -1 : this.prendre("signe", "+") ? 1 : 0;
    return { champ, grain, decalage: signe === 0 ? 0 : signe * Number(this.exiger("nombre")) };
  }
}

/** Refuses (`RegleIllisible`) a line it cannot read whole. */
export function lireLaRegle(texte: string): Noeud {
  const l = new Lecteur(texte);
  return l.finir(l.condition());
}

/** The join of a relation: `salarie_cnss=ligne_cnss | nom=ligne_nom ; periode:mois=periode:mois`. */
export function lireLaJointure(texte: string): Jointure {
  const l = new Lecteur(texte);
  return l.finir(l.jointure());
}

/** Visits every node, the joins' owners included. */
export function parcourir(noeud: Noeud, voir: (n: Noeud) => void): void {
  voir(noeud);
  switch (noeud.n) {
    case "calcul":
    case "comparaison":
      parcourir(noeud.a, voir);
      parcourir(noeud.b, voir);
      return;
    case "et":
    case "ou":
      for (const t of noeud.termes) parcourir(t, voir);
      return;
    case "non":
      parcourir(noeud.a, voir);
      return;
    case "si":
      parcourir(noeud.condition, voir);
      parcourir(noeud.alors, voir);
      if (noeud.sinon) parcourir(noeud.sinon, voir);
      return;
    case "appel":
      for (const a of noeud.args) parcourir(a, voir);
      return;
    default:
      return;
  }
}
