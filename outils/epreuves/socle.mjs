/**
 * Le socle des épreuves de bout en bout — ce que chaque épreuve partage.
 *
 * Une épreuve parle à l'application comme un navigateur : la session par
 * cookie, les dépôts par `/rpc`. Elle rend des verdicts lisibles, et sort en
 * échec dès qu'un verdict est faux. Le certificat de développement n'est
 * toléré que sur une adresse privée.
 *
 *   import { creerEpreuve } from "./socle.mjs";
 *   const e = creerEpreuve("les honoraires");
 *   await e.connecter();            // le compte de développement
 *   const orgs = await e.rpc("identite", "listMyOrganizations");
 *   e.verdict("un cabinet existe", orgs.some((o) => o.kind === "cabinet"));
 *   e.conclure();
 */

/*
 * Les identités d'épreuve vivent ICI, et nulle part ailleurs.
 *
 * Elles étaient recopiées dans cinq fichiers : le même mot de passe écrit cinq
 * fois, la même adresse deux fois. Un secret recopié ne se change jamais —
 * on en oublie toujours une copie — et `outils/comptes-de-parcours.test.mjs`
 * interdit déjà cette recopie pour les comptes de parcours. Même règle ici.
 *
 * Elles restent FICTIVES et jetables : des comptes `@malica.local` sur des
 * bases de travail. Le jour où une épreuve a besoin d'une identité du monde
 * réel, c'est l'épreuve qu'il faut corriger — un matricule réel dans une
 * épreuve est une collision qui attend son tour (4 octobre 2026).
 *
 * Le mot de passe se remplace par `MALICA_MDP_EPREUVE` : sur un environnement
 * joignable depuis Internet, on ne laisse pas un mot de passe que le dépôt
 * publie.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const MDP_PAR_DEFAUT = "EpreuveMalica2026!";
export const MDP_EPREUVE = process.env["MALICA_MDP_EPREUVE"] ?? MDP_PAR_DEFAUT;

/**
 * « Ce jour » au fuseau du processus (YYYY-MM-DD). La CI exporte TZ au fuseau
 * de la plateforme avant les épreuves ; `toISOString()` resterait en UTC, et
 * entre 23 h et minuit UTC Tunis est déjà au lendemain (CI de main du
 * 21 décembre 2026, 23 h 22 UTC : une échéance du jour lue « en retard » par la
 * base, attendue « à venir » par l'épreuve).
 */
export function jourLocal(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export const COMPTE_DEV = {
  email: "dev@malica.local",
  motDePasse: process.env["MALICA_MDP_DEV"] ?? "DeveloppeurMalica2026!",
};

/**
 * Le second expert du cabinet de développement, créé par le même jeu d'essai.
 *
 * Le compte de développement est à la fois membre de ses dossiers et expert
 * du cabinet qui les supervise. Une demande qu'il fait au cabinet — le rappel
 * d'une pièce transmise — ne peut pas être tranchée par lui : nul ne tranche
 * sa propre demande (`public.piece_repondre`, #146). Un autre expert du
 * cabinet, qui n'est pas membre du dossier, l'accorde : le chemin réel.
 */
export const SECOND_EXPERT_DEV = {
  email: "dev.second-expert@malica.local",
  motDePasse: COMPTE_DEV.motDePasse,
};

/** Le dirigeant d'épreuve, partagé par les épreuves qui en ont besoin. */
export const DIRIGEANT_EPREUVE = {
  email: "epreuve.dirigeant@malica.local",
  motDePasse: MDP_EPREUVE,
};

/** Sa PME. Matricule volontairement impossible : sept neuf, puis E/P. */
export const PME_EPREUVE = { name: "ÉPREUVE ATELIER SARL", legalId: "9999999E/A/P/000" };

/**
 * L'opérateur d'épreuve : le compte qui règle la tour pendant une épreuve.
 * Opérateur, il ne le devient que dans la base (`outils/operateur-plateforme.mjs`).
 */
const OPERATEUR_EPREUVE = { email: "epreuve.tour@malica.local", motDePasse: MDP_EPREUVE };

/** Les adresses qui ne quittent pas la machine ou le réseau local. */
const PRIVEE = /^(localhost$|127\.|::1$|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;

/**
 * Cesser de vérifier le certificat — pour une adresse privée, et elle seule.
 *
 * En HTTPS sur une adresse privée, le certificat est celui du poste, signé par
 * lui-même : le refuser empêcherait d'éprouver l'instance qui sert le
 * téléphone. Sur un hôte public — le staging, le pilote — le certificat est
 * vrai et se vérifie comme dans un téléphone : une épreuve qui l'accepterait
 * les yeux fermés ne prouverait plus rien de ce qu'elle traverse.
 *
 * Ce choix était recopié dans trois fichiers. Une tolérance au certificat qui
 * existe en trois exemplaires finit par être élargie dans un seul.
 */
export function tolererLeCertificatLocal(base) {
  if (!base.startsWith("https:")) return false;
  if (!PRIVEE.test(new URL(base).hostname)) return false;
  process.env["NODE_TLS_REJECT_UNAUTHORIZED"] = "0";
  return true;
}

/** Vrai pour une instance du poste ou de la CI : une adresse privée. */
export function estUneInstanceLocale(base) {
  return PRIVEE.test(new URL(base).hostname);
}

/**
 * Allume ou éteint les notes d'honoraires, par la voie normale : la tour.
 *
 * Les notes d'honoraires sont livrées ÉTEINTES (décision du dirigeant,
 * 12 novembre 2026) ; les épreuves qui les jouent les allument dans leur
 * préparation, comme le ferait un opérateur d'ALGORIA — par `tour.reglerFonction`,
 * avec un motif, sous un compte opérateur. Ce compte ne devient opérateur que
 * dans la base : l'outil existant le fait (`outils/operateur-plateforme.mjs`,
 * qui lit `DATABASE_URL_ADMIN` ou `apps/api/.env`). Sur une instance dont la
 * base n'est pas à portée (le staging, la production), rien ne s'allume : la
 * fonction rend `false`, et l'épreuve le dit au lieu de forcer. Le compte
 * opérateur d'épreuve ne se crée jamais sur un hôte public.
 */
export async function reglerLesNotesDHonoraires(base, actif) {
  const tour = creerEpreuve(`la tour ${actif ? "allume" : "éteint"} les notes d'honoraires`, base);
  await tour.inscrireOuConnecter(OPERATEUR_EPREUVE, "Opérateur d'épreuve");
  if ((await tour.rpc("honoraires", "notesOuvertes")) === actif) return true;
  if (await tour.rpcAttenduEnEchec("tour", "fonctions")) {
    // Un opérateur au mot de passe publié par le dépôt ne se crée que sur une
    // instance du poste ou de la CI — jamais sur un hôte joignable d'Internet.
    if (!estUneInstanceLocale(tour.BASE)) return false;
    const promu = spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL("../operateur-plateforme.mjs", import.meta.url)),
        OPERATEUR_EPREUVE.email,
      ],
      { stdio: "inherit" },
    );
    if (promu.status !== 0) return false;
  }
  const refus = await tour.rpcAttenduEnEchec("tour", "reglerFonction", [
    "notes_honoraires",
    actif,
    actif
      ? "Épreuve : les notes d'honoraires s'allument le temps de les éprouver."
      : "Épreuve : les notes d'honoraires reviennent à leur état livré, éteintes.",
  ]);
  if (refus) console.log(`  —     la tour n'a pas réglé l'interrupteur : ${refus.message}`);
  return !refus;
}

/**
 * Une base d'essai neuve n'a pas d'émetteur : la tour désigne ici le premier,
 * par `outils/emetteur-d-essai.mjs`, sur une instance locale seulement. Rend
 * faux contre un hôte distant, où l'émetteur est déjà désigné.
 */
export async function designerLEmetteurDEssai(base, organisationId) {
  const tour = creerEpreuve("la tour désigne l'émetteur d'une base neuve", base);
  if (!estUneInstanceLocale(tour.BASE)) return false;
  await tour.inscrireOuConnecter(OPERATEUR_EPREUVE, "Opérateur d'épreuve");
  const fait = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL("../emetteur-d-essai.mjs", import.meta.url)),
      organisationId,
      OPERATEUR_EPREUVE.email,
    ],
    { stdio: "inherit" },
  );
  return fait.status === 0;
}

export function creerEpreuve(nom, base = process.env["MALICA_BASE"] ?? "http://localhost:8080") {
  const BASE = base.replace(/\/+$/, "");
  tolererLeCertificatLocal(BASE);

  let cookie = "";
  let reussites = 0;
  let echecs = 0;
  let sansObjets = 0;
  console.log(`\nÉpreuve — ${nom} — ${BASE}\n`);

  async function appel(chemin, opts = {}) {
    const r = await fetch(`${BASE}${chemin}`, {
      ...opts,
      headers: { ...(opts.headers ?? {}), ...(cookie ? { cookie } : {}) },
    });
    const poses = r.headers.getSetCookie?.() ?? [];
    if (poses.length) cookie = poses.map((c) => c.split(";")[0]).join("; ");
    return r;
  }

  async function rpc(depot, methode, args = []) {
    const r = await appel("/rpc", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ depot, methode, args }),
    });
    if (!r.ok) {
      const corps = (await r.text()).slice(0, 200);
      throw new Error(`${depot}.${methode} : ${r.status} ${corps}`);
    }
    return (await r.json()).resultat;
  }

  /** Comme `rpc`, mais rend l'erreur au lieu de la lancer — pour éprouver un refus. */
  async function rpcAttenduEnEchec(depot, methode, args = []) {
    try {
      await rpc(depot, methode, args);
      return null;
    } catch (erreur) {
      return erreur;
    }
  }

  async function connecter(compte = COMPTE_DEV) {
    cookie = "";
    const r = await appel("/auth/connexion", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(compte),
    });
    if (r.status !== 200) throw new Error(`connexion refusée pour ${compte.email} : ${r.status}`);
    return (await r.json()).utilisateur;
  }

  /**
   * Crée le compte s'il n'existe pas, puis s'y connecte. Sur une instance locale,
   * l'adresse du compte neuf est prouvée comme par le lien de confirmation, que
   * personne n'y reçoit : sans cela, aucune invitation ne s'ouvrirait (audit du
   * 23 novembre 2026). Contre un hôte distant, rien n'est prouvé : l'épreuve
   * éprouve alors le vrai chemin, courriel compris.
   */
  async function inscrireOuConnecter(compte, nom) {
    cookie = "";
    const r = await appel("/auth/inscription", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...compte, nom }),
    });
    if (r.status === 201) {
      const utilisateur = (await r.json()).utilisateur;
      if (estUneInstanceLocale(BASE)) {
        const prouvee = spawnSync(
          process.execPath,
          [fileURLToPath(new URL("../adresse-d-essai.mjs", import.meta.url)), compte.email],
          { stdio: "inherit" },
        );
        if (prouvee.status !== 0) throw new Error(`adresse non prouvée : ${compte.email}`);
      }
      return utilisateur;
    }
    return connecter(compte);
  }

  /**
   * Le verrou R2 : une personne établit le type d'une pièce avant toute
   * écriture. Dans un dossier tenu par un cabinet, c'est le cabinet qui
   * tranche le sens (achat ou vente), jamais la PME (29 octobre 2026) :
   * l'épreuve joue le cabinet — une fois : une pièce déjà établie, ou déjà
   * engagée par une écriture, ne se tranche plus.
   */
  async function confirmerLeType(pieceId, kind) {
    const { piece } = await rpc("capture", "dossier", [pieceId]);
    if (piece.documentKindStatut === "confirme") return;
    await rpc("office", "trancherLeSens", [pieceId, kind]);
  }

  function verdict(libelle, ok, detail = "") {
    if (ok) reussites += 1;
    else echecs += 1;
    console.log(`  ${ok ? "OK   " : "ÉCHEC"} ${libelle}${detail ? `  — ${detail}` : ""}`);
    return ok;
  }

  function section(titre) {
    console.log(`\n${titre}`);
  }

  /**
   * Ce qui ne peut pas se jouer ici — et le dit. Une épreuve qui a besoin
   * d'une donnée absente de cette instance (le corpus réglementaire, par
   * exemple) ne réussit pas en silence et n'échoue pas à tort : elle nomme ce
   * qui manque, et le bilan le compte à part.
   */
  function sansObjet(libelle, raison) {
    sansObjets += 1;
    console.log(`  —     ${libelle}  — sans objet : ${raison}`);
  }

  function conclure() {
    const aPart = sansObjets > 0 ? ` · ${sansObjets} sans objet` : "";
    console.log(`\n${reussites} réussites · ${echecs} échecs${aPart}\n`);
    if (echecs > 0) process.exit(1);
  }

  return {
    BASE,
    appel,
    rpc,
    rpcAttenduEnEchec,
    connecter,
    inscrireOuConnecter,
    confirmerLeType,
    verdict,
    sansObjet,
    section,
    conclure,
  };
}
