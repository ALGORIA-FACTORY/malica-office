/**
 * Les comptes de tiers — ce qui est réglé, ce qui reste dû (maquette du 29 décembre 2026).
 *
 * Une facture soldée se lettre seule, dans la base ; ici se voit ce qui reste ouvert, et la
 * comptabilité lettre à la main ce que rien ne reliait, ou défait un lettrage avec un motif. Les
 * totaux affichés sont l'addition exacte de montants déjà rendus.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { EnteteDesLivres } from "@/components/malica/entete-des-livres";
import { FenetreDuGeste } from "@/components/malica/fenetre-du-geste";
import { ChoixDuMotif } from "@/components/malica/choix-du-motif";
import {
  EtatDuLivre,
  TableauDuLivre,
  TuilesDuLivre,
  type GroupeDuLivre,
} from "@/components/malica/page-de-livre";
import { useDossierDesLivres } from "@/hooks/use-dossier-des-livres";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import {
  groupesATraiter,
  groupesLettres,
  effetDe,
  plusAncienneOuverte,
  type GroupeDeTiers,
  type SensDeTiers,
} from "@/lib/lettrage-des-tiers";
import { jourCourt, isoleEnLtr, montant, montantSigne, sansSigne } from "@/lib/lisible";
import { motifComplet, type MotifChoisi } from "@/lib/motif-choisi";
import { office } from "@/verticals/malica-office/composition";
import type { LigneDeTiers } from "@malica/socle/ports/repositories";
import { estNul, sommeDecimale } from "@malica/socle/somme-decimale";

import "@/styles-rapprochement.css";

export const Route = createFileRoute("/_authenticated/cabinet/tiers")({
  staticData: { titre: "cab.nav.tiers" },
  component: ComptesDeTiers,
});

/** Combien de lettrages la liste ajoute à chaque fois : les plus récents d'abord. */
const PAGE = 20;
const SENS = [
  ["facture_achat", "cab.tiers.fournisseurs"],
  ["facture_vente", "cab.tiers.clients"],
] as const;

type Volet =
  | { type: "lettrer"; groupe: GroupeDeTiers; cochees: ReadonlySet<string> }
  | { type: "delettrer"; groupe: GroupeDeTiers; saisi: MotifChoisi };

function ComptesDeTiers() {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { clients, chargement: clientsEnCours, dossier } = useDossierDesLivres();
  const client = clients.find((c) => c.tenantId === dossier?.id) ?? null;
  // Mandat terminé : l'archive se relit, rien ne s'y ajoute (la base refuse aussi).
  const lectureSeule = client !== null && client.engagementStatus !== "actif";
  const [sens, setSens] = useState<SensDeTiers>("facture_achat");
  const [lettrages, setLettrages] = useState(PAGE);
  const [volet, setVolet] = useState<Volet | null>(null);
  const [error, setError] = useState<string | null>(null);

  const enClair = (e: unknown) =>
    texteDeLErreur(e, "routes/_authenticated/cabinet.tiers", t("common.error"));

  const lire = (s: SensDeTiers, n: number) => ({
    queryKey: ["tiers-lignes", client?.tenantId, s, n],
    queryFn: () =>
      office().tiers.lignesDuCompte({ tenantId: client!.tenantId, sens: s, lettrages: n }),
    enabled: !!client,
    // Un règlement passé sur un autre écran lettre ici : la liste se relit à chaque ouverture.
    staleTime: 0,
  });
  const lecture = useQuery({
    ...lire(sens, lettrages),
    // « Afficher plus » garde la liste sous les yeux pendant qu'elle s'allonge.
    placeholderData: (avant, requete) =>
      requete?.queryKey[1] === client?.tenantId && requete?.queryKey[2] === sens
        ? avant
        : undefined,
  });
  // Le numéro de l'autre compte se lit aussi : la bascule nomme les deux.
  const autre = useQuery(lire(sens === "facture_achat" ? "facture_vente" : "facture_achat", PAGE));
  const journaux = useQuery({
    queryKey: ["journaux", locale],
    queryFn: () => office().referential.journaux(locale),
    staleTime: Infinity,
  });
  const motifs = useQuery({
    queryKey: ["motifs", locale, "delettrage"],
    queryFn: () => office().supervision.motifs(locale, "delettrage"),
  });

  const fermer = () => {
    setVolet(null);
    setError(null);
  };
  const faire = useMutation({
    mutationFn: async (geste: () => Promise<unknown>) => {
      await geste();
    },
    onSuccess: async () => {
      fermer();
      await qc.invalidateQueries({ queryKey: ["tiers-lignes"] });
    },
    onError: (e: unknown) => setError(enClair(e)),
  });

  const lignes = lecture.data?.lignes ?? [];
  const ouvertes = lignes.filter((l) => l.lettrage === null);
  const lettrees = lecture.data?.lettrees ?? 0;
  const ancienne = plusAncienneOuverte(ouvertes, sens);
  // Un lettrage tombe à zéro : le solde du compte est celui de ses lignes ouvertes.
  const solde = sommeDecimale(ouvertes.map((l) => effetDe(l, sens)));
  const nomDuJournal = (code: string) =>
    journaux.data?.find((j) => j.code === code)?.libelle ?? code;
  const nom = (g: GroupeDeTiers) => g.nom ?? t("cab.tiers.sans_nom");
  const cote = (l: LigneDeTiers) => t(estNul(l.debit) ? "cab.jdj.col.credit" : "cab.jdj.col.debit");

  const ligneDuTableau = (l: LigneDeTiers) => ({
    cle: l.id,
    ...(l.pieceId
      ? {
          onOuvrir: () =>
            void navigate({ to: "/cabinet/piece/$pieceId", params: { pieceId: l.pieceId! } }),
        }
      : {}),
    cellules: [
      <span key="d" className="num">
        {jourCourt(l.at, locale)}
      </span>,
      <span key="l" className="cb-livre-dit">
        <span dir="auto">{l.libelle}</span>
        <small>
          {nomDuJournal(l.journal)} · <bdi>{l.compte}</bdi>
          {/* Au téléphone les deux colonnes n'en font qu'une : le côté se dit. */}
          <span className="sm:hidden"> · {cote(l)}</span>
        </small>
      </span>,
      estNul(l.debit) ? null : montant(l.debit, locale),
      estNul(l.credit) ? null : montant(l.credit, locale),
      l.lettrage ? (
        <EtatDuLivre ton="ok">
          <span className="sr-only">{t("cab.tiers.lettree")} </span>
          {l.lettrage.code}
        </EtatDuLivre>
      ) : (
        <EtatDuLivre ton="am">
          {t(l.partielle ? "cab.tiers.partielle" : "cab.tiers.ouverte")}
        </EtatDuLivre>
      ),
    ],
  });

  const groupes: GroupeDuLivre[] = [
    ...groupesATraiter(ouvertes, sens).map((g) => ({
      cle: g.cle,
      titre: `${nom(g)} · ${
        g.solde
          ? t("cab.tiers.a_lettrer_total", { montant: isoleEnLtr(montant(g.total, locale)) })
          : t(g.total.startsWith("-") ? "cab.tiers.avance" : "cab.tiers.reste_du", {
              montant: isoleEnLtr(montant(sansSigne(g.total), locale)),
            })
      }`,
      geste:
        g.lettrable && !lectureSeule ? (
          <button
            type="button"
            className="cb-bouton"
            {...(g.solde ? { "data-plein": "" } : { "data-petit": "" })}
            aria-label={`${t("cab.banque.match")} · ${nom(g)}`}
            onClick={() =>
              setVolet({
                type: "lettrer",
                groupe: g,
                cochees: new Set(g.solde ? g.lignes.map((l) => l.id) : []),
              })
            }
          >
            {t("cab.banque.match")}
          </button>
        ) : null,
      lignes: g.lignes.map(ligneDuTableau),
    })),
    ...groupesLettres(lignes).map((g) => ({
      cle: g.cle,
      titre: `${nom(g)} · ${t("cab.tiers.solde")}`,
      geste: lectureSeule ? null : (
        <button
          type="button"
          className="cb-bouton"
          data-petit=""
          aria-label={`${t("cab.banque.unmatch")} · ${nom(g)}`}
          onClick={() =>
            setVolet({ type: "delettrer", groupe: g, saisi: { motifId: "", note: "" } })
          }
        >
          {t("cab.banque.unmatch")}
        </button>
      ),
      lignes: g.lignes.map(ligneDuTableau),
    })),
  ];
  const resteALire = lettrees > lignes.length - ouvertes.length;

  // Une ligne sans tiers se lettre avec n'importe lequel : elle se propose sous les siennes.
  const proposees =
    volet?.type === "lettrer"
      ? [
          ...volet.groupe.lignes,
          ...(volet.groupe.tiersCle === null
            ? []
            : ouvertes.filter((l) => l.tiersCle === null && l.compte === volet.groupe.compte)),
        ]
      : [];
  const cochees = volet?.type === "lettrer" ? proposees.filter((l) => volet.cochees.has(l.id)) : [];
  const totalCoche = sommeDecimale(cochees.flatMap((l) => [l.debit, `-${l.credit}`]));

  return (
    <div className="cb-page">
      <EnteteDesLivres
        comptes={{ "/cabinet/tiers": ouvertes.length }}
        gestes={
          <>
            {lectureSeule ? <span className="cb-surtitre">{t("cab.archive.badge")}</span> : null}
            <div className="cb-seg" role="group" aria-label={t("cab.nav.tiers")}>
              {SENS.map(([code, cle]) => {
                const compte = (code === sens ? lecture : autre).data?.compte;
                return (
                  <button
                    key={code}
                    type="button"
                    aria-pressed={code === sens}
                    onClick={() => {
                      setSens(code);
                      setLettrages(PAGE);
                      setError(null);
                    }}
                  >
                    {[t(cle), compte].filter(Boolean).join(" ")}
                  </button>
                );
              })}
            </div>
          </>
        }
      />

      <TuilesDuLivre
        tuiles={[
          {
            cle: "solde",
            intitule: t("cab.tiers.solde_du_compte", { compte: lecture.data?.compte ?? "" }),
            valeur: lecture.data ? isoleEnLtr(montant(solde, locale)) : "—",
          },
          {
            cle: "a-lettrer",
            intitule: t("cab.tiers.a_lettrer"),
            valeur: lecture.data ? ouvertes.length : "—",
            ton: ouvertes.length > 0 ? "am" : undefined,
          },
          {
            cle: "lettrees",
            intitule: t("cab.tiers.lettrees"),
            valeur: lecture.data ? lettrees : "—",
            ton: lettrees > 0 ? "ok" : undefined,
          },
          {
            cle: "ancienne",
            intitule: t("cab.tiers.plus_ancienne"),
            valeur: ancienne ? jourCourt(ancienne, locale) : "—",
          },
        ]}
      />

      {lecture.error ? (
        <p role="alert" className="cb-fen-alerte">
          {enClair(lecture.error)}
        </p>
      ) : null}

      {clientsEnCours || (!!client && lecture.isPending) ? (
        <p role="status" className="text-[13px] text-muted-foreground">
          {t("common.loading")}
        </p>
      ) : !client ? (
        <p className="cb-vide">{t("cab.clients.empty")}</p>
      ) : lecture.data && groupes.length === 0 ? (
        <p className="cb-vide">{t("cab.tiers.vide")}</p>
      ) : lecture.data ? (
        <TableauDuLivre
          legende={t("cab.nav.tiers")}
          colonnes={[
            { titre: t("cab.stocks.date"), largeur: "90px" },
            { titre: t("cab.banque.label"), largeur: "minmax(0,1.6fr)" },
            { titre: t("cab.jdj.col.debit"), largeur: "130px", fin: true, chiffres: true },
            { titre: t("cab.jdj.col.credit"), largeur: "130px", fin: true, chiffres: true },
            { titre: t("cab.tiers.lettre"), largeur: "110px", fin: true },
          ]}
          groupes={groupes}
        />
      ) : null}
      {resteALire ? (
        <div className="flex justify-center">
          <button
            type="button"
            className="cb-bouton"
            disabled={lecture.isFetching}
            onClick={() => setLettrages((n) => n + PAGE)}
          >
            {t("cab.tiers.afficher_plus")}
          </button>
        </div>
      ) : null}

      {volet && client ? (
        <FenetreDuGeste
          titre={t(volet.type === "lettrer" ? "cab.banque.match" : "cab.banque.unmatch")}
          sousTitre={t("cab.tiers.sur_compte", {
            tiers: nom(volet.groupe),
            compte: volet.groupe.compte,
          })}
          lede={t(volet.type === "lettrer" ? "cab.tiers.cocher" : "cab.tiers.delettrer.aide")}
          onFermer={fermer}
        >
          <div className="flex flex-col gap-4">
            {volet.type === "lettrer" ? (
              <>
                <fieldset className="cb-fam-factures">
                  <legend className="sr-only">{t("cab.tiers.cocher")}</legend>
                  <div>
                    {proposees.map((l) => (
                      <label key={l.id}>
                        <input
                          type="checkbox"
                          checked={volet.cochees.has(l.id)}
                          onChange={(e) => {
                            const suivantes = new Set(volet.cochees);
                            if (e.target.checked) suivantes.add(l.id);
                            else suivantes.delete(l.id);
                            setVolet({ ...volet, cochees: suivantes });
                          }}
                        />
                        <span>
                          <strong dir="auto">{l.libelle}</strong>
                          <small>
                            {[
                              jourCourt(l.at, locale),
                              cote(l),
                              l.tiersCle === null ? t("cab.tiers.sans_nom") : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </small>
                        </span>
                        <span className="num" dir="ltr">
                          {montantSigne(sommeDecimale([l.debit, `-${l.credit}`]), locale)}
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <p className="flex justify-between gap-4 font-semibold" aria-live="polite">
                  <span>{t("cab.tiers.total_coche")}</span>
                  <span className="num" dir="ltr">
                    {montantSigne(totalCoche, locale)}
                  </span>
                </p>
              </>
            ) : (
              <ChoixDuMotif
                motifs={motifs.data ?? []}
                choix={volet.saisi}
                noteRequise={t("cab.banque.note.requise")}
                onChoix={(saisi) => setVolet({ ...volet, saisi })}
              />
            )}
            {error ? (
              <p role="alert" className="cb-fen-alerte">
                {error}
              </p>
            ) : null}
            <div className="cb-saisie-pied">
              <button type="button" className="cb-bouton" onClick={fermer}>
                {t("common.cancel")}
              </button>
              {volet.type === "lettrer" ? (
                <button
                  type="button"
                  className="cb-bouton"
                  data-plein=""
                  disabled={faire.isPending || cochees.length < 2 || !estNul(totalCoche)}
                  onClick={() =>
                    faire.mutate(() =>
                      office().tiers.lettrer({
                        tenantId: client.tenantId,
                        ligneIds: cochees.map((l) => l.id),
                      }),
                    )
                  }
                >
                  {t("cab.banque.match")}
                </button>
              ) : (
                <button
                  type="button"
                  className="cb-bouton"
                  data-plein=""
                  disabled={faire.isPending || !motifComplet(motifs.data ?? [], volet.saisi)}
                  onClick={() =>
                    faire.mutate(() =>
                      office().tiers.delettrer({
                        lettrageId: volet.groupe.lignes[0]!.lettrage!.id,
                        motifId: volet.saisi.motifId,
                        note: volet.saisi.note.trim() || null,
                      }),
                    )
                  }
                >
                  {t("cab.banque.unmatch")}
                </button>
              )}
            </div>
          </div>
        </FenetreDuGeste>
      ) : null}
    </div>
  );
}
