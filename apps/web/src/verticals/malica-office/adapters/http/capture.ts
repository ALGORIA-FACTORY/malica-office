/**
 * La capture, servie par l'API — le seul dépôt qui ne peut pas être un mandataire.
 *
 * Les neuf autres passent par `creerDepotHttp` sans une ligne à écrire. Celui-ci
 * a deux raisons de faire exception, et une seule ne suffirait pas.
 *
 * Il porte des octets. `enregistrer` ouvre la ligne par `/rpc`, puis dépose le
 * fichier sur `/pieces/:id/contenu`. L'ordre est imposé par le chemin, qui
 * contient l'identifiant : il n'existe qu'une fois la ligne écrite. Si le dépôt
 * échoue, la ligne reste sans octets — et la visionneuse le dira franchement,
 * plutôt que d'afficher un document vide. L'ancien adaptateur avait le défaut
 * symétrique, plus pénible : un fichier sans ligne, invisible et impossible à
 * retrouver.
 *
 * La lecture, elle, n'est plus ici : elle fait parler un modèle, et c'est
 * l'affaire de Malica — voir `malica.ts`, à côté.
 */

import type {
  AmendePourEspeces,
  MotifDAnnulation,
  NoteDeLaPiece,
  RangementPrive,
  CaptureRepository,
  Citation,
  Extraction,
  LectureObservee,
  MontantsDuCabinet,
  NewPiece,
  NouvellePiece,
  Piece,
  PieceDossier,
  PieceStatus,
  PieceDeMonEspace,
  PieceLue,
  Token,
  PaiementDUnePiece,
  SoldeDUnePiece,
  PieceQuiAccompagne,
  RetourDuCabinet,
} from "@malica/socle/ports/repositories";
import type {
  ConfirmationDeLecture,
  CorrectionDeLecture,
  SuiviDeTrace,
  IdentifiantEtranger,
  MatriculesLus,
  TvaDuJugement,
} from "@malica/socle/ports/repositories";
import type { CircuitInterne, SuiviDEnvoi } from "@malica/socle/statut-d-envoi";
import type { VueDeLaLecture } from "@malica/socle/vue-de-la-lecture";
import { entetesDuSuivi, suiviDesArguments } from "@/lib/parcours/traces";
import { transport } from "@/lib/transport";
import {
  attenteDeLaReponse,
  ErreurApi,
  REFUS_PIECE_INTROUVABLE,
  traceDeLaReponse,
} from "@/lib/transport/erreurs";
import { appeler, type Requete } from "./rpc";

/** Le 404 des routes de pièce quand la pièce n'est pas (ou plus) visible — `apps/api/src/stockage.ts`. */
const PIECE_INTROUVABLE_DU_STOCKAGE = "pièce introuvable";

/** Le dépôt des octets d'une pièce, sans les octets : ils voyagent dans le corps. */
export function requeteDuDepot(
  pieceId: string,
  contentType: string,
  suivi?: SuiviDeTrace | null,
): Requete {
  return {
    chemin: `/pieces/${pieceId}/contenu`,
    entetes: {
      ...(contentType ? { "Content-Type": contentType } : {}),
      ...entetesDuSuivi(suivi ?? suiviDesArguments([pieceId])),
    },
  };
}

/**
 * Le même appel que le mandataire générique, typé.
 *
 * Une première version recopiait ici le corps de `appeler` — deux fabriques
 * pour un seul protocole, dont la seconde aurait dérivé au premier changement
 * d'en-tête. Elle est réutilisée telle quelle ; seul le type de retour est
 * précisé, ce que le mandataire ne peut pas faire.
 */
async function rpc<T>(
  depot: string,
  methode: string,
  args: unknown[],
  suivi?: SuiviDeTrace | null,
): Promise<T> {
  return (await appeler(depot, methode, args, suivi)) as T;
}

function versPiece(p: Record<string, unknown>): Piece {
  return {
    id: p["id"] as string,
    tenantId: p["tenantId"] as string,
    entityId: (p["entityId"] as string | null) ?? null,
    status: p["status"] as PieceStatus,
    source: p["source"] as "photo" | "pdf",
    vis: p["vis"] as "personnel" | "partage",
    storagePath: p["storagePath"] as string,
    createdAt: p["createdAt"] as string,
    documentKind: (p["documentKind"] as string | null) ?? null,
    documentKindStatut:
      (p["documentKindStatut"] as Piece["documentKindStatut"] | undefined) ?? "a_determiner",
    coteDeclare: (p["coteDeclare"] as Piece["coteDeclare"]) ?? null,
    // `null` = la question « cabinet ou espace privé » est encore ouverte.
    gardeeLe: (p["gardeeLe"] as string | null) ?? null,
    transmiseLe: (p["transmiseLe"] as string | null) ?? null,
    sourcePieceId: (p["sourcePieceId"] as string | null) ?? null,
    remplace: (p["remplace"] as string | null) ?? null,
    remplaceePar: (p["remplaceePar"] as string | null) ?? null,
    versionCourante: p["versionCourante"] as string,
  };
}

export function creerCaptureHttp(): CaptureRepository {
  return {
    // L'API rend déjà la forme du port : rien à transposer ici.
    async listAvecLecture(tenantId: string): Promise<PieceLue[]> {
      return rpc<PieceLue[]>("capture", "listAvecLecture", [tenantId]);
    },

    // La note d'une pièce : elle suit la pièce, se fige à la transmission.
    async noteDeLaPiece(pieceId: string) {
      return rpc<NoteDeLaPiece>("capture", "noteDeLaPiece", [pieceId]);
    },

    async ecrireLaNote(pieceId: string, texte: string) {
      return rpc<{ pieceId: string; texte: string | null; ecriteLe: string | null }>(
        "capture",
        "ecrireLaNote",
        [pieceId, texte],
      );
    },

    // Planche 10 : le rayon et le nom des papiers privés — à soi seul.
    async mesRangementsPrives(tenantId: string) {
      return rpc<RangementPrive[]>("capture", "mesRangementsPrives", [tenantId]);
    },

    async rangerPrive(pieceId: string, rayon: string, nom: string | null) {
      return rpc<RangementPrive>("capture", "rangerPrive", [pieceId, rayon, nom]);
    },

    async renommerRayon(tenantId: string, ancien: string, nouveau: string) {
      return rpc<{ renommes: number }>("capture", "renommerRayon", [tenantId, ancien, nouveau]);
    },

    async listAvecLectureDesSocietes(tenantIds: readonly string[]) {
      return rpc<Array<{ tenantId: string; pieces: PieceLue[] }>>(
        "capture",
        "listAvecLectureDesSocietes",
        [tenantIds],
      );
    },

    async monEspaceHorsSociete(): Promise<PieceDeMonEspace[]> {
      return rpc<PieceDeMonEspace[]>("capture", "monEspaceHorsSociete", []);
    },

    // Le paiement d'une pièce : l'API rend déjà la forme du port.
    async enregistrerPaiement(input: Parameters<CaptureRepository["enregistrerPaiement"]>[0]) {
      return rpc<string>("capture", "enregistrerPaiement", [input]);
    },

    async piecesIssuesDe(pieceId: string) {
      return (await rpc<Record<string, unknown>[]>("capture", "piecesIssuesDe", [pieceId])).map(
        versPiece,
      );
    },

    async piecesRattachees(pieceId: string) {
      return (await rpc<Record<string, unknown>[]>("capture", "piecesRattachees", [pieceId])).map(
        versPiece,
      );
    },

    async rattacher(pieceId: string, autreId: string) {
      return rpc<{ deja: boolean }>("capture", "rattacher", [pieceId, autreId]);
    },

    async detacher(pieceId: string, autreId: string, motif: string) {
      await rpc<void>("capture", "detacher", [pieceId, autreId, motif]);
    },

    async daterLaPiece(pieceId: string, date: string) {
      return rpc<{ periode: string | null }>("capture", "daterLaPiece", [pieceId, date]);
    },

    async rattacherJustificatif(paiementId: string, pieceId: string) {
      await rpc<void>("capture", "rattacherJustificatif", [paiementId, pieceId]);
    },

    async annulerPaiement(paiementId: string, motifId: string) {
      await rpc<void>("capture", "annulerPaiement", [paiementId, motifId]);
    },
    async corrigerPaiement(input: Parameters<CaptureRepository["corrigerPaiement"]>[0]) {
      return rpc<string>("capture", "corrigerPaiement", [input]);
    },
    async motifsDAnnulation(locale: string) {
      return rpc<MotifDAnnulation[]>("capture", "motifsDAnnulation", [locale]);
    },
    async soldeDUnePiece(pieceId: string) {
      return rpc<SoldeDUnePiece | null>("capture", "soldeDUnePiece", [pieceId]);
    },
    async amendePourEspeces(
      pieceId: string,
      moyenCode: string,
      jour: string,
      montantMineur: number,
      corrigeId: string | null = null,
    ) {
      return rpc<AmendePourEspeces | null>("capture", "amendePourEspeces", [
        pieceId,
        moyenCode,
        jour,
        montantMineur,
        corrigeId,
      ]);
    },

    async paiementsDUnePiece(pieceId: string) {
      return rpc<PaiementDUnePiece[]>("capture", "paiementsDUnePiece", [pieceId]);
    },
    // Une pièce qui accompagne : l'API rend déjà la forme du port.
    async lectureObservee(pieceId: string, locale: string) {
      return rpc<LectureObservee | null>("capture", "lectureObservee", [pieceId, locale]);
    },

    async vueDeLaLecture(pieceId: string, locale?: string, options?: { readonly revue?: boolean }) {
      return rpc<VueDeLaLecture | null>(
        "capture",
        "vueDeLaLecture",
        options
          ? [pieceId, locale ?? "fr", options]
          : locale === undefined
            ? [pieceId]
            : [pieceId, locale],
      );
    },
    async corrigerLaLecture(
      pieceId: string,
      corrections: readonly { champ: string; rang: number | null; valeur: string | null }[],
    ) {
      return rpc<{ corrigees: number }>("capture", "corrigerLaLecture", [pieceId, corrections]);
    },

    async retourDeLaPiece(pieceId: string, locale: string) {
      return rpc<RetourDuCabinet | null>("capture", "retourDeLaPiece", [pieceId, locale]);
    },
    async repondreAuCabinet(pieceId: string, texte: string) {
      await rpc<void>("capture", "repondreAuCabinet", [pieceId, texte]);
    },
    async renvoyer(pieceId: string) {
      return rpc<{ le: string }>("capture", "renvoyer", [pieceId]);
    },
    async pieceQuiAccompagne(pieceId: string, locale: string) {
      return rpc<PieceQuiAccompagne | null>("capture", "pieceQuiAccompagne", [pieceId, locale]);
    },
    async deplacerJustificatif(pieceId: string, paiementId: string) {
      await rpc<void>("capture", "deplacerJustificatif", [pieceId, paiementId]);
    },
    async remplacerJustificatif(ancienId: string, nouveauId: string) {
      return rpc<boolean>("capture", "remplacerJustificatif", [ancienId, nouveauId]);
    },
    async supprimerPieceQuiAccompagne(pieceId: string) {
      return rpc<boolean>("capture", "supprimerPieceQuiAccompagne", [pieceId]);
    },

    async enregistrer(piece: NouvellePiece, suivi?: SuiviDeTrace | null): Promise<string> {
      // Le type du fichier est écrit en base à l'enregistrement : c'est là
      // qu'on le connaît, et c'est de là qu'il sera relu.
      const { id } = await rpc<{ id: string; chemin: string }>(
        "capture",
        "enregistrer",
        [piece],
        suivi,
      );
      return id;
    },

    async deposerOctets(
      pieceId: string,
      octets: Blob,
      contentType: string,
      suivi?: SuiviDeTrace | null,
    ): Promise<void> {
      const { chemin, entetes } = requeteDuDepot(pieceId, contentType, suivi);
      const depot = await transport().appeler(chemin, {
        method: "POST",
        headers: entetes,
        body: octets,
      });
      if (!depot.ok) {
        const corps = (await depot.json().catch(() => null)) as { erreur?: string } | null;
        throw new ErreurApi(
          corps?.erreur ?? "dépôt du fichier impossible",
          depot.status,
          traceDeLaReponse(depot),
          attenteDeLaReponse(depot),
        );
      }
    },

    async etablirLaNote(pieceId: string, objet: string, langue: string): Promise<void> {
      const reponse = await transport().appeler(`/pieces/${pieceId}/note-justificative`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ objet, langue }),
      });
      if (!reponse.ok) {
        const corps = (await reponse.json().catch(() => null)) as { erreur?: string } | null;
        throw new ErreurApi(
          corps?.erreur ?? "refus.note_justificative.introuvable",
          reponse.status,
        );
      }
    },

    async register(input: NewPiece): Promise<string> {
      const id = await this.enregistrer({
        tenantId: input.tenantId,
        entityId: input.entityId,
        source: input.source,
        vis: input.vis,
        idempotencyKey: input.idempotencyKey,
        contentType: input.file.type || null,
      });
      try {
        await this.deposerOctets(id, input.file, input.file.type);
      } catch (erreur) {
        // Sans son fichier, la pièce resterait vide : elle s'en va, et l'échec se dit tel quel.
        await this.supprimer(id).catch(() => undefined);
        throw erreur;
      }
      return id;
    },

    async list(tenantId: string): Promise<Piece[]> {
      const brut = await rpc<Record<string, unknown>[]>("capture", "lister", [tenantId]);
      return brut.map(versPiece);
    },

    async dossier(pieceId: string): Promise<PieceDossier> {
      const brut = await rpc<{
        piece: Record<string, unknown>;
        extraction: Extraction | null;
        precisions?: Record<string, string>;
        corrections?: CorrectionDeLecture[];
        confirmations?: ConfirmationDeLecture[];
        prouves?: string[];
        decimalesDeLaPiece?: number | null;
        deviseDuReglement?: { code: string; decimales: number } | null;
        client?: string | null;
        baseProposee?: string | null;
        retenue?: { montant: string; totalTtc: string } | null;
        tvaDuJugement?: TvaDuJugement | null;
        archive?: { mandatClosLe: string } | null;
        lectureRefusee?: { motif: string; le: string } | null;
        suivi?: SuiviDEnvoi | null;
        circuit?: CircuitInterne | null;
        remiseLue?: { valeur: string; prouvee: boolean } | null;
        ttcImprime?: { valeur: string; prouvee: boolean } | null;
        matricules?: MatriculesLus;
        identifiantEtranger?: IdentifiantEtranger | null;
        montantsDuCabinet?: MontantsDuCabinet | null;
        ecritureIllisible?: boolean;
        citations: Citation[];
        tokens: Token[];
      }>("capture", "dossier", [pieceId]);

      // Les octets viennent par leur propre route, avec la session : une URL
      // nue ne conviendrait pas — les pièces ne sont pas publiques, et un
      // `<img src>` vers une autre origine n'emporte ni cookie ni jeton.
      let contenu: ArrayBuffer | null = null;
      const reponse = await transport().appeler(`/pieces/${pieceId}/contenu`);
      if (reponse.ok) contenu = await reponse.arrayBuffer();

      return {
        piece: versPiece(brut.piece),
        contenu,
        // La pièce vient d'être lue : un 404 ici ne parle que de ses octets (`stockage.ts`).
        fichierAbsent: reponse.status === 404,
        extraction: brut.extraction,
        precisions: brut.precisions ?? {},
        corrections: brut.corrections ?? [],
        confirmations: brut.confirmations ?? [],
        prouves: brut.prouves ?? [],
        decimalesDeLaPiece: brut.decimalesDeLaPiece ?? null,
        deviseDuReglement: brut.deviseDuReglement ?? null,
        client: brut.client ?? null,
        baseProposee: brut.baseProposee ?? null,
        // La retenue à la source tranchée et le TTC avant elle : sans elle, le pied de la
        // fiche disait le net à payer « TTC » (pilote, 23 novembre 2026).
        retenue: brut.retenue ?? null,
        // La TVA de chaque taux et leur total, prouvés par le jugement (12 décembre 2026).
        tvaDuJugement: brut.tvaDuJugement ?? null,
        archive: brut.archive ?? null,
        remiseLue: brut.remiseLue ?? null,
        ttcImprime: brut.ttcImprime ?? null,
        matricules: brut.matricules ?? { emetteur: null, client: null },
        identifiantEtranger: brut.identifiantEtranger ?? null,
        lectureRefusee: brut.lectureRefusee ?? null,
        suivi: brut.suivi ?? null,
        circuit: brut.circuit ?? null,
        montantsDuCabinet: brut.montantsDuCabinet ?? null,
        ecritureIllisible: brut.ecritureIllisible ?? false,
        citations: brut.citations,
        tokens: brut.tokens,
      };
    },

    async apercu(pieceId: string) {
      // La même route que la visionneuse, avec la session : les pièces ne
      // sont pas publiques, et une URL nue n'emporterait ni cookie ni jeton.
      const reponse = await transport().appeler(`/pieces/${pieceId}/contenu`);
      return reponse.ok ? await reponse.blob() : null;
    },

    async miniature(pieceId: string) {
      // 204 : le serveur n'en tire pas de ce contenu, par nature — `null`, la
      // feuille esquissée, et c'est définitif.
      // 404 (pas d'octets ENCORE), 429 et 5xx (fabrication en échec un instant) :
      // des erreurs, que l'aperçu sait réessayer — jamais un `null` qui se
      // garderait pour toujours.
      // Recette H-23 : le 404 d'une pièce qui n'existe plus (« pièce
      // introuvable », `apps/api/src/stockage.ts`) est définitif — il porte
      // la clé du refus, que l'aperçu ne réessaie pas.
      const reponse = await transport().appeler(`/pieces/${pieceId}/miniature`);
      if (reponse.status === 404 || reponse.status === 429 || reponse.status >= 500) {
        const corps = (await reponse.json().catch(() => null)) as { erreur?: string } | null;
        if (reponse.status === 404 && corps?.erreur === PIECE_INTROUVABLE_DU_STOCKAGE) {
          throw new ErreurApi(REFUS_PIECE_INTROUVABLE, 404);
        }
        throw new ErreurApi(corps?.erreur ?? "contenu absent", reponse.status);
      }
      return reponse.status === 200 ? await reponse.blob() : null;
    },

    async preciser(
      pieceId: string,
      champ: "document_kind" | "grille" | "issuer" | "client" | "sens",
      valeur: string,
    ) {
      return (await appeler("capture", "preciser", [pieceId, champ, valeur])) as {
        id: string | null;
        champ: string;
        valeur: string;
      };
    },

    async corrigerLeChamp(pieceId: string, champ: string, valeur: string) {
      return (await appeler("capture", "corrigerLeChamp", [pieceId, champ, valeur])) as Awaited<
        ReturnType<CaptureRepository["corrigerLeChamp"]>
      >;
    },

    async codesDeTva(pieceId: string, locale: string) {
      return (await appeler("capture", "codesDeTva", [pieceId, locale])) as Awaited<
        ReturnType<CaptureRepository["codesDeTva"]>
      >;
    },

    async retenuesAChoisir(pieceId: string, locale: string) {
      return (await appeler("capture", "retenuesAChoisir", [pieceId, locale])) as Awaited<
        ReturnType<CaptureRepository["retenuesAChoisir"]>
      >;
    },

    async corrigerLaRetenue(pieceId: string, code: string | null) {
      return (await appeler("capture", "corrigerLaRetenue", [pieceId, code])) as Awaited<
        ReturnType<CaptureRepository["corrigerLaRetenue"]>
      >;
    },

    async analyser(pieceId: string): Promise<unknown> {
      return appeler("capture", "analyser", [pieceId]);
    },

    async supprimer(pieceId: string): Promise<boolean> {
      return (await appeler("capture", "supprimer", [pieceId])) as boolean;
    },
  };
}
