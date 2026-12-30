/**
 * La file hors ligne, vue par un écran — et ce qui la fait repartir.
 *
 * Les déclencheurs : le montage (on arrive sur l'espace), le retour du réseau,
 * le retour au premier plan (un téléphone verrouillé pendant l'envoi), l'heure
 * du prochain essai qu'un échec a programmé (1 s, 2 s, 4 s…), et un minuteur
 * tant qu'il reste quelque chose, pour ce qui n'a pas d'heure. Le vidage, lui,
 * refuse de tourner deux fois : appeler souvent ne coûte rien.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";

import { clePiecesLues } from "@/hooks/use-pieces-lues";
import { auRetour } from "@/lib/au-retour";
import { rafraichirLApercu } from "@/lib/rafraichir-l-apercu";
import type { FileDAttente } from "@/components/malica/pme-context";
import { vidage } from "@/lib/hors-ligne";
import { estAbandonne, prochainPassageDans, type ElementDeFile } from "@/lib/hors-ligne/file";

const TOUTES_LES_MS = 60_000;

export function useFileDAttente(tenantId: string | null): FileDAttente {
  const [elements, setElements] = useState<ElementDeFile[]>([]);
  const qc = useQueryClient();
  /** Les pièces dont l'aperçu a déjà été relancé : une fois suffit. */
  const deposees = useRef(new Set<string>());

  useEffect(() => {
    const v = vidage();
    let monte = true;
    /*
     * Recette H-24 : un abandon dont l'effacement aboutit (au geste, ou repris
     * par la file) quitte la file. Sa pièce, effacée du serveur, est encore
     * dans les listes déjà lues : sans la file pour l'écarter, elle revenait
     * un instant dans le lot. L'élément reste donc montré jusqu'à ce que les
     * listes soient relues.
     */
    let derniere: ElementDeFile[] = [];
    const sortants = new Map<string, ElementDeFile>();
    const relancer = () => void v.vider();
    let prochainEssai: number | undefined;
    const programmer = () => {
      window.clearTimeout(prochainEssai);
      const dans = prochainPassageDans(derniere, Date.now());
      if (monte && dans !== null) prochainEssai = window.setTimeout(relancer, dans);
    };
    const montrer = () => {
      if (!monte) return;
      const cles = new Set(derniere.map((e) => e.cle));
      setElements([...derniere, ...[...sortants.values()].filter((e) => !cles.has(e.cle))]);
    };
    const recevoir = (liste: ElementDeFile[]) => {
      // Les octets d'une pièce viennent d'arriver : son aperçu, qui avait pu
      // lire « contenu absent », se relance une fois.
      for (const e of liste) {
        if (!e.pieceId || deposees.current.has(e.pieceId)) continue;
        if (e.etat !== "deposee" && e.etat !== "lecture_demandee") continue;
        deposees.current.add(e.pieceId);
        void rafraichirLApercu(qc, e.pieceId);
      }
      // Ce qui vient de partir est publié une dernière fois : l'écran, lui,
      // ne montre que ce qui attend encore.
      const encore = liste.filter((e) => e.etat !== "lecture_demandee");
      const cles = new Set(encore.map((e) => e.cle));
      for (const e of derniere) {
        if (!estAbandonne(e) || cles.has(e.cle) || sortants.has(e.cle)) continue;
        sortants.set(e.cle, e);
        void Promise.all([
          qc.invalidateQueries({ queryKey: clePiecesLues(e.tenantId) }),
          qc.invalidateQueries({ queryKey: ["pieces", e.tenantId] }),
        ]).finally(() => {
          sortants.delete(e.cle);
          montrer();
        });
      }
      derniere = encore;
      programmer();
      montrer();
    };
    void v.elements().then(recevoir);
    const desabonner = v.surChangement(recevoir);
    const arreter = auRetour(relancer);
    const minuteur = window.setInterval(() => {
      void v.elements().then((liste) => {
        if (liste.length > 0) relancer();
      });
    }, TOUTES_LES_MS);

    return () => {
      monte = false;
      desabonner();
      arreter();
      window.clearInterval(minuteur);
      window.clearTimeout(prochainEssai);
    };
  }, [qc]);

  const reessayer = useCallback((cle: string) => void vidage().reessayer(cle), []);
  const recibler = useCallback(
    (cle: string, remplace: string | null) => void vidage().recibler(cle, remplace),
    [],
  );
  /*
   * Recette H-23 : la pièce vide effacée par l'abandon restait dans les listes
   * (le lot de la capture, « À lire ») jusqu'au prochain chargement. Effacée
   * ou non, la liste se relit : elle dit ce que la base a gardé.
   */
  const abandonner = useCallback(
    async (cle: string) => {
      try {
        return await vidage().abandonner(cle);
      } finally {
        if (tenantId) {
          await Promise.all([
            qc.invalidateQueries({ queryKey: clePiecesLues(tenantId) }),
            qc.invalidateQueries({ queryKey: ["pieces", tenantId] }),
          ]);
        }
      }
    },
    [qc, tenantId],
  );

  return {
    elements: tenantId ? elements.filter((e) => e.tenantId === tenantId) : [],
    reessayer,
    recibler,
    abandonner,
  };
}
