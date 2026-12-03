/**
 * Les sociétés archivées de la tour, et le geste « Réactiver » (suite de SOC-05).
 *
 * L'archivage sort une société de la liste des PME, donc de sa fiche « Gérer » : c'est ici qu'on la
 * retrouve. Le geste est le miroir d'« Archiver » : un motif obligatoire, ce que le geste change dit
 * AVANT de le faire, et le même message après. La base refuse à qui n'est pas opérateur, et nomme
 * ses refus (matricule repris, plafond de l'offre).
 *
 * Ce que l'écran dit de la facturation est ce qu'elle fait : la société recompte tout de suite ;
 * rien de plus n'est facturé si la période en cours la comptait déjà ; sinon, et si elle dépasse
 * les sociétés de l'offre, une facture de société en plus est demandée.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { useGesteUnique } from "@/hooks/use-geste-unique";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { cn } from "@/lib/utils";
import { office } from "@/verticals/malica-office/composition";

import { CLE_ARCHIVEES, CLE_CLIENTS, dateCourte, useSocietesArchivees } from "./donnees";
import { FOCUS, Squelette } from "./ui";

const OU = "components/malica/tour/societes-archivees";

export function SocietesArchivees() {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const liste = useSocietesArchivees();
  const [ouverte, setOuverte] = useState<string | null>(null);
  const [motif, setMotif] = useState("");
  const [retour, setRetour] = useState<{ ok: boolean; texte: string } | null>(null);

  const reactiver = useGesteUnique({
    mutationFn: (id: string) => office().tour.reactiverOrganisation(id, motif.trim()),
    onSuccess: async (r) => {
      setRetour({
        ok: true,
        texte: t(r.deja_active ? "tour.geste.reactiver.deja" : "tour.geste.reactiver.fait"),
      });
      setOuverte(null);
      setMotif("");
      await qc.invalidateQueries({ queryKey: CLE_ARCHIVEES });
      await qc.invalidateQueries({ queryKey: CLE_CLIENTS });
    },
    onError: (e: unknown) =>
      setRetour({ ok: false, texte: texteDeLErreur(e, OU, t("common.error")) }),
  });

  const archivees = liste.data ?? [];

  return (
    <section aria-labelledby="archivees-titre" className="space-y-3">
      <h2 id="archivees-titre" className="text-[13px] font-semibold">
        {t("tour.archivees.titre")}
      </h2>
      {retour ? (
        <p
          role={retour.ok ? "status" : "alert"}
          className={cn("text-[12.5px]", retour.ok ? "text-etat-ok" : "text-etat-stop")}
        >
          {retour.texte}
        </p>
      ) : null}
      {liste.isPending ? (
        <Squelette lignes={2} />
      ) : liste.isError ? (
        <p role="alert" className="text-[12.5px] text-etat-stop">
          {texteDeLErreur(liste.error, OU, t("common.error"))}
        </p>
      ) : archivees.length === 0 ? (
        <p className="text-[12.5px] text-muted-foreground">{t("tour.archivees.vide")}</p>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {archivees.map((s) => {
            const ici = ouverte === s.id;
            return (
              <li key={s.id} className="space-y-3 py-3">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium">{s.nom}</p>
                    <p className="num text-[11.5px] text-muted-foreground">
                      {[
                        s.matricule,
                        t("tour.archivees.le", { date: dateCourte(String(s.archivee_le), locale) }),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    {s.motif ? (
                      <p className="text-[11.5px] text-muted-foreground">{s.motif}</p>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    aria-expanded={ici}
                    onClick={() => {
                      setOuverte(ici ? null : s.id);
                      setMotif("");
                      setRetour(null);
                    }}
                    className={cn(
                      "h-11 border border-border bg-card px-3 text-[12.5px] hover:bg-accent",
                      FOCUS,
                    )}
                  >
                    {t("tour.geste.reactiver")}
                  </button>
                </div>
                {ici ? (
                  <form
                    className="space-y-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (motif.trim() !== "") reactiver.mutate(s.id);
                    }}
                  >
                    <p className="text-[12.5px] text-muted-foreground">
                      {t("tour.geste.reactiver.explication")}
                    </p>
                    <label className="block text-[11.5px] text-muted-foreground">
                      {t("common.motif")}
                      <textarea
                        value={motif}
                        onChange={(e) => setMotif(e.target.value)}
                        rows={2}
                        required
                        className="mt-1 w-full border border-border bg-card px-3 py-2 text-[13px] text-foreground outline-none focus:border-foreground"
                      />
                    </label>
                    <button
                      type="submit"
                      disabled={motif.trim() === "" || reactiver.isPending}
                      className={cn(
                        "h-11 w-full bg-foreground px-4 text-[13px] font-medium text-background disabled:opacity-40",
                        FOCUS,
                      )}
                    >
                      {reactiver.isPending
                        ? t("common.loading")
                        : t("tour.geste.reactiver.confirmer")}
                    </button>
                  </form>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
