/**
 * Les fiches d'immobilisation d'un achat inscrit à l'actif.
 *
 * La base dit les biens, leur part de l'écriture et le nombre de fiches (une par bien, ou une pour
 * le lot). La date de mise en service se demande : l'amortissement part d'elle, elle ne se devine
 * pas.
 */
import type { BienDeLAchat } from "@malica/socle/ports/repositories";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { montant } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";

const OU = "components/malica/fiches-des-biens-achetes";

export function FichesDesBiensAchetes({ pieceId }: { pieceId: string }) {
  const { t, locale } = useI18n();
  const cle = ["biens-achat", pieceId, locale];
  const biens = useQuery({
    queryKey: cle,
    queryFn: () => office().charges.biensDeLAchat(pieceId, locale),
  });
  if (biens.isError) return <LectureEnEchec lectures={[biens]} ou={OU} />;
  if (!biens.data?.length) return null;
  return (
    <div className="cb-rv-carte">
      <span className="cb-surtitre-maj">{t("cab.nature.fiches.titre")}</span>
      {biens.data.some((b) => b.fiches === 0 && b.valeur !== null) ? (
        <p className="cb-ecr-sens-note">{t("cab.nature.fiches.aide")}</p>
      ) : null}
      {biens.data.map((b) => (
        <FicheDUnBien key={b.ordinal} pieceId={pieceId} bien={b} cle={cle} />
      ))}
    </div>
  );
}

function FicheDUnBien({
  pieceId,
  bien,
  cle,
}: {
  pieceId: string;
  bien: BienDeLAchat;
  cle: string[];
}) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const [jour, setJour] = useState("");
  const [erreur, setErreur] = useState<string | null>(null);
  const creer = useMutation({
    mutationFn: () => office().charges.immobiliserLAchat(pieceId, bien.ordinal, jour),
    onMutate: () => setErreur(null),
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
    // Relu même après un échec : une autre personne a pu créer les fiches.
    onSettled: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: cle }),
        qc.invalidateQueries({ queryKey: ["immo-assets"] }),
      ]),
  });
  const aCreer = bien.enLot ? 1 : bien.nombre;
  return (
    <div className="cb-nature-retenue">
      <div className="cb-nature-ligne">
        <p className="cb-nature-nom">
          {bien.designation}
          {bien.nombre > 1 ? <span className="num"> × {bien.nombre}</span> : null}
        </p>
        {bien.fiches > 0 ? (
          <span className="cb-etiq" data-ton="ok">
            {t("cab.nature.fiches.creees", { count: bien.fiches })}
          </span>
        ) : null}
      </div>
      {bien.valeur === null ? (
        <p className="cb-ecr-sens-note">{t("cab.nature.fiches.sansValeur")}</p>
      ) : (
        <p className="cb-ecr-sens-note">
          {t("cab.nature.fiches.valeur", {
            categorie: bien.categorie,
            montant: montant(bien.valeur, locale),
            devise: bien.devise,
          })}
        </p>
      )}
      {bien.valeur !== null && bien.fiches === 0 ? (
        <div className="flex flex-wrap items-center gap-2.5 pt-2">
          <label className="flex flex-wrap items-center gap-2.5 text-[12.5px]">
            {t("cab.nature.fiches.miseEnService")}
            <input
              type="date"
              value={jour}
              disabled={creer.isPending}
              onChange={(e) => setJour(e.target.value)}
              className="num min-h-[40px] rounded-lg border border-border bg-background px-2.5 text-[14px]"
            />
          </label>
          <button
            type="button"
            className="cb-btn-fin"
            disabled={creer.isPending || jour === ""}
            onClick={() => creer.mutate()}
          >
            {t("cab.nature.fiches.creer", { count: aCreer })}
          </button>
        </div>
      ) : null}
      {erreur ? (
        <p role="alert" className="text-[12.5px] text-signal-stop">
          {erreur}
        </p>
      ) : null}
    </div>
  );
}
