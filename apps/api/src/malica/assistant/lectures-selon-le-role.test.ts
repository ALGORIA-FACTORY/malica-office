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
        totals: { ttc },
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
    await facture("amel", "SECRET PERSONNEL", "999.999", "personnel");

    const moyens = (await s.fait(
      "expert",
      "referentiel.moyensDePaiement",
      s.pack,
      "fr",
      AUJOURDHUI,
    )) as Array<{ tresorerieAccount: string | null }>;
    const compte = (await s.fait("expert", "banque.createAccount", {
      tenantId: s.pme,
      entityId: null,
      label: "Banque d'essai",
      iban: null,
      devise: "TND",
      accountCode: moyens.find((m) => m.tresorerieAccount)!.tresorerieAccount,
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
  });

  it("un collaborateur : ses pièces seulement, et ni banque, ni stock, ni livres", async () => {
    const c = contexte(s.gens.sami);
    const r = await demander(c, "reglements_et_impayes", { limite: 20 });
    assert.ok(r.ok, r.texte);
    assert.match(r.texte, /PÉRIMÈTRE PARTIEL/);
    assert.match(r.texte, /FOURNISSEUR DE SAMI/);
    assert.doesNotMatch(r.texte, /FOURNISSEUR TRANSMIS|SECRET PERSONNEL/);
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
    ]) {
      const r = await demander(c, nom);
      assert.equal(r.ok, false, `${nom} : ${r.texte}`);
      assert.doesNotMatch(r.texte, /FOURNISSEUR|ART-1|TND/, nom);
    }
  });
});
