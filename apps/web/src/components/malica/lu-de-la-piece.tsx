/**
 * Ce que la lecture a trouvé, ligne à ligne — l'étape « Vérifier la lecture ».
 *
 * Recette du 27 novembre 2026 (OCR-40) : l'écran n'offrait que l'émetteur, la date,
 * le type et le total. Un HT lu faux se validait sans que la personne puisse relire
 * la somme. Elle voit désormais la base HT et la TVA, et — quand une retenue à la
 * source est tranchée — le TTC avant retenue, la retenue et le net à payer ; un
 * montant que la lecture n'a pas rendu se dit « non lu » (jamais le silence).
 *
 * Aucun calcul ici : chaque montant est la chaîne décimale que le Socle a rendue,
 * mise en forme pour la langue (`montant`). Chaque ligne dit SON champ à qui la touche : la
 * vérification ouvre la bonne feuille, sans quitter le parcours (25 décembre 2026).
 */
import { createContext, useContext } from "react";

import { useI18n } from "@/i18n";
import { CLE_DU_TYPE } from "@/lib/cle-du-type";
import { montant } from "@/lib/lisible";
import type { PieceLue } from "@malica/socle/ports/repositories";

/** Ce que l'étape lit d'une pièce : un sous-ensemble de `PieceLue`. */
export type PieceAVerifier = Pick<
  PieceLue,
  "emetteur" | "dateDocument" | "kind" | "total" | "devise" | "retenue" | "typeLu" | "typeSansTotal"
> & { ht?: string | null; tva?: string | null };

/** La ligne du type : elle ouvre la feuille « Qu'est-ce que c'est ? », pas un crayon. */
export const CHAMP_DU_TYPE = "type";

/** Les cases que le jugement dit « à vérifier », encore à régler (vide : rien à dire). */
const AUCUNE: ReadonlySet<string> = new Set();
const CasesAVerifier = createContext<ReadonlySet<string>>(AUCUNE);

/**
 * Une ligne de ce que Malica a lu.
 *
 * Trois états, et non deux : la valeur, le vide, et l'absence. `null` est
 * ambre et se dit « je n'ai pas lu » — pas « 0 ». Confondre les deux sur une
 * pièce comptable est la pire chose que cet écran puisse faire.
 */
function LigneLue({
  k,
  v,
  mono,
  onCorriger,
  champs,
}: {
  k: string;
  v: string | null;
  mono?: boolean;
  onCorriger?: () => void;
  /** Les chemins de la lecture que la ligne montre : « À vérifier » si le jugement en nomme un. */
  champs?: readonly string[];
}) {
  const { t } = useI18n();
  const aVerifier = useContext(CasesAVerifier);
  const douteuse = (champs ?? []).some((c) => aVerifier.has(c));
  return (
    <button
      type="button"
      onClick={onCorriger}
      aria-label={`${k} — ${t("pme.capture.lu.corriger")}`}
    >
      <span className="k">
        {k}
        {douteuse ? (
          <span className="av">
            <span aria-hidden>! </span>
            {t("pme.champ.aVerifier")}
          </span>
        ) : null}
      </span>
      <span className={["v", mono ? "mono" : "", v === null ? "am" : ""].filter(Boolean).join(" ")}>
        {v ?? t("pme.capture.lu.nonLu")}
      </span>
      <span className="ed" aria-hidden>
        <svg viewBox="0 0 24 24" className="g">
          <path d="M4 20h4L19 9l-4-4L4 16z" />
        </svg>
      </span>
    </button>
  );
}

export function LuDeLaPiece({
  piece: p,
  devise,
  jour,
  libelleDuType,
  onCorriger,
  aVerifier,
}: {
  piece: PieceAVerifier;
  /** La devise affichée : celle de la pièce, à défaut celle du dossier. */
  devise: string;
  /** La date, mise en forme pour la langue ; null si non lue. */
  jour: (iso: string | null) => string | null;
  /**
   * Le nom, dans la langue de la personne, du type que la lecture a reconnu hors facture
   * (`referentiel.typesDeDocument`). Nul : le référentiel ne le nomme pas, le code se dit.
   */
  libelleDuType?: string | null | undefined;
  /** La ligne touchée, par le chemin de la lecture qu'elle montre (`document_date`…), ou `type`. */
  onCorriger: (champ: string) => void;
  /** Les chemins que le jugement dit « à vérifier » et que personne n'a réglés. */
  aVerifier?: ReadonlySet<string> | undefined;
}) {
  const { t, locale } = useI18n();
  const avecDevise = (v: string | null | undefined) =>
    v === null || v === undefined ? null : `${montant(v, locale)} ${p.devise ?? devise}`;
  /*
   * UN TYPE LU HORS FACTURE (procès-verbal, relevé, quittance) : la lecture l'a reconnu à son titre,
   * l'écran le dit — il ne le dit plus « non lu » ni « achat ». Il ne lui réclame ni base HT ni TVA ;
   * le total, seulement quand la grille du type en porte un (une quittance a son net reçu).
   */
  const typee = p.typeLu !== undefined && p.typeLu !== null;
  const typeDit = typee
    ? (libelleDuType ?? p.typeLu ?? null)
    : p.kind === null
      ? null
      : t(CLE_DU_TYPE[p.kind]);
  return (
    <CasesAVerifier.Provider value={aVerifier ?? AUCUNE}>
      <div className="lu">
        <LigneLue
          k={t("pme.extract.issuer")}
          v={p.emetteur}
          champs={["issuer"]}
          onCorriger={() => onCorriger("issuer")}
        />
        <LigneLue
          k={t("pme.extract.date")}
          v={jour(p.dateDocument)}
          champs={["document_date"]}
          onCorriger={() => onCorriger("document_date")}
        />
        <LigneLue
          k={t("pme.capture.lu.type")}
          v={typeDit}
          onCorriger={() => onCorriger(CHAMP_DU_TYPE)}
        />
        {typee ? null : (
          <>
            <LigneLue
              k={t("pme.extract.base")}
              v={avecDevise(p.ht)}
              mono
              champs={["totals.base_ht"]}
              onCorriger={() => onCorriger("totals.base_ht")}
            />
            <LigneLue
              k={t("pme.extract.vat")}
              v={avecDevise(p.tva)}
              mono
              champs={["totals.vat"]}
              onCorriger={() => onCorriger("totals.vat")}
            />
          </>
        )}
        {typee && p.typeSansTotal ? null : p.retenue ? (
          <>
            <LigneLue
              k={t("pme.extract.totalAvantRetenue")}
              v={avecDevise(p.retenue.totalTtc)}
              mono
              onCorriger={() => onCorriger("totals.ttc")}
            />
            <LigneLue
              k={t("pme.extract.retenue")}
              v={avecDevise(p.retenue.montant)}
              mono
              champs={["totals.withholding"]}
              onCorriger={() => onCorriger("totals.withholding")}
            />
            <LigneLue
              k={t("pme.extract.netAPayer")}
              v={avecDevise(p.total)}
              mono
              champs={["totals.ttc"]}
              onCorriger={() => onCorriger("totals.ttc")}
            />
          </>
        ) : (
          <LigneLue
            k={t("pme.capture.lu.total")}
            v={avecDevise(p.total)}
            mono
            champs={["totals.ttc"]}
            onCorriger={() => onCorriger("totals.ttc")}
          />
        )}
      </div>
    </CasesAVerifier.Provider>
  );
}
