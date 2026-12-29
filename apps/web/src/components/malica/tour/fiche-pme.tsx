/**
 * « Gérer » — la fiche d'une PME dans la tour (2 novembre 2026).
 *
 * Ce qu'elle dit : son état, son offre, sa consommation, ses factures, sa
 * bibliothèque en nombres, et l'historique des gestes de la tour.
 *
 * Ce qu'elle fait : les SEULES interventions que la base porte — donner
 * (`plateforme.avantages_accorder` : un package, des mois gratuits, un essai, un
 * délai de paiement, des lectures un mois), l'arrêter, suspendre, reprendre, archiver.
 * Chacune exige un motif ; la base refuse à qui n'est pas opérateur et inscrit
 * le geste (`plateforme.interventions`, ajout seul).
 *
 * Ce qu'elle ne montre PAS, et c'est voulu : changer d'offre, remiser. Un
 * bouton sans porte serait un faux bouton.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import type { PmeDeLaTour } from "@malica/socle/ports/repositories";

import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useGesteUnique } from "@/hooks/use-geste-unique";
import { useI18n, type MessageKey } from "@/i18n";
import { GESTES_D_AVANTAGE, type GesteDAvantage } from "@/lib/avantages-de-la-tour";
import { auQuota, etatDeLaPme } from "@/lib/clients-de-la-tour";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { montant, quantite } from "@/lib/lisible";
import { cn } from "@/lib/utils";
import { office } from "@/verticals/malica-office/composition";

import { FormulaireDAvantage } from "./avantage";
import { CLE_ARCHIVEES, CLE_CLIENTS, dateCourte } from "./donnees";
import { LesEtablissements } from "./etablissements";
import { OffreDeLaPme } from "./table-des-pme";
import {
  ChoixDuGeste,
  Consommation,
  FOCUS,
  MotifDuGeste,
  PanneauLateral,
  PASTILLE,
  PastilleDEtat,
} from "./ui";

const OU = "components/malica/tour/fiche-pme";

/** Les gestes, et leur libellé. Les actes historiques gardent le leur. */
const ACTES: Record<string, MessageKey> = {
  suspension: "tour.acte.suspension",
  reprise: "tour.acte.reprise",
  supplement_lectures: "tour.acte.supplement_lectures",
  remise_commerciale: "tour.acte.remise_commerciale",
  changement_offre: "tour.acte.changement_offre",
  note: "tour.acte.note",
  retrait_demande: "tour.acte.retrait_demande",
  resiliation: "tour.acte.resiliation",
  periode_offerte: "tour.acte.periode_offerte",
  package_offert: "tour.acte.package_offert",
  essai_offert: "tour.acte.essai_offert",
  periode_offerte_arretee: "tour.acte.periode_offerte_arretee",
  delai_prolonge: "tour.acte.delai_prolonge",
};

type Geste = "arreter" | "suspendre" | "reprendre" | "archiver";

const GESTES: Record<Geste, { libelle: MessageKey; confirmer: MessageKey }> = {
  arreter: { libelle: "tour.geste.arreter", confirmer: "tour.geste.arreter" },
  suspendre: { libelle: "tour.geste.suspendre", confirmer: "tour.geste.suspendre.confirmer" },
  reprendre: { libelle: "tour.geste.reprendre", confirmer: "tour.geste.reprendre.confirmer" },
  archiver: { libelle: "tour.geste.archiver", confirmer: "tour.geste.archiver.confirmer" },
};

/** Ce que l'état de la licence permet de donner : arrêtée, des lectures seulement. */
function donsPossibles(pme: PmeDeLaTour): readonly GesteDAvantage[] {
  return pme.statut === "active" ? GESTES_D_AVANTAGE : ["lectures"];
}

/** Les autres gestes que l'état de la licence permet, celui qu'on vient faire d'abord. */
function gestesPossibles(pme: PmeDeLaTour): Geste[] {
  if (pme.statut === "resiliee") return ["archiver"];
  return [pme.statut === "suspendue" ? "reprendre" : "suspendre", "archiver"];
}

export function FicheDeLaPme({ pme, fermer }: { pme: PmeDeLaTour; fermer: () => void }) {
  const { t, locale } = useI18n();

  const n = { format: (v: number) => quantite(String(v), locale) };
  const lignes: Array<[MessageKey, React.ReactNode]> = [
    ["tour.col.cabinet", pme.cabinet_nom ?? t("tour.direct")],
    [
      "tour.fiche.payeur",
      t(pme.paye_par_cabinet ? "tour.fiche.payeur.cabinet" : "tour.fiche.payeur.direct"),
    ],
    // La même origine que dit la fiche du cabinet : une seule source, en base (AFF-34).
    [
      "tour.fiche.origine",
      pme.origine_abonnement ? t(`tour.fiche.origine.${pme.origine_abonnement}`) : "—",
    ],
    ["tour.col.offre", <OffreDeLaPme key="o" pme={pme} vide="—" />],
    [
      "tour.avantage.jusquau",
      <span key="j" className="num">
        {dateCourte(pme.couvert_au, locale)}
      </span>,
    ],
    [
      "tour.col.lectures",
      <Consommation key="c" lues={pme.lectures_consommees} droit={pme.lectures_droit} />,
    ],
    [
      "tour.col.echeance",
      <span key="e" className="num">
        {dateCourte(pme.echeance_le, locale)}
      </span>,
    ],
    [
      "tour.fiche.reste",
      <span key="r" className="num">
        {pme.reste_du && pme.devise_du && Number(pme.reste_du) > 0
          ? `${montant(pme.reste_du, locale)} ${pme.devise_du}`
          : "—"}
      </span>,
    ],
    [
      "tour.col.documents",
      <span key="d" className="num">
        {n.format(pme.documents)}
      </span>,
    ],
    [
      "tour.col.dernierDepot",
      <span key="dd" className="num">
        {dateCourte(pme.dernier_depot_le, locale)}
      </span>,
    ],
  ];

  return (
    <PanneauLateral titre={pme.nom} sousTitre={pme.matricule ?? "—"} fermer={fermer}>
      <div className="flex flex-wrap items-center gap-2">
        <PastilleDEtat etat={etatDeLaPme(pme)} />
        {auQuota(pme) ? (
          <span
            className={cn(
              "inline-flex h-6 items-center px-2 text-[11.5px] font-medium",
              PASTILLE.warn,
            )}
          >
            {t("tour.filtre.au_quota")}
          </span>
        ) : null}
      </div>

      <dl className="divide-y divide-border border-y border-border">
        {lignes.map(([cle, valeur]) => (
          <div key={cle} className="flex min-h-11 items-center justify-between gap-4 py-2">
            <dt className="text-[12px] text-muted-foreground">{t(cle)}</dt>
            <dd className="min-w-0 truncate text-end text-[13px]">{valeur}</dd>
          </div>
        ))}
      </dl>

      {pme.licence_id ? (
        <Gerer pme={pme} licence={pme.licence_id} />
      ) : (
        <p className="text-[12.5px] text-muted-foreground">{t("tour.fiche.sansLicence")}</p>
      )}

      <LesEtablissements organisation={pme.id} />
    </PanneauLateral>
  );
}

function Gerer({ pme, licence }: { pme: PmeDeLaTour; licence: string }) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const gestes = gestesPossibles(pme);
  const [voulu, setGeste] = useState<Geste | null>(null);
  // Après une suspension, « Suspendre » cède la place à « Reprendre ».
  const arretable = pme.offert?.arretable === true;
  const geste =
    voulu && (gestes.includes(voulu) || (voulu === "arreter" && arretable)) ? voulu : null;
  const [motif, setMotif] = useState("");
  const [retour, setRetour] = useState<{ ok: boolean; texte: string } | null>(null);
  // Une société archivée sort de la liste : la liste ne se rafraîchit qu'à la fermeture de la fiche,
  // pour que le message de l'archivage (ce qui change, ce qui ne change pas) reste lisible.
  const [archivee, setArchivee] = useState(false);
  useEffect(() => {
    if (!archivee) return;
    return () => void qc.invalidateQueries({ queryKey: CLE_CLIENTS });
  }, [archivee, qc]);

  const historique = useQuery({
    queryKey: ["tour-interventions", licence],
    queryFn: () => office().tour.interventions(licence),
  });

  const agir = useGesteUnique({
    mutationFn: (geste: Geste) => {
      const tour = office().tour;
      if (geste === "suspendre") return tour.suspendre(licence, motif.trim());
      if (geste === "reprendre") return tour.reprendre(licence, motif.trim());
      if (geste === "arreter") return tour.offertArreter(licence, motif.trim());
      return tour.archiverOrganisation(pme.id, motif.trim());
    },
    onSuccess: async (_, geste) => {
      if (geste === "archiver") {
        setArchivee(true);
        setRetour({ ok: true, texte: t("tour.geste.archiver.fait") });
        // La liste des sociétés archivées la montre aussitôt (G-05) ; celle des PME attend la fermeture.
        void qc.invalidateQueries({ queryKey: CLE_ARCHIVEES });
        return;
      }
      setRetour({ ok: true, texte: t("tour.fait") });
      setMotif("");
      await qc.invalidateQueries({ queryKey: CLE_CLIENTS });
      await qc.invalidateQueries({ queryKey: ["tour-interventions", licence] });
    },
    onError: (e: unknown) =>
      setRetour({ ok: false, texte: texteDeLErreur(e, OU, t("common.error")) }),
  });

  const choisir = (g: Geste) => {
    if (g !== geste) setMotif("");
    setGeste(g);
    setRetour(null);
  };
  const formulaire = geste ? (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (motif.trim() !== "") agir.mutate(geste);
      }}
    >
      {geste === "archiver" || geste === "arreter" ? (
        <p className="text-[12.5px] text-muted-foreground">
          {t(
            geste === "archiver"
              ? "tour.geste.archiver.explication"
              : "tour.geste.arreter.explication",
          )}
        </p>
      ) : null}
      <MotifDuGeste motif={motif} setMotif={setMotif} />
      <button
        type="submit"
        disabled={motif.trim() === "" || agir.isPending}
        className={cn(
          "h-11 w-full bg-foreground px-4 text-[13px] font-medium text-background disabled:opacity-40",
          FOCUS,
        )}
      >
        {agir.isPending ? t("common.loading") : t(GESTES[geste].confirmer)}
      </button>
    </form>
  ) : null;
  const verdict = retour ? (
    <p
      role={retour.ok ? "status" : "alert"}
      className={cn("text-[12.5px]", retour.ok ? "text-etat-ok" : "text-etat-stop")}
    >
      {retour.texte}
    </p>
  ) : null;

  return (
    <>
      {pme.offert ? (
        <section data-offert className="space-y-3 border border-border px-3 py-2.5 text-[12.5px]">
          <div className="flex items-center gap-3">
            <ul className="min-w-0 flex-1 space-y-1">
              {pme.offert.periodes.map((o) => (
                <li key={`${o.du} ${o.au} ${o.offre}`}>
                  {t("tour.offert.dates", {
                    offre: o.offre,
                    du: dateCourte(o.du, locale),
                    au: dateCourte(o.au, locale),
                  })}
                </li>
              ))}
            </ul>
            {arretable && geste !== "arreter" ? (
              <button
                type="button"
                onClick={() => choisir("arreter")}
                className={cn("h-11 border border-border bg-card px-3 hover:bg-accent", FOCUS)}
              >
                {t("tour.don.arreter")}
              </button>
            ) : null}
          </div>
          {geste === "arreter" ? (
            <>
              {formulaire}
              {verdict}
            </>
          ) : null}
        </section>
      ) : null}
      {archivee ? null : <FormulaireDAvantage pme={[pme]} gestes={donsPossibles(pme)} />}

      <section aria-labelledby="gerer-titre" className="space-y-3">
        <h3 id="gerer-titre" className="text-[13px] font-semibold">
          {t("tour.gerer")}
        </h3>
        {archivee ? (
          <p role="status" className="text-[12.5px] text-etat-ok">
            {retour?.texte}
          </p>
        ) : (
          <>
            <ChoixDuGeste
              libelle={t("tour.gerer")}
              gestes={gestes.map((g) => ({
                cle: g,
                libelle: t(GESTES[g].libelle),
              }))}
              choisi={geste}
              choisir={choisir}
            />
            {geste === "arreter" ? null : formulaire}
            {geste === "arreter" ? null : verdict}
          </>
        )}
      </section>

      <section aria-labelledby="historique-titre" className="space-y-2">
        <h3 id="historique-titre" className="text-[13px] font-semibold">
          {t("tour.historique")}
        </h3>
        <LectureEnEchec lectures={[historique]} ou={OU} />
        {historique.isPending ? (
          <p role="status" className="text-[12px] text-muted-foreground">
            {t("common.loading")}
          </p>
        ) : !historique.data ? null : historique.data.length === 0 ? (
          <p className="text-[12px] text-muted-foreground">{t("tour.historique.vide")}</p>
        ) : (
          <ol className="divide-y divide-border border-y border-border">
            {historique.data.map((g) => (
              <li key={g.id} className="py-2.5">
                <p className="flex items-baseline justify-between gap-3 text-[12.5px]">
                  <span className="font-medium">
                    {ACTES[g.acte] ? t(ACTES[g.acte]!) : g.acte}
                    {g.acte === "supplement_lectures" && g.valeur ? (
                      <span className="num font-normal"> · +{Number(g.valeur)}</span>
                    ) : null}
                  </span>
                  <span className="num shrink-0 text-[11px] text-muted-foreground">
                    {dateCourte(g.le, locale)}
                  </span>
                </p>
                <p className="mt-0.5 text-[12px] text-muted-foreground">{g.motif}</p>
              </li>
            ))}
          </ol>
        )}
      </section>
    </>
  );
}
