/**
 * Les écritures partent en lots numérotés, et leur import se confirme (13 décembre 2026).
 *
 * Le comptable coche des écritures et génère un lot : le fichier ne porte qu'elles, le lot
 * prend le numéro suivant du cabinet, et chaque écriture dit son dernier lot. Retélécharger
 * reconstruit le même fichier sans nouveau lot. Confirmer l'import, une fois : tout accepté,
 * ou certaines rejetées avec leur motif (import partiel). Un étranger au cabinet ne génère
 * ni ne confirme rien.
 *
 * Le cabinet décrit le format d'import de son propre logiciel (séparateur, décimale, date,
 * colonnes) : un lot peut sortir dans ce format, et il fige la définition qu'il a suivie.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/les-ecritures-partent-en-lots.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type {
  ChampDImport,
  DocumentComptable,
  EcritureALExporter,
  FormatDImport,
  LotDEcritures,
} from "@malica/socle/ports/repositories";

import {
  BASE_CONFIGUREE,
  monterUneSociete,
  type Personne,
  type SocieteDEssai,
} from "./circuit-d-essai.ts";
import { fermerLePool } from "./db.ts";

const DU = "2026-01-01";
const AU = "2026-12-31";

describe("les écritures partent en lots", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let premiere: string;
  let seconde: string;
  const pieceDe = new Map<string, string>();

  before(async () => {
    s = await monterUneSociete(`lots-${Date.now()}`);
    const inscrire = async () => {
      const piece = await s.deposer("amel", "entite");
      await s.lire("amel", piece);
      await s.fait("amel", "collab.envoyer", piece);
      const ecriture = await s.priseEnCharge(piece);
      pieceDe.set(ecriture, piece);
      return ecriture;
    };
    premiere = await inscrire();
    seconde = await inscrire();
  });
  after(async () => {
    await s.fermer();
    await fermerLePool();
  });

  const aExporter = async () =>
    (await s.fait(
      "expert",
      "exports.ecrituresALexporter",
      s.cabinet,
      s.pme,
      DU,
      AU,
    )) as EcritureALExporter[];
  const lots = async () =>
    (await s.fait("expert", "exports.lots", s.cabinet, s.pme)) as LotDEcritures[];
  const generer = (ecritures: string[], format = "fec") =>
    s.fait("expert", "exports.genererLot", s.cabinet, s.pme, DU, AU, format, ecritures) as Promise<{
      contenu: string;
      numero: number;
      nomDeFichier: string;
      empreinte: string;
    }>;

  it("numérote les lots, ne met dans le fichier que les écritures cochées, et suit l'import", async () => {
    const avant = await aExporter();
    assert.deepEqual(
      avant
        .filter((e) => [premiere, seconde].includes(e.id))
        .map((e) => e.lot)
        .sort(),
      [null, null],
      "jamais exportées",
    );
    assert.match(avant[0]!.montant, /^\d+\.\d+$/);

    const un = await generer([premiere]);
    const lignesDuFichier = un.contenu.trimEnd().split("\r\n").slice(1);
    assert.equal(lignesDuFichier.length, 2, "les deux lignes de la seule écriture cochée");
    assert.match(un.nomDeFichier, new RegExp(`-lot-${String(un.numero).padStart(3, "0")}\\.txt$`));

    const deux = await generer([premiere, seconde], "csv_ecritures");
    assert.equal(deux.numero, un.numero + 1, "les numéros se suivent");

    const apres = await aExporter();
    assert.deepEqual(
      [premiere, seconde].map((id) => apres.find((e) => e.id === id)!.lot),
      [deux.numero, deux.numero],
      "chaque écriture dit son dernier lot",
    );

    let liste = await lots();
    assert.deepEqual(
      liste.map((l) => [l.numero, l.statut, l.ecritures]),
      [
        [deux.numero, "exportee", 2],
        [un.numero, "exportee", 1],
      ],
    );

    // Retélécharger : le même fichier, aucun lot nouveau.
    const encore = (await s.fait(
      "expert",
      "exports.retelechargerLot",
      s.cabinet,
      liste[1]!.id,
    )) as {
      identique: boolean;
      empreinte: string;
    };
    assert.equal(encore.identique, true);
    assert.equal(encore.empreinte, un.empreinte);
    assert.equal((await lots()).length, 2);

    // Import partiel : la seconde rejetée, avec son motif.
    await assert.rejects(
      s.fait("expert", "exports.confirmerImport", liste[0]!.id, [seconde], ""),
      /refus\.lot\.motif/,
    );
    await assert.rejects(
      s.fait("expert", "exports.confirmerImport", liste[1]!.id, [seconde], "hors du lot"),
      /refus\.introuvable\.ecriture/,
    );
    assert.deepEqual(
      await s.fait(
        "expert",
        "exports.confirmerImport",
        liste[0]!.id,
        [seconde],
        "compte 401 absent",
      ),
      { deja: false },
    );
    assert.deepEqual(
      await s.fait("expert", "exports.confirmerImport", liste[0]!.id, [], null),
      { deja: true },
      "l'issue se constate une fois",
    );
    assert.deepEqual(await s.fait("expert", "exports.confirmerImport", liste[1]!.id, [], null), {
      deja: false,
    });

    liste = await lots();
    assert.deepEqual(
      liste.map((l) => [l.statut, l.acceptees, l.rejetees]),
      [
        ["partielle", 1, 1],
        ["confirmee", 1, 0],
      ],
    );
    const fin = await aExporter();
    const rejetee = fin.find((e) => e.id === seconde)!;
    assert.equal(rejetee.acceptee, false);
    assert.equal(rejetee.motif, "compte 401 absent");
    assert.equal(fin.find((e) => e.id === premiere)!.acceptee, true);

    // La bibliothèque dit « Comptabilisée » de la seule pièce dont l'écriture est acceptée.
    const documents = (await s.fait(
      "expert",
      "supervision.documents",
      s.cabinet,
      s.pme,
      null,
    )) as DocumentComptable[];
    const dit = (ecriture: string) =>
      documents.find((d) => d.id === pieceDe.get(ecriture))?.comptabilisee;
    assert.deepEqual([dit(premiere), dit(seconde)], [true, false]);
  });

  it("refuse un lot hors mandat, vide, d'un format inconnu ou d'une écriture d'ailleurs", async () => {
    await assert.rejects(
      s.fait("amel", "exports.genererLot", s.cabinet, s.pme, DU, AU, "fec", [premiere]),
      /refus\.introuvable\.cabinet/,
    );
    await assert.rejects(generer([premiere], "csv_plan"), /refus\.export\.format_absent/);
    await assert.rejects(generer([]), /refus\.(saisie\.mal_formee|introuvable\.ecriture)/);
    await assert.rejects(
      generer(["00000000-0000-4000-8000-000000000000"]),
      /refus\.introuvable\.ecriture/,
    );
    const { rows } = await s.admin.query<{ id: string }>(
      `select id from collab.lots_d_ecritures where tenant_id = $1 order by numero desc limit 1`,
      [s.cabinet],
    );
    await assert.rejects(
      s.fait("bilel", "exports.confirmerImport", rows[0]!.id, [], null),
      /refus\.introuvable\.lot/,
      "la société ne voit pas les lots du cabinet",
    );
  });
  it("sort un lot dans le format décrit par le cabinet, et le fige", async () => {
    const champs = (await s.fait("expert", "exports.champsDImport", "ar")) as ChampDImport[];
    assert.equal(champs[0]!.code, "journal");
    assert.ok(
      champs.every((c) => c.libelle && c.libelle !== c.code),
      "libellés traduits",
    );

    const format = {
      id: null,
      libelle: "Sage du cabinet",
      logiciel: "sage" as const,
      separateur: "tab" as const,
      decimale: "," as const,
      formatDate: "JJ/MM/AAAA" as const,
      entete: true,
      ecritureUneFois: true,
      colonnes: [
        { entete: "Journal", champ: "journal" },
        { entete: "Date", champ: "date" },
        { entete: "Compte", champ: "compte" },
        { entete: "Débit", champ: "debit" },
        { entete: "Crédit", champ: "credit" },
        { entete: "Réservé", champ: "vide" },
      ],
      colonnesDesContacts: null,
    };
    const enregistrer = (qui: Personne, f: Omit<typeof format, "id"> & { id: string | null }) =>
      s.fait(qui, "exports.enregistrerFormatDImport", s.cabinet, f) as Promise<string>;
    await assert.rejects(enregistrer("amel", format), /refus\.format_d_import\.reserve/);
    await assert.rejects(
      enregistrer("expert", { ...format, colonnes: [{ entete: "J", champ: "journal" }] }),
      /refus\.format_d_import\.montants/,
    );
    await assert.rejects(
      enregistrer("expert", {
        ...format,
        colonnes: [...format.colonnes, { entete: "X", champ: "x" }],
      }),
      /refus\.format_d_import\.colonnes/,
    );
    const id = await enregistrer("expert", format);
    const formats = (await s.fait(
      "expert",
      "exports.formatsDImport",
      s.cabinet,
    )) as FormatDImport[];
    assert.deepEqual(formats, [{ ...format, id }]);

    await assert.rejects(generer([premiere], "format_d_import"), /refus\.export\.format_absent/);
    const lot = (await s.fait(
      "expert",
      "exports.genererLot",
      s.cabinet,
      s.pme,
      DU,
      AU,
      "format_d_import",
      [premiere],
      id,
    )) as { contenu: string; nomDeFichier: string; numero: number; empreinte: string };
    assert.match(lot.nomDeFichier, /^ecritures-sage-.+-lot-\d{3}\.txt$/);
    const [entete, l1, l2, ...reste] = lot.contenu.split("\r\n");
    assert.equal(entete, "Journal\tDate\tCompte\tDébit\tCrédit\tRéservé");
    assert.deepEqual(reste, [""], "deux lignes, chacune close par CRLF");
    const [j1, d1, , deb1, cred1, vide1] = l1!.split("\t");
    const [j2, d2] = l2!.split("\t");
    assert.ok(j1 && /^\d{2}\/\d{2}\/\d{4}$/.test(d1!), "la date au format du logiciel");
    assert.equal(j2, "", "le journal ne s'écrit qu'à la première ligne");
    assert.equal(d2, "");
    assert.ok(
      [deb1, cred1].every((m) => /^\d+,\d+$/.test(m!)) &&
        [deb1, cred1].some((m) => /^0,0+$/.test(m!)),
      "virgule décimale, un seul côté porté",
    );
    assert.equal(vide1, "");

    // Le format change : le lot garde sa définition et se retélécharge à l'identique.
    await enregistrer("expert", { ...format, id, separateur: ";" as never });
    const liste = await lots();
    assert.equal(liste[0]!.formatDImport, "Sage du cabinet");
    const encore = (await s.fait(
      "expert",
      "exports.retelechargerLot",
      s.cabinet,
      liste[0]!.id,
    )) as {
      identique: boolean;
    };
    assert.equal(encore.identique, true);

    await s.fait("expert", "exports.archiverFormatDImport", id);
    assert.deepEqual(await s.fait("expert", "exports.formatsDImport", s.cabinet), []);
    await assert.rejects(
      s.fait(
        "expert",
        "exports.genererLot",
        s.cabinet,
        s.pme,
        DU,
        AU,
        "format_d_import",
        [premiere],
        id,
      ),
      /refus\.introuvable\.format_d_import/,
    );
  });
});
