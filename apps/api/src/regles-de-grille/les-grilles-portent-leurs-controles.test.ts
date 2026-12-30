/**
 * Chaque phrase des grilles a sa forme exécutable, ou la raison de n'en avoir pas.
 *
 *   — chaque règle, chaque condition de présence et chaque lien porte l'un ou l'autre, jamais rien ;
 *   — ce qui s'exécute se lit, ne nomme que des champs et des grilles qui existent, et un lien y mène ;
 *   — chaque valeur légale nommée existe en base ;
 *   — chaque règle a un exemple qu'elle respecte et un qu'elle contredit (`exemples.json`). Une règle
 *     qui ne sait que confirmer le dit : la liste est comptée ici, elle ne grandit pas en silence.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";

import { D } from "@malica/socle/domain/decimal";
import {
  juger,
  lireLaJointure,
  lireLaRegle,
  parcourir,
  type Noeud,
  type PieceLue,
} from "@malica/socle/engines/regles-de-grille/index";
import pg from "pg";

import { BASE_CONFIGUREE } from "../circuit-d-essai.ts";
import { lireLeCatalogue, liensDesRegles, type Catalogue } from "./catalogue.ts";

type Champs = Readonly<Record<string, string | Readonly<Record<string, string>>>>;
interface Cas {
  readonly piece: Champs;
  readonly liees?: Readonly<Record<string, readonly Champs[]>>;
}
interface Exemple {
  readonly parametres?: Readonly<Record<string, string>>;
  readonly juste: Cas | null;
  readonly faux: Cas | null;
}
type Exemples = Readonly<Record<string, Readonly<Record<string, Exemple>>>>;

const lire = <T>(nom: string): T =>
  JSON.parse(readFileSync(new URL(nom, import.meta.url), "utf8")) as T;
const { regles: exemplesDesRegles, champs: exemplesDesChamps } = lire<{
  regles: Exemples;
  champs: Exemples;
}>("./exemples.json");
const JOUR = "2026-06-30";

describe("les grilles portent leurs contrôles", { skip: !BASE_CONFIGUREE }, () => {
  let admin: pg.Pool;
  let catalogue: Catalogue;
  let textes: { genre: "regles" | "champs"; grille: string; code: string; texte: string }[] = [];

  before(async () => {
    admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });
    const db = await admin.connect();
    try {
      const { rows } = await db.query<{ id: string }>(
        `select id from ref.jurisdiction_packs where jurisdiction = 'TN' and version = '2026.1'`,
      );
      catalogue = await lireLeCatalogue(db, rows[0]!.id, JOUR);
      textes = (
        await db.query(
          `select 'regles' as genre, g.code as grille, p.code, p.controle as texte
             from ref.grille_preuves p join ref.grilles g on g.id = p.grille_id
            where p.controle is not null
           union all
           select 'champs', g.code, c.code, c.presence
             from ref.grille_champs c join ref.grilles g on g.id = c.grille_id
            where c.presence is not null
            order by 1, 2, 3`,
        )
      ).rows;
    } finally {
      db.release();
    }
  });
  after(() => admin.end());

  it("chaque règle à traduire, chaque condition et chaque lien a sa forme ou sa raison", async () => {
    const { rows } = await admin.query<{ quoi: string }>(
      `select 'règle ' || g.code || ' ' || p.code as quoi
         from ref.grille_preuves p join ref.grilles g on g.id = p.grille_id
        where p.expression is null and p.controle is null and p.sans_controle is null
       union all
       select 'condition ' || g.code || ' ' || c.code
         from ref.grille_champs c join ref.grilles g on g.id = c.grille_id
        where c.condition is not null and c.presence is null and c.sans_presence is null
       union all
       select 'lien ' || g.code || ' ' || r.vers
         from ref.grille_relations r join ref.grilles g on g.id = r.grille_id
        where r.jointure is null and r.sans_jointure is null`,
    );
    assert.deepEqual(
      rows.map((r) => r.quoi),
      [],
    );
  });

  it("tout ce qui s'exécute se lit et ne nomme que ce qui existe", async () => {
    const ko: string[] = [];
    const nommees = new Set<string>();
    const existe = (ou: string, grille: string, champ: string) => {
      if (!catalogue.definitions.get(grille)?.has(champ)) ko.push(`${ou} : ${grille}.${champ}`);
    };
    for (const { grille, code, texte } of textes) {
      const ou = `${grille} ${code}`;
      const regle = lireLaRegle(texte);
      const liens = liensDesRegles(grille, [regle], catalogue.relations);
      parcourir(regle, (n: Noeud) => {
        if (n.n === "parametre") nommees.add(n.code);
        if (n.n === "champ") existe(ou, n.grille ?? grille, n.code);
        if ((n.n === "champ" || n.n === "grille") && n.grille && !liens.has(n.grille))
          ko.push(`${ou} : aucun lien vers ${n.grille}`);
      });
    }
    const { rows: relations } = await admin.query<{
      grille: string;
      vers: string[];
      jointure: string;
    }>(
      `select g.code as grille, r.vers_grilles as vers, r.jointure
         from ref.grille_relations r join ref.grilles g on g.id = r.grille_id
        where r.jointure is not null`,
    );
    for (const r of relations)
      for (const clause of lireLaJointure(r.jointure)) {
        for (const e of clause) existe(`lien de ${r.grille}`, r.grille, e.source.champ);
        for (const vers of r.vers)
          if (!clause.some((e) => catalogue.definitions.get(vers)?.has(e.cible.champ)))
            ko.push(`lien ${r.grille} vers ${vers} : aucune clé`);
      }
    assert.deepEqual(ko, []);
    const { rows: valeurs } = await admin.query<{ code: string }>(
      "select distinct code from ref.fiscal_parameters where valeur_num is not null",
    );
    const arrivees = new Set(valeurs.map((v) => v.code));
    assert.deepEqual(
      [...nommees].filter((c) => !arrivees.has(c)).sort(),
      [],
      "une valeur légale s'ajoute à ref.fiscal_parameters, datée et sourcée, avant qu'une règle la nomme",
    );
  });

  it("une majorité des deux tiers atteinte juste est atteinte", () => {
    const deuxTiers = catalogue.parametres.get("CSC_SA_AGE_MAJORITE")!;
    assert.ok(deuxTiers.times(3000).lte(2000) && deuxTiers.times(3000).gt("1999.999"));
  });

  const piece = (id: string, grille: string, champs: Champs, cherchee: boolean): PieceLue => ({
    id,
    grille,
    exposant: 3,
    annonces: cherchee ? new Set() : null,
    valeurs: Object.entries(champs).flatMap(([champ, v]) =>
      (typeof v === "string"
        ? [[null, v] as const]
        : Object.entries(v).map(([rang, x]) => [Number(rang), x] as const)
      ).map(([rang, valeur]) => ({ champ, rang, instance: null, valeur, statut: "prouve" })),
    ),
  });
  const jouer = (grille: string, texte: string, exemple: Exemple, cas: Cas) =>
    juger(lireLaRegle(texte), {
      piece: piece("celle-ci", grille, cas.piece, true),
      definitions: catalogue.definitions,
      relations: catalogue.relations,
      pieces: new Map(
        Object.entries(cas.liees ?? {}).map(([g, l]) => [
          g,
          l.map((c, i) => piece(`${g}-${i}`, g, c, false)),
        ]),
      ),
      tronquees: new Set(),
      parametres: new Map(Object.entries(exemple.parametres ?? {}).map(([k, v]) => [k, D(v)])),
      faits: new Map([
        ["matricule", "1234567A/A/M/000"],
        ["nom", "Alpha Beta"],
        ["recue_le", "2026-06-28"],
      ]),
      formats: catalogue.formats,
      mois: catalogue.mois,
      glyphes: catalogue.glyphes,
      toleranceMineure: 1,
    }).issue;

  it("chaque règle accepte son exemple juste et refuse son exemple faux", () => {
    const ko: string[] = [];
    const unSeul = { confirme: 0, contredit: 0 };
    for (const { genre, grille, code, texte } of textes) {
      const ou = `${genre} ${grille} ${code}`;
      const e = (genre === "regles" ? exemplesDesRegles : exemplesDesChamps)[grille]?.[code];
      if (!e || (!e.juste && !e.faux)) {
        ko.push(`${ou} : aucun exemple`);
        continue;
      }
      if (genre === "regles" && !e.faux) unSeul.confirme += 1;
      if (genre === "regles" && !e.juste) unSeul.contredit += 1;
      if (e.juste) {
        const issue = jouer(grille, texte, e, e.juste);
        if (issue !== "respectee") ko.push(`${ou} : l'exemple juste rend ${issue}`);
      }
      if (e.faux) {
        const issue = jouer(grille, texte, e, e.faux);
        if (issue !== "contredite") ko.push(`${ou} : l'exemple faux rend ${issue}`);
      }
    }
    assert.deepEqual(ko, []);
    // Une existence se confirme, son absence ne se conclut pas ; une inexistence, l'inverse.
    assert.deepEqual(unSeul, { confirme: 16, contredit: 2 });
  });
});
