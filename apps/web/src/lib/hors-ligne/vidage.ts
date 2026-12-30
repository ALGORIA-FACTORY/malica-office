/**
 * Le vidage — ce qui fait partir la file, pas à pas, en un seul vol.
 *
 * ============================================================== LA RÈGLE
 *
 *   — persister d'abord : `deposer` écrit l'élément et ses octets AVANT de
 *     tenter quoi que ce soit. Une application tuée juste après a tout gardé.
 *   — un vol unique : `vider` ne tourne qu'une fois à la fois ; les appels
 *     concurrents rejoignent la passe en cours.
 *   — un élément à la fois, du plus ancien au plus récent : deux dépôts de
 *     quatre mégaoctets en parallèle ne vont pas plus vite sur un réseau mobile.
 *   — trois pas, chacun rejouable : enregistrer (même clé → même pièce),
 *     déposer les octets (rejouer les mêmes est sans effet ; le contenu est
 *     scellé par son empreinte), demander la lecture (rejoindre
 *     celle qui tourne). Puis l'élément est purgé.
 *   — un réseau absent, une panne serveur ou une réponse passagère (trop de
 *     demandes, délai dépassé) arrête la passe et recule l'élément (1 s, 2 s,
 *     4 s… cinq minutes au plus, ou le délai demandé) ; un refus lisible de
 *     l'API marque l'élément en échec définitif, montré, jamais jeté.
 *   — chaque élément est à un compte : la passe n'avance que ceux du compte
 *     ouvert, relu avant chaque pas. Ceux d'un autre restent, sans se montrer,
 *     jusqu'à son retour.
 *   — une trace naît au dépôt et suit l'élément : chaque pas la porte, avec
 *     sa clé (`<clé>.enregistrer`, `.octets`, `.lecture`) — un renvoi après
 *     reconnexion est le MÊME pas pour l'API, jamais un second. La capture,
 *     l'attente hors ligne et la synchronisation se signalent à l'API
 *     (`lib/parcours`), et se redisent à l'arrivée : une application tuée
 *     hors ligne n'en perd rien, l'API ne les compte qu'une fois.
 */
import type { EtapeDeLAppareil, SuiviDeTrace } from "@malica/socle/ports/repositories";

import { ErreurApi, ErreurReseau, ErreurVersion, estPassagere } from "@/lib/transport/erreurs";
import { lectureInterdite } from "@/lib/visibilite-a-la-capture";

import type { DepotDeFile } from "./depot";
import {
  delaiAvantEssai,
  ESSAIS_D_EFFACEMENT,
  estAbandonne,
  estADeclencher,
  estAuCompte,
  nouvelElement,
  PLAFOND_ELEMENTS,
  PLAFOND_OCTETS,
  transition,
  type ElementDeFile,
  type Evenement,
  type NouvelElement,
} from "./file";

export class FilePleine extends Error {
  constructor() {
    super("file.pleine");
    this.name = "FilePleine";
  }
}

/**
 * L'abandon est retenu, mais la pièce vide n'est pas encore effacée : le
 * réseau ou le service n'a pas répondu, reprises du geste épuisées (H-24).
 * L'élément reste dans la file, marqué, et la file reprend l'effacement
 * seule ; « Abandonner » le relance. `cause` : la dernière panne.
 */
export class EffacementReporte extends Error {
  readonly pieceId: string;
  constructor(pieceId: string, cause: unknown) {
    super("file.effacement_reporte", { cause });
    this.name = "EffacementReporte";
    this.pieceId = pieceId;
  }
}

export interface PortsDuVidage {
  /** `capture.enregistrer` : la ligne, contre la clé. Rend l'identifiant de la pièce. */
  enregistrer(element: ElementDeFile): Promise<string>;
  /** `/pieces/:id/contenu` : les octets. */
  deposerOctets(
    pieceId: string,
    octets: Blob,
    contentType: string,
    suivi: SuiviDeTrace | null,
  ): Promise<void>;
  /** `/malica/lectures/:id?attendre=0` : la lecture part, on n'attend pas. */
  demanderLaLecture(pieceId: string, suivi: SuiviDeTrace | null): Promise<void>;
  /**
   * `capture.supprimer` : la pièce née à l'enregistrement d'un élément
   * abandonné avant que ses octets ne partent. Se règle quand elle n'est plus
   * là (effacée, ou déjà partie) ; lève sinon — une panne passagère (réseau,
   * 5xx), que la file reprend, ou un refus de la base.
   */
  effacerLaPieceVide(pieceId: string): Promise<void>;
}

/** Ce que la file dit du parcours d'une pièce — `lib/parcours`, ou rien dans une épreuve. */
export interface ParcoursDeLaFile {
  signaler(etape: EtapeDeLAppareil): void;
  retenir(identifiants: readonly (string | null)[], trace: string): void;
}

/** Le suivi d'un pas : la trace de l'élément, et la clé du pas. */
export function suiviDuPas(
  e: ElementDeFile,
  pas: "enregistrer" | "octets" | "lecture",
): SuiviDeTrace | null {
  return e.trace ? { trace: e.trace, cle: `${e.cle}.${pas}` } : null;
}

export interface Vidage {
  /** Range l'élément et ses octets, puis lance une passe. Rend la clé. */
  deposer(
    entree: Omit<NouvelElement, "taille" | "trace" | "compteId">,
    octets: Blob,
  ): Promise<string>;
  /** Une passe sur tout ce qui peut partir. Vol unique. */
  vider(): Promise<void>;
  /**
   * Attend que l'élément soit arrivé chez l'API, ou que le délai passe.
   * `jusqua: "deposee"` attend aussi ses OCTETS : un geste qui détruit
   * l'ancien document ne part pas sur une pièce encore vide.
   */
  attendre(
    cle: string,
    delaiMs: number,
    jusqua?: "enregistree" | "deposee",
  ): Promise<ElementDeFile | null>;
  reessayer(cle: string): Promise<void>;
  /**
   * Une reprise refusée repart : vers la version actuelle de la pièce, ou sans
   * lien (`null`) — la photo devient une pièce à part. Rien ne se perd.
   */
  recibler(cle: string, remplace: string | null): Promise<void>;
  /**
   * Retire l'élément. Rend la pièce vide effacée du serveur (`null` : aucune
   * à effacer). Si l'effacement est en panne, reprises épuisées, l'élément
   * reste, marqué abandonné, et l'abandon lève `EffacementReporte` : la file
   * reprendra (H-24). Un refus de la base retire l'élément et remonte tel quel.
   */
  abandonner(cle: string): Promise<string | null>;
  elements(): Promise<ElementDeFile[]>;
  surChangement(cb: (elements: ElementDeFile[]) => void): () => void;
}

/**
 * Les documents que Malica FABRIQUE, et qu'il ne faut donc pas relire.
 *
 * Ce n'est pas une liste réglementaire — aucun taux, aucun compte, aucun
 * seuil : c'est la liste de ce que ce logiciel produit lui-même, et elle ne
 * peut venir que de lui. Un reçu qu'il vient de dessiner, il sait ce qu'il
 * contient ; le passer au modèle lui ferait apprendre moins que ce qu'il
 * savait, pour le prix d'un appel.
 */
const NE_SE_RELIT_PAS: ReadonlySet<string> = new Set(["recu_de_paiement"]);

/** La lecture de cet élément se demande-t-elle, une fois ses octets déposés ? */
export function seLit(e: Pick<ElementDeFile, "documentKind" | "vis">): boolean {
  return !NE_SE_RELIT_PAS.has(e.documentKind ?? "") && !lectureInterdite(e.vis);
}

export function creerVidage(deps: {
  depot: DepotDeFile;
  ports: PortsDuVidage;
  /** Le compte ouvert maintenant, `null` s'il n'y en a pas. */
  compte: () => string | null;
  enLigne: () => boolean;
  maintenant?: () => number;
  parcours?: ParcoursDeLaFile;
  /** Une pièce est arrivée entière chez l'API (sa lecture demandée, ou privée). */
  surPieceArrivee?: () => void;
  nouvelleTrace?: () => string;
  /**
   * Un geste qui avance un élément, seul sur la file : dans la coque, l'envoi
   * application fermée travaille sur la même (`envoi-application-fermee.ts`).
   */
  seul?: <T>(geste: () => Promise<T>) => Promise<T>;
  /** L'attente entre deux essais d'effacement ; un minuteur, sauf dans une épreuve. */
  patienter?: (ms: number) => Promise<void>;
}): Vidage {
  const maintenant = deps.maintenant ?? (() => Date.now());
  const patienter =
    deps.patienter ?? ((ms: number) => new Promise<void>((ok) => setTimeout(ok, ms)));
  const seul = deps.seul ?? (<T>(geste: () => Promise<T>) => geste());
  const nouvelleTrace = deps.nouvelleTrace ?? (() => crypto.randomUUID());

  /**
   * Les étapes de l'appareil pour un élément. `capture` et `file_hors_ligne`
   * se redisent à l'arrivée, avec la pièce : l'API ne compte qu'une fois la
   * même (trace, étape, clé), et une application tuée hors ligne retrouve
   * ainsi ce que sa mémoire avait perdu.
   */
  function signalerLaCapture(e: ElementDeFile): void {
    if (!e.trace || !deps.parcours) return;
    deps.parcours.signaler({
      trace: e.trace,
      etape: "capture",
      issue: "ok",
      cle: "capture",
      debut: e.creeLe,
      piece: e.pieceId,
      detail: { source: e.source },
    });
    if (e.horsLigneLe) {
      deps.parcours.signaler({
        trace: e.trace,
        etape: "file_hors_ligne",
        issue: "ok",
        cle: "file_hors_ligne",
        debut: e.horsLigneLe,
        piece: e.pieceId,
        detail: { tentatives: e.tentatives },
      });
    }
  }

  /** La file s'est vidée pour cet élément : arrivé, ou refusé pour de bon. */
  function signalerLaSynchronisation(e: ElementDeFile): void {
    if (!e.trace || !deps.parcours) return;
    signalerLaCapture(e);
    const debut = e.horsLigneLe ?? e.creeLe;
    const refuse = e.etat === "echec_definitif";
    deps.parcours.signaler({
      trace: e.trace,
      etape: "synchronisation",
      issue: refuse ? "refus" : "ok",
      cle: refuse ? `synchronisation.refus.${e.tentatives}` : "synchronisation",
      debut,
      dureeMs: Math.max(0, maintenant() - Date.parse(debut)),
      piece: e.pieceId,
      detail: { tentatives: e.tentatives },
    });
  }
  const abonnes = new Set<(elements: ElementDeFile[]) => void>();
  let passe: Promise<void> | null = null;

  async function publier(partie?: ElementDeFile): Promise<void> {
    if (abonnes.size === 0) return;
    const elements = await elementsTries();
    // Ce qui vient de partir n'est plus dans le dépôt : on le montre une
    // dernière fois, avec son identifiant, pour qui l'attendait.
    const montree = partie && duCompte(partie);
    for (const cb of abonnes) cb(montree ? [...elements, partie] : elements);
  }

  /** Relu à chaque fois : la personne peut changer pendant une passe. */
  const duCompte = (e: ElementDeFile) => estAuCompte(e, deps.compte());

  /** Les éléments du compte ouvert, du plus ancien au plus récent. */
  async function elementsTries(): Promise<ElementDeFile[]> {
    const siens = (await deps.depot.lister()).filter(duCompte);
    return siens.sort((a, b) => a.creeLe.localeCompare(b.creeLe));
  }

  /**
   * Les éléments (clé + création) abandonnés pendant un pas en vol : quand
   * l'appel revient, il ne réécrit pas l'élément — un abandon ne ressuscite
   * pas sans ses octets.
   */
  const abandonnees = new Set<string>();

  /**
   * Les éléments dont un abandon efface la pièce en ce moment, au rythme du
   * geste : la passe ne les reprend pas en même temps.
   */
  const effacementsEnCours = new Set<string>();

  const aDeclencher = (e: ElementDeFile) =>
    duCompte(e) && estADeclencher(e, maintenant()) && !effacementsEnCours.has(e.cle);

  /** Retire l'élément — lui, pas un nouveau dépôt rangé depuis sous la même clé. */
  async function retirer(e: ElementDeFile): Promise<void> {
    const present = (await deps.depot.lister()).find((x) => x.cle === e.cle);
    if (present && present.creeLe === e.creeLe) await deps.depot.supprimer(e.cle);
    await publier();
  }

  /** La panne est-elle de celles qui passent (réseau, 5xx, trop de demandes) ? */
  function passagere(erreur: unknown): boolean {
    const nature = natureDe(erreur);
    return nature !== "arreter" && nature.nature !== "refus";
  }

  /** Le serveur demande plus d'attente que le geste ne peut en tenir. */
  function demandeDAttendre(erreur: unknown, delaiMs: number): boolean {
    const nature = natureDe(erreur);
    return nature !== "arreter" && (nature.attenteMs ?? 0) > delaiMs;
  }

  /**
   * Effacer la pièce vide d'un élément abandonné (H-20). Une panne passagère
   * (réseau, 5xx) se reprend au rythme de la file, `ESSAIS_D_EFFACEMENT` fois
   * au plus (recette H-23 : un 502 juste après le refus laissait la pièce vide,
   * sans message ni reprise) ; un refus de la base, non. Reprises épuisées,
   * l'erreur remonte : l'appelant le dit. Le compte a changé entre deux essais :
   * on s'arrête aussi, la file de cette personne reprendra.
   */
  async function effacerLaPieceVide(e: ElementDeFile, pieceId: string): Promise<void> {
    for (let essai = 1; ; essai += 1) {
      try {
        await deps.ports.effacerLaPieceVide(pieceId);
        return;
      } catch (erreur) {
        const delai = delaiAvantEssai(essai);
        if (!passagere(erreur) || essai >= ESSAIS_D_EFFACEMENT) throw erreur;
        if (demandeDAttendre(erreur, delai)) throw erreur;
        await patienter(delai);
        if (!duCompte(e)) throw erreur;
      }
    }
  }

  async function appliquer(e: ElementDeFile, evt: Evenement): Promise<ElementDeFile> {
    const suivant = transition(e, evt, maintenant());
    if (abandonnees.has(`${e.cle}@${e.creeLe}`)) {
      // Abandonné pendant son enregistrement : la pièce qui vient de naître
      // n'aura jamais d'octets. Elle ne reste pas vide sur le serveur (H-20) —
      // sauf si un nouveau dépôt sous la même clé (un reçu regénéré) l'attend :
      // le serveur la lui rendra.
      if (suivant.pieceId && !e.pieceId) {
        const reprise = (await deps.depot.lister()).some((x) => x.cle === e.cle);
        // Personne n'attend ici de réponse : reprises épuisées, la pièce reste,
        // et la passe continue pour les autres.
        if (!reprise) await effacerLaPieceVide(e, suivant.pieceId).catch(() => undefined);
      }
      return suivant;
    }
    if (suivant.trace) {
      if (suivant.pieceId && !e.pieceId) deps.parcours?.retenir([suivant.pieceId], suivant.trace);
      if (suivant.horsLigneLe && !e.horsLigneLe) signalerLaCapture(suivant);
      if (
        (suivant.etat === "lecture_demandee" || suivant.etat === "echec_definitif") &&
        suivant.etat !== e.etat
      ) {
        signalerLaSynchronisation(suivant);
      }
    }
    if (suivant.etat === "lecture_demandee") {
      await deps.depot.supprimer(e.cle);
      await publier(suivant);
      if (e.etat !== "lecture_demandee") deps.surPieceArrivee?.();
    } else {
      await deps.depot.ecrire(suivant);
      await publier();
    }
    return suivant;
  }

  function natureDe(erreur: unknown): Extract<Evenement, { type: "echec" }> | "arreter" {
    if (erreur instanceof ErreurReseau) {
      return { type: "echec", nature: "reseau", message: erreur.message };
    }
    if (erreur instanceof ErreurVersion) return "arreter";
    if (erreur instanceof ErreurApi) {
      // 401 : la session est à refaire, pas l'envoi. Le transport a déjà signalé.
      if (erreur.statut === 401) return "arreter";
      if (estPassagere(erreur)) {
        const attenteMs = erreur.attenteSecondes ? erreur.attenteSecondes * 1000 : undefined;
        return { type: "echec", nature: "serveur", message: erreur.message, attenteMs };
      }
      return { type: "echec", nature: "refus", message: erreur.message };
    }
    return { type: "echec", nature: "serveur", message: String(erreur) };
  }

  /** Un pas pour un élément. Rend `true` si la passe peut continuer. */
  async function avancer(e: ElementDeFile): Promise<boolean> {
    if (estAbandonne(e)) return reprendreLEffacement(e);
    try {
      if (e.etat === "a_envoyer") {
        const pieceId = await deps.ports.enregistrer(e);
        await appliquer(e, { type: "enregistree", pieceId });
        return true;
      }
      if (e.etat === "enregistree") {
        const octets = await deps.depot.octets(e.cle);
        if (!octets) {
          // Les octets ont disparu sous nos pieds : l'élément ne peut plus partir.
          await appliquer(e, { type: "echec", nature: "refus", message: "file.octets_perdus" });
          return true;
        }
        // La lecture des octets a pris du temps : ce n'est peut-être plus la même personne.
        if (!duCompte(e)) return true;
        try {
          await deps.ports.deposerOctets(
            e.pieceId!,
            octets,
            e.contentType,
            suiviDuPas(e, "octets"),
          );
        } catch (erreur) {
          /*
           * 410 : la photo a été reprise ailleurs pendant que ses octets
           * attendaient le réseau. L'API n'en veut plus — la pièce est une
           * version précédente, gelée — et sa lecture serait refusée. L'élément
           * part, sans demander de lecture : rien ne reste en échec pour rien.
           */
          if (erreur instanceof ErreurApi && erreur.statut === 410) {
            await appliquer(await appliquer(e, { type: "deposee" }), { type: "lecture_demandee" });
            return true;
          }
          /*
           * 409 : la pièce est déjà scellée — ses octets sont déjà chez
           * l'API. C'est le cas d'un dépôt rejoué (même clé, réponse perdue)
           * ou d'un reçu regénéré pour les mêmes règlements : le contenu qui
           * fait foi est celui déjà scellé, et l'élément est arrivé.
           */
          if (!(erreur instanceof ErreurApi && erreur.statut === 409)) throw erreur;
        }
        await appliquer(e, { type: "deposee" });
        return true;
      }
      if (e.etat === "deposee") {
        /*
         * ============================ ON NE RELIT PAS CE QU'ON VIENT D'ÉCRIRE
         *
         * 13 octobre 2026. Le dirigeant : « le reçu ne se génère pas ». Il se
         * générait. Trois reçus sont en base, rendus, déposés, lus — et c'est
         * la LECTURE qui les a défigurés : envoyés au modèle comme n'importe
         * quelle photo, ils en sont revenus classés « facture de vente ».
         *
         * Un reçu compté comme une vente double le chiffre d'affaires. Et il
         * revenait de surcroît dans la liste comme un document à classer, ce
         * qui expliquait ces « Émetteur non trouvé » que personne ne
         * comprenait.
         *
         * Malica sait ce qu'elle vient de fabriquer. Le relire coûte un appel
         * de modèle pour en apprendre moins que ce qu'on savait déjà.
         */
        /*
         * ============== ET ON NE DEMANDE PAS CE QU'ON SAIT REFUSÉ
         *
         * 18 octobre 2026. Trente pièces photographiées, zéro lue. Toute
         * pièce née de l'obturateur naît `personnel` (c'est la décision du
         * 7 octobre, et elle est juste : rien ne part avant d'être connu), et
         * `public.lecture_autorisee` refuse toute pièce `personnel` — B6,
         * l'espace privé l'est aussi du patron.
         *
         * La file demandait quand même, et récoltait trente refus au journal
         * d'audit. La destination se dit maintenant sur l'écran de capture,
         * et c'est de là que part la lecture ; ici, on se tait.
         *
         * La pièce est déposée, scellée, intacte : seule la LECTURE ne part
         * pas. La capture ne s'arrête jamais.
         */
        if (seLit(e)) {
          await deps.ports.demanderLaLecture(e.pieceId!, suiviDuPas(e, "lecture"));
        }
        await appliquer(e, { type: "lecture_demandee" });
        return true;
      }
      return true;
    } catch (erreur) {
      const evt = natureDe(erreur);
      if (evt === "arreter") return false;
      await appliquer(e, evt);
      // Un refus n'empêche pas les suivants de partir ; un réseau absent, si.
      return evt.nature === "refus";
    }
  }

  /**
   * Un élément abandonné dont la pièce vide n'est pas encore effacée (H-24) :
   * un essai, à son heure. Effacée, l'élément s'en va ; une panne passagère le
   * recule ; un refus de la base ne se reprend pas — l'élément s'en va, la
   * pièce reste. Rend `true` si la passe peut continuer.
   */
  async function reprendreLEffacement(e: ElementDeFile): Promise<boolean> {
    try {
      if (e.pieceId) await deps.ports.effacerLaPieceVide(e.pieceId);
      await retirer(e);
      return true;
    } catch (erreur) {
      const evt = natureDe(erreur);
      if (evt === "arreter") return false;
      if (!passagere(erreur)) {
        await retirer(e);
        return true;
      }
      await deps.depot.ecrire(transition(e, evt, maintenant()));
      await publier();
      return false;
    }
  }

  /**
   * Ce que l'appareil a fini d'envoyer, l'application fermée : la pièce est
   * chez l'API, entière. L'élément se retire comme après un envoi d'ici.
   */
  async function rangerCeQuiEstArrive(): Promise<void> {
    for (const e of await elementsTries()) {
      if (e.etat !== "lecture_demandee" || estAbandonne(e)) continue;
      if (e.trace && e.pieceId) deps.parcours?.retenir([e.pieceId], e.trace);
      signalerLaSynchronisation(e);
      await deps.depot.supprimer(e.cle);
      await publier(e);
      deps.surPieceArrivee?.();
    }
  }

  async function unePasse(): Promise<void> {
    await rangerCeQuiEstArrive();
    if (!deps.enLigne()) return;
    for (;;) {
      const candidats = (await elementsTries()).filter(aDeclencher);
      const e = candidats[0];
      if (!e) return;
      // Un élément avance jusqu'à partir ou échouer ; on relit toujours l'état
      // persisté, jamais une copie, pour que « tuée entre deux pas » et
      // « vidée d'un trait » suivent le même chemin.
      let courant: ElementDeFile | undefined = e;
      while (courant && aDeclencher(courant)) {
        const continuer = await avancer(courant);
        if (!continuer) return;
        courant = (await deps.depot.lister()).find((x) => x.cle === e.cle);
      }
    }
  }

  /** L'élément visé par un geste, s'il est au compte ouvert. */
  async function trouver(cle: string): Promise<ElementDeFile | undefined> {
    return (await elementsTries()).find((x) => x.cle === cle);
  }

  /** La personne relance l'élément : il est à elle, s'il n'était à personne. */
  async function relancer(cle: string, evt: Evenement): Promise<void> {
    const trouve = await seul(async () => {
      const e = await trouver(cle);
      if (e) await appliquer({ ...e, compteId: e.compteId ?? deps.compte() }, evt);
      return e;
    });
    if (trouve) void vider();
  }

  function vider(): Promise<void> {
    if (!passe) {
      passe = seul(unePasse).finally(() => {
        passe = null;
      });
    }
    return passe;
  }

  return {
    async deposer(entree, octets) {
      const elements = await elementsTries();
      const taille = await deps.depot.tailleTotale();
      if (elements.length >= PLAFOND_ELEMENTS || taille + octets.size > PLAFOND_OCTETS) {
        throw new FilePleine();
      }
      const trace = nouvelleTrace();
      const neuf = nouvelElement(
        { ...entree, compteId: deps.compte(), taille: octets.size, trace },
        maintenant(),
      );
      // Rangé hors ligne : il attend le réseau dès sa naissance, et on le dit.
      const element = deps.enLigne()
        ? neuf
        : { ...neuf, horsLigneLe: new Date(maintenant()).toISOString() };
      await deps.depot.ecrire(element, octets);
      deps.parcours?.retenir([element.cle], trace);
      signalerLaCapture(element);
      await publier();
      void vider();
      return element.cle;
    },

    vider,

    attendre(cle, delaiMs, jusqua = "enregistree") {
      return new Promise((resoudre) => {
        let fini = false;
        let vu: ElementDeFile | null = null;
        const arrive = (e: ElementDeFile) =>
          jusqua === "deposee"
            ? e.etat === "deposee" || e.etat === "lecture_demandee"
            : e.pieceId !== null;
        const conclure = (e: ElementDeFile | null) => {
          if (fini) return;
          fini = true;
          clearTimeout(minuteur);
          desabonner();
          resoudre(e);
        };
        const examiner = (elements: ElementDeFile[]) => {
          const e = elements.find((x) => x.cle === cle);
          // Purgé : la pièce est partie, octets compris — c'est arrivé.
          if (!e) conclure(jusqua === "deposee" && vu ? { ...vu, etat: "deposee" } : vu);
          else if (arrive(e) || e.etat === "echec_definitif") conclure(e);
          else vu = e;
        };
        const desabonner = (() => {
          abonnes.add(examiner);
          return () => abonnes.delete(examiner);
        })();
        const minuteur = setTimeout(() => {
          void elementsTries().then((elements) =>
            conclure(elements.find((x) => x.cle === cle) ?? null),
          );
        }, delaiMs);
        void elementsTries().then(examiner);
      });
    },

    reessayer: (cle) => relancer(cle, { type: "reessayer" }),

    recibler: (cle, remplace) => relancer(cle, { type: "recibler", remplace }),

    abandonner: (cle) =>
      seul(async () => {
        // L'élément abandonné, pas sa clé : un nouveau dépôt sous la même clé
        // (un reçu regénéré pour les mêmes règlements) repart normalement.
        const e = await trouver(cle);
        if (!e) return null;
        abandonnees.add(`${cle}@${e.creeLe}`);
        /*
         * Recette H-20 : refusée au dépôt de ses octets (trop lourde, mauvais
         * type), la pièce existait déjà sur le serveur, vide — comptée, et sa
         * vignette en 404. L'abandon l'efface. Une pièce dont les octets sont
         * partis (un refus de la lecture) reste : elle est entière.
         */
        if (!e.pieceId || e.octetsDeposes !== false) {
          await deps.depot.supprimer(cle);
          await publier();
          return null;
        }
        /*
         * Recette H-24 : l'élément était retiré AVANT l'effacement. Pendant les
         * reprises, et pour de bon après leur échec, sa pièce vide revenait dans
         * le lot (« Suivant (1) ») et dans « À lire », sans plus aucun geste pour
         * la retirer. Il reste donc dans la file, marqué, jusqu'à l'effacement.
         */
        const marque = transition(e, { type: "abandonner" }, maintenant());
        await deps.depot.ecrire(marque);
        await publier();
        effacementsEnCours.add(cle);
        try {
          await effacerLaPieceVide(e, e.pieceId);
        } catch (erreur) {
          const evt = natureDe(erreur);
          // Un refus de la base ne se reprend pas : l'élément s'en va, la pièce reste.
          if (evt !== "arreter" && !passagere(erreur)) {
            await retirer(marque);
            throw erreur;
          }
          // La panne dure (ou la session est à refaire) : la file reprendra
          // l'effacement seule, à la suite des essais du geste.
          if (evt !== "arreter") {
            const essais = { ...marque, tentatives: ESSAIS_D_EFFACEMENT - 1 };
            await deps.depot.ecrire(transition(essais, evt, maintenant()));
            await publier();
          }
          throw new EffacementReporte(e.pieceId, erreur);
        } finally {
          effacementsEnCours.delete(cle);
        }
        await retirer(marque);
        return e.pieceId;
      }),

    elements: elementsTries,

    surChangement(cb) {
      abonnes.add(cb);
      return () => {
        abonnes.delete(cb);
      };
    },
  };
}
