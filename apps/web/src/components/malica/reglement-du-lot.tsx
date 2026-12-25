/**
 * « Déjà payées ? » : un moyen pour le lot, et l'exception pièce par pièce.
 *
 * Étape 7 de « Ajouter des pièces » (maquette du 25 décembre 2026). Un mois d'achats au comptoir
 * est presque toujours d'un seul moyen ; la pièce qui ne l'est pas se décoche, et garde son
 * règlement ouvert sur sa fiche. Le montant n'est ni saisi ni envoyé : la base inscrit ce qui
 * reste dû de chaque pièce, dans sa devise.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import type { PieceLue } from "@malica/socle/ports/repositories";
import { lireUnRefus } from "@malica/socle/refus-a-dire";

import { usePme } from "@/components/malica/pme-context";
import { useNomDeLaPiece } from "@/hooks/use-nom-de-la-piece";
import { clePiecesLues } from "@/hooks/use-pieces-lues";
import { useI18n } from "@/i18n";
import { texteDeLErreur, vientDeNous } from "@/lib/erreur-lisible";
import { montant } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";

const OU = "components/malica/reglement-du-lot";
/** Le code du référentiel qui dit « rien n'est payé » : ce n'est pas un moyen. */
const NON_PAYE = "non_paye";

/** Rien ne reste dû (déjà réglée, ou un avoir couvre tout) : on passe à la suivante. */
const DEJA_SOLDE = "refus.paiement.deja_solde";
/** Ce que la base ne tranche pas sans la personne : la pièce se règle sur sa fiche. */
const SUR_LA_FICHE: readonly string[] = [
  "refus.paiement.montant_requis",
  "refus.paiement.en_double",
  "refus.paiement.reglement_en_autre_devise",
];

/** Ce que le bilan redit du règlement. */
export interface ReglementInscrit {
  moyen: string;
  talon: boolean;
  /** Les pièces laissées à leur fiche. */
  surLaFiche: number;
}

export function ReglementDuLot({
  pieces,
  total,
  onPasEncore,
  onInscrit,
}: {
  /** Les pièces du lot dont le type se règle. */
  pieces: readonly PieceLue[];
  /** Toutes les pièces du lot, pour dire combien se règlent. */
  total: number;
  onPasEncore: () => void;
  onInscrit: (r: ReglementInscrit) => void;
}) {
  const { t, locale } = useI18n();
  const pme = usePme();
  const qc = useQueryClient();
  const nomDeLaPiece = useNomDeLaPiece();
  const [oui, setOui] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const [reference, setReference] = useState("");
  const [pasPayees, setPasPayees] = useState<ReadonlySet<string>>(() => new Set());

  // Les moyens du pack AU JOUR : le référentiel est versionné, et dit seul ce que chacun exige.
  const moyens = useQuery({
    queryKey: ["moyens-de-paiement", pme.packId, locale],
    enabled: !!pme.packId,
    queryFn: () =>
      office().referential.moyensDePaiement(
        pme.packId!,
        locale,
        new Date().toISOString().slice(0, 10),
      ),
  });
  const moyen = (moyens.data ?? []).find((m) => m.code === code) ?? null;
  const payees = pieces.filter((p) => !pasPayees.has(p.id));
  const dit = reference.trim();

  const payer = useMutation({
    mutationFn: async (): Promise<ReglementInscrit> => {
      if (!pme.packId || !moyen) throw new Error(t("common.error"));
      /*
       * Chaque règlement est sa propre transaction : rejouer le lot après une panne finit le
       * travail, une pièce déjà soldée est sautée. « Rien ne bloque » : ce que la base ne tranche
       * pas (aucun total prouvé, un règlement en double) est mis de côté, et les autres passent.
       */
      let surLaFiche = 0;
      for (const p of payees) {
        if (p.total === null) {
          surLaFiche += 1;
          continue;
        }
        try {
          await office().capture.enregistrerPaiement({
            pieceId: p.id,
            packId: pme.packId,
            moyenCode: moyen.code,
            devise: p.devise ?? pme.currency,
            reference: moyen.exigeReference ? dit : null,
          });
        } catch (e) {
          if (!vientDeNous(e)) throw e;
          const { cle } = lireUnRefus(e.message);
          if (cle === DEJA_SOLDE) continue;
          if (!SUR_LA_FICHE.includes(cle)) throw e;
          surLaFiche += 1;
        }
      }
      return { moyen: moyen.libelle, talon: moyen.exigeJustificatif, surLaFiche };
    },
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: clePiecesLues(pme.tenantId) });
      onInscrit(r);
    },
  });

  return (
    <>
      <h1 className="c-titre">{t("pme.capture.pay.titre", { count: pieces.length })}</h1>
      <p className="c-sous">{t("pme.capture.pay.seReglent", { count: pieces.length, total })}</p>
      {payer.isError ? (
        <div className="flag" role="alert">
          <i />
          <span>{texteDeLErreur(payer.error, OU, t("common.error"))}</span>
        </div>
      ) : null}
      <div className="c-seg">
        <button
          type="button"
          aria-pressed={oui}
          className={oui ? "on" : undefined}
          onClick={() => setOui(true)}
        >
          {t("pme.capture.pay.oui")}
        </button>
        <button type="button" onClick={onPasEncore}>
          {t("pme.capture.pay.pasEncore")}
        </button>
      </div>

      {oui ? (
        <>
          <div className="c-puces" role="group" aria-label={t("pme.paiement.moyen")}>
            {(moyens.data ?? [])
              .filter((m) => m.code !== NON_PAYE)
              .map((m) => (
                <button
                  type="button"
                  key={m.code}
                  aria-pressed={code === m.code}
                  className={code === m.code ? "on" : undefined}
                  onClick={() => {
                    setCode(m.code);
                    setReference("");
                  }}
                >
                  {m.libelle}
                </button>
              ))}
          </div>
          {moyen?.exigeReference ? (
            <div className="ch">
              <span className="t">{t("pme.capture.pay.referenceLabel")}</span>
              <input
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                aria-label={t("pme.capture.pay.reference.aria")}
              />
            </div>
          ) : null}
          {moyen?.exigeJustificatif ? <p className="c-sous">{t("pme.capture.pay.talon")}</p> : null}
          {/* Une seule pièce : « Oui » l'a déjà dit, il n'y a pas d'exception à faire. */}
          {pieces.length > 1 ? (
            <div className="c-lignes" role="group" aria-label={t("pme.capture.pay.lesquelles")}>
              {pieces.map((p) => {
                const payee = !pasPayees.has(p.id);
                return (
                  <button
                    type="button"
                    key={p.id}
                    aria-pressed={payee}
                    onClick={() =>
                      setPasPayees((avant) => {
                        const apres = new Set(avant);
                        if (!apres.delete(p.id)) apres.add(p.id);
                        return apres;
                      })
                    }
                  >
                    <span className="nom">
                      <b>{nomDeLaPiece(p)}</b>
                      {p.total !== null ? (
                        <small>
                          {montant(p.total, locale)} {p.devise ?? pme.currency}
                        </small>
                      ) : null}
                    </span>
                    <span className={payee ? "et ok" : "et"}>
                      {t(payee ? "pme.capture.pay.payee" : "pme.capture.pay.pasEncore")}
                    </span>
                    <span className="coche" aria-hidden>
                      <svg viewBox="0 0 24 24" className="g">
                        <path d="M4.5 12.5l4.5 4.5 10-10" />
                      </svg>
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}
          <div className="go">
            <button
              type="button"
              className="pr"
              disabled={
                moyen === null ||
                payees.length === 0 ||
                (moyen.exigeReference && dit === "") ||
                payer.isPending
              }
              onClick={() => payer.mutate()}
            >
              {payer.isPending ? t("common.loading") : t("pme.capture.pay.enregistrer")}
            </button>
          </div>
        </>
      ) : null}
    </>
  );
}
