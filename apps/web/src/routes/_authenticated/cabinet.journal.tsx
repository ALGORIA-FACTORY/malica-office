/**
 * Le journal du jour d'un client, comme l'onglet « Journal du jour » de la maquette « Livres » :
 * quatre tuiles (écritures, débit, crédit, équilibre) et les lignes du jour, compte par compte.
 *
 * L'écran ne calcule rien : les totaux et l'équilibre viennent de l'API, devise par devise. Il ne
 * modifie rien non plus : corriger une écriture se fait sur sa pièce (contre-passation et écriture
 * nouvelle, R7). L'export vers un logiciel comptable est l'écran « Logiciel ».
 */
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { FileText, Plus } from "lucide-react";
import { useEffect, useRef } from "react";

import { useCabinet } from "@/components/malica/cabinet-context";
import { ecrireDossierCourant } from "@/components/malica/dossier-courant";
import { EcritureLibre } from "@/components/malica/ecriture-libre";
import { EnteteDesLivres } from "@/components/malica/entete-des-livres";
import { TableauDuLivre, TuilesDuLivre } from "@/components/malica/page-de-livre";
import { useDossierDesLivres } from "@/hooks/use-dossier-des-livres";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { jourLisible } from "@/lib/journal-du-jour";
import { montant } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";
import { estNul } from "@malica/socle/somme-decimale";

export const Route = createFileRoute("/_authenticated/cabinet/journal")({
  head: () => ({
    meta: [
      { title: "Journal du jour — Malica Office" },
      {
        name: "description",
        content: "Les écritures du jour d'un client, compte par compte, et leur équilibre.",
      },
    ],
  }),
  validateSearch: (s: Record<string, unknown>): { client?: string; jour?: string } => {
    const jour = jourLisible(s["jour"]);
    return {
      ...(typeof s["client"] === "string" ? { client: s["client"] } : {}),
      ...(jour ? { jour } : {}),
    };
  },
  component: CabinetJournal,
});

function CabinetJournal() {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const { client, jour } = Route.useSearch();
  const { clients, dossier, chargement } = useDossierDesLivres();
  // Un lien qui nomme un client (depuis une pièce, un dossier) en fait le dossier des livres.
  // Une fois par lien : le choix fait ensuite dans l'en-tête l'emporte.
  const applique = useRef<string | null>(null);
  useEffect(() => {
    const demande = clients.find((c) => c.tenantId === client);
    if (!demande || applique.current === demande.tenantId) return;
    applique.current = demande.tenantId;
    ecrireDossierCourant({ id: demande.tenantId, name: demande.name });
  }, [client, clients]);

  // Sans jour dans l'adresse, l'API rend celui du cabinet, dans SON fuseau.
  const journal = useQuery({
    queryKey: ["cab-journal-du-jour", org.id, dossier?.id ?? null, jour ?? null, locale],
    queryFn: () => office().journalDuJour.lire(org.id, dossier!.id, jour ?? null, locale),
    enabled: dossier !== null,
  });
  const donnees = journal.data;
  const soldes = donnees?.totaux.soldes ?? [];
  // Les tuiles disent la première devise ; une autre devise du jour se lit dans le tableau.
  const solde = soldes[0] ?? null;
  const tient = soldes.every((x) => x.equilibre);
  const lignes = (donnees?.journaux ?? []).flatMap((j) =>
    j.ecritures.flatMap((e) => e.lignes.map((l) => ({ e, l }))),
  );
  const ouvrirLaPiece = t("cab.jdj.ouvrirLaPiece");

  return (
    <div className="cb-page cb-imprimable">
      <EnteteDesLivres
        gestes={
          <>
            <button
              type="button"
              className="cb-bouton"
              disabled={lignes.length === 0}
              onClick={() => window.print()}
            >
              {t("cab.jdj.imprimer")}
            </button>
            {dossier ? (
              <EcritureLibre
                className="cb-bouton"
                plein
                avecLibelle
                clients={clients.map((c) => ({ id: c.tenantId, nom: c.name }))}
                clientId={dossier.id}
              >
                <Plus className="h-4 w-4" aria-hidden />
                {t("cab.depot.titre.libre")}
              </EcritureLibre>
            ) : null}
          </>
        }
      />

      {journal.isError ? (
        <p role="alert" className="text-[13px] text-signal-stop">
          {texteDeLErreur(journal.error, "journal du jour : lecture", t("common.error"))}
        </p>
      ) : null}

      <TuilesDuLivre
        tuiles={[
          {
            cle: "ecritures",
            intitule: t("cab.jdj.ecritures"),
            valeur: donnees ? donnees.totaux.ecritures : "—",
          },
          {
            cle: "debit",
            intitule: t("cab.jdj.col.debit"),
            valeur: solde ? montant(solde.debit, locale) : "—",
          },
          {
            cle: "credit",
            intitule: t("cab.jdj.col.credit"),
            valeur: solde ? montant(solde.credit, locale) : "—",
          },
          {
            cle: "equilibre",
            intitule: t("cab.jdj.equilibre.titre"),
            valeur:
              soldes.length === 0
                ? "—"
                : tient
                  ? t("cab.jdj.equilibre.oui")
                  : t("cab.jdj.equilibre.non"),
            ...(soldes.length === 0 ? {} : { ton: tient ? ("ok" as const) : ("ko" as const) }),
          },
        ]}
      />

      {chargement || journal.isPending ? (
        <p role="status" className="text-[13px] text-muted-foreground">
          {t("common.loading")}
        </p>
      ) : lignes.length === 0 ? (
        <p className="cb-vide">{t("cab.jdj.vide")}</p>
      ) : (
        <TableauDuLivre
          legende={t("cab.nav.journal")}
          colonnes={[
            { titre: t("cab.jdj.col.compte"), largeur: "90px" },
            { titre: t("cab.jdj.col.libelle"), largeur: "minmax(0,1.6fr)" },
            { titre: t("cab.jdj.col.piece"), largeur: "90px" },
            { titre: t("cab.jdj.col.debit"), largeur: "130px", fin: true, chiffres: true },
            { titre: t("cab.jdj.col.credit"), largeur: "130px", fin: true, chiffres: true },
          ]}
          lignes={lignes.map(({ e, l }) => ({
            cle: `${e.id}-${l.ordinal}`,
            cellules: [
              <span key="c" className="num font-medium">
                {l.compte}
              </span>,
              <span key="l">
                {l.compteLibelle}
                {/* Une ligne convertie d'une pièce en devise : son montant d'origine, au cours. */}
                {l.origine ? (
                  <>
                    <span className="num block text-[11px]" dir="ltr">
                      {montant(l.origine.montant, locale)} {l.origine.devise} ×{" "}
                      {montant(l.origine.taux, locale)} · {l.origine.source}
                    </span>
                    {/* D'où vient le cours (l'officiel, une saisie, une dérogation) et pourquoi. */}
                    <span className="block text-[11px]" dir="auto">
                      {l.origine.libelleOrigineDuCours}
                      {l.origine.motifDuCours ? ` · ${l.origine.motifDuCours}` : ""}
                    </span>
                  </>
                ) : null}
              </span>,
              e.pieceId ? (
                <Link
                  key="p"
                  to="/cabinet/piece/$pieceId"
                  params={{ pieceId: e.pieceId }}
                  aria-label={ouvrirLaPiece}
                  title={e.libelle}
                  className="cb-livre-lien"
                >
                  <FileText className="h-4 w-4" aria-hidden />
                </Link>
              ) : (
                <span key="p" />
              ),
              estNul(l.debit) ? "" : montant(l.debit, locale),
              estNul(l.credit) ? "" : montant(l.credit, locale),
            ],
          }))}
        />
      )}
    </div>
  );
}
