/**
 * L'état de rapprochement — du solde de la banque au solde comptable (maquette du 29 décembre 2026).
 *
 * La base compare et prouve (`banque_etat_lire`) : l'écran montre chaque opération qui explique
 * l'écart, dit ce qui reste sans explication, et n'arrête l'état que s'il ne reste rien. Les
 * totaux affichés sont l'addition exacte de montants déjà rendus.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { enregistrerUnFichier } from "@/capabilities/enregistrer-un-fichier";
import { EnteteDesLivres } from "@/components/malica/entete-des-livres";
import { FenetreDuGeste } from "@/components/malica/fenetre-du-geste";
import {
  EtatDuLivre,
  TableauDuLivre,
  TuilesDuLivre,
  type GroupeDuLivre,
} from "@/components/malica/page-de-livre";
import { useDossierDesLivres } from "@/hooks/use-dossier-des-livres";
import { useI18n, type MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import {
  dateEnChiffres,
  isoleEnLtr,
  jourCourt,
  jourLocal,
  montant,
  montantASaisir,
  montantEtDevise,
  montantSigne,
  sansSigne,
} from "@/lib/lisible";
import { octetsDUnExport } from "@/lib/octets-d-un-export";
import { office } from "@/verticals/malica-office/composition";
import type {
  OperationDeRapprochement,
  RapprochementALire,
} from "@malica/socle/ports/repositories";
import { saisieDecimale } from "@malica/socle/saisie-decimale";
import { estNul, sommeDecimale } from "@malica/socle/somme-decimale";

import "@/styles-rapprochement.css";

export const Route = createFileRoute("/_authenticated/cabinet/etat-de-rapprochement")({
  staticData: { titre: "cab.etat.titre" },
  validateSearch: (s: Record<string, unknown>): { compte?: string } =>
    typeof s["compte"] === "string" && s["compte"] ? { compte: s["compte"] } : {},
  component: EtatDeRapprochementDuCompte,
});

const GROUPES = [
  ["journal", "cab.etat.groupe.journal"],
  ["banque", "cab.etat.groupe.banque"],
  ["ecart", "cab.etat.groupe.ecart"],
] as const satisfies ReadonlyArray<readonly [OperationDeRapprochement["sorte"], MessageKey]>;

/** La valeur du choix « une autre date », dans la liste des dates connues. */
const AUTRE_DATE = "__autre";

/** Pourquoi une opération est dans l'écart, en une ligne. */
function raison({ sorte, effet, ignoree }: OperationDeRapprochement): MessageKey {
  const sort = effet.startsWith("-");
  if (sorte === "journal") return sort ? "cab.etat.raison.emis" : "cab.etat.raison.recu";
  if (sorte === "ecart") return "cab.etat.raison.ecart";
  if (ignoree) return "cab.etat.raison.ignoree";
  return sort ? "cab.etat.raison.creditee" : "cab.etat.raison.debitee";
}

/** Un solde peut être négatif : le compte est à découvert. */
function soldeSaisi(texte: string): string | null {
  const [, moins, reste] = /^\s*([-−]?)(.*)$/u.exec(texte)!;
  const lu = saisieDecimale(reste!);
  return lu === null ? null : `${moins ? "-" : ""}${lu}`;
}

interface Saisie {
  au: string;
  depart: string;
  soldeDepart: string;
  soldeBanque: string;
}

function EtatDeRapprochementDuCompte() {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { compte: demande } = Route.useSearch();
  const { clients, chargement: clientsEnCours, dossier } = useDossierDesLivres();
  const client = clients.find((c) => c.tenantId === dossier?.id) ?? null;
  // Mandat terminé : l'archive se relit, rien ne s'y ajoute (la base refuse aussi).
  const lectureSeule = client !== null && client.engagementStatus !== "actif";
  const [base, setBase] = useState<Pick<RapprochementALire, "au" | "saisi">>({
    au: null,
    saisi: null,
  });
  const [saisie, setSaisie] = useState<Saisie | null>(null);
  const [justification, setJustification] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const enClair = (e: unknown) =>
    texteDeLErreur(e, "routes/_authenticated/cabinet.etat-de-rapprochement", t("common.error"));

  const comptes = useQuery({
    queryKey: ["banque-comptes", client?.tenantId],
    queryFn: () => office().banque.listAccounts(client!.tenantId),
    enabled: !!client,
  });
  const compteRows = comptes.data ?? [];
  const compte = compteRows.find((c) => c.id === demande) ?? compteRows[0] ?? null;
  const entree: RapprochementALire = {
    tenantId: client?.tenantId ?? "",
    compteId: compte?.id ?? "",
    ...base,
  };
  const lecture = useQuery({
    queryKey: ["banque-etat", entree],
    queryFn: () => office().rapprochement.lire(entree),
    enabled: !!client && !!compte,
    // Une écriture passée sur un autre écran change l'état : il se relit à chaque ouverture.
    staleTime: 0,
  });
  const r = lecture.data ?? null;
  const etat = r?.etat ?? null;

  const arreter = useMutation({
    mutationFn: (texte: string | null) =>
      office().rapprochement.arreter({ ...entree, au: r!.au, justification: texte }),
    onSuccess: async () => {
      setError(null);
      setJustification(null);
      setBase({ au: r!.au, saisi: null });
      await qc.invalidateQueries({ queryKey: ["banque-etat"] });
    },
    onError: (e: unknown) => setError(enClair(e)),
  });
  const exporter = useMutation({
    mutationFn: async () => {
      const e = await office().rapprochement.exporter({ ...entree, au: r!.au });
      await enregistrerUnFichier(
        new Blob([octetsDUnExport(e)], { type: e.typeMime }),
        e.nomDeFichier,
      );
    },
    onSuccess: () => setError(null),
    onError: (e: unknown) => setError(enClair(e)),
  });

  const ouvrirLaSaisie = () =>
    setSaisie({
      au: r?.au ?? "",
      depart: r?.depart?.le ?? "",
      soldeDepart: r?.depart ? montantASaisir(r.depart.solde, locale) : "",
      soldeBanque: "",
    });
  const lue = saisie && {
    depart: saisie.depart,
    soldeDepart: soldeSaisi(saisie.soldeDepart),
    soldeBanque: soldeSaisi(saisie.soldeBanque),
  };
  const saisieComplete =
    !!saisie?.au &&
    !!lue?.depart &&
    lue.soldeDepart !== null &&
    lue.soldeBanque !== null &&
    lue.depart <= saisie.au;

  const explique = !!etat && estNul(etat.nonExplique);
  const departDiffere = !!etat && !estNul(etat.ecartDepart);
  // Ce que la banque et les opérations nommées donnent : le solde que le journal devrait porter.
  const attendu = etat
    ? sommeDecimale([etat.soldeBanque, ...etat.operations.map((o) => o.effet), etat.ecartDepart])
    : null;
  const ecartExplique = etat
    ? sommeDecimale([...etat.operations.map((o) => o.effet), etat.ecartDepart])
    : null;
  const dejaArrete = !!r?.arrete && !r.arrete.change;
  const jour = (iso: string) => <span className="num">{jourCourt(iso, locale)}</span>;
  const enDevise = (v: string) =>
    isoleEnLtr(montantEtDevise(montant(sansSigne(v), locale), client?.currency));
  const dit = (fort: boolean, titre: string, sous: string) => (
    <span className="cb-livre-dit">
      {fort ? <strong>{titre}</strong> : <span dir="auto">{titre}</span>}
      <small>{sous}</small>
    </span>
  );
  const versLaPiece = (pieceId: string, texte: string) => (
    <Link to="/cabinet/piece/$pieceId" params={{ pieceId }} className="cb-bouton" data-petit="">
      {texte}
    </Link>
  );

  const groupes: GroupeDuLivre[] =
    etat && r?.au
      ? [
          {
            cle: "banque-solde",
            titre: "",
            lignes: [
              {
                cle: "banque",
                cellules: [
                  jour(r.au),
                  dit(true, t("cab.etat.banque"), t(`cab.etat.source.${r.source ?? "saisi"}`)),
                  isoleEnLtr(montant(etat.soldeBanque, locale)),
                  r.pieceId ? versLaPiece(r.pieceId, t("cab.etat.voir_releve")) : null,
                ],
              },
            ],
          },
          ...GROUPES.map(([sorte, titre]) => ({
            cle: sorte,
            titre: t(titre),
            lignes: etat.operations
              .filter((o) => o.sorte === sorte)
              .map((o) => ({
                cle: `${o.sorte}-${o.ecritureId ?? ""}-${o.ligneId ?? ""}`,
                cellules: [
                  jour(o.at),
                  dit(false, o.libelle, t(raison(o))),
                  isoleEnLtr(montantSigne(o.effet, locale)),
                  o.ligneId && compte ? (
                    <Link
                      to="/cabinet/rapprochement"
                      search={{ compte: compte.id, ligne: o.ligneId }}
                      className="cb-bouton"
                      data-petit=""
                    >
                      {t(
                        sorte === "banque" && !o.ignoree
                          ? "cab.banque.repondre"
                          : "cab.etat.ouvrir",
                      )}
                    </Link>
                  ) : o.pieceId ? (
                    versLaPiece(o.pieceId, t("cab.etat.ouvrir"))
                  ) : null,
                ],
              })),
          })).filter((g) => g.lignes.length > 0),
          {
            cle: "journal-solde",
            titre: "",
            lignes: [
              ...(departDiffere
                ? [
                    {
                      cle: "depart",
                      cellules: [
                        jour(etat.depart),
                        dit(
                          false,
                          t("cab.etat.depart.differe"),
                          t("cab.etat.depart.detail", {
                            banque: enDevise(etat.soldeDepart ?? "0"),
                            journal: enDevise(etat.departAuJournal),
                          }),
                        ),
                        isoleEnLtr(montantSigne(etat.ecartDepart, locale)),
                        <EtatDuLivre key="e" ton={dejaArrete ? "ok" : "am"}>
                          {t(
                            dejaArrete ? "cab.etat.depart.justifie" : "cab.etat.depart.a_justifier",
                          )}
                        </EtatDuLivre>,
                      ],
                    },
                  ]
                : []),
              {
                cle: "comptable",
                cellules: [
                  jour(r.au),
                  dit(
                    true,
                    t(explique ? "cab.etat.retrouve" : "cab.etat.attendu"),
                    explique
                      ? t("cab.etat.egal_au", { compte: etat.compte })
                      : t("cab.etat.journal_donne", {
                          compte: etat.compte,
                          montant: isoleEnLtr(montant(etat.soldeComptable, locale)),
                        }),
                  ),
                  isoleEnLtr(montant(attendu!, locale)),
                  <EtatDuLivre key="e" ton={explique ? "ok" : "ko"}>
                    {explique
                      ? t("cab.etat.egal")
                      : t("cab.banque.manque.ecart", {
                          montant: montant(sansSigne(etat.nonExplique), locale),
                        })}
                  </EtatDuLivre>,
                ],
              },
            ],
          },
        ]
      : [];

  const erreurVisible = error ? (
    <p role="alert" className="cb-fen-alerte">
      {error}
    </p>
  ) : null;
  const attente =
    clientsEnCours || (!!client && comptes.isPending) || (!!compte && lecture.isPending);

  return (
    <div className="cb-page">
      <EnteteDesLivres
        actif="/cabinet/rapprochement"
        comptes={{
          "/cabinet/rapprochement":
            etat?.operations.filter((o) => o.sorte === "banque" && !o.ignoree).length ?? 0,
        }}
        gestes={
          <>
            <Link
              to="/cabinet/rapprochement"
              search={compte ? { compte: compte.id } : {}}
              className="cb-bouton"
            >
              {t("cab.banque.lines")}
            </Link>
            <button
              type="button"
              className="cb-bouton"
              disabled={!etat || exporter.isPending}
              onClick={() => exporter.mutate()}
            >
              {t("cab.etat.exporter")}
            </button>
            {lectureSeule ? (
              <span className="cb-surtitre">{t("cab.archive.badge")}</span>
            ) : (
              <button
                type="button"
                className="cb-bouton"
                data-plein=""
                disabled={!etat || !explique || dejaArrete || arreter.isPending}
                onClick={() => (departDiffere ? setJustification("") : arreter.mutate(null))}
              >
                {t(dejaArrete ? "cab.etat.arrete" : "cab.etat.arreter")}
              </button>
            )}
          </>
        }
      />

      <TuilesDuLivre
        tuiles={[
          {
            cle: "banque",
            intitule:
              r && (r.dates.length > 0 || base.saisi) ? (
                <label className="cb-tuile-choix">
                  {t("cab.etat.banque")}
                  <span className="sr-only">{t("common.date")}</span>
                  <select
                    value={r.au ?? ""}
                    onChange={(e) =>
                      e.target.value === AUTRE_DATE
                        ? ouvrirLaSaisie()
                        : setBase({ au: e.target.value, saisi: null })
                    }
                  >
                    {base.saisi && r.au ? (
                      <option value={r.au}>{dateEnChiffres(r.au, locale)}</option>
                    ) : null}
                    {r.dates
                      .filter((d) => !base.saisi || d.au !== r.au)
                      .map((d) => (
                        <option key={d.au} value={d.au}>
                          {dateEnChiffres(d.au, locale)}
                        </option>
                      ))}
                    <option value={AUTRE_DATE}>{t("cab.etat.autre_date")}</option>
                  </select>
                </label>
              ) : (
                t("cab.etat.banque")
              ),
            valeur: etat ? isoleEnLtr(montant(etat.soldeBanque, locale)) : "—",
          },
          {
            cle: "comptable",
            intitule:
              compteRows.length > 1 ? (
                <label className="cb-tuile-choix">
                  {t("cab.etat.comptable")}
                  <span className="sr-only">{t("cab.banque.account")}</span>
                  <select
                    value={compte?.id ?? ""}
                    onChange={(e) => {
                      setBase({ au: null, saisi: null });
                      setError(null);
                      void navigate({
                        to: "/cabinet/etat-de-rapprochement",
                        search: { compte: e.target.value },
                        replace: true,
                      });
                    }}
                  >
                    {compteRows.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                [t("cab.etat.comptable"), compte?.accountCode].filter(Boolean).join(" · ")
              ),
            valeur: etat ? isoleEnLtr(montant(etat.soldeComptable, locale)) : "—",
          },
          {
            cle: "explique",
            intitule: t("cab.etat.explique"),
            valeur: ecartExplique ? montant(sansSigne(ecartExplique), locale) : "—",
          },
          {
            cle: "non-explique",
            intitule: t("cab.etat.non_explique"),
            valeur: etat ? montant(sansSigne(etat.nonExplique), locale) : "—",
            ton: etat ? (explique ? "ok" : "ko") : undefined,
          },
        ]}
      />

      {lecture.error || comptes.error ? (
        <p role="alert" className="cb-fen-alerte">
          {enClair(lecture.error ?? comptes.error)}
        </p>
      ) : null}
      {etat && !explique ? (
        <p role="alert" className="cb-fen-alerte">
          {t("cab.etat.alerte", { montant: enDevise(etat.nonExplique) })}
        </p>
      ) : null}
      {justification === null ? erreurVisible : null}
      {r?.arrete ? (
        <p className="cb-fen-note">
          {[
            r.arrete.par
              ? t("cab.etat.arrete_par", {
                  jour: jourLocalEnChiffres(r.arrete.arreteLe, locale),
                  par: r.arrete.par,
                })
              : t("cab.etat.arrete_le", { jour: jourLocalEnChiffres(r.arrete.arreteLe, locale) }),
            r.arrete.justification,
            r.arrete.change ? t("cab.etat.change") : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      ) : null}

      {attente ? (
        <p role="status" className="text-[13px] text-muted-foreground">
          {t("common.loading")}
        </p>
      ) : !client ? (
        <p className="cb-vide">{t("cab.clients.empty")}</p>
      ) : !compte ? (
        <p className="cb-vide">{t("cab.banque.noaccount")}</p>
      ) : etat ? (
        <TableauDuLivre
          legende={t("cab.etat.titre")}
          colonnes={[
            { titre: t("cab.stocks.date"), largeur: "90px" },
            { titre: t("cab.banque.operation"), largeur: "minmax(0,1.6fr)" },
            { titre: t("cab.etat.effet"), largeur: "170px", fin: true, chiffres: true },
            { titre: t("cab.banque.action"), largeur: "140px", fin: true },
          ]}
          groupes={groupes}
        />
      ) : r ? (
        <div className="cb-vide">
          <p>{t("cab.etat.sans_solde")}</p>
          <button type="button" className="cb-bouton" onClick={ouvrirLaSaisie}>
            {t("cab.etat.saisir")}
          </button>
        </div>
      ) : null}

      {/* ---- la banque n'a pas donné de relevé lisible : ses deux soldes se saisissent */}
      {saisie && compte ? (
        <FenetreDuGeste
          titre={t("cab.etat.saisir")}
          sousTitre={compte.label}
          lede={t("cab.etat.saisir.aide")}
          onFermer={() => setSaisie(null)}
        >
          <div className="flex flex-col gap-4">
            {(
              [
                ["depart", "soldeDepart", "cab.etat.saisir.depart", "cab.etat.saisir.solde_depart"],
                ["au", "soldeBanque", "cab.etat.saisir.au", "cab.etat.saisir.solde_banque"],
              ] as const
            ).map(([date, solde, titreDate, titreSolde]) => (
              <div key={date} className="grid gap-4 sm:grid-cols-2">
                <label className="cb-champ-bloc">
                  {t(titreDate)}
                  <input
                    type="date"
                    className="num"
                    max={jourLocal(new Date())}
                    value={saisie[date]}
                    onChange={(e) => setSaisie({ ...saisie, [date]: e.target.value })}
                  />
                </label>
                <label className="cb-champ-bloc">
                  {t(titreSolde)}
                  <input
                    className="num"
                    inputMode="text"
                    autoComplete="off"
                    value={saisie[solde]}
                    onChange={(e) => setSaisie({ ...saisie, [solde]: e.target.value })}
                  />
                </label>
              </div>
            ))}
            <div className="cb-saisie-pied">
              <button type="button" className="cb-bouton" onClick={() => setSaisie(null)}>
                {t("common.cancel")}
              </button>
              <button
                type="button"
                className="cb-bouton"
                data-plein=""
                disabled={!saisieComplete}
                onClick={() => {
                  setBase({
                    au: saisie.au,
                    saisi: {
                      depart: lue!.depart,
                      soldeDepart: lue!.soldeDepart!,
                      soldeBanque: lue!.soldeBanque!,
                    },
                  });
                  setSaisie(null);
                }}
              >
                {t("cab.etat.saisir.voir")}
              </button>
            </div>
          </div>
        </FenetreDuGeste>
      ) : null}

      {/* ---- le solde de départ diffère du journal : l'état ne s'arrête pas sans le dire */}
      {justification !== null && etat ? (
        <FenetreDuGeste
          titre={t("cab.etat.arreter")}
          lede={t("cab.etat.justifier", { montant: enDevise(etat.ecartDepart) })}
          onFermer={() => setJustification(null)}
        >
          <div className="flex flex-col gap-4">
            <label className="cb-champ-bloc">
              {t("cab.etat.justification")}
              <textarea
                rows={3}
                value={justification}
                onChange={(e) => setJustification(e.target.value)}
              />
            </label>
            {erreurVisible}
            <div className="cb-saisie-pied">
              <button type="button" className="cb-bouton" onClick={() => setJustification(null)}>
                {t("common.cancel")}
              </button>
              <button
                type="button"
                className="cb-bouton"
                data-plein=""
                disabled={!justification.trim() || arreter.isPending}
                onClick={() => arreter.mutate(justification.trim())}
              >
                {t("cab.etat.arreter")}
              </button>
            </div>
          </div>
        </FenetreDuGeste>
      ) : null}
    </div>
  );
}

/** Un instant de la base, au jour du lecteur. */
function jourLocalEnChiffres(instant: string, locale: string): string {
  return dateEnChiffres(jourLocal(new Date(instant)), locale);
}
