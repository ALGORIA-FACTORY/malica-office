/**
 * La TVA d'un dossier, mois par mois (maquette validée le 27 décembre 2026).
 *
 * La comptabilité fixe chaque mois ici : le calcul des seules pièces cochées, le crédit repris du
 * mois d'avant, et la fenêtre d'Échéances, où le PDF est obligatoire. Un mois déposé montre les
 * montants déposés, son PDF, et se rectifie.
 */
import type { DeclarationDeTva, Echeance } from "@malica/socle/ports/repositories";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { useId, useState } from "react";

import { DeposerUnDocument } from "@/components/malica/deposer-un-document";
import { DocumentDUnePiece } from "@/components/malica/document-d-une-piece";
import { FenetreDuGeste } from "@/components/malica/fenetre-du-geste";
import { PiecesDeLaDeclaration } from "@/components/malica/montants-de-tva";
import { EtatDuLivre, type TonDuLivre } from "@/components/malica/page-de-livre";
import { useTvaADeclarer } from "@/hooks/use-declarations-de-tva";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { jourEtMois, montant } from "@/lib/lisible";
import { moisDeTva, tvaDuCalcul, tvaDuMois } from "@/lib/tva-declaree";

const OU = "components/malica/tva-mois-par-mois";

const nomDuMois = (mois: string, locale: string, annee: boolean) =>
  new Intl.DateTimeFormat(locale, {
    month: "long",
    ...(annee ? { year: "numeric" } : {}),
    timeZone: "UTC",
  }).format(new Date(`${mois}-01T00:00:00Z`));

export function TvaMoisParMois({
  client,
  echeances,
  declarations,
  periode,
  moisCourant,
  enArchive,
  onLignes,
}: {
  client: { id: string; nom: string };
  echeances: readonly Echeance[];
  declarations: readonly DeclarationDeTva[];
  /** Le mois choisi dans l'en-tête du dossier : ouvert d'abord. */
  periode: string;
  moisCourant: string;
  /** Mandat terminé : les états se relisent, rien ne se fixe. */
  enArchive: boolean;
  /** Le réglage des lignes du formulaire ; nul : pas encore lu. */
  onLignes: (() => void) | null;
}) {
  const { t, locale } = useI18n();
  const ids = useId();
  const [ouvert, setOuvert] = useState<string | null>(periode);
  const [depot, setDepot] = useState<string | null>(null);
  const [pdf, setPdf] = useState<{ pieceId: string; titre: string } | null>(null);
  const annee = periode.slice(0, 4);
  const mois = moisDeTva(echeances, periode, moisCourant);

  const etatDe = (e: Echeance & { period: string }): { mot: string; ton?: TonDuLivre } =>
    e.tvaARevoir
      ? {
          mot: t(
            e.tvaARevoir === "credit"
              ? "cab.echeances.state.credit"
              : "cab.echeances.state.rectificative",
          ),
          ton: "am",
        }
      : e.status === "fait"
        ? {
            mot: t(e.depotPieceId ? "cab.echeances.state.deposee" : "cab.echeances.state.fait"),
            ton: "ok",
          }
        : e.status === "en_retard"
          ? { mot: t("cab.echeances.state.retard"), ton: "ko" }
          : e.period > moisCourant
            ? { mot: t("cab.dos.tva.aVenir") }
            : { mot: t("cab.dos.tva.avant", { date: jourEtMois(e.dueDate, locale) }), ton: "am" };

  return (
    <section className="cb-dos-carte">
      <header className="cb-dos-carte-tete">
        <h2>{t("cab.dos.tva.titre")}</h2>
        <span className="num cb-note">{annee}</span>
      </header>
      {mois.length === 0 ? (
        <p className="cb-note">{t("cab.dos.tva.vide")}</p>
      ) : (
        <ul className="cb-dos-tva-mois">
          {mois.map((e) => {
            const nom = nomDuMois(e.period, locale, !e.period.startsWith(annee));
            const etat = etatDe(e);
            const pastille = etat.ton ? (
              <EtatDuLivre ton={etat.ton}>{etat.mot}</EtatDuLivre>
            ) : (
              <span className="cb-note">{etat.mot}</span>
            );
            if (enArchive || e.period > moisCourant)
              return (
                <li key={e.period}>
                  <p>
                    <span>{nom}</span>
                    {pastille}
                  </p>
                </li>
              );
            const deplie = ouvert === e.period;
            return (
              <li key={e.period}>
                <button
                  type="button"
                  aria-expanded={deplie}
                  aria-controls={`${ids}-${e.period}`}
                  onClick={() => setOuvert(deplie ? null : e.period)}
                >
                  <span>{nom}</span>
                  {pastille}
                  <ChevronDown className="h-4 w-4 shrink-0" aria-hidden />
                </button>
                {deplie ? (
                  <div id={`${ids}-${e.period}`}>
                    <MoisDeTva
                      clientId={client.id}
                      echeance={e}
                      declarations={declarations}
                      onFixer={() => setDepot(e.id)}
                      onPdf={(pieceId) =>
                        setPdf({
                          pieceId,
                          titre: `${e.label} · ${nomDuMois(e.period, locale, true)}`,
                        })
                      }
                    />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {onLignes && !enArchive ? (
        <button type="button" className="cb-dos-tva-lignes" onClick={onLignes}>
          {t("cab.dos.tva.lignes")}
        </button>
      ) : null}
      {depot ? (
        <DeposerUnDocument
          clients={[client]}
          echeances={echeances}
          clientId={client.id}
          echeanceId={depot}
          onFermer={() => setDepot(null)}
          onDepose={() => setDepot(null)}
        />
      ) : null}
      {pdf ? (
        <FenetreDuGeste large titre={pdf.titre} onFermer={() => setPdf(null)}>
          <DocumentDUnePiece pieceId={pdf.pieceId} label={pdf.titre} />
        </FenetreDuGeste>
      ) : null}
    </section>
  );
}

/** Un mois ouvert : ses montants, déposés ou calculés, et le geste qui le fixe. */
function MoisDeTva({
  clientId,
  echeance,
  declarations,
  onFixer,
  onPdf,
}: {
  clientId: string;
  echeance: Echeance & { period: string };
  declarations: readonly DeclarationDeTva[];
  onFixer: () => void;
  onPdf: (pieceId: string) => void;
}) {
  const { t, locale } = useI18n();
  const depose = echeance.status === "fait";
  const lecture = useTvaADeclarer(clientId, echeance.period);
  if (lecture.isError)
    return (
      <p role="alert" className="cb-note" data-ton="ko">
        {texteDeLErreur(lecture.error, OU, t("common.error"))}
      </p>
    );
  const calcul = lecture.data;
  if (!calcul) return <p className="cb-note">{t("common.loading")}</p>;

  const { declaration, solde, ...duMois } = tvaDuMois(
    echeance.period,
    tvaDuCalcul(calcul),
    declarations,
    calcul.decimales,
  );
  const credit = declaration ? declaration.creditAnterieur : calcul.credit;
  const rendu = (v: string | null) => (v === null ? "—" : montant(v.replace(/^-/, ""), locale));
  // Marqué fait avant que Malica garde les montants : le calcul n'est pas ce qui a été déposé.
  const inconnue = depose && declaration === null;
  return (
    <div className="cb-dos-tva-corps">
      {inconnue ? (
        <p className="cb-note">{t("cab.dos.tva.montantsInconnus")}</p>
      ) : (
        <dl className="cb-dos-tva">
          <div>
            <dt>{t("cab.dos.tva.collectee")}</dt>
            <dd className="num">{rendu(duMois.collectee)}</dd>
          </div>
          <div>
            <dt>{t("cab.dos.tva.deductible")}</dt>
            <dd className="num">{rendu(duMois.deductible)}</dd>
          </div>
          <div>
            <dt>{t("cab.tva.credit")}</dt>
            <dd className="num">{rendu(credit)}</dd>
          </div>
          <div data-total="">
            <dt>{t(solde?.startsWith("-") ? "cab.tva.aReporter" : "cab.dos.tva.aPayer")}</dt>
            <dd className="num">{rendu(solde)}</dd>
          </div>
          {calcul.tvaRetenue ? (
            <div>
              <dt>{t("tva.retenue.enPlus")}</dt>
              <dd className="num">{montant(calcul.tvaRetenue, locale)}</dd>
            </div>
          ) : null}
        </dl>
      )}
      {declaration ? (
        <p className="cb-note">
          {t(declaration.version > 1 ? "cab.dos.tva.rectifieePar" : "cab.dos.tva.fixeePar", {
            date: jourEtMois(declaration.deposeeLe, locale),
            nom: declaration.parNom ?? "—",
          })}
        </p>
      ) : null}
      {depose ? null : <PiecesDeLaDeclaration calcul={calcul} />}
      {!depose && calcul.horsDuCalcul > 0 ? (
        <p className="cb-note" data-ton="am">
          {t("cab.tva.horsDuCalcul", { count: calcul.horsDuCalcul })}
        </p>
      ) : null}
      <div className="cb-dos-tva-gestes">
        {depose && echeance.depotPieceId ? (
          <button type="button" className="cb-bouton" onClick={() => onPdf(echeance.depotPieceId!)}>
            {t("cab.dos.tva.pdf")}
          </button>
        ) : null}
        <button
          type="button"
          className="cb-bouton"
          data-plein={!depose || echeance.tvaARevoir ? "" : undefined}
          onClick={onFixer}
        >
          {depose
            ? t("cab.dos.tva.rectifier")
            : t("cab.dos.tva.fixer", { mois: nomDuMois(echeance.period, locale, false) })}
        </button>
      </div>
    </div>
  );
}
