import { METHODES_COMMERCIALES } from "@malica/socle/commerce";
import { LOCALES } from "@malica/socle/messages-langues";
import { LONGUEUR_MIN_DU_MOT_DE_PASSE } from "@malica/socle/ports/auth";
/**
 * L'API Malica Office — les routes, sans l'écoute.
 *
 * Elle remplace PostgREST et GoTrue. Elle ne remplace pas la RLS : chaque
 * requête métier passe par `sousIdentite`, qui endosse le rôle `authenticated`
 * et pose l'identité de l'appelant. Ce sont les politiques de la base qui
 * décident, pas le code de cette API.
 *
 * Le montage est séparé du démarrage pour une raison précise : les tests de la
 * route de stockage doivent parler à la vraie application, avec ses vrais
 * intergiciels et son vrai ordre de montage. Un test qui appellerait les
 * gestionnaires à la main ne prouverait rien sur ce qui tourne en production.
 */

import { appendFileSync, readFileSync } from "node:fs";

import cookieParser from "cookie-parser";
import cors from "cors";
import "dotenv/config";
import express, { type NextFunction, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";

import {
  adresseDeLaReprise,
  arreterLesRappels,
  changerDAdresse,
  confirmerAdresse,
  demanderConfirmationAdresse,
  emettreUneReprise,
  etatDeLAdresse,
  reprendre,
} from "./adresse-du-compte.ts";
import {
  adressePrise,
  creerCompte,
  demanderReinitialisation,
  emettreJeton,
  emettreJetonDeRafraichissement,
  ouvrirUneSession,
  fermerLaSession,
  fermerToutesLesSessions,
  FORME_DU_SECRET,
  organisations,
  rafraichir,
  reinitialiser,
  revoquerJetonDeRafraichissement,
  sessionEnVigueur,
  titulaireDuCompte,
  verifierCompte,
  type Utilisateur,
} from "./auth.ts";
import {
  compteParGoogle,
  identifiantClientGoogle,
  verifierLeJetonGoogle,
} from "./connexion-google.ts";
import { configurationCourriel } from "./courriel/brevo.ts";
import {
  envoyerConfirmationAdresse,
  envoyerLAccesExistant,
  envoyerLEssaiManque,
  envoyerReinitialisation,
} from "./courriel/liens-du-compte.ts";
import { executerSousCle, exigerPorteeDepot, ouParCleApi, PorteeInsuffisante } from "./cles-api.ts";
import {
  naissancePermise,
  permettreUnEssai,
  porteurDe,
  reconnaitreLAppareil,
  type EssaiPermis,
} from "./essais-de-connexion.ts";
import { garderUnInstant } from "./garder-un-instant.ts";
import { entierDeLEnvironnement, limiteParAppelant } from "./limite-par-appelant.ts";
import { laSauvegardeEstALHeure, sonderLaBase, sousIdentite } from "./db.ts";
import { detailTechnique, introuvableLisible, REFUS_SANS_CLE, refusLisible } from "./refus.ts";
import { origineAutorisee } from "./origines.ts";
import { imprimer } from "./impression.ts";
import { exporterLaBibliotheque } from "./export-bibliotheque.ts";
import { malica } from "./malica.ts";
import { moteurDuSecondLecteur } from "./malica/lecture/paddle.ts";
import { emettreLeGeste, gesteDe } from "./observabilite/gestes.ts";
import {
  attestationPlay,
  dechiffrerLeJeton,
  emettreUnDefi,
  lireLeVerdict,
} from "./integrite-play.ts";
import { codeDuRefus, consigner } from "./observabilite/journal.ts";
import { issueDuStatut, tracerLaRequete } from "./observabilite/requete.ts";
import { traceCourante } from "./observabilite/trace.ts";
import { recevoirNotificationFlouci } from "./paiement/recevoir-notification.ts";
import { executerRpc, origineDEssai, RpcIntrouvable } from "./rpc.ts";
import {
  estUneCoque,
  exigerIdentite,
  jetonPresente,
  NOM_COOKIE,
  presenterLeClient,
} from "./session.ts";
import { oterLeLogo, poserLeLogo, servirLeLogo } from "./logo-de-l-organisation.ts";
import { deposerUneCapture, servirUneCapture } from "./captures-du-guide.ts";
import { etablirLaNote } from "./note-justificative.ts";
import { oterMaPhoto, poserMaPhoto, servirUnePhoto } from "./photo-de-profil.ts";
import {
  deposerContenu,
  servirContenu,
  servirMiniature,
  servirUnExport,
  sonderLeStockage,
} from "./stockage.ts";
import { refuserUnCorpsTropProfond } from "./profondeur-du-corps.ts";

/** Le journal d'atelier, en fichier — relisible après coup, en développement seulement. */
const JOURNAL_ATELIER = new URL("../journal-atelier.log", import.meta.url);

/**
 * La version LIVRÉE, au format x.y.z. Le staging suit `main` : son image est
 * étiquetée « main », et `MALICA_VERSION` le répétait - la sonde ne disait
 * plus quel code tournait (ANO-037). L'étiquette reste quand elle est un
 * numéro ; sinon le `package.json` de la racine, copié dans l'image, le dit.
 */
const VERSION_LIVREE = ((): string => {
  const etiquette = process.env["MALICA_VERSION"];
  if (etiquette && /^v?\d+\.\d+\.\d+/.test(etiquette)) return etiquette.replace(/^v/, "");
  try {
    const racine = JSON.parse(
      readFileSync(new URL("../../../package.json", import.meta.url), "utf8"),
    ) as { version?: unknown };
    if (typeof racine.version === "string") return racine.version;
  } catch {
    /* hors d'un dépôt complet : l'étiquette, ou l'atelier */
  }
  return etiquette ?? "atelier";
})();

export const app = express();
// Derrière Caddy, l'adresse et le protocole vus par Express sont ceux du
// relais : sans ceci, la limitation par adresse compterait tout le monde
// comme une seule personne, et les journaux nommeraient le relais.
app.set("trust proxy", 1);
/*
 * La trace d'abord, avant toute garde : une requête refusée à la porte (CORS,
 * coque dépassée, identité absente) est justement celle qu'on cherche ensuite.
 * Voir `observabilite/requete.ts`.
 */
app.use(tracerLaRequete);
app.use(cookieParser());
app.use(
  cors({
    // Le navigateur ne laisse lire au script que les en-têtes exposés : la
    // trace rendue en est un, pour qu'un écran puisse la citer au support.
    // `Retry-After` aussi : un refus pour trop d'essais dit à l'écran combien
    // de temps attendre (A-02).
    exposedHeaders: ["x-malica-trace", "retry-after", "x-malica-sortie"],
    /*
     * Liste explicite : un `*` avec cookies serait refusé par le navigateur, et
     * le refléter aveuglément reviendrait à n'avoir aucune restriction.
     *
     * S'y ajoute, EN DÉVELOPPEMENT SEULEMENT, le réseau local : sans cela, on
     * ne peut pas ouvrir l'application depuis un téléphone du même Wi-Fi sans
     * inscrire à la main une adresse IP qui change de réseau en réseau.
     *
     * La frontière est réelle et disparaît en production — voir `origines.ts`,
     * qui refuse notamment les domaines imitant une adresse privée.
     */
    origin: (origine, suite) => {
      const autorisee = origineAutorisee(
        origine,
        (process.env["CORS_ORIGINS"] ?? "http://localhost:8080").split(","),
        process.env["NODE_ENV"] === "production",
      );
      suite(null, autorisee);
    },
    credentials: true,
    /*
     * L'AUTORISATION SE GARDE DEUX HEURES (9 novembre 2026).
     *
     * La coque parle depuis `https://localhost` à un autre domaine : chaque
     * appel portant un jeton est précédé d'une demande d'autorisation
     * (OPTIONS). Sans `Access-Control-Max-Age`, la WebView ne la garde que
     * CINQ SECONDES : après une pause, chaque écran payait deux allers-retours
     * au lieu d'un — mesuré, 0,4 s de plus par appel vers staging. Deux heures
     * est le plafond de Chromium ; l'origine reste vérifiée à chaque demande.
     */
    maxAge: 2 * 60 * 60,
  }),
);
// Qui parle — « coque-android/0.3.1 », « web/abc1234 » — et un 426 pour une
// coque trop ancienne. Avant toute route : un contrat rompu se refuse à la porte.
app.use(presenterLeClient);

/**
 * Une session, ou une clé d'API du cabinet — voir `cles-api.ts`. La clé ne
 * change rien à la RLS : elle pose le cabinet en claim, et la base décide.
 */
const exigerAppelant = ouParCleApi(exigerIdentite);

/*
 * Les limites par appelant des routes qui ne passent pas par `/rpc`, posées après l'identité. Elles
 * bornent un script, pas un écran :
 *   - lire (originaux, miniatures, photos, logos, exports) : l'archive d'un dossier demande jusqu'à
 *     2 000 originaux d'affilée, quatre à la fois, et une lecture refusée l'arrêterait. La borne en
 *     laisse trois par minute ;
 *   - déposer : la file en envoie un à la fois, chacun après un appel à `/rpc`. Même borne que lui ;
 *   - composer un PDF ou un export : un geste de la personne à chaque fois ;
 *   - attester l'application : une fois par jour et par appareil, et chaque verdict appelle Google.
 */
const limiteDeLecture = limiteParAppelant({
  porte: "lecture",
  parMinute: entierDeLEnvironnement("LECTURES_PAR_MINUTE", 6000),
});
const limiteDeDepot = limiteParAppelant({
  porte: "depot",
  parMinute: entierDeLEnvironnement("DEPOTS_PAR_MINUTE", 1200),
});
const limiteDeComposition = limiteParAppelant({
  porte: "composition",
  parMinute: entierDeLEnvironnement("COMPOSITIONS_PAR_MINUTE", 60),
});
const limiteDAttestation = limiteParAppelant({
  porte: "attestation",
  parMinute: entierDeLEnvironnement("ATTESTATIONS_PAR_MINUTE", 10),
});

/**
 * Les octets d'une pièce.
 *
 * Ces deux routes sont montées AVANT `express.json` : un dépôt se lit comme un
 * flux, et un intergiciel qui aurait déjà consommé le corps le rendrait vide.
 */
app.post(
  "/pieces/:id/contenu",
  exigerAppelant,
  exigerPorteeDepot,
  limiteDeDepot,
  (req, res, next) => {
    deposerContenu(req, res).catch(next);
  },
);

app.get("/pieces/:id/contenu", exigerIdentite, limiteDeLecture, (req, res, next) => {
  servirContenu(req, res).catch(next);
});

/** Sa miniature, pour les listes — voir `miniature.ts`. Même garde, même RLS. */
app.get("/pieces/:id/miniature", exigerIdentite, limiteDeLecture, (req, res, next) => {
  servirMiniature(req, res).catch(next);
});

/**
 * La photo de profil : la mienne se pose et s'ôte, celle d'une personne que la
 * base me laisse voir se lit — voir `photo-de-profil.ts`. Montées avant
 * `express.json`, comme les pièces : un dépôt se lit comme un flux.
 */
app.put("/moi/photo", exigerIdentite, limiteDeDepot, (req, res, next) => {
  poserMaPhoto(req, res).catch(next);
});
app.delete("/moi/photo", exigerIdentite, limiteDeDepot, (req, res, next) => {
  oterMaPhoto(req, res).catch(next);
});
app.get("/moi/photos/:id", exigerIdentite, limiteDeLecture, (req, res, next) => {
  servirUnePhoto(req, res).catch(next);
});

/** Le logo d'une organisation : même discipline que la photo — voir `logo-de-l-organisation.ts`. */
app.put("/organisations/:id/logo", exigerIdentite, limiteDeDepot, (req, res, next) => {
  poserLeLogo(req, res).catch(next);
});
app.delete("/organisations/:id/logo", exigerIdentite, limiteDeDepot, (req, res, next) => {
  oterLeLogo(req, res).catch(next);
});
app.get("/organisations/:id/logo", exigerIdentite, limiteDeLecture, (req, res, next) => {
  servirLeLogo(req, res).catch(next);
});

/** Une capture du guide d'export d'un logiciel, déposée hors du dépôt — voir `captures-du-guide.ts`. */
app.get("/guides/:logiciel/:image", exigerIdentite, limiteDeLecture, (req, res, next) => {
  servirUneCapture(req, res).catch(next);
});
app.put("/guides/:logiciel/:image", exigerIdentite, limiteDeDepot, (req, res, next) => {
  deposerUneCapture(req, res).catch(next);
});

/** Un export numéroté du journal du jour, gardé — voir `stockage.ts`. Même garde, même RLS. */
app.get("/exports/:id/contenu", exigerIdentite, limiteDeLecture, (req, res, next) => {
  servirUnExport(req, res).catch(next);
});

/**
 * La notification de paiement de Flouci — voir `paiement/notification-flouci.ts`.
 * Montée AVANT `express.json` : la signature porte sur le corps BRUT, octet par
 * octet, et un JSON relu puis réécrit ne la vérifierait plus. Limitée en débit,
 * en taille, et sans identité : seule la signature ouvre la vérification.
 */
const limiteNotification = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: "draft-8",
  legacyHeaders: false,
});
app.post(
  "/notifications-de-paiement/flouci",
  limiteNotification,
  express.raw({ type: () => true, limit: "64kb" }),
  (req, res, next) => {
    recevoirNotificationFlouci(req, res).catch(next);
  },
);

app.use(express.json({ limit: "1mb" }));
app.use(refuserUnCorpsTropProfond);

/**
 * La note justificative : Malica compose et scelle la pièce d'une écriture sans justificatif
 * externe. Après `express.json` : la demande est un objet, pas un flux — voir
 * `note-justificative.ts`.
 */
app.post(
  "/pieces/:id/note-justificative",
  exigerIdentite,
  limiteDeComposition,
  (req, res, next) => {
    etablirLaNote(req, res).catch(next);
  },
);

/*
 * Malica — tout ce qui fait parler un modèle. Hors de `/rpc`, parce que
 * ces gestes durent plus longtemps qu'une transaction ne peut rester ouverte.
 * Voir `malica.ts`.
 */
app.use("/malica", malica);

const Identifiants = z.object({
  email: z.string().email(),
  motDePasse: z
    .string()
    .min(LONGUEUR_MIN_DU_MOT_DE_PASSE, `${LONGUEUR_MIN_DU_MOT_DE_PASSE} caractères minimum`),
  nom: z.string().trim().min(1).max(120).optional(),
  // La langue de l'écran d'inscription : elle reste au compte, et ses courriels la suivent (A-04).
  langue: z.enum(LOCALES).optional(),
});

/**
 * Trente essais par minute et par adresse sur les portes d'entrée. Assez pour
 * une famille derrière une même box, trop peu pour deviner un mot de passe.
 * Réglable, parce qu'un jeu d'essai qui crée des comptes en rafale n'est pas
 * une attaque.
 */
const limiteAuth = rateLimit({
  windowMs: 60_000,
  limit: Number(process.env["AUTH_ESSAIS_PAR_MINUTE"] ?? 30),
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { erreur: "trop d'essais : réessayez dans une minute" },
});

/**
 * Les portes qui envoient un courriel (inscription, mot de passe oublié, renvoi du lien) sont limitées
 * PAR ADRESSE, en plus de l'adresse IP (audit F-07) : changer d'adresse IP ne suffit plus à inonder
 * la boîte d'un tiers ni à consommer le quota d'envoi. La clé est l'adresse saisie, en minuscules ; elle
 * ne dit pas si le compte existe, une adresse inconnue s'épuise de la même façon et reçoit le même
 * message. Chaque porte a son propre compteur. Réglable comme les autres limites.
 */
function limiteDeCourrielParAdresse(porte: string, cle: (req: Request) => string) {
  return rateLimit({
    windowMs: 60 * 60_000,
    limit: Number(process.env["AUTH_COURRIELS_PAR_ADRESSE"] ?? 5),
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (req) => `${porte}:${cle(req)}`,
    message: { erreur: "trop de demandes pour cette adresse : réessayez plus tard" },
  });
}

const adresseSaisie = (req: Request): string => {
  const email = (req.body as { email?: unknown } | undefined)?.email;
  return typeof email === "string" ? email.trim().toLowerCase() : "?";
};

const limiteInscriptionParAdresse = limiteDeCourrielParAdresse("inscription", adresseSaisie);
const limiteOubliParAdresse = limiteDeCourrielParAdresse("oubli", adresseSaisie);

/**
 * La saisie se valide AVANT que l'adresse ou le compte soit compté (recette du 3 décembre 2026,
 * A-02). Un mot de passe trop court consommait un des cinq essais de l'heure : au sixième, un mot de
 * passe valable était refusé. Un refus de saisie ne vérifie aucun mot de passe et n'envoie aucun
 * courriel — il n'apprend rien à qui force, et ne coûte rien. La limite par adresse IP reste devant :
 * elle borne aussi les requêtes mal formées. Ce qui est lu est rangé dans `res.locals.saisie`.
 */
function saisieValide<T>(schema: z.ZodType<T>, message?: (erreur: z.ZodError) => string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const saisie = schema.safeParse(req.body);
    if (!saisie.success) {
      res.status(400).json({ erreur: message?.(saisie.error) ?? "saisie invalide" });
      return;
    }
    res.locals["saisie"] = saisie.data;
    next();
  };
}

const premierProbleme = (e: z.ZodError) => e.issues[0]?.message ?? "saisie invalide";
const AdresseSeule = z.object({ email: z.string().email() });

const avantInscription = [
  limiteAuth,
  saisieValide(Identifiants, premierProbleme),
  limiteInscriptionParAdresse,
];
const avantConnexion = [limiteAuth, saisieValide(Identifiants)];
const avantOubli = [limiteAuth, saisieValide(AdresseSeule), limiteOubliParAdresse];
/** Le jeton d'identité que Google a remis au navigateur, et la langue de l'écran. */
const JetonGoogle = z.object({
  jeton: z.string().min(20).max(8192),
  langue: z.enum(LOCALES).optional(),
});
const parCompte = (req: Request): string => req.utilisateur!.id;
const limiteRenvoiParCompte = limiteDeCourrielParAdresse("renvoi", parCompte);

const MotDePasseChoisi = Identifiants.shape.motDePasse;
const NouvelleAdresse = z.object({
  email: z.string().email(),
  motDePasse: z.string().max(200).optional(),
});
const avantChangementDAdresse = [
  limiteAuth,
  exigerIdentite,
  saisieValide(NouvelleAdresse),
  limiteDeCourrielParAdresse("changement-compte", parCompte),
  limiteDeCourrielParAdresse("changement", adresseSaisie),
];
const SecretRecu = z.object({ secret: z.string().min(16).max(200) });
const Reprise = z.object({
  jeton: z.string().min(20).max(4096),
  choix: z.enum(["neuf", "mien"]),
  motDePasse: MotDePasseChoisi.optional(),
  langue: z.enum(LOCALES).optional(),
});

/**
 * Le jeton de rafraîchissement, pour la coque seulement.
 *
 * Le navigateur garde son cookie de douze heures et ne reçoit rien de plus :
 * un jeton long dans une page web serait une clé de trente jours à portée du
 * premier script. La coque, elle, le range dans son coffre.
 */
async function jetonPourLaCoque(
  req: Request,
  utilisateur: Utilisateur,
): Promise<{ jetonRafraichissement?: string }> {
  if (!estUneCoque(req)) return {};
  const appareil = req.clientDeclare
    ? `${req.clientDeclare.nom}/${req.clientDeclare.version}`
    : null;
  return { jetonRafraichissement: await emettreJetonDeRafraichissement(utilisateur, appareil) };
}

function poserCookie(res: Response, jeton: string): void {
  res.cookie(NOM_COOKIE, jeton, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env["NODE_ENV"] === "production",
    maxAge: 12 * 60 * 60 * 1000,
  });
}

/** Ouvre la session, et rend tout ce que l'écran ou la coque doit en garder. */
async function rendreLaSession(
  req: Request,
  res: Response,
  utilisateur: Utilisateur,
  /** L'adresse par laquelle la personne entre : celle du compte, ou celle qu'il avait déclarée. */
  adresse: string,
  avec: { nouveau?: boolean; emisLe?: Date; essai?: EssaiPermis } = {},
): Promise<void> {
  const jeton = avec.emisLe
    ? emettreJeton(utilisateur, avec.emisLe)
    : await ouvrirUneSession(utilisateur);
  poserCookie(res, jeton);
  res.status(avec.nouveau ? 201 : 200).json({
    utilisateur,
    jeton,
    ...(avec.nouveau === undefined ? {} : { nouveau: avec.nouveau }),
    ...(await jetonPourLaCoque(req, utilisateur)),
    ...(await reconnaitreLAppareil(req, res, utilisateur, adresse, avec.essai)),
  });
}

/** Un compte attend sur l'adresse que la personne vient de prouver : à elle de choisir. */
function proposerLaReprise(res: Response, preuve: Parameters<typeof emettreUneReprise>[0]): void {
  res.status(409).json({
    erreur: "refus.adresse.reprise",
    reprise: { jeton: emettreUneReprise(preuve), adresse: preuve.adresse, google: !!preuve.google },
  });
}

/**
 * On entre aussitôt : le compte s'ouvre, et un courriel de bienvenue prouvera l'adresse quand la
 * personne touchera son bouton. D'ici là, ce qui touche les autres attend (`refus.adresse.a_prouver`).
 *
 * L'adresse a déjà un compte : le bon mot de passe l'ouvre, compté comme une connexion ; sinon la
 * personne lit qu'elle a déjà un accès, et le titulaire reçoit un courriel.
 */
app.post("/auth/inscription", ...avantInscription, async (req, res, next) => {
  try {
    const saisie = res.locals["saisie"] as z.infer<typeof Identifiants>;
    const courrier = courrierConfigure("inscription") !== null;
    if (!(await adressePrise(saisie.email))) {
      if (courrier && !(await naissancePermise(req))) {
        res.status(429).json({ erreur: "refus.inscription.trop_de_comptes" });
        return;
      }
      const utilisateur = await creerCompte(
        saisie.email,
        saisie.motDePasse,
        saisie.nom,
        saisie.langue,
        courrier,
      );
      if (utilisateur) {
        await rendreLaSession(req, res, utilisateur, saisie.email, { nouveau: true });
        // Après la réponse : personne n'attend un courriel pour entrer.
        void envoyerLaConfirmation(utilisateur.id);
        return;
      }
    }
    const essai = await permettreUnEssai(req, res, saisie.email);
    if (!essai) return;
    const existant = await verifierCompte(saisie.email, saisie.motDePasse);
    if (existant) {
      await rendreLaSession(req, res, existant, saisie.email, { nouveau: false, essai });
      return;
    }
    res.status(409).json({ erreur: "refus.inscription.adresse_prise" });
    void ecrireAuTitulaire("inscription", saisie.email, envoyerLAccesExistant);
  } catch (erreur) {
    next(erreur);
  }
});

app.post("/auth/connexion", ...avantConnexion, async (req, res, next) => {
  try {
    const saisie = res.locals["saisie"] as z.infer<typeof Identifiants>;
    const essai = await permettreUnEssai(req, res, saisie.email);
    if (!essai) return;
    const utilisateur = await verifierCompte(saisie.email, saisie.motDePasse);
    if (!utilisateur) {
      res.status(401).json({ erreur: "identifiants invalides" });
      // Après la réponse, et sans la retenir : sa durée ne dit pas si un titulaire existe.
      if (essai.avertir) void ecrireAuTitulaire("essais", saisie.email, envoyerLEssaiManque);
      return;
    }
    await rendreLaSession(req, res, utilisateur, saisie.email, { essai });
  } catch (erreur) {
    next(erreur);
  }
});

/**
 * Les fournisseurs d'identité ouverts sur ce serveur : l'écran ne montre « Continuer avec
 * Google » que si l'identifiant du client est réglé (`GOOGLE_CLIENT_ID`). Cet identifiant est
 * public par nature : le navigateur le donne à Google.
 */
app.get("/auth/fournisseurs", (_req, res) => {
  res.json({ google: identifiantClientGoogle() });
});

/**
 * Continuer avec Google : le jeton d'identité est vérifié ici (signature, émetteur, destinataire,
 * expiration, adresse prouvée), puis le compte est retrouvé, rejoint ou créé
 * (`connexion-google.ts`). Un jeton refusé reçoit un 401 sans dire pourquoi.
 */
app.post("/auth/google", limiteAuth, saisieValide(JetonGoogle), async (req, res, next) => {
  try {
    const clientId = identifiantClientGoogle();
    if (!clientId) {
      res.status(404).json({ erreur: "connexion par Google fermée" });
      return;
    }
    const saisie = res.locals["saisie"] as z.infer<typeof JetonGoogle>;
    const profil = await verifierLeJetonGoogle(saisie.jeton, clientId);
    if (!profil) {
      res.status(401).json({ erreur: "identifiants invalides" });
      return;
    }
    const acces = await compteParGoogle(profil, saisie.langue, {
      courrier: courrierConfigure("confirmation") !== null,
      porteur: await porteurDe(req),
    });
    if (acces.issue === "mot_de_passe") {
      // Google vient de montrer que l'adresse est la sienne : l'écran la remplit pour elle.
      res.status(409).json({ erreur: "refus.inscription.adresse_prise", adresse: profil.email });
      return;
    }
    if (acces.issue === "reprise") {
      const { sujet, nom, email } = profil;
      proposerLaReprise(res, { compte: acces.compte, adresse: email, google: { sujet, nom } });
      return;
    }
    await rendreLaSession(req, res, acces.utilisateur, acces.utilisateur.email ?? profil.email, {
      nouveau: acces.nouveau,
    });
    if (acces.nouveau && !profil.faitAutorite) void envoyerLaConfirmation(acces.utilisateur.id);
  } catch (erreur) {
    next(erreur);
  }
});

/**
 * Le choix de qui vient de prouver une adresse qu'un autre compte avait déclarée : « c'est le mien »
 * avec son mot de passe, ou un espace neuf. Les essais de mot de passe se comptent comme une connexion.
 */
app.post("/auth/reprise", limiteAuth, saisieValide(Reprise), async (req, res, next) => {
  try {
    const { jeton, choix, motDePasse, langue } = res.locals["saisie"] as z.infer<typeof Reprise>;
    const adresse = adresseDeLaReprise(jeton);
    const essai =
      adresse && choix === "mien" ? await permettreUnEssai(req, res, adresse) : undefined;
    if (essai === null) return;
    const repris = await reprendre(jeton, choix, motDePasse, langue);
    if (repris.issue === "perime") {
      res.status(410).json({ erreur: "lien expiré ou déjà utilisé" });
      return;
    }
    if (repris.issue === "mot_de_passe") {
      res.status(401).json({ erreur: "identifiants invalides" });
      return;
    }
    const { utilisateur, nouveau } = repris;
    await rendreLaSession(req, res, utilisateur, adresse!, {
      nouveau,
      ...(essai ? { essai } : {}),
    });
  } catch (erreur) {
    next(erreur);
  }
});

/**
 * Rafraîchir : un jeton long contre un jeton d'accès neuf — et un jeton long
 * neuf, l'ancien étant révoqué. Un jeton inconnu, expiré ou déjà tourné
 * reçoit le même 401, sans dire lequel. `prochain`, facultatif : le secret
 * suivant, tiré par l'appareil — une coque plus ancienne ne l'envoie pas.
 */
app.post("/auth/rafraichir", limiteAuth, async (req, res, next) => {
  try {
    const saisie = z
      .object({
        jetonRafraichissement: z.string().min(16).max(200),
        prochain: z.string().regex(FORME_DU_SECRET).optional(),
      })
      .safeParse(req.body);
    if (!saisie.success) {
      res.status(400).json({ erreur: "saisie invalide" });
      return;
    }
    const appareil = req.clientDeclare
      ? `${req.clientDeclare.nom}/${req.clientDeclare.version}`
      : null;
    const tourne = await rafraichir(
      saisie.data.jetonRafraichissement,
      appareil,
      saisie.data.prochain,
    );
    if (!tourne) {
      res.status(401).json({ erreur: "jeton de rafraîchissement invalide" });
      return;
    }
    const jeton = emettreJeton(tourne.utilisateur, tourne.emisLe);
    poserCookie(res, jeton);
    res.json({
      utilisateur: tourne.utilisateur,
      jeton,
      jetonRafraichissement: tourne.jetonRafraichissement,
    });
  } catch (erreur) {
    next(erreur);
  }
});

/**
 * Le mot de passe oublié. La demande répond toujours 202, que l'adresse existe
 * ou non : le dire livrerait la liste des comptes. Le lien part par courriel,
 * jamais dans la réponse.
 */
app.post("/auth/mot-de-passe-oublie", ...avantOubli, async (_req, res, next) => {
  try {
    const { email } = res.locals["saisie"] as z.infer<typeof AdresseSeule>;
    const demande = await demanderReinitialisation(email);
    res.status(202).json({ demande: "reçue" });
    // Après la réponse : la durée de l'envoi dirait qu'un compte existe. L'envoi ne lève jamais.
    if (demande) void envoyerReinitialisation(demande, courrierConfigure("reinitialisation"));
  } catch (erreur) {
    next(erreur);
  }
});

/** Le nouveau mot de passe, contre le secret du lien. Ouvre la session dans le même geste. */
app.post("/auth/reinitialiser", limiteAuth, async (req, res, next) => {
  try {
    const saisie = z
      .object({
        secret: z.string().min(16).max(200),
        motDePasse: MotDePasseChoisi,
      })
      .safeParse(req.body);
    if (!saisie.success) {
      res.status(400).json({ erreur: saisie.error.issues[0]?.message ?? "saisie invalide" });
      return;
    }
    const demande = await reinitialiser(
      saisie.data.secret,
      saisie.data.motDePasse,
      await porteurDe(req),
    );
    if (demande.issue === "perime") {
      res.status(410).json({ erreur: "lien expiré ou déjà utilisé" });
      return;
    }
    if (demande.issue === "reprise") {
      proposerLaReprise(res, { compte: demande.compte, adresse: demande.adresse });
      return;
    }
    await rendreLaSession(req, res, demande.utilisateur, demande.adresse, {
      emisLe: demande.emisLe,
    });
  } catch (erreur) {
    next(erreur);
  }
});

/** La configuration du courrier, ou `null` : une configuration incomplète se dit au journal du serveur. */
function courrierConfigure(famille: string): ReturnType<typeof configurationCourriel> {
  try {
    return configurationCourriel(process.env);
  } catch (e) {
    console.error(`[${famille}] ${(e as Error).message}`);
    return null;
  }
}

/** Écrit au titulaire d'une adresse, s'il existe, un courriel sans secret. Ne lève jamais. */
async function ecrireAuTitulaire(
  famille: string,
  email: string,
  envoyer: typeof envoyerLEssaiManque,
): Promise<void> {
  try {
    const titulaire = await titulaireDuCompte(email);
    if (titulaire) await envoyer(titulaire, courrierConfigure(famille));
  } catch (e) {
    console.error(`[${famille}] ${(e as Error).name} ${(e as Error).message}`);
  }
}

/**
 * Envoie le lien de confirmation d'une adresse encore déclarée. Ne lève jamais.
 * Dit si un courrier est réellement parti : faux quand l'adresse est déjà
 * prouvée, quand le courrier n'est pas configuré ou quand l'envoi échoue.
 */
async function envoyerLaConfirmation(userId: string): Promise<boolean> {
  try {
    const demande = await demanderConfirmationAdresse(userId);
    if (!demande) return false;
    return (
      (await envoyerConfirmationAdresse(demande, courrierConfigure("confirmation"))) === "envoye"
    );
  } catch (e) {
    console.error(`[confirmation] ${(e as Error).name} ${(e as Error).message}`);
    return false;
  }
}

/**
 * L'attestation Play Integrity de l'application Android, en observation
 * (`integrite-play.ts`) : un défi, puis le verdict consigné. Jamais un refus :
 * la réponse est la même que l'appareil soit certifié ou non.
 */
const JetonPlay = z.object({ jeton: z.string().min(20).max(16384) });

app.get("/integrite/defi", exigerIdentite, limiteDAttestation, (req, res) => {
  const attestation = attestationPlay();
  if (!attestation) {
    res.json({ etat: "non_configure" });
    return;
  }
  res.json({
    etat: "ouvert",
    defi: emettreUnDefi(req.utilisateur!.id),
    projet: attestation.projet,
  });
});

app.post(
  "/integrite/verdict",
  exigerIdentite,
  limiteDAttestation,
  saisieValide(JetonPlay),
  async (req, res) => {
    const attestation = attestationPlay();
    if (!attestation) {
      res.json({ etat: "non_configure" });
      return;
    }
    const saisie = res.locals["saisie"] as z.infer<typeof JetonPlay>;
    try {
      const verdict = lireLeVerdict(await dechiffrerLeJeton(saisie.jeton), req.utilisateur!.id);
      consigner("integrite", verdict.concorde ? "ok" : "refus", { detail: { ...verdict } });
    } catch (erreur) {
      // Google injoignable, machine sans identité ou jeton illisible : noté (le
      // message ne porte qu'un code HTTP ou une cause, jamais un jeton), et
      // l'appareil reste servi.
      consigner("integrite", "erreur", {
        detail: { erreur: erreur instanceof Error ? erreur.message.slice(0, 80) : "inconnue" },
      });
    }
    res.json({ etat: "observe" });
  },
);

/** Où en est l'adresse du compte : prouvée, attendue, ou à redonner (`adresse-du-compte.ts`). */
app.get("/auth/adresse", exigerIdentite, async (req, res, next) => {
  try {
    res.json(await etatDeLAdresse(req.utilisateur!.id));
  } catch (erreur) {
    next(erreur);
  }
});

/** Renvoie le lien de confirmation. Toujours 202 ; `envoye` dit si un courrier est parti. */
app.post(
  "/auth/adresse/renvoyer",
  limiteAuth,
  exigerIdentite,
  limiteRenvoiParCompte,
  async (req, res, next) => {
    try {
      const envoye = await envoyerLaConfirmation(req.utilisateur!.id);
      res.status(202).json({ demande: "reçue", envoye });
    } catch (erreur) {
      next(erreur);
    }
  },
);

/**
 * Prouve l'adresse du compte CONNECTÉ contre le secret reçu. 409 : le lien est celui d'un autre
 * compte. 410 : inconnu, expiré, ou parti à une adresse que ce compte n'a plus.
 */
app.post(
  "/auth/adresse/confirmer",
  limiteAuth,
  exigerIdentite,
  saisieValide(SecretRecu),
  async (req, res, next) => {
    try {
      const { secret } = res.locals["saisie"] as z.infer<typeof SecretRecu>;
      const issue = await confirmerAdresse(secret, req.utilisateur!.id);
      if (issue === "confirmee") res.json({ confirmee: true });
      else if (issue === "autre_compte")
        res.status(409).json({ erreur: "refus.adresse.autre_compte" });
      else res.status(410).json({ erreur: "lien expiré ou déjà utilisé" });
    } catch (erreur) {
      next(erreur);
    }
  },
);

const REFUS_DU_CHANGEMENT = {
  mot_de_passe: { statut: 403, erreur: "refus.adresse.mot_de_passe" },
  prise: { statut: 409, erreur: "refus.adresse.prise" },
  deja_prouvee: { statut: 409, erreur: "refus.adresse.deja_prouvee" },
} as const;

/** Corrige une adresse pas encore prouvée, ou en redonne une à un compte qui n'en a plus. */
app.post("/auth/adresse/changer", ...avantChangementDAdresse, async (req, res, next) => {
  try {
    const { email, motDePasse } = res.locals["saisie"] as z.infer<typeof NouvelleAdresse>;
    const { id } = req.utilisateur!;
    const courrier = courrierConfigure("confirmation") !== null;
    const issue = await changerDAdresse(id, email, motDePasse, courrier);
    if (issue !== "changee") {
      const { statut, erreur } = REFUS_DU_CHANGEMENT[issue];
      res.status(statut).json({ erreur });
      return;
    }
    res.json(await etatDeLAdresse(id));
    void envoyerLaConfirmation(id);
  } catch (erreur) {
    next(erreur);
  }
});

/** « Ce n'est pas moi » : plus de rappel à cette adresse. Sans session, et sans jamais rien dire. */
app.post("/auth/adresse/arreter", limiteAuth, saisieValide(SecretRecu), async (_req, res, next) => {
  try {
    await arreterLesRappels((res.locals["saisie"] as z.infer<typeof SecretRecu>).secret);
    res.status(202).json({ demande: "reçue" });
  } catch (erreur) {
    next(erreur);
  }
});

app.get("/auth/session", exigerIdentite, (req, res) => {
  // Appelée à chaque navigation : rien de plus que la vérification de la
  // session, que `exigerIdentite` fait pour toute route (une requête indexée).
  res.json({ utilisateur: req.utilisateur });
});

/**
 * Se déconnecter : la session du jeton présenté est fermée en base — ce jeton
 * ne vaut plus rien, même copié ailleurs —, le cookie tombe, et le jeton long,
 * si la coque le rend, est révoqué. Les autres appareils restent connectés.
 *
 * `{ partout: true }` ferme toutes les sessions du compte, jetons d'accès et
 * jetons longs — le téléphone perdu. Il faut pour cela une session qui tient
 * encore : un jeton déjà fermé ne ferme rien.
 */
app.post("/auth/deconnexion", async (req, res, next) => {
  try {
    const corps = req.body as { jetonRafraichissement?: unknown; partout?: unknown } | undefined;
    const lu = jetonPresente(req);
    if (lu && (await sessionEnVigueur(lu))) {
      if (corps?.partout === true) await fermerToutesLesSessions(lu.id);
      else await fermerLaSession(lu);
    }
    const secret = corps?.jetonRafraichissement;
    if (typeof secret === "string" && secret.length > 0) {
      await revoquerJetonDeRafraichissement(secret);
    }
    res.clearCookie(NOM_COOKIE);
    res.status(204).end();
  } catch (erreur) {
    next(erreur);
  }
});

app.get("/moi", exigerIdentite, limiteDeLecture, async (req, res, next) => {
  try {
    const utilisateur = req.utilisateur!;
    res.json({ utilisateur, organisations: await organisations(utilisateur) });
  } catch (erreur) {
    next(erreur);
  }
});

/**
 * Les pièces visibles de l'appelant.
 *
 * Aucun filtre par tenant dans cette requête — c'est volontaire, et c'est la
 * démonstration : ce que rend cet appel est exactement ce que les politiques
 * RLS autorisent, ni plus ni moins.
 */
app.get("/pieces", exigerIdentite, limiteDeLecture, async (req, res, next) => {
  try {
    const lignes = await sousIdentite(req.utilisateur!.id, async (db) => {
      const { rows } = await db.query(
        `select id, tenant_id, source, vis, storage_path, created_at
           from capture.pieces
          order by created_at desc
          limit 100`,
      );
      return rows;
    });
    res.json(lignes);
  } catch (erreur) {
    next(erreur);
  }
});

/**
 * Le transport des dépôts. Une seule route : le contrat est celui des ports,
 * pas une API REST inventée par-dessus.
 */
const Appel = z.object({
  depot: z.string().min(1).max(64),
  methode: z.string().min(1).max(64),
  args: z.array(z.unknown()).max(8).default([]),
});

/** Un nom de dépôt ou de méthode tel qu'il se trace : un identifiant, jamais un texte libre. */
const NOM_D_APPEL = /^[A-Za-z][A-Za-z0-9]{0,63}$/;

/**
 * L'étape `rpc` : le dépôt et la méthode, l'issue, la clé du refus, la durée,
 * et les lignes d'audit que l'appel a écrites — référencées, pas recopiées.
 * Elle s'écrit à la sortie, que l'appel réussisse, soit refusé ou tombe : le
 * journal a sa propre connexion, une transaction annulée n'emporte pas la trace.
 *
 * Un appel que `observabilite.gestes` dit sensible y ajoute son étape MÉTIER
 * (`observabilite/gestes.ts`) : le geste, l'objet, la pièce, l'audit.
 */
function noterLAppel(
  res: Response,
  appel: { depot: string; methode: string; args: unknown[] },
): void {
  const trace = traceCourante();
  if (!trace) return;
  const debut = new Date();
  res.once("close", () => {
    const issue = res.writableFinished ? issueDuStatut(res.statusCode) : "ignore";
    const refus: unknown = res.locals["refus"];
    // La clé du refus, sans les valeurs qui la suivent ; jamais un texte brut.
    const codeRefus = typeof refus === "string" ? codeDuRefus(refus) : null;
    const dureeMs = Date.now() - debut.getTime();
    consigner(
      "rpc",
      issue,
      {
        debut,
        dureeMs,
        // Une transaction qui n'a pas abouti n'a rien audité.
        audits: issue === "ok" ? trace.audits : [],
        detail: {
          depot: NOM_D_APPEL.test(appel.depot) ? appel.depot : null,
          methode: NOM_D_APPEL.test(appel.methode) ? appel.methode : null,
          statut: res.statusCode,
          code_refus: codeRefus,
          // Ce que l'écran ne voit plus (un refus sans clé, une panne) : le
          // SQLSTATE et le nom de l'erreur, jamais son message.
          ...((res.locals["panne"] as ReturnType<typeof detailTechnique> | undefined) ?? {}),
        },
      },
      trace,
    );
    void gesteDe(appel.depot, appel.methode).then((geste) => {
      if (geste) emettreLeGeste(geste, appel, trace, { issue, codeRefus, debut, dureeMs });
    });
  });
}

/**
 * `/rpc` est la porte de tous les gestes : sans mesure, une session ou une clé
 * d'API valide pouvait la saturer. Limite par appelant (clé, sinon personne),
 * posée APRÈS l'identité. Réglable : `RPC_APPELS_PAR_MINUTE`.
 */
const limiteRpc = limiteParAppelant({
  porte: "rpc",
  parMinute: entierDeLEnvironnement("RPC_APPELS_PAR_MINUTE", 1200),
});

app.post("/rpc", exigerAppelant, limiteRpc, async (req, res, next) => {
  try {
    const saisie = Appel.safeParse(req.body);
    if (!saisie.success) {
      res.status(400).json({ erreur: "refus.saisie.mal_formee" });
      return;
    }
    noterLAppel(res, saisie.data);
    /*
     * Rien ne se vend dans l'application installée depuis un store : le
     * paiement, les prix, les offres et l'acceptation d'un abonnement se font
     * sur le web et la PWA (décisions des 20 et 22 octobre 2026). L'écran de
     * la coque n'en porte rien ; le serveur le tient, pour une coque qui
     * l'oublierait. Le refus ne dit pas où payer : il n'invite à rien.
     */
    if (
      saisie.data.depot === "facturation" &&
      METHODES_COMMERCIALES.has(saisie.data.methode) &&
      estUneCoque(req)
    ) {
      res.status(403).json({ erreur: "indisponible dans l'application" });
      return;
    }
    // La base doit savoir qu'une coque appelle : elle n'y offre que les places
    // incluses dans l'abonnement (`facturation.place_offrir`).
    const coque = estUneCoque(req);
    const resultat = req.cleApi
      ? await executerSousCle(req.cleApi, saisie.data)
      : await sousIdentite(req.utilisateur!.id, async (db) => {
          if (coque) await db.query("select set_config('malica.client_coque', 'oui', true)");
          return executerRpc(
            db,
            saisie.data,
            origineDEssai(saisie.data.depot, saisie.data.methode),
          );
        });
    res.json({ resultat });
  } catch (erreur) {
    if (erreur instanceof PorteeInsuffisante) {
      // La clé existe mais ne couvre pas ce geste. On le dit, sans dire ce
      // qu'elle couvre par ailleurs.
      res.status(403).json({ erreur: erreur.message });
      return;
    }
    // Une clé fixe : le nom reçu ne revient jamais (audit du 6 novembre 2026, S6).
    if (erreur instanceof RpcIntrouvable) {
      res.locals["refus"] = erreur.message;
      res.status(404).json({ erreur: erreur.message });
      return;
    }
    const absent = introuvableLisible(erreur);
    if (absent) {
      res.locals["refus"] = absent;
      res.status(404).json({ erreur: absent });
      return;
    }
    // Une règle métier qui refuse a levé sa clé pour l'appelant : le masquer
    // derrière « erreur interne » lui retirerait la seule chose utile.
    const refus = refusLisible(erreur);
    if (refus) {
      res.locals["refus"] = refus;
      if (refus === REFUS_SANS_CLE) {
        // Une phrase levée sans clé ne part pas à l'écran (R12) : le détail
        // reste au serveur, et l'étape `rpc` en garde le code.
        res.locals["panne"] = detailTechnique(erreur);
        console.error("[api] refus sans clé", erreur);
      } else if (erreur instanceof Error && erreur.cause) {
        // La saisie a fait trébucher le code : le serveur garde où, l'appelant sait quoi corriger.
        console.warn("[api] saisie refusée", erreur.cause);
      }
      res.status(400).json({ erreur: refus });
      return;
    }
    res.locals["panne"] = detailTechnique(erreur);
    next(erreur);
  }
});

/**
 * Le PDF d'impression d'un document, d'un dossier ou d'une sélection : composé
 * à la demande, jamais gardé — voir `impression.ts`. Hors de `/rpc`, parce
 * qu'il rend des octets et dure plus qu'une transaction.
 */
app.post("/impressions", exigerIdentite, limiteDeComposition, (req, res, next) => {
  imprimer(req, res).catch(next);
});

/**
 * L'export d'une bibliothèque (un ZIP des originaux, un Excel d'une ligne par
 * pièce), gardé et relu par `/exports/:id/contenu` — voir `export-bibliotheque.ts`.
 */
app.post("/exports/bibliotheque", exigerIdentite, limiteDeComposition, (req, res, next) => {
  exporterLaBibliotheque(req, res).catch(next);
});

app.get("/sante", (_req, res) => {
  res.json({ etat: "ok" });
});

/**
 * La sonde profonde — ce que la surveillance interroge toutes les deux minutes.
 *
 * `/sante` dit que le processus répond ; celle-ci dit que la base répond sous
 * le rôle de l'API et que le stockage écrit puis relit. Un disque plein ou une
 * base injoignable se voient ici, avant la première pièce d'un client. Elle
 * ne révèle rien d'autre que « ok » ou « hs », et la version servie.
 */
const sonderEnProfondeur = garderUnInstant(
  async () => {
    const verdict = {
      etat: "ok",
      version: VERSION_LIVREE,
      base: "ok",
      stockage: "ok",
      // Le moteur du second lecteur : dit, jamais exigé (il peut être éteint).
      ocr: await moteurDuSecondLecteur(),
    };
    await sonderLaBase().catch(() => {
      verdict.base = "hs";
    });
    await sonderLeStockage().catch(() => {
      verdict.stockage = "hs";
    });
    if (verdict.base !== "ok" || verdict.stockage !== "ok") verdict.etat = "degrade";
    return verdict;
  },
  entierDeLEnvironnement("SANTE_GARDEE_MS", 5_000),
);
app.get("/sante/profonde", (_req, res, next) => {
  sonderEnProfondeur()
    .then((verdict) => res.status(verdict.etat === "ok" ? 200 : 503).json(verdict))
    .catch(next);
});

/**
 * La sonde des sauvegardes — ce que la surveillance externe interroge.
 *
 * 200 si la dernière sauvegarde réussie est plus récente que l'âge admis en
 * base, 503 sinon (« en_retard »), ou si la base ne répond pas (« hs »). Rien
 * d'autre : ni date, ni fichier. Séparée de `/sante/profonde`, que les
 * déploiements attendent : une sauvegarde en retard ne bloque pas un
 * déploiement, elle prévient.
 */
const limiteDeSonde = limiteParAppelant({
  porte: "sonde",
  parMinute: entierDeLEnvironnement("SONDES_PAR_MINUTE", 120),
});
app.get("/sante/sauvegarde", limiteDeSonde, async (_req, res) => {
  const etat = await laSauvegardeEstALHeure().then(
    (aLHeure) => (aLHeure ? "ok" : "en_retard"),
    () => "hs",
  );
  res.status(etat === "ok" ? 200 : 503).json({ etat });
});

/**
 * Le journal d'atelier — ce que l'appareil de l'utilisateur a vraiment vu.
 *
 * ============================================================== POURQUOI
 *
 * Un défaut n'existait que sur un téléphone : « Cannot transfer object of
 * unsupported type ». Trois corrections à l'aveugle, trois échecs — parce que
 * le poste de développement, lui, n'a jamais reproduit la panne. Une page de
 * diagnostic a montré que le navigateur savait tout faire : le message venait
 * donc d'ailleurs, et son TEXTE seul ne le disait pas.
 *
 * Ce qui manquait est la TRACE : le fichier et la ligne. Cette route la reçoit
 * de l'appareil et l'écrit dans le journal du serveur, là où on peut la lire.
 *
 * ========================================================= CE QU'ELLE N'EST PAS
 *
 * Ni de la télémétrie, ni un service de suivi d'erreurs. Elle n'existe qu'en
 * développement — `NODE_ENV` en décide — et rien ne sort de la machine :
 * l'appareil parle au poste de l'atelier, sur le réseau local.
 */
if (process.env["NODE_ENV"] !== "production") {
  app.post("/journal-atelier", (req, res) => {
    const c = req.body as {
      message?: unknown;
      pile?: unknown;
      ou?: unknown;
      appareil?: unknown;
    };
    const ligne = (v: unknown, max = 4000) => String(v ?? "").slice(0, max);
    const texte = [
      "",
      "──────────── journal d'atelier ────────────",
      `  où       : ${ligne(c.ou, 200)}`,
      `  appareil : ${ligne(c.appareil, 300)}`,
      `  message  : ${ligne(c.message, 500)}`,
      "  pile     :",
      ligne(c.pile)
        .split("\n")
        .map((l) => `    ${l}`)
        .join("\n"),
      "───────────────────────────────────────────",
      "",
    ].join("\n");
    console.error(texte);
    // Aussi dans un fichier : la console d'un terminal ne se relit pas après coup.
    appendFileSync(JOURNAL_ATELIER, `${new Date().toISOString()}${texte}`);
    res.status(204).end();
  });
}

app.use((erreur: unknown, _req: Request, res: Response, _next: NextFunction) => {
  /*
   * Un corps trop lourd ou illisible est une faute de la requête, pas une
   * panne (campagne du 21 octobre 2026, ANO-036 : un corps de 2 Mo sortait
   * en 500). `express.json` nomme ces cas par `type` ; on les dit en 413/400,
   * sans un mot du moteur.
   */
  const type = (erreur as { type?: string } | null)?.type;
  if (type === "entity.too.large") {
    res.status(413).json({ erreur: "la requête est trop volumineuse (1 Mo au plus)" });
    return;
  }
  if (type === "entity.parse.failed" || type === "encoding.unsupported") {
    res.status(400).json({ erreur: "le corps de la requête n'est pas un JSON lisible" });
    return;
  }
  // Le détail va au journal, jamais au client : un message de Postgres révèle
  // des noms de tables et de colonnes.
  console.error("[api]", erreur);
  res.status(500).json({ erreur: "erreur interne" });
});
