/**
 * Les doutes de lecture, dans la revue d'une pièce (14 décembre 2026, maquette validée).
 *
 * Le jugement dit quels champs restent « à vérifier », et pourquoi. Le comptable qui prépare le
 * dossier les règle sur place : « Confirmer » redit la valeur lue, « Corriger » en inscrit une
 * autre. Chaque geste est une précision à son nom (`reglerUnDouteDeLecture`) ; la pièce est rejugée
 * et la proposition se relit. L'écran ne tranche rien : un doute sort parce que le moteur le dit.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Aide } from "@/components/malica/aide";
import { ValeurSituee, type Reperage } from "@/components/malica/valeur-situee";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { libelleDuChamp, valeurDuChamp, valeurLisible } from "@/lib/champ-lisible";
import { raisonDeLecture } from "@/lib/fiche-de-la-piece";
import { doutesOuverts, LISTE_DES_DOUTES } from "@/lib/doutes-de-lecture";
import { office } from "@/verticals/malica-office/composition";
import type { Citation } from "@malica/socle/ports/repositories";
import type { RaisonDeLecture } from "@malica/socle/lecture-par-champ";
import { saisieDecimale } from "@malica/socle/saisie-decimale";

const JOUR_ISO = /^\d{4}-\d{2}-\d{2}$/;

export function DoutesDeLecture({
  pieceId,
  payload,
  champsAVerifier,
  raisons,
  corriges,
  citations,
  reperage,
  onRegle,
}: {
  pieceId: string;
  /** Ce que la lecture a produit : la valeur derrière chaque champ. */
  payload: unknown;
  champsAVerifier: readonly string[];
  raisons: Readonly<Record<string, RaisonDeLecture>> | undefined;
  /** Les champs qu'une personne a déjà réglés : ils ne se redemandent pas. */
  corriges: ReadonlySet<string>;
  /** Où chaque champ a été lu sur la pièce, et la zone éclairée. */
  citations: ReadonlyMap<string, Citation>;
  reperage: Reperage;
  /** Un doute vient d'être réglé : la pièce éclaire le suivant. */
  onRegle: () => void;
}) {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const [ouvert, setOuvert] = useState<string | null>(null);
  const [saisie, setSaisie] = useState("");
  const regler = useMutation({
    mutationFn: (v: { champ: string; valeur: string }) =>
      office().office.reglerUnDouteDeLecture(pieceId, v.champ, v.valeur),
    onSuccess: async () => {
      setOuvert(null);
      onRegle();
      await Promise.all([
        client.invalidateQueries({ queryKey: ["proposition", pieceId] }),
        client.invalidateQueries({ queryKey: ["piece", pieceId] }),
      ]);
    },
  });

  const doutes = doutesOuverts(champsAVerifier, corriges);
  if (doutes.length === 0) return null;

  return (
    <ul id={LISTE_DES_DOUTES} className="cb-doutes" aria-label={t("cab.doute.liste")}>
      {doutes.map((champ) => {
        const lu = valeurDuChamp(payload, champ);
        const raison = raisonDeLecture(raisons, champ);
        const date = champ === "document_date";
        // Un code de taxe est une référence du pack (TVA19), pas un montant.
        const decimal = !date && champ !== "issuer" && !/(designation|tax_code)$/.test(champ);
        const canonique = date
          ? JOUR_ISO.test(saisie)
            ? saisie
            : null
          : decimal
            ? saisieDecimale(saisie)
            : saisie.replace(/\s+/g, " ").trim() || null;
        const enCours = regler.isPending && regler.variables?.champ === champ;
        return (
          <li
            key={champ}
            className="cb-doute"
            data-eclaire={reperage.zone?.field === champ ? "" : undefined}
          >
            <span className="cb-doute-point" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="cb-doute-titre flex items-center gap-x-1">
                {libelleDuChamp(champ, t)}
                {lu ? (
                  <>
                    {" : "}
                    <ValeurSituee
                      nom={libelleDuChamp(champ, t)}
                      zone={citations.get(champ) ?? null}
                      reperage={reperage}
                    >
                      <span className="num">{valeurLisible(champ, lu, locale)}</span>
                    </ValeurSituee>
                  </>
                ) : null}
                {/* Pourquoi ce champ est à vérifier : dans le i (maquette du 23 décembre 2026). */}
                {raison ? (
                  <Aide titre={libelleDuChamp(champ, t)} paragraphes={[{ texte: t(raison) }]} />
                ) : null}
              </p>
              {ouvert === champ ? (
                <form
                  className="cb-doute-saisie"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (canonique) regler.mutate({ champ, valeur: canonique });
                  }}
                >
                  <input
                    type={date ? "date" : "text"}
                    inputMode={decimal ? "decimal" : "text"}
                    value={saisie}
                    onChange={(e) => setSaisie(e.target.value)}
                    aria-label={libelleDuChamp(champ, t)}
                    className={decimal ? "num" : undefined}
                    autoFocus
                  />
                  <button
                    type="submit"
                    className="cb-geste"
                    data-petit=""
                    disabled={!canonique || enCours}
                  >
                    {t("cab.doute.enregistrer")}
                  </button>
                  <button type="button" className="cb-lien-doux" onClick={() => setOuvert(null)}>
                    {t("common.cancel")}
                  </button>
                </form>
              ) : null}
              {regler.isError && regler.variables?.champ === champ ? (
                <p role="alert" className="cb-doute-raison text-signal-stop">
                  {texteDeLErreur(
                    regler.error,
                    "components/malica/doutes-de-lecture",
                    t("common.error"),
                  )}
                </p>
              ) : null}
            </div>
            {ouvert === champ ? null : (
              <span className="cb-doute-gestes">
                <button
                  type="button"
                  className="cb-geste"
                  data-petit=""
                  onClick={() => {
                    setSaisie(lu ?? "");
                    setOuvert(champ);
                    reperage.voir(citations.get(champ) ?? null);
                  }}
                >
                  {t("cab.doute.corriger")}
                </button>
                {lu ? (
                  <button
                    type="button"
                    className="cb-geste"
                    data-petit=""
                    data-plein=""
                    disabled={enCours}
                    onClick={() => regler.mutate({ champ, valeur: lu })}
                  >
                    {t("cab.doute.confirmer")}
                  </button>
                ) : null}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
