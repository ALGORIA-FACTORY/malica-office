/**
 * La réévaluation à la clôture d'une facture en devise (25 décembre 2026, maquette « Retenue et
 * clôture en devise ») : sous ses règlements, et la liste des factures qui l'attendent sur la fiche
 * du client. La base calcule ; la comptabilité inscrit, ou annule par l'écriture inverse.
 */
import type { CompteDuPlan, ReevaluationDeCloture } from "@malica/socle/ports/repositories";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { CoursDeCloture } from "@/components/malica/cours-de-change";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { LignesDEcriture } from "@/components/malica/lignes-d-ecriture";
import { usePeutSuperviser } from "@/hooks/use-mon-acces";
import { useI18n } from "@/i18n";
import { direUnRefus, texteDeLErreur } from "@/lib/erreur-lisible";
import { dateEnChiffres, montant, montantEtDevise } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";

const OU = "components/malica/reevaluation-a-la-cloture";

export function ReevaluationALaCloture({
  pieceId,
  reevaluation: r,
  plan,
}: {
  pieceId: string;
  reevaluation: ReevaluationDeCloture;
  plan: readonly CompteDuPlan[];
}) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const peutSuperviser = usePeutSuperviser(r.dossier);
  const relire = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["reevaluation", pieceId] }),
      qc.invalidateQueries({ queryKey: ["reglement"] }),
      qc.invalidateQueries({ queryKey: ["pieces-a-reevaluer", r.dossier] }),
    ]);
  const agir = useMutation({
    mutationFn: () =>
      r.ecritureId
        ? office().office.annulerLaReevaluation(pieceId, r.cloture)
        : office().office.inscrireLaReevaluation(pieceId, r.cloture, r.valeurApres ?? ""),
    onSettled: relire,
  });
  const enLivres = (v: string) => montantEtDevise(montant(v, locale), r.versDevise);
  const achat = r.sens === "facture_achat";
  const e = r.ecart;
  // Une perte : la dette monte, ou la créance baisse.
  const effetSurLeTiers = achat
    ? e?.cas === "perte"
      ? "cab.cloture.detteMonte"
      : "cab.cloture.detteBaisse"
    : e?.cas === "perte"
      ? "cab.cloture.creanceBaisse"
      : "cab.cloture.creanceMonte";
  const tiersAuDebit = e?.cas === "gain";
  const reserve = peutSuperviser.data === false;

  return (
    <section className="grid gap-3" aria-labelledby="reevaluation-titre">
      <CoursDeCloture pieceId={pieceId} reevaluation={r} onRelu={relire} />
      <div className="cb-rv-carte">
        <div className="cb-rv-tete">
          <h3 id="reevaluation-titre" className="cb-surtitre-maj">
            {t("cab.cloture.titre", { date: dateEnChiffres(r.cloture, locale) })}
          </h3>
          <span className="cb-etiq" data-ton={r.ecritureId ? "ok" : "am"}>
            {t(r.ecritureId ? "cab.cloture.inscrite" : "cab.review.reglement.aInscrire")}
          </span>
        </div>
        <p className="cb-ecr-sens-note num">
          {t("cab.cloture.reste", {
            montant: montantEtDevise(montant(r.montantOrigine, locale), r.devise),
          })}
        </p>
        <p className="cb-ecr-sens-note num">
          {t("cab.cloture.avant", { montant: enLivres(r.valeurAvant) })}
        </p>
        {r.valeurApres === null ? null : (
          <p className="cb-ecr-sens-note num">
            {t("cab.cloture.apres", { montant: enLivres(r.valeurApres) })}
          </p>
        )}
        {e ? (
          <LignesDEcriture
            plan={plan}
            locale={locale}
            lignes={[
              {
                compte: e.compteAuDebit,
                libelle: "",
                debit: e.montant,
                credit: "0",
                sens: tiersAuDebit ? effetSurLeTiers : null,
              },
              {
                compte: e.compteAuCredit,
                libelle: "",
                debit: "0",
                credit: e.montant,
                sens: tiersAuDebit ? null : effetSurLeTiers,
              },
            ]}
          />
        ) : null}
        <p className="cb-ecr-sens-note">
          {t(r.ecritureId ? "cab.cloture.suite" : "cab.cloture.longTerme")}
        </p>
        {r.raison || reserve ? (
          <p className="my-2 text-[12px] text-signal-warn">
            {direUnRefus(r.raison ?? "refus.supervision.reservee")}
          </p>
        ) : (
          <div className="cb-rv-pied">
            {r.ecritureId ? (
              <span className="cb-ecr-sens-note">{t("cab.cloture.annulerNote")}</span>
            ) : null}
            <button
              type="button"
              disabled={agir.isPending}
              onClick={() => agir.mutate()}
              className={r.ecritureId ? "cb-btn-fin ms-auto" : "cb-geste ms-auto"}
              data-plein={r.ecritureId ? undefined : ""}
            >
              {agir.isPending
                ? t("common.loading")
                : t(r.ecritureId ? "cab.cloture.annuler" : "cab.review.reglement.inscrire")}
            </button>
          </div>
        )}
        {agir.isError ? (
          <p role="alert" className="mt-1 text-[11.5px] text-signal-stop">
            {texteDeLErreur(agir.error, OU, t("common.error"))}
          </p>
        ) : null}
      </div>
    </section>
  );
}

/** Sur la fiche du client : les factures en devise que la dernière clôture laisse à réévaluer, ou la date qui manque. */
export function PiecesAReevaluer({ dossierId }: { dossierId: string }) {
  const { t, locale } = useI18n();
  const pieces = useQuery({
    queryKey: ["pieces-a-reevaluer", dossierId],
    queryFn: () => office().office.piecesAReevaluer(dossierId),
  });
  if (pieces.isError)
    return (
      <section className="cb-dos-carte">
        <LectureEnEchec lectures={[pieces]} ou={OU} />
      </section>
    );
  const premiere = pieces.data?.[0];
  if (!premiere) return null;
  return (
    <section className="cb-dos-carte">
      <header className="cb-dos-carte-tete">
        <h2>
          {premiere.cloture
            ? t("cab.dos.cloture.titre", { date: dateEnChiffres(premiere.cloture, locale) })
            : t("cab.dos.cloture.sansDate")}
        </h2>
        <span className="cb-etiq num" data-ton="am">
          {pieces.data?.length}
        </span>
      </header>
      {premiere.cloture ? null : (
        <p className="cb-note">{direUnRefus("refus.exercice.cloture_inconnue")}</p>
      )}
      <ul className="grid gap-2">
        {pieces.data?.map((p) => (
          <li key={p.pieceId}>
            <Link
              to="/cabinet/piece/$pieceId"
              params={{ pieceId: p.pieceId }}
              className="flex min-h-[44px] items-center justify-between gap-3 text-[14px]"
            >
              <span className="min-w-0">
                <span className="block truncate" dir="auto">
                  {p.tiers ?? t("cab.review.document")}
                </span>
                {p.reference ? (
                  <span className="num block truncate text-[12px] text-muted-foreground">
                    {p.reference}
                  </span>
                ) : null}
              </span>
              <span className="num shrink-0" dir="ltr">
                {montantEtDevise(montant(p.montant, locale), p.devise)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
