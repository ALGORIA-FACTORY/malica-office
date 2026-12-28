/**
 * La recherche ne rend jamais un texte abrogé.
 *
 * ================================================= LE DÉFAUT QUI L'A FAIT NAÎTRE
 *
 * 4 octobre 2026, première question réelle posée depuis un téléphone : « le
 * taux de TVA en Tunisie en 2026 ». La recherche a rendu l'article 7 du Code
 * de la TVA dans sa version « du 2024-01-01 au 2025-01-01 » — périmée depuis
 * vingt-et-un mois — alors que la version en vigueur depuis le 1er janvier
 * 2026 était en base. Malica l'a vu, l'a dit dans son doute, et a refusé de
 * citer une source : certitude zéro, réponse retenue.
 *
 * La cause : `distinct on (article_id, langue_faisant_foi)` rendait UNE
 * VERSION PAR LANGUE. Les versions 2025 et 2026 n'ayant été ingérées qu'en
 * arabe, la dernière version française s'arrêtait en 2024 — et une question
 * posée en français la faisait gagner.
 *
 * ===================================================================== LA RÈGLE
 *
 * L'arabe fait foi. La recherche rend, par article, la version en vigueur à la
 * date demandée — toutes langues confondues — et jamais une autre. Un conseil
 * fiscal fondé sur un article abrogé est pire qu'un silence.
 *
 * ============================================================== CE TEST N'A PAS
 *
 * Besoin d'un modèle. Le vecteur est arbitraire : le classement par distance
 * n'a alors aucun sens, et c'est sans importance — ce qu'on éprouve ici, c'est
 * le FILTRE, pas le rang. Le test tourne donc en intégration continue comme
 * sur le poste. Là où le vrai corpus n'est pas chargé, il sème le petit droit
 * d'essai de `corpus-d-essai.ts` (les pièges du 4 octobre 2026, avec des
 * empreintes écrites à la main) et le retire à la fin : il ne se saute plus, et
 * il exige alors ce que le semis pose, pour ne pas se contenter d'un résultat vide.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import {
  CORPUS_CODE_D_ESSAI,
  retirerLeCorpusDEssai,
  semerLaRechercheDEssai,
  VECTEUR_DE_LA_QUESTION as VECTEUR_QUELCONQUE,
} from "./corpus-d-essai.ts";
import { corpus } from "./depots/corpus.ts";
import { aujourdhuiATunis } from "./malica/conseil/corpus.ts";
import { fermerLePool, horsRlsAuthentificationSeule } from "./db.ts";

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["DATABASE_URL_ADMIN"] && process.env["JWT_SECRET"],
);

/** Le droit d'essai a-t-il été semé ici (donc ses articles sont-ils attendus) ? */
let semee = false;
let admin: pg.Pool;

async function sousAuthenticated<T>(
  travail: (db: Parameters<typeof corpus.rechercherHybride>[0]) => Promise<T>,
): Promise<T> {
  return horsRlsAuthentificationSeule(async (db) => {
    await db.query("set local role authenticated");
    return travail(db);
  });
}

/** La recherche du conseil, sans seuil de distance : ici, c'est le filtre qu'on éprouve. */
const chercher = (db: Parameters<typeof corpus.rechercherHybride>[0], jour: string) =>
  corpus.rechercherHybride(db, {
    vecteur: VECTEUR_QUELCONQUE,
    mots: [],
    jour,
    nb: 20,
    distanceMax: 2,
    distanceMaxMots: 2,
  });

describe("la recherche dans le droit", { skip: !BASE_CONFIGUREE }, () => {
  before(async () => {
    admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });
    semee = await semerLaRechercheDEssai(admin);
  });

  after(async () => {
    await retirerLeCorpusDEssai(admin);
    await admin.end();
    await fermerLePool();
  });

  it("ne rend aucune version périmée, quelle que soit sa langue", async () => {
    const trouves = await sousAuthenticated((db) => chercher(db, aujourdhuiATunis()));

    const aujourdhui = new Date().toISOString().slice(0, 10);
    const perimes = trouves
      .filter((f) => f.validTo !== null && f.validTo <= aujourdhui)
      .map((f) => `${f.corpus} art. ${f.numero} — clos le ${f.validTo}`);

    assert.deepEqual(perimes, [], "la recherche a rendu du droit abrogé");
    // Le semis : l'article 7 n'a de version en vigueur qu'en arabe — c'est elle qui doit sortir.
    if (semee) {
      const sept = trouves.filter((f) => f.corpus === CORPUS_CODE_D_ESSAI && f.numero === "7");
      assert.deepEqual(
        sept.map((f) => [f.validFrom, f.validTo, f.langue]),
        [["2026-01-01", null, "ar"]],
      );
    }
  });

  it("ne mesure aucune distance tant qu'il reste une empreinte d'un autre modèle", async () => {
    if (!semee) return;
    const { rows } = await admin.query<{ id: string }>(
      `select p.id from agents.model_pricing p
        where p.role = 'embedding' and p.id <> all (array(select app.espace_du_corpus())) limit 1`,
    );
    assert.ok(rows[0], "les tarifs gardent l'encodeur d'avant");
    const poser = (tarif: string) =>
      admin.query(
        `update legal.chunks c set pricing_id = $1
           from legal.article_versions v join legal.articles a on a.id = v.article_id
          where v.id = c.article_version_id and a.corpus = $2`,
        [tarif, CORPUS_CODE_D_ESSAI],
      );
    const trouves = () => sousAuthenticated((db) => chercher(db, aujourdhuiATunis()));
    const { rows: actuel } = await admin.query<{ id: string }>(
      "select pricing_id as id from app.encodeur_du_corpus()",
    );
    assert.ok((await trouves()).length > 0);
    await poser(rows[0].id);
    try {
      // La note de doctrine, elle, est restée dans l'espace en vigueur : elle ne passe pas devant.
      assert.deepEqual(await trouves(), []);
    } finally {
      await poser(actuel[0]!.id);
    }
  });

  it("ne dit l'adresse de l'encodeur qu'au serveur", async () => {
    await assert.rejects(
      sousAuthenticated((db) => corpus.encodeur(db)),
      /refus\.reserve\.serveur/,
    );
    const e = await sousAuthenticated(async (db) => {
      await db.query("select set_config('malica.origine', 'serveur', true)");
      return corpus.encodeur(db);
    });
    assert.equal(e.dimensions, VECTEUR_QUELCONQUE.length);
    assert.ok(e.url.includes(`/${e.model}:`) && !e.url.includes("{"));
  });

  it("ne rend aucune version future", async () => {
    const trouves = await sousAuthenticated((db) => chercher(db, aujourdhuiATunis()));

    const aujourdhui = new Date().toISOString().slice(0, 10);
    const pasEncore = trouves
      .filter((f) => f.validFrom !== null && f.validFrom > aujourdhui)
      .map((f) => `${f.corpus} art. ${f.numero} — ouvre le ${f.validFrom}`);

    assert.deepEqual(pasEncore, []);
    // Le semis porte un article qui n'ouvre qu'en 2099 : il ne doit pas sortir.
    if (semee)
      assert.ok(!trouves.some((f) => f.corpus === CORPUS_CODE_D_ESSAI && f.numero === "11"));
  });

  it("rend un seul état par article : pas deux langues du même texte", async () => {
    const trouves = await sousAuthenticated((db) => chercher(db, aujourdhuiATunis()));

    const vus = new Map<string, number>();
    for (const f of trouves) {
      const cle = `${f.corpus}|${f.numero}`;
      vus.set(cle, (vus.get(cle) ?? 0) + 1);
    }
    const doubles = [...vus.entries()].filter(([, n]) => n > 1).map(([cle]) => cle);

    assert.deepEqual(doubles, []);
    // Le semis donne à l'article 7 quatre versions en deux langues : un seul état sort.
    if (semee) assert.equal(vus.get(`${CORPUS_CODE_D_ESSAI}|7`), 1);
  });

  it("à une date passée, rend l'état du droit de CETTE date", async () => {
    const jour = "2023-06-15";
    const trouves = await sousAuthenticated((db) => chercher(db, jour));

    const hors = trouves
      .filter(
        (f) =>
          (f.validFrom !== null && f.validFrom > jour) || (f.validTo !== null && f.validTo <= jour),
      )
      .map((f) => `${f.corpus} art. ${f.numero} — ${f.validFrom} → ${f.validTo ?? "ouvert"}`);

    assert.deepEqual(hors, [], `du droit hors de la date demandée (${jour})`);
    // Le semis : en juin 2023, l'article 7 se lisait dans sa version française de 2020 à 2024.
    if (semee) {
      const sept = trouves.filter((f) => f.corpus === CORPUS_CODE_D_ESSAI && f.numero === "7");
      assert.deepEqual(
        sept.map((f) => [f.validFrom, f.validTo, f.langue]),
        [["2020-01-01", "2024-01-01", "fr"]],
      );
    }
  });

  it("le texte consolidé précède la doctrine administrative", async () => {
    const trouves = await sousAuthenticated((db) => chercher(db, aujourdhuiATunis()));

    /*
     * Le 4 octobre 2026, « le taux de TVA en 2026 » a rendu ONZE notes
     * communes avant l'article 7 du Code de la TVA — qui arrivait douzième et
     * tombait donc hors du filet de six. Malica a répondu, honnêtement, qu'elle
     * n'avait pas la grille des taux : elle ne l'avait pas reçue.
     *
     * Une note commune dit ce que l'administration pense du texte ; le code dit
     * le texte. Quand les deux répondent, c'est le texte qui passe devant.
     */
    const estDoctrine = (corpusDuFragment: string) => corpusDuFragment.startsWith("NC-");

    /*
     * On n'exige pas que les deux natures soient présentes — avec un vecteur
     * arbitraire, elles ne le sont pas toujours. On exige que l'ordre soit
     * MONOTONE : une fois la doctrine commencée, plus aucun texte consolidé ne
     * revient derrière. C'est vrai quelle que soit la composition du résultat.
     */
    const fautifs: string[] = [];
    let doctrineVue = false;
    for (const f of trouves) {
      if (estDoctrine(f.corpus)) doctrineVue = true;
      else if (doctrineVue) fautifs.push(`${f.corpus} art. ${f.numero}`);
    }

    assert.deepEqual(fautifs, [], "du texte consolidé est relégué derrière de la doctrine");
    // Le semis met la note PLUS près de la question que le code : sans la règle, elle passerait
    // devant. Les deux natures doivent donc être présentes pour que l'ordre se prouve.
    if (semee) {
      assert.ok(trouves.some((f) => estDoctrine(f.corpus)));
      assert.ok(trouves.some((f) => f.corpus === CORPUS_CODE_D_ESSAI));
    }
  });
});
