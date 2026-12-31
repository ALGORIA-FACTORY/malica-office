/**
 * Indicateurs — ce que la comptabilité a produit, et où elle s'accumule.
 *
 * ============================================================== POURQUOI
 *
 * Deux vues. L'activité : ce que le Socle a lu, proposé et comptabilisé sur la fenêtre
 * choisie (7 jours, 30 jours, 12 mois), le délai de la lecture à la comptabilisation, d'où
 * viennent les pièces, les motifs de retour et les écritures supervisées par mois. Les
 * clients : la matrice mandat par mandat (attente, traitées, délai, santé). La charge par
 * collaborateur et les affectations vivent dans Équipe.
 *
 * Aucun chiffre n'est calculé ici au-delà d'un compte ou d'un rapport entre deux comptes ; les
 * agrégats viennent de l'API (`supervision.indicateurs`, `supervision.statistiques`,
 * `collab.stats`, `conseil.statistiques`). « Prouvées » est le jugement du moteur déterministe
 * (montants établis), jamais celui d'une IA.
 */
import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import type {
  ClientSummary,
  FenetreDesIndicateurs,
  IndicateursCabinet,
  StatistiquesCabinet,
} from "@malica/socle/ports/repositories";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";

import { useCabinet, useMalicaPanel } from "@/components/malica/cabinet-context";
import {
  Barres,
  Chaleur,
  Etincelle,
  Lignes,
  Parts,
} from "@/components/malica/graphiques-des-indicateurs";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { MalicaNote } from "@/components/malica/office-ui";
import { useChargeDuCabinet } from "@/hooks/use-charge-du-cabinet";
import { useI18n, type MessageKey } from "@/i18n";
import { prioriteDe } from "@/lib/file-cabinet";
import { santeDuMandat, tauxDeRetour } from "@/lib/pilotage";
import { office } from "@/verticals/malica-office/composition";

export const Route = createFileRoute("/_authenticated/cabinet/pilotage")({
  staticData: { titre: "cab.nav.pilotage" },
  component: CabinetPilotage,
});

const OU = "routes/_authenticated/cabinet.pilotage";

type Vue = "activite" | "clients";

const FENETRES: ReadonlyArray<[FenetreDesIndicateurs, MessageKey, MessageKey]> = [
  [7, "cab.ind.fenetre.7", "cab.ind.fenetre.7.long"],
  [30, "cab.ind.fenetre.30", "cab.ind.fenetre.30.long"],
  [365, "cab.ind.fenetre.365", "cab.ind.fenetre.365.long"],
];

function CabinetPilotage() {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const [vue, setVue] = useState<Vue>("activite");
  const [fenetre, setFenetre] = useState<FenetreDesIndicateurs>(30);

  useMalicaPanel(<MalicaNote>{t("cab.pil.panel")}</MalicaNote>, [locale]);

  const indicateurs = useQuery({
    queryKey: ["cab-indicateurs", org.id, fenetre],
    queryFn: () => office().supervision.indicateurs(org.id, fenetre),
  });
  const statistiques = useQuery({
    queryKey: ["cab-statistiques", org.id, locale],
    queryFn: () => office().supervision.statistiques(org.id, locale),
  });
  const queue = useQuery({
    queryKey: ["cab-queue", org.id],
    queryFn: () => office().supervision.queue(org.id),
  });
  const conseil = useQuery({
    queryKey: ["cab-conseil-stats", org.id],
    queryFn: () => office().conseil.statistiques(org.id),
  });
  const etats = useQuery({
    queryKey: ["cab-etat-clients", org.id],
    queryFn: () => office().identity.etatDesClients(org.id),
  });
  const charge = useChargeDuCabinet(org.id);

  const heures = (h: number | null) =>
    h === null
      ? "—"
      : h < 1
        ? t("cab.equipe.moinsUneHeure")
        : t("cab.pil.stats.heures", { h: Math.round(h) });

  // La file des seuls mandats actifs, comme la barre de gauche la compte.
  const actifs = new Set(charge.clientsActifs.map((c) => c.tenantId));
  const file = queue.data?.filter((p) => actifs.has(p.tenantId)) ?? null;

  return (
    <div className="cb-page">
      <header className="cb-entete">
        <h1 className="cb-titre">{t("cab.nav.pilotage")}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <div className="cb-seg" role="group" aria-label={t("cab.ind.vue")}>
            {(
              [
                ["activite", "cab.ind.vue.activite"],
                ["clients", "cab.ind.vue.clients"],
              ] as Array<[Vue, MessageKey]>
            ).map(([v, cle]) => (
              <button key={v} type="button" aria-pressed={vue === v} onClick={() => setVue(v)}>
                {t(cle)}
              </button>
            ))}
          </div>
          {vue === "activite" ? (
            <div className="cb-seg" data-petit role="group" aria-label={t("cab.ind.fenetre")}>
              {FENETRES.map(([f, cle]) => (
                <button
                  key={f}
                  type="button"
                  aria-pressed={fenetre === f}
                  onClick={() => setFenetre(f)}
                >
                  {t(cle)}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </header>

      <LectureEnEchec
        lectures={vue === "activite" ? [indicateurs, statistiques] : []}
        ou={OU}
        surface="comptabilite"
      />

      {vue === "clients" ? (
        <MatriceDesClients charge={charge} heures={heures} />
      ) : indicateurs.isPending ? (
        <p role="status">{t("common.loading")}</p>
      ) : indicateurs.data ? (
        <Activite
          ind={indicateurs.data}
          stats={statistiques.data ?? null}
          heures={heures}
          fenetre={fenetre}
          tuiles={{
            demandes: file ? file.filter((p) => prioriteDe(p) === "demande").length : null,
            doublons: file ? file.filter((p) => prioriteDe(p) === "doublon").length : null,
            conseil: conseil.data
              ? {
                  approuvees: conseil.data.totaux.approuvees,
                  arbitrees: conseil.data.totaux.approuvees + conseil.data.totaux.corrigees,
                }
              : null,
            abonnements: etats.data
              ? {
                  payes: etats.data.filter((e) => e.accesStatut === "actif").length,
                  societes: etats.data.length,
                }
              : null,
          }}
        />
      ) : null}
    </div>
  );
}

function Activite({
  ind,
  stats,
  heures,
  fenetre,
  tuiles,
}: {
  ind: IndicateursCabinet;
  stats: StatistiquesCabinet | null;
  heures: (h: number | null) => string;
  fenetre: FenetreDesIndicateurs;
  tuiles: {
    demandes: number | null;
    doublons: number | null;
    conseil: { approuvees: number; arbitrees: number } | null;
    abonnements: { payes: number; societes: number } | null;
  };
}) {
  const { t, locale } = useI18n();
  const tx = ind.totaux;
  const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : null);
  const longue = t(FENETRES.find(([f]) => f === fenetre)![2]);
  const serie = (k: "lues" | "proposees" | "comptabilisees") => ind.serie.map((p) => p[k]);
  const nomDuJour = (iso: string) =>
    new Intl.DateTimeFormat(langueDesNombres(locale), {
      day: "2-digit",
      month: "2-digit",
      timeZone: "UTC",
    }).format(new Date(`${iso}T00:00:00Z`));
  const nomDuMois = (m: string, format: "narrow" | "short") =>
    new Intl.DateTimeFormat(langueDesNombres(locale), { month: format, timeZone: "UTC" }).format(
      new Date(`${m}-01T00:00:00Z`),
    );

  /* ---- les écritures supervisées, par mois (tous collaborateurs) */
  // Les douze derniers mois, un mois sans supervision compte zéro.
  const parMois = useMemo(() => {
    const carte = new Map<string, number>();
    for (const p of stats?.parMois ?? []) {
      carte.set(p.mois, (carte.get(p.mois) ?? 0) + p.supervisees);
    }
    const maintenant = new Date();
    return Array.from({ length: 12 }, (_, i) => {
      const d = new Date(Date.UTC(maintenant.getFullYear(), maintenant.getMonth() - 11 + i, 1));
      const m = d.toISOString().slice(0, 7);
      return [m, carte.get(m) ?? 0] as const;
    });
  }, [stats]);
  const totalSupervisees = parMois.reduce((n, [, v]) => n + v, 0);
  const motifs = stats?.motifsDeRetour ?? [];
  const totalRetours = motifs.reduce((n, m) => n + m.retours, 0);
  const pic = ind.serie.reduce<(typeof ind.serie)[number] | null>(
    (m, p) => (m === null || p.recues > m.recues ? p : m),
    null,
  );
  const prouvees = pct(tx.prouvees, tx.jugees);
  const delais = [
    ["moinsDe4h", "cab.ind.delai.moinsDe4h", ind.delais.moinsDe4h],
    ["de4a24h", "cab.ind.delai.de4a24h", ind.delais.de4a24h],
    ["de1a3j", "cab.ind.delai.de1a3j", ind.delais.de1a3j],
    ["plusDe3j", "cab.ind.delai.plusDe3j", ind.delais.plusDe3j],
  ] as const;
  const maxDelai = Math.max(...delais.map(([, , v]) => v));

  return (
    <>
      <div className="cb-kpis">
        <Grand
          label={t("cab.pil.stats.lues")}
          valeur={String(tx.lues)}
          ctx={longue}
          serie={serie("lues")}
        />
        <Grand
          label={t("cab.pil.stats.proposees")}
          valeur={String(tx.proposees)}
          ctx={
            pct(tx.proposees, tx.lues) === null
              ? longue
              : t("cab.ind.desLues", { pct: pct(tx.proposees, tx.lues)! })
          }
          serie={serie("proposees")}
        />
        <Grand
          label={t("cab.ind.comptabilisees")}
          valeur={String(tx.comptabilisees)}
          ctx={
            pct(tx.comptabilisees, tx.proposees) === null
              ? longue
              : t("cab.ind.desPropositions", { pct: pct(tx.comptabilisees, tx.proposees)! })
          }
          serie={serie("comptabilisees")}
          ton="ok"
        />
        <Grand
          label={t("cab.equipe.kpi.delai")}
          valeur={heures(tx.delaiMedianHeures)}
          ctx={t("cab.ind.delai.ctx")}
        />
      </div>

      <div className="cb-tuiles">
        <Tuile
          label={t("cab.ind.prouvees")}
          valeur={prouvees === null ? "—" : `${prouvees} %`}
          ctx={t("cab.ind.prouvees.ctx", { n: tx.prouvees, count: tx.jugees })}
          ton="ok"
        />
        <Tuile
          label={t("cab.ind.demandes")}
          valeur={tuiles.demandes === null ? "—" : String(tuiles.demandes)}
          ctx={t("cab.ind.demandes.ctx")}
          ton={tuiles.demandes ? "am" : undefined}
        />
        <Tuile label={t("cab.ind.recues")} valeur={String(tx.recues)} ctx={longue} />
        <Tuile
          label={t("cab.ind.doublons")}
          valeur={tuiles.doublons === null ? "—" : String(tuiles.doublons)}
          ctx={t("cab.ind.doublons.ctx")}
        />
        <Tuile
          label={t("cab.top.conseil")}
          valeur={
            tuiles.conseil === null
              ? "—"
              : `${tuiles.conseil.approuvees} / ${tuiles.conseil.arbitrees}`
          }
          ctx={t("cab.ind.conseil.ctx")}
        />
        <Tuile
          label={t("cab.ind.abonnements")}
          valeur={tuiles.abonnements === null ? "—" : String(tuiles.abonnements.payes)}
          ctx={
            tuiles.abonnements === null
              ? ""
              : t("cab.ind.abonnements.ctx", { count: tuiles.abonnements.societes })
          }
        />
      </div>

      <div className="cb-ind-grille">
        <section className="cb-carte cb-graphe" aria-labelledby="ind-mois">
          <header>
            <h2 id="ind-mois">{t("cab.pil.stats.mois")}</h2>
            {totalSupervisees > 0 ? (
              <span className="num-cb">
                {t("cab.ind.mois.total", { n: totalSupervisees, mois: parMois.length })}
              </span>
            ) : null}
          </header>
          {stats === null ? (
            <p className="cb-note">—</p>
          ) : totalSupervisees === 0 ? (
            <p className="cb-note">{t("cab.pil.stats.mois.vide")}</p>
          ) : (
            <Barres
              label={t("cab.pil.stats.mois")}
              barres={parMois.map(([m, v]) => ({
                cle: m,
                etiquette: nomDuMois(m, "narrow"),
                valeur: v,
              }))}
              appui={(i) => i === parMois.length - 1}
            />
          )}
        </section>

        <div className="flex flex-col gap-3">
          <section className="cb-carte cb-graphe" aria-labelledby="ind-socle">
            <header>
              <h2 id="ind-socle">
                {t("cab.ind.socle", { fenetre: t(FENETRES.find(([f]) => f === fenetre)![1]) })}
              </h2>
            </header>
            <Lignes
              epaisse
              max={tx.lues}
              lignes={[
                { cle: "lues", libelle: t("cab.pil.stats.lues"), valeur: tx.lues },
                { cle: "proposees", libelle: t("cab.pil.stats.proposees"), valeur: tx.proposees },
                {
                  cle: "comptabilisees",
                  libelle: t("cab.pil.stats.comptabilisees"),
                  valeur: tx.comptabilisees,
                  ton: "ok",
                },
              ]}
            />
          </section>
          <section className="cb-carte cb-graphe" aria-labelledby="ind-motifs">
            <header>
              <h2 id="ind-motifs">{t("cab.ind.motifs")}</h2>
              {totalRetours > 0 ? (
                <span className="num-cb">{t("cab.ind.retours", { count: totalRetours })}</span>
              ) : null}
            </header>
            {stats === null ? (
              <p className="cb-note">—</p>
            ) : motifs.length === 0 ? (
              <p className="cb-note">{t("cab.pil.stats.motifs.vide")}</p>
            ) : (
              <Lignes
                max={Math.max(...motifs.map((m) => m.retours))}
                lignes={motifs.map((m) => ({ cle: m.label, libelle: m.label, valeur: m.retours }))}
              />
            )}
          </section>
        </div>
      </div>

      <div className="cb-ind-bas">
        <section className="cb-carte cb-graphe" aria-labelledby="ind-chaleur">
          <header>
            <h2 id="ind-chaleur">
              {t(ind.pas === "jour" ? "cab.ind.chaleur.jour" : "cab.ind.chaleur.mois")}
            </h2>
            {pic && pic.recues > 0 ? (
              <span className="num-cb">
                {t("cab.ind.pic", {
                  n: pic.recues,
                  quand:
                    ind.pas === "jour" ? nomDuJour(pic.periode) : nomDuMois(pic.periode, "short"),
                })}
              </span>
            ) : null}
          </header>
          <Chaleur
            label={t(ind.pas === "jour" ? "cab.ind.chaleur.jour" : "cab.ind.chaleur.mois")}
            cases={ind.serie.map((p) => ({
              cle: p.periode,
              titre: ind.pas === "jour" ? nomDuJour(p.periode) : nomDuMois(p.periode, "short"),
              valeur: p.recues,
            }))}
          />
          <p className="cb-chaleur-legende" aria-hidden>
            <span>{t("cab.ind.moins")}</span>
            {[1, 2, 3, 4].map((n) => (
              <i key={n} data-niveau={n} />
            ))}
            <span>{t("cab.ind.plus")}</span>
          </p>
        </section>

        <section className="cb-carte cb-graphe" aria-labelledby="ind-sources">
          <header>
            <h2 id="ind-sources">{t("cab.ind.sources")}</h2>
          </header>
          <Parts
            centre={tx.recues}
            sousCentre={t("cab.ind.pieces", { count: tx.recues })}
            parts={[
              {
                cle: "photo",
                libelle: t("cab.ind.source.photo"),
                valeur: ind.sources.photo,
                ton: "ok",
              },
              { cle: "pdf", libelle: t("cab.ind.source.pdf"), valeur: ind.sources.pdf, ton: "az" },
              {
                cle: "depot",
                libelle: t("cab.ind.source.depot"),
                valeur: ind.sources.depot,
                ton: "t2",
              },
            ]}
          />
        </section>

        <section className="cb-carte cb-graphe" aria-labelledby="ind-delais">
          <header>
            <h2 id="ind-delais">{t("cab.ind.delais")}</h2>
            {tx.delaiMedianHeures !== null ? (
              <span className="num-cb">
                {t("cab.ind.mediane", { delai: heures(tx.delaiMedianHeures) })}
              </span>
            ) : null}
          </header>
          <Barres
            label={t("cab.ind.delais")}
            barres={delais.map(([cle, libelle, v]) => ({
              cle,
              etiquette: t(libelle),
              valeur: v,
              ...(cle === "plusDe3j" && v > 0 ? { ton: "am" as const } : {}),
            }))}
            appui={(i) =>
              maxDelai > 0 && delais[i]![2] === maxDelai && delais[i]![0] !== "plusDe3j"
            }
          />
        </section>
      </div>
    </>
  );
}

function Grand({
  label,
  valeur,
  ctx,
  serie,
  ton,
}: {
  label: string;
  valeur: string;
  ctx: string;
  serie?: readonly number[];
  ton?: "ok";
}) {
  return (
    <div className="cb-carte cb-kpi" data-grand>
      <p>{label}</p>
      <div className="flex items-end justify-between gap-3">
        <strong data-ton={ton}>{valeur}</strong>
        {serie && serie.length > 1 ? <Etincelle valeurs={serie} ton={ton} /> : null}
      </div>
      <small title={ctx}>{ctx}</small>
    </div>
  );
}

function Tuile({
  label,
  valeur,
  ctx,
  ton,
}: {
  label: string;
  valeur: string;
  ctx: string;
  ton?: "ok" | "am" | undefined;
}) {
  return (
    <div className="cb-carte cb-tuile">
      <p>{label}</p>
      <strong data-ton={ton}>{valeur}</strong>
      <small>{ctx}</small>
    </div>
  );
}

/** Mandat par mandat : qui le tient, l'attente, le traité, le délai et la santé. */
function MatriceDesClients({
  charge,
  heures,
}: {
  charge: ReturnType<typeof useChargeDuCabinet>;
  heures: (h: number | null) => string;
}) {
  const { t } = useI18n();
  if (charge.panne) {
    return (
      <LectureEnEchec
        lectures={[charge.clients, charge.membres, charge.affectations, charge.reglages]}
        ou={OU}
        surface="comptabilite"
      />
    );
  }
  if (charge.enCours) return <p role="status">{t("common.loading")}</p>;
  const nomDe = (id: string) => {
    const m = (charge.membres.data ?? []).find((x) => x.userId === id);
    return m ? (m.nom ?? m.email) : null;
  };
  const lignes: Array<{ collab: string | null; client: ClientSummary }> = [
    ...charge.parMembre.flatMap((c) =>
      c.mandats.map((client) => ({ collab: nomDe(c.membre.userId), client })),
    ),
    ...charge.sansCollab.map((client) => ({ collab: null, client })),
  ];
  return (
    <>
      <LectureEnEchec lectures={[charge.stats]} ou={OU} surface="comptabilite" />
      <section className="cb-carte cb-matrice" aria-labelledby="ind-matrice">
        <header>
          <h2 id="ind-matrice">{t("cab.pil.matrice.titre")}</h2>
          <span>{t("cab.pil.matrice.hint")}</span>
        </header>
        {lignes.length === 0 ? (
          <p className="cb-note">{t("cab.logiciel.aucunClient")}</p>
        ) : (
          <div className="overflow-x-auto" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  <th scope="col">{t("cab.pil.matrice.mandat")}</th>
                  <th scope="col">{t("cab.pil.matrice.collab")}</th>
                  <th scope="col">{t("cab.pil.m.attente")}</th>
                  <th scope="col">{t("cab.pil.m.traitees")}</th>
                  <th scope="col">{t("cab.pil.m.delai")}</th>
                  <th scope="col">{t("cab.pil.matrice.sante")}</th>
                </tr>
              </thead>
              <tbody>
                {lignes.map(({ collab, client }) => {
                  const s = charge.statsDe.get(client.tenantId);
                  const sante = charge.statsDisponibles
                    ? santeDuMandat(tauxDeRetour(s), charge.tauxCabinet ?? 0)
                    : null;
                  return (
                    <tr key={client.tenantId}>
                      <th scope="row">
                        <Link
                          to="/cabinet/dossier/$clientId"
                          params={{ clientId: client.tenantId }}
                        >
                          {client.name}
                        </Link>
                      </th>
                      <td>
                        {collab ?? (
                          <span className="cb-etiq" data-ton="ko">
                            {t("cab.pil.kpi.sans")}
                          </span>
                        )}
                      </td>
                      <td className="num-cb">{client.aTraiter}</td>
                      <td className="num-cb">
                        {charge.statsDisponibles ? (s?.supervisees ?? 0) : "—"}
                      </td>
                      <td className="num-cb">
                        {heures(s && s.heuresMoyennes > 0 ? s.heuresMoyennes : null)}
                      </td>
                      <td>
                        {sante ? (
                          <span
                            className="cb-etiq"
                            data-ton={sante === "cab.pil.sante.suivre" ? "am" : undefined}
                          >
                            {t(sante)}
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
