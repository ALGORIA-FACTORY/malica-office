/**
 * « Parler à Malica » lit ce que la personne a le droit de lire, et rien d'autre : le même dossier,
 * interrogé tour à tour par le dirigeant, un collaborateur, le comptable de la société et sa
 * comptabilité. Vraie base, vraies portes, sous l'identité de chacun (R6) ; rien n'est simulé que
 * les pièces. Les dates se comptent depuis aujourd'hui : l'épreuve ne se périme pas.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { finDuMois } from "@malica/socle/exercice";

import type { Utilisateur } from "../../auth.ts";
import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "../../circuit-d-essai.ts";
import { compteDEssai } from "../../compte-d-essai.ts";
import { fermerLePool, sousIdentite, sousIdentiteDuServeur } from "../../db.ts";
import { lireLaPieceDEssai } from "../../lecture-d-essai.ts";
import { executerRpc } from "../../rpc.ts";
import { creerAppelLocal } from "../appel-local.ts";
import { executerOutil, type ContexteDesOutils } from "./outils.ts";

const JOUR = 86_400_000;
const AUJOURDHUI = new Date().toISOString().slice(0, 10);
const HIER = new Date(Date.now() - JOUR).toISOString().slice(0, 10);
const MOIS = AUJOURDHUI.slice(0, 7);
/** Le numéro d'essai ne désigne aucun compte : il est fait de zéros. */
const NUMERO = "00000000000000000000";

describe("chaque rôle lit sa part du dossier", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `lectures-${Date.now()}`;
  let s: SocieteDEssai;
  let comptable: Utilisateur;
  let personnelle = "";

  /** Une facture lue par la vraie porte, son total jugé, son échéance imprimée hier. */
  async function facture(
    qui: "amel" | "sami",
    emetteur: string,
    ttc: string,
    vis: "entite" | "personnel" = "entite",
  ): Promise<string> {
    const id = await s.deposer(qui, vis);
    await sousIdentiteDuServeur(s.gens[qui].id, (db) =>
      lireLaPieceDEssai(db, id, {
        document_kind: "facture_achat",
        issuer: emetteur,
        document_date: HIER,
        currency: "TND",
        totals: { ttc, base_ht: ttc },
      }),
    );
    await s.admin.query(
      `insert into capture.analyses
         (tenant_id, piece_id, extraction_id, pack_version_id, normalisation, controles, verdict, motifs)
       select e.tenant_id, e.piece_id, e.id, $2, $3::jsonb,
              '[{"code":"arithmetique","statut":"conforme","motif":"essai"}]'::jsonb,
              'à comptabiliser', '[{"motif":"essai"}]'::jsonb
         from capture.extractions e where e.piece_id = $1 order by e.created_at desc limit 1`,
      [
        id,
        s.pack,
        JSON.stringify({
          etat: "tranche",
          montants: { bases: [], tva: null, ttc: Math.round(Number(ttc) * 1000) },
        }),
      ],
    );
    const [a, m, j] = HIER.split("-");
    await s.admin.query(
      `insert into capture.champs_lus
         (tenant_id, piece_id, lecture_id, grille_id, grille_code, grille_champ_id, champ_code,
          valeur, statut, citations, issue)
       select p.tenant_id, p.id, gen_random_uuid(), g.id, g.code, gc.id, gc.code,
              $2, 'conforme', '[{"page":1,"ordinal":0}]'::jsonb, 'prouvee'
         from capture.pieces p, ref.grilles g join ref.grille_champs gc on gc.grille_id = g.id
        where p.id = $1 and g.code = 'facture' and gc.code = 'date_echeance' limit 1`,
      [id, `${j}/${m}/${a}`],
    );
    return id;
  }

  const contexte = (u: Utilisateur, comptabilite = false): ContexteDesOutils => ({
    // L'identité que porte la route de l'assistant.
    api: creerAppelLocal((t) => sousIdentite(u.id, t)),
    tenantId: comptabilite ? s.cabinet : s.pme,
    locale: "fr",
    organisation: {
      jurisdiction: "TN",
      currency: "TND",
      kind: comptabilite ? "cabinet" : "pme",
    },
    aujourdhui: AUJOURDHUI,
    conseil: async () => {
      throw new Error("le conseil ne devait pas être appelé");
    },
    idProposition: () => "00000000-0000-4000-8000-0000000000aa",
  });

  const demander = async (ctx: ContexteDesOutils, nom: string, entree: unknown = {}) => {
    const r = await executerOutil(ctx, nom, entree);
    return {
      ok: r.ok,
      texte: (r.ok ? r.sources.map((x) => `${x.titre}\n${x.texte}`).join("\n") : r.erreur).replace(
        /[\u00a0\u202f]/g,
        " ",
      ),
    };
  };

  before(async () => {
    s = await monterUneSociete(marque);
    // La société embauche son comptable : une place comprise dans l'offre.
    const u = await compteDEssai(`${marque}-comptable@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(u);
    comptable = u;
    await s.fait("amel", "facturation.inviterComptableInterne", u.email, s.pme);
    const sienne = <T>(methode: string, ...args: unknown[]) =>
      sousIdentiteDuServeur(u.id, (db) =>
        executerRpc(db, { depot: "collab", methode, args }),
      ) as Promise<T>;
    const [invitation] = await sienne<Array<{ id: string }>>("invitationsPourMoi");
    await sienne("repondreAInvitation", invitation!.id, true);

    // Trois factures : transmise et inscrite, gardée par un collaborateur, personnelle.
    const transmise = await facture("amel", "FOURNISSEUR TRANSMIS", "100.000");
    await s.fait("amel", "capture.enregistrerPaiement", {
      pieceId: transmise,
      packId: s.pack,
      moyenCode: "virement",
      montantMineur: 40_000,
      devise: "TND",
      payeLe: HIER,
      reference: null,
    });
    await s.fait("amel", "collab.envoyer", transmise);
    await s.priseEnCharge(transmise, undefined, AUJOURDHUI);
    await facture("sami", "FOURNISSEUR DE SAMI", "7.500");
    personnelle = await facture("amel", "SECRET PERSONNEL", "999.999", "personnel");

    const moyens = (await s.fait(
      "expert",
      "referentiel.moyensDePaiement",
      s.pack,
      "fr",
      AUJOURDHUI,
    )) as Array<{ tresorerieAccount: string | null }>;
    // Le compte de la banque sert à plusieurs moyens ; celui de la caisse, aux seules espèces.
    const tresorerie = moyens.find(
      (m) =>
        m.tresorerieAccount &&
        moyens.filter((x) => x.tresorerieAccount === m.tresorerieAccount).length > 1,
    )!.tresorerieAccount!;
    const compte = (await s.fait("expert", "banque.createAccount", {
      tenantId: s.pme,
      entityId: null,
      label: "Banque d'essai",
      iban: null,
      devise: "TND",
      accountCode: tresorerie,
    })) as string;
    await s.fait("expert", "banque.importLines", {
      tenantId: s.pme,
      compteId: compte,
      batchId: marque,
      lines: [
        {
          at: HIER,
          label: `VIR ${NUMERO} ESSAI`,
          montant: "-40.000",
          reference: null,
          idempotencyKey: `${marque}-l1`,
        },
      ],
    });
    const [categorie] = (await s.fait("expert", "stocks.categories", s.pack, "fr")) as Array<{
      id: string;
      accountStock: string;
      accountVariation: string;
    }>;
    const article = (await s.fait("expert", "stocks.createItem", {
      tenantId: s.pme,
      entityId: null,
      categoryId: categorie!.id,
      reference: "ART-1",
      designation: "Article d'essai",
      unite: "u",
      methode: "cump",
      accountStock: categorie!.accountStock,
      accountVariation: categorie!.accountVariation,
      devise: "TND",
      packVersionId: s.pack,
    })) as string;
    await s.fait("expert", "stocks.addMouvement", {
      tenantId: s.pme,
      itemId: article,
      sens: "entree",
      at: HIER,
      quantite: "4",
      coutUnitaire: "2.500",
    });
  });

  /** Les charges du mois d'hier : celles que l'écran « Vos charges » montre à cette personne. */
  const charges = (ctx: ContexteDesOutils, entree: object = {}) =>
    demander(ctx, "charges_par_famille", { du: HIER.slice(0, 7), au: MOIS, ...entree });

  after(async () => {
    await s.fermer();
    await fermerLePool();
  });

  it("le dirigeant : tout ce qui est à la société, et des livres les seuls totaux", async () => {
    const c = contexte(s.gens.amel);
    const r = await demander(c, "reglements_et_impayes", { limite: 20 });
    assert.ok(r.ok, r.texte);
    assert.match(r.texte, /FOURNISSEUR TRANSMIS : 60,000 TND \(1 facture\)/);
    assert.match(r.texte, /Règlement inscrit : [^,]+, payé le \S+, 40,000 TND/);
    // L'échéance imprimée « jj/mm/aaaa » se lit, et hier est dépassé.
    assert.match(r.texte, new RegExp(`Échéance imprimée : ${HIER} — DÉPASSÉE`));
    assert.match(r.texte, /FOURNISSEUR DE SAMI/);
    // Pas même la sienne : l'espace personnel n'est pas le dossier.
    assert.doesNotMatch(r.texte, /SECRET PERSONNEL|999,999/);

    const banque = await demander(c, "releves_bancaires");
    assert.match(banque.texte, /Sorties : 40,000 TND \(1\)/);
    assert.ok(!banque.texte.includes(NUMERO));
    assert.match((await demander(c, "etat_du_stock")).texte, /ART-1[^\n]*valeur 10,000 TND/);

    const balance = await demander(c, "balance_comptable", { du: MOIS, au: MOIS });
    assert.match(balance.texte, /classe 6 : débit 100,000 TND/);
    assert.doesNotMatch(balance.texte, /- 601|- 401/);

    const familles = await charges(c);
    assert.ok(familles.ok, familles.texte);
    assert.match(familles.texte, /HORS TAXES/);
    assert.match(familles.texte, /Total : \d/);
    assert.doesNotMatch(familles.texte, /PÉRIMÈTRE PARTIEL|999,999/);
    const ventes = await demander(c, "ventes_par_client");
    assert.match(ventes.texte, /Aucune facture de vente lue/);
    // L'espace personnel ne s'ouvre pas non plus par son identifiant.
    assert.match((await demander(c, "piece_ouvrir", { piece_id: personnelle })).texte, /personnel/);
  });

  it("le dernier cours connu, au jour demandé, sans le cours d'un autre dossier", async () => {
    const cours = (jour: string, taux: string, origine: string, dossier: string | null = null) =>
      s.admin.query(
        `insert into parametrage.cours_de_change
           (tenant_id, dossier_id, origine, devise, vers_devise, date_du_cours, taux, unite, source,
            motif, saisi_par)
         values ($1, $2, $3, 'USD', 'TND', $4::date, $5, 1, 'BCT', $6, $7)`,
        [
          s.pme,
          dossier,
          origine,
          jour,
          taux,
          origine === "saisie" ? null : "essai",
          s.gens.amel.id,
        ],
      );
    const AVANT = new Date(Date.now() - 10 * JOUR).toISOString().slice(0, 10);
    await cours(AVANT, "1.1111", "saisie");
    await cours(HIER, "2.2222", "saisie");
    await cours(HIER, "9.9999", "derogation_dossier", s.pme);
    const lire = (u: Utilisateur, entree: object = {}) =>
      demander(contexte(u), "cours_de_change", { devise: "USD", ...entree });
    const aujourdhui = await lire(s.gens.amel);
    assert.match(
      aujourdhui.texte,
      new RegExp(`1 USD = 2,2222 TND, cours du ${HIER}, source Banque centrale de Tunisie`),
    );
    assert.doesNotMatch(aujourdhui.texte, /1,1111|9,9999/);
    assert.match((await lire(s.gens.amel, { date: AVANT })).texte, /1,1111/);
    const ailleurs = await compteDEssai(`${marque}-cours@essai.local`, "MotDePasseTresLong2026!");
    assert.doesNotMatch((await lire(ailleurs!)).texte, /2,2222|1,1111/);
  });

  it("un collaborateur : ses pièces seulement, et ni banque, ni stock, ni livres", async () => {
    const c = contexte(s.gens.sami);
    const r = await demander(c, "reglements_et_impayes", { limite: 20 });
    assert.ok(r.ok, r.texte);
    assert.match(r.texte, /PÉRIMÈTRE PARTIEL/);
    assert.match(r.texte, /FOURNISSEUR DE SAMI/);
    assert.doesNotMatch(r.texte, /FOURNISSEUR TRANSMIS|SECRET PERSONNEL/);
    const siennes = await charges(c, { famille: "FOURNISSEUR" });
    assert.match(siennes.texte, /PÉRIMÈTRE PARTIEL/);
    assert.doesNotMatch(siennes.texte, /TRANSMIS|100,000/);
    assert.match((await demander(c, "ventes_par_client")).texte, /PÉRIMÈTRE PARTIEL/);
    for (const [nom, entree] of [
      ["releves_bancaires", {}],
      ["etat_du_stock", {}],
      ["balance_comptable", {}],
      ["immobilisations", {}],
      ["retenues_du_mois", { mois: MOIS }],
      ["resultat_comptabilise", {}],
    ] as const) {
      const x = await demander(c, nom, entree);
      assert.equal(x.ok, false, `${nom} : ${x.texte}`);
      assert.match(x.texte, /pas ouvert au rôle/, nom);
      assert.doesNotMatch(x.texte, /TND/, nom);
    }
  });

  it("l'autre collaborateur ne voit la facture de personne", async () => {
    const r = await demander(contexte(s.gens.sonia), "reglements_et_impayes", { limite: 20 });
    assert.match(r.texte, /Aucune facture ne correspond/);
    assert.doesNotMatch(r.texte, /FOURNISSEUR|SECRET/);
  });

  it("le comptable de la société : la banque et le stock, jamais le personnel d'autrui", async () => {
    const c = contexte(comptable);
    const r = await demander(c, "reglements_et_impayes", { limite: 20 });
    assert.ok(r.ok, r.texte);
    assert.match(r.texte, /FOURNISSEUR TRANSMIS/);
    assert.doesNotMatch(r.texte, /SECRET PERSONNEL|999,999/);
    assert.match((await demander(c, "releves_bancaires")).texte, /Sorties : 40,000 TND/);
    assert.match((await demander(c, "etat_du_stock")).texte, /ART-1/);
    const familles = await charges(c);
    assert.ok(familles.ok, familles.texte);
    assert.doesNotMatch(familles.texte, /PÉRIMÈTRE PARTIEL|999,999/);
    assert.ok((await demander(c, "ventes_par_client")).ok);
  });

  it("la comptabilité : ce que le client lui a transmis, ses livres en détail, le nom en tête", async () => {
    const c = contexte(s.gens.expert, true);
    const client = `SOCIETE ${marque}`;
    const suivis = await demander(c, "clients_de_la_comptabilite");
    assert.match(suivis.texte, new RegExp(`${client} : mandat en vigueur`));

    const r = await demander(c, "reglements_et_impayes", { client, etat: "toutes", limite: 20 });
    assert.ok(r.ok, r.texte);
    assert.match(r.texte, new RegExp(`Dossier du client « ${client} »`));
    assert.match(r.texte, /FOURNISSEUR TRANSMIS/);
    assert.doesNotMatch(r.texte, /FOURNISSEUR DE SAMI|SECRET PERSONNEL/);
    assert.match(r.texte, /Celles qu'il garde ne sont pas comptées/);

    const balance = await demander(c, "balance_comptable", {
      client,
      du: MOIS,
      au: finDuMois(MOIS).slice(0, 7),
      compte: "401",
    });
    assert.match(balance.texte, /- 401[^\n]*crédit 100,000 TND/);
    assert.match(balance.texte, /Grand livre des comptes 401/);

    const familles = await charges(c, { client, famille: "FOURNISSEUR" });
    assert.ok(familles.ok, familles.texte);
    assert.doesNotMatch(familles.texte, /DE SAMI|7,500|999,999/);
    assert.ok((await demander(c, "ventes_par_client", { client })).ok);
    const echeances = await demander(c, "echeances_des_clients");
    assert.ok(echeances.ok, echeances.texte);
    assert.match(echeances.texte, /Clients regardés, mandat en vigueur : [1-9]/);
    assert.ok(echeances.texte.includes(client), echeances.texte);
  });

  it("les outils d'une comptabilité refusent la société, quel que soit le rôle", async () => {
    for (const u of [s.gens.amel, s.gens.sami, comptable])
      assert.match(
        (await demander(contexte(u), "echeances_des_clients")).texte,
        /n'existe que pour une comptabilité/,
      );
  });

  it("une personne d'ailleurs n'ouvre rien, même en nommant la société", async () => {
    const u = await compteDEssai(`${marque}-ailleurs@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(u);
    const c = contexte(u);
    for (const nom of [
      "reglements_et_impayes",
      "releves_bancaires",
      "etat_du_stock",
      "balance_comptable",
      "charges_par_famille",
      "ventes_par_client",
    ]) {
      const r = await demander(c, nom);
      assert.equal(r.ok, false, `${nom} : ${r.texte}`);
      assert.doesNotMatch(r.texte, /FOURNISSEUR|ART-1|TND/, nom);
    }
  });

  it("le mandat fini, le fil de la comptabilité ne garde rien de ce client", async () => {
    const expert = s.gens.expert;
    const enSonNom = <T>(methode: string, ...args: unknown[]) =>
      sousIdentiteDuServeur(expert.id, (db) =>
        executerRpc(db, { depot: "conversations", methode, args }, "serveur"),
      ) as Promise<T>;
    const { id } = await enSonNom<{ id: string }>("ouvrirNouvelle", s.cabinet);
    const echange = (question: string, reponse: string, clients: string[]) =>
      enSonNom("ajouter", {
        conversationId: id,
        question,
        reponse,
        sources: [{ cle: "malica:tva", genre: "liste", titre: "essai", objetId: null }],
        clients,
      });
    await echange("Q1", "TVA du client", [s.pme]);
    await echange("Q2", "TVA de la comptabilité", []);
    // La marque se range avec les sources sans en être une.
    const [, premiere] = await enSonNom<Array<{ sources: unknown[]; clients: string[] | null }>>(
      "ouvrir",
      id,
    );
    assert.equal(premiere!.sources.length, 1);
    assert.deepEqual(premiere!.clients, [s.pme]);
    const fil = async () =>
      (await enSonNom<Array<{ contenu: string }>>("ouvrir", id)).map((m) => m.contenu);
    assert.deepEqual(await fil(), ["Q1", "TVA du client", "Q2", "TVA de la comptabilité"]);

    await s.admin.query(
      `update identity.engagements set status = 'termine', ends_on = current_date - 1
        where pme_org_id = $1 and cabinet_org_id = $2`,
      [s.pme, s.cabinet],
    );
    assert.deepEqual(await fil(), ["Q2", "TVA de la comptabilité"]);
    const c = contexte(expert, true);
    const r = await demander(c, "charges_par_famille", { client: `SOCIETE ${marque}` });
    assert.equal(r.ok, false, r.texte);
  });
});
