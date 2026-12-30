/**
 * Une ligne de relevé règle sa facture (recette du 11 novembre 2026, point
 * 2.5) : « VIR … −100,000 » ne proposait qu'« Ignorer » ; la facture d'achat
 * ouverte de 100,000 attendait son règlement.
 *
 * Le moteur du Socle désigne la facture et l'écriture de règlement qu'il
 * propose (tiers de la facture, compte de la banque), sous l'identité de
 * l'expert.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/une-ligne-de-releve-regle-sa-facture.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import {
  facturesDuCompte,
  reglementsDesLignes,
  repartirSurFactures,
  type FactureOuverte,
} from "@malica/socle/engines/banque/reglement-de-ligne";
import type {
  BankAccount,
  BankBookLine,
  BankStatementLine,
  EcritureDeLigne,
  FamilleBancaire,
  LettrageRow,
  PropositionDeReglement,
  ReglementAInscrire,
  RejetMotif,
  SocleParams,
} from "@malica/socle/ports/repositories";
import { reconnaitreLaRetenueImprimee } from "@malica/socle/use-cases/retenue-au-reglement";

// Ce que l'écran déduit des lectures du serveur : la même fonction, sur les vraies lectures.
import { ecrituresALaMain, pairesProposees } from "../../web/src/lib/paires-proposees.ts";
import { choixParCode, lignesARapprocher } from "../../web/src/lib/releve-a-rapprocher.ts";
import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import { fermerLePool, sousIdentiteDuServeur } from "./db.ts";
import { lireLaPieceDEssai } from "./lecture-d-essai.ts";

describe("une ligne de relevé règle sa facture", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let facture: string;
  let ligne: string;
  let compte: { id: string; accountCode: string };

  /** Une lecture qui a relevé des numéros sur le document. */
  const lireAvec = (piece: string, document_kind: string, references: Record<string, string>) =>
    sousIdentiteDuServeur(s.gens.amel.id, (db) =>
      lireLaPieceDEssai(db, piece, { document_kind, references }),
    );
  /** Une facture d'achat que la société envoie et que la comptabilité inscrit. */
  const factureInscrite = async (
    millimes = 100_000,
    charge = "601",
    references?: Record<string, string>,
    auteur: "amel" | "sami" = "amel",
  ) => {
    const piece = await s.deposer(auteur, "entite");
    if (references) await lireAvec(piece, "facture_achat", references);
    else await s.lire(auteur, piece);
    // Ce que l'analyse a tranché : le total, sans TVA.
    await s.admin.query(
      `insert into capture.analyses
         (tenant_id, piece_id, extraction_id, pack_version_id, normalisation, controles, verdict, motifs)
       select x.tenant_id, x.piece_id, x.id, $2,
              jsonb_build_object('etat', 'tranche',
                'montants', jsonb_build_object('ttc', $3::bigint, 'tva', null)),
              '[{"controle":"essai","ok":true}]'::jsonb, 'à comptabiliser', '[{"motif":"essai"}]'::jsonb
         from capture.extractions x where x.piece_id = $1`,
      [piece, s.pack, millimes],
    );
    await s.fait("amel", "collab.envoyer", piece);
    const total = (millimes / 1000).toFixed(3);
    await s.priseEnCharge(piece, [
      { account_code: charge, libelle: "Achat", debit: total, credit: "0", tax_code: "EXO" },
      { account_code: "401", libelle: "Fournisseur", debit: "0", credit: total, tax_code: null },
    ]);
    return piece;
  };
  /** Une ligne du relevé, déposée sur un compte. */
  const ligneDuReleve = async (
    compteId: string,
    label: string,
    montant: string,
    at = "2026-10-10",
  ) => {
    const cle = `l-${label}-${Date.now()}`;
    await s.fait("expert", "banque.importLines", {
      tenantId: s.pme,
      compteId,
      batchId: cle,
      lines: [{ at, label, montant, reference: null, idempotencyKey: cle }],
    });
    const lignes = (await s.fait("expert", "banque.lines", s.pme, compteId)) as Array<{
      id: string;
      label: string;
    }>;
    return lignes.find((l) => l.label === label)!.id;
  };
  const ouvertesDe = async (pieces: string[]) =>
    ((await s.fait("expert", "banque.facturesOuvertes", s.pme)) as FactureOuverte[]).filter((f) =>
      pieces.includes(f.pieceId),
    );
  const regler = (ligneId: string, reglements: ReglementAInscrire[], corrige = false) =>
    s.fait("expert", "banque.reglerLesFactures", { ligneId, operation: null, corrige, reglements });
  const apercevoir = (ligneId: string, reglements: ReglementAInscrire[]) =>
    s.fait("expert", "banque.apercuDesReglements", {
      ligneId,
      operation: null,
      corrige: false,
      reglements,
    }) as Promise<PropositionDeReglement[]>;
  /** Les écritures lettrées à une ligne : le tiers, la banque, le montant. */
  const lettreesA = async (ligneId: string) => {
    const { rows } = await s.admin.query<{ dit: string }>(
      `select string_agg(l.account_code || ' ' || l.debit || '/' || l.credit, ' · '
                         order by l.debit desc) as dit
         from banque.lettrage_etat t
         join banque.releve_lignes r on r.id = t.ligne_id and r.status = 'rapprochee'
         join socle.ecriture_lignes l on l.ecriture_id = t.ecriture_id
        where t.ligne_id = $1 and t.active group by t.ecriture_id`,
      [ligneId],
    );
    return rows.map((x) => x.dit);
  };

  /** Inscrire l'écriture que le serveur propose pour une ligne, sous une nature ou la sienne. */
  const inscrire = async (
    ligneId: string,
    nature: string | null = null,
    geste: "inscrireLaLigne" | "corrigerLaLigne" = "inscrireLaLigne",
  ) => {
    const e = (await s.fait(
      "expert",
      "banque.ecritureDeLigne",
      ligneId,
      nature,
    )) as EcritureDeLigne;
    return (await s.fait("expert", `banque.${geste}`, {
      ligneId: e.ligneId,
      nature: e.nature!.code,
      operation: null,
      lignes: e.nature!.lignes,
      retenir: false,
    })) as string[];
  };
  const lettrer = (ligneId: string, ecritureId: string, note?: string) =>
    s.fait("expert", "banque.lettrer", { ligneId, ecritureId, note });
  /** Une écriture passée au journal hors du relevé : la banque face à un autre compte. */
  const auJournal = async (montant: number, date = "2026-10-10", face = "651") => {
    const cote = (v: number) => ({ debit: Math.max(v, 0), credit: Math.max(-v, 0) });
    const { rows } = await s.admin.query<{ id: string }>(
      `insert into socle.ecritures (tenant_id, vis, journal, date_ecriture, devise, libelle,
                                    pack_version_id, status, created_by)
       values ($1, 'partage', 'BQ', $2, 'TND', 'Écriture d''essai', $3, 'proposee', $4)
       returning id`,
      [s.pme, date, s.pack, s.gens.expert.id],
    );
    const lignes = [
      { compte: compte.accountCode, ...cote(montant) },
      { compte: face, ...cote(-montant) },
    ];
    // Les deux lignes d'un seul ordre : la base refuse une écriture qui ne s'équilibre pas.
    await s.admin.query(
      `insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code, libelle,
                                          debit, credit)
       select $1, $2, x.n, x.l ->> 'compte', 'Essai', (x.l ->> 'debit')::numeric,
              (x.l ->> 'credit')::numeric
         from jsonb_array_elements($3::jsonb) with ordinality as x(l, n)`,
      [s.pme, rows[0]!.id, JSON.stringify(lignes)],
    );
    await s.fait("expert", "office.book", rows[0]!.id);
    return rows[0]!.id;
  };
  const statutDe = async (ligneId: string) =>
    ((await s.fait("expert", "banque.lines", s.pme, compte.id)) as BankStatementLine[]).find(
      (l) => l.id === ligneId,
    )!;
  const delettrer = async (ligneId: string) => {
    const motifs = (await s.fait(
      "expert",
      "supervision.motifs",
      "fr",
      "delettrage",
    )) as RejetMotif[];
    await s.fait("expert", "banque.delettrer", {
      ligneId,
      motifId: motifs.find((m) => !m.requiresNote)!.id,
    });
  };
  /** Ce que les livres disent être passé par la banque : débits moins crédits de son compte. */
  const auCompteDeLaBanque = async () => {
    const { rows } = await s.admin.query<{ solde: string }>(
      `select coalesce(sum(l.debit - l.credit), 0)::text as solde
         from socle.ecritures e join socle.ecriture_lignes l on l.ecriture_id = e.id
        where e.tenant_id = $1 and e.status = 'booked' and l.account_code = $2`,
      [s.pme, compte.accountCode],
    );
    return Number(rows[0]!.solde);
  };
  const ecrituresDe = async (ligneId: string) => {
    const { rows } = await s.admin.query<{ id: string; vivante: boolean }>(
      `select ecriture_id as id, app.ecriture_vivante(ecriture_id) as vivante
         from banque.lettrage_etat where ligne_id = $1 and active`,
      [ligneId],
    );
    return rows;
  };
  /** Ce que l'écran du rapprochement montre pour chaque ligne d'octobre, et ses paires. */
  const auRapprochement = async () => {
    const mois = { from: "2026-10-01", to: "2026-10-31" };
    const lire = (methode: string, ...args: unknown[]) => s.fait("expert", methode, ...args);
    const lignes = (await lire("banque.lines", s.pme, compte.id)) as BankStatementLine[];
    const livre = (await lire("banque.bookLines", {
      tenantId: s.pme,
      accountCode: compte.accountCode,
      from: null,
      to: null,
      aLettrer: true,
    })) as BankBookLine[];
    const params = (await lire("referentiel.socleParams", s.pack)) as SocleParams;
    const appariement = pairesProposees(lignes, livre, "TND", params);
    const paires = appariement?.paires ?? [];
    const familles = (await lire("banque.familles", "fr")) as FamilleBancaire[];
    const vues = lignesARapprocher({
      lignes,
      paires,
      ambigues: appariement?.ambigues ?? [],
      auJournal: ecrituresALaMain(lignes, livre, "TND", params),
      factures: (await lire("banque.facturesOuvertes", s.pme)) as FactureOuverte[],
      propositions: (await lire("banque.propositions", {
        compteId: compte.id,
        ...mois,
      })) as EcritureDeLigne[],
      motifs: choixParCode(familles, "motif"),
      devise: "TND",
      decimales: params.moneyDecimals,
    });
    return { paires, vueDe: (id: string) => vues.find((v) => v.ligne.id === id)! };
  };

  before(async () => {
    s = await monterUneSociete(`releve-${Date.now()}`);
    facture = await factureInscrite();

    // Le compte de la banque : celui où les moyens bancaires du pack règlent.
    const moyens = (await s.fait(
      "expert",
      "referentiel.moyensDePaiement",
      s.pack,
      "fr",
      "2026-10-10",
    )) as Array<{
      code: string;
      tresorerieAccount: string | null;
    }>;
    const bancaire = moyens.find(
      (m) =>
        m.tresorerieAccount &&
        moyens.filter((x) => x.tresorerieAccount === m.tresorerieAccount).length > 1,
    )!;
    const id = (await s.fait("expert", "banque.createAccount", {
      tenantId: s.pme,
      entityId: null,
      label: "Banque essai",
      devise: "TND",
      accountCode: bancaire.tresorerieAccount,
    })) as string;
    compte = { id, accountCode: bancaire.tresorerieAccount! };
    ligne = await ligneDuReleve(id, "VIR FOURNISSEUR ESSAI", "-100.000");
  });
  after(async () => {
    await s.fermer();
    await fermerLePool();
  });

  it("la facture inscrite est ouverte, et le moteur la désigne pour la ligne", async () => {
    const ouvertes = (await s.fait("expert", "banque.facturesOuvertes", s.pme)) as FactureOuverte[];
    const f = ouvertes.find((x) => x.pieceId === facture);
    assert.ok(f, "la facture est ouverte");
    assert.equal(Number(f.reste), 100);
    const lignes = (await s.fait("expert", "banque.lines", s.pme, compte.id)) as Array<{
      id: string;
      at: string;
      label: string;
      montant: string;
      reference: string | null;
    }>;
    const proposes = reglementsDesLignes(lignes, ouvertes);
    assert.deepEqual(
      proposes.map((p) => [p.ligneId, p.facture.pieceId]),
      [[ligne, facture]],
    );
  });

  it("la PME ne lit pas les factures ouvertes d'un dossier confié", async () => {
    const ouvertes = (await s.fait("amel", "banque.facturesOuvertes", s.pme)) as FactureOuverte[];
    assert.equal(
      ouvertes.some((x) => x.pieceId === facture),
      false,
    );
  });

  it("l'aperçu dit l'écriture du règlement : le tiers contre la banque, et n'écrit rien", async () => {
    const [f] = await ouvertesDe([facture]);
    // Le tiers est celui que l'écriture de la facture a crédité.
    assert.equal(f!.compteTiers, "401");
    const [p] = await apercevoir(ligne, repartirSurFactures("-100.000", [f!], 3)!.reglements);
    assert.ok(p?.ok);
    assert.deepEqual(
      p.ecriture.lignes.map((l) => [l.account_code, Number(l.debit), Number(l.credit)]),
      [
        ["401", 100, 0],
        [compte.accountCode, 0, 100],
      ],
    );
    assert.deepEqual(await ouvertesDe([facture]), [f]);
    assert.deepEqual(await lettreesA(ligne), []);
  });

  it("la ligne règle la facture d'un geste : payée, inscrite, lettrée", async () => {
    const [f] = await ouvertesDe([facture]);
    await regler(ligne, repartirSurFactures("-100.000", [f!], 3)!.reglements);
    assert.deepEqual(await lettreesA(ligne), [
      `401 100.000/0.000 · ${compte.accountCode} 0.000/100.000`,
    ]);
    assert.deepEqual(await ouvertesDe([facture]), []);
  });

  it("un virement solde deux factures ; un montant qui ne tombe pas juste n'écrit rien", async () => {
    const pieces = [await factureInscrite(), await factureInscrite()];
    const ouvertes = await ouvertesDe(pieces);
    assert.equal(ouvertes.length, 2);
    const trop = await ligneDuReleve(compte.id, "VIR GROUPE TROP", "-250.000");
    const repartis = repartirSurFactures("-250.000", ouvertes, 3)!;
    assert.equal(repartis.reste, "50.000");
    await assert.rejects(regler(trop, repartis.reglements), /factures_montant/);
    assert.equal((await ouvertesDe(pieces)).length, 2);

    const juste = await ligneDuReleve(compte.id, "VIR GROUPE", "-200.000");
    await regler(juste, repartirSurFactures("-200.000", ouvertes, 3)!.reglements);
    assert.equal((await lettreesA(juste)).length, 2);
    assert.deepEqual(await ouvertesDe(pieces), []);
  });

  it("un règlement déclaré par la société se reprend, sur le compte de la bonne banque", async () => {
    const piece = await factureInscrite();
    const declare = (await s.fait("amel", "capture.enregistrerPaiement", {
      pieceId: piece,
      packId: s.pack,
      moyenCode: "virement",
      montantMineur: 100000,
      devise: "TND",
      payeLe: "2026-10-09",
      reference: "VIR-77",
    })) as string;
    const ouvertes = await ouvertesDe([piece]);
    assert.deepEqual(
      ouvertes.map((f) => [f.paiementId, Number(f.reste)]),
      [[declare, 100]],
    );
    const { rows } = await s.admin.query<{ code: string }>(
      `select account_code as code from public.plan_comptable_v
        where tenant_id is null and account_code like $1 || '%' and account_code <> $1
        order by account_code limit 1`,
      [compte.accountCode],
    );
    const autre = rows[0]!.code;
    const second = (await s.fait("expert", "banque.createAccount", {
      tenantId: s.pme,
      entityId: null,
      label: "Seconde banque",
      devise: "TND",
      accountCode: autre,
    })) as string;
    const passee = await ligneDuReleve(second, "VIR SECONDE BANQUE", "-100.000");
    await regler(passee, repartirSurFactures("-100.000", ouvertes, 3)!.reglements);
    assert.deepEqual(await lettreesA(passee), [`401 100.000/0.000 · ${autre} 0.000/100.000`]);
    const { rows: vivants } = await s.admin.query<{ n: number; reference: string }>(
      `select count(*)::int as n, min(reference) as reference from public.paiements_v
        where piece_id = $1 and not eteint`,
      [piece],
    );
    assert.deepEqual(vivants, [{ n: 1, reference: "VIR-77" }]);
    assert.deepEqual(await ouvertesDe([piece]), []);
  });

  it("au-dessus du seuil, la retenue se qualifie depuis la ligne : le net et l'impôt soldent la facture", async () => {
    const piece = await factureInscrite(2_000_000);
    const [f] = await ouvertesDe([piece]);
    assert.equal(f!.retenueAConfirmer, true);
    const id = await ligneDuReleve(compte.id, "VIR NET DE RETENUE", "-1980.000");
    const reglements = repartirSurFactures("-1980.000", [f!], 3)!.reglements;
    const [nue] = await apercevoir(id, reglements);
    assert.ok(nue?.ok);
    assert.equal(nue.retenue.cas, "a_confirmer");
    await assert.rejects(regler(id, reglements), /a_confirmer/);

    // La retenue du référentiel dont le calcul tombe sur l'écart entre la facture et la ligne.
    const reconnue = reconnaitreLaRetenueImprimee(
      { retenue: "20.000", ttc: "2000.000", tva: null, decimales: 3 },
      nue.tauxDisponibles,
    );
    assert.ok(reconnue);
    const qualifies = reglements.map((r) => ({
      ...r,
      qualification: {
        codes: [reconnue.code],
        baseReglee: "2000.000",
        justification: "Certificat d'essai",
      },
    }));
    const [vue] = await apercevoir(id, qualifies);
    assert.ok(vue?.ok && vue.retenue.cas === "operee");
    assert.equal(vue.retenue.montant, "20.000");
    await regler(id, qualifies);
    assert.deepEqual(await ouvertesDe([piece]), []);
    const [dit] = await lettreesA(id);
    assert.match(dit!, /^401 2000\.000\/0\.000 · /);
    assert.ok(dit!.includes(`${compte.accountCode} 0.000/1980.000`));
  });

  it("une avance inscrite par erreur se corrige en règlement de sa facture", async () => {
    const piece = await factureInscrite();
    const id = await ligneDuReleve(compte.id, "VIR AVANCE EN TROP", "-100.000");
    await s.fait("expert", "banque.inscrireLaLigne", {
      ligneId: id,
      nature: "fournisseurs_avance",
      operation: null,
      lignes: [
        {
          ligneId: id,
          account_code: "409",
          libelle: "Avance",
          debit: "100.000",
          credit: "",
          tax_code: null,
        },
      ],
      retenir: false,
      sansFacture: true,
    });
    const factures = repartirSurFactures("-100.000", await ouvertesDe([piece]), 3)!.reglements;
    await assert.rejects(regler(id, factures), /ecriture_impossible/);
    await regler(id, factures, true);
    assert.deepEqual(await lettreesA(id), [
      `401 100.000/0.000 · ${compte.accountCode} 0.000/100.000`,
    ]);
    const inscrites = (await s.fait("expert", "banque.inscrites", compte.id)) as Array<{
      ligneId: string;
      vivante: boolean;
    }>;
    assert.deepEqual(
      inscrites.filter((e) => e.ligneId === id).map((e) => e.vivante),
      [false, true],
    );
  });

  it("la société d'un dossier confié ne règle rien d'ici", async () => {
    await assert.rejects(
      s.fait("amel", "banque.reglerLesFactures", {
        ligneId: ligne,
        operation: null,
        corrige: false,
        reglements: [{ pieceId: facture, paiementId: null, montant: "100.000" }],
      }),
      /ecriture_impossible/,
    );
  });

  it("sans relevé, la comptabilité ne déclare toujours pas un règlement de la société", async () => {
    await assert.rejects(
      s.fait("expert", "capture.enregistrerPaiement", {
        pieceId: await factureInscrite(),
        packId: s.pack,
        moyenCode: "especes",
        montantMineur: 100000,
        devise: "TND",
        payeLe: "2026-10-09",
      }),
      /row-level security/,
    );
  });

  it("nommer un compte bancaire sans régler une ligne du relevé ne suffit pas", async () => {
    await assert.rejects(
      s.fait("expert", "capture.enregistrerPaiement", {
        pieceId: await factureInscrite(),
        packId: s.pack,
        moyenCode: "virement",
        montantMineur: 100000,
        devise: "TND",
        payeLe: "2026-10-09",
        compteBancaireId: compte.id,
      }),
      /sans_ligne_de_releve/,
    );
  });

  it("la comptabilité n'éteint pas un règlement de la société sans le remplacer", async () => {
    const declare = (await s.fait("amel", "capture.enregistrerPaiement", {
      pieceId: await factureInscrite(),
      packId: s.pack,
      moyenCode: "especes",
      montantMineur: 100000,
      devise: "TND",
      payeLe: "2026-10-09",
    })) as string;
    const { rows } = await s.admin.query<{ id: string }>(
      "select id from ref.paiement_motifs_annulation where pour = 'systeme'",
    );
    assert.ok(rows.length > 1);
    for (const { id } of rows)
      await assert.rejects(
        s.fait("expert", "capture.annulerPaiement", declare, id),
        /sans_ligne_de_releve/,
      );
  });

  it("un loyer payé net attend sa facture ouverte : rien ne s'inscrit en charge d'un simple « Tout valider »", async () => {
    const septembre = await ligneDuReleve(compte.id, "VIR LOYER SEPTEMBRE", "-1071.000");
    const { nature } = (await s.fait(
      "expert",
      "banque.ecritureDeLigne",
      septembre,
      null,
    )) as EcritureDeLigne;
    const charge = nature!.lignes[0]!.account_code;
    // Sans facture ouverte, le loyer s'inscrit directement en charge.
    await inscrire(septembre);

    const piece = await factureInscrite(1_190_000, charge);
    assert.equal((await ouvertesDe([piece])).length, 1);
    const id = await ligneDuReleve(compte.id, "VIR LOYER OCTOBRE", "-1071.000");
    const vue = (await auRapprochement()).vueDe(id);
    assert.equal(
      vue.groupe,
      "question",
      `la facture de loyer est ouverte, et la ligne se valide en « ${vue.reponse?.type} »`,
    );
  });

  it("deux factures du même montant : la ligne attend qu'on dise laquelle elle règle", async () => {
    const pieces = [await factureInscrite(80_000, "606"), await factureInscrite(80_000, "606")];
    assert.equal((await ouvertesDe(pieces)).length, 2);
    const id = await ligneDuReleve(compte.id, "PRLV STEG", "-80.000");
    const vue = (await auRapprochement()).vueDe(id);
    assert.equal(
      vue.groupe,
      "question",
      `deux factures sont ouvertes, et la ligne se valide en « ${vue.reponse?.type} »`,
    );
  });

  it("une écriture annulée, et celle qui l'annule, ne se proposent ni ne se lettrent plus", async () => {
    const commission = await ligneDuReleve(compte.id, "COMMISSION SUR EFFETS REMIS", "-10.000");
    const taxe = await ligneDuReleve(compte.id, "TVA SUR COMMISSIONS", "-1.900");
    const annulees = await inscrire(commission);
    assert.equal(annulees.length, 2, "la commission et sa TVA s'inscrivent ensemble");
    await inscrire(commission, "interets", "corrigerLaLigne");
    assert.deepEqual(await ecrituresDe(taxe), []);
    const { rows } = await s.admin.query<{ id: string }>(
      `select id from socle.ecritures where reverses_id = any($1::uuid[])`,
      [annulees],
    );
    const contrePassations = rows.map((r) => r.id);
    assert.equal(contrePassations.length, 2);

    const { paires } = await auRapprochement();
    const mortes = [...annulees, ...contrePassations];
    assert.deepEqual(
      paires.filter((p) => mortes.includes(p.book_id)),
      [],
      "une écriture annulée est proposée comme déjà au journal",
    );
  });

  it("une ligne ne se lettre pas à une écriture annulée", async () => {
    const id = await ligneDuReleve(compte.id, "AGIOS DEBITEURS", "-55.000");
    const [annulee] = await inscrire(id);
    await inscrire(id, "pret_interets", "corrigerLaLigne");
    assert.equal((await ecrituresDe(id)).length, 1);
    const autre = await ligneDuReleve(compte.id, "PRLV AUTRE SORTIE", "-55.000");
    await assert.rejects(lettrer(autre, annulee!), /refus\./);
    assert.deepEqual(await ecrituresDe(autre), []);
  });

  it("un virement réglé sur la mauvaise facture se corrige vers la bonne", async () => {
    const [mauvaise, bonne] = [await factureInscrite(500_000), await factureInscrite(500_000)];
    const id = await ligneDuReleve(compte.id, "VIR A CORRIGER", "-500.000");
    const avant = await auCompteDeLaBanque();
    const regle = async (piece: string, corrige = false) =>
      regler(
        id,
        repartirSurFactures("-500.000", await ouvertesDe([piece]), 3)!.reglements,
        corrige,
      );
    await regle(mauvaise);
    await regle(bonne, true);
    assert.deepEqual(
      (await ouvertesDe([mauvaise, bonne])).map((f) => [f.pieceId, Number(f.reste)]),
      [[mauvaise, 500]],
    );
    assert.equal((await auCompteDeLaBanque()) - avant, -500);
    assert.deepEqual(
      (await ecrituresDe(id)).map((e) => e.vivante),
      [true],
    );
  });

  it("une ligne délettrée puis refaite ne sort l'argent qu'une fois", async () => {
    // Refuser la seconde écriture, ou défaire la première : les deux tiennent la banque juste.
    const refaire = async (geste: Promise<unknown>) =>
      geste.catch((e: unknown) => assert.match(String(e), /refus\./));
    const [une, autre] = [await factureInscrite(300_000), await factureInscrite(300_000)];
    const facture = await ligneDuReleve(compte.id, "VIR REFAIT", "-300.000");
    const simple = await ligneDuReleve(compte.id, "AGIOS REFAITS", "-65.000");
    const regle = async (piece: string) =>
      regler(facture, repartirSurFactures("-300.000", await ouvertesDe([piece]), 3)!.reglements);

    const avant = await auCompteDeLaBanque();
    await regle(une);
    await delettrer(facture);
    await refaire(regle(autre));
    const apresLaFacture = await auCompteDeLaBanque();
    await inscrire(simple, "interets");
    await delettrer(simple);
    await refaire(inscrire(simple, "interets"));
    const apresLaSimple = await auCompteDeLaBanque();
    assert.deepEqual(
      { facture: apresLaFacture - avant, simple: apresLaSimple - apresLaFacture },
      { facture: -300, simple: -65 },
    );
  });

  it("un virement qui réglait deux factures, une fois délettré, retrouve ses deux règlements", async () => {
    const pieces = [await factureInscrite(100_000), await factureInscrite(200_000)];
    const id = await ligneDuReleve(compte.id, "VIR GROUPE A REPRENDRE", "-300.000");
    const avant = await auCompteDeLaBanque();
    const solder = async () =>
      regler(id, repartirSurFactures("-300.000", await ouvertesDe(pieces), 3)!.reglements);
    await solder();
    const ecritures = (await ecrituresDe(id)).map((e) => e.id);
    assert.equal(ecritures.length, 2);
    await delettrer(id);
    // Les factures se rouvrent et se règlent de nouveau, ou leurs règlements se rattachent.
    if ((await ouvertesDe(pieces)).length === 2) await solder();
    else for (const e of ecritures) await lettrer(id, e);
    assert.deepEqual(
      (await ecrituresDe(id)).map((e) => e.vivante),
      [true, true],
    );
    assert.deepEqual(await ouvertesDe(pieces), []);
    assert.equal((await auCompteDeLaBanque()) - avant, -300);
  });

  it("un règlement que la société a déclaré reste déclaré quand la ligne se délettre", async () => {
    const piece = await factureInscrite(140_000);
    const declare = (await s.fait("amel", "capture.enregistrerPaiement", {
      pieceId: piece,
      packId: s.pack,
      moyenCode: "virement",
      montantMineur: 140_000,
      devise: "TND",
      payeLe: "2026-10-10",
    })) as string;
    const id = await ligneDuReleve(compte.id, "VIR DECLARE", "-140.000");
    const avant = await auCompteDeLaBanque();
    const regle = async () =>
      regler(id, repartirSurFactures("-140.000", await ouvertesDe([piece]), 3)!.reglements);
    await regle();
    await delettrer(id);
    assert.equal(await auCompteDeLaBanque(), avant);
    assert.deepEqual(
      (await ouvertesDe([piece])).map((f) => f.paiementId),
      [declare],
    );
    await regle();
    assert.equal((await auCompteDeLaBanque()) - avant, -140);
  });

  it("un règlement passé en banque ne s'annule qu'une fois son rapprochement défait", async () => {
    const piece = await factureInscrite(150_000);
    const declare = (await s.fait("amel", "capture.enregistrerPaiement", {
      pieceId: piece,
      packId: s.pack,
      moyenCode: "virement",
      montantMineur: 150_000,
      devise: "TND",
      payeLe: "2026-10-10",
    })) as string;
    const id = await ligneDuReleve(compte.id, "VIR ANNULE PAR LA SOCIETE", "-150.000");
    await regler(id, repartirSurFactures("-150.000", await ouvertesDe([piece]), 3)!.reglements);
    const { rows: motif } = await s.admin.query<{ id: string }>(
      "select id from ref.paiement_motifs_annulation where code = 'inscrit_en_double'",
    );
    const annuler = () => s.fait("amel", "capture.annulerPaiement", declare, motif[0]!.id);
    // La banque dit l'argent passé : la facture ne redevient pas à payer.
    await assert.rejects(annuler(), /refus\.paiement\.passe_en_banque/u);
    assert.deepEqual(await ouvertesDe([piece]), []);
    assert.equal((await statutDe(id)).status, "rapprochee");

    await delettrer(id);
    await annuler();
    assert.equal((await statutDe(id)).status, "ouverte");
    assert.deepEqual(
      (await ouvertesDe([piece])).map((f) => [f.paiementId, Number(f.reste)]),
      [[null, 150]],
    );
  });

  it("la règle vaut pour qui ne lit pas la banque, avec ou sans comptabilité", async () => {
    // Sami dépose et règle sa facture ; la banque et les livres ne lui sont pas ouverts.
    const piece = await factureInscrite(155_000, "601", undefined, "sami");
    const declare = (await s.fait("sami", "capture.enregistrerPaiement", {
      pieceId: piece,
      packId: s.pack,
      moyenCode: "virement",
      montantMineur: 155_000,
      devise: "TND",
      payeLe: "2026-10-10",
    })) as string;
    const id = await ligneDuReleve(compte.id, "VIR REGLE PAR SAMI", "-155.000");
    await regler(id, repartirSurFactures("-155.000", await ouvertesDe([piece]), 3)!.reglements);
    const { rows: motif } = await s.admin.query<{ id: string }>(
      "select id from ref.paiement_motifs_annulation where code = 'inscrit_en_double'",
    );
    const annuler = (qui: "amel" | "sami") =>
      s.fait(qui, "capture.annulerPaiement", declare, motif[0]!.id);
    const mandat = (statut: string) =>
      s.admin.query("update identity.engagements set status = $2 where pme_org_id = $1", [
        s.pme,
        statut,
      ]);

    await assert.rejects(annuler("sami"), /refus\.paiement\.passe_en_banque/u);
    await mandat("termine");
    try {
      await assert.rejects(annuler("sami"), /refus\.paiement\.passe_en_banque/u);
      assert.equal((await ecrituresDe(id)).length, 1);
      // Qui tient la banque de la société défait les deux d'un geste.
      await annuler("amel");
      assert.deepEqual(await ecrituresDe(id), []);
    } finally {
      await mandat("actif");
    }
    assert.equal((await statutDe(id)).status, "ouverte");
  });

  it("une écriture contre-passée par la comptabilité rouvre sa ligne du relevé", async () => {
    const ecriture = await auJournal(-61);
    const id = await ligneDuReleve(compte.id, "PRLV CONTRE-PASSE", "-61.000");
    await lettrer(id, ecriture);
    const { rows } = await s.admin.query<{ id: string }>(
      "select id from ref.rejet_motifs where code = 'ligne_de_releve_corrigee'",
    );
    await sousIdentiteDuServeur(s.gens.expert.id, (db) =>
      db.query("select public.socle_ecriture_contre_passer($1, $2)", [ecriture, rows[0]!.id]),
    );
    assert.deepEqual(await ecrituresDe(id), []);
    assert.equal((await statutDe(id)).status, "ouverte");
  });

  it("une vente à encaisser nomme son client, jamais la société qui l'a émise", async () => {
    const piece = await s.deposer("amel", "entite");
    await sousIdentiteDuServeur(s.gens.amel.id, (db) =>
      lireLaPieceDEssai(db, piece, { document_kind: "facture_vente", issuer: "SOCIETE EMETTRICE" }),
    );
    await s.fait("amel", "capture.preciser", piece, "client", "CLIENT D'ESSAI");
    await s.fait("amel", "collab.envoyer", piece);
    await s.priseEnCharge(piece, [
      { account_code: "411", libelle: "Client", debit: "150.000", credit: "0", tax_code: null },
      { account_code: "707", libelle: "Vente", debit: "0", credit: "150.000", tax_code: "EXO" },
    ]);
    const [f] = await ouvertesDe([piece]);
    assert.ok(f, "la vente est ouverte");
    assert.equal(f.sens, "facture_vente");
    assert.equal(f.tiers, "CLIENT D'ESSAI");
  });

  it("le livre d'une banque ne montre pas les écritures d'une autre au numéro plus long", async () => {
    const { rows } = await s.admin.query<{ code: string }>(
      `select c.account_code as code from banque.comptes c
        where c.tenant_id = $1 and c.account_code like $2 || '_%' limit 1`,
      [s.pme, compte.accountCode],
    );
    const autre = rows[0]!.code;
    const livreDe = async (accountCode: string) =>
      (await s.fait("expert", "banque.bookLines", {
        tenantId: s.pme,
        accountCode,
        from: "2026-10-01",
        to: "2026-10-31",
      })) as BankBookLine[];
    const siennes = (await livreDe(autre)).map((e) => e.id);
    assert.ok(siennes.length > 0, "la seconde banque a ses écritures");
    assert.deepEqual(
      (await livreDe(compte.accountCode)).filter((e) => siennes.includes(e.id)),
      [],
    );
  });

  it("un compte bancaire s'ouvre sur un compte de trésorerie du plan, et aucun autre", async () => {
    const ouvrir = (accountCode: string) =>
      s.fait("expert", "banque.createAccount", {
        tenantId: s.pme,
        entityId: null,
        label: `Compte ${accountCode}`,
        devise: "TND",
        accountCode,
      });
    const { rows } = await s.admin.query<{ code: string }>(
      `select account_code as code from ref.role_bindings
        where role_code = 'AUTRES_FRAIS_BANCAIRES' and pack_version_id = $1`,
      [s.pack],
    );
    const refuses: Record<string, boolean> = {};
    for (const code of ["999999", rows[0]!.code])
      refuses[code] = await ouvrir(code).then(
        () => false,
        (e: unknown) => /refus\./.test(String(e)),
      );
    assert.deepEqual(refuses, { "999999": true, [rows[0]!.code]: true });
  });

  it("le numéro d'un compte bancaire se corrige tant que rien n'y est inscrit, puis ne change plus", async () => {
    const { rows } = await s.admin.query<{ code: string }>(
      `select account_code as code from public.plan_comptable_v
        where tenant_id is null and account_code like $1 || '%' and account_code <> $1
        order by account_code desc limit 2`,
      [compte.accountCode],
    );
    const [premier, juste] = [rows[0]!.code, rows[1]!.code];
    const id = (await s.fait("expert", "banque.createAccount", {
      tenantId: s.pme,
      entityId: null,
      label: "Banque mal numérotée",
      devise: "TND",
      accountCode: premier,
    })) as string;
    const corriger = (accountCode: string) =>
      s.fait("expert", "banque.corrigerLeCompte", { compteId: id, accountCode });
    const numero = async () =>
      ((await s.fait("expert", "banque.listAccounts", s.pme)) as BankAccount[]).find(
        (c) => c.id === id,
      )!.accountCode;

    await assert.rejects(corriger("999999"), /refus\.banque\.compte_hors_tresorerie/u);
    // Des lignes importées et pas encore traitées ne retiennent pas le numéro.
    const l = await ligneDuReleve(id, "VIR BANQUE MAL NUMEROTEE", "-100.000");
    await corriger(juste);
    assert.equal(await numero(), juste);

    const factureDuCompte = await factureInscrite();
    const ouvertes = await ouvertesDe([factureDuCompte]);
    await regler(l, repartirSurFactures("-100.000", ouvertes, 3)!.reglements);
    await assert.rejects(corriger(premier), /refus\.banque\.compte_deja_utilise/u);
    assert.equal(await numero(), juste);
  });

  it("une ligne ne se lettre qu'à une écriture de sa banque, dans le même sens", async () => {
    const achat = await factureInscrite(55_000);
    const { rows } = await s.admin.query<{ id: string }>(
      "select id from socle.ecritures where piece_id = $1 and nature = 'piece'",
      [achat],
    );
    const id = await ligneDuReleve(compte.id, "PRLV SANS RAPPORT", "-55.000");
    await assert.rejects(lettrer(id, rows[0]!.id), /refus\.banque\.ecriture_autre_compte/u);
    await assert.rejects(lettrer(id, await auJournal(55)), /refus\.banque\.ecriture_autre_sens/u);
    await assert.rejects(lettrer(id, await auJournal(-9999)), /refus\.banque\.ecart_trop_grand/u);
    assert.equal((await statutDe(id)).status, "ouverte");
  });

  it("un écart se calcule au serveur, s'explique, et se garde avec son explication", async () => {
    const ecriture = await auJournal(-700, "2026-10-08");
    const id = await ligneDuReleve(compte.id, "PRLV AVEC ECART", "-700.900");
    assert.equal((await auRapprochement()).vueDe(id).groupe, "question");
    await assert.rejects(lettrer(id, ecriture), /refus\.banque\.ecart_sans_explication/u);
    await lettrer(id, ecriture, "Frais retenus par la banque");
    const journal = (await s.fait("expert", "banque.lettrages", s.pme)) as LettrageRow[];
    const { score, ecartMontant, ecartJours, note } = journal.find((x) => x.ligneId === id)!;
    assert.deepEqual(
      { score, ecart: Number(ecartMontant), ecartJours, note },
      { score: 52, ecart: -0.9, ecartJours: 2, note: "Frais retenus par la banque" },
    );
  });

  it("une écriture d'un autre mois se retrouve et se lettre à la main", async () => {
    const ecriture = await auJournal(-612, "2026-08-20");
    const id = await ligneDuReleve(compte.id, "LOYER RETROUVE", "-612.000");
    const vue = (await auRapprochement()).vueDe(id);
    assert.deepEqual(
      { groupe: vue.groupe, doute: vue.doute, possibles: vue.auJournal.map((p) => p.book_id) },
      { groupe: "question", doute: "au_journal", possibles: [ecriture] },
    );
    await lettrer(id, ecriture);
    assert.equal((await statutDe(id)).status, "rapprochee");
  });

  it("une ligne d'un exercice antérieur au référentiel se lettre aux règles du jour", async () => {
    const { rows } = await s.admin.query<{ avant: string }>(
      "select (min(effective_from) - 200)::text as avant from ref.jurisdiction_packs",
    );
    const { avant } = rows[0]!;
    const ecriture = await auJournal(-431, avant);
    const id = await ligneDuReleve(compte.id, "LIGNE D'UN AUTRE EXERCICE", "-431.000", avant);
    await lettrer(id, ecriture);
    assert.equal((await statutDe(id)).status, "rapprochee");
  });

  it("ignorer une ligne demande un motif, et laisse sa trace", async () => {
    const id = await ligneDuReleve(compte.id, "LIGNE A IGNORER", "-5000.000");
    const classer = (...a: unknown[]) => s.fait("expert", "banque.setLineStatus", id, ...a);
    await assert.rejects(classer("ignoree"), /refus\.motif\.requis/u);
    const motifs = (await s.fait(
      "expert",
      "supervision.motifs",
      "fr",
      "ligne_ignoree",
    )) as RejetMotif[];
    const libre = motifs.find((m) => m.requiresNote)!.id;
    await assert.rejects(classer("ignoree", { motifId: libre }), /refus\.motif\.note_requise/u);
    await assert.rejects(
      s.fait("amel", "banque.setLineStatus", id, "ignoree", { motifId: libre, note: "Moi" }),
      /refus\./u,
    );
    await classer("ignoree", { motifId: libre, note: "Écran de test de la banque" });
    const { status, motifId, note } = await statutDe(id);
    assert.deepEqual(
      { status, motifId, note },
      { status: "ignoree", motifId: libre, note: "Écran de test de la banque" },
    );
    await classer("ouverte");
    const rouverte = await statutDe(id);
    assert.deepEqual([rouverte.status, rouverte.motifId ?? null], ["ouverte", null]);
    const { rows } = await s.admin.query<{ action: string; motif_id: string; note: string }>(
      `select action, motif_id, payload ->> 'note' as note from audit.event_log
        where object_id = $1 order by at`,
      [id],
    );
    assert.deepEqual(
      rows.map((r) => [r.action, r.motif_id, r.note]),
      [
        ["banque.ligne_ignoree", libre, "Écran de test de la banque"],
        ["banque.ligne_rouverte", libre, "Écran de test de la banque"],
      ],
    );
    // Une ligne rapprochée ne se rouvre pas par ce chemin.
    await lettrer(id, await auJournal(-5000));
    await assert.rejects(classer("ouverte"), /refus\.banque\.ligne_deja_lettree/u);
  });

  it("une charge que porte une facture ouverte ne s'inscrit que si la personne le confirme", async () => {
    const piece = await factureInscrite(77_000, "651");
    const id = await ligneDuReleve(compte.id, "AGIOS OU FACTURE", "-77.000");
    const e = (await s.fait("expert", "banque.ecritureDeLigne", id, "interets")) as EcritureDeLigne;
    const passer = (sansFacture?: boolean) =>
      s.fait("expert", "banque.inscrireLaLigne", {
        ligneId: id,
        nature: "interets",
        operation: null,
        lignes: e.nature!.lignes,
        retenir: false,
        sansFacture,
      });
    await assert.rejects(passer(), /refus\.banque\.facture_ouverte/u);
    assert.equal((await statutDe(id)).status, "ouverte");
    await passer(true);
    assert.equal((await statutDe(id)).status, "rapprochee");
    assert.equal((await ouvertesDe([piece])).length, 1);
  });

  it("une pièce qui cite une autre facture se nomme par son propre numéro", async () => {
    const numeros = { document_no: "AV-7", facture_d_origine: "FA-1" };
    const facture = await factureInscrite(88_000, "601", numeros);
    assert.deepEqual(
      (await ouvertesDe([facture])).map((f) => f.reference),
      ["AV-7"],
    );
    const avoir = await s.deposer("amel", "entite");
    await lireAvec(avoir, "avoir", numeros);
    await s.fait("amel", "collab.envoyer", avoir);
    await s.priseEnCharge(avoir, [
      {
        account_code: compte.accountCode,
        libelle: "Banque",
        debit: "40.000",
        credit: "0",
        tax_code: null,
      },
      { account_code: "601", libelle: "Achat", debit: "0", credit: "40.000", tax_code: "EXO" },
    ]);
    const livre = (await s.fait("expert", "banque.bookLines", {
      tenantId: s.pme,
      accountCode: compte.accountCode,
      from: null,
      to: null,
    })) as BankBookLine[];
    assert.equal(livre.find((b) => b.pieceId === avoir)!.reference, "AV-7");
  });

  it("une ligne en devise s'inscrit au cours de son jour, jamais un pour un", async () => {
    const { rows } = await s.admin.query<{ code: string }>(
      `select account_code as code from public.plan_comptable_v
        where tenant_id is null and account_code like left($1, -1) || '%' and account_code <> $1
        order by length(account_code) desc, account_code desc limit 1`,
      [compte.accountCode],
    );
    const enEuros = {
      code: rows[0]!.code,
      id: (await s.fait("expert", "banque.createAccount", {
        tenantId: s.pme,
        entityId: null,
        label: "Banque en euros",
        devise: "EUR",
        accountCode: rows[0]!.code,
      })) as string,
    };
    const id = await ligneDuReleve(enEuros.id, "AGIOS EN EUROS", "-100.00");
    await assert.rejects(inscrire(id, "interets"), /refus\.banque\.cours_a_saisir/u);
    await s.fait("expert", "office.saisirUnCours", {
      orgId: s.cabinet,
      devise: "EUR",
      versDevise: "TND",
      date: "2026-10-09",
      taux: "3.4",
      tauxConfirme: "3.4",
      unite: 1,
      source: "BCT",
    });
    const [ecriture] = await inscrire(id, "interets");
    const { rows: passee } = await s.admin.query<Record<string, string>>(
      `select e.devise, l.account_code, l.debit::text, l.credit::text, l.devise_origine,
              l.montant_origine::float8 as origine
         from socle.ecritures e join socle.ecriture_lignes l on l.ecriture_id = e.id
        where e.id = $1 order by l.debit desc`,
      [ecriture],
    );
    assert.deepEqual(
      passee.map((l) => [l["devise"], l["debit"], l["credit"], l["devise_origine"], l["origine"]]),
      [
        ["TND", "340.000", "0.000", "EUR", 100],
        ["TND", "0.000", "340.000", "EUR", 100],
      ],
    );
    assert.equal(passee[1]!["account_code"], enEuros.code);
    // Le livre de cette banque se lit dans sa devise ; une correction repart des montants saisis.
    const livre = (await s.fait("expert", "banque.bookLines", {
      tenantId: s.pme,
      accountCode: enEuros.code,
      from: null,
      to: null,
    })) as BankBookLine[];
    assert.deepEqual(
      livre.map((b) => [b.id, Number(b.montant)]),
      [[ecriture, -100]],
    );
    const relue = (await s.fait("expert", "banque.ecritureDeLigne", id, null)) as EcritureDeLigne;
    assert.equal(Number(relue.nature!.lignes[0]!.debit), 100);

    // Une facture en euros se règle depuis ce compte, à ce qui reste dû en euros.
    const piece = await s.deposer("amel", "entite");
    await s.lire("amel", piece);
    await s.admin.query(
      `insert into capture.analyses
         (tenant_id, piece_id, extraction_id, pack_version_id, normalisation, controles, verdict, motifs)
       select x.tenant_id, x.piece_id, x.id, $2,
              '{"etat":"tranche","devise":"EUR","montants":{"ttc":20000,"tva":null}}'::jsonb,
              '[{"controle":"essai","ok":true}]'::jsonb, 'à comptabiliser', '[{"motif":"essai"}]'::jsonb
         from capture.extractions x where x.piece_id = $1`,
      [piece, s.pack],
    );
    await s.fait("amel", "collab.envoyer", piece);
    await s.priseEnCharge(
      piece,
      [
        {
          account_code: "601",
          libelle: "Achat",
          debit: "680.000",
          credit: "0",
          tax_code: "EXO",
        },
        {
          account_code: "401",
          libelle: "Tiers",
          debit: "0",
          credit: "680.000",
          tax_code: null,
        },
      ],
      "2026-10-10",
    );
    const vues = facturesDuCompte(await ouvertesDe([piece]), "EUR", "TND");
    assert.deepEqual(
      vues.map((f) => Number(f.reste)),
      [200],
    );
    const virement = await ligneDuReleve(enEuros.id, "VIR FOURNISSEUR EUROS", "-200.00");
    await regler(virement, repartirSurFactures("-200.00", vues, 2)!.reglements);
    assert.deepEqual(await lettreesA(virement), [
      `401 680.000/0.000 · ${enEuros.code} 0.000/680.000`,
    ]);
    assert.deepEqual(await ouvertesDe([piece]), []);
  });

  it("défaire un règlement né de la ligne : qui n'en a pas le droit lit à qui le demander", async () => {
    const piece = await factureInscrite(91_000);
    const id = await ligneDuReleve(compte.id, "VIR A DEFAIRE", "-91.000");
    await regler(id, repartirSurFactures("-91.000", await ouvertesDe([piece]), 3)!.reglements);
    // Un assistant du cabinet, affecté au dossier, sans le droit de le tenir.
    await s.admin.query(
      "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'assistant')",
      [s.cabinet, s.gens.bilel.id],
    );
    await s.admin.query(
      `insert into collab.assignments (cabinet_tenant_id, client_tenant_id, collaborator_id)
       values ($1, $2, $3)`,
      [s.cabinet, s.pme, s.gens.bilel.id],
    );
    const motifs = (await s.fait(
      "expert",
      "supervision.motifs",
      "fr",
      "delettrage",
    )) as RejetMotif[];
    await assert.rejects(
      s.fait("bilel", "banque.delettrer", {
        ligneId: id,
        motifId: motifs.find((m) => !m.requiresNote)!.id,
      }),
      /refus\.banque\.reprise_reservee/u,
    );
    assert.equal((await statutDe(id)).status, "rapprochee");
  });
});
