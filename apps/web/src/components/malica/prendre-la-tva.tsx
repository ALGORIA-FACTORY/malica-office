/**
 * « Prendre dans la déclaration » (maquette validée le 27 décembre 2026).
 *
 * Vide au départ : la comptabilité coche, rien ne le propose. Cocher retient le mois que
 * l'échéance désigne ; un autre mois se choisit à côté. Chaque geste s'enregistre aussitôt, au nom
 * de la personne, et ne déplace que la TVA : l'écriture garde sa date. Une pièce entrée dans une
 * déclaration déposée ne change plus. Sans déclaration de TVA dans le calendrier, rien ne s'affiche.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { enDebutDePhrase } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";

const OU = "components/malica/prendre-la-tva";

export function PrendreLaTva({
  pieceId,
  inscrite,
  classement = null,
}: {
  pieceId: string;
  /** L'écriture est validée : non cochée, la pièce reste à cocher. */
  inscrite: boolean;
  /** Le mois et le journal de l'écriture, au-dessus de la case. */
  classement?: ReactNode;
}) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const cle = ["tva-de-la-piece", pieceId];
  const lecture = useQuery({
    queryKey: cle,
    queryFn: () => office().office.tvaDeLaPiece(pieceId),
  });
  const prendre = useMutation({
    mutationFn: (mois: string | null) => office().office.prendreDansLaDeclaration(pieceId, mois),
    onSettled: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: cle }),
        qc.invalidateQueries({ queryKey: ["tva-a-declarer"] }),
        qc.invalidateQueries({ queryKey: ["cab-echeances"] }),
      ]),
  });
  const tva = lecture.data;
  // Le serveur rend nul quand la pièce ou la société n'a pas de case ; un échec, lui, se dit.
  if (!tva)
    return classement || lecture.isError ? (
      <div className="cb-ecr-classement">
        {classement}
        <LectureEnEchec lectures={[lecture]} ou={OU} />
      </div>
    ) : null;

  const nomDuMois = (mois: string) =>
    new Intl.DateTimeFormat(langueDesNombres(locale), { month: "long", timeZone: "UTC" }).format(
      new Date(`${mois}-01T00:00:00Z`),
    );
  const jour = (iso: string) =>
    new Intl.DateTimeFormat(langueDesNombres(locale), {
      day: "2-digit",
      month: "2-digit",
      timeZone: "UTC",
    }).format(new Date(`${iso}T00:00:00Z`));
  // Le geste se voit tout de suite ; refusé, l'état lu revient.
  const pris = prendre.isPending ? prendre.variables : (tva.figee ?? tva.pris);
  const moisDu = tva.moisDeLaPiece;
  const duDepose = tva.mois.some((m) => m.mois === moisDu && m.declaree);

  const note: { mot: string; ton?: "am" } | null = tva.figee
    ? { mot: t("cab.tva.figee") }
    : tva.vente && pris === null
      ? { mot: t("cab.tva.due", { mois: nomDuMois(moisDu) }), ton: "am" }
      : tva.vente && pris !== moisDu
        ? { mot: t("cab.tva.due.ailleurs", { mois: nomDuMois(moisDu) }), ton: "am" }
        : tva.vente && duDepose
          ? {
              mot: t("cab.tva.rectificative", {
                mois: enDebutDePhrase(nomDuMois(moisDu), locale),
              }),
              ton: "am",
            }
          : pris === null
            ? { mot: t(inscrite ? "cab.tva.aCocher" : "cab.tva.nonCochee") }
            : tva.parNom && !prendre.isPending
              ? { mot: t("cab.tva.prisePar", { nom: tva.parNom }) }
              : null;

  return (
    <div className="cb-ecr-classement">
      {classement}
      <div className="cb-tva-prise" data-seule={classement ? undefined : ""}>
        <label>
          <input
            type="checkbox"
            checked={pris !== null}
            disabled={tva.figee !== null || (pris === null && tva.defaut === null)}
            onChange={(e) => prendre.mutate(e.target.checked ? tva.defaut : null)}
          />
          <span>{t("cab.tva.prendre")}</span>
        </label>
        <span className="cb-ecr-mois" role="group" aria-label={t("cab.tva.mois")}>
          {tva.mois.map((m) => (
            <button
              key={m.mois}
              type="button"
              aria-pressed={m.mois === pris}
              disabled={
                tva.figee !== null ||
                pris === null ||
                // Un achat n'entre pas dans une déclaration déposée ; une vente, dans la sienne.
                (m.declaree && !(tva.vente && m.mois <= moisDu))
              }
              onClick={() => (m.mois === pris ? undefined : prendre.mutate(m.mois))}
            >
              {nomDuMois(m.mois)}{" "}
              <span className="num">{m.declaree ? t("cab.tva.deposee") : jour(m.echeance)}</span>
            </button>
          ))}
        </span>
        {prendre.isError ? (
          <p role="alert" className="cb-note" data-ton="ko">
            {texteDeLErreur(prendre.error, OU, t("common.error"))}
          </p>
        ) : note ? (
          <p role="status" className="cb-note" data-ton={note.ton}>
            {note.mot}
          </p>
        ) : null}
      </div>
    </div>
  );
}
