/**
 * Les cartes des clients de la bibliothèque — la grille de la maquette du 13 décembre 2026.
 *
 * Une carte par client : ses pièces transmises (le total et douze barres, une par mois, lues
 * dans le sommaire du dossier `supervision.moisDuDossier`), trois tuiles (à valider, à
 * compléter, validées — `parStatut` de la supervision), son état et son offre. Toucher une carte
 * ouvre la bibliothèque du client dessous, sur la même page ; les cartes restent en place.
 *
 * Rien n'est calculé ici qui ne vienne de la base : l'état se déduit des comptes, dans un ordre
 * fixe (à compléter, à valider, trou, à jour) ; une archive est en lecture seule.
 */
import { useQueries } from "@tanstack/react-query";

import { useI18n, type MessageKey } from "@/i18n";
import { initialesDe } from "@/lib/initiales";
import { office } from "@/verticals/malica-office/composition";
import { A_TRAITER } from "@malica/socle/statut-d-envoi";
import type { ClientSummary } from "@malica/socle/ports/repositories";

/** Les douze mois qui finissent par le mois courant, « AAAA-MM ». */
export function douzeMois(aujourdhui: Date): string[] {
  const a = aujourdhui.getUTCFullYear();
  const m = aujourdhui.getUTCMonth();
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(a, m - 11 + i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}

export type EtatDeLaCarte = "aCompleter" | "aValider" | "trou" | "aJour" | "archive";

export interface ChiffresDeLaCarte {
  total: number;
  parMois: number[];
  aValider: number;
  aCompleter: number;
  validees: number;
  etat: EtatDeLaCarte;
  /** Les mois vides qui finissent la série, quand le client avait déjà transmis avant. */
  trou: number;
}

/** Les chiffres d'une carte, depuis le résumé du client et son sommaire par mois. */
export function chiffresDeLaCarte(
  client: ClientSummary,
  sommaire: ReadonlyArray<{ mois: string; n: number }>,
  mois: readonly string[],
): ChiffresDeLaCarte {
  const parMois = mois.map((m) =>
    sommaire.filter((s) => s.mois === m).reduce((n, s) => n + s.n, 0),
  );
  const total = sommaire.reduce((n, s) => n + s.n, 0);
  const p: Partial<ClientSummary["parStatut"]> = client.parStatut ?? {};
  const aValider = [...A_TRAITER].reduce((n, s) => n + (p[s] ?? 0), 0);
  const aCompleter = p.retournee ?? 0;
  const validees = (p.validee ?? 0) + (p.forcee ?? 0) + (p.classee ?? 0);
  const premier = parMois.findIndex((n) => n > 0);
  let trou = 0;
  if (premier >= 0) for (let i = parMois.length - 1; i > premier && parMois[i] === 0; i--) trou++;
  const etat: EtatDeLaCarte = client.archive
    ? "archive"
    : aCompleter > 0
      ? "aCompleter"
      : aValider > 0
        ? "aValider"
        : trou > 1
          ? "trou"
          : "aJour";
  return { total, parMois, aValider, aCompleter, validees, etat, trou };
}

const TON: Record<EtatDeLaCarte, string> = {
  aCompleter: "am",
  aValider: "az",
  trou: "ko",
  aJour: "ok",
  archive: "nu",
};

export type FiltreDesCartes = "tous" | "aTraiter" | "aJour" | "archives";

export function garde(filtre: FiltreDesCartes, etat: EtatDeLaCarte): boolean {
  if (filtre === "tous") return true;
  if (filtre === "aTraiter") return etat === "aCompleter" || etat === "aValider" || etat === "trou";
  if (filtre === "aJour") return etat === "aJour";
  return etat === "archive";
}

function motDeLEtat(c: ChiffresDeLaCarte): { cle: MessageKey; n?: number } {
  switch (c.etat) {
    case "aCompleter":
      return { cle: "cab.biblio.carte.aCompleter", n: c.aCompleter };
    case "aValider":
      return { cle: "cab.biblio.carte.aValider", n: c.aValider };
    case "trou":
      return { cle: "cab.biblio.carte.trou", n: c.trou };
    case "archive":
      return { cle: "cab.biblio.carte.archive" };
    default:
      return { cle: "cab.biblio.carte.aJour" };
  }
}

/** Le sommaire de chaque client : une lecture par client, partagée avec sa bibliothèque. */
export function useSommaires(cabinetId: string, clients: readonly ClientSummary[]) {
  return useQueries({
    queries: clients.map((c) => ({
      queryKey: ["cab-bibliotheque-sommaire", cabinetId, c.tenantId],
      queryFn: () => office().supervision.moisDuDossier(cabinetId, c.tenantId),
      staleTime: 60_000,
    })),
  });
}

export function CarteDuClient({
  client,
  chiffres,
  offre,
  choisi,
  onOuvrir,
}: {
  client: ClientSummary;
  chiffres: ChiffresDeLaCarte | null;
  offre: string | null;
  choisi: boolean;
  onOuvrir: () => void;
}) {
  const { t, locale } = useI18n();
  const nombre = (n: number) => n.toLocaleString(locale);
  const max = chiffres ? Math.max(1, ...chiffres.parMois) : 1;
  const etat = chiffres ? motDeLEtat(chiffres) : null;
  return (
    <button
      type="button"
      className="cb-carte-client"
      aria-pressed={choisi}
      data-archive={client.archive || undefined}
      aria-label={t("cab.biblio.carte.ouvrir", { nom: client.name })}
      onClick={onOuvrir}
    >
      <span className="cb-carte-client-tete">
        <span className="cb-ini" aria-hidden>
          {initialesDe(client.name)}
        </span>
        <span className="cb-carte-client-nom">
          <b>{client.name}</b>
          <span className="num">{client.legalId ?? client.jurisdiction}</span>
        </span>
      </span>
      <span className="cb-carte-client-volume">
        <span>
          <b className="num">{chiffres ? nombre(chiffres.total) : "—"}</b>
          <span>{t("cab.biblio.carte.pieces", { count: chiffres?.total ?? 0 })}</span>
        </span>
        <span className="cb-carte-barres" aria-hidden>
          {(chiffres?.parMois ?? Array<number>(12).fill(0)).map((v, i, tout) => (
            <i
              key={i}
              data-vide={v === 0 || undefined}
              data-courant={i === tout.length - 1 || undefined}
              style={{ blockSize: `${Math.max(3, Math.round((v / max) * 38))}px` }}
            />
          ))}
        </span>
      </span>
      <span className="cb-carte-client-tuiles">
        {(
          [
            ["cab.biblio.carte.tuile.aValider", chiffres?.aValider, "az"],
            ["cab.biblio.carte.tuile.aCompleter", chiffres?.aCompleter, "am"],
            ["cab.biblio.carte.tuile.validees", chiffres?.validees, undefined],
          ] as const
        ).map(([cle, v, ton]) => (
          <span key={cle} className="cb-tuile-mini">
            <b className="num" data-ton={v ? ton : "nu"}>
              {v === undefined ? "—" : nombre(v)}
            </b>
            <span>{t(cle)}</span>
          </span>
        ))}
      </span>
      <span className="cb-carte-client-pied">
        {etat ? (
          <span className="cb-pastille" data-ton={TON[chiffres!.etat]}>
            {t(etat.cle, etat.n === undefined ? {} : { count: etat.n })}
          </span>
        ) : (
          <span />
        )}
        <span className="cb-carte-client-offre">
          {client.archive ? t("cab.biblio.carte.archiveOffre") : (offre ?? "")}
        </span>
      </span>
    </button>
  );
}
