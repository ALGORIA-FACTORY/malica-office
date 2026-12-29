/**
 * Les règles de droit qui suivent l'activité : la nomenclature propose un code depuis les mots de
 * la carte ou de la personne, le moteur décide, un fait inconnu devient une question.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/les-regles-suivent-l-activite.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { ActiviteProposee, DroitDeLActivite, GroupeDeDroit } from "./depots/activites.ts";
import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import { fermerLePool } from "./db.ts";

describe("les règles suivent l'activité", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let ailleurs: SocieteDEssai;

  before(async () => {
    s = await monterUneSociete(`activite-${Date.now()}`);
    ailleurs = await monterUneSociete(`activite-autre-${Date.now()}`);
  });
  after(async () => {
    await s.fermer();
    await ailleurs.fermer();
    await fermerLePool();
  });

  const proposer = async (texte: string) =>
    (await s.fait("amel", "activites.proposer", s.pme, texte)) as ActiviteProposee[];
  const droit = async (
    activite: string,
    faits: Record<string, string> = {},
    jour = "2026-12-29",
  ) => {
    const r = (await s.fait("expert", "activites.droit", {
      tenantId: s.pme,
      activite,
      jour,
      faits,
    })) as DroitDeLActivite;
    return (groupe: string) => r.groupes.find((g) => g.groupe === groupe)!;
  };
  const taux = (g: GroupeDeDroit) => g.retenue?.parametre?.valeur ?? null;
  const demandes = (g: GroupeDeDroit) => [
    ...new Set(g.enAttente.flatMap((e) => e.faits.map((f) => f.code))),
  ];

  /** Ce qu'une carte fiscale ou une personne écrit, et le code qu'elle doit pouvoir choisir. */
  const ECRITS: readonly (readonly [string, string])[] = [
    ["boulangerie pâtisserie", "10.71"],
    ["Programmation informatique", "62.01"],
    ["développement de logiciels", "62.01"],
    ["mise à disposition de logiciels en ligne", "63.11"],
    ["conseil informatique", "62.02"],
    ["restaurant", "56.11"],
    ["café", "56.31"],
    ["vente de vêtements", "47.71"],
    ["cabinet d'expertise comptable", "69.20"],
    ["avocat", "69.10"],
    ["pharmacie", "47.73"],
    ["salon de coiffure", "96.02"],
    ["médecin généraliste", "86.21"],
    ["dentiste", "86.23"],
    ["promotion immobilière", "41.10"],
    ["agence immobilière", "68.31"],
    ["travaux de construction de bâtiments", "41.20"],
    ["électricité bâtiment", "43.21"],
    ["plomberie", "43.22"],
    ["menuiserie bois", "16.23"],
    ["transport routier de marchandises", "49.41"],
    ["taxi", "49.32"],
    ["location de voitures", "77.11"],
    ["agence de voyages", "79.11"],
    ["hôtel", "55.10"],
    ["élevage de volailles", "01.47"],
    ["oléiculture", "01.26"],
    ["huilerie d'olive", "10.41"],
    ["confection de vêtements", "14.13"],
    ["commerce de gros de matériel informatique", "46.51"],
    ["alimentation générale", "47.11"],
    ["quincaillerie", "47.52"],
    ["réparation automobile", "45.20"],
    ["publicité", "73.11"],
    ["nettoyage de bureaux", "81.21"],
    ["centre d'appels", "82.20"],
    ["architecte", "71.11"],
    ["bureau d'études ingénierie", "71.12"],
    ["école privée primaire", "85.20"],
    ["imprimerie", "18.12"],
    ["محاماة", "69.10"],
    ["مخبزة", "10.71"],
    ["مقهى", "56.31"],
    ["صيدلية", "47.73"],
  ];
  it("chaque activité écrite propose son code, le plus souvent en tête", async () => {
    const rangs = await Promise.all(
      ECRITS.map(async ([texte, code]) => {
        const codes = (await proposer(texte)).map((p) => p.code);
        return { texte, code, rang: codes.indexOf(code), codes: codes.join(" ") };
      }),
    );
    assert.deepEqual(
      rangs.filter((r) => r.rang < 0),
      [],
    );
    const enTete = rangs.filter((r) => r.rang === 0).length;
    assert.ok(
      enTete >= rangs.length * 0.8,
      `${enTete}/${rangs.length} en tête : ${JSON.stringify(rangs.filter((r) => r.rang > 0))}`,
    );
  });

  it("un code écrit se propose lui-même", async () => {
    assert.equal((await proposer("10.71"))[0]?.code, "10.71");
  });

  it("un texte vide ou inconnu ne propose rien", async () => {
    assert.deepEqual(await proposer("   "), []);
    assert.deepEqual(await proposer("zzzxqj"), []);
  });

  it("refuse un code large, un code inconnu, un fait inconnu ou mal dit", async () => {
    await assert.rejects(droit("10"), /refus\.activite\.classe_attendue/);
    await assert.rejects(droit("99.99"), /refus\.activite\.classe_attendue/);
    await assert.rejects(droit("10.71", { inconnu: "oui" }), /refus\.activite\.fait_inconnu/);
    await assert.rejects(
      droit("10.71", { totalement_exportatrice: "peut-être" }),
      /refus\.activite\.fait_inconnu/,
    );
  });

  it("une autre société ne se lit pas", async () => {
    await assert.rejects(
      ailleurs.fait("amel", "activites.droit", {
        tenantId: s.pme,
        activite: "10.71",
        jour: "2026-12-29",
        faits: {},
      }),
      /refus\.activite\.societe_introuvable/,
    );
    assert.deepEqual(await ailleurs.fait("amel", "activites.proposer", s.pme, "restaurant"), []);
  });

  it("une boulangerie paie la TFP des industries manufacturières, sauf fait à demander", async () => {
    const tfp = (await droit("10.71"))("TFP_TAUX");
    assert.equal(taux(tfp), "0.01");
    assert.match(tfp.retenue!.reference, /88-145/);
    assert.deepEqual(demandes(tfp), ["totalement_exportatrice", "avantage_developpement_regional"]);
    const exportatrice = (await droit("10.71", { totalement_exportatrice: "oui" }))("TFP_TAUX");
    assert.equal(exportatrice.retenue?.parametre?.code, "TFP_EXO_EXPORT_DEV_REGIONAL");
  });

  it("un éditeur de logiciel : taux généraux, et pas de suspension de TVA à l'export", async () => {
    const lire = await droit("62.01", {
      totalement_exportatrice: "non",
      avantage_developpement_regional: "non",
      personne_morale: "oui",
    });
    assert.equal(taux(lire("TFP_TAUX")), "0.02");
    assert.equal(taux(lire("IS_TAUX")), "0.2");
    const suspension = lire("TVA_SUSPENSION_EXPORT");
    assert.deepEqual([suspension.retenue, suspension.enAttente], [null, []]);
  });

  it("un service utilisé au Sénégal n'est pas réalisé en Tunisie ; sans le savoir, on demande", async () => {
    const inconnu = (await droit("62.01"))("TVA_LIEU_DU_SERVICE");
    assert.equal(inconnu.retenue, null);
    assert.deepEqual([...new Set(demandes(inconnu))], ["service_utilise_hors_tunisie"]);
    const connu = (await droit("62.01", { service_utilise_hors_tunisie: "oui" }))(
      "TVA_LIEU_DU_SERVICE",
    );
    assert.match(connu.retenue!.effet, /exportation/);
  });

  it("l'exonération de quatre ans suit l'attestation, 2025 ou 2027 ; sinon la déduction dégressive de l'article 71", async () => {
    const pour = async (activite: string, le: string) =>
      (
        await droit(
          activite,
          {
            creation_sans_reprise: "oui",
            comptabilite_conforme: "oui",
            entree_en_activite_dans_les_deux_ans: "oui",
            quatre_premieres_annees: "oui",
            attestation_investissement_le: le,
          },
          "2027-06-01",
        )
      )("IS_EXONERATION").retenue?.code ?? null;
    assert.equal(await pour("62.01", "2025-05-01"), "IS_EXONERATION_LF2024");
    assert.equal(await pour("62.01", "2026-05-01"), "IS_DEDUCTION_DEGRESSIVE");
    assert.equal(await pour("62.01", "2027-05-01"), "IS_EXONERATION_LF2027");
    assert.equal(await pour("47.71", "2027-05-01"), null);
  });

  it("le commerce est exclu de l'exonération sans rien demander", async () => {
    const g = (await droit("47.71", {}, "2027-06-01"))("IS_EXONERATION");
    assert.deepEqual([g.retenue, g.enAttente], [null, []]);
  });

  it("les accidents du travail : la ligne du décret, ou rien quand il ne nomme pas l'activité", async () => {
    const at = async (code: string, faits: Record<string, string> = {}) =>
      taux((await droit(code, { entreprise_artisanale: "non", ...faits }))("CNSS_ATMP"));
    assert.equal(await at("10.71"), "0.016");
    assert.equal(await at("41.20"), "0.038");
    assert.equal(await at("49.41"), "0.04");
    assert.equal(await at("47.71"), "0.005");
    assert.equal(await at("77.11", { location_avec_chauffeur: "oui" }), "0.025");
    // Le décret ne dit pas où se range la fabrication d'ouvrages en métaux.
    assert.equal(await at("25.11"), null);
  });

  it("le forfait se ferme par la liste du décret en zone communale, par le chiffre d'affaires, par la forme", async () => {
    const tenu = {
      personne_morale: "non",
      conditions_du_forfait_tenues: "oui",
      chiffre_d_affaires_annuel: "60000",
    };
    const forfait = async (code: string, faits: Record<string, string>) =>
      (await droit(code, faits))("REGIME_FORFAITAIRE");
    assert.equal(
      (await forfait("96.02", { ...tenu, dans_la_liste_exclue_du_forfait: "non" })).retenue?.code,
      "FORFAIT_POSSIBLE",
    );
    assert.equal((await forfait("56.31", { ...tenu, zone_communale: "oui" })).retenue, null);
    assert.equal(
      (await forfait("56.31", { ...tenu, zone_communale: "non" })).retenue?.code,
      "FORFAIT_POSSIBLE",
    );
    assert.deepEqual(demandes(await forfait("56.31", tenu)), ["zone_communale"]);
    assert.equal(
      (
        await forfait("56.31", {
          ...tenu,
          zone_communale: "non",
          chiffre_d_affaires_annuel: "100001",
        })
      ).retenue,
      null,
    );
    assert.deepEqual(demandes(await forfait("56.31", { personne_morale: "oui" })), []);
  });

  const codeRetenu = async (
    activite: string,
    groupe: string,
    faits: Record<string, string> = {},
    jour?: string,
  ) => (await droit(activite, faits, jour))(groupe).retenue?.code ?? null;

  it("le FODEC suit la liste des produits : nommé, à demander, jamais dû sur la revente", async () => {
    const meubles = (await droit("31.09"))("FODEC");
    assert.deepEqual([meubles.retenue?.code, taux(meubles)], ["FODEC_FABRICANT", "0.01"]);
    const plastique = (await droit("22.22"))("FODEC");
    assert.equal(plastique.retenue, null);
    assert.deepEqual(demandes(plastique), ["produit_de_la_liste_fodec"]);
    assert.equal(await codeRetenu("47.59", "FODEC"), "FODEC_REVENTE");
    // La liste ne porte que des produits : aucune règle inventée pour un service ni un aliment.
    for (const code of ["62.01", "10.71"]) {
      const g = (await droit(code))("FODEC");
      assert.deepEqual([g.retenue, g.enAttente], [null, []], code);
    }
  });

  it("le droit de consommation suit le tableau ; le marbre local en sort de 2027 à 2031", async () => {
    const pour = (code: string, faits = {}, jour?: string) =>
      codeRetenu(code, "DROIT_DE_CONSOMMATION", faits, jour);
    assert.equal(await pour("11.05"), "DC_FABRICANT");
    // 19.05 est sorti du tableau (loi de finances 2019, art. 69).
    assert.equal(await pour("10.71"), null);
    assert.deepEqual(demandes((await droit("20.42"))("DROIT_DE_CONSOMMATION")), [
      "produit_du_tableau_du_droit_de_consommation",
    ]);
    assert.equal(await pour("23.70", {}, "2026-12-29"), "DC_PIERRE_AVANT_LF_DE_2027");
    assert.equal(await pour("23.70", {}, "2027-01-01"), "DC_PIERRE_LOCALE_RETIREE");
    assert.equal(await pour("23.70", {}, "2032-01-01"), "DC_FABRICANT");
  });

  it("le développement régional suit la délégation et la liste des activités exclues", async () => {
    const investi = { investissement_direct: "oui", comptabilite_conforme: "oui" };
    const pour = (code: string, zone: string, groupe = "IS_DEVELOPPEMENT_REGIONAL", faits = {}) =>
      codeRetenu(code, groupe, { ...investi, zone_developpement_groupe: zone, ...faits });
    assert.equal(await pour("62.01", "1"), "IS_REGIONAL_PREMIER_GROUPE");
    assert.equal(await pour("62.01", "2"), "IS_REGIONAL_DEUXIEME_GROUPE");
    assert.equal(await pour("62.01", "0"), null);
    for (const exclue of ["47.11", "10.71", "49.41", "41.10", "96.02", "86.91", "01.13"])
      assert.equal(await pour(exclue, "2"), null, exclue);
    const prime = (
      await droit("13.21", {
        ...investi,
        zone_developpement_groupe: "2",
        artisanat_de_moins_de_cinq_employes: "non",
      })
    )("PRIME_REGIONALE");
    assert.equal(Number(taux(prime)), 0.3);
    // Le décret de 2024 rouvre les primes, pas la déduction, à quatre services agricoles.
    const cereales = { service_agricole_admis_aux_primes: "oui" };
    assert.equal(
      await pour("46.21", "2", "PRIME_REGIONALE", cereales),
      "PRIME_REGIONALE_DEUXIEME_GROUPE",
    );
    assert.equal(await pour("46.21", "2", "IS_DEVELOPPEMENT_REGIONAL", cereales), null);
  });

  it("la délégation se lit dans l'annexe du décret ; inconnue, elle rend les noms proches", async () => {
    const zone = async (delegation: string, jour = "2026-12-29") =>
      (await s.fait("expert", "activites.droit", {
        tenantId: s.pme,
        activite: "62.01",
        jour,
        faits: { investissement_direct: "oui", comptabilite_conforme: "oui" },
        delegation,
      })) as DroitDeLActivite;
    const skhira = await zone("skhira");
    assert.deepEqual(skhira.zone?.trouvee, {
      delegation: "Skhira",
      gouvernorat: "Sfax",
      groupe: 1,
    });
    assert.equal(
      skhira.groupes.find((g) => g.groupe === "IS_DEVELOPPEMENT_REGIONAL")!.retenue?.code,
      "IS_REGIONAL_PREMIER_GROUPE",
    );
    assert.equal((await zone("Béja nord")).zone?.trouvee?.groupe, 2);
    assert.equal((await zone("beja NORD")).zone?.trouvee?.groupe, 2);
    // Ajoutée par le décret n° 2024-182.
    assert.equal((await zone("El Hamma Ouest")).zone?.trouvee?.groupe, 2);
    assert.equal((await zone("El Hamma Ouest", "2024-01-01")).zone?.trouvee, null);
    const kairouan = (await zone("Kairouan")).zone!;
    assert.equal(kairouan.trouvee, null);
    assert.ok(kairouan.proches.some((p) => p.delegation === "Kairouan Nord"));
    const marsa = await zone("La Marsa");
    assert.deepEqual(marsa.zone, { trouvee: null, proches: [] });
    assert.deepEqual(
      demandes(marsa.groupes.find((g) => g.groupe === "IS_DEVELOPPEMENT_REGIONAL")!),
      ["zone_developpement_groupe"],
    );
  });

  it("ce que la relecture des textes a corrigé", async () => {
    const societe = { personne_morale: "oui" };
    const is = (code: string, faits = {}) => codeRetenu(code, "IS_TAUX", { ...societe, ...faits });
    // Art. 49 : le taux réduit ne s'arrête pas à l'agriculture et à l'artisanat.
    assert.equal(await is("38.11", { investissement_de_soutien: "oui" }), "IS_TAUX_10_SOUTIEN");
    assert.equal(await is("62.01", { statut_du_taux_reduit: "oui" }), "IS_TAUX_10_STATUT");
    // Code de la fiscalité locale, art. 37 et 38.
    const homologues = (
      await droit("47.30", { produits_a_prix_homologues: "oui", tcl_sur_l_impot: "non" })
    )("TCL_TAUX");
    assert.deepEqual(
      [homologues.retenue?.code, taux(homologues)],
      ["TCL_PRIX_HOMOLOGUES", "0.001"],
    );
    const forfait = (await droit("96.02", { tcl_sur_l_impot: "oui" }))("TCL_TAUX");
    assert.deepEqual([forfait.retenue?.code, taux(forfait)], ["TCL_SUR_IMPOT", "0.25"]);
    // Décret n° 99-1010 : lignes de l'agriculture et de la chimie.
    const at = async (code: string, faits = {}) =>
      taux((await droit(code, { entreprise_artisanale: "non", ...faits }))("CNSS_ATMP"));
    assert.equal(await at("01.13", { regime_agricole_ameliore: "oui" }), "0.006");
    assert.equal(await at("20.15"), "0.035");
    assert.equal(await at("20.14"), "0.03");
    assert.equal(await at("20.59"), "0.021");
    // La sylviculture n'est pas une exploitation agricole d'office : on demande.
    assert.ok(
      demandes((await droit("02.10", { personne_morale: "non" }))("REGIME_FORFAITAIRE")).includes(
        "activite_agricole",
      ),
    );
  });

  it("chacune des 662 classes se juge, faits inconnus, tous vrais ou tous faux, sans deux règles qui se contredisent", async () => {
    const { rows: classes } = await s.admin.query<{ code: string }>(
      "select code from ref.activites where niveau = 'classe' order by code",
    );
    assert.equal(classes.length, 662);
    const { rows: faits } = await s.admin.query<{ code: string }>(
      "select code from ref.faits_d_activite where type = 'booleen'",
    );
    const tous = (v: string) => Object.fromEntries(faits.map((f) => [f.code, v]));
    for (let i = 0; i < classes.length; i += 40)
      await Promise.all(
        classes
          .slice(i, i + 40)
          .flatMap((c) => [{}, tous("oui"), tous("non")].map((f) => droit(c.code, f))),
      );
  });

  it("chaque paramètre nommé par une règle existe, daté, dans le référentiel", async () => {
    const { rows } = await s.admin.query(
      `select x.code from (select jurisdiction, parametre as code from legal.regles_d_activite
                           union select jurisdiction, parametre from legal.conditions_de_regle) x
        where x.code is not null
          and not exists (select 1 from ref.fiscal_parameters p
                           where p.jurisdiction = x.jurisdiction and p.code = x.code
                             and p.valeur_num is not null)`,
    );
    assert.deepEqual(rows, []);
  });
});
