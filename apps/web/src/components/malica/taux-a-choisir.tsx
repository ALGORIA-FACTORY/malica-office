/**
 * Le taux de TVA à choisir (23 décembre 2026, maquette validée).
 *
 * Deux codes de même valeur (EXO et EXPORT, tous deux à zéro) font tenir la facture, et aucune
 * mention imprimée ne les sépare : le jugement les rend (`tauxAChoisir`), le comptable choisit
 * d'un bouton. Le geste est une précision à son nom sur le code de taxe de chaque article lu
 * (`articles[i].tax_code`, `reglerUnDouteDeLecture`), ou sur la facture entière quand aucun article
 * n'a été lu (`totals.tax_code`) ; la pièce est rejugée et la proposition se relit. Les codes et leurs libellés viennent du pack ; la phrase du serveur est dans le i.
 */
import type { PropositionDePiece } from "@malica/socle/ports/repositories";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";

import { Aide } from "@/components/malica/aide";
import { useI18n } from "@/i18n";
import { direLeJugement } from "@/lib/dire-le-jugement";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { champsDuCode, tauxOfferts } from "@/lib/taux-a-choisir";
import { office } from "@/verticals/malica-office/composition";

const OU = "components/malica/taux-a-choisir";

export function TauxAChoisir({
  pieceId,
  proposition,
  articlesLus,
  codesDeTaxe,
  onChoisi,
}: {
  pieceId: string;
  proposition: PropositionDePiece | undefined;
  /** Le nombre d'articles de la lecture : chacun reçoit le code choisi ; aucun, la facture. */
  articlesLus: number;
  /** Les codes de taxe du pack, en vigueur, traduits. */
  codesDeTaxe: ReadonlyArray<{ code: string; label: string }>;
  /** Le code est posé : l'écran relit la proposition. */
  onChoisi: () => Promise<unknown>;
}) {
  const { t, locale } = useI18n();
  const [erreur, setErreur] = useState<string | null>(null);
  const choisir = useMutation({
    mutationFn: async (code: string) => {
      for (const champ of champsDuCode(articlesLus))
        await office().office.reglerUnDouteDeLecture(pieceId, champ, code);
    },
    onMutate: () => setErreur(null),
    onSuccess: onChoisi,
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });
  const codes = tauxOfferts(proposition);
  if (codes.length === 0 || proposition?.ok !== false) return null;

  const titre = t("cab.ecriture.taux_a_choisir");
  return (
    <div className="space-y-2.5 border border-signal-warn bg-card px-3.5 py-3">
      <p id="taux-a-choisir" className="flex items-center text-[14px] font-semibold">
        {titre}
        <Aide
          titre={titre}
          paragraphes={[
            { texte: direLeJugement(proposition.dites, proposition.raison, { t, locale }) },
          ]}
        />
      </p>
      <div className="flex flex-wrap gap-2.5" role="group" aria-labelledby="taux-a-choisir">
        {codes.map((code) => (
          <button
            key={code}
            type="button"
            disabled={choisir.isPending}
            onClick={() => choisir.mutate(code)}
            className="min-h-[44px] border border-foreground px-3 text-start text-[13.5px] font-semibold hover:bg-foreground hover:text-background disabled:opacity-50"
          >
            {codesDeTaxe.find((c) => c.code === code)?.label ?? code}
          </button>
        ))}
      </div>
      {erreur ? (
        <p role="alert" className="text-[12.5px] text-signal-stop">
          {erreur}
        </p>
      ) : null}
    </div>
  );
}
