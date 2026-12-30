/**
 * Le lettrage des comptes de tiers : une facture soldée se lettre seule, une facture réglée en
 * partie attend, une contre-passation défait ce qu'elle annule, et l'export porte le code et la date.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/les-comptes-de-tiers-se-lettrent.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { LigneDeTiers, LignesDeTiers, RejetMotif } from "@malica/socle/ports/repositories";

import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import { fermerLePool, sousIdentiteDuServeur } from "./db.ts";
import { identite } from "./depots/identite.ts";

describe("les comptes de tiers se lettrent", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let compteId: string;
  let banqueDuPlan: string;
  let motifs: RejetMotif[];
  let n = 0;

  const facture = async (montant: string, compte = "401") => {
    const piece = await s.deposer("amel", "entite");
    await s.lire("amel", piece);
    await s.admin.query(
      `insert into capture.analyses
         (tenant_id, piece_id, extraction_id, pack_version_id, normalisation, controles, verdict, motifs)
       select x.tenant_id, x.piece_id, x.id, $2,
              jsonb_build_object('etat', 'tranche',
                'montants', jsonb_build_object('ttc', ($3::numeric * 1000)::bigint, 'tva', null)),
              '[{"controle":"essai","ok":true}]'::jsonb, 'à comptabiliser', '[{"motif":"essai"}]'::jsonb
         from capture.extractions x where x.piece_id = $1`,
      [piece, s.pack, montant],
    );
    await s.fait("amel", "collab.envoyer", piece);
    const ecriture = await s.priseEnCharge(piece, [
      { account_code: "601", libelle: "Achat", debit: montant, credit: "0", tax_code: "EXO" },
      { account_code: compte, libelle: "Fournisseur", debit: "0", credit: montant, tax_code: null },
    ]);
    return { piece, ecriture };
  };
  /** Une sortie d'argent sur le tiers, sans facture désignée. */
  const sortie = async (montant: string) => {
    const piece = await s.deposer("amel", "entite");
    await s.lire("amel", piece);
    await s.fait("amel", "collab.envoyer", piece);
    const ecriture = await s.priseEnCharge(piece, [
      { account_code: "401", libelle: "Fournisseur", debit: montant, credit: "0", tax_code: null },
      {
        account_code: banqueDuPlan,
        libelle: "Banque",
        debit: "0",
        credit: montant,
        tax_code: null,
      },
    ]);
    return { piece, ecriture };
  };
  /** Un virement du relevé règle une facture. */
  const regler = async (pieceId: string, montant: string) => {
    n += 1;
    const cle = `virement-${n}-${Date.now()}`;
    await s.fait("expert", "banque.importLines", {
      tenantId: s.pme,
      compteId,
      batchId: cle,
      lines: [
        {
          at: "2026-10-10",
          label: cle,
          montant: `-${montant}`,
          reference: null,
          idempotencyKey: cle,
        },
      ],
    });
    const lignes = (await s.fait("expert", "banque.lines", s.pme, compteId)) as Array<{
      id: string;
      label: string;
    }>;
    await s.fait("expert", "banque.reglerLesFactures", {
      ligneId: lignes.find((l) => l.label === cle)!.id,
      operation: null,
      corrige: false,
      reglements: [{ pieceId, paiementId: null, montant, retenue: null }],
    });
    const { rows } = await s.admin.query<{ id: string }>(
      `select id from socle.ecritures where piece_id = $1 and nature = 'reglement'
        order by booked_at desc limit 1`,
      [pieceId],
    );
    return rows[0]!.id;
  };
  const lire = async (qui: "expert" | "amel" = "expert") =>
    (await s.fait(qui, "tiers.lignesDuCompte", {
      tenantId: s.pme,
      sens: "facture_achat",
      lettrages: 100,
    })) as LignesDeTiers;
  const lignesDe = async (...ecritures: string[]): Promise<LigneDeTiers[]> => {
    const { lignes } = await lire();
    return ecritures.map((e) => lignes.find((l) => l.ecritureId === e)!);
  };
  const lettrer = (ligneIds: string[], qui: "expert" | "amel" = "expert") =>
    s.fait(qui, "tiers.lettrer", { tenantId: s.pme, ligneIds }) as Promise<string>;

  before(async () => {
    s = await monterUneSociete(`lettrage-${Date.now()}`);
    motifs = (await s.fait("expert", "supervision.motifs", "fr", "delettrage")) as RejetMotif[];
    const moyens = (await s.fait(
      "expert",
      "referentiel.moyensDePaiement",
      s.pack,
      "fr",
      "2026-10-10",
    )) as Array<{ code: string; tresorerieAccount: string | null }>;
    banqueDuPlan = moyens.find(
      (m) =>
        m.tresorerieAccount &&
        moyens.filter((x) => x.tresorerieAccount === m.tresorerieAccount).length > 1,
    )!.tresorerieAccount!;
    compteId = (await s.fait("expert", "banque.createAccount", {
      tenantId: s.pme,
      entityId: null,
      label: "Banque essai",
      devise: "TND",
      accountCode: banqueDuPlan,
    })) as string;
  });
  after(async () => {
    await s?.fermer();
    await fermerLePool();
  });

  it("une facture réglée se lettre seule, et l'export porte le code et la date", async () => {
    const f = await facture("300.000");
    const [avant] = await lignesDe(f.ecriture);
    assert.equal(avant!.lettrage, null);
    const r = await regler(f.piece, "300.000");
    const [a, b] = await lignesDe(f.ecriture, r);
    assert.equal(a!.lettrage?.code, "A");
    assert.equal(b!.lettrage?.id, a!.lettrage?.id);
    assert.equal(a!.lettrage?.origine, "automatique");

    const fec = (await s.fait(
      "expert",
      "exports.generer",
      s.cabinet,
      s.pme,
      "2026-10-01",
      "2026-10-31",
      "fec",
    )) as { contenu: string };
    const [entete, ...rangs] = fec.contenu.split("\r\n").map((l) => l.split("|"));
    const col = (nom: string) => entete!.indexOf(nom);
    const compte = rangs.filter((l) => l[col("CompteNum")] === "401");
    assert.equal(compte.length, 2);
    for (const l of compte) {
      assert.equal(l[col("EcritureLet")], "A");
      assert.equal(l[col("DateLet")], a!.lettrage!.le.replaceAll("-", ""));
    }
    for (const l of rangs.filter((x) => x.length > 1 && x[col("CompteNum")] !== "401"))
      assert.equal(l[col("EcritureLet")], "");
  });

  it("une facture réglée en partie attend, puis se lettre avec tous ses règlements", async () => {
    const f = await facture("500.000");
    const r1 = await regler(f.piece, "150.000");
    const partielles = await lignesDe(f.ecriture, r1);
    for (const l of partielles) {
      assert.equal(l.lettrage, null);
      assert.equal(l.partielle, true);
    }
    const r2 = await regler(f.piece, "350.000");
    const codes = (await lignesDe(f.ecriture, r1, r2)).map((l) => l.lettrage?.code);
    assert.deepEqual(codes, ["B", "B", "B"]);
  });

  it("un règlement contre-passé rouvre la facture, et se lettre avec sa contre-passation", async () => {
    const f = await facture("80.000");
    const r = await regler(f.piece, "80.000");
    const [avant] = await lignesDe(f.ecriture);
    assert.ok(avant!.lettrage);
    const { rows: motif } = await s.admin.query<{ id: string }>(
      `select id from ref.rejet_motifs where usage = 'contre_passation' order by code limit 1`,
    );
    const annule = await sousIdentiteDuServeur(s.gens.expert.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.socle_ecriture_contre_passer($1, $2) as id`,
        [r, motif[0]!.id],
      );
      return rows[0]!.id;
    });
    const [facture_, reglement, contre] = await lignesDe(f.ecriture, r, annule);
    assert.equal(facture_!.lettrage, null);
    assert.ok(reglement!.lettrage);
    assert.notEqual(reglement!.lettrage!.code, avant!.lettrage!.code);
    assert.equal(contre!.lettrage?.id, reglement!.lettrage!.id);
  });

  it("un avoir rattaché et le règlement du reste soldent la facture", async () => {
    const f = await facture("200.000");
    const avoir = await s.deposer("amel", "entite");
    await s.lire("amel", avoir);
    await s.fait("amel", "collab.envoyer", avoir);
    const ecritureDAvoir = await s.priseEnCharge(avoir, [
      { account_code: "401", libelle: "Fournisseur", debit: "50.000", credit: "0", tax_code: null },
      { account_code: "601", libelle: "Achat", debit: "0", credit: "50.000", tax_code: "EXO" },
    ]);
    const r = await regler(f.piece, "150.000");
    assert.equal((await lignesDe(f.ecriture))[0]!.lettrage, null);
    // La comptabilité désigne la facture de l'avoir, après coup.
    await s.admin.query(
      `insert into capture.avoirs_rattaches (tenant_id, piece_id, facture_piece_id, origine, cabinet_id, decide_par)
       values ($1, $2, $3, 'cabinet', $4, $5)`,
      [s.pme, avoir, f.piece, s.cabinet, s.gens.expert.id],
    );
    const ids = (await lignesDe(f.ecriture, ecritureDAvoir, r)).map((l) => l.lettrage?.id);
    assert.ok(ids[0]);
    assert.deepEqual(ids, [ids[0], ids[0], ids[0]]);
  });

  it("à la main : un total nul, un même compte, un même tiers, et qui tient les livres", async () => {
    const f = await facture("70.000");
    const trop = await sortie("60.000");
    const juste = await sortie("70.000");
    const autre = await facture("70.000", "404");
    const [lf, lt, lj, la] = await lignesDe(
      f.ecriture,
      trop.ecriture,
      juste.ecriture,
      autre.ecriture,
    );
    assert.equal(lf!.lettrage, null);

    await assert.rejects(lettrer([lf!.id, lt!.id]), /refus\.tiers\.lettrage_non_solde/);
    await assert.rejects(lettrer([la!.id, lj!.id]), /refus\.tiers\.lignes_non_lettrables/);
    await assert.rejects(lettrer([lf!.id]), /refus\.tiers/);
    await assert.rejects(lettrer([lf!.id, lj!.id], "amel"), /refus\.tiers\.lettrage_reserve/);
    await assert.rejects(lire("amel"), /refus\.introuvable\.dossier/);

    // Deux tiers différents ne se lettrent pas entre eux.
    await s.admin.query(
      `insert into capture.precisions (tenant_id, piece_id, champ, valeur, decided_by)
       values ($1, $2, 'issuer', 'TIERS UN', $4), ($1, $3, 'issuer', 'TIERS DEUX', $4)`,
      [s.pme, f.piece, juste.piece, s.gens.expert.id],
    );
    await assert.rejects(lettrer([lf!.id, lj!.id]), /refus\.tiers\.lettrage_entre_tiers/);

    const bon = await sortie("70.000");
    const [lb] = await lignesDe(bon.ecriture);
    const id = await lettrer([lf!.id, lb!.id]);
    const [apres] = await lignesDe(f.ecriture);
    assert.equal(apres!.lettrage?.id, id);
    assert.equal(apres!.lettrage?.origine, "manuel");
    await assert.rejects(lettrer([lf!.id, lb!.id]), /refus\.tiers\.lignes_non_lettrables/);

    // Délettrer demande un motif, et une note quand le motif l'exige.
    const note = motifs.find((m) => m.requiresNote)!;
    const simple = motifs.find((m) => !m.requiresNote)!;
    const delettrer = (motifId: string, texte: string | null) =>
      s.fait("expert", "tiers.delettrer", { lettrageId: id, motifId, note: texte });
    await assert.rejects(delettrer(note.id, " "), /refus\.motif\.note_requise/);
    await delettrer(simple.id, null);
    await assert.rejects(delettrer(simple.id, null), /refus\.tiers\.deja_delettre/);
    assert.equal((await lignesDe(f.ecriture))[0]!.lettrage, null);

    // Le code défait n'est jamais redonné.
    const id2 = await lettrer([lf!.id, lb!.id]);
    const { rows } = await s.admin.query<{ code: string }>(
      `select code from tiers.lettrages where id = any ($1::uuid[]) order by rang`,
      [[id, id2]],
    );
    assert.equal(new Set(rows.map((r) => r.code)).size, 2);
  });

  it("une vente sans client nommé reste sans nom : la société n'est pas son propre client", async () => {
    const piece = await s.deposer("amel", "entite");
    await s.lire("amel", piece);
    await s.admin.query(`update capture.pieces set document_kind = 'facture_vente' where id = $1`, [
      piece,
    ]);
    const tiers = async () =>
      (
        await s.admin.query<{ cle: string | null; nom: string | null }>(
          `select cle, nom from app.tiers_de_la_piece($1)`,
          [piece],
        )
      ).rows[0]!;
    // Sur une vente, l'émetteur dit est la société qui vend.
    await s.admin.query(
      `insert into capture.precisions (tenant_id, piece_id, champ, valeur, decided_by)
       values ($1, $2, 'issuer', 'La Société', $3)`,
      [s.pme, piece, s.gens.expert.id],
    );
    assert.deepEqual(await tiers(), { cle: null, nom: null });

    await s.admin.query(
      `insert into capture.precisions (tenant_id, piece_id, champ, valeur, decided_by)
       values ($1, $2, 'client', 'Client Essai', $3)`,
      [s.pme, piece, s.gens.expert.id],
    );
    assert.deepEqual(await tiers(), { cle: "client essai", nom: "Client Essai" });
  });

  it("les autres avoirs et les immobilisations se lettrent dans la famille de leur tiers", async () => {
    const { rows } = await s.admin.query<{ role: string; sens: string | null }>(
      `select b.role_code as role, app.sens_du_compte_de_tiers(b.pack_version_id, b.account_code) as sens
         from ref.role_bindings b
        where b.pack_version_id = $1
          and b.role_code in ('FOURNISSEUR_AUTRES_AVOIRS', 'FOURNISSEUR_IMMOBILISATIONS_AUTRES_AVOIRS',
                              'CLIENT_AUTRES_AVOIRS')
        order by b.role_code`,
      [s.pack],
    );
    assert.deepEqual(rows, [
      { role: "CLIENT_AUTRES_AVOIRS", sens: "facture_vente" },
      { role: "FOURNISSEUR_AUTRES_AVOIRS", sens: "facture_achat" },
      { role: "FOURNISSEUR_IMMOBILISATIONS_AUTRES_AVOIRS", sens: "facture_achat" },
    ]);
  });

  it("ce qu'une personne a délettré ne se relettre pas tout seul", async () => {
    const f = await facture("90.000");
    const r = await regler(f.piece, "90.000");
    const [l] = await lignesDe(f.ecriture);
    await s.fait("expert", "tiers.delettrer", {
      lettrageId: l!.lettrage!.id,
      motifId: motifs.find((m) => !m.requiresNote)!.id,
      note: null,
    });
    await s.admin.query(`select app.lettrer_la_facture($1)`, [f.piece]);
    for (const x of await lignesDe(f.ecriture, r)) assert.equal(x.lettrage, null);
  });

  it("chaque lettrage en cours tombe à zéro, et rien ne se réécrit", async () => {
    const { rows } = await s.admin.query(
      `select x.lettrage_id from tiers.lettrage_lignes x join socle.ecriture_lignes l on l.id = x.ligne_id
        where x.tenant_id = $1 group by x.lettrage_id
       having sum(l.debit - l.credit) <> 0 or count(distinct l.account_code) <> 1`,
      [s.pme],
    );
    assert.equal(rows.length, 0);
    await assert.rejects(
      s.admin.query(`update tiers.lettrages set code = 'ZZ' where tenant_id = $1`, [s.pme]),
    );
  });

  it("mandat terminé : la comptabilité relit ce qu'elle a pris en charge, et ne touche plus à rien", async () => {
    const f = await facture("81.000");
    const r = await sortie("81.000");
    const [lf, lr] = await lignesDe(f.ecriture, r.ecriture);
    await sousIdentiteDuServeur(s.gens.amel.id, (db) =>
      identite.revoquerMandat(db, s.pme, "Je change de comptabilité"),
    );
    const { lignes } = await lire();
    assert.ok(lignes.some((l) => l.id === lf!.id));
    assert.ok(lignes.some((l) => l.lettrage !== null));
    await assert.rejects(lettrer([lf!.id, lr!.id]), /refus\./);
    // Ce que la comptabilité suivante lettre ne se lit pas dans l'archive.
    await s.admin.query(`select app.lettrage_poser($1, '401', $2, 'automatique')`, [
      s.pme,
      [lf!.id, lr!.id],
    ]);
    const [apres] = await lignesDe(f.ecriture);
    assert.equal(apres!.lettrage, null);
  });
});
