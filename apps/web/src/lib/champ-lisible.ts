/**
 * Nommer en clair ce que la lecture a produit.
 *
 * ============================================================== POURQUOI
 *
 * Une citation porte un CHEMIN dans l'extraction — « articles[3].designation »,
 * « totals.base_ht » —, un signalement porte un CODE, une entrée d'audit
 * porte une ACTION. Ce sont des noms de machine ; l'écran du cabinet les
 * affichait tels quels. Aucun texte technique n'atteint une personne : ce
 * module traduit chacun, et sait retrouver la valeur derrière un chemin.
 *
 * Pur, sans React : la traduction reçoit `t` en paramètre.
 */
import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import { REFERENCE_DE_L_IDENTIFIANT_ETRANGER } from "@malica/socle/identifiant-etranger";

import type { MessageKey } from "@/i18n";

import { phraseDeLaDemande } from "./demande-sur-piece";
import { montant } from "./lisible";

type T = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** Le libellé d'une feuille de chemin, hors indice. */
const FEUILLES: Record<string, MessageKey> = {
  issuer: "pme.extract.issuer",
  document_date: "pme.extract.date",
  document_kind: "cab.champ.sens",
  pages: "cab.champ.pages",
  currency: "cab.champ.devise",
  base_ht: "pme.extract.base",
  vat_amount: "pme.extract.vat",
  vat: "pme.extract.vat",
  ttc: "pme.extract.ttc",
  designation: "pme.extract.designation",
  quantity: "pme.extract.qty",
  unit_price_ht: "pme.extract.pu_ht",
  unit_price_ttc: "pme.extract.pu_ttc",
  total_ht: "cab.champ.total_ht",
  tax_code: "cab.champ.tax_code",
  matricule_fiscal: "cab.champ.matricule",
  matricule_fiscal_client: "pme.extract.matricule.client",
  [REFERENCE_DE_L_IDENTIFIANT_ETRANGER]: "pme.extract.identifiantEtranger",
  numero: "cab.champ.numero",
  amount: "pme.extract.charges",
  label: "pme.extract.designation",
  code: "cab.champ.tax_code",
};

/** Le préfixe d'un chemin indexé : « Article 4 », « Ligne TVA 1 », « Droit 1 ». */
const FAMILLES: Record<string, MessageKey> = {
  articles: "cab.champ.article",
  lines: "cab.champ.ligne",
  other_charges: "cab.champ.droit",
};

/**
 * « articles[3].designation » → « Article 4 · Désignation ».
 * Un chemin inconnu rend sa dernière feuille, jamais le chemin brut.
 */
export function libelleDuChamp(chemin: string, t: T): string {
  const morceaux = chemin.split(".");
  // La clé d'une référence inconnue d'ici vient de la lecture, pas du dictionnaire : un numéro.
  if (morceaux.length === 2 && morceaux[0] === "references" && !FEUILLES[morceaux[1]!])
    return t("cab.champ.numero");
  const parties: string[] = [];
  for (const m of morceaux) {
    const indexe = /^([a-z_]+)\[(\d+)\]$/.exec(m);
    if (indexe) {
      const famille = FAMILLES[indexe[1]!];
      const n = Number(indexe[2]) + 1;
      parties.push(famille ? t(famille, { n }) : `${indexe[1]} ${n}`);
      continue;
    }
    if (m === "totals" || m === "references") continue;
    const feuille = FEUILLES[m];
    parties.push(feuille ? t(feuille) : m.replaceAll("_", " "));
  }
  return parties.join(" · ");
}

/** La valeur derrière un chemin, dans le payload de l'extraction. Texte, ou rien. */
export function valeurDuChamp(payload: unknown, chemin: string): string | null {
  let courant: unknown = payload;
  for (const m of chemin.split(".")) {
    if (courant === null || typeof courant !== "object") return null;
    const indexe = /^([a-z_]+)\[(\d+)\]$/.exec(m);
    if (indexe) {
      const liste = (courant as Record<string, unknown>)[indexe[1]!];
      courant = Array.isArray(liste) ? liste[Number(indexe[2])] : undefined;
    } else {
      courant = (courant as Record<string, unknown>)[m];
    }
  }
  if (courant === null || courant === undefined) return null;
  if (typeof courant === "string" || typeof courant === "number") return String(courant);
  return null;
}

/** Le nombre d'articles que la lecture porte (`payload.articles`), zéro sans lecture. */
export function articlesDeLaLecture(payload: unknown): number {
  if (payload === null || typeof payload !== "object") return 0;
  const articles = (payload as Record<string, unknown>)["articles"];
  return Array.isArray(articles) ? articles.length : 0;
}

/** Les feuilles qui portent un montant : elles se lisent avec les séparateurs de la langue. */
const MONTANTS = new Set([
  "base_ht",
  "vat_amount",
  "vat",
  "ttc",
  "unit_price_ht",
  "unit_price_ttc",
  "total_ht",
  "amount",
]);

/**
 * La valeur d'un champ, mise en forme pour la personne : un montant avec
 * les séparateurs de sa langue, une date au format de sa langue, le reste
 * tel quel. Une valeur qui ne se lit pas comme un nombre reste un texte.
 */
export function valeurLisible(chemin: string, valeur: string, locale: string): string {
  const feuille = chemin.split(".").pop() ?? chemin;
  if (MONTANTS.has(feuille) && /^-?\d+(\.\d+)?$/.test(valeur)) {
    return montant(valeur, locale);
  }
  if (feuille === "document_date" && /^\d{4}-\d{2}-\d{2}$/.test(valeur)) {
    return new Intl.DateTimeFormat(langueDesNombres(locale), {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${valeur}T00:00:00Z`));
  }
  return valeur;
}

/**
 * Pourquoi Malica n'a pas lu cette pièce, en clair.
 *
 * ================================================================== POURQUOI
 *
 * La base inscrit un CODE dans `capture.pieces.lecture_refusee` — jamais une
 * phrase. Affiché tel quel, `plafond_atteint` est un identifiant machine : le
 * défaut « ISSUER » sous un autre nom, et R4 l'interdit.
 *
 * ============================================== LE CAS CONSTRUIT, ET SON REPLI
 *
 * `lecture_autorisee` compose `'licence_' || v_conso.statut` : le code n'est
 * donc PAS une énumération fermée. `licence_suspendue` a sa phrase ; tout autre
 * statut tombe sur `pme.refus.licence.autre`, qui dit ce qui est vrai — la
 * licence n'ouvre pas la lecture — sans nommer un statut qu'on ne connaît pas.
 *
 * Un code hors de ces deux familles rend `pme.refus.autre` : « je ne l'ai pas
 * lue, et je ne sais pas pourquoi » est une information. Le code brut n'en est
 * pas une.
 */
const MOTIFS_DE_REFUS: Record<string, MessageKey> = {
  plafond_atteint: "pme.refus.plafond_atteint",
  piece_personnelle: "pme.refus.piece_personnelle",
  piece_accompagnante: "pme.refus.piece_accompagnante",
  piece_en_double: "pme.refus.piece_en_double",
  licence_suspendue: "pme.refus.licence_suspendue",
  organisation_sans_licence: "pme.refus.organisation_sans_licence",
  piece_deja_lue: "pme.refus.piece_deja_lue",
  piece_remplacee: "pme.refus.piece_remplacee",
  relectures_du_jour: "pme.refus.relectures_du_jour",
};

export function libelleDuRefus(motif: string, t: T): string {
  const connu = MOTIFS_DE_REFUS[motif];
  if (connu) return t(connu);
  if (motif.startsWith("licence_")) return t("pme.refus.licence.autre");
  return t("pme.refus.autre");
}

/**
 * Ce code EST-IL un motif de refus de lecture ?
 *
 * ================================================================== POURQUOI
 *
 * `libelleDuRefus` a un repli attrape-tout — « je ne l'ai pas lue, et je ne
 * sais pas pourquoi ». C'est la bonne phrase pour un motif inconnu de la
 * base, et la pire pour une panne de réseau : l'écran de la pièce reçoit les
 * deux par le même `catch`, et traduire sans discerner aurait repeint toute
 * panne en refus poli.
 *
 * Un appelant qui ne sait pas de quelle famille est son code demande donc
 * d'abord. Ceux qui lisent `lectureRefusee` — la base l'a inscrit, c'est un
 * motif par construction — appellent directement.
 */
export function motifDeRefusConnu(code: string): boolean {
  return code in MOTIFS_DE_REFUS || code.startsWith("licence_");
}

/**
 * Pourquoi cette pièce n'est pas lue : le motif inscrit, sinon celui que sa
 * visibilité implique, sinon rien.
 *
 * ================================================================== POURQUOI
 *
 * 18 octobre 2026, mesuré sur le dossier d'atelier : trente pièces privées
 * affichaient « En attente de lecture ». Elles n'attendaient rien — une pièce
 * `personnel` n'est jamais lue (B6) — mais aucun refus n'avait été inscrit
 * pour elles : l'inscription est récente, et le journal d'audit ne contient
 * rien pour les pièces d'avant.
 *
 * La tentation était d'écrire ces trente refus par une migration. C'eût été
 * inscrire un fait daté d'aujourd'hui pour un refus qui n'a jamais eu lieu, et
 * R7 interdit de réécrire un fait. Cet état se DÉRIVE donc de ce qu'on sait
 * déjà : la visibilité de la pièce.
 *
 * ============================================================= L'ORDRE COMPTE
 *
 * Dans l'espace privé, un refus inscrit gagne : si la base a dit « plafond
 * atteint », c'est le plafond qui a tranché en dernier, et c'est lui qu'il
 * faut dire.
 *
 * Hors de l'espace privé, un refus `piece_personnelle` est PÉRIMÉ et se tait.
 * Relevé à l'écran le 18 octobre 2026 : une pièce qu'on vient de faire entrer
 * dans la société affichait encore « je ne la lis pas tant que vous ne la
 * transmettez pas », parce que le journal gardait le refus d'avant. Le fait
 * inscrit reste vrai — il a bien eu lieu, et on ne le réécrit pas (R7) —
 * mais il ne décrit plus l'état de la pièce, et c'est l'état qu'on affiche.
 *
 * Les autres motifs, eux, restent : un plafond ou une licence suspendue ne
 * se lèvent pas en déplaçant la pièce.
 */
export function motifDeLEtat(
  refus: { motif: string } | null | undefined,
  vis: string,
): string | null {
  if (vis === "personnel") return refus?.motif ?? "piece_personnelle";
  if (refus && refus.motif !== "piece_personnelle") return refus.motif;
  return null;
}

/**
 * Le plafond, et lui seul, porte le marigold — c'est la règle du langage
 * visuel, et elle se décide ici plutôt que dans chaque écran qui l'affiche.
 */
export function refusDuPlafond(motif: string): boolean {
  return motif === "plafond_atteint";
}

/**
 * Le ton d'un motif de non-lecture (11 décembre 2026). Une pièce gardée en
 * privé n'est pas en erreur : elle est là où la personne l'a mise, et le
 * vermillon (réservé à l'erreur) la faisait passer pour un échec. Elle prend
 * donc un ton neutre ; le plafond garde le marigold, tout autre refus le
 * vermillon.
 */
export function tonDuRefus(motif: string): "plafond" | "prive" | "refus" {
  if (refusDuPlafond(motif)) return "plafond";
  return motif === "piece_personnelle" ? "prive" : "refus";
}

/**
 * Les signalements qui ne regardent que la tour d'ALGORIA, pas le cabinet. `LU_PAR_IA` dit
 * qu'un modèle de vision a lu une zone que l'OCR n'a pas su lire : la trace reste sur
 * l'extraction et au journal des agents, mais le cabinet n'a pas à la voir. Ce qui compte pour
 * lui est l'état du champ, « à vérifier » tant que rien ne le prouve (9 décembre 2026).
 * `DEVISE_PAR_DEFAUT` et `DEVISE_INCOHERENTE` non plus : la carte « Devise de la pièce » la fait
 * confirmer quand il le faut, et une devise dite par une personne ne se conteste plus.
 */
const SIGNALEMENTS_DE_LA_TOUR: ReadonlySet<string> = new Set([
  "LU_PAR_IA",
  "DEVISE_PAR_DEFAUT",
  "DEVISE_INCOHERENTE",
]);

/** Un signalement que l'écran du cabinet montre. */
export function signalementDuCabinet(code: string): boolean {
  return !SIGNALEMENTS_DE_LA_TOUR.has(code);
}

/** Ce qu'un code de signalement veut dire. */
export function libelleDuCode(code: string, t: T): string {
  /*
   * ====================================== QUATRE CODES SUR UNE DOUZAINE ÉMISE
   *
   * 11 octobre 2026 : l'écran du cabinet montrait neuf lignes dont sept
   * disaient exactement « Signalement de lecture. ». Cette table ne
   * connaissait que quatre codes, et le repli JETAIT le code — donc la seule
   * information qui restait.
   *
   * Un panneau qui répète sept fois la même phrase vide apprend à ne plus le
   * lire. Les codes réellement émis par la chaîne y sont maintenant tous.
   */
  const CODES: Record<string, MessageKey> = {
    "direction.incertaine": "cab.code.direction",
    tronque: "cab.code.tronque",
    lecture_tronquee: "cab.code.pagesNonLues",
    TOTAL_CONTREDIT: "cab.code.totalContredit",
    LETTRES_CONTREDITES: "cab.code.lettresContredites",
    LIGNES_EN_ECART: "cab.code.lignesEnEcart",
    LIGNES_NON_LUES: "cab.code.lignesNonLues",
    "moteur.non_execute": "cab.code.nonControlee",
    MONTANT_NON_REPRIS: "cab.code.montantNonRepris",
    SEPARATEUR_AMBIGU: "cab.code.separateur",
    DECIDE_PAR_ARITHMETIQUE: "cab.code.arithmetique",
    DERIVED_BY_SOCLE: "cab.code.derive",
    MISSING_CITATION: "cab.code.sansCitation",
    TOKEN_NOT_FOUND: "cab.code.jetonIntrouvable",
    VALUE_NOT_A_NUMBER: "cab.code.pasUnNombre",
    DATE_UNREADABLE: "cab.code.dateIllisible",
    SENS_A_CONFIRMER: "cab.code.sensAConfirmer",
    DEVISE_INCOHERENTE: "cab.code.devise",
    /*
     * Ces deux-là protègent une comptabilite, et c'est pour cela qu'elles ne
     * peuvent pas tomber sur « Signalement de lecture. ».
     *
     * `MONTANT_PEUT_ETRE_AMPUTE` : le montant imprime est colle a son voisin
     * sur la piece, donc la lecture peut en avoir perdu un morceau. La chaine
     * rend `null` PLUTOT qu'un nombre ampute — 650,000 pour 5 650,000 le
     * 18 octobre — parce qu'une valeur fausse qui boucle est pire qu'une
     * valeur absente. La phrase doit dire ce choix, sinon l'absence passe
     * pour une panne.
     *
     * `ARITHMETIQUE_INCOHERENTE` : la piece elle-meme ne boucle pas. Pose le
     * 5 octobre, apres un loyer dont tous les montants etaient nets et faux.
     * Ce n'est PAS `DECIDE_PAR_ARITHMETIQUE`, qui dit l'inverse — que
     * l'arithmetique a tranche. Deux codes opposes derriere une meme phrase
     * auraient appris a se mefier des deux.
     */
    MONTANT_PEUT_ETRE_AMPUTE: "cab.code.ampute",
    // Même famille : un montant refusé parce qu'il est absurde (une TVA plus
    // grande que sa base), pas parce qu'il manque.
    MONTANT_INVRAISEMBLABLE: "cab.code.invraisemblable",
    ARITHMETIQUE_INCOHERENTE: "cab.code.incoherent",
    /*
     * `DESIGNATION_AMBIGUE` ne dit pas qu'une lecture a echoue : elle dit que
     * le lecteur specialise a REFUSE de choisir entre deux candidats. La
     * phrase doit porter ce refus, sinon il passe pour une panne -- et c'est
     * le seul drapeau qui annonce qu'un format a peut-etre change.
     */
    DESIGNATION_AMBIGUE: "cab.code.designationAmbigue",
  };
  return t(CODES[code] ?? "cab.code.autre");
}

/**
 * Le nom d'un CONTRÔLE du jugement (`apps/api/src/scan/controles.ts`), dans
 * la langue de l'écran.
 *
 * Le panneau des contrôles du cabinet passait ces codes à `libelleDuCode`,
 * qui ne connaît que les drapeaux de la lecture : chaque contrôle s'y
 * intitulait « Signalement de lecture. » — la réserve « immobilisation à
 * trancher » (31 octobre 2026) comprise, qui doit dire la question qu'elle
 * pose. Un code inconnu garde le repli des drapeaux plutôt que d'être tu.
 */
export function libelleDuControle(code: string, t: T): string {
  const CONTROLES: Record<string, MessageKey> = {
    coherence_arithmetique: "cab.controle.coherence_arithmetique",
    mentions_obligatoires: "cab.controle.mentions_obligatoires",
    nature_piece: "cab.controle.nature_piece",
    destinataire: "cab.controle.destinataire",
    sens_de_la_piece: "cab.controle.sens_de_la_piece",
    doublon: "cab.controle.doublon",
    coherence_dates: "cab.controle.coherence_dates",
    confiance_lecture: "cab.controle.confiance_lecture",
    cours_de_change: "cab.controle.cours_de_change",
    immobilisation_a_trancher: "cab.controle.immobilisation_a_trancher",
    immobilisation_faible_valeur: "cab.controle.immobilisation_faible_valeur",
    tva_exclue_a_trancher: "cab.controle.tva_exclue_a_trancher",
  };
  const cle = CONTROLES[code];
  return cle ? t(cle) : libelleDuCode(code, t);
}

type Payload = Readonly<Record<string, unknown>>;

/**
 * Ce qu'un événement dit de plus que son genre, quand son payload le porte.
 *
 * Relevé sur staging le 29 octobre 2026 : le journal de la pièce lisait « La
 * visibilité d'une pièce a changé. » et « Le client a précisé le sens d'une
 * pièce. » — ce dernier pour un type que le CABINET venait d'établir. Le
 * payload disait déjà où la pièce allait et qui avait précisé quoi ; aucune
 * phrase ne le lisait. Un payload ancien, sans ces clés, garde la phrase du
 * genre : on ne devine rien.
 */
function libelleDuPayload(action: string, payload: Payload): MessageKey | null {
  if (action === "piece.vis_changed") {
    const vers = payload["to"];
    if (vers === "partage") return "cab.journal.piece.vers_cabinet";
    if (vers === "personnel") return "cab.journal.piece.vers_mon_espace";
    if (vers === "entite") {
      if (payload["from"] === "partage" && payload["par_accord"] === true) {
        return "cab.journal.piece.rendue";
      }
      // Depuis l'espace personnel, c'est le choix « La société » du dépôt :
      // la pièce n'en « revient » pas, elle y est rangée (recette du 7 novembre 2026).
      return payload["from"] === "personnel"
        ? "cab.journal.piece.rangee_societe"
        : "cab.journal.piece.vers_societe";
    }
    return null;
  }
  if (action === "piece.precisee") {
    if (payload["par_le_cabinet"] === true) return "cab.journal.piece.type_etabli";
    if (payload["champ"] === "document_kind") return "cab.journal.piece.type_corrige";
    if (payload["champ"] === "document_date") return "cab.journal.piece.date_corrigee";
    if (payload["champ"] === "issuer") return "cab.journal.piece.nom_corrige";
    if (payload["champ"] === "client") return "cab.journal.piece.client_corrige";
    return null;
  }
  if (action === "piece.demande") return phraseDeLaDemande(payload);
  if (action === "piece.demande_tranchee" && typeof payload["accorde"] === "boolean") {
    return payload["accorde"]
      ? "cab.journal.piece.demande_accordee"
      : "cab.journal.piece.demande_refusee";
  }
  return null;
}

/** Ce qu'une action de la piste d'audit veut dire — avec son payload, quand il précise. */
export function libelleDeLAction(action: string, t: T, payload?: unknown): string {
  const precis =
    payload !== null && typeof payload === "object"
      ? libelleDuPayload(action, payload as Payload)
      : null;
  if (precis) return t(precis);
  const ACTIONS: Record<string, MessageKey> = {
    "piece.captured": "cab.notif.kind.piece.captured",
    // Recette du 7 novembre 2026 : ces deux faits s'affichaient « Événement du dossier. »
    "piece.recue": "cab.journal.piece.recue",
    "lecture.consommee": "cab.journal.lecture.consommee",
    "piece.read": "cab.notif.kind.piece.read",
    "piece.partagee": "cab.notif.kind.piece.partagee",
    "piece.validee": "cab.notif.kind.piece.validee",
    "piece.retournee": "cab.notif.kind.piece.retournee",
    "piece.precisee": "cab.notif.kind.piece.precisee",
    "piece.vis_changed": "cab.notif.kind.piece.vis_changed",
    "piece.articles_projected": "cab.notif.kind.piece.articles_projected",
    "piece.confirmation_demandee": "cab.notif.kind.piece.confirmation_demandee",
    "piece.reponse_client": "cab.notif.kind.piece.reponse_client",
    "piece.renvoyee": "cab.notif.kind.piece.renvoyee",
    "piece.remplacee": "cab.notif.kind.piece.remplacee",
    "piece.archivee": "cab.notif.kind.piece.archivee",
    "piece.gardee": "cab.notif.kind.piece.gardee",
    "piece.supprimee": "cab.notif.kind.piece.supprimee",
    "piece.demande_tranchee": "cab.notif.kind.piece.demande_tranchee",
    "piece.a_revalider": "cab.notif.kind.piece.a_revalider",
    "piece.corrigee_apres_transmission": "cab.notif.kind.piece.precisee",
    "echeance.faite": "cab.journal.echeance.faite",
    "echeance.rouverte": "cab.journal.echeance.rouverte",
    "document.depose": "cab.journal.document.depose",
    "piece.classee": "cab.journal.piece.classee",
    "piece.controlee": "cab.journal.piece.controlee",
    "conseil.retenu": "cab.journal.conseil.retenu",
    "conseil.repondu": "cab.journal.conseil.repondu",
    "conseil.approuve": "cab.journal.conseil.approuve",
    "conseil.corrige": "cab.journal.conseil.corrige",
    "conseil.ecarte": "cab.journal.conseil.ecarte",
    "cabinet.reglages": "cab.journal.cabinet.reglages",
    "engagement.accepte": "cab.journal.engagement.accepte",
    "engagement.refuse": "cab.journal.engagement.refuse",
    "membre.rejoint": "cab.journal.membre.rejoint",
    "membre.decline": "cab.journal.membre.decline",
    "membre.invitation_annulee": "cab.journal.membre.invitation_annulee",
    "cabinet.obligation_reglee": "cab.journal.cabinet.obligation_reglee",
    "cabinet.obligation_propre": "cab.journal.cabinet.obligation_propre",
    "honoraires.mandat_defini": "cab.journal.honoraires.mandat_defini",
    "honoraires.mandat_clos": "cab.journal.honoraires.mandat_clos",
    "honoraires.brouillon_cree": "cab.journal.honoraires.brouillon_cree",
    "honoraires.facture_emise": "cab.journal.honoraires.facture_emise",
    "honoraires.encaissement": "cab.journal.honoraires.encaissement",
    "honoraires.avoir": "cab.journal.honoraires.avoir",
    "honoraires.client_qualifie": "cab.journal.honoraires.client_qualifie",
    "honoraires.certificat_recu": "cab.journal.honoraires.certificat_recu",
    "honoraires.remboursement": "cab.journal.honoraires.remboursement",
    "cabinet.mise_en_route": "cab.journal.cabinet.mise_en_route",
    "pv.envoye": "cab.journal.pv.envoye",
    "engagement.propose": "cab.journal.engagement.propose",
    "membre.invite": "cab.journal.membre.invite",
    "organization.updated": "cab.journal.organization.updated",
    "extract.v1": "cab.audit.extract",
    "ecriture.proposed": "cab.notif.kind.ecriture.proposed",
    "ecriture.booked": "cab.notif.kind.ecriture.booked",
    "ecriture.validee": "cab.notif.kind.ecriture.validee",
    "ecriture.retournee": "cab.notif.kind.ecriture.retournee",
    "ecriture.forcee": "cab.journal.ecriture.forcee",
  };
  return t(ACTIONS[action] ?? "cab.audit.autre");
}

/**
 * Qui a agi, quand ce n'est pas une personne : le compte de service
 * (`identity.comptes_de_service`), dit par son nom, jamais par un uuid. Un
 * code que l'écran ne connaît pas encore se dit « un service », sans mentir.
 */
export function libelleDuService(code: string, t: T): string {
  const SERVICES: Record<string, MessageKey> = {
    relecteur_de_nuit: "cab.audit.service.relecteur_de_nuit",
  };
  return t(SERVICES[code] ?? "cab.audit.service.autre");
}
