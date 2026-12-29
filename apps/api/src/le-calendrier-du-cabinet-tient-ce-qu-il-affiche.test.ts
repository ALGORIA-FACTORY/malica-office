/**
 * Le calendrier du cabinet tient ce qu'il affiche : une obligation annuelle dite active, avec son
 * rappel, donne une échéance au dossier qu'elle vise ; et une échéance propre au cabinet posée un
 * jour qui n'est pas admis dit pourquoi.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/le-calendrier-du-cabinet-tient-ce-qu-il-affiche.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import { fermerLePool, sousIdentite } from "./db.ts";
import type { parametrage } from "./depots/parametrage.ts";
import { refusLisible } from "./refus.ts";

type Obligation = Awaited<ReturnType<typeof parametrage.calendrierCabinet>>[number];

describe("le calendrier du cabinet", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let calendrier: Obligation[];
  let derivees: Set<string>;

  before(async () => {
    s = await monterUneSociete(`calendrier-${Date.now()}`);
    // Une personne morale au réel, exercice civil, dépôt électronique.
    await s.fait("expert", "identite.etablirFiche", {
      tenantId: s.pme,
      regimeImposition: "reel",
      regimeTva: "assujetti",
      clotureExercice: "12-31",
      formeJuridique: "morale",
      modeDepot: "electronique",
      source: "saisie",
      validFrom: "2020-01-01",
    });
    // Treize mois : toute obligation annuelle y tombe au moins une fois.
    await sousIdentite(s.gens.expert.id, (db) =>
      db.query(
        `select public.echeances_deriver($1,
                  (plateforme.jour_de_la_plateforme() + interval '13 months')::date)`,
        [s.pme],
      ),
    );
    const { rows } = await s.admin.query<{ kind: string; annee: number }>(
      `select kind, extract(year from plateforme.jour_de_la_plateforme())::int as annee
         from schedule.echeances where tenant_id = $1`,
      [s.pme],
    );
    derivees = new Set(rows.map((r) => r.kind));
    calendrier = (await s.fait(
      "expert",
      "parametrage.calendrierCabinet",
      s.cabinet,
      rows[0]!.annee,
      "*",
    )) as Obligation[];
  });
  after(async () => {
    try {
      await s?.fermer();
    } finally {
      await fermerLePool();
    }
  });

  it("une obligation mensuelle active qui vise le dossier lui donne une échéance", () => {
    const retenue = calendrier.find((o) => o.code === "RS_PM_EDI");
    assert.equal(retenue?.active, true);
    assert.equal(retenue.mandats, 1);
    assert.ok(derivees.has("RS_PM_EDI"));
  });

  for (const code of ["IS_PM", "DECL_EMPLOYEUR"])
    it(`${code} : l'obligation ne se dit pas active sans donner d'échéance`, () => {
      const o = calendrier.find((x) => x.code === code);
      const promise = o !== undefined && o.active && o.mandats > 0;
      assert.ok(
        !promise || derivees.has(code),
        `« ${o?.libelle} » est active pour ${o?.mandats} mandat, rappel ${o?.rappelJours} jours avant, sans aucune échéance en treize mois`,
      );
    });

  const ajouter = (jour: number) =>
    s.fait("expert", "parametrage.creerObligationPropre", {
      tenantId: s.cabinet,
      libelle: `Rapport du ${jour}`,
      periodicite: "mensuelle",
      echeanceJour: jour,
      echeanceMois: null,
      regle: `Le ${jour} de chaque mois`,
      secteur: "*",
    });

  it("une échéance propre au cabinet le 28 s'ajoute", () => assert.doesNotReject(ajouter(28)));

  for (const jour of [29, 30, 31])
    it(`une échéance propre au cabinet le ${jour} s'ajoute, ou le refus dit pourquoi`, async () => {
      const refus = await ajouter(jour).then(
        () => null,
        (e: unknown) => refusLisible(e),
      );
      assert.notEqual(refus, "refus.moteur.une_valeur_non_admise");
    });
});
