/**
 * Une date saisie est une date possible : ni l'an 1, ni « infinity », ni un siècle trop loin. Le
 * début d'activité d'une fiche et son jour d'effet, la mise en service d'un bien, le jour d'un cours de change et celui
 * d'un procès-verbal se refusent par leur clé ; une date ordinaire passe.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/une-date-saisie-est-une-date-possible.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import { fermerLePool } from "./db.ts";

/** La société ouvre ce jour-là : sa fiche ne prend pas effet avant. */
const OUVERTURE = "2026-03-15";

describe("une date saisie est une date possible", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let categorie: string;

  const SAISIES: Array<{ quoi: string; saisir: (jour: string) => Promise<unknown> }> = [
    {
      quoi: "le début d'activité, saisi par la comptabilité",
      saisir: (jour) =>
        s.fait("expert", "identite.etablirFiche", {
          tenantId: s.pme,
          debutActivite: jour,
          source: "saisie",
          validFrom: OUVERTURE,
        }),
    },
    {
      quoi: "le début d'activité, saisi par la société",
      saisir: (jour) =>
        s.fait("amel", "identite.etablirFiche", {
          tenantId: s.pme,
          debutActivite: jour,
          source: "saisie",
          validFrom: OUVERTURE,
        }),
    },
    {
      quoi: "la mise en service d'un bien",
      saisir: (jour) =>
        s.fait("expert", "immo.createAsset", {
          tenantId: s.pme,
          entityId: null,
          vis: "partage",
          categoryId: categorie,
          label: "Bien daté",
          miseEnService: jour,
          valeurBrute: "12000.000",
          valeurResiduelle: "0.000",
          method: "lineaire",
          dureeAnnees: 4,
          coefficient: "1",
          devise: "TND",
          packVersionId: s.pack,
        }),
    },
    {
      quoi: "le jour d'un cours de change",
      saisir: (jour) =>
        s.fait("expert", "office.saisirUnCours", {
          orgId: s.cabinet,
          devise: "EUR",
          versDevise: "TND",
          date: jour,
          taux: "3.3456",
          tauxConfirme: "3.3456",
          unite: 1,
          source: "BCT",
        }),
    },
    {
      quoi: "le jour d'un procès-verbal",
      saisir: (jour) =>
        s.fait("expert", "collab.addPv", {
          cabinetTenantId: s.cabinet,
          clientTenantId: s.pme,
          at: jour,
          titre: "Réunion d'essai",
        }),
    },
    {
      // En dernier : une fiche ouverte trop loin ferme la porte aux suivantes.
      quoi: "le jour d'effet d'une fiche fiscale",
      saisir: (jour) =>
        s.fait("expert", "identite.etablirFiche", {
          tenantId: s.pme,
          regimeImposition: "reel",
          source: "saisie",
          validFrom: jour,
        }),
    },
  ];

  before(async () => {
    s = await monterUneSociete(`dates-${Date.now()}`);
    const { rows } = await s.admin.query<{ id: string }>(
      `select id from ref.immo_categories
        where pack_version_id = $1 and valid_to is null order by code limit 1`,
      [s.pack],
    );
    categorie = rows[0]!.id;
  });
  after(async () => {
    try {
      await s?.fermer();
    } finally {
      await fermerLePool();
    }
  });

  for (const { quoi, saisir } of SAISIES) {
    it(`${quoi} : une date ordinaire s'enregistre`, () => assert.doesNotReject(saisir(OUVERTURE)));
    for (const jour of ["0001-01-01", "2099-01-01", "9999-12-31", "infinity"])
      it(`${quoi} : ${jour} se refuse par sa clé`, () =>
        assert.rejects(saisir(jour), { message: /^refus\./ }));
  }

  it("une date possible mais surprenante s'admet avec un avertissement", async () => {
    const dire = async (champ: string, jour: string, debut: string | null) => {
      const { rows } = await s.admin.query<{ a: string | null }>(
        `select app.date_saisie_bornee($1, $2, $3::date, $4::date) as a`,
        [s.pme, champ, jour, debut],
      );
      return rows[0]!.a;
    };
    // Un bien apporté : mis en service avant l'activité. Une ligne de relevé de plus de dix ans.
    assert.equal(await dire("immo.mise_en_service", "2019-05-01", "2020-01-01"), "avant_le_debut");
    assert.equal(await dire("immo.mise_en_service", "2020-05-01", "2020-01-01"), null);
    assert.equal(await dire("releve.operation", "2010-05-01", null), "ancienne");
    assert.equal(await dire("releve.operation", OUVERTURE, null), null);
  });
});
