/**
 * L'état de rapprochement : du solde de la banque au solde comptable, chaque dinar d'écart est une
 * opération nommée, et l'état ne s'arrête que quand il ne reste rien d'inexpliqué.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/l-etat-de-rapprochement-se-prouve.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { RejetMotif, RapprochementDuCompte } from "@malica/socle/ports/repositories";
import { sommeDecimale } from "@malica/socle/somme-decimale";

import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import { fermerLePool, sousIdentiteDuServeur } from "./db.ts";

const AU = "2026-10-31";
type Saisi = { depart: string; soldeDepart: string; soldeBanque: string } | null;

describe("l'état de rapprochement se prouve", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let compteId: string;
  let banqueDuPlan: string;
  let n = 0;

  /** Une écriture inscrite qui mouvemente la banque : positif, l'argent entre. */
  const ecriture = async (montant: string, date: string, compte = banqueDuPlan) => {
    const piece = await s.deposer("amel", "entite");
    await s.lire("amel", piece);
    await s.fait("amel", "collab.envoyer", piece);
    const sort = montant.startsWith("-");
    const m = montant.replace("-", "");
    return s.priseEnCharge(
      piece,
      [
        {
          account_code: compte,
          libelle: "Banque",
          debit: sort ? "0" : m,
          credit: sort ? m : "0",
          tax_code: null,
        },
        {
          account_code: "401",
          libelle: "Contrepartie",
          debit: sort ? m : "0",
          credit: sort ? "0" : m,
          tax_code: null,
        },
      ],
      date,
    );
  };
  const ligne = async (montant: string, at: string) => {
    n += 1;
    const cle = `etat-${n}-${Date.now()}`;
    await s.fait("expert", "banque.importLines", {
      tenantId: s.pme,
      compteId,
      batchId: cle,
      lines: [{ at, label: cle, montant, reference: null, idempotencyKey: cle }],
    });
    const lignes = (await s.fait("expert", "banque.lines", s.pme, compteId)) as Array<{
      id: string;
      label: string;
    }>;
    return lignes.find((l) => l.label === cle)!.id;
  };
  const lettrer = (ligneId: string, ecritureId: string) =>
    s.fait("expert", "banque.lettrer", { ligneId, ecritureId });
  const entree = (saisi: Saisi, au: string | null = AU) => ({
    tenantId: s.pme,
    compteId,
    au,
    saisi,
  });
  const lire = async (saisi: Saisi, au: string | null = AU) =>
    (await s.fait("expert", "rapprochement.lire", entree(saisi, au))) as RapprochementDuCompte;
  /** Banque + opérations + départ + inexpliqué = livres, au dernier chiffre. */
  const seProuve = ({ etat }: RapprochementDuCompte) => {
    assert.ok(etat);
    assert.equal(
      sommeDecimale([
        etat.soldeBanque,
        ...etat.operations.map((o) => o.effet),
        etat.ecartDepart,
        etat.nonExplique,
      ]),
      sommeDecimale([etat.soldeComptable]),
    );
    return etat;
  };

  before(async () => {
    s = await monterUneSociete(`etat-${Date.now()}`);
    const moyens = (await s.fait(
      "expert",
      "referentiel.moyensDePaiement",
      s.pack,
      "fr",
      AU,
    )) as Array<{ tresorerieAccount: string | null }>;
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
    // Le solde repris : 1 000 au journal avant le premier jour du relevé.
    await ecriture("1000.000", "2026-09-30");
    // Payé et débité.
    await lettrer(await ligne("-200.000", "2026-10-05"), await ecriture("-200.000", "2026-10-04"));
    // Un chèque émis que la banque n'a pas encore débité.
    await ecriture("-150.000", "2026-10-29");
  });
  after(async () => {
    await s?.fermer();
    await fermerLePool();
  });

  const releve = (soldeBanque: string, soldeDepart = "1000.000"): Saisi => ({
    depart: "2026-10-01",
    soldeDepart,
    soldeBanque,
  });

  it("sans solde de banque connu, l'état se demande au lieu de s'inventer", async () => {
    const r = await lire(null, null);
    assert.equal(r.etat, null);
    assert.deepEqual(r.dates, []);
    await assert.rejects(
      s.fait("expert", "rapprochement.arreter", { ...entree(null), justification: null }),
      /refus\.banque\.etat_sans_solde/,
    );
  });

  it("le chèque en attente et la commission sans écriture expliquent tout l'écart", async () => {
    await ligne("-15.000", "2026-10-12");
    const etat = seProuve(await lire(releve("785.000")));
    assert.equal(Number(etat.soldeComptable), 650);
    assert.equal(Number(etat.nonExplique), 0);
    assert.equal(Number(etat.ecartDepart), 0);
    assert.deepEqual(
      etat.operations.map((o) => [o.sorte, Number(o.effet)]),
      [
        ["journal", -150],
        ["banque", 15],
      ],
    );
  });

  it("une ligne ignorée reste visible dans l'état", async () => {
    const id = await ligne("-4.000", "2026-10-13");
    const [motif] = (await s.fait(
      "expert",
      "supervision.motifs",
      "fr",
      "ligne_ignoree",
    )) as RejetMotif[];
    await s.fait("expert", "banque.setLineStatus", id, "ignoree", {
      motifId: motif!.id,
      note: "Essai",
    });
    const etat = seProuve(await lire(releve("781.000")));
    assert.equal(Number(etat.nonExplique), 0);
    assert.equal(etat.operations.find((o) => o.ligneId === id)?.ignoree, true);
  });

  it("une écriture annulée ne se liste pas, et la ligne qu'elle tenait redevient à expliquer", async () => {
    const contrePasser = (id: string) =>
      sousIdentiteDuServeur(s.gens.expert.id, async (db) => {
        const { rows } = await db.query<{ id: string }>(
          `select public.socle_ecriture_contre_passer($1,
             (select m.id from ref.rejet_motifs m where m.usage = 'contre_passation' order by m.code limit 1)) as id`,
          [id],
        );
        return rows[0]!.id;
      });
    const avant = seProuve(await lire(releve("781.000"))).operations.length;
    await contrePasser(await ecriture("-33.000", "2026-10-20"));
    assert.equal(seProuve(await lire(releve("781.000"))).operations.length, avant);

    const e = await ecriture("-7.000", "2026-10-21");
    const tenue = await ligne("-7.000", "2026-10-21");
    await lettrer(tenue, e);
    const annule = await contrePasser(e);
    const etat = seProuve(await lire(releve("774.000")));
    assert.equal(Number(etat.nonExplique), 0);
    assert.ok(!etat.operations.some((o) => o.ecritureId === annule || o.ecritureId === e));
    assert.equal(Number(etat.operations.find((o) => o.ligneId === tenue)?.effet), 7);
  });

  it("une paire à cheval sur la date est une opération en cours", async () => {
    const e = await ecriture("-20.000", "2026-10-30");
    await lettrer(await ligne("-20.000", "2026-11-03"), e);
    const fin = seProuve(await lire(releve("774.000")));
    assert.equal(Number(fin.nonExplique), 0);
    assert.ok(fin.operations.some((o) => o.ecritureId === e));
    const apres = seProuve(await lire(releve("754.000"), "2026-11-05"));
    assert.ok(!apres.operations.some((o) => o.ecritureId === e));
  });

  it("une ligne du relevé manquante reste inexpliquée, et l'état ne s'arrête pas", async () => {
    const etat = seProuve(await lire(releve("654.000")));
    assert.equal(Number(etat.nonExplique), 120);
    await assert.rejects(
      s.fait("expert", "rapprochement.arreter", {
        ...entree(releve("654.000")),
        justification: "peu importe",
      }),
      /refus\.banque\.etat_non_explique/,
    );
  });

  it("un solde de départ différent du journal se justifie par écrit", async () => {
    // La banque ouvre à 1 100 : un chèque de 100 émis avant n'était pas débité.
    const saisi = releve("874.000", "1100.000");
    const etat = seProuve(await lire(saisi));
    assert.equal(Number(etat.nonExplique), 0);
    assert.equal(Number(etat.ecartDepart), -100);
    await assert.rejects(
      s.fait("expert", "rapprochement.arreter", { ...entree(saisi), justification: " " }),
      /refus\.banque\.etat_depart_a_justifier/,
    );
  });

  it("l'état s'arrête par qui tient les livres, se relit, et dit quand les livres ont changé", async () => {
    const saisi = releve("774.000");
    await assert.rejects(
      s.fait("amel", "rapprochement.arreter", { ...entree(saisi), justification: null }),
    );
    await assert.rejects(s.fait("amel", "rapprochement.lire", entree(saisi)), /refus\.introuvable/);
    await s.fait("expert", "rapprochement.arreter", { ...entree(saisi), justification: null });

    // Rien à ressaisir : l'état arrêté garde ses soldes.
    const relu = await lire(null, null);
    seProuve(relu);
    assert.equal(relu.au, AU);
    assert.equal(relu.source, "arrete");
    assert.equal(relu.arrete?.change, false);
    assert.equal(relu.arrete?.par, "Kamel Essai");

    const { contenu } = (await s.fait("expert", "rapprochement.exporter", entree(null))) as {
      contenu: string;
    };
    assert.match(contenu, /Solde de la banque;2026-10-31;;774/);
    assert.match(contenu, /Solde comptable;2026-10-31/);

    await ecriture("-1.000", "2026-10-15");
    assert.equal((await lire(null, null)).arrete?.change, true);
    await assert.rejects(
      s.admin.query(
        `update banque.etats_de_rapprochement set solde_banque = 0 where tenant_id = $1`,
        [s.pme],
      ),
    );
  });

  it("le relevé supprimé ensuite n'emporte pas l'état arrêté", async () => {
    const piece = await s.deposer("amel", "entite");
    const id = await sousIdentiteDuServeur(s.gens.expert.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.banque_etat_arreter($1, '2026-10-01', '2026-10-01', 1000, 1000, null, null) as id`,
        [compteId],
      );
      return rows[0]!.id;
    });
    // Le relevé qui le prouve, puis sa suppression par la PME, avant tout envoi.
    await s.admin.query(
      `insert into banque.etats_de_rapprochement
         (tenant_id, compte_id, au, depart_le, solde_depart, solde_banque, solde_comptable,
          source_piece_id, detail, arrete_par)
       select tenant_id, compte_id, au, depart_le, solde_depart, solde_banque, solde_comptable,
              $2, detail, arrete_par
         from banque.etats_de_rapprochement where id = $1`,
      [id, piece],
    );
    const cite = async () =>
      (
        await s.admin.query(
          `select source_piece_id from banque.etats_de_rapprochement
            where tenant_id = $1 and au = '2026-10-01' order by created_at desc`,
          [s.pme],
        )
      ).rows.map((r: { source_piece_id: string | null }) => r.source_piece_id);
    assert.deepEqual(await cite(), [piece, null]);
    await s.fait("amel", "capture.supprimer", piece);
    assert.deepEqual(await cite(), [null, null]);
  });

  it("l'état lit les sous-comptes de sa banque, jamais ceux d'une autre banque du dossier", async () => {
    const { rows } = await s.admin.query<{ sous: string }>(
      `select account_code as sous from ref.accounts
        where pack_version_id = $1 and parent_code = $2 order by account_code desc limit 1`,
      [s.pack, banqueDuPlan],
    );
    const sous = rows[0]!.sous;
    const comptable = async () => Number(seProuve(await lire(releve("774.000"))).soldeComptable);
    const avant = await comptable();
    await ecriture("-11.000", "2026-10-15", sous);
    assert.equal(await comptable(), avant - 11);

    // Le sous-compte devient une banque à part : ses écritures sont à elle, et sa devise se refuse ici.
    const enEuros = (await s.fait("expert", "banque.createAccount", {
      tenantId: s.pme,
      entityId: null,
      label: "Banque en euros",
      devise: "EUR",
      accountCode: sous,
    })) as string;
    assert.equal(await comptable(), avant);
    await assert.rejects(
      s.fait("expert", "rapprochement.lire", { ...entree(releve("774.000")), compteId: enEuros }),
      /refus\.banque\.etat_devise/,
    );
  });

  it("deux banques sur un même compte du plan : l'état se refuse", async () => {
    await s.fait("expert", "banque.createAccount", {
      tenantId: s.pme,
      entityId: null,
      label: "Seconde banque",
      devise: "TND",
      accountCode: banqueDuPlan,
    });
    await assert.rejects(lire(releve("774.000")), /refus\.banque\.etat_compte_partage/);
  });
});
