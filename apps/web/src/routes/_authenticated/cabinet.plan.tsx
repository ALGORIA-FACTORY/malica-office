/**
 * Plan comptable du cabinet.
 *
 * ============================================================== POURQUOI
 *
 * Un seul plan, trois origines, et l'origine est la colonne qui compte : le
 * compte livré verbatim par la norme du pack, l'extension ouverte par Malica,
 * la subdivision que le cabinet a arrêtée. L'écran les montre ensemble, et
 * marque à l'or ce qui vient du cabinet — on doit pouvoir répondre à « qui a
 * décidé ce compte » sans lire un historique (R10).
 *
 * Le masthead ne porte que des comptes de lignes : le pack en vigueur, le
 * nombre de comptes, le nombre d'extensions. Aucun chiffre n'est calculé ici
 * au-delà d'un dénombrement — et le moteur ne donne pas le nombre d'écritures
 * par compte, donc l'écran ne l'affiche pas.
 *
 * Sous le plan, deux panneaux repliables : les rôles comptables — les schémas
 * d'écriture citent un rôle, jamais un numéro ; rebrancher un rôle change
 * toutes les écritures qui l'emploient — et les tiers, qui appartiennent au
 * DOSSIER, pas au cabinet : un client de la PME A n'a rien à faire dans les
 * livres de la PME B, d'où le choix du dossier avant tout.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";

import { useCabinet, useMalicaPanel } from "@/components/malica/cabinet-context";
import { FenetreDuGeste } from "@/components/malica/fenetre-du-geste";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import {
  EmptyState,
  InkCell,
  InkTable,
  InkTableRow,
  MalicaNote,
  SectionRepliable,
  SignalLight,
  EnTeteCabinet,
} from "@/components/malica/office-ui";
import { CodesDuPlan, PlanEtCodes } from "@/components/malica/plan-du-logiciel";
import { usePlanDuLogiciel } from "@/hooks/use-plan-du-logiciel";
import { useI18n, type MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { dateEnChiffres } from "@/lib/lisible";
import { cn } from "@/lib/utils";
import { office } from "@/verticals/malica-office/composition";
import type {
  CompteDuPlan,
  NatureTiers,
  RoleComptable,
  Tiers,
} from "@malica/socle/ports/repositories";

export const Route = createFileRoute("/_authenticated/cabinet/plan")({
  staticData: { titre: "cab.nav.plan" },
  head: () => ({
    meta: [
      {
        name: "description",
        content:
          "Le plan de référence du pack, les extensions de la comptabilité, les rôles comptables et les tiers de chaque dossier.",
      },
      { property: "og:title", content: "Plan comptable — Malica Office" },
      {
        property: "og:description",
        content:
          "Le plan de référence du pack, les extensions de la comptabilité, les rôles comptables et les tiers de chaque dossier.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: PlanComptable,
});

type Origine = CompteDuPlan["origine"];
/** « ferme » : les comptes que la comptabilité a fermés, gardés pour les écritures qui les portent. */
type FiltreOrigine = "tout" | Origine | "ferme";

const ORIGINES: Origine[] = ["officiel", "extension", "cabinet"];
const OU = "routes/_authenticated/cabinet.plan";
/** Les comptes montrés d'un coup, puis à chaque « suite » : un réglage d'écran, pas une règle. */
const TRANCHE = 60;

/**
 * Le libellé d'une classe du plan.
 *
 * Les classes viennent du plan lui-même, pas d'une liste écrite ici : un pack
 * qui en compte neuf n'a pas à attendre l'écran (R5). Le dictionnaire nomme
 * celles qu'il connaît ; pour les autres, le chiffre suffit — mieux qu'une clé
 * brute à l'écran.
 */
function libelleClasse(t: (cle: MessageKey) => string, classe: string): string {
  const cle = `plan.classe.${classe}` as MessageKey;
  const libelle = t(cle);
  return libelle === cle ? classe : libelle;
}

/** La couleur de l'origine : le gris pour la norme, l'information pour Malica, l'encre pour le cabinet (l'or ne tient pas 7:1 : il reste en filet). */
const TON_ORIGINE: Record<Origine, string> = {
  officiel: "text-muted-foreground",
  extension: "text-signal-info",
  cabinet: "text-foreground",
};

const CHIP =
  "flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-[0.12em]";
const CHIP_ACTIF = "bg-foreground text-background";
const CHIP_REPOS = "bg-card hover:bg-accent";
const BOUTON =
  "border border-border px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] hover:border-foreground disabled:opacity-40";
const BOUTON_ENCRE =
  "border border-foreground bg-foreground px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-background disabled:opacity-40";
const ETIQUETTE = "text-[9.5px] font-semibold uppercase tracking-[0.18em] text-muted-foreground";
const CHAMP = "mt-1 w-full border border-border bg-card px-2 py-1 text-[13px]";

function PlanComptable() {
  const { t, locale } = useI18n();
  const { org } = useCabinet();

  const plan = useQuery({
    queryKey: ["param-plan", org.id],
    queryFn: () => office().parametrage.plan(org.id, null),
  });
  const pack = useQuery({
    queryKey: ["ref-pack", org.jurisdiction],
    queryFn: () => office().referential.activePack(org.jurisdiction),
  });

  useMalicaPanel(<MalicaNote kicker={t("plan.malica.kicker")}>{t("plan.malica")}</MalicaNote>, [
    locale,
  ]);

  const comptes = useMemo(() => plan.data ?? [], [plan.data]);
  const extensionsDuCabinet = comptes.filter((c) => c.origine === "cabinet").length;
  // Les classes que le plan porte réellement, dans l'ordre : le filtre les suit.
  const classes = useMemo(
    () => [...new Set(comptes.map((c) => c.classe))].sort((a, b) => a.localeCompare(b)),
    [comptes],
  );

  // Le kicker ne dit un nombre que lorsqu'il est lu : « 0 compte » pendant le
  // chargement serait un chiffre faux.
  const kicker = [
    pack.data ? `${org.jurisdiction} ${pack.data.version}` : org.jurisdiction,
    ...(plan.data
      ? [
          t("cab.plan.comptes", { count: comptes.length }),
          t("cab.plan.extensions", { count: extensionsDuCabinet }),
        ]
      : []),
  ].join(" · ");

  // Trois vues sous le parcours (maquette L1) : les comptes, les comptes par rôle, et les
  // codes du logiciel quand un seul plan sert tous les clients.
  const [vue, setVue] = useState<"comptes" | "roles" | "codes">("comptes");
  const [voirTiers, setVoirTiers] = useState(false);
  const planDuLogiciel = usePlanDuLogiciel(org.id, null);
  const logiciels = useQuery({
    queryKey: ["cab-logiciels-comptables", locale],
    queryFn: () => office().exports.logicielsComptables(locale),
  });
  const pl = planDuLogiciel.data;
  const avecCodes = pl?.mode === "un" && pl.referentiel !== null;
  const nomDuLogiciel =
    (logiciels.data ?? []).find((l) => l.code === pl?.logiciel)?.libelle ?? pl?.logiciel ?? "";
  const vues = [
    { id: "comptes" as const, libelle: t("cab.plan.vue.comptes") },
    { id: "roles" as const, libelle: t("cab.plan.vue.roles") },
    ...(avecCodes
      ? [{ id: "codes" as const, libelle: t("cab.plan.vue.codes", { logiciel: nomDuLogiciel }) }]
      : []),
  ];
  const vueVue = vue === "codes" && !avecCodes ? "comptes" : vue;

  return (
    <div className="cab-lisible space-y-8">
      {/* ---- masthead */}
      <EnTeteCabinet
        surtitre={<>{kicker}</>}
        titre={<>{t("plan.title")}</>}
        chapeau={<>{t("cab.plan.principe")}</>}
      />

      {/* ---- le logiciel : un plan pour tous, ou un par client (14 décembre 2026) */}
      <PlanEtCodes cabinetId={org.id} clientId={null} />

      <div className="cb-biblio-outils" role="group" aria-label={t("plan.title")}>
        {vues.map((v) => (
          <button
            key={v.id}
            type="button"
            aria-pressed={vueVue === v.id}
            onClick={() => setVue(v.id)}
            className="cb-puce"
          >
            {v.libelle}
          </button>
        ))}
      </div>

      <LectureEnEchec lectures={[plan]} ou={OU} surface="comptabilite" />
      {vueVue === "comptes" && !(plan.isError && !plan.data) ? (
        <PlanDuCabinet comptes={comptes} classes={classes} chargement={plan.isPending} />
      ) : null}
      {vueVue === "roles" ? (
        <Roles comptes={comptes} classes={classes} ouvert onBascule={() => setVue("comptes")} />
      ) : null}
      {vueVue === "codes" ? <CodesDuPlan cabinetId={org.id} /> : null}

      <TiersDuDossier ouvert={voirTiers} onBascule={() => setVoirTiers((v) => !v)} />
    </div>
  );
}

/* ------------------------------------------------------------------ le plan */

/**
 * Le plan, filtré par origine et par classe, avec la main pour le subdiviser.
 *
 * Le geste part du compte : on parcourt la ligne, on ouvre dessous. Le code est
 * PROPOSÉ — le prochain libre sous ce parent — et reste modifiable : un cabinet
 * qui numérote par agence ou par chantier garde la main.
 *
 * Les comptes collectifs sont montrés mais fermés à la subdivision : 401, 411,
 * 425 reçoivent des tiers, et l'écran le dit sur la ligne plutôt que de laisser
 * l'expert le découvrir par un refus.
 */
function PlanDuCabinet({
  comptes,
  classes,
  chargement,
}: {
  comptes: CompteDuPlan[];
  classes: string[];
  chargement: boolean;
}) {
  const { t } = useI18n();
  const { org } = useCabinet();
  const queryClient = useQueryClient();

  const [origine, setOrigine] = useState<FiltreOrigine>("tout");
  const [classe, setClasse] = useState<string>("");
  const [cherche, setCherche] = useState("");
  // Le compte sous lequel la fenêtre « Ajouter un sous-compte » est ouverte.
  const [ouvertSous, setOuvertSous] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  // Le compte dont on demande la fermeture : un premier geste demande, un
  // second ferme (recette du 5 novembre 2026 : un clic fermait sans un mot).
  const [aFermer, setAFermer] = useState<string | null>(null);
  // 627 comptes d'un coup faisaient une liste sans fin au téléphone : on en
  // montre une tranche, et la suite sur demande. Filtrer ou chercher repart
  // du début.
  const [montres, setMontres] = useState(TRANCHE);

  const fermer = useMutation({
    mutationFn: (compte: string) => office().parametrage.fermerCompte(org.id, compte),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["param-plan", org.id] });
    },
    onError: (e) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  const rouvrir = useMutation({
    mutationFn: (compte: string) => office().parametrage.rouvrirCompte(org.id, compte),
    onSuccess: async () => {
      setErreur(null);
      await queryClient.invalidateQueries({ queryKey: ["param-plan", org.id] });
    },
    onError: (e) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  const parOrigine = useMemo(() => {
    const n: Record<Origine, number> = { officiel: 0, extension: 0, cabinet: 0 };
    for (const c of comptes) n[c.origine] += 1;
    return n;
  }, [comptes]);

  const fermes = useMemo(() => comptes.filter((c) => c.ferme).length, [comptes]);

  const deLOrigine = useMemo(
    () =>
      origine === "tout"
        ? comptes
        : origine === "ferme"
          ? comptes.filter((c) => c.ferme)
          : comptes.filter((c) => c.origine === origine),
    [comptes, origine],
  );

  const parClasse = useMemo(() => {
    const n: Record<string, number> = {};
    for (const c of deLOrigine) n[c.classe] = (n[c.classe] ?? 0) + 1;
    return n;
  }, [deLOrigine]);

  const lignes = useMemo(() => {
    const q = cherche.trim().toLocaleLowerCase();
    return deLOrigine
      .filter((c) => !classe || c.classe === classe)
      .filter((c) => !q || c.code.includes(q) || c.libelle.toLocaleLowerCase().includes(q))
      .sort((a, b) => a.code.localeCompare(b.code));
  }, [deLOrigine, classe, cherche]);

  useEffect(() => setMontres(TRANCHE), [origine, classe, cherche]);
  const visibles = lignes.slice(0, montres);

  const filtresOrigine: Array<{ cle: FiltreOrigine; label: string; count: number }> = [
    { cle: "tout", label: t("cab.plan.filter.tout"), count: comptes.length },
    ...ORIGINES.map((o) => ({ cle: o, label: t(`plan.origin.${o}`), count: parOrigine[o] })),
    // Le filtre n'apparaît qu'une fois un compte fermé : rien à montrer avant.
    ...(fermes > 0 ? [{ cle: "ferme" as const, label: t("plan.fermes"), count: fermes }] : []),
  ];

  return (
    <section className="space-y-4">
      {/* ---- filtres : origine, classe, texte */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex flex-wrap border border-border">
          {filtresOrigine.map((f) => (
            <button
              key={f.cle}
              type="button"
              onClick={() => setOrigine(f.cle)}
              aria-pressed={origine === f.cle}
              className={cn(CHIP, origine === f.cle ? CHIP_ACTIF : CHIP_REPOS)}
            >
              {f.label}
              <span className="num font-normal">{f.count}</span>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap border border-border">
          <button
            type="button"
            onClick={() => setClasse("")}
            aria-pressed={classe === ""}
            className={cn(CHIP, classe === "" ? CHIP_ACTIF : CHIP_REPOS)}
          >
            {t("plan.all")}
          </button>
          {classes.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setClasse(c)}
              aria-pressed={classe === c}
              className={cn(CHIP, classe === c ? CHIP_ACTIF : CHIP_REPOS)}
            >
              {libelleClasse(t, c)}
              <span className="num font-normal">{parClasse[c] ?? 0}</span>
            </button>
          ))}
        </div>
        <input
          value={cherche}
          onChange={(e) => setCherche(e.target.value)}
          placeholder={t("plan.search")}
          aria-label={t("plan.search")}
          className="ms-auto min-h-[36px] w-48 border border-border bg-card px-2.5 text-[12px] max-sm:w-full"
        />
      </div>

      {erreur ? <p className="text-[12px] text-signal-stop">{erreur}</p> : null}

      {/* ---- le plan */}
      {chargement ? (
        <p className="text-sm text-muted-foreground">{t("plan.loading")}</p>
      ) : lignes.length === 0 ? (
        <EmptyState>{t("plan.nct.empty")}</EmptyState>
      ) : (
        // Au téléphone, chaque compte tient sur deux lignes (`cab-plan-lignes`) :
        // le code et le libellé, puis l'origine et le geste.
        <div className="cab-plan-lignes overflow-x-auto border border-border bg-card">
          <table className="min-w-full border-collapse text-[12.5px]">
            <caption className="sr-only">{t("plan.title")}</caption>
            <thead>
              <tr className="border-b border-foreground">
                {[
                  t("plan.col.compte"),
                  t("plan.col.libelle"),
                  t("plan.col.origine"),
                  t("plan.collectif.court"),
                  "",
                ].map((h, i) => (
                  <th
                    key={i}
                    scope="col"
                    className="px-3 py-2 text-start text-[9.5px] font-semibold uppercase tracking-[0.16em] text-muted-foreground"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visibles.map((c) => {
                const duCabinet = c.origine === "cabinet";
                return (
                  <tr
                    key={c.code}
                    data-cabinet={duCabinet || undefined}
                    data-ferme={c.ferme || undefined}
                    className={cn(
                      "border-b border-border hover:bg-secondary/60",
                      c.ferme && "text-muted-foreground",
                    )}
                  >
                    <td
                      data-col="code"
                      className={cn(
                        "num whitespace-nowrap px-3 py-2 align-top text-[13px] font-medium",
                        duCabinet && !c.ferme && "border-s-2 border-s-marigold text-foreground",
                      )}
                    >
                      {c.code}
                    </td>
                    <td data-col="libelle" className="px-3 py-2 align-top">
                      {c.libelle}
                      {c.ferme ? (
                        <span className="ms-2 border border-border px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-[0.14em]">
                          {t("plan.ferme")}
                        </span>
                      ) : null}
                      {c.source && c.origine === "extension" ? (
                        <span className="mt-0.5 block text-[10.5px] text-muted-foreground">
                          {c.source}
                        </span>
                      ) : null}
                    </td>
                    <td data-col="origine" className="whitespace-nowrap px-3 py-2 align-top">
                      <span
                        className={cn(
                          "text-[9.5px] font-semibold uppercase tracking-[0.14em]",
                          TON_ORIGINE[c.origine],
                        )}
                      >
                        {t(`plan.origin.${c.origine}`)}
                      </span>
                    </td>
                    <td
                      data-col="collectif"
                      data-vide={c.collectif ? undefined : true}
                      className="px-3 py-2 align-top text-[11.5px] text-muted-foreground"
                      title={c.collectif ? t("plan.collectif") : undefined}
                    >
                      {c.collectif ? t("plan.collectif.court") : "—"}
                    </td>
                    <td data-col="geste" className="whitespace-nowrap px-3 py-2 text-end align-top">
                      {c.collectif ? null : c.ferme ? (
                        <button
                          type="button"
                          disabled={rouvrir.isPending}
                          onClick={() => rouvrir.mutate(c.code)}
                          className={BOUTON}
                        >
                          {t("plan.rouvrir")}
                        </button>
                      ) : duCabinet ? (
                        aFermer === c.code ? (
                          <span className="inline-flex gap-1.5">
                            <button
                              type="button"
                              disabled={fermer.isPending}
                              onClick={() => {
                                fermer.mutate(c.code);
                                setAFermer(null);
                              }}
                              className={BOUTON_ENCRE}
                            >
                              {t("plan.close.confirmer")}
                            </button>
                            <button
                              type="button"
                              onClick={() => setAFermer(null)}
                              className={BOUTON}
                            >
                              {t("plan.cancel")}
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={fermer.isPending}
                            onClick={() => setAFermer(c.code)}
                            className={cn(BOUTON, "text-muted-foreground")}
                          >
                            {t("plan.close")}
                          </button>
                        )
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setOuvertSous(c.code);
                            setErreur(null);
                          }}
                          aria-label={`${t("plan.subdivide")} ${c.code}`}
                          title={t("plan.subdivide")}
                          className={cn(BOUTON, "min-w-[44px] sm:min-w-0")}
                        >
                          {/* Un « + » discret par ligne, plutôt que 600 fois le mot. */}+
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {lignes.length > montres ? (
            <div className="border-t border-border p-3 text-center">
              <button
                type="button"
                onClick={() => setMontres((n) => n + TRANCHE)}
                className={BOUTON}
              >
                {t("plan.suite", {
                  n: Math.min(TRANCHE, lignes.length - montres),
                  total: lignes.length,
                })}
              </button>
            </div>
          ) : null}
        </div>
      )}
      {ouvertSous ? (
        <AjouterUnSousCompte
          parent={ouvertSous}
          comptes={comptes}
          onRouvrir={(compte) => rouvrir.mutate(compte)}
          onFermer={() => setOuvertSous(null)}
        />
      ) : null}
    </section>
  );
}

/* ------------------------------------------------------- la fenêtre de sous-compte */

type Controle = { ton: "ok" | "warn" | "stop"; texte: string; ferme?: string };

/**
 * Ajouter un sous-compte, dans une fenêtre : le numéro est PROPOSÉ — le prochain libre sous ce
 * parent — et reste modifiable. Le contrôle en direct ne fait qu'annoncer ce que la base
 * vérifiera (chiffres, prolongement du parent, numéro libre) : c'est elle qui tranche, et son
 * refus s'affiche tel quel. Un numéro fermé se rouvre d'ici plutôt que d'être doublé.
 */
function AjouterUnSousCompte({
  parent,
  comptes,
  onRouvrir,
  onFermer,
}: {
  parent: string;
  comptes: CompteDuPlan[];
  onRouvrir: (compte: string) => void;
  onFermer: () => void;
}) {
  const { t } = useI18n();
  const { org } = useCabinet();
  const queryClient = useQueryClient();

  /*
   * Le prochain code libre sous le parent : on prend les enfants directs — ceux qui prolongent
   * le parent d'un chiffre — et on propose le suivant ; 6011, 6012… puis 60101 si tout est pris.
   */
  const [code, setCode] = useState(() => {
    const enfants = new Set(comptes.map((c) => c.code));
    for (let i = 1; i <= 9; i += 1) if (!enfants.has(parent + String(i))) return parent + String(i);
    return parent + "01";
  });
  const [libelle, setLibelle] = useState("");
  const [erreur, setErreur] = useState<string | null>(null);

  const saisi = code.trim();
  const controle: Controle = useMemo(() => {
    if (!/^\d+$/.test(saisi)) return { ton: "stop", texte: t("plan.sous.chiffres") };
    if (!saisi.startsWith(parent) || saisi.length <= parent.length)
      return { ton: "stop", texte: t("plan.sous.prolonge", { parent }) };
    const existant = comptes.find((c) => c.code === saisi);
    if (existant?.ferme)
      return { ton: "warn", texte: t("plan.sous.ferme", { compte: saisi }), ferme: saisi };
    if (existant) return { ton: "stop", texte: t("plan.sous.existe", { compte: saisi }) };
    return { ton: "ok", texte: t("plan.sous.libre", { parent }) };
  }, [saisi, parent, comptes, t]);

  const ouvrir = useMutation({
    mutationFn: () =>
      office().parametrage.ouvrirCompte({
        tenantId: org.id,
        code: saisi,
        libelle: libelle.trim(),
        parent,
      }),
    onMutate: () => setErreur(null),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["param-plan", org.id] });
      onFermer();
    },
    // Le message vient de la base quand c'est elle qui refuse : ce sont ses règles.
    onError: (e) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  return (
    <FenetreDuGeste
      titre={t("plan.sous.titre", { parent })}
      lede={t("plan.sous.lede", { parent })}
      onFermer={onFermer}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          ouvrir.mutate();
        }}
        className="grid gap-3"
      >
        <label className="block">
          <span className={ETIQUETTE}>{t("plan.field.code")}</span>
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            inputMode="numeric"
            required
            aria-describedby="controle-du-sous-compte"
            className={cn("num", CHAMP)}
          />
        </label>
        <p
          id="controle-du-sous-compte"
          role="status"
          className={cn("text-[12px]", TON_DU_CONTROLE[controle.ton])}
        >
          {controle.texte}
          {controle.ferme ? (
            <button
              type="button"
              onClick={() => {
                onRouvrir(controle.ferme!);
                onFermer();
              }}
              className={cn(BOUTON, "ms-2")}
            >
              {t("plan.rouvrir")}
            </button>
          ) : null}
        </p>
        <label className="block">
          <span className={ETIQUETTE}>{t("plan.field.libelle")}</span>
          <input
            value={libelle}
            onChange={(e) => setLibelle(e.target.value)}
            required
            autoFocus
            className={CHAMP}
          />
        </label>
        {erreur ? <p className="text-[12px] text-signal-stop">{erreur}</p> : null}
        <div className="flex gap-2">
          <button
            type="submit"
            disabled={ouvrir.isPending || controle.ton !== "ok" || !libelle.trim()}
            className={BOUTON_ENCRE}
          >
            {t("plan.open")}
          </button>
          <button type="button" onClick={onFermer} className={BOUTON}>
            {t("plan.cancel")}
          </button>
        </div>
      </form>
    </FenetreDuGeste>
  );
}

const TON_DU_CONTROLE: Record<Controle["ton"], string> = {
  ok: "text-signal-ok",
  warn: "text-signal-warn",
  stop: "text-signal-stop",
};

/* ------------------------------------------------------------------ les rôles */

function Roles({
  comptes,
  classes,
  ouvert,
  onBascule,
}: {
  comptes: CompteDuPlan[];
  classes: string[];
  ouvert: boolean;
  onBascule: () => void;
}) {
  const { t } = useI18n();
  const { org } = useCabinet();
  const queryClient = useQueryClient();

  const [classe, setClasse] = useState<string>("");
  const [enEdition, setEnEdition] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  const roles = useQuery({
    queryKey: ["param-roles", org.id],
    queryFn: () => office().parametrage.roles(org.id, null),
  });

  const relier = useMutation({
    mutationFn: (v: { roleCode: string; compte: string }) =>
      office().parametrage.definirLiaison({
        tenantId: org.id,
        portee: "cabinet",
        porteeId: org.id,
        roleCode: v.roleCode,
        compte: v.compte,
      }),
    onSuccess: async () => {
      setEnEdition(null);
      setErreur(null);
      await queryClient.invalidateQueries({ queryKey: ["param-roles", org.id] });
    },
    // Un refus de la base — compte hors des classes admises, par exemple — se
    // lit ici ; sans quoi le rôle garderait son ancien compte sans un mot.
    onError: (e) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  const rendre = useMutation({
    mutationFn: (roleCode: string) =>
      office().parametrage.rendreAuPack({
        tenantId: org.id,
        portee: "cabinet",
        porteeId: org.id,
        roleCode,
      }),
    onSuccess: async () => {
      setErreur(null);
      await queryClient.invalidateQueries({ queryKey: ["param-roles", org.id] });
    },
    onError: (e) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  /** La classe d'un rôle est celle du compte qu'il admet — c'est le tri de l'expert. */
  function classeDuRole(r: RoleComptable) {
    return r.classesAdmises.length > 0 ? String(r.classesAdmises[0]) : "";
  }

  const lignes = useMemo(
    () =>
      (roles.data ?? [])
        .filter((r) => !classe || classeDuRole(r) === classe)
        .sort(
          (a, b) => classeDuRole(a).localeCompare(classeDuRole(b)) || a.code.localeCompare(b.code),
        ),
    [roles.data, classe],
  );

  function comptesPour(role: RoleComptable) {
    return comptes
      .filter((c) => !c.ferme && role.classesAdmises.includes(Number(c.classe)))
      .sort((a, b) => a.code.localeCompare(b.code));
  }

  const surcharges = (roles.data ?? []).filter((r) => r.origine === "cabinet").length;

  return (
    <SectionRepliable
      titre={t("plan.roles.title")}
      aide={t("plan.roles.lede")}
      ouvert={ouvert}
      onBascule={onBascule}
      resume={
        roles.data
          ? t("plan.summary", { surcharges, total: roles.data.length })
          : roles.isError
            ? undefined
            : t("plan.loading")
      }
    >
      <div className="flex flex-wrap border border-border">
        <button
          type="button"
          onClick={() => setClasse("")}
          aria-pressed={classe === ""}
          className={cn(CHIP, classe === "" ? CHIP_ACTIF : CHIP_REPOS)}
        >
          {t("plan.all")}
        </button>
        {classes.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => setClasse(c)}
            aria-pressed={classe === c}
            className={cn(CHIP, classe === c ? CHIP_ACTIF : CHIP_REPOS)}
          >
            {libelleClasse(t, c)}
          </button>
        ))}
      </div>

      {erreur ? <p className="text-[12px] text-signal-stop">{erreur}</p> : null}

      <LectureEnEchec lectures={[roles]} ou={OU} surface="comptabilite" />
      {!roles.data ? (
        roles.isPending ? (
          <p className="text-sm text-muted-foreground">{t("plan.loading")}</p>
        ) : null
      ) : lignes.length === 0 ? (
        <EmptyState>{t("plan.roles.empty")}</EmptyState>
      ) : (
        <InkTable
          caption={t("plan.roles.title")}
          head={[t("plan.col.role"), t("plan.col.compte"), t("plan.col.origine"), ""]}
          empile
        >
          {lignes.map((r) => (
            <InkTableRow key={r.code}>
              <InkCell>
                <span className="font-medium">{r.libelle}</span>
                <span className="num block text-[10.5px] text-muted-foreground">{r.code}</span>
                {r.note ? (
                  <span className="mt-1 block text-[10.5px] text-muted-foreground">{r.note}</span>
                ) : null}
              </InkCell>

              <InkCell label={t("plan.col.compte")}>
                {enEdition === r.code ? (
                  <select
                    autoFocus
                    aria-label={`${t("plan.col.compte")} · ${r.libelle}`}
                    defaultValue={r.compte ?? ""}
                    onChange={(e) =>
                      e.target.value && relier.mutate({ roleCode: r.code, compte: e.target.value })
                    }
                    className="w-full border border-border bg-card px-2 py-1 text-[13px]"
                  >
                    <option value="">{t("plan.choose")}</option>
                    {comptesPour(r).map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code} — {c.libelle}
                        {c.origine === "cabinet" ? ` (${t("plan.origin.cabinet")})` : ""}
                      </option>
                    ))}
                  </select>
                ) : (
                  <>
                    <span className="num">{r.compte ?? "—"}</span>
                    {r.compteLibelle ? (
                      <span className="block text-[10.5px] text-muted-foreground">
                        {r.compteLibelle}
                      </span>
                    ) : null}
                  </>
                )}
              </InkCell>

              <InkCell label={t("plan.col.origine")}>
                <SignalLight
                  tone={r.origine === "aucun" ? "warn" : r.origine === "pack" ? "neutral" : "ok"}
                  label={t(`plan.origin.${r.origine}`)}
                />
                {r.origine === "cabinet" && r.defautDuPack ? (
                  <span className="mt-1 block text-[10.5px] text-muted-foreground">
                    {t("plan.wasDefault", { compte: r.defautDuPack })}
                  </span>
                ) : null}
                {r.origine === "pack" && r.justificationDuPack ? (
                  <span className="mt-1 block text-[10.5px] text-muted-foreground">
                    {r.justificationDuPack}
                  </span>
                ) : null}
              </InkCell>

              <InkCell>
                <div className="flex flex-wrap justify-end gap-1">
                  <button
                    type="button"
                    onClick={() => setEnEdition(enEdition === r.code ? null : r.code)}
                    className={BOUTON}
                  >
                    {enEdition === r.code ? t("plan.cancel") : t("plan.change")}
                  </button>
                  {r.origine === "cabinet" ? (
                    <button
                      type="button"
                      disabled={rendre.isPending}
                      onClick={() => rendre.mutate(r.code)}
                      className={cn(BOUTON, "text-muted-foreground")}
                    >
                      {t("plan.restore")}
                    </button>
                  ) : null}
                </div>
              </InkCell>
            </InkTableRow>
          ))}
        </InkTable>
      )}
    </SectionRepliable>
  );
}

/* ------------------------------------------------------------------ les tiers */

const NATURES: NatureTiers[] = ["client", "fournisseur", "salarie", "associe", "compte_bancaire"];

/**
 * Les tiers d'un dossier.
 *
 * On demande le dossier avant tout : un tiers appartient aux livres d'une PME,
 * pas à ceux du cabinet. Sans ce choix, l'écran laisserait croire à un fichier
 * clients commun — ce qui serait faux, et le resterait jusqu'au jour où
 * quelqu'un s'en apercevrait dans une balance.
 */
function TiersDuDossier({ ouvert, onBascule }: { ouvert: boolean; onBascule: () => void }) {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const queryClient = useQueryClient();

  const [dossier, setDossier] = useState<string>("");
  const [nature, setNature] = useState<NatureTiers>("client");
  const [code, setCode] = useState("");
  const [raison, setRaison] = useState("");
  const [collectif, setCollectif] = useState("");
  const [matricule, setMatricule] = useState("");
  const [erreur, setErreur] = useState<string | null>(null);

  const clients = useQuery({
    queryKey: ["cab-clients", org.id],
    queryFn: () => office().supervision.listClients(org.id),
  });

  const collectifs = useQuery({
    queryKey: ["comptes-collectifs"],
    queryFn: () => office().tiers.comptesCollectifs(),
  });

  const liste = useQuery({
    queryKey: ["tiers", dossier, nature],
    queryFn: () => office().tiers.lister(dossier, nature),
    enabled: Boolean(dossier),
  });

  const creer = useMutation({
    mutationFn: () =>
      office().tiers.creer({
        tenantId: dossier,
        nature,
        code,
        raisonSociale: raison,
        compteCollectif: collectif,
        identifiantFiscal: matricule || null,
      }),
    onSuccess: async () => {
      setCode("");
      setRaison("");
      setMatricule("");
      setErreur(null);
      await queryClient.invalidateQueries({ queryKey: ["tiers", dossier, nature] });
      await queryClient.invalidateQueries({ queryKey: ["tiers-suggeres", dossier] });
    },
    onError: (e) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  /*
   * ============================================== MODIFIER UN TIERS
   *
   * Le même formulaire sert aux deux gestes. En édition, le code ne change pas :
   * c'est l'identité du tiers dans les écritures, on ne la réécrit pas.
   */
  const [enEdition, setEnEdition] = useState<Tiers | null>(null);
  const modifier = useMutation({
    mutationFn: () =>
      office().tiers.modifier({
        id: enEdition!.id,
        raisonSociale: raison,
        compteCollectif: collectif,
        identifiantFiscal: matricule || null,
        note: enEdition!.note,
      }),
    onSuccess: async () => {
      setEnEdition(null);
      setCode("");
      setRaison("");
      setMatricule("");
      setErreur(null);
      await queryClient.invalidateQueries({ queryKey: ["tiers", dossier, nature] });
    },
    onError: (e) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  /*
   * Le barème du timbre d'un fournisseur (`bareme_date`) : sa catégorie
   * d'émetteur, que le cabinet donne. Non classé, la proposition d'une pièce
   * au tarif d'une autre catégorie porte une réserve, au lieu de deviner.
   */
  const estFournisseur = nature === "fournisseur";
  const categories = useQuery({
    queryKey: ["categories-de-bareme", locale],
    queryFn: () => office().tiers.categoriesDeBareme(locale),
    enabled: estFournisseur,
  });
  const classer = useMutation({
    mutationFn: (x: { id: string; categorie: string | null }) =>
      office().tiers.classer(x.id, x.categorie),
    onSuccess: async () => {
      setErreur(null);
      await queryClient.invalidateQueries({ queryKey: ["tiers", dossier, nature] });
    },
    onError: (e) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  /*
   * ======================================= CE QUE LES PIÈCES FONT CONNAÎTRE
   *
   * Décision du 4 décembre 2026 : les corrections des utilisateurs apprennent au moteur. Un
   * fournisseur nommé au crayon sur un achat lu avec son matricule, et absent du fichier, se
   * propose ici ; inscrit, ses pièces suivantes ont nom et matricule PROUVÉS, sans IA. La
   * proposition préremplit le formulaire : le comptable choisit le code et le compte collectif.
   */
  const suggeres = useQuery({
    queryKey: ["tiers-suggeres", dossier],
    queryFn: () => office().tiers.suggeres(dossier),
    enabled: Boolean(dossier) && estFournisseur,
  });

  const basculer = useMutation({
    mutationFn: (x: Tiers) => office().tiers.desactiver(x.id, !x.actif),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["tiers", dossier, nature] });
    },
    onError: (e) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  function vider() {
    setEnEdition(null);
    setCode("");
    setRaison("");
    setMatricule("");
  }

  return (
    <SectionRepliable
      titre={t("plan.tiers.title")}
      aide={t("plan.tiers.lede")}
      ouvert={ouvert}
      onBascule={onBascule}
      resume={dossier ? (clients.data ?? []).find((c) => c.tenantId === dossier)?.name : undefined}
    >
      <label className="flex flex-wrap items-center gap-2">
        <span className={ETIQUETTE}>{t("plan.tiers.dossier")}</span>
        <select
          value={dossier}
          onChange={(e) => {
            setDossier(e.target.value);
            vider();
          }}
          className="max-w-[280px] border border-border bg-card px-2.5 py-1.5 text-[12px]"
        >
          <option value="">{t("plan.tiers.chooseDossier")}</option>
          {(clients.data ?? []).map((c) => (
            <option key={c.tenantId} value={c.tenantId}>
              {c.name}
            </option>
          ))}
        </select>
      </label>

      <LectureEnEchec
        lectures={[clients, collectifs, categories, suggeres]}
        ou={OU}
        surface="comptabilite"
      />
      {!dossier ? (
        clients.isError && !clients.data ? null : (
          <EmptyState>{t("plan.tiers.noDossier")}</EmptyState>
        )
      ) : (
        <>
          <div className="flex flex-wrap border border-border">
            {NATURES.map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => {
                  setNature(n);
                  vider();
                }}
                aria-pressed={nature === n}
                className={cn(CHIP, nature === n ? CHIP_ACTIF : CHIP_REPOS)}
              >
                {t(`plan.nature.${n}`)}
              </button>
            ))}
          </div>

          {estFournisseur && (suggeres.data ?? []).length > 0 ? (
            <section
              aria-label={t("plan.tiers.suggeres.titre")}
              className="border border-border bg-card p-3"
            >
              <p className={ETIQUETTE}>{t("plan.tiers.suggeres.titre")}</p>
              <p className="mb-2 text-[12px] text-muted-foreground">
                {t("plan.tiers.suggeres.aide")}
              </p>
              <ul className="grid gap-1">
                {(suggeres.data ?? []).map((x) => (
                  <li
                    key={x.identifiantFiscal}
                    className="flex flex-wrap items-center justify-between gap-2 text-[12px]"
                  >
                    <span>
                      {x.raisonSociale} · <span className="num">{x.identifiantFiscal}</span> ·{" "}
                      <span className="text-muted-foreground">
                        {t("plan.tiers.suggeres.pieces", {
                          count: x.pieces,
                          date: dateEnChiffres(x.derniere, locale),
                        })}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setEnEdition(null);
                        setRaison(x.raisonSociale);
                        setMatricule(x.identifiantFiscal);
                      }}
                      className={cn(BOUTON, "py-1")}
                    >
                      {t("plan.tiers.suggeres.preremplir")}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (enEdition) modifier.mutate();
              else creer.mutate();
            }}
            className="grid gap-2 border border-border bg-card p-3 sm:grid-cols-2 lg:grid-cols-[8rem_1fr_9rem_12rem_auto]"
          >
            <label className="block">
              <span className={ETIQUETTE}>{t("plan.col.code")}</span>
              <input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                required
                readOnly={Boolean(enEdition)}
                className={cn("num", CHAMP, enEdition && "text-muted-foreground")}
              />
            </label>
            <label className="block">
              <span className={ETIQUETTE}>{t("plan.tiers.raison")}</span>
              <input
                value={raison}
                onChange={(e) => setRaison(e.target.value)}
                required
                className={CHAMP}
              />
            </label>
            <label className="block">
              <span className={ETIQUETTE}>{t("plan.tiers.matricule")}</span>
              <input
                value={matricule}
                onChange={(e) => setMatricule(e.target.value)}
                className={cn("num", CHAMP)}
              />
            </label>
            <label className="block">
              <span className={ETIQUETTE}>{t("plan.tiers.collectif")}</span>
              <select
                value={collectif}
                onChange={(e) => setCollectif(e.target.value)}
                required
                className={CHAMP}
              >
                <option value="">{t("plan.choose")}</option>
                {(collectifs.data ?? []).map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} — {c.libelle}
                  </option>
                ))}
              </select>
            </label>
            <span className="flex gap-2 self-end">
              <button
                type="submit"
                disabled={creer.isPending || modifier.isPending}
                className={BOUTON_ENCRE}
              >
                {enEdition ? t("plan.tiers.save") : t("plan.tiers.add")}
              </button>
              {enEdition ? (
                <button
                  type="button"
                  onClick={vider}
                  className={cn(BOUTON, "py-1.5 text-muted-foreground")}
                >
                  {t("common.cancel")}
                </button>
              ) : null}
            </span>
          </form>

          {erreur ? <p className="text-[12px] text-signal-stop">{erreur}</p> : null}

          <LectureEnEchec lectures={[liste]} ou={OU} surface="comptabilite" />
          {!liste.data ? (
            liste.isPending ? (
              <p className="text-sm text-muted-foreground">{t("plan.loading")}</p>
            ) : null
          ) : liste.data.length === 0 ? (
            <EmptyState>{t("plan.tiers.empty")}</EmptyState>
          ) : (
            <InkTable
              caption={t("plan.tiers.title")}
              head={[
                t("plan.col.code"),
                t("plan.tiers.raison"),
                t("plan.tiers.matricule"),
                t("plan.tiers.collectif"),
                ...(estFournisseur ? [t("plan.tiers.bareme")] : []),
                "",
              ]}
              empile
            >
              {liste.data.map((x) => (
                <InkTableRow key={x.id}>
                  <InkCell numeric>{x.code}</InkCell>
                  <InkCell label={t("plan.tiers.raison")}>
                    {x.raisonSociale}
                    {!x.actif ? (
                      <span className="ms-2 text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground">
                        {t("plan.tiers.inactive")}
                      </span>
                    ) : null}
                  </InkCell>
                  <InkCell numeric label={t("plan.tiers.matricule")}>
                    {x.identifiantFiscal ?? "—"}
                  </InkCell>
                  <InkCell label={t("plan.tiers.collectif")}>
                    <span className="num">{x.compteCollectif}</span>
                    {x.compteLibelle ? (
                      <span className="block text-[10.5px] text-muted-foreground">
                        {x.compteLibelle}
                      </span>
                    ) : null}
                  </InkCell>
                  {estFournisseur ? (
                    <InkCell label={t("plan.tiers.bareme")}>
                      <select
                        aria-label={t("plan.tiers.bareme")}
                        value={x.categorieDeBareme ?? ""}
                        disabled={classer.isPending || !categories.data}
                        onChange={(e) =>
                          classer.mutate({ id: x.id, categorie: e.target.value || null })
                        }
                        className={CHAMP}
                      >
                        {/* Sans les catégories, un fournisseur classé ne se dit pas « non classé ». */}
                        <option value="">
                          {categories.data ? t("plan.tiers.bareme.nonClasse") : "—"}
                        </option>
                        {(categories.data ?? []).map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.libelle}
                          </option>
                        ))}
                      </select>
                    </InkCell>
                  ) : null}
                  <InkCell>
                    <div className="flex flex-wrap justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          // Le formulaire se remplit avec la ligne : on modifie ce
                          // qu'on voit, pas une copie retapée.
                          setEnEdition(x);
                          setCode(x.code);
                          setRaison(x.raisonSociale);
                          setMatricule(x.identifiantFiscal ?? "");
                          setCollectif(x.compteCollectif);
                        }}
                        className={BOUTON}
                      >
                        {t("plan.tiers.edit")}
                      </button>
                      <button
                        type="button"
                        disabled={basculer.isPending}
                        onClick={() => basculer.mutate(x)}
                        className={cn(BOUTON, "text-muted-foreground")}
                      >
                        {x.actif ? t("plan.tiers.deactivate") : t("plan.tiers.reactivate")}
                      </button>
                    </div>
                  </InkCell>
                </InkTableRow>
              ))}
            </InkTable>
          )}
        </>
      )}
    </SectionRepliable>
  );
}
