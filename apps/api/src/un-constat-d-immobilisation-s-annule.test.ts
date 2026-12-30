/**
 * Un constat passé à tort s'annule : son écriture est contre-passée, le registre l'oublie, et le bien
 * repart exactement comme avant. Le dernier d'abord, avec un motif, par qui peut constater, et jamais
 * dans un exercice clos ni dans un mois de TVA déjà déclaré avec la cession.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/un-constat-d-immobilisation-s-annule.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { AnnulationDeConstat, Asset } from "@malica/socle/ports/repositories";

import {
  BASE_CONFIGUREE,
  monterUneSociete,
  saisirLaClotureDEssai,
  type SocieteDEssai,
} from "./circuit-d-essai.ts";
import { fermerLePool, sousIdentiteDuServeur } from "./db.ts";

const MOTIF = "Durée du bien saisie à tort";

describe("annuler un constat d'immobilisation", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let categorie: string;

  const creer = (label: string, miseEnService: string, valeurBrute = "12000.000") =>
    s.fait("amel", "immo.createAsset", {
      tenantId: s.pme,
      entityId: null,
      categoryId: categorie,
      label,
      miseEnService,
      valeurBrute,
      valeurResiduelle: "0.000",
      method: "lineaire",
      dureeAnnees: 4,
      coefficient: "1.0000",
      devise: "TND",
      packVersionId: s.pack,
    }) as Promise<string>;

  const doter = async (
    assetId: string,
    exercice: number,
    dotation: string,
    cumul: string,
    vnc: string,
  ) =>
    (
      (await s.fait("expert", "immo.constaterDotation", {
        assetId,
        exercice,
        months: 12,
        dotation,
        cumul,
        vnc,
        packVersionId: s.pack,
      })) as { dotationId: string }
    ).dotationId;

  /** De 9 000 à 4 000 : 5 000 de perte. */
  const deprecier = async (assetId: string, at: string) =>
    (
      (await s.fait("expert", "immo.constaterDepreciation", {
        assetId,
        at,
        vnc: "9000.000",
        valeurRecouvrable: "4000.000",
        mouvement: "5000.000",
        cumul: "5000.000",
        packVersionId: s.pack,
        note: "Panne du moteur",
      })) as { depreciationId: string }
    ).depreciationId;

  const sortir = async (
    assetId: string,
    at: string,
    plan: { mois: number; dotation: string; cumul: string },
    prixHt = "9000",
    tva = "1710",
  ) =>
    (
      (await s.fait("expert", "immo.sortir", {
        assetId,
        motif: "cede",
        at,
        exercice: Number(at.slice(0, 4)),
        ...plan,
        prixHt,
        tva,
        packVersionId: s.pack,
      })) as { sortieId: string }
    ).sortieId;

  const annuler = (constatId: string, motif = MOTIF, qui: "expert" | "amel" = "expert") =>
    s.fait(qui, "immo.annulerLeConstat", { constatId, motif });

  /** Tout ce que l'écran et les livres disent du bien : sa fiche, ses constats, ses soldes, son plan. */
  const etat = async (assetId: string) => {
    const biens = (await s.fait("expert", "immo.listAssets", s.pme)) as Asset[];
    const { rows: soldes } = await s.admin.query(
      `select l.account_code, e.exercice, sum(l.debit - l.credit)::text as solde
         from socle.ecritures e join socle.ecriture_lignes l on l.ecriture_id = e.id
         join immo.assets a on a.id = $1
        where e.tenant_id = a.tenant_id and e.status = 'booked'
          and e.libelle like '%' || a.label || '%'
        group by 1, 2 having sum(l.debit - l.credit) <> 0 order by 1, 2`,
      [assetId],
    );
    const { rows: plan } = await s.admin.query(
      `select exercice, dotation::text, cumul::text from app.plan_d_amortissement_au($1, '2040-12-31')`,
      [assetId],
    );
    return {
      fiche: biens.find((b) => b.id === assetId),
      dotations: await s.fait("expert", "immo.dotations", s.pme, assetId),
      depreciations: await s.fait("expert", "immo.depreciations", s.pme, assetId),
      cessions: ((await s.fait("expert", "immo.cessions", s.pme)) as { assetId: string }[]).filter(
        (c) => c.assetId === assetId,
      ),
      soldes,
      plan,
    };
  };

  before(async () => {
    s = await monterUneSociete(`annuler-immo-${Date.now()}`);
    await saisirLaClotureDEssai(s.admin, s.pme, s.gens.amel.id, "12-31");
    const { rows } = await s.admin.query<{ id: string }>(
      `select id from ref.immo_categories
        where pack_version_id = $1 and code = 'transport_de_personnes' and valid_to is null`,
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

  it("dotation, dépréciation, sortie : chacune défaite, le bien repart comme avant", async () => {
    const bien = await creer("Aller et retour", "2025-01-01");
    const neuf = await etat(bien);
    const dotation = await doter(bien, 2025, "3000.000", "3000.000", "9000.000");
    const dote = await etat(bien);
    const perte = await deprecier(bien, "2025-12-31");
    const deprecie = await etat(bien);
    // 4 000 sur 36 mois : 666,667 pour six.
    const sortie = await sortir(bien, "2026-06-30", {
      mois: 6,
      dotation: "666.666",
      cumul: "3666.666",
    });
    assert.equal((await etat(bien)).fiche?.status, "cede");

    await annuler(sortie);
    assert.deepEqual(await etat(bien), deprecie, "la sortie défaite, sa dotation comprise");
    await annuler(perte);
    assert.deepEqual(await etat(bien), dote, "la dépréciation défaite");
    await annuler(dotation);
    assert.deepEqual(await etat(bien), neuf, "la dotation défaite");

    // Le registre garde ce qui a été annulé, son motif et ses écritures.
    const annulations = (
      (await s.fait("expert", "immo.annulations", s.pme)) as AnnulationDeConstat[]
    ).filter((n) => n.assetId === bien);
    assert.deepEqual(
      annulations.map((n) => [n.nature, n.motif, n.ecritures.length]),
      [
        ["sortie", MOTIF, 4],
        ["depreciation", MOTIF, 2],
        ["dotation", MOTIF, 2],
      ],
    );
    // Sans constat, sa valeur se corrige à nouveau ; et l'exercice se redote.
    await s.fait("amel", "immo.updateAsset", {
      id: bien,
      label: "Aller et retour",
      miseEnService: "2025-01-01",
      valeurBrute: "8000.000",
      valeurResiduelle: "0.000",
      method: "lineaire",
      dureeAnnees: 4,
      coefficient: "1.0000",
      status: "en_service",
    });
    await doter(bien, 2025, "2000.000", "2000.000", "6000.000");
  });

  it("un bien doté sur l'ancien plan après une dépréciation se corrige, se dote et se vend", async () => {
    const bien = await creer("Ancien plan", "2024-01-01");
    await doter(bien, 2024, "3000.000", "3000.000", "9000.000");
    await deprecier(bien, "2024-12-31");
    // Une dotation d'avant : 3 000, comme si rien n'avait été déprécié.
    const { rows } = await s.admin.query<{ id: string }>(
      `with e as (
         insert into socle.ecritures (tenant_id, vis, journal, date_ecriture, devise, libelle,
                                      pack_version_id, status, created_by)
         values ($1, 'partage', 'OD', '2025-12-31', 'TND', 'Dotation 2025 — Ancien plan', $3,
                 'proposee', $4) returning id),
       l as (
         insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code, libelle,
                                            debit, credit)
         select $1, e.id, v.* from e, (values (1, '68112', 'Dotation', 3000, 0),
                                              (2, '282', 'Amortissements', 0, 3000)) v)
       insert into immo.dotations (tenant_id, asset_id, exercice, months, dotation, cumul, vnc,
                                   ecriture_id, pack_version_id, cloture)
       select $1, $2, 2025, 12, 3000, 6000, 6000, e.id, $3, '2025-12-31' from e returning id`,
      [s.pme, bien, s.pack, s.gens.expert.id],
    );
    await s.admin.query(
      `update socle.ecritures set status = 'booked', booked_by = $2, booked_at = now()
        where id = (select ecriture_id from immo.dotations where id = $1)`,
      [rows[0]!.id, s.gens.expert.id],
    );
    const vendre = () =>
      sortir(bien, "2026-06-30", { mois: 6, dotation: "666.666", cumul: "4999.999" });
    await assert.rejects(vendre(), /refus\.immo\.plan_non_recalcule/);

    await annuler(rows[0]!.id);
    await doter(bien, 2025, "1333.333", "4333.333", "7666.667");
    await vendre();
    assert.equal((await etat(bien)).fiche?.status, "cede");
  });

  it("le dernier constat s'annule d'abord, et une seule fois", async () => {
    const bien = await creer("Dans l'ordre", "2024-01-01");
    // Inscrites dans le désordre : c'est l'exercice qui range, pas l'heure du geste.
    const seconde = await doter(bien, 2025, "3000.000", "6000.000", "6000.000");
    const premiere = await doter(bien, 2024, "3000.000", "3000.000", "9000.000");
    await assert.rejects(
      annuler(premiere),
      /refus\.immo\.annulation\.dernier_d_abord.*31%2F12%2F2025/,
    );
    await annuler(seconde);
    await assert.rejects(annuler(seconde), /refus\.immo\.annulation\.deja/);
    await annuler(premiere);
  });

  it("deux annulations à la fois n'en font qu'une", async () => {
    const bien = await creer("Deux clics", "2025-01-01");
    const dotation = await doter(bien, 2025, "3000.000", "3000.000", "9000.000");
    const gestes = await Promise.allSettled([annuler(dotation), annuler(dotation)]);
    assert.deepEqual(gestes.map((g) => g.status).sort(), ["fulfilled", "rejected"]);
    const { rows } = await s.admin.query<{ n: number }>(
      `select count(*)::int as n from socle.ecritures r
         join immo.dotations d on d.ecriture_id = r.reverses_id where d.id = $1`,
      [dotation],
    );
    assert.equal(rows[0]!.n, 1);
  });

  it("un motif s'écrit", async () => {
    const bien = await creer("Sans motif", "2025-01-01");
    const dotation = await doter(bien, 2025, "3000.000", "3000.000", "9000.000");
    for (const motif of ["", "    ", "non"])
      await assert.rejects(annuler(dotation, motif), /refus\.charge\.motif_illisible/);
  });

  it("annule qui peut constater : la société dont un cabinet tient les livres ne fait ni l'un ni l'autre", async () => {
    const bien = await creer("Droits", "2025-01-01");
    const constater = () =>
      s.fait("amel", "immo.constaterDotation", {
        assetId: bien,
        exercice: 2025,
        months: 12,
        dotation: "3000.000",
        cumul: "3000.000",
        vnc: "9000.000",
        packVersionId: s.pack,
      });
    await assert.rejects(constater(), /refus\.inscription\.reservee_au_cabinet/);
    const dotation = await doter(bien, 2025, "3000.000", "3000.000", "9000.000");
    await assert.rejects(
      annuler(dotation, MOTIF, "amel"),
      /refus\.inscription\.reservee_au_cabinet/,
    );
  });

  it("l'écriture d'un constat ne se contre-passe pas seule, sans son constat", async () => {
    const bien = await creer("Au journal seul", "2025-01-01");
    await doter(bien, 2025, "3000.000", "3000.000", "9000.000");
    const { rows } = await s.admin.query<{ ecriture: string; motif: string }>(
      `select d.ecriture_id as ecriture, m.id as motif from immo.dotations d, ref.rejet_motifs m
        where d.asset_id = $1 and m.active limit 1`,
      [bien],
    );
    await assert.rejects(
      sousIdentiteDuServeur(s.gens.expert.id, (db) =>
        db.query(`select public.socle_ecriture_contre_passer($1, $2)`, [
          rows[0]!.ecriture,
          rows[0]!.motif,
        ]),
      ),
      /refus\.ecriture\.d_une_immobilisation/,
    );
  });

  /** Une échéance du dossier, faite. */
  const faite = (kind: string, period: string) =>
    s.admin.query(
      `insert into schedule.echeances (tenant_id, kind, label, period, due_date, pack_version_id,
                                       fait_le, fait_par)
       values ($1, $2, $2, $3, current_date, $4, current_date, $5)`,
      [s.pme, kind, period, s.pack, s.gens.expert.id],
    );

  it("la cession d'un mois de TVA déclaré ne s'annule plus ; sa dotation de décembre, si", async () => {
    const bien = await creer("TVA déclarée", "2025-01-01");
    const dotation = await doter(bien, 2025, "3000.000", "3000.000", "9000.000");
    const sortie = await sortir(bien, "2026-03-31", {
      mois: 3,
      dotation: "750.000",
      cumul: "3750.000",
    });
    await faite("TVA_PM", "2026-03");
    await assert.rejects(annuler(sortie), /refus\.immo\.annulation\.mois_declare.*03%2F2026/);

    const autre = await creer("Dotation de décembre", "2025-01-01");
    const deDecembre = await doter(autre, 2025, "3000.000", "3000.000", "9000.000");
    await faite("TVA_PM", "2025-12");
    await annuler(deDecembre);
    // Contre-passée à sa date : l'exercice 2025 n'en porte plus rien.
    assert.deepEqual((await etat(autre)).soldes, []);
    assert.ok(dotation);
  });

  it("un exercice clos ne se rouvre pas", async () => {
    const bien = await creer("Exercice clos", "2023-01-01");
    const dotation = await doter(bien, 2023, "3000.000", "3000.000", "9000.000");
    await faite("IS_PM", "2023");
    await assert.rejects(annuler(dotation), /refus\.immo\.annulation\.exercice_arrete.*2023/);
  });

  it("un bien de faible valeur se dote en entier, se défait, et retrouve sa durée au-dessus du seuil", async () => {
    const bien = await creer("Imprimante", "2026-01-15", "480.000");
    const fiche = async () => (await etat(bien)).fiche;
    assert.equal((await fiche())?.amortiEnUneFois, true);
    const dotation = await doter(bien, 2026, "480.000", "480.000", "0.000");
    await assert.rejects(
      s.fait("expert", "immo.constaterDepreciation", {
        assetId: bien,
        at: "2026-06-30",
        vnc: "0.000",
        valeurRecouvrable: "0.000",
        mouvement: "0.000",
        cumul: "0.000",
        packVersionId: s.pack,
        note: "Écran fendu",
      }),
      /refus\.immo\./,
    );
    await annuler(dotation);
    await s.fait("amel", "immo.updateAsset", {
      id: bien,
      label: "Imprimante",
      miseEnService: "2026-01-15",
      valeurBrute: "4800.000",
      valeurResiduelle: "0.000",
      method: "lineaire",
      dureeAnnees: 4,
      coefficient: "1.0000",
      status: "en_service",
    });
    assert.equal((await fiche())?.amortiEnUneFois, false);
    await doter(bien, 2026, "1200.000", "1200.000", "3600.000");
  });

  it("le seuil que la comptabilité a baissé est celui qui compte", async () => {
    await s.fait("expert", "parametrage.arreterReglagesComptables", {
      cabinetId: s.cabinet,
      portee: "dossier",
      porteeId: s.pme,
      packId: s.pack,
      depuis: "2026-01-01",
      valeurs: [{ code: "immobilisation.seuil", valeur: "300" }],
    });
    const seuil = (valeurBrute: string) =>
      s.fait("expert", "immo.seuilDeFaibleValeur", {
        tenantId: s.pme,
        packVersionId: s.pack,
        miseEnService: "2026-02-01",
        valeurBrute,
        devise: "TND",
      });
    assert.equal(await seuil("300.000"), "300.000");
    assert.equal(await seuil("300.001"), null);
    const bien = await creer("Sous le seuil de la loi", "2026-02-01", "480.000");
    assert.equal((await etat(bien)).fiche?.amortiEnUneFois, false);
  });
});
