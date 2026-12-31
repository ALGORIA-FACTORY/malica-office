/**
 * Le fil de la conversation avec Malica, et la pièce qu'on y joint : l'état
 * et les appels, sans rendu. L'écran de la PME et le panneau du cabinet les
 * partagent avec `components/malica/conversation-malica.tsx`, qui dessine.
 *
 * Séparés des composants pour que le rechargement à chaud de Vite reste
 * possible : un module de composants n'exporte que des composants.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";

import type {
  BlocDeReponse,
  EvenementDeLAssistant,
  PropositionDAction,
  SourceDeLAssistant,
  SuggestionDeSuite,
} from "@malica/socle/ports/assistant";
import type { MessageDuFil } from "@malica/socle/ports/repositories";

import { CLE_DES_QUESTIONS } from "@/hooks/use-questions-a-malica";
import { useI18n } from "@/i18n";
import { office } from "@/verticals/malica-office/composition";

export interface TourDeMalica {
  role: "user" | "assistant";
  contenu: string;
  sources?: SourceDeLAssistant[] | undefined;
  propositions?: PropositionDAction[] | undefined;
  /** Les blocs que Malica montre sous son texte, composés par le serveur. */
  blocs?: BlocDeReponse[] | undefined;
  suggestions?: SuggestionDeSuite[] | undefined;
  enCours?: boolean | undefined;
  /** L'étape en cours, déjà traduite par le serveur (« Je regarde vos pièces… »). */
  outil?: string | null | undefined;
  /** La panne, telle quelle : l'écran la dit par `texteDeLErreur`, jamais brute. */
  erreur?: unknown;
  /** Le message rangé au fil : ce que le cabinet juge. */
  messageId?: string | null | undefined;
  /** La réponse est déjà dans la file de la comptabilité : « Demander l'avis » est fermé. */
  auCabinet?: boolean | undefined;
  /** Le sujet regarde la comptabilité ; faux, la réponse reste entre la personne et Malica. */
  partageable?: boolean | undefined;
}

/** La source ouverte à côté de la conversation : une seule à la fois, d'une seule réponse. */
export interface PanneauDesSources {
  ouverte: { tour: TourDeMalica; numero: number } | null;
  ouvrir: (tour: TourDeMalica, numero: number) => void;
  fermer: () => void;
}

/** Une réponse rangée au fil, avec tout ce qu'elle portait quand elle a été donnée. */
const reponseRelue = (m: MessageDuFil) => ({
  contenu: m.contenu,
  sources: m.sources ?? undefined,
  propositions: m.propositions ?? undefined,
  blocs: m.blocs ?? undefined,
  messageId: m.id,
  auCabinet: m.auCabinet,
  partageable: m.partageable,
});

/** Entre deux relectures du fil, et jusqu'à quand : la plus longue réponse de droit mesurée tient dedans. */
const PAUSE_DE_REPRISE_MS = 2_000;
const DUREE_DE_REPRISE_MS = 90_000;

/**
 * La réponse que le serveur a rangée pour cette question, une fois le flux
 * perdu : on relit le fil jusqu'à ce que sa dernière ligne soit la réponse à
 * la question posée. `null` si elle n'arrive pas dans le délai, ou si le fil
 * est quitté.
 */
async function retrouverLaReponse(
  conversationId: string,
  question: string,
  signal: AbortSignal,
  surAttente: () => void,
) {
  const limite = Date.now() + DUREE_DE_REPRISE_MS;
  while (Date.now() < limite && !signal.aborted) {
    surAttente();
    await new Promise((suite) => setTimeout(suite, PAUSE_DE_REPRISE_MS));
    if (signal.aborted) return null;
    const fil = await office()
      .conversations.ouvrir(conversationId)
      .catch(() => null);
    // Le fil a pu être quitté pendant cette lecture : sa réponse n'est plus celle qu'on attend.
    if (signal.aborted) return null;
    const derniere = fil?.at(-1);
    const avant = fil?.at(-2);
    if (
      derniere?.role === "assistant" &&
      derniere.contenu.trim() &&
      avant?.role === "user" &&
      avant.contenu.trim() === question
    ) {
      return derniere;
    }
  }
  return null;
}

/**
 * Le fil de conversation : les tours, l'envoi en flux, la reprise d'un fil.
 * Le fil voyage par son identifiant, jamais par son contenu.
 */
export function useConversationMalica(
  tenantId: string | null | undefined,
  /**
   * La personne regarde « Toutes les sociétés » (le choix de l'en-tête) : la
   * question part avec ce périmètre, et le serveur décide de quelles sociétés
   * il s'agit. Lu au moment de l'envoi.
   */
  toutesLesSocietes = false,
) {
  const { locale, t: dire } = useI18n();
  const qc = useQueryClient();
  const [tours, setTours] = useState<TourDeMalica[]>([]);
  const [filId, setFilId] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);
  const arret = useRef<AbortController | null>(null);
  const [source, setSource] = useState<PanneauDesSources["ouverte"]>(null);
  /** Change à chaque fil ouvert ou commencé : l'écran repart de zéro au lieu de réécrire l'ancien. */
  const [ouverture, setOuverture] = useState(0);
  const changerDeFil = useCallback(() => {
    setSource(null);
    setOuverture((n) => n + 1);
  }, []);

  const majDernier = (f: (t: TourDeMalica) => TourDeMalica) =>
    setTours((prec) => {
      const copie = [...prec];
      const dernier = copie[copie.length - 1];
      if (dernier?.role === "assistant") copie[copie.length - 1] = f(dernier);
      return copie;
    });

  const envoyer = useCallback(
    async (
      question: string,
      pieceIds: string[] = [],
    ): Promise<{ conversationId: string | null; reponse: string | null }> => {
      const q = question.trim();
      if (!q || !tenantId || enCours) return { conversationId: null, reponse: null };
      setEnCours(true);
      setTours((prec) => [
        ...prec,
        { role: "user", contenu: q },
        { role: "assistant", contenu: "", enCours: true, outil: null },
      ]);
      const controleur = new AbortController();
      arret.current = controleur;
      let nouveauFil: string | null = null;
      let reponse: string | null = null;
      // Le serveur a dit lui-même qu'il a échoué : aucune réponse n'arrivera au fil.
      let echecDit = false;
      const surEvenement = (ev: EvenementDeLAssistant) => {
        switch (ev.type) {
          case "debut":
            nouveauFil = ev.conversationId;
            setFilId(ev.conversationId);
            return;
          case "texte":
            majDernier((t) => ({ ...t, contenu: t.contenu + ev.texte, outil: null }));
            return;
          case "outil":
            majDernier((t) => ({ ...t, outil: ev.etat === "debut" ? ev.etiquette : null }));
            return;
          case "proposition":
            majDernier((t) => ({
              ...t,
              propositions: [...(t.propositions ?? []), ev.proposition],
            }));
            return;
          case "bloc":
            majDernier((t) => ({ ...t, blocs: [...(t.blocs ?? []), ev.bloc] }));
            return;
          case "fin":
            reponse = ev.fin.reponse;
            majDernier((t) => ({
              ...t,
              contenu: ev.fin.reponse,
              sources: ev.fin.sources,
              propositions: ev.fin.propositions,
              // Une application servie par un serveur plus ancien ne reçoit pas ce champ.
              blocs: ev.fin.blocs ?? t.blocs,
              suggestions: ev.fin.suggestions,
              messageId: ev.fin.messageId,
              auCabinet: ev.fin.auCabinet,
              partageable: ev.fin.partageable,
              enCours: false,
              outil: null,
            }));
            return;
          case "erreur":
            echecDit = true;
            return;
          default:
            return;
        }
      };
      try {
        await office().malica.converser(
          {
            tenantId,
            question: q,
            locale,
            conversationId: filId,
            pieceIds,
            ...(toutesLesSocietes ? { toutesLesSocietes: true } : {}),
          },
          surEvenement,
          controleur.signal,
        );
      } catch (e) {
        // Un fil quitté en cours de réponse n'est pas une panne à montrer.
        if (!controleur.signal.aborted) {
          /*
           * LA CONNEXION A ÉTÉ COUPÉE, PAS LA RÉPONSE. Le serveur, lui, finit son
           * travail et range la réponse au fil (relevé sur staging le
           * 11 novembre 2026 : un changement de réseau en cours de flux
           * affichait « je n'ai pas pu répondre » alors que la réponse était
           * au fil, entière). Si le fil est connu, on va donc la chercher
           * avant de montrer une panne — le cas d'un téléphone qui passe du
           * Wi-Fi au réseau mobile au milieu d'une réponse.
           */
          const retrouvee =
            nouveauFil && !echecDit
              ? await retrouverLaReponse(nouveauFil, q, controleur.signal, () =>
                  majDernier((t) => ({ ...t, outil: dire("pme.assistant.reprise") })),
                )
              : null;
          // Revérifié ici : la réponse retrouvée ne s'écrit jamais dans un autre fil.
          if (retrouvee && !controleur.signal.aborted) {
            reponse = retrouvee.contenu;
            majDernier((t) => ({
              ...t,
              ...reponseRelue(retrouvee),
              enCours: false,
              outil: null,
            }));
          } else if (!controleur.signal.aborted) {
            majDernier((t) => ({ ...t, enCours: false, outil: null, erreur: e }));
          }
        }
      } finally {
        setEnCours(false);
        arret.current = null;
        void qc.invalidateQueries({ queryKey: CLE_DES_QUESTIONS });
      }
      return { conversationId: nouveauFil, reponse };
    },
    [tenantId, enCours, locale, filId, toutesLesSocietes, dire, qc],
  );

  /**
   * Reprendre un fil : chaque réponse revient avec les sources qu'elle citait
   * et les actions qu'elle proposait, rangées avec elle.
   */
  const reprendre = useCallback(
    (id: string, messages: readonly MessageDuFil[]) => {
      arret.current?.abort();
      setFilId(id);
      setTours(
        messages.map((m) =>
          m.role === "assistant"
            ? { role: m.role, ...reponseRelue(m) }
            : { role: m.role, contenu: m.contenu },
        ),
      );
      changerDeFil();
    },
    [changerDeFil],
  );

  const nouveau = useCallback(() => {
    arret.current?.abort();
    setFilId(null);
    setTours([]);
    changerDeFil();
  }, [changerDeFil]);

  const panneau: PanneauDesSources = {
    ouverte: source,
    ouvrir: useCallback((tour, numero) => setSource({ tour, numero }), []),
    fermer: useCallback(() => setSource(null), []),
  };

  return { tours, filId, ouverture, enCours, envoyer, reprendre, nouveau, panneau };
}

/* ------------------------------------------------------------ la pièce jointe -- */

/**
 * Joindre une photo ou un PDF : la pièce est DÉPOSÉE dans le dossier, puis
 * confiée à la lecture Malica — le modèle de la conversation ne voit jamais
 * l'image (R2) ; il lit ce que la lecture en a relevé, par `piece_ouvrir`.
 */
export function useJointe(tenantId: string | null | undefined) {
  const [jointes, setJointes] = useState<Array<{ id: string; nom: string }>>([]);
  /*
   * Un fichier déposé dont la suite a échoué se rejoint sans second dépôt : on garde, le temps de
   * l'écran, sa clé (la base rend la même pièce pour la même clé) et sa pièce si elle est connue.
   */
  const depots = useRef(new Map<string, { cle: string; pieceId: string | null }>());
  const deposer = useMutation({
    mutationFn: async (fichier: File) => {
      if (!tenantId) throw new Error("dossier absent");
      const signature = [tenantId, fichier.name, fichier.size, fichier.lastModified].join("|");
      const depot = depots.current.get(signature) ?? { cle: crypto.randomUUID(), pieceId: null };
      depots.current.set(signature, depot);
      const id = (depot.pieceId ??= await office().capture.register({
        tenantId,
        entityId: null,
        file: fichier,
        fileName: fichier.name,
        source: fichier.type === "application/pdf" ? "pdf" : "photo",
        vis: "entite",
        idempotencyKey: depot.cle,
      }));
      await office().malica.demanderLaLecture(id);
      depots.current.delete(signature);
      return { id, nom: fichier.name };
    },
    onSuccess: (j) => setJointes((prec) => [...prec, j]),
  });
  const retirer = useCallback(
    (id: string) => setJointes((prec) => prec.filter((j) => j.id !== id)),
    [],
  );
  // Vider la barre oublie aussi l'échec du dernier dépôt : il parlait de l'ancien fil.
  const oublierLEchec = deposer.reset;
  const vider = useCallback(() => {
    setJointes([]);
    oublierLEchec();
  }, [oublierLEchec]);
  return { jointes, deposer, retirer, vider };
}
