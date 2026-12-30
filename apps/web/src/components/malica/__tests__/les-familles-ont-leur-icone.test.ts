/**
 * L'icône d'une famille est un nom en base, son dessin est au navigateur : un nom sans dessin
 * s'afficherait en point d'interrogation, sans que rien ne tombe.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { ICONES_DES_FAMILLES } from "@/lib/icones-des-familles";

const TABLE = "insert into ref.familles_bancaires (code, axe, rang, icone";
/** `('clients', 'motif', 1, 'users', …` : l'icône est la quatrième valeur. */
const LIGNE = /^\s*\('[^']+', '(?:motif|operation)', \d+, '([^']+)'/gm;
const MIGRATIONS = join(import.meta.dirname, "../../../../../../db/migrations");

describe("les icônes des familles bancaires", () => {
  it("se dessinent toutes, et aucune ne part au navigateur pour rien", () => {
    const enBase = new Set(
      readdirSync(MIGRATIONS)
        .map((f) => readFileSync(join(MIGRATIONS, f), "utf8"))
        .filter((sql) => sql.includes(TABLE))
        .flatMap((sql) => [...sql.matchAll(LIGNE)].map((m) => m[1]!)),
    );
    expect(enBase.size).toBeGreaterThan(0);
    expect(Object.keys(ICONES_DES_FAMILLES).sort()).toEqual([...enBase].sort());
  });
});
