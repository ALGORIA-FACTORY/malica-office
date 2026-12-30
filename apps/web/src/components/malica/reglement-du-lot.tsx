/**
 * « Déjà payées ? » : un moyen pour le lot, et l'exception pièce par pièce.
 *
 * Étape 7 de « Ajouter des pièces » (maquette du 25 décembre 2026). Un mois d'achats au comptoir
 * est presque toujours d'un seul moyen ; la pièce qui ne l'est pas se décoche, et garde son
 * règlement ouvert sur sa fiche. Le montant n'est ni saisi ni envoyé : la base inscrit ce qui
 * reste dû de chaque pièce, dans sa devise. La date, elle, se voit et se change.
 *
 * Une vente s'encaisse, elle ne se paie pas : les mots suivent le sens des pièces.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import type { PieceLue } from "@malica/socle/ports/repositories";
import { lireUnRefus } from "@malica/socle/refus-a-dire";

import { ChampDeDate } from "@/components/malica/champ-de-date";
import { FeuilleDuJustificatif } from "@/components/malica/feuille-du-justificatif";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { usePme } from "@/components/malica/pme-context";
import { useNomDeLaPiece } from "@/hooks/use-nom-de-la-piece";
import { usePackDuPays } from "@/hooks/use-pack-du-pays";
import { clePiecesLues } from "@/hooks/use-pieces-lues";
import { useI18n } from "@/i18n";
import { texteDeLErreur, vientDeNous } from "@/lib/erreur-lisible";
import { jourLocal, montant } from "@/lib/lisible";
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
  /** Un justificatif est attendu et n'est pas encore joint. */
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
  const aujourdHui = jourLocal(new Date());
  const [payeLe, setPayeLe] = useState(aujourdHui);
  /** Le règlement d'une seule pièce attend son justificatif : la feuille s'ouvre avant le bilan. */
  const [aJoindre, setAJoindre] = useState<{
    piece: PieceLue;
    paiementId: string;
    bilan: ReglementInscrit;
  } | null>(null);
  const [pasPayees, setPasPayees] = useState<ReadonlySet<string>>(() => new Set());

  // Les moyens du pack AU JOUR : le référentiel est versionné, et dit seul ce que chacun exige.
  const moyens = useQuery({
    queryKey: ["moyens-de-paiement", pme.packId, locale],
    enabled: !!pme.packId,
    queryFn: () => office().referential.moyensDePaiement(pme.packId!, locale, aujourdHui),
  });
  // Sans le pack du pays, la liste des moyens ne part pas : son échec est aussi le nôtre.
  const pack = usePackDuPays();
  const moyen = (moyens.data ?? []).find((m) => m.code === code) ?? null;
  const payees = pieces.filter((p) => !pasPayees.has(p.id));
  const dit = reference.trim();
  const ventes = pieces.filter((p) => p.kind === "facture_vente").length;
  const cleDuTitre =
    ventes === 0
      ? "pme.capture.pay.titre"
      : ventes === pieces.length
        ? "pme.capture.pay.titreVente"
        : "pme.capture.pay.titreMixte";
  /** Ce qui manque encore : un bouton éteint dit pourquoi. */
  const manque =
    moyen === null
      ? "pme.paiement.manque.moyen"
      : moyen.exigeReference && dit === ""
        ? "pme.paiement.manque.reference"
        : payees.length === 0
          ? "pme.capture.pay.manque.piece"
          : null;

  const payer = useMutation({
    mutationFn: async () => {
      if (!pme.packId || !moyen) throw new Error(t("common.error"));
      /*
       * Chaque règlement est sa propre transaction : rejouer le lot après une panne finit le
       * travail, une pièce déjà soldée est sautée. « Rien ne bloque » : ce que la base ne tranche
       * pas (aucun total prouvé, un règlement en double) est mis de côté, et les autres passent.
       */
      let surLaFiche = 0;
      const inscrits: Array<{ piece: PieceLue; paiementId: string }> = [];
      for (const p of payees) {
        if (p.total === null) {
          surLaFiche += 1;
          continue;
        }
        try {
          const paiementId = await office().capture.enregistrerPaiement({
            pieceId: p.id,
            packId: pme.packId,
            moyenCode: moyen.code,
            devise: p.devise ?? pme.currency,
            payeLe,
            reference: moyen.exigeReference ? dit : null,
          });
          inscrits.push({ piece: p, paiementId });
        } catch (e) {
          if (!vientDeNous(e)) throw e;
          const { cle } = lireUnRefus(e.message);
          if (cle === DEJA_SOLDE) continue;
          if (!SUR_LA_FICHE.includes(cle)) throw e;
          surLaFiche += 1;
        }
      }
      const bilan = { moyen: moyen.libelle, talon: moyen.exigeJustificatif, surLaFiche };
      return { bilan, inscrits };
    },
    onSuccess: async ({ bilan, inscrits }) => {
      await qc.invalidateQueries({ queryKey: clePiecesLues(pme.tenantId) });
      // Une preuve appartient à un règlement : à plusieurs, chacune se joint sur sa fiche.
      const seul = pieces.length === 1 ? inscrits[0] : undefined;
      if (bilan.talon && seul) setAJoindre({ ...seul, bilan });
      else onInscrit(bilan);
    },
  });

  return (
    <>
      <h1 className="c-titre">{t(cleDuTitre, { count: pieces.length })}</h1>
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
          <LectureEnEchec lectures={[pack, moyens]} ou={OU} surface="societe" />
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
            <label className="mt-5 grid gap-1">
              <span className="text-[13px] text-text-2">{t("pme.paiement.reference")}</span>
              <input
                type="text"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                className="num min-h-[50px] w-full rounded-[12px] border border-border bg-card px-3 text-[15px]"
              />
            </label>
          ) : null}
          {moyen ? (
            <div className="mt-4 grid gap-1">
              <span className="text-[13px] text-text-2" aria-hidden>
                {t("pme.capture.pay.quand")}
              </span>
              <ChampDeDate
                etiquette={t("pme.capture.pay.quand")}
                valeur={payeLe}
                max={aujourdHui}
                onChange={(v) => setPayeLe(v || aujourdHui)}
              />
            </div>
          ) : null}
          {moyen?.exigeJustificatif ? (
            <p className="c-sous">
              {t(pieces.length > 1 ? "pme.capture.pay.talon" : "pme.paiement.preuve.apres")}
            </p>
          ) : null}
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
                      {t(
                        !payee
                          ? "pme.capture.pay.pasEncore"
                          : p.kind === "facture_vente"
                            ? "pme.paiement.etat.payeVente"
                            : "pme.capture.pay.payee",
                      )}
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
            {/* On ne demande de choisir que parmi des moyens montrés. */}
            {manque && moyens.data ? (
              <p role="status" className="text-[13px] text-text-2">
                {t(manque)}
              </p>
            ) : null}
            <button
              type="button"
              className="pr"
              disabled={manque !== null || payer.isPending}
              onClick={() => payer.mutate()}
            >
              {payer.isPending ? t("common.loading") : t("pme.capture.pay.enregistrer")}
            </button>
          </div>
        </>
      ) : null}
      {aJoindre ? (
        <FeuilleDuJustificatif
          pieceId={aJoindre.piece.id}
          vis={aJoindre.piece.vis}
          paiementId={aJoindre.paiementId}
          ancien={null}
          onFermer={() => onInscrit(aJoindre.bilan)}
          onJoint={(etat) => onInscrit({ ...aJoindre.bilan, talon: etat !== "deposee" })}
        />
      ) : null}
    </>
  );
}
