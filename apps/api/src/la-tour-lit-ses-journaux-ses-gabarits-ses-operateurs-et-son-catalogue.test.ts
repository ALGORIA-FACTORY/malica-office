/**
 * Cinq écrans de la tour qui manquaient (TOU-10 à TOU-14, recette du 27 novembre 2026) : ce que la base leur
 * sert, et à qui.
 *
 *   TOU-10  le journal d'audit : les gestes de la plateforme, les gestes sur une licence, les actes sans
 *           tenant — lus ensemble, du plus récent, sans pouvoir rien modifier ;
 *   TOU-11  les gabarits de courriel : le texte en vigueur par clé et par langue, et le nombre de versions ;
 *   TOU-12  les opérateurs : qui, depuis quand, par qui, et qui a l'accès total ;
 *   TOU-13  le support : voir un client sans le devenir — en nombres, motif obligatoire, consultation journalisée ;
 *   TOU-14  le catalogue des références : valeur, source, date, confiance — l'incertain dit tel quel.
 *
 * Sous les VRAIS rôles (`authenticated` et la personne en claim), jamais en superutilisateur. Tout dans une
 * transaction annulée.
 *
 *   DATABASE_URL_ADMIN=… node --experimental-strip-types --test \
 *     src/la-tour-lit-ses-journaux-ses-gabarits-ses-operateurs-et-son-catalogue.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

import { tour } from "./depots/tour.ts";
import { personnesDEssai } from "./personne-d-essai.ts";
import { executerRpc } from "./rpc.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

interface Monde {
  operateur: string;
  /** L'adresse de l'opérateur, lue avant de prendre son rôle : `auth.users` n'est pas lisible d'un compte. */
  courriel: string;
  expert: string;
  dirigeant: string;
  autre: string;
  pme: string;
  licence: string;
}

async function aBlanc<T>(corps: (db: pg.PoolClient, m: Monde) => Promise<T>): Promise<T> {
  const db = await pool!.connect();
  try {
    await db.query("begin");
    const [operateur, expert, dirigeant, autre] = [
      randomUUID(),
      randomUUID(),
      randomUUID(),
      randomUUID(),
    ];
    await personnesDEssai(db, operateur, expert, dirigeant, autre);
    await db.query("insert into app.platform_operators (user_id, note) values ($1, 'recette')", [
      operateur,
    ]);
    await db.query(
      "insert into identity.profiles (user_id, display_name) values ($1, 'Opératrice d''essai')",
      [operateur],
    );
    // Un émetteur : le jour de la plateforme se lit à son fuseau, et les gestes s'écrivent sous lui.
    const emetteur = (
      await db.query<{ id: string }>(
        `insert into identity.organizations (kind, name, jurisdiction, currency)
         values ('pme', 'Emetteur d''essai', 'TN', 'TND') returning id`,
      )
    ).rows[0]!.id;
    await db.query(
      `insert into facturation.emetteurs (organisation_id, valide_des, designe_par)
       values ($1, date '2026-01-01', $2) on conflict (valide_des) do nothing`,
      [emetteur, operateur],
    );
    const pme = (
      await db.query<{ id: string }>(
        `insert into identity.organizations (kind, name, jurisdiction, currency)
         values ('pme', 'PME du support', 'TN', 'TND') returning id`,
      )
    ).rows[0]!.id;
    await db.query(
      "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
      [pme, dirigeant],
    );
    const licence = (
      await db.query<{ id: string }>(
        `insert into facturation.licences (titulaire, offre_code, offre_depuis)
         values ($1, 'solo', current_date) returning id`,
        [dirigeant],
      )
    ).rows[0]!.id;
    await db.query(
      "insert into facturation.licence_organisations (licence_id, tenant_id) values ($1, $2)",
      [licence, pme],
    );
    const courriel = (
      await db.query<{ email: string }>(
        "select email::text as email from auth.users where id = $1",
        [operateur],
      )
    ).rows[0]!.email;
    return await corps(db, { operateur, courriel, expert, dirigeant, autre, pme, licence });
  } finally {
    await db.query("rollback");
    db.release();
  }
}

async function sous(db: pg.PoolClient, personne: string): Promise<void> {
  await db.query("set local role authenticated");
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [personne]);
}
async function revenir(db: pg.PoolClient): Promise<void> {
  await db.query("reset role");
}
async function refus(db: pg.PoolClient, appel: () => Promise<unknown>): Promise<string | null> {
  await db.query("savepoint essai");
  try {
    await appel();
    await db.query("release savepoint essai");
    return null;
  } catch (e) {
    await db.query("rollback to savepoint essai");
    return (e as { code?: string }).code ?? "inconnu";
  }
}

const METHODES: Array<[string, unknown[]]> = [
  ["journal", [null, 20, null]],
  ["gabarits", []],
  ["operateurs", []],
  ["catalogue", [{}]],
  ["consulterUnClient", [randomUUID(), "essai"]],
];

describe(
  "la tour lit son journal, ses gabarits, ses opérateurs et son catalogue",
  { skip: !ADMIN },
  () => {
    after(async () => {
      await pool?.end();
    });

    for (const qui of ["expert", "dirigeant", "autre"] as const) {
      it(`un ${qui} n'en lit rien : refusé par la route, et par la base sans la route`, async () => {
        await aBlanc(async (db, m) => {
          await sous(db, m[qui]);
          for (const [methode, args] of METHODES)
            assert.equal(
              await refus(db, () => executerRpc(db, { depot: "tour", methode, args })),
              "42501",
              methode,
            );
          for (const sql of [
            "select * from plateforme.journal_lire()",
            "select * from plateforme.gabarits_lire()",
            "select * from plateforme.operateurs_lire()",
            "select plateforme.catalogue_lire()",
          ])
            assert.equal(await refus(db, () => db.query(sql)), "42501", sql);
        });
      });
    }

    it("TOU-10 : un geste de la tour s'inscrit au journal, avec son auteur et son motif ; le journal ne se modifie pas", async () => {
      await aBlanc(async (db, m) => {
        await sous(db, m.operateur);
        // Trois gestes, trois journaux : une suspension (sur une licence), un accès total (sous l'émetteur),
        // une consultation du support (acte sans tenant).
        await db.query("select plateforme.suspendre($1, 'Impayé de deux mois')", [m.licence]);
        await executerRpc(db, {
          depot: "tour",
          methode: "accorderAccesTotal",
          args: [m.courriel, "recette"],
        });
        await tour.consulterUnClient(db, m.pme, "Appel du client");

        const lignes = await tour.journal(db, null, 50, null);
        const actions = lignes.map((l) => l.action);
        for (const a of ["licence.suspension", "acces_total.accorde", "support.consulte"])
          assert.ok(actions.includes(a), `${a} figure au journal`);
        const suspension = lignes.find((l) => l.action === "licence.suspension")!;
        assert.equal(suspension.source, "licence");
        assert.equal(suspension.motif, "Impayé de deux mois");
        assert.ok(suspension.par_email, "l'auteur est nommé");
        const acces = lignes.find((l) => l.action === "acces_total.accorde")!;
        assert.equal(acces.source, "tour");
        assert.equal(acces.motif, "recette");
        // Du plus récent au plus ancien.
        const instants = lignes.map((l) => new Date(l.le).getTime());
        assert.deepEqual(
          instants,
          [...instants].sort((x, y) => y - x),
        );
        // Le filtre par préfixe, et la page « avant ».
        const licences = await tour.journal(db, null, 50, "licence.");
        assert.ok(licences.length >= 1 && licences.every((l) => l.action.startsWith("licence.")));
        const avant = await tour.journal(db, lignes.at(-1)!, 50, null);
        assert.ok(avant.every((l) => l.le <= lignes.at(-1)!.le));
        const vus = new Set(lignes.map((l) => l.id));
        assert.ok(
          avant.every((l) => !vus.has(l.id)),
          "une ligne déjà lue ne revient pas",
        );

        // Aucune écriture, aucune modification : ni la route, ni le rôle n'en ont la porte.
        await revenir(db);
        await sous(db, m.operateur);
        for (const sql of [
          "update audit.journal_plateforme set acte = 'x.y'",
          "delete from audit.journal_plateforme",
          "update audit.event_log set action = 'x'",
          "insert into audit.journal_plateforme (acte, utilisateur_poste) values ('a.b', 'c')",
        ])
          assert.notEqual(await refus(db, () => db.query(sql)), null, sql);
      });
    });

    it("page après page, aucun geste du journal ne se saute ni ne revient, même inscrits au même instant", async () => {
      await aBlanc(async (db, m) => {
        // Sept actes : cinq à la même heure, deux dans la même milliseconde qu'elle.
        await db.query(
          `insert into audit.journal_plateforme (acte, utilisateur_poste, horodatage)
           select 'essai.page', 'recette', timestamptz '2099-01-01 00:00:00Z' + make_interval(secs => s)
             from unnest(array[0.0005, 0.0005, 0.0005, 0.0005, 0.0005, 0.0009, 0.0001]::float8[]) s`,
        );
        await sous(db, m.operateur);
        const tout = await tour.journal(db, null, 50, "essai.");
        assert.equal(tout.length, 7);
        for (const taille of [1, 2, 3]) {
          const lus: string[] = [];
          let page = await tour.journal(db, null, taille, "essai.");
          while (page.length > 0) {
            assert.ok(!page.some((l) => lus.includes(l.id)), "aucune ligne ne revient");
            lus.push(...page.map((l) => l.id));
            page = await tour.journal(db, page.at(-1)!, taille, "essai.");
          }
          assert.deepEqual(
            lus,
            tout.map((l) => l.id),
            `par pages de ${taille}`,
          );
        }
      });
    });

    it("G-01 : le journal montre les gestes de la tour sur une société et les réglages de factures, jamais les actes métier de l'émetteur", async () => {
      await aBlanc(async (db, m) => {
        // Un acte métier d'un membre de l'émetteur, sous son tenant : ce n'est pas un geste de la tour.
        const emetteur = (
          await db.query<{ id: string }>(
            "select organisation_id as id from facturation.emetteurs order by valide_des desc limit 1",
          )
        ).rows[0]!.id;
        await db.query(
          `insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, payload)
           values ($1, $2, 'honoraires.essai_g01', 'cabinet', 'honoraires', '{}'::jsonb)`,
          [emetteur, m.expert],
        );
        // Deux lignes d'avant la marque (`par_la_tour` inconnu, NULL) : elles se lisent comme avant, sous
        // le tenant de l'émetteur seulement — on ne devine pas d'où elles venaient. Le journal ne se
        // modifie pas (R7) : on les écrit le temps de lever le déclencheur qui pose la marque.
        await db.query("alter table audit.event_log disable trigger event_log_dit_la_tour");
        await db.query(
          `insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, payload)
           values ($1, $3, 'ancien.sous_emetteur', 'essai', 'essai', '{}'::jsonb),
                  ($2, $3, 'ancien.sous_societe', 'essai', 'essai', '{}'::jsonb)`,
          [emetteur, m.pme, m.operateur],
        );
        await db.query("alter table audit.event_log enable trigger event_log_dit_la_tour");
        const jour = (
          await db.query<{ j: string }>("select plateforme.jour_de_la_plateforme()::text as j")
        ).rows[0]!.j;
        await sous(db, m.operateur);
        // Les gestes passent par la porte de la tour (le dépôt `tour`), comme depuis l'écran.
        const porte = (methode: string, ...args: unknown[]) =>
          executerRpc(db, { depot: "tour", methode, args });
        await porte("archiverOrganisation", m.pme, "Fermeture demandée");
        await porte("reactiverOrganisation", m.pme, "Erreur d'archivage");
        await porte("reglerFactures", { serie: "ESSAI-G01", chiffres: 6 }, jour, "Nouvelle série");
        // L'opératrice crée SA société, hors de la tour (écran d'arrivée) : un acte de membre, pas un
        // geste de la tour, même si elle est opératrice (retest G-01, 3 décembre 2026).
        await executerRpc(db, {
          depot: "identite",
          methode: "createOrganization",
          args: [
            {
              kind: "pme",
              name: "Société de l'opératrice",
              validationMode: "autonome",
              jurisdiction: "TN",
              telephone: { pays: "TN", saisie: "71 000 000" },
              currency: "TND",
            },
          ],
        });

        const lignes = await tour.journal(db, null, 200, null);
        const actions = lignes.map((l) => l.action);
        for (const a of ["organisation.archivee", "organisation.reactivee", "factures.reglees"])
          assert.ok(actions.includes(a), `${a} figure au journal`);
        const archivage = lignes.find((l) => l.action === "organisation.archivee")!;
        assert.equal(archivage.source, "tour");
        assert.equal(archivage.motif, "Fermeture demandée");
        assert.equal(archivage.par_email, m.courriel);
        assert.ok(archivage.objet?.includes("PME du support"), "la société est nommée");
        const reglage = lignes.find((l) => l.action === "factures.reglees")!;
        assert.equal(reglage.motif, "Nouvelle série");
        assert.equal(reglage.par_email, m.courriel);
        assert.ok(
          !actions.includes("honoraires.essai_g01"),
          "un acte métier de l'émetteur n'est pas un geste de la tour",
        );
        assert.ok(actions.includes("ancien.sous_emetteur"), "une ligne d'avant se lit comme avant");
        assert.ok(!actions.includes("ancien.sous_societe"), "une ligne d'avant ne se devine pas");
        assert.ok(
          !actions.includes("organization.created"),
          "un acte de l'opératrice hors de la tour n'est pas un geste de la tour",
        );
        // Le filtre par préfixe garde les gestes sur une société, et seulement eux (la base partagée
        // peut en porter d'autres épreuves : confiée, archivée…).
        const filtre = (await tour.journal(db, null, 200, "organisation.")).map((l) => l.action);
        assert.ok(filtre.every((a) => a.startsWith("organisation.")));
        for (const a of ["organisation.archivee", "organisation.reactivee"])
          assert.ok(filtre.includes(a), a);
      });
    });

    it("TOU-11 : le texte de courriel en vigueur, par clé et par langue, avec ses versions", async () => {
      await aBlanc(async (db, m) => {
        await db.query(
          `insert into notif.libelles_courriel (cle, locale, texte, effective_from) values
           ('essaiTour.titre', 'fr', 'Bonjour {nom}', date '2026-01-01'),
           ('essaiTour.titre', 'fr', 'Bonjour {nom}, merci', date '2026-02-01'),
           ('essaiTour.titre', 'en', 'Hello {nom}', date '2026-01-01'),
           ('essaiTour.futur', 'fr', 'Pas encore', date '2999-01-01')`,
        );
        await sous(db, m.operateur);
        const g = await tour.gabarits(db);
        const fr = g.find((x) => x.cle === "essaiTour.titre" && x.locale === "fr")!;
        assert.equal(
          fr.texte,
          "Bonjour {nom}, merci",
          "la version en vigueur, pas la plus ancienne",
        );
        assert.equal(fr.versions, 2);
        assert.equal(fr.depuis, "2026-02-01");
        assert.equal(g.find((x) => x.cle === "essaiTour.titre" && x.locale === "en")!.versions, 1);
        assert.equal(
          g.find((x) => x.cle === "essaiTour.titre" && x.locale === "ar"),
          undefined,
        );
        assert.equal(
          g.find((x) => x.cle === "essaiTour.futur"),
          undefined,
          "une version future n'est pas en vigueur",
        );
      });
    });

    it("TOU-12 : les opérateurs, depuis quand, par qui, et avec ou sans accès total", async () => {
      await aBlanc(async (db, m) => {
        await sous(db, m.operateur);
        let ops = await tour.operateurs(db);
        const moi = ops.find((o) => o.user_id === m.operateur)!;
        assert.equal(moi.nom, "Opératrice d'essai");
        assert.equal(moi.note, "recette");
        assert.equal(moi.acces_total, false);
        assert.equal(
          ops.find((o) => o.user_id === m.expert),
          undefined,
          "un expert n'est pas opérateur",
        );
        await executerRpc(db, {
          depot: "tour",
          methode: "accorderAccesTotal",
          args: [m.courriel, "recette"],
        });
        ops = await tour.operateurs(db);
        assert.equal(ops.find((o) => o.user_id === m.operateur)!.acces_total, true);
      });
    });

    it("TOU-14 : le catalogue dit la valeur, la source, la date et la confiance — l'incertain tel quel", async () => {
      await aBlanc(async (db, m) => {
        await sous(db, m.operateur);
        const tout = await tour.catalogue(db, {});
        assert.ok(tout.total > 100, "le catalogue porte les paramètres fiscaux et les taux de TVA");
        assert.ok(tout.lignes.length <= 100, "une page à la fois");
        for (const l of tout.lignes) {
          assert.ok(l.valeur !== null && l.valeur !== undefined, `${l.code} dit une valeur`);
          assert.ok(["confirme", "a_confirmer", "non_trouve"].includes(l.confiance), l.confiance);
          assert.match(l.depuis, /^\d{4}-\d{2}-\d{2}$/);
        }
        assert.ok(tout.par_confiance["confirme"]! > 0);
        // L'incertain se retrouve, et reste « a_confirmer » ou « non_trouve ».
        const incertain = await tour.catalogue(db, { confiance: "non_trouve" });
        assert.ok(
          incertain.total > 0 && incertain.lignes.every((l) => l.confiance === "non_trouve"),
        );
        // La TVA vient de la table des taux ; la recherche trouve par code.
        const tva = await tour.catalogue(db, { recherche: "TVA19" });
        const taux = tva.lignes.find((l) => l.domaine === "tva" && l.code === "TVA19")!;
        assert.equal(taux.valeur, "19.0000 %".replace(".0000", ""), "le taux normal");
        assert.ok(taux.source.length > 0, "il porte sa référence légale");
        // Les packs disent s'ils sont ratifiés par un humain.
        assert.ok(tout.packs.length >= 1 && typeof tout.packs[0]!.ratifie === "boolean");
        // Une confiance inconnue est refusée, pas ignorée.
        assert.notEqual(
          await refus(db, () =>
            tour.catalogue(db, { confiance: "peut-etre" as unknown as "confirme" }),
          ),
          null,
        );
      });
    });

    it("TOU-13 : le support voit un client en nombres, motif obligatoire, consultation journalisée", async () => {
      await aBlanc(async (db, m) => {
        await sous(db, m.operateur);
        assert.notEqual(
          await refus(db, () => tour.consulterUnClient(db, m.pme, "  ")),
          null,
          "sans motif : refusé",
        );
        assert.notEqual(
          await refus(db, () => tour.consulterUnClient(db, randomUUID(), "Appel")),
          null,
          "société inconnue : refusée",
        );
        const avant = (await tour.journal(db, null, 200, "support.")).length;

        const v = await tour.consulterUnClient(db, m.pme, "Appel du client");
        assert.equal(v.organisation.nom, "PME du support");
        assert.equal(v.licence?.offre_code, "solo");
        assert.deepEqual(v.membres, { dirigeant: 1 });
        assert.equal(typeof v.bibliotheque?.documents, "number");
        // Rien d'un papier ni d'une personne : ni identifiant de pièce, ni adresse, ni nom de membre.
        const texte = JSON.stringify(v);
        assert.ok(!texte.includes("@"), "aucune adresse de courriel");
        assert.deepEqual(Object.keys(v).sort(), [
          "bibliotheque",
          "licence",
          "membres",
          "organisation",
        ]);

        const apres = await tour.journal(db, null, 200, "support.");
        assert.equal(apres.length, avant + 1, "la consultation s'inscrit, une fois");
        assert.equal(apres[0]!.motif, "Appel du client");
        assert.equal((apres[0]!.detail as { organisation: string }).organisation, m.pme);
      });
    });
  },
);
