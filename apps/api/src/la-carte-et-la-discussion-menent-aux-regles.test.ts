/**
 * La carte fiscale et la discussion mènent aux règles : des mots, une classe de la nomenclature, les
 * règles qui la suivent, leurs articles. La base vérifie elle-même que les mots ont été écrits.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/la-carte-et-la-discussion-menent-aux-regles.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import { fermerLePool, sousIdentiteDuServeur } from "./db.ts";
import { activites, type ActiviteDuDossier } from "./depots/activites.ts";
import { conversations } from "./depots/conversations.ts";
import type { AppelApi } from "./malica/appel-local.ts";
import { lisibleParLaPersonne } from "./malica/assistant/outils-commun.ts";
import { executerOutil, type ContexteDesOutils } from "./malica/assistant/outils.ts";

const QUESTION = "Nous faisons du Développement de logiciels. Quels avantages ?";

describe("la carte et la discussion mènent aux règles", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let ailleurs: SocieteDEssai;
  let fil = "";

  before(async () => {
    s = await monterUneSociete(`lien-activite-${Date.now()}`);
    ailleurs = await monterUneSociete(`lien-activite-autre-${Date.now()}`);
    fil = ((await s.fait("amel", "conversations.ouvrirNouvelle", s.pme)) as { id: string }).id;
    await sousIdentiteDuServeur(s.gens.amel.id, (db) =>
      conversations.ajouter(db, {
        conversationId: fil,
        question: QUESTION,
        reponse: "Vendez-vous aussi du matériel ?",
      }),
    );
  });
  after(async () => {
    await s.fermer();
    await ailleurs.fermer();
    await fermerLePool();
  });

  const fiche = (secteur: string | null, validFrom: string) =>
    s.fait("amel", "identite.etablirFiche", {
      tenantId: s.pme,
      regimeImposition: null,
      regimeTva: null,
      secteur,
      formeJuridique: "morale",
      source: "saisie",
      validFrom,
    }) as Promise<{ id: string }>;
  const relever = (
    origine: "carte" | "discussion",
    code: string,
    mots: string | null,
    ou = s,
    conversationId = fil,
  ) =>
    sousIdentiteDuServeur(ou.gens.amel.id, (db) =>
      activites.relever(db, { tenantId: s.pme, code, origine, mots, conversationId }),
    );
  const duDossier = () =>
    s.fait("amel", "activites.duDossier", s.pme) as Promise<ActiviteDuDossier>;
  const lignes = async () =>
    (
      await s.admin.query(
        `select activite_code, origine, mots, fiche_id, message_id, valid_to is null as en_cours
           from identity.activites_du_dossier where tenant_id = $1 order by created_at, origine`,
        [s.pme],
      )
    ).rows;
  const ctx = (): ContexteDesOutils => ({
    api: {
      rpc: <T>(depot: string, methode: string, args: unknown[] = []) =>
        s.fait("amel", `${depot}.${methode}`, ...args) as Promise<T>,
      contenu: () => Promise.reject(new Error("aucune pièce ici")),
    } as AppelApi,
    tenantId: s.pme,
    locale: "fr",
    organisation: { jurisdiction: "TN", currency: "TND", kind: "pme" },
    aujourdhui: "2026-12-29",
    conseil: () => Promise.reject(new Error("le conseil ne devait pas être appelé")),
    idProposition: () => "p",
  });
  const outil = async (nom: string, entree: object = {}) => {
    const r = await executerOutil(ctx(), nom, entree);
    assert.ok(r.ok, r.ok ? "" : r.erreur);
    return r;
  };

  it("sans activité sur la fiche, l'outil fait demander et ne relie rien", async () => {
    const r = await outil("activite_de_la_societe");
    assert.match(r.sources[0]!.texte, /demande à la personne/);
    assert.equal(await relever("carte", "62.01", null), false);
    assert.deepEqual(await lignes(), []);
  });

  it("les mots de la carte se relient par la fiche, une seule fois", async () => {
    const { id } = await fiche("Programmation informatique", "2026-01-01");
    const r = await outil("activite_de_la_societe");
    assert.match(r.sources[0]!.texte, /Sur la carte fiscale : « Programmation informatique »/);
    assert.match(r.sources[0]!.texte, /62\.01 /);
    // Le modèle ne dicte pas les mots de la carte.
    assert.equal(await relever("carte", "62.01", "autre chose"), true);
    assert.equal(await relever("carte", "62.01", null), false);
    assert.deepEqual(await lignes(), [
      {
        activite_code: "62.01",
        origine: "carte",
        mots: "Programmation informatique",
        fiche_id: id,
        message_id: null,
        en_cours: true,
      },
    ]);
  });

  it("les mots de la discussion pointent le message où ils sont écrits ; inventés, rien ne s'écrit", async () => {
    assert.equal(await relever("discussion", "62.01", "élevage de poules"), false);
    // Écrits par Malica, pas par la personne.
    assert.equal(await relever("discussion", "46.51", "matériel"), false);
    assert.equal(await relever("discussion", "62.01", "développement de logiciels"), true);
    const l = (await lignes()).find((x) => x.origine === "discussion");
    const { rows } = await s.admin.query(
      "select role, contenu from agents.conversation_messages where id = $1",
      [l.message_id],
    );
    assert.deepEqual(rows, [{ role: "user", contenu: QUESTION }]);
    assert.deepEqual(
      (await duDossier()).relevees.map((r) => r.origine),
      ["discussion", "carte"],
      "ce que la personne a dit passe d'abord",
    );
  });

  it("une autre société ne lit ni n'écrit ce lien, et le fil d'un autre ne prouve rien", async () => {
    const lu = (await ailleurs.fait("amel", "activites.duDossier", s.pme)) as ActiviteDuDossier;
    assert.deepEqual(lu, { carte: null, relevees: [] });
    await assert.rejects(relever("discussion", "62.02", "logiciels", ailleurs));
    const autre = (await s.fait("expert", "conversations.ouvrirNouvelle", s.pme)) as { id: string };
    await sousIdentiteDuServeur(s.gens.expert.id, (db) =>
      conversations.ajouter(db, {
        conversationId: autre.id,
        question: "C'est un restaurant",
        reponse: "Bien.",
      }),
    );
    assert.equal(await relever("discussion", "56.11", "restaurant", s, autre.id), false);
  });

  it("aucun écran n'écrit ce lien", async () => {
    await assert.rejects(
      s.fait("amel", "activites.relever", { tenantId: s.pme }),
      /refus\.introuvable/,
    );
  });

  it("une classe large ou inconnue se refuse, une ligne ne se réécrit pas", async () => {
    await assert.rejects(relever("carte", "62", null), /refus\.activite\.classe_attendue/);
    await assert.rejects(relever("carte", "99.99", null), /refus\.activite\.classe_attendue/);
    await assert.rejects(
      s.admin.query("update identity.activites_du_dossier set mots = 'x y' where tenant_id = $1", [
        s.pme,
      ]),
      /refus\.activite\.ne_se_reecrit_pas/,
    );
  });

  it("une fiche nouvelle clôt ce qui se lisait sur l'ancienne ; un message effacé laisse les mots", async () => {
    await fiche("Restauration rapide", "2026-06-01");
    assert.equal(await relever("carte", "56.11", null), true);
    assert.deepEqual(
      (await lignes())
        .filter((l) => l.origine === "carte")
        .map((l) => [l.activite_code, l.en_cours]),
      [
        ["62.01", false],
        ["56.11", true],
      ],
    );
    await s.admin.query("delete from agents.conversations where id = $1", [fil]);
    const l = (await lignes()).find((x) => x.origine === "discussion");
    assert.deepEqual([l.message_id, l.mots], [null, "développement de logiciels"]);
  });

  it("les règles viennent avec leur taux, leur article et la question du fait qui manque", async () => {
    const r = await outil("regles_de_l_activite", { activite: "10.71", origine: "hypothese" });
    assert.equal(r.activite, undefined, "un exemple ne se relie pas à la société");
    const tfp = r.sources.find((x) => x.cle.includes("TFP_TAUX"))!;
    assert.match(tfp.texte, /Taux : 1 %/);
    assert.match(tfp.texte, /corpus LF-1989, numero 30/);
    assert.match(tfp.texte, /À demander : .+\?/);
    assert.match(tfp.texte, /totalement_exportatrice/);
    // La personne ne lit ni nom de fait, ni clé de corpus.
    assert.doesNotMatch(lisibleParLaPersonne(tfp.texte), /totalement_exportatrice|LF-1989/);
    const at = r.sources.find((x) => x.cle.includes("CNSS_ATMP"))!;
    assert.match(at.texte, /1,6 %/);
    // La boulangerie est exclue du développement régional : le texte le dit, l'outil aussi.
    const regional = r.sources.find((x) => x.cle.includes("IS_DEVELOPPEMENT_REGIONAL"))!;
    assert.match(regional.texte, /exclue par le texte : Les industries de boulangerie/);
  });

  it("un fait dit tranche ; un fait mal nommé ou une classe large revient en erreur claire", async () => {
    const r = await outil("regles_de_l_activite", {
      activite: "10.71",
      origine: "discussion",
      mots: "boulangerie",
      faits: { totalement_exportatrice: "non", avantage_developpement_regional: "non" },
    });
    assert.doesNotMatch(r.sources.find((x) => x.cle.includes("TFP_TAUX"))!.texte, /En attente/);
    assert.deepEqual(r.activite, {
      tenantId: s.pme,
      code: "10.71",
      origine: "discussion",
      mots: "boulangerie",
    });
    const erreurDe = async (entree: object) => {
      const e = await executerOutil(ctx(), "regles_de_l_activite", entree);
      assert.equal(e.ok, false);
      return e.ok ? "" : e.erreur;
    };
    assert.match(await erreurDe({ activite: "10", origine: "carte" }), /n'est pas une classe/);
    assert.match(
      await erreurDe({ activite: "10.71", origine: "carte", faits: { rien: "oui" } }),
      /nom inconnu/,
    );
  });

  it("la délégation dite place la société dans son groupe de zones ; introuvable, l'outil le dit", async () => {
    const pour = async (delegation: string) =>
      (
        await outil("regles_de_l_activite", { activite: "62.01", origine: "carte", delegation })
      ).sources
        .map((x) => x.texte)
        .join("\n");
    assert.match(await pour("Agareb"), /Agareb \(Sfax\) est dans le premier groupe/);
    assert.match(await pour("Kairouan"), /Kairouan Nord/);
    assert.match(await pour("La Marsa"), /ne figure pas dans l'annexe/);
  });

  it("chaque règle nomme son article ; accidents du travail et primes régionales disent qu'il manque au corpus", async () => {
    const { rows } = await s.admin.query<{ groupe: string }>(
      `select distinct r.groupe from legal.regles_d_activite r
        where not exists (select 1 from legal.textes_de_regle t
                           where t.jurisdiction = r.jurisdiction and t.regle = r.code)
        order by r.groupe`,
    );
    assert.deepEqual(
      rows.map((r) => r.groupe),
      ["CNSS_ATMP", "CNSS_REGIONALE", "PRIME_REGIONALE"],
    );
  });

  it("la consigne en vigueur garde « UN FAIT MANQUE » et ajoute l'activité, une seule fois", async () => {
    const { rows } = await s.admin.query<{ texte: string }>(
      "select texte from plateforme.assistant_consignes order by decide_le desc, id desc limit 1",
    );
    assert.equal(rows[0]!.texte.split("\nUN FAIT MANQUE\n").length, 2);
    assert.equal(rows[0]!.texte.split("\nL'ACTIVITÉ DE LA SOCIÉTÉ\n").length, 2);
  });
});
