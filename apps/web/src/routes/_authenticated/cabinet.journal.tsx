/**
 * Le journal du jour d'un client, comme l'onglet « Journal du jour » de la maquette « Livres » :
 * quatre tuiles (écritures, débit, crédit, équilibre) et les lignes du jour, compte par compte.
 *
 * L'écran ne calcule rien : les totaux et l'équilibre viennent de l'API, devise par devise. Il ne
 * modifie rien non plus : corriger une écriture se fait sur sa pièce (contre-passation et écriture
 * nouvelle, R7). L'export vers un logiciel comptable est l'écran « Logiciel ».
 */
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, FileText, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useCabinet } from "@/components/malica/cabinet-context";
import { ecrireDossierCourant } from "@/components/malica/dossier-courant";
import { EcritureLibre } from "@/components/malica/ecriture-libre";
import { EnteteDesLivres } from "@/components/malica/entete-des-livres";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { TableauDuLivre, TuilesDuLivre } from "@/components/malica/page-de-livre";
import { useDossierDesLivres } from "@/hooks/use-dossier-des-livres";
import { useI18n } from "@/i18n";
import { jourLisible } from "@/lib/journal-du-jour";
import { dateEnLettres, jourLocal, montant } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";
import { plusJours } from "@malica/socle/engines/regles-de-grille/lier";
import { estNul } from "@malica/socle/somme-decimale";

export const Route = createFileRoute("/_authenticated/cabinet/journal")({
  staticData: { titre: "cab.nav.journal" },
  head: () => ({
    meta: [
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

const OU = "routes/_authenticated/cabinet.journal";

function CabinetJournal() {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const { client, jour } = Route.useSearch();
  const { clients, dossier, chargement, lecture } = useDossierDesLivres();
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
  const illisible = (journal.isError && !donnees) || (lecture.isError && !lecture.data);
  const naviguer = useNavigate({ from: Route.fullPath });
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

      {dossier ? (
        <BarreDuJour
          jour={jour ?? donnees?.jour ?? null}
          // Le jour du cabinet vient de l'API ; celui du poste ne sert qu'en l'attendant.
          aujourdhui={donnees?.aujourdhui ?? jourLocal(new Date())}
          onChoisir={(choisi) =>
            void naviguer({ search: (avant) => ({ ...avant, jour: choisi }), resetScroll: false })
          }
        />
      ) : null}

      <LectureEnEchec lectures={[lecture, journal]} ou={OU} surface="comptabilite" />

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

      {illisible ? null : !chargement && !dossier ? (
        <p className="cb-vide">
          {t("cab.logiciel.aucunClient")}{" "}
          <Link to="/cabinet/clients" className="underline">
            {t("cab.cli.ajouter")}
          </Link>
        </p>
      ) : chargement || journal.isPending ? (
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

/**
 * Le jour montré, et de quoi en changer : la veille, le lendemain, ou une date. Le jour vit dans
 * l'adresse. À l'impression, la date reste et les gestes disparaissent (`cb-livre-gestes`).
 */
function BarreDuJour({
  jour,
  aujourdhui,
  onChoisir,
}: {
  /** Le jour montré ; `null` tant que l'API ne l'a pas rendu. */
  jour: string | null;
  /** Le dernier jour qui s'ouvre. */
  aujourdhui: string;
  onChoisir: (jour: string) => void;
}) {
  const { t, locale } = useI18n();
  // La date en cours de frappe : une année se tape chiffre par chiffre.
  const [frappe, setFrappe] = useState<string | null>(null);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="cb-mois-titre" aria-live="polite">
        {jour ? dateEnLettres(jour, locale) : "—"}
      </h2>
      <div className="cb-livre-gestes">
        <button
          type="button"
          className="cb-bouton"
          aria-label={t("cab.jdj.jour.precedent")}
          title={t("cab.jdj.jour.precedent")}
          disabled={!jour}
          onClick={() => jour && onChoisir(plusJours(jour, -1))}
        >
          <ChevronLeft className="h-4 w-4 rtl:rotate-180" aria-hidden />
        </button>
        <span className="cb-champ">
          <input
            type="date"
            className="num"
            aria-label={t("cab.jdj.jour.choisir")}
            value={frappe ?? jour ?? ""}
            max={aujourdhui}
            onChange={(e) => {
              const choisi = jourLisible(e.target.value);
              setFrappe(e.target.value);
              // « 0202-10-01 » : l'année n'est pas finie.
              if (choisi && !choisi.startsWith("0") && choisi <= aujourdhui) onChoisir(choisi);
            }}
            onBlur={() => setFrappe(null)}
          />
        </span>
        <button
          type="button"
          className="cb-bouton"
          aria-label={t("cab.jdj.jour.suivant")}
          title={t("cab.jdj.jour.suivant")}
          disabled={!jour || jour >= aujourdhui}
          onClick={() => jour && onChoisir(plusJours(jour, 1))}
        >
          <ChevronRight className="h-4 w-4 rtl:rotate-180" aria-hidden />
        </button>
      </div>
    </div>
  );
}
