/**
 * Le guide d'export d'un logiciel, étape par étape, avec ses captures (maquette validée du
 * 14 décembre 2026, planche « Plan et codes ») : une fenêtre centrée, une capture par étape,
 * les zones à cliquer entourées, la légende, les points et Précédent / Suivant.
 *
 * Les captures ne sont pas dans le dépôt (public) : elles se déposent sur le serveur et se
 * lisent avec la session (`lib/capture-du-guide.ts`). Sans capture, l'étape garde son texte.
 */
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { SurfaceComptabilite } from "@/components/malica/surface-comptabilite";
import { useSuperposition } from "@/hooks/use-superposition";
import { useI18n, type MessageKey } from "@/i18n";
import { lireUneCapture } from "@/lib/capture-du-guide";

/** Une zone entourée, en pixels d'une capture de 800 × 500 : x, y, largeur, hauteur. */
type Zone = readonly [number, number, number, number];

export type EtapeEnImage = {
  image: string;
  titre: MessageKey;
  sous: MessageKey;
  zones: readonly Zone[];
};

const LARGEUR = 800;
const HAUTEUR = 500;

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

const pourcent = (v: number, sur: number) => `${(v / sur) * 100}%`;

function Capture({
  logiciel,
  etape,
  legende,
}: {
  logiciel: string;
  etape: EtapeEnImage;
  legende: string;
}) {
  const image = useQuery({
    queryKey: ["guide-capture", logiciel, etape.image],
    queryFn: () => lireUneCapture(logiciel, etape.image),
    staleTime: Infinity,
    retry: false,
  });
  // L'URL d'objet vit avec le composant, et se rend à sa disparition.
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!image.data) return;
    const u = URL.createObjectURL(image.data);
    setUrl(u);
    return () => {
      URL.revokeObjectURL(u);
      setUrl(null);
    };
  }, [image.data]);

  if (image.data === null || image.isError) return null;
  return (
    <div className="cb-pas-capture">
      {url ? (
        <>
          <img src={url} alt={legende} />
          {etape.zones.map(([x, y, l, h]) => (
            <span
              key={`${x}-${y}`}
              className="cb-pas-zone"
              aria-hidden
              style={{
                left: pourcent(x, LARGEUR),
                top: pourcent(y, HAUTEUR),
                width: pourcent(l, LARGEUR),
                height: pourcent(h, HAUTEUR),
              }}
            />
          ))}
        </>
      ) : null}
    </div>
  );
}

export function PasAPasDuLogiciel({
  logiciel,
  nom,
  etapes,
  depart,
  onFermer,
}: {
  logiciel: string;
  nom: string;
  etapes: readonly EtapeEnImage[];
  depart: number;
  onFermer: () => void;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement | null>(null);
  const fermer = useCallback(() => onFermer(), [onFermer]);
  useSuperposition(true, fermer, ref);
  const [i, setI] = useState(() => Math.min(Math.max(depart, 0), etapes.length - 1));
  const etape = etapes[i]!;
  const derniere = i === etapes.length - 1;
  const titre = t("cab.logiciel.guide.pas.titre", { logiciel: nom });

  if (typeof document === "undefined") return null;
  return createPortal(
    <SurfaceComptabilite className="cabinet-workspace">
      <div
        className="cb-pas-fond"
        onClick={(e) => {
          if (e.target === e.currentTarget) fermer();
        }}
      >
        <div ref={ref} role="dialog" aria-modal="true" aria-label={titre} className="cb-pas">
          <div className="cb-pas-tete">
            <span className="cb-pas-puce">{nom}</span>
            <p className="cb-pas-titre">{titre}</p>
            <span className="cb-pas-compte num" dir="ltr" aria-live="polite">
              {i + 1} / {etapes.length}
            </span>
            <button
              type="button"
              className="cb-pas-fermer"
              onClick={fermer}
              aria-label={t("common.fermer")}
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>
          <Capture
            key={etape.image}
            logiciel={logiciel}
            etape={etape}
            legende={t("cab.logiciel.guide.pas.image", { logiciel: nom, etape: t(etape.titre) })}
          />
          <div className="cb-pas-pied">
            <span className="cb-pas-rond num" aria-hidden>
              {i + 1}
            </span>
            <span className="cb-pas-legende">
              <b>{t(etape.titre)}</b>
              <span>{t(etape.sous)}</span>
            </span>
            <span className="cb-pas-points">
              {etapes.map((e, n) => (
                <button
                  key={e.image}
                  type="button"
                  aria-label={t("cab.logiciel.guide.pas.aller", { n: n + 1 })}
                  aria-current={n === i ? "step" : undefined}
                  onClick={() => setI(n)}
                />
              ))}
            </span>
            {i > 0 ? (
              <button type="button" className="cb-bouton" onClick={() => setI(i - 1)}>
                {t("cab.logiciel.guide.pas.precedent")}
              </button>
            ) : null}
            <button
              type="button"
              className="cb-bouton"
              data-plein
              onClick={() => (derniere ? fermer() : setI(i + 1))}
            >
              {t(derniere ? "cab.logiciel.guide.pas.fini" : "cab.logiciel.guide.pas.suivant")}
            </button>
          </div>
        </div>
      </div>
    </SurfaceComptabilite>,
    document.body,
  );
}
