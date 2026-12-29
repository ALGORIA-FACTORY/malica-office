/**
 * L'écoute de ce que la coque Android fait entrer dans l'application : partages reçus et raccourcis de l'icône.
 */
import { useEffect, useRef } from "react";

import { coque, type Raccourci } from "@/capabilities/coque";
import { donnerLAvis } from "@/lib/avis-de-la-coque";

type Libelles = Record<Raccourci, { titre: string; detail: string }>;

/**
 * Ce qui entre dans l'application par la coque Android, hors de ses écrans :
 *
 *   · « Partager vers Malica » depuis WhatsApp, Gmail ou la Galerie — les
 *     fichiers prennent le MÊME chemin que ceux glissés au poste de bureau
 *     (`files.deposer`) : mêmes contrôles, même question du type, même file ;
 *     ceux qui n'ont pas pu être lus se comptent, et la personne l'apprend ;
 *   · les raccourcis de l'icône (appui long) : photographier, déposer un PDF.
 *
 * Tant que `actif` est faux (le dossier n'est pas encore connu), rien n'est
 * écouté : la coque garde le partage reçu et le remet au premier auditeur.
 * Les rappels passent par des références, pour qu'un nouveau rendu ne
 * détache pas l'auditeur entre deux gestes.
 */
export function useEntreesDeLaCoque(options: {
  actif: boolean;
  libelles: Libelles;
  surFichiers: (fichiers: File[]) => void;
  surRaccourci: (raccourci: Raccourci) => void;
}) {
  const surFichiers = useRef(options.surFichiers);
  const surRaccourci = useRef(options.surRaccourci);
  surFichiers.current = options.surFichiers;
  surRaccourci.current = options.surRaccourci;

  useEffect(() => {
    if (!options.actif) return;
    const sansPartage = coque().entrees.surPartage(({ fichiers, illisibles }) => {
      if (illisibles > 0) donnerLAvis({ genre: "partage_illisible", nombre: illisibles });
      if (fichiers.length > 0) surFichiers.current(fichiers);
    });
    const sansRaccourci = coque().entrees.surRaccourci((r) => surRaccourci.current(r));
    return () => {
      sansPartage();
      sansRaccourci();
    };
  }, [options.actif]);

  // Les libellés suivent la langue de l'écran : l'icône parle comme l'app.
  const cle = JSON.stringify(options.libelles);
  useEffect(() => {
    void coque().entrees.poserLesRaccourcis(JSON.parse(cle) as Libelles);
  }, [cle]);
}
