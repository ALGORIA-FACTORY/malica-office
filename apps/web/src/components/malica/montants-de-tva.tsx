/**
 * Les montants d'une déclaration de TVA, dans la fenêtre du dépôt (maquette validée le
 * 27 décembre 2026) : le calcul de Malica à côté de ce qui est écrit sur le PDF.
 *
 * Le calcul vient du serveur, sur les seules pièces cochées. La comptabilité confirme ou corrige ;
 * un écart s'explique. Un crédit que Malica ne connaît pas se saisit : aucun zéro n'est inventé.
 */
import type { MontantsDeTva, TvaADeclarer } from "@malica/socle/ports/repositories";
import { saisieDecimale } from "@malica/socle/saisie-decimale";
import { estNul, sommeDecimale } from "@malica/socle/somme-decimale";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";

import { CHAMP, ETIQUETTE } from "@/components/malica/dessin-de-fenetre";
import { useTvaADeclarer } from "@/hooks/use-declarations-de-tva";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { dateEnChiffres, jourLocal, montant, montantASaisir } from "@/lib/lisible";
import { cn } from "@/lib/utils";

const OU = "components/malica/montants-de-tva";
const LIGNES = [
  ["collectee", "pme.tva.collectee"],
  ["deductible", "pme.tva.deductible"],
  ["credit", "cab.tva.credit"],
] as const;
type Ligne = (typeof LIGNES)[number][0];

const oppose = (v: string) => (v.startsWith("-") ? v.slice(1) : `-${v}`);

interface Saisie {
  pour: string;
  montants?: Partial<Record<Ligne, string>>;
  motif?: string;
  deposeeLe?: string;
}

/** Ce que la fenêtre montre et ce qu'elle enverra ; `aEnvoyer` nul : il manque quelque chose. */
export function useMontantsDeTva(clientId: string, periode: string | null) {
  const { locale } = useI18n();
  // Ce qui est saisi vaut pour cette déclaration : une autre société ou un autre mois repart du calcul.
  const pour = `${clientId}/${periode}`;
  const [saisie, setSaisie] = useState<Saisie>({ pour });
  const {
    montants: saisis = {},
    motif = "",
    deposeeLe = jourLocal(new Date()),
  }: Partial<Saisie> = saisie.pour === pour ? saisie : {};
  const noter = (change: (s: Saisie) => Partial<Saisie>) =>
    setSaisie((s) => {
      const ici = s.pour === pour ? s : { pour };
      return { ...ici, ...change(ici) };
    });
  const lecture = useTvaADeclarer(clientId, periode);
  const calcul = lecture.data ?? null;
  const decimales = calcul?.decimales ?? 0;
  const affiche = (l: Ligne) =>
    saisis[l] ?? (calcul?.[l] == null ? "" : montantASaisir(calcul[l], locale));
  const lus = calcul
    ? LIGNES.map(([l]) => saisieDecimale(affiche(l))).filter((v): v is string => v !== null)
    : [];
  const net = (v: readonly (string | null)[]) =>
    v.length === LIGNES.length && v.every((x) => x !== null)
      ? sommeDecimale([v[0]!, oppose(v[1]!), oppose(v[2]!)], decimales)
      : null;
  const complet = lus.length === LIGNES.length;
  const ecart =
    calcul !== null &&
    complet &&
    LIGNES.some(
      ([l], i) =>
        calcul[l] !== null &&
        !estNul(sommeDecimale([lus[i]!, oppose(calcul[l])], decimales), decimales),
    );
  const aEnvoyer: MontantsDeTva | null =
    calcul && complet && deposeeLe && (!ecart || motif.trim())
      ? {
          collectee: lus[0]!,
          deductible: lus[1]!,
          credit: lus[2]!,
          motif: ecart ? motif.trim() : null,
          deposeeLe,
        }
      : null;
  return {
    periode,
    lecture,
    calcul,
    affiche,
    saisir: (l: Ligne, v: string) => noter((s) => ({ montants: { ...s.montants, [l]: v } })),
    netCalcule: calcul && net(LIGNES.map(([l]) => calcul[l])),
    netDeclare: net(lus),
    complet,
    ecart,
    motif,
    setMotif: (v: string) => noter(() => ({ motif: v })),
    deposeeLe,
    setDeposeeLe: (v: string) => noter(() => ({ deposeeLe: v })),
    aEnvoyer,
  };
}

/** Les pièces de la déclaration : combien sont cochées, et lesquelles ne le sont pas. */
export function PiecesDeLaDeclaration({ calcul }: { calcul: TvaADeclarer }) {
  const { t, locale } = useI18n();
  const cochees = t("cab.tva.cochees", { count: calcul.pieces.length });
  if (calcul.aCocher.length === 0) return <p className="cb-note">{cochees}</p>;
  return (
    <details className="cb-tva-a-cocher">
      <summary>
        {cochees} · {t("cab.tva.nonCochees", { count: calcul.aCocher.length })}
      </summary>
      <ul>
        {calcul.aCocher.map((p) => (
          <li key={p.pieceId}>
            <Link to="/cabinet/piece/$pieceId" params={{ pieceId: p.pieceId }}>
              <span className="min-w-0 truncate" dir="auto">
                {p.libelle}
              </span>
              <span className="num">{dateEnChiffres(p.jour, locale)}</span>
              <span className="num">{montant(p.montant, locale)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </details>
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
              <th scope="row" id={`${ids}-${l}`}>
                {t(cle)}
              </th>
              <td className="num">{calcul[l] === null ? "—" : montant(calcul[l], locale)}</td>
              <td>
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
              </td>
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
        </tfoot>
      </table>
      {calcul.horsDuCalcul > 0 ? (
        <p className="cb-note" data-ton="am">
          {t("cab.tva.horsDuCalcul", { count: calcul.horsDuCalcul })}
        </p>
      ) : null}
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
