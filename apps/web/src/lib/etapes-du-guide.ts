/**
 * Les étapes en images du guide d'export d'un logiciel (`components/malica/pas-a-pas-du-logiciel`) :
 * une capture par étape, sa légende et les zones à cliquer, en pixels d'une capture de 800 × 500.
 */
import type { MessageKey } from "@/i18n";

/** Une zone entourée, en pixels d'une capture de 800 × 500 : x, y, largeur, hauteur. */
type Zone = readonly [number, number, number, number];

export type EtapeEnImage = {
  image: string;
  titre: MessageKey;
  sous: MessageKey;
  zones: readonly Zone[];
};

/** Les étapes en images, par logiciel. Les zones suivent les captures déposées. */
export const ETAPES_EN_IMAGES: Readonly<Record<string, readonly EtapeEnImage[]>> = {
  odoo: [
    {
      image: "etape-1.jpg",
      titre: "cab.logiciel.guide.odoo.pas.1",
      sous: "cab.logiciel.guide.odoo.sous.1",
      zones: [
        [419, 6, 64, 17],
        [432, 80, 80, 17],
      ],
    },
    {
      image: "etape-2.jpg",
      titre: "cab.logiciel.guide.odoo.pas.2",
      sous: "cab.logiciel.guide.odoo.sous.2",
      zones: [[52, 72, 18, 16]],
    },
    {
      image: "etape-3.jpg",
      titre: "cab.logiciel.guide.odoo.pas.3",
      sous: "cab.logiciel.guide.odoo.sous.3",
      zones: [[356, 37, 100, 17]],
    },
    {
      image: "etape-4.jpg",
      titre: "cab.logiciel.guide.odoo.pas.4",
      sous: "cab.logiciel.guide.odoo.sous.4",
      zones: [
        [436, 37, 55, 17],
        [446, 62, 62, 16],
      ],
    },
    {
      image: "etape-5.jpg",
      titre: "cab.logiciel.guide.odoo.pas.5",
      sous: "cab.logiciel.guide.odoo.sous.5",
      zones: [
        [137, 413, 256, 19],
        [104, 452, 48, 20],
      ],
    },
    {
      image: "etape-6.jpg",
      titre: "cab.logiciel.guide.odoo.pas.6",
      sous: "cab.logiciel.guide.odoo.sous.6",
      zones: [[318, 92, 80, 196]],
    },
  ],
};
