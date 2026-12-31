/**
 * Les montants d'une déclaration de TVA, dans la fenêtre du dépôt (maquette validée le
 * 27 décembre 2026) : le calcul de Malica à côté de ce qui est écrit sur le PDF.
 *
 * Le calcul vient du serveur, sur les seules pièces cochées. La comptabilité confirme ou corrige ;
 * un écart s'explique. Un crédit que Malica ne connaît pas se saisit : aucun zéro n'est inventé.
 */
import type { SensDeTva } from "@malica/socle/contracts/tva.v1";
import type { PieceHorsDuCalcul, TvaADeclarer } from "@malica/socle/ports/repositories";
import { Link } from "@tanstack/react-router";
import { useId, type ReactNode } from "react";

import { CHAMP, ETIQUETTE } from "@/components/malica/dessin-de-fenetre";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { dateEnChiffres, isoleEnLtr, jourLocal, montant } from "@/lib/lisible";
import { cn } from "@/lib/utils";
import { LIGNES, type Champ, type useMontantsDeTva } from "@/hooks/use-montants-de-tva";

const OU = "components/malica/montants-de-tva";
/** Des pièces à ouvrir, repliées sous ce qu'elles ont en commun. */
function PiecesAOuvrir({
  resume,
  pieces,
}: {
  resume: ReactNode;
  pieces: ReadonlyArray<PieceHorsDuCalcul & { sens?: SensDeTva }>;
}) {
  const { t, locale } = useI18n();
  return (
    <details className="cb-tva-a-cocher">
      <summary>{resume}</summary>
      <ul>
        {pieces.map((p) => (
          <li key={p.pieceId}>
            <Link to="/cabinet/piece/$pieceId" params={{ pieceId: p.pieceId }}>
              <span className="min-w-0 truncate">
                <bdi>{p.libelle}</bdi>
              </span>
              {p.sens ? null : <span className="num">{dateEnChiffres(p.jour, locale)}</span>}
              <span className={p.sens ? "col-span-2" : "num"}>
                {p.sens ? `${t(`cab.dos.tva.${p.sens}`)} ` : ""}
                <span className="num" dir="ltr">
                  {p.montant === null ? "—" : montant(p.montant, locale)}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Les pièces de la déclaration : combien sont cochées, et lesquelles ne le sont pas. */
export function PiecesDeLaDeclaration({ calcul }: { calcul: TvaADeclarer }) {
  const { t } = useI18n();
  const cochees = t("cab.tva.cochees", { count: calcul.pieces.length });
  return (
    <>
      {calcul.aCocher.length === 0 ? (
        <p className="cb-note">{cochees}</p>
      ) : (
        <PiecesAOuvrir
          resume={`${cochees} · ${t("cab.tva.nonCochees", { count: calcul.aCocher.length })}`}
          pieces={calcul.aCocher}
        />
      )}
      <EcrituresSansPiece ecritures={calcul.sansPiece ?? []} />
      <Reprises pieces={calcul.reprises ?? []} />
    </>
  );
}

/** La TVA du mois qu'aucune pièce ne porte : elle compte sans case, l'écran la nomme. */
function EcrituresSansPiece({ ecritures }: { ecritures: NonNullable<TvaADeclarer["sansPiece"]> }) {
  const { t, locale } = useI18n();
  if (ecritures.length === 0) return null;
  const comptees = ecritures.filter((e) => !e.horsDuCalcul).length;
  return (
    <details className="cb-tva-a-cocher">
      <summary>{t("cab.tva.sansPiece", { count: comptees })}</summary>
      <ul>
        {ecritures.map((e) => (
          <li key={`${e.ecritureId}-${e.sens}`}>
            <p>
              <span className="min-w-0 truncate" dir="auto">
                {e.libelle ?? t("cab.tva.sansPiece.nom")}
              </span>
              <span className="num">{dateEnChiffres(e.jour, locale)}</span>
              <span className="num">
                {e.horsDuCalcul
                  ? t("cab.tva.sansPiece.horsDuCalcul")
                  : `${t(e.sens === "collectee" ? "pme.tva.collectee" : "pme.tva.deductible")} ${isoleEnLtr(montant(e.montant, locale))}`}
              </span>
            </p>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** La taxe d'un mois déjà déclaré que ce mois reprend : l'écran nomme chaque pièce. */
function Reprises({ pieces }: { pieces: NonNullable<TvaADeclarer["reprises"]> }) {
  const { t } = useI18n();
  return pieces.length === 0 ? null : (
    <PiecesAOuvrir resume={t("cab.tva.reprises", { count: pieces.length })} pieces={pieces} />
  );
}

/** Ce que le calcul ne porte pas : combien, et de quoi ouvrir chaque pièce. */
export function HorsDuCalcul({ calcul }: { calcul: TvaADeclarer }) {
  const { t } = useI18n();
  if (calcul.horsDuCalcul === 0) return null;
  const mot = (
    <span className="cb-note" data-ton="am">
      {t("cab.tva.horsDuCalcul", { count: calcul.horsDuCalcul })}
    </span>
  );
  return calcul.manquantes?.length ? (
    <PiecesAOuvrir resume={mot} pieces={calcul.manquantes} />
  ) : (
    <p>{mot}</p>
  );
}

export function MontantsDeLaDeclaration({ tva }: { tva: ReturnType<typeof useMontantsDeTva> }) {
  const { t, locale } = useI18n();
  const ids = useId();
  const { calcul, lecture } = tva;
  if (lecture.isError)
    return (
      <p role="alert" className="cb-note" data-ton="ko">
        {texteDeLErreur(lecture.error, OU, t("common.error"))}
      </p>
    );
  if (!calcul) return <p className="cb-note">{t("common.loading")}</p>;
  const total = tva.netDeclare ?? tva.netCalcule;
  const rendu = (v: string | null) => (v === null ? "—" : montant(v.replace(/^-/, ""), locale));
  const champ = (l: Champ) => (
    <input
      type="text"
      inputMode="decimal"
      dir="ltr"
      required
      aria-labelledby={`${ids}-${l}`}
      className="num"
      value={tva.affiche(l)}
      onChange={(e) => tva.saisir(l, e.target.value)}
    />
  );
  return (
    <>
      <table className="cb-tva-montants">
        <thead>
          <tr>
            <td />
            <th scope="col">{t("cab.tva.col.calcul")}</th>
            <th scope="col">{t("cab.tva.col.declaration")}</th>
          </tr>
        </thead>
        <tbody>
          {LIGNES.map(([l, cle]) => (
            <tr key={l}>
              <th scope="row">
                <span id={`${ids}-${l}`}>{t(cle)}</span>
                {l === "deductible" && calcul.tvaRetenueDeduite ? (
                  <span className="cb-note block">
                    {t("cab.tva.dontRetenue", {
                      montant: montant(calcul.tvaRetenueDeduite, locale),
                    })}
                  </span>
                ) : null}
              </th>
              <td className="num">
                <bdi dir="ltr">{calcul[l] === null ? "—" : montant(calcul[l], locale)}</bdi>
              </td>
              <td>{champ(l)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">
              {total?.startsWith("-") ? t("cab.tva.aReporter") : t("cab.tva.aPayer")}
            </th>
            <td className="num">{rendu(tva.netCalcule)}</td>
            <td className="num">{rendu(tva.netDeclare)}</td>
          </tr>
          {tva.porteUneRetenue ? (
            <>
              <tr>
                <th scope="row" id={`${ids}-tvaRetenue`}>
                  {t("tva.retenue.enPlus")}
                </th>
                <td className="num">{rendu(calcul.tvaRetenue)}</td>
                <td>{champ("tvaRetenue")}</td>
              </tr>
              <tr>
                <th scope="row">{t("cab.tva.totalAVerser")}</th>
                <td className="num">{rendu(tva.aVerserCalcule)}</td>
                <td className="num">{rendu(tva.aVerserDeclare)}</td>
              </tr>
            </>
          ) : null}
        </tfoot>
      </table>
      {tva.porteUneRetenue ? <p className="cb-note">{t("cab.tva.autresImpots")}</p> : null}
      {calcul.tvaRetenueDeduite ? (
        <p className="cb-note" data-ton="am">
          {t("cab.tva.certificatTej")}
        </p>
      ) : null}
      <HorsDuCalcul calcul={calcul} />
      {calcul.credit === null && tva.affiche("credit") === "" ? (
        <p className="cb-note" data-ton="am">
          {t("cab.tva.creditInconnu")}
        </p>
      ) : null}
      {tva.ecart ? (
        <>
          <p role="status" className="cb-note" data-ton="am">
            {t("cab.tva.ecart")}
          </p>
          <label className="block">
            <span className={ETIQUETTE}>{t("cab.tva.motif")}</span>
            <input
              type="text"
              required
              maxLength={300}
              list={`${ids}-motifs`}
              value={tva.motif}
              onChange={(e) => tva.setMotif(e.target.value)}
              className={CHAMP}
            />
            <datalist id={`${ids}-motifs`}>
              <option value={t("cab.tva.motif.nonDeductible")} />
              <option value={t("cab.tva.motif.absente")} />
              <option value={t("cab.tva.motif.prorata")} />
            </datalist>
          </label>
        </>
      ) : tva.complet ? (
        <p role="status" className="cb-note" data-ton="ok">
          {t("cab.tva.concordants")}
        </p>
      ) : null}
      <label className="block">
        <span className={ETIQUETTE}>{t("cab.tva.dateDepot")}</span>
        <input
          type="date"
          required
          min={`${tva.periode}-01`}
          max={jourLocal(new Date())}
          value={tva.deposeeLe}
          onChange={(e) => tva.setDeposeeLe(e.target.value)}
          className={cn(CHAMP, "num")}
        />
      </label>
    </>
  );
}
