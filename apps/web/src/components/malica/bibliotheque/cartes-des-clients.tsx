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
import { useI18n, type MessageKey } from "@/i18n";
import { initialesDe } from "@/lib/initiales";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import type { ClientSummary } from "@malica/socle/ports/repositories";

import type { ChiffresDeLaCarte, EtatDeLaCarte } from "./chiffres-des-cartes";

const TON: Record<EtatDeLaCarte, string> = {
  aCompleter: "am",
  aValider: "az",
  trou: "ko",
  aJour: "ok",
  archive: "nu",
};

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
  const nombre = (n: number) => n.toLocaleString(langueDesNombres(locale));
  const max = chiffres ? Math.max(1, ...chiffres.parMois) : 1;
  const etat = chiffres ? motDeLEtat(chiffres) : null;
  return (
    <button
      type="button"
      className="cb-carte-client"
      aria-pressed={choisi}
      data-archive={client.archive || undefined}
      aria-description={t("cab.biblio.carte.ouvrir", { nom: client.name })}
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
