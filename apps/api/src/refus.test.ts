/**
 * La frontière entre un refus rédigé et une fuite.
 *
 * Ce test vaut surtout pour ce qu'il INTERDIT. Renvoyer à l'appelant le message
 * d'une contrainte PostgreSQL non interceptée lui livrerait un nom de table et
 * un nom d'index ; le masquer tous lui retirerait les messages que nous avons
 * écrits pour lui. La règle doit donc trancher juste dans les deux sens, et
 * c'est ce qui se vérifie ici.
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import { introuvableLisible, REFUS_SANS_CLE, refusLisible } from "./refus.ts";

describe("refus lisible", () => {
  it("chaque clé levée par le serveur porte son code : sans lui, l'écran lirait « erreur interne »", () => {
    const ici = import.meta.dirname;
    const muettes = readdirSync(ici, { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
      .flatMap((f) =>
        [
          ...readFileSync(join(ici, f), "utf8").matchAll(
            /(Object\.assign\(\s*)?new Error\(\s*"(refus\.[a-z_.]+)"/g,
          ),
        ]
          // Un objet introuvable se dit par sa seule clé (404).
          .filter((m) => !m[1] && !introuvableLisible(new Error(m[2])))
          .map((m) => `${f} : ${m[2]}`),
      );
    assert.deepEqual(muettes, []);
  });

  it("dit deux gestes simultanés comme un refus : le nôtre tel quel, celui du moteur sans ses verrous", () => {
    const notre = { code: "40001", message: "refus.export.concurrent" };
    assert.equal(refusLisible(notre), notre.message);
    const moteur = {
      code: "40001",
      message: "could not serialize access due to concurrent update",
    };
    assert.equal(refusLisible(moteur), "refus.moteur.recommencez");
  });

  it("laisse passer un refus par clé porté par les SQLSTATE applicatifs MLM05 et P0003, jamais leur phrase brute", () => {
    // MLM05 : les refus de fiscalité (rétroactive, déjà datée, pas un trou, périmée) ; P0003 : `refus.referentiel.ambigu`.
    for (const code of ["MLM05", "P0003"]) {
      const notre = { code, message: "refus.fiscalite.retroactive" };
      assert.equal(refusLisible(notre), "refus.fiscalite.retroactive", code);
      // Un P0003 du moteur (« query returned more than one row ») n'est pas un refus : une panne, au journal.
      assert.equal(refusLisible({ code, message: "query returned more than one row" }), null, code);
      assert.equal(refusLisible({ code, message: "" }), null, code);
    }
  });

  it("ne rend jamais la phrase brute d'un déclencheur : une clé générique, le détail au journal", () => {
    // 6 novembre 2026, règle du dirigeant : aucun texte technique à l'écran.
    // Un `raise` qui lève une phrase au lieu d'une clé `refus.*` est une
    // faute (R12) : l'écran ne la répète pas, il dit `refus.inattendu` dans la
    // langue de la personne, et l'appelant garde le détail pour le journal.
    const erreur = {
      code: "23514",
      message:
        "Le compte 411 (Clients) est un compte collectif : il reçoit des TIERS, pas des sous-comptes.",
    };
    assert.equal(REFUS_SANS_CLE, "refus.inattendu");
    assert.equal(refusLisible(erreur), REFUS_SANS_CLE);
    // Ni du HTML, ni un message français : jamais l'écho de ce qui a été levé.
    for (const message of ["<b>x</b>", "La tour est réservée aux opérateurs d'ALGORIA."])
      assert.equal(refusLisible({ code: "42501", message }), REFUS_SANS_CLE, message);
  });

  it("dit un refus levé par sa clé sans SQLSTATE, et une valeur dont le moteur refuse la forme", () => {
    const cle = "refus.paiement.prestataire_indisponible";
    assert.equal(refusLisible(new Error(cle)), cle);
    assert.equal(refusLisible(new Error("une panne")), null);
    const scalaire = { code: "22023", message: "cannot extract elements from a scalar" };
    assert.equal(
      refusLisible({ ...scalaire, routine: "elements_worker_jsonb" }),
      "refus.saisie.mal_formee",
    );
    assert.equal(refusLisible({ ...scalaire, routine: "exec_stmt_raise" }), REFUS_SANS_CLE);
  });

  it("tait le message d'une contrainte détectée par PostgreSQL — sans taire le refus", () => {
    // Même code d'erreur, mais les champs de localisation sont peuplés : c'est
    // le moteur qui parle, et son message nomme un index. Depuis le 20 octobre
    // 2026, le doublon reste un refus lisible : notre phrase, pas la sienne.
    const erreur = {
      code: "23505",
      message:
        "la valeur d'une clé dupliquée rompt la contrainte unique « auxiliaires_tenant_id_nature_code_key »",
      constraint: "auxiliaires_tenant_id_nature_code_key",
      table: "auxiliaires",
    };
    assert.equal(refusLisible(erreur), "refus.moteur.existe_deja");
    // Depuis le 21 octobre 2026 (ANO-036), un rattachement inconnu et une
    // valeur hors liste sont dits, eux aussi, par notre phrase — jamais par
    // celle du moteur, qui nomme la contrainte.
    const fk = refusLisible({ ...erreur, code: "23503" });
    assert.equal(fk, "refus.moteur.rattachement_absent");
    assert.ok(!fk?.includes("auxiliaires"));
    assert.equal(refusLisible({ ...erreur, code: "23514" }), "refus.moteur.une_valeur_non_admise");
    // Une violation que nous ne traduisons pas reste tue.
    assert.equal(refusLisible({ ...erreur, code: "23P02" }), null);
  });

  it("un forfait demandé sans organisation, par qui en tient plusieurs, est un refus (ANO-036)", () => {
    const phrase = refusLisible({ code: "21000", message: "plusieurs licences pour ce titulaire" });
    assert.equal(phrase, "refus.moteur.organisation_a_preciser");
  });

  it("dit le quatre-yeux par sa phrase, pas par le nom de sa règle (ANO-CAB-005)", () => {
    const phrase = refusLisible({
      code: "23514",
      message:
        "chk_ecr_4eyes : en mode mandat, le superviseur ne peut pas etre celui qui a comptabilise",
    });
    assert.ok(phrase && !phrase.includes("chk_"), phrase ?? "");
    assert.equal(phrase, "refus.supervision.second_regard");
  });

  it("dit un refus de RLS sans nommer la table", () => {
    const rendu = refusLisible({
      code: "42501",
      message: 'new row violates row-level security policy for table "invitations"',
    });
    assert.equal(rendu, "refus.geste.non_permis");
  });

  it("rend tel quel un refus dit par sa clé, avec ses valeurs, quel que soit son code", () => {
    // Audit du 1er novembre 2026 : la base lève une CLÉ, et les valeurs
    // qu'elle cite la suivent (`app.refus_avec_valeurs`). L'écran la dit dans
    // la langue de la personne ; aucun code ne la remplace par une phrase.
    for (const [code, message] of [
      ["23514", "refus.plan.compte_collectif?compte=411&libelle=Clients%20%26%20co"],
      ["23505", "refus.plan.compte_livre?compte=401"],
      ["42501", "refus.reserve.plateforme"],
      ["40001", "refus.export.concurrent"],
      ["22023", "refus.identifiant.invalide?valeur=123&exemple=1876543W%2FA%2FM%2F000"],
    ])
      assert.equal(refusLisible({ code, message }), message, `${code} ${message}`);
  });

  it("un droit refusé sur une table est une panne, pas un refus : il va au journal", () => {
    // Aucun client n'écrit plus une table (lot 6) : une requête qui bute sur un
    // droit est un chemin oublié de l'API. Le dire en 400 taisait la panne au
    // journal et livrait le nom de la table.
    for (const message of [
      "permission denied for table pieces",
      "permission denied for view tiers_v",
      "droit refusé pour la table pieces",
      "permission refusée pour la table pieces",
    ])
      assert.equal(refusLisible({ code: "42501", message }), null, message);
  });

  it("un code « introuvable » d'un dépôt devient un 404 lisible, pas une panne", () => {
    // Une CLÉ, que l'écran dit dans la langue de la personne (audit du
    // 1er novembre 2026 : la phrase française partait telle quelle).
    assert.equal(introuvableLisible(new Error("piece.not_found")), "refus.introuvable");
    assert.equal(introuvableLisible(new Error("organisation.introuvable")), "refus.introuvable");
    // ANO-036 : le paiement d'une pièce d'autrui, le conseil sur un dossier étranger.
    for (const phrase of [
      "piece introuvable ou non autorisee",
      "cabinet introuvable ou non autorisé",
    ]) {
      assert.equal(introuvableLisible(new Error(phrase)), "refus.introuvable", phrase);
    }
    // La base nomme l'objet dans sa clé : un 404 comme les autres, qui le dit.
    for (const cle of ["refus.introuvable.piece", "refus.introuvable.cabinet", "refus.introuvable"])
      assert.equal(introuvableLisible(new Error(cle)), cle, cle);
    // Une clé qui n'est pas un « introuvable » n'est pas un 404.
    assert.equal(introuvableLisible(new Error("refus.introuvable_pas.piece")), null);
    assert.equal(introuvableLisible(new Error("refus.reserve.plateforme")), null);
    assert.equal(introuvableLisible(new Error("réseau coupé")), null);
  });

  it("tait tout ce qui n'est pas un code de refus", () => {
    for (const code of ["42P01", "42601", "08006", "57014"]) {
      assert.equal(refusLisible({ code, message: "relation « x » n'existe pas" }), null, code);
    }
  });

  it("tait ce qui n'est pas une erreur PostgreSQL", () => {
    assert.equal(refusLisible(new Error("réseau")), null);
    assert.equal(refusLisible("chaîne"), null);
    assert.equal(refusLisible(null), null);
    assert.equal(refusLisible(undefined), null);
  });

  it("tait un refus sans message plutôt que de rendre une chaîne vide", () => {
    assert.equal(refusLisible({ code: "23514", message: "   " }), null);
    assert.equal(refusLisible({ code: "23514" }), null);
  });

  describe("les refus que PostgreSQL rédige lui-même", () => {
    // Relevés le 4 octobre 2026 en ouvrant un cabinet : l'un et l'autre
    // rendaient « erreur interne » pour une faute de saisie.
    const ENUM_FR = {
      code: "22P02",
      message: "valeur en entrée invalide pour le enum app.validation_mode_t : « assistee »",
    };
    const ENUM_EN = {
      code: "22P02",
      message: 'invalid input value for enum app.validation_mode_t: "assistee"',
    };
    const CHEVAUCHEMENT = {
      code: "23P01",
      message:
        "la valeur d'une clé en conflit rompt la contrainte d'exclusion « fiches_sans_chevauchement »",
      constraint: "fiches_sans_chevauchement",
      table: "fiches_fiscales",
    };

    it("rend la valeur refusée, et elle seule, à la suite de sa clé", () => {
      assert.equal(refusLisible(ENUM_FR), "refus.moteur.valeur_non_admise?valeur=assistee");
    });

    it("lit aussi la ponctuation anglaise : la locale du serveur n'est pas la nôtre", () => {
      assert.equal(refusLisible(ENUM_EN), "refus.moteur.valeur_non_admise?valeur=assistee");
    });

    it("ne livre ni le schéma, ni le type, ni la contrainte", () => {
      for (const erreur of [ENUM_FR, ENUM_EN, CHEVAUCHEMENT]) {
        const rendu = refusLisible(erreur) ?? "";
        assert.doesNotMatch(rendu, /app\.|_t\b|fiches_sans_chevauchement|fiches_fiscales/, rendu);
      }
    });

    it("traduit un chevauchement bien que PostgreSQL ait nommé la contrainte", () => {
      // Le filtre `constraint || table || column` tairait ce message ; la
      // traduction passe avant lui, justement parce qu'elle n'en répète rien.
      assert.equal(refusLisible(CHEVAUCHEMENT), "refus.moteur.periode_couverte");
    });

    it("se replie sur une phrase sans valeur quand il n'y en a pas à citer", () => {
      assert.equal(
        refusLisible({ code: "22P02", message: "entrée invalide" }),
        "refus.moteur.une_valeur_non_admise",
      );
    });
  });
});
