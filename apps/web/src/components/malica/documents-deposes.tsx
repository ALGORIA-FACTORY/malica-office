/**
 * Les documents déposés dans le dossier d'un client — sur sa fiche, avec le geste « Déposer un
 * document » (maquette validée du 13 décembre 2026).
 *
 * Chaque ligne dit le type, la visibilité (visible par le dirigeant, ou interne), qui l'a
 * déposé et quand, l'échéance s'il y en a une, et se télécharge par la route des pièces.
 */
import type { Echeance } from "@malica/socle/ports/repositories";
import { useMutation, useQuery } from "@tanstack/react-query";
import { FileUp } from "lucide-react";
import { useState } from "react";

import { enregistrerUnFichier } from "@/capabilities/enregistrer-un-fichier";
import { DeposerUnDocument } from "@/components/malica/deposer-un-document";
import { EmptyState, SectionTitle } from "@/components/malica/office-ui";
import { useDossiers } from "@/hooks/use-dossiers";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { dateEnChiffres, jourLocal } from "@/lib/lisible";
import { nomDeFichierDePiece } from "@/lib/nom-de-fichier";
import { office } from "@/verticals/malica-office/composition";

const OU = "components/malica/documents-deposes";

export function DocumentsDeposes({
  client,
  echeances,
  peutDeposer,
}: {
  client: { id: string; nom: string };
  echeances: readonly Echeance[];
  /** Un mandat en archive se relit : rien ne s'y dépose. */
  peutDeposer: boolean;
}) {
  const { t, locale } = useI18n();
  const { types } = useDossiers();
  const [ouvert, setOuvert] = useState(false);
  const [depose, setDepose] = useState(false);
  const documents = useQuery({
    queryKey: ["documents-deposes", client.id, locale],
    queryFn: () => office().collab.documentsDeposes(client.id, locale),
  });
  const libelleDu = (code: string) => types.find((d) => d.code === code)?.libelle ?? code;

  const telecharger = useMutation({
    mutationFn: async (d: { pieceId: string; type: string }) => {
      const octets = await office().capture.apercu(d.pieceId);
      if (!octets) throw new Error("refus.introuvable.piece");
      await enregistrerUnFichier(
        octets,
        nomDeFichierDePiece(`${client.nom} ${libelleDu(d.type)}`, d.pieceId, octets.type),
      );
    },
  });

  return (
    <section className="space-y-3">
      <SectionTitle
        action={
          peutDeposer ? (
            <button
              type="button"
              onClick={() => {
                setDepose(false);
                setOuvert(true);
              }}
              className="inline-flex min-h-9 items-center gap-1.5 border border-border bg-card px-2.5 text-[10px] font-semibold uppercase tracking-[0.12em] hover:border-foreground"
            >
              <FileUp className="h-3.5 w-3.5" aria-hidden />
              {t("cab.depot.titre")}
            </button>
          ) : null
        }
      >
        {t("cab.depot.liste.titre")}
      </SectionTitle>
      {depose ? (
        <p role="status" className="text-[12.5px] text-signal-ok">
          {t("cab.depot.fait")}
        </p>
      ) : null}
      {documents.isPending ? (
        <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
      ) : documents.isError ? (
        <p role="alert" className="text-[12.5px] text-signal-stop">
          {texteDeLErreur(documents.error, OU, t("common.error"))}
        </p>
      ) : documents.data.length === 0 ? (
        <EmptyState>{t("cab.depot.liste.vide")}</EmptyState>
      ) : (
        <ul className="divide-y divide-border border border-border bg-card">
          {documents.data.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-3 px-3 py-2">
              <span className="min-w-0">
                <span className="block text-[12.5px] font-medium">{libelleDu(d.type)}</span>
                <span className="block text-[10.5px] text-muted-foreground">
                  {[
                    d.echeance ? (d.periode ? `${d.echeance} · ${d.periode}` : d.echeance) : null,
                    d.parNom,
                    dateEnChiffres(jourLocal(new Date(d.deposeLe)), locale),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-2">
                <span
                  className={
                    d.visible
                      ? "text-[10px] font-semibold uppercase tracking-[0.1em] text-signal-ok"
                      : "text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground"
                  }
                >
                  {d.visible ? t("cab.depot.liste.visible") : t("cab.depot.liste.interne")}
                </span>
                <button
                  type="button"
                  disabled={telecharger.isPending}
                  onClick={() => telecharger.mutate(d)}
                  className="border border-border px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] hover:border-foreground disabled:opacity-40"
                >
                  {t("cab.depot.liste.telecharger")}
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {telecharger.isError ? (
        <p role="alert" className="text-[12.5px] text-signal-stop">
          {texteDeLErreur(telecharger.error, OU, t("common.error"))}
        </p>
      ) : null}
      {ouvert ? (
        <DeposerUnDocument
          clients={[client]}
          echeances={echeances}
          clientId={client.id}
          onFermer={() => setOuvert(false)}
          onDepose={() => {
            setOuvert(false);
            setDepose(true);
          }}
        />
      ) : null}
    </section>
  );
}
