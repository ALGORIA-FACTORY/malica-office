/**
 * Ce qu'une ligne du relevé inscrit pour ses factures : l'écriture de chaque règlement, telle que le
 * serveur la composerait, et la retenue à la source quand la facture en demande une. « Valider »
 * n'ouvre que lorsque tout est dit et que les montants font exactement la ligne.
 */
import type { ReglementAInscrire } from "@malica/socle/ports/repositories";
import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";

import {
  RetenueDuReglement,
  SAISIE_DE_RETENUE_VIDE,
  type SaisieDeRetenue,
} from "@/components/malica/retenue-du-reglement";
import { useI18n } from "@/i18n";
import { direUnRefus, texteDeLErreur } from "@/lib/erreur-lisible";
import { dateEnChiffres, montant } from "@/lib/lisible";
import {
  qualifierLaFacture,
  reglementsAQualifier,
  repartirAvecRetenues,
  retenueDeLaLigne,
  type FactureQualifiee,
} from "@/lib/reglements-de-la-ligne";
import { office } from "@/verticals/malica-office/composition";
import {
  cleDeLaFacture,
  type FactureOuverte,
} from "@malica/socle/engines/banque/reglement-de-ligne";
import type { QualificationDeRetenue } from "@malica/socle/use-cases/retenue-au-reglement";
import { estNul } from "@malica/socle/somme-decimale";

/** Une facture, comme on la nomme : son numéro et son tiers, sinon sa date. */
export const nomDeLaFacture = (f: FactureOuverte, locale: string): string =>
  [f.reference, f.tiers].filter(Boolean).join(" · ") || dateEnChiffres(f.date, locale);

/** Ce que la ligne fait d'elle : régler une facture, ou rembourser un avoir. */
export const ceQueLaLigneRegle = (
  f: FactureOuverte,
  locale: string,
  t: ReturnType<typeof useI18n>["t"],
): string =>
  f.avoir
    ? t("cab.banque.reglement.rembourse", { avoir: nomDeLaFacture(f, locale) })
    : t("cab.banque.reglement.propose", { facture: nomDeLaFacture(f, locale) });

/** Les lignes d'une écriture : compte, libellé, sens, montant. */
export function LignesDeLEcriture({
  lignes,
}: {
  lignes: ReadonlyArray<{ account_code: string; libelle?: string; debit: string; credit: string }>;
}) {
  const { t, locale } = useI18n();
  return (
    <ul className="cb-fen-liste">
      {lignes.map((x, i) => (
        <li key={i}>
          <span>
            <span className="num">{x.account_code}</span>
            {x.libelle ? ` · ${x.libelle}` : ""}
          </span>
          <span className="num">
            {estNul(x.debit)
              ? `${t("cab.jdj.col.credit")} ${montant(x.credit, locale)}`
              : `${t("cab.jdj.col.debit")} ${montant(x.debit, locale)}`}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function ReglementsDeLaLigne({
  ligne,
  factures,
  operation,
  decimales,
  corrige,
  enCours,
  autreGeste,
  onValider,
}: {
  ligne: { id: string; montant: string };
  /** Dans l'ordre où elles sont servies : la dernière reçoit ce qui reste de la ligne. */
  factures: readonly FactureOuverte[];
  operation: string | null;
  decimales: number;
  corrige: boolean;
  enCours: boolean;
  autreGeste: ReactNode;
  onValider: (reglements: ReglementAInscrire[]) => void;
}) {
  const { t, locale } = useI18n();
  const [saisies, setSaisies] = useState<ReadonlyMap<string, SaisieDeRetenue>>(new Map());
  const [qualifiees, setQualifiees] = useState<ReadonlyMap<string, FactureQualifiee>>(new Map());
  const parts = repartirAvecRetenues(ligne.montant, factures, qualifiees, decimales);
  const demande = {
    ligneId: ligne.id,
    operation,
    corrige,
    reglements: parts?.reglements ?? reglementsAQualifier(factures, qualifiees),
  };
  const apercu = useQuery({
    queryKey: ["apercu-des-reglements", demande],
    queryFn: () => office().banque.apercuDesReglements(demande),
    staleTime: 0,
    retry: false,
  });
  const propositions = apercu.data ?? [];
  const juste = parts !== null && estNul(parts.reste, decimales);
  const pret =
    juste &&
    propositions.length > 0 &&
    propositions.every((p) => p.ok && p.retenue.cas !== "a_confirmer");
  return (
    <>
      {factures.map((f, i) => {
        const p = propositions[i];
        if (!p) return null;
        const cle = cleDeLaFacture(f);
        const saisie = saisies.get(cle) ?? SAISIE_DE_RETENUE_VIDE;
        const qualification = qualifiees.get(cle)?.qualification;
        const qualifier = (q: QualificationDeRetenue | undefined) =>
          setQualifiees((m) => {
            const suite = new Map(m);
            if (q && p.ok) suite.set(cle, qualifierLaFacture(p, q, decimales));
            else suite.delete(cle);
            return suite;
          });
        // Un règlement déclaré ne dit pas la part qu'il éteint : la facture entière d'abord.
        const brut = p.ok ? ((f.paiementId ? p.ttc : f.reste) ?? f.reste) : f.reste;
        return (
          <div key={cle} className="flex min-w-0 flex-col gap-2">
            {factures.length > 1 ? (
              <p className="cb-fen-rubrique">
                <bdi>{nomDeLaFacture(f, locale)}</bdi>
              </p>
            ) : null}
            {p.ok ? (
              <>
                <RetenueDuReglement
                  r={p}
                  base={brut}
                  lue={p.retenueLue ?? retenueDeLaLigne(p, brut, decimales)}
                  saisie={saisie}
                  onSaisie={(s) => setSaisies((m) => new Map(m).set(cle, s))}
                  qualification={qualification}
                  onQualifier={qualifier}
                />
                {p.retenue.cas === "a_confirmer" ? (
                  <p className="cb-fen-note">
                    {t(
                      saisie.justification.trim()
                        ? "cab.retenue.manqueVerification"
                        : "cab.retenue.manqueJustification",
                    )}
                  </p>
                ) : parts ? (
                  <LignesDeLEcriture lignes={p.ecriture.lignes} />
                ) : null}
              </>
            ) : (
              <p role="alert" className="cb-fen-alerte">
                {direUnRefus(p.raison)}
              </p>
            )}
            {!p.ok && qualification ? (
              <button type="button" className="cb-bouton" onClick={() => qualifier(undefined)}>
                {t("cab.retenue.edit")}
              </button>
            ) : null}
          </div>
        );
      })}
      {apercu.isFetching ? (
        <p role="status" className="cb-fen-note">
          {t("common.loading")}
        </p>
      ) : null}
      {apercu.isError ? (
        <p role="alert" className="cb-fen-alerte">
          {texteDeLErreur(apercu.error, "components/reglements-de-la-ligne", t("common.error"))}
        </p>
      ) : null}
      {juste && factures.length === 1 ? null : (
        <p>
          <span className="cb-etiq" data-ton={juste ? "ok" : "nu"} aria-live="polite">
            {parts === null
              ? t("refus.banque.factures_montant")
              : juste
                ? t("cab.banque.factures.juste")
                : t("cab.banque.manque.ecart", { montant: montant(parts.reste, locale) })}
          </span>
        </p>
      )}
      <div className="cb-saisie-pied">
        {autreGeste}
        <button
          type="button"
          className="cb-bouton"
          data-plein=""
          disabled={!pret || enCours}
          onClick={() => parts && onValider(parts.reglements)}
        >
          {t(corrige ? "cab.banque.corriger" : "cab.banque.valider")}
        </button>
      </div>
    </>
  );
}
