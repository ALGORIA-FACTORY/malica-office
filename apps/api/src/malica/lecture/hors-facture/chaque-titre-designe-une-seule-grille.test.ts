/**
 * Chaque titre de la base, imprimé seul en tête d'une page, désigne sa grille et elle seule. Une forme
 * partagée par deux grilles ne désignerait rien ; une forme que le classeur ne sait pas lire non plus.
 * Les grilles qu'aucun titre ne distingue sont nommées ici, avec leur nombre.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import {
  grilleDuTitre,
  type ReglesDuTitre,
  type TitreDeGrille,
} from "./le-titre-designe-la-grille.ts";

const BASE = process.env["DATABASE_URL_ADMIN"];

/** Sans titre qui les distingue : nom de la banque, « Contrat de vente », ou « Facture ». */
const SANS_TITRE = [
  "cheque",
  "contrat_acquisition_immobilisation",
  "facture_acquisition_immobilisation",
  "facture_electronique",
  "facture_service_public",
  "ticket_tpe",
];

/** Le titre sur une ligne, un jeton par mot, dans le sens de son écriture. */
const imprimer = (titre: string) => {
  const mots = titre.split(" ");
  const arabe = /\p{Script=Arabic}/u.test(titre);
  return (arabe ? mots.toReversed() : mots).map((text, i) => ({
    page: 1,
    ordinal: i,
    text,
    x0: 0.1 + i * 0.08,
    x1: 0.17 + i * 0.08,
    y0: 0.05,
    y1: 0.07,
  }));
};

describe("chaque titre désigne une seule grille", { skip: !BASE }, () => {
  let pool: pg.Pool;
  let titres: TitreDeGrille[] = [];
  let regles: ReglesDuTitre;

  before(async () => {
    pool = new pg.Pool({ connectionString: BASE });
    titres = (
      await pool.query<TitreDeGrille>(
        `select code as grille, forme from ref.formes_des_valeurs
          where domaine in ('grille_du_titre', 'titre_de_la_grille') and valid_to is null
          order by code, forme`,
      )
    ).rows;
    const { rows } = await pool.query<ReglesDuTitre>(
      `select max(value_num) filter (where code = 'lecture.ecart_des_blocs_du_titre')::float8 as ecart,
              max(value_num) filter (where code = 'lecture.tolerance_de_hauteur_du_titre')::float8 as tolerance
         from ref.socle_params where valid_to is null`,
    );
    regles = rows[0]!;
  });
  after(() => pool?.end());

  it("imprimé seul en tête d'une page, il désigne la sienne", () => {
    assert.ok(titres.length > 200, `${titres.length} titres`);
    const ko = titres.flatMap(({ grille, forme }) => {
      const lue = grilleDuTitre(imprimer(forme), titres, regles);
      return lue === grille ? [] : [`« ${forme} » : ${grille}, lue ${lue}`];
    });
    assert.deepEqual(ko, []);
  });

  it("une grille sans titre est nommée ici", async () => {
    const connues = new Set(titres.map((t) => t.grille));
    const { rows } = await pool.query<{ code: string }>(
      "select distinct code from ref.grilles where valid_to is null order by code",
    );
    assert.deepEqual(
      rows.map((r) => r.code).filter((c) => !connues.has(c)),
      SANS_TITRE,
    );
  });
});
