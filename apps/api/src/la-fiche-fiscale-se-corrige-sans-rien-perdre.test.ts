/**
 * La fiche fiscale d'un dossier se corrige sans rien perdre : ce que l'appel ne donne pas reste,
 * une faute de frappe se reprend le jour même, et la clôture est un jour qui existe.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/la-fiche-fiscale-se-corrige-sans-rien-perdre.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import {
  BASE_CONFIGUREE,
  monterUneSociete,
  type Personne,
  type SocieteDEssai,
} from "./circuit-d-essai.ts";
import { fermerLePool } from "./db.ts";
import type { FicheCourante } from "@malica/socle/ports/repositories";

describe("la fiche fiscale se corrige", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  /** Chaque épreuve ouvre sa fiche un autre jour : elles ne se gênent pas. */
  let rang = 0;
  const unAutreJour = () => {
    rang += 1;
    return new Date(Date.UTC(2020, 0, rang)).toISOString().slice(0, 10);
  };

  const COMPLETE = {
    regimeImposition: "reel",
    regimeTva: "partiel",
    prorataTva: 60,
    secteur: "Commerce",
    debutActivite: "2019-03-01",
    clotureExercice: "06-30",
    formeJuridique: "morale",
    modeDepot: "electronique",
  };
  const etablir = (qui: Personne, validFrom: string, champs: Record<string, unknown>) =>
    s.fait(qui, "identite.etablirFiche", {
      tenantId: s.pme,
      source: "saisie",
      validFrom,
      ...champs,
    });
  const courante = async (qui: Personne) =>
    (await s.fait(qui, "identite.ficheCourante", s.pme)) as FicheCourante;

  before(async () => {
    s = await monterUneSociete(`fiche-${Date.now()}`);
  });
  after(async () => {
    try {
      await s?.fermer();
    } finally {
      await fermerLePool();
    }
  });

  for (const qui of ["expert", "amel"] as const) {
    describe(qui === "expert" ? "par la comptabilité" : "par la société", () => {
      it("une fiche complète se garde telle qu'elle est saisie", async () => {
        await etablir(qui, unAutreJour(), COMPLETE);
        const f = await courante(qui);
        assert.equal(f.regimeImposition, "reel");
        assert.equal(f.clotureExercice, "06-30");
        assert.equal(Number(f.prorataTva), 60);
      });

      it("ce que l'appel ne donne pas garde sa valeur", async () => {
        await etablir(qui, unAutreJour(), COMPLETE);
        await etablir(qui, unAutreJour(), { secteur: "Services" });
        const f = await courante(qui);
        assert.deepEqual(
          {
            regimeImposition: f.regimeImposition,
            regimeTva: f.regimeTva,
            prorataTva: f.prorataTva === null ? null : Number(f.prorataTva),
            secteur: f.secteur,
            debutActivite: f.debutActivite,
            clotureExercice: f.clotureExercice,
            formeJuridique: f.formeJuridique,
            modeDepot: f.modeDepot,
          },
          { ...COMPLETE, secteur: "Services" },
        );
      });

      it("un champ vidé exprès se vide", async () => {
        await etablir(qui, unAutreJour(), COMPLETE);
        await etablir(qui, unAutreJour(), { ...COMPLETE, secteur: null });
        assert.equal((await courante(qui)).secteur, null);
      });

      it("une saisie se corrige le jour même", async () => {
        const jour = unAutreJour();
        await etablir(qui, jour, { ...COMPLETE, clotureExercice: "11-30" });
        await assert.doesNotReject(etablir(qui, jour, { ...COMPLETE, clotureExercice: "12-31" }));
        const f = await courante(qui);
        assert.equal(f.clotureExercice, "12-31");
        assert.equal(f.validFrom, jour);
      });

      for (const cloture of ["12-31", "02-29", "04-30"])
        it(`la clôture ${cloture} est un jour qui existe : elle s'enregistre`, async () => {
          await etablir(qui, unAutreJour(), { ...COMPLETE, clotureExercice: cloture });
          assert.equal((await courante(qui)).clotureExercice, cloture);
        });

      for (const cloture of ["02-30", "02-31", "04-31", "06-31", "09-31", "11-31"])
        it(`la clôture ${cloture} n'existe pas : elle se refuse par sa clé`, async () => {
          await assert.rejects(
            etablir(qui, unAutreJour(), { ...COMPLETE, clotureExercice: cloture }),
            { message: /^refus\./ },
          );
        });
    });
  }

  describe("ce que la fiche refuse, ou règle seule", () => {
    const refuse = (champs: Record<string, unknown>, cle: string, jour = unAutreJour()) =>
      assert.rejects(etablir("expert", jour, champs), { message: new RegExp(`^refus\\.${cle}`) });

    it("devenue assujettie, la société n'a plus de prorata ; en donner un se refuse", async () => {
      await etablir("expert", unAutreJour(), COMPLETE);
      await etablir("expert", unAutreJour(), { regimeTva: "assujetti" });
      const f = await courante("expert");
      assert.deepEqual([f.regimeTva, f.prorataTva], ["assujetti", null]);
      await refuse({ regimeTva: "assujetti", prorataTva: 60 }, "fiche.prorata_sans_partiel");
    });

    it("une société devient une personne : ses champs de société partent, et inversement", async () => {
      await etablir("expert", unAutreJour(), {
        ...COMPLETE,
        formeSociete: "SNC",
        impositionSociete: "transparence",
        commissaireAuxComptes: true,
      });
      await etablir("expert", unAutreJour(), {
        formeJuridique: "physique",
        categorieIrpp: "commerce",
        optionForfait: false,
      });
      let f = await courante("expert");
      assert.deepEqual(
        [f.formeSociete, f.impositionSociete, f.commissaireAuxComptes, f.categorieIrpp],
        [null, null, null, "commerce"],
      );
      await etablir("expert", unAutreJour(), { formeJuridique: "morale" });
      f = await courante("expert");
      assert.deepEqual([f.categorieIrpp, f.optionForfait], [null, null]);
      await refuse({ categorieIrpp: "commerce" }, "fiche.champ_de_l_autre_forme");
      await refuse(
        { formeJuridique: "physique", formeSociete: "SARL" },
        "fiche.champ_de_l_autre_forme",
      );
    });

    it("une fiche ne prend pas effet avant celle en cours, ni avant le début d'activité", async () => {
      const jour = unAutreJour();
      const { validFrom } = await courante("expert");
      await refuse({ secteur: "Autre" }, "fiche.effet_avant_la_courante", "2019-06-01");
      await refuse({ secteur: "Autre", debutActivite: "2024-01-01" }, "date.trop_ancienne", jour);
      assert.equal((await courante("expert")).validFrom, validFrom);
    });

    it("une valeur que le référentiel ne connaît pas se refuse", () =>
      refuse(
        { formeJuridique: "physique", categorieIrpp: "inconnue" },
        "(fiche.valeur_inconnue|moteur)",
      ));

    it("sans date d'effet, la fiche prend effet au jour du dossier", async () => {
      await s.fait("expert", "identite.etablirFiche", { tenantId: s.pme, source: "saisie" });
      const { rows } = await s.admin.query<{ j: string }>(
        `select public.jour_du_dossier($1)::text as j`,
        [s.pme],
      );
      assert.equal((await courante("expert")).validFrom, rows[0]!.j);
    });
  });
});
