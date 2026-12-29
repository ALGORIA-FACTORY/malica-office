/**
 * Le logiciel comptable d'une portée, et ses codes — un seul écran, deux endroits (maquette
 * validée du 14 décembre 2026) :
 *
 *   * Réglages › Plan comptable (`clientId` nul) : le Responsable répond « Un plan pour tous
 *     vos clients ? ». Oui : il choisit le logiciel et importe son plan ici. Non : chaque
 *     dossier règle le sien.
 *   * Dossiers › Logiciel › Plan et codes (un client) : l'équipe du dossier choisit son
 *     logiciel, daté, et importe son plan. Quand le plan est unique, l'écran le dit et renvoie
 *     aux Réglages.
 *
 * Chaque étape se répond par des boutons ; finie, elle montre une coche, son résultat et
 * « Modifier ». Une bannière « C'est prêt » ferme le parcours. Les codes de Malica se lisent
 * en face de ceux du logiciel : la base propose ce qui est sûr (le même code, l'unique code
 * qui le prolonge, l'unique journal de même nature) et l'équipe choisit le reste. Rien n'est
 * deviné ici : la traduction est celle de la base.
 */
import type {
  CodeTraduit,
  LogicielComptable,
  PlanDuLogiciel,
} from "@malica/socle/ports/repositories";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Check, Eye, FileUp } from "lucide-react";
import { useMemo, useRef, useState, type ReactNode } from "react";

import { FenetreDuGeste } from "@/components/malica/fenetre-du-geste";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { EmptyState } from "@/components/malica/office-ui";
import { PasAPasDuLogiciel } from "@/components/malica/pas-a-pas-du-logiciel";
import { ETAPES_EN_IMAGES } from "@/lib/etapes-du-guide";
import { useMonAcces } from "@/hooks/use-mon-acces";
import { aujourdHui, codesAChoisir, usePlanDuLogiciel } from "@/hooks/use-plan-du-logiciel";
import { useI18n, type MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { dateEnChiffres } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";

const OU = "components/malica/plan-du-logiciel";

/** Le fichier part en JSON (base 64) : sous la limite d'un appel, avec sa marge. */
const TAILLE_MAX = 700 * 1024;

function lireEnBase64(fichier: File): Promise<string> {
  return new Promise((ok, ko) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, ""));
    r.onerror = () => ko(r.error);
    r.readAsDataURL(fichier);
  });
}

type EtatDEtape = "faite" | "active" | "attente";

/**
 * Une étape (maquette L1 et L2) : son rond, sa question ; active, ses boutons à droite et son
 * contenu dessous ; faite, sa coche, son résultat et « Modifier » ; à venir, en retrait.
 */
function Etape({
  numero,
  titre,
  etat,
  resultat,
  options,
  onModifier,
  children,
}: {
  numero: number;
  titre: string;
  etat: EtatDEtape;
  resultat?: ReactNode;
  options?: ReactNode;
  onModifier?: (() => void) | undefined;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <li className="cb-etape" data-etat={etat} aria-current={etat === "active" ? "step" : undefined}>
      <span className="cb-etape-rond num" aria-hidden>
        {etat === "faite" ? <Check className="h-4 w-4" /> : numero}
      </span>
      <div className="cb-etape-corps">
        <div className="cb-etape-tete">
          <div className="cb-etape-titre">
            <h3>{titre}</h3>
            {etat === "faite" && resultat ? (
              <span className="cb-etape-resultat">{resultat}</span>
            ) : null}
          </div>
          {etat === "faite" && onModifier ? (
            <button type="button" className="cb-bouton" data-petit onClick={onModifier}>
              {t("cab.logiciel.modifier")}
            </button>
          ) : null}
          {etat === "active" && options ? <div className="cb-etape-options">{options}</div> : null}
        </div>
        {etat === "active" ? children : null}
      </div>
    </li>
  );
}

/** L'état de chaque étape, dans l'ordre : la première pas faite est l'active. */
function etats(faites: readonly boolean[]): EtatDEtape[] {
  const active = faites.indexOf(false);
  return faites.map((f, i) => (f ? "faite" : i === active ? "active" : "attente"));
}

/** La veille d'un jour AAAA-MM-JJ : le dernier jour de l'ancien logiciel. */
function veille(jour: string): string {
  const d = new Date(`${jour}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export function PlanEtCodes({
  cabinetId,
  clientId,
  nomDuClient,
  onExporter,
}: {
  cabinetId: string;
  /** Le dossier ; rien pour le plan de tous les clients (Réglages). */
  clientId: string | null;
  /** Le nom du dossier, pour « C'est prêt ». */
  nomDuClient?: string;
  /** « Exporter → » dans un dossier : l'onglet Exporter. Dans Réglages, un lien. */
  onExporter?: (() => void) | undefined;
}) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const acces = useMonAcces(cabinetId);
  const parametre = (acces.data?.droits ?? []).includes("cabinet.parametrer");
  const plan = usePlanDuLogiciel(cabinetId, clientId);
  const logiciels = useQuery({
    queryKey: ["cab-logiciels-comptables", locale],
    queryFn: () => office().exports.logicielsComptables(locale),
  });
  const exercices = useQuery({
    queryKey: ["cab-export-exercices", cabinetId, clientId],
    queryFn: () => office().exports.exercices(cabinetId, clientId),
    enabled: clientId !== null,
  });
  const [dit, setDit] = useState<{ ok: boolean; texte: string } | null>(null);
  const [modifier, setModifier] = useState<"mode" | "logiciel" | "depuis" | "plan" | null>(null);
  const [veutUnPlan, setVeutUnPlan] = useState(false);
  const [logicielPris, setLogicielPris] = useState<string | null>(null);
  const [autreDate, setAutreDate] = useState(false);
  const [effet, setEffet] = useState(aujourdHui);
  const [guide, setGuide] = useState<{ nature: "compte" | "journal"; etape: number } | null>(null);
  const depot = useRef<HTMLInputElement>(null);

  const rafraichir = () => {
    void qc.invalidateQueries({ queryKey: ["cab-plan-du-logiciel", cabinetId] });
    void qc.invalidateQueries({ queryKey: ["cab-logiciels-des-dossiers", cabinetId] });
    void qc.invalidateQueries({ queryKey: ["cab-lots", cabinetId] });
  };
  const echec = (e: unknown) =>
    setDit({ ok: false, texte: texteDeLErreur(e, OU, t("common.error")) });

  const choisir = useMutation({
    mutationFn: (v: { logiciel: string | null; effet: string }) =>
      office().exports.choisirLeLogiciel(cabinetId, clientId, v.logiciel, v.effet),
    onMutate: () => setDit(null),
    onSuccess: () => {
      setModifier(null);
      setVeutUnPlan(false);
      setLogicielPris(null);
      setAutreDate(false);
      rafraichir();
    },
    onError: echec,
  });
  // Les deux fichiers se déposent ensemble : chacun dit s'il porte des comptes ou des journaux.
  const importer = useMutation({
    mutationFn: async (fichiers: readonly File[]) => {
      if (fichiers.some((f) => f.size > TAILLE_MAX))
        throw new Error("cab.logiciel.import.tropGros");
      let dernier = null;
      for (const f of fichiers)
        dernier = await office().exports.importerLePlan(
          cabinetId,
          clientId,
          null,
          f.name,
          await lireEnBase64(f),
        );
      return dernier;
    },
    onMutate: () => setDit(null),
    onSuccess: () => rafraichir(),
    onError: (e) =>
      e instanceof Error && e.message === "cab.logiciel.import.tropGros"
        ? setDit({ ok: false, texte: t("cab.logiciel.import.tropGros") })
        : echec(e),
  });
  const choisirCode = useMutation({
    mutationFn: (v: { referentielId: string; code: CodeTraduit; cible: string }) =>
      office().exports.choisirUnCode(v.referentielId, v.code.nature, v.code.code, v.cible),
    onMutate: () => setDit(null),
    onSuccess: rafraichir,
    onError: echec,
  });

  const p = plan.data;
  const nomDe = (code: string | null) =>
    (logiciels.data ?? []).find((l) => l.code === code)?.libelle ?? code ?? "";
  const aChoisir = codesAChoisir(p);
  const exercice = (exercices.data ?? []).find((e) => !e.clos) ?? null;

  if (plan.isPending) return <p className="cb-note">{t("common.loading")}</p>;
  if (plan.isError || !p) return <LectureEnEchec lectures={[plan]} ou={OU} />;

  // Le plan d'un dossier, quand il est le même pour tous : il se règle dans Réglages.
  if (clientId !== null && p.mode === "un") {
    return (
      <section className="cb-logiciel" aria-label={t("cab.logiciel.titre")}>
        <div className="cb-pret" data-ton="az">
          <p>{t("cab.logiciel.planUnique", { logiciel: nomDe(p.logiciel) })}</p>
          {parametre ? (
            <Link to="/cabinet/plan" className="cb-bouton" data-petit>
              {t("cab.logiciel.planUnique.regler")}
            </Link>
          ) : null}
        </div>
      </section>
    );
  }

  const peutRegler = clientId !== null || parametre;
  const dernierChoix = p.choix[0] ?? null;
  const ancien = p.choix.find((c) => c.logiciel && c.logiciel !== p.logiciel) ?? null;
  const modeVu: "un" | "par_client" | null = veutUnPlan
    ? "un"
    : modifier === "mode"
      ? null
      : p.mode;
  const logicielVu =
    logicielPris ??
    (modifier === "logiciel" || (clientId === null && veutUnPlan) ? null : p.logiciel);
  const ref = p.referentiel;
  const deuxFichiers = ref !== null && ref.comptes > 0 && ref.journaux > 0;
  const planFait = deuxFichiers && aChoisir.length === 0 && modifier !== "plan";
  const resumeDuPlan = ref
    ? [
        t("cab.logiciel.nb.comptes", { count: ref.comptes }),
        t("cab.logiciel.nb.journaux", { count: ref.journaux }),
        t("cab.logiciel.plan.traduits"),
      ].join(" · ")
    : "";

  // Les étapes de la portée. Réglages : le mode, puis (un seul plan) le logiciel et son plan.
  // Un dossier : le logiciel, depuis quand, puis son plan.
  type Def = {
    cle: string;
    titre: string;
    faite: boolean;
    resultat?: ReactNode;
    onModifier?: () => void;
  };
  const defs: Def[] =
    clientId === null
      ? [
          {
            cle: "mode",
            titre: t("cab.logiciel.mode.question"),
            faite: modeVu !== null,
            resultat: t(modeVu === "un" ? "cab.logiciel.mode.oui" : "cab.logiciel.mode.non"),
            onModifier: () => {
              setVeutUnPlan(false);
              setModifier("mode");
            },
          },
          ...(modeVu === "un"
            ? [
                {
                  cle: "logiciel",
                  titre: t("cab.logiciel.etape.logiciel"),
                  faite: logicielVu !== null,
                  resultat: nomDe(logicielVu),
                  onModifier: () => setModifier("logiciel"),
                },
                {
                  cle: "plan",
                  titre: t("cab.logiciel.etape.planDe", { logiciel: nomDe(logicielVu) }),
                  faite: planFait,
                  resultat: resumeDuPlan,
                  onModifier: () => setModifier("plan"),
                },
              ]
            : []),
        ]
      : [
          {
            cle: "logiciel",
            titre: t("cab.logiciel.etape.logiciel"),
            faite: logicielVu !== null,
            resultat: nomDe(logicielVu),
            onModifier: () => {
              setLogicielPris(null);
              setModifier("logiciel");
            },
          },
          {
            cle: "depuis",
            titre: t("cab.logiciel.etape.depuis"),
            faite:
              logicielPris === null &&
              p.logiciel !== null &&
              modifier !== "logiciel" &&
              modifier !== "depuis",
            resultat: dernierChoix ? dateEnChiffres(dernierChoix.effetLe, locale) : "",
            onModifier: () => {
              setLogicielPris(p.logiciel);
              setModifier("depuis");
            },
          },
          {
            cle: "plan",
            titre: t("cab.logiciel.etape.planDuClient"),
            faite: planFait,
            resultat: resumeDuPlan,
            onModifier: () => setModifier("plan"),
          },
        ];
  const etatsDes = etats(defs.map((d) => d.faite));
  const fini = etatsDes.every((e) => e === "faite");
  const etatDe = (cle: string) => etatsDes[defs.findIndex((d) => d.cle === cle)] ?? "attente";

  const optionsDuLogiciel = (logiciels.data ?? []).map((l: LogicielComptable) => (
    <button
      key={l.code}
      type="button"
      className="cb-puce"
      aria-pressed={l.code === p.logiciel}
      disabled={choisir.isPending || !peutRegler}
      onClick={() => {
        if (clientId === null) choisir.mutate({ logiciel: l.code, effet: aujourdHui() });
        else {
          setLogicielPris(l.code);
          setModifier("depuis");
        }
      }}
    >
      {l.libelle}
    </button>
  ));
  const depuis = (jour: string) =>
    choisir.mutate({ logiciel: logicielPris ?? p.logiciel, effet: jour });

  const contenuDuPlan = (
    <div className="cb-etape-plan">
      <GuideEnCartes
        logiciel={logicielVu ?? ""}
        nom={nomDe(logicielVu)}
        onGuide={(nature, etape) => setGuide({ nature, etape })}
      />
      <input
        ref={depot}
        type="file"
        hidden
        multiple
        accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        onChange={(e) => {
          const f = [...(e.target.files ?? [])];
          e.target.value = "";
          if (f.length > 0) importer.mutate(f);
        }}
      />
      <button
        type="button"
        className="cb-depot-deux"
        disabled={importer.isPending || !peutRegler}
        onClick={() => depot.current?.click()}
      >
        <FileUp className="h-4 w-4" aria-hidden />
        {t("cab.logiciel.depot.deux")}
      </button>
      <div className="cb-biblio-outils">
        {(["compte", "journal"] as const).map((n) => {
          const nb = n === "compte" ? (ref?.comptes ?? 0) : (ref?.journaux ?? 0);
          return (
            <span key={n} className="cb-etiq" data-ton={nb > 0 ? "ok" : undefined}>
              {nb > 0 ? <Check className="h-3.5 w-3.5" aria-hidden /> : null}
              {nb > 0
                ? t(n === "compte" ? "cab.logiciel.nb.comptes" : "cab.logiciel.nb.journaux", {
                    count: nb,
                  })
                : t(n === "compte" ? "cab.logiciel.depot.comptes" : "cab.logiciel.depot.journaux")}
            </span>
          );
        })}
      </div>
      {deuxFichiers && ref ? (
        modifier === "plan" ? (
          <>
            <TableDesCodes plan={p} modifiable={peutRegler} onDit={setDit} onChoisi={rafraichir} />
            {aChoisir.length === 0 ? (
              <button
                type="button"
                className="cb-bouton"
                data-plein
                onClick={() => setModifier(null)}
              >
                <Check className="h-4 w-4" aria-hidden />
                {t("cab.logiciel.plan.cEstBon")}
              </button>
            ) : null}
          </>
        ) : aChoisir.length > 0 ? (
          <div className="cb-codes-a-choisir">
            <span className="cb-etiq" data-ton="ok">
              <Check className="h-3.5 w-3.5" aria-hidden />
              {t("cab.logiciel.codes.autoTraduits")}
            </span>
            <CodesNonLus referentielId={ref.id} />
            {aChoisir.map((c) => (
              <div key={`${c.nature}:${c.code}`} className="cb-code-a-choisir">
                <span>
                  <b className="num">{c.code}</b> {c.libelle}
                </span>
                <span className="cb-codes-choix">
                  {c.candidats.map((o) => (
                    <button
                      key={o.code}
                      type="button"
                      className="cb-puce"
                      disabled={choisirCode.isPending || !peutRegler}
                      onClick={() =>
                        choisirCode.mutate({ referentielId: ref.id, code: c, cible: o.code })
                      }
                    >
                      <b className="num">{o.code}</b> {o.libelle}
                    </button>
                  ))}
                  <ChoixDuCode
                    code={c}
                    referentielId={ref.id}
                    occupe={choisirCode.isPending}
                    tous
                    onChoisir={(cible) =>
                      choisirCode.mutate({ referentielId: ref.id, code: c, cible })
                    }
                  />
                </span>
              </div>
            ))}
          </div>
        ) : null
      ) : null}
    </div>
  );

  return (
    <section className="cb-logiciel" aria-label={t("cab.logiciel.titre")}>
      <ol className="cb-etapes">
        {defs.map((d, i) => {
          const etat = etatsDes[i]!;
          const commun = {
            numero: i + 1,
            titre: d.titre,
            etat,
            resultat: d.resultat,
            onModifier: peutRegler ? d.onModifier : undefined,
          };
          if (d.cle === "mode")
            return (
              <Etape
                key={d.cle}
                {...commun}
                options={
                  peutRegler ? (
                    <>
                      <button
                        type="button"
                        className="cb-puce"
                        aria-pressed={p.mode === "un"}
                        onClick={() => {
                          setVeutUnPlan(true);
                          setModifier("logiciel");
                        }}
                      >
                        {t("cab.logiciel.mode.oui")}
                      </button>
                      <button
                        type="button"
                        className="cb-puce"
                        aria-pressed={p.mode === "par_client"}
                        disabled={choisir.isPending}
                        onClick={() => choisir.mutate({ logiciel: null, effet: aujourdHui() })}
                      >
                        {t("cab.logiciel.mode.non")}
                      </button>
                    </>
                  ) : null
                }
              >
                {peutRegler ? null : <p className="cb-note">{t("cab.logiciel.reserve")}</p>}
              </Etape>
            );
          if (d.cle === "logiciel")
            return (
              <Etape key={d.cle} {...commun} options={optionsDuLogiciel}>
                <LectureEnEchec lectures={[logiciels]} ou={OU} />
              </Etape>
            );
          if (d.cle === "depuis")
            return (
              <Etape
                key={d.cle}
                {...commun}
                options={
                  <>
                    {exercice ? (
                      <button
                        type="button"
                        className="cb-puce num"
                        disabled={choisir.isPending}
                        onClick={() => depuis(exercice.du)}
                      >
                        {dateEnChiffres(exercice.du, locale)}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="cb-puce"
                      disabled={choisir.isPending}
                      onClick={() => depuis(aujourdHui())}
                    >
                      {t("cab.logiciel.depuis.aujourdhui")}
                    </button>
                    <button
                      type="button"
                      className="cb-puce"
                      aria-pressed={autreDate}
                      onClick={() => setAutreDate(true)}
                    >
                      {t("cab.logiciel.depuis.autre")}
                    </button>
                  </>
                }
              >
                <LectureEnEchec lectures={[exercices]} ou={OU} />
                {autreDate ? (
                  <div className="cb-biblio-outils">
                    <label className="cb-logiciel-effet">
                      <span>{t("cab.logiciel.effet")}</span>
                      <input
                        type="date"
                        className="num"
                        value={effet}
                        onChange={(e) => setEffet(e.target.value || aujourdHui())}
                      />
                    </label>
                    <button
                      type="button"
                      className="cb-bouton"
                      data-plein
                      disabled={choisir.isPending}
                      onClick={() => depuis(effet)}
                    >
                      {t("cab.logiciel.depuis.valider")}
                    </button>
                  </div>
                ) : null}
              </Etape>
            );
          return (
            <Etape key={d.cle} {...commun}>
              {etatDe("plan") === "active" ? contenuDuPlan : null}
            </Etape>
          );
        })}
      </ol>

      {dit ? <Dit {...dit} /> : null}

      {fini ? (
        <div className="cb-pret cb-sortie-pret" data-ton="ok" role="status">
          <span className="cb-sortie-coche" aria-hidden>
            <Check className="h-5 w-5" />
          </span>
          <div className="cb-sortie-pret-texte">
            <b>{t("cab.logiciel.pret.titre")}</b>
            <span>
              {clientId !== null
                ? t("cab.logiciel.pret.client", {
                    client: nomDuClient ?? "",
                    logiciel: nomDe(p.logiciel),
                    jour: dernierChoix ? dateEnChiffres(dernierChoix.effetLe, locale) : "",
                  })
                : p.mode === "par_client"
                  ? t("cab.logiciel.pret.parClient")
                  : t("cab.logiciel.pret.tous", { logiciel: nomDe(p.logiciel) })}
            </span>
          </div>
          {onExporter ? (
            <button type="button" className="cb-bouton" data-plein onClick={onExporter}>
              {t("cab.logiciel.pret.exporter")}
              <ArrowRight className="h-4 w-4 rtl:-scale-x-100" aria-hidden />
            </button>
          ) : (
            <Link to="/cabinet/export" className="cb-bouton" data-plein>
              {t(
                p.mode === "par_client"
                  ? "cab.logiciel.pret.dossiers"
                  : "cab.logiciel.pret.exporter",
              )}
              <ArrowRight className="h-4 w-4 rtl:-scale-x-100" aria-hidden />
            </Link>
          )}
        </div>
      ) : null}

      {fini && clientId !== null && ancien?.logiciel && dernierChoix ? (
        <span className="cb-etiq num cb-logiciel-avant">
          {t("cab.logiciel.avant", {
            logiciel: nomDe(ancien.logiciel),
            jour: dateEnChiffres(veille(dernierChoix.effetLe), locale),
          })}
        </span>
      ) : null}

      {guide && logicielVu ? (
        ETAPES_EN_IMAGES[logicielVu] ? (
          <PasAPasDuLogiciel
            logiciel={logicielVu}
            nom={nomDe(logicielVu)}
            etapes={ETAPES_EN_IMAGES[logicielVu]}
            depart={
              guide.nature === "journal" ? ETAPES_EN_IMAGES[logicielVu].length - 1 : guide.etape
            }
            onFermer={() => setGuide(null)}
          />
        ) : (
          <GuideDExport nature={guide.nature} onFermer={() => setGuide(null)} />
        )
      ) : null}
    </section>
  );
}

/** Les codes du plan de tous les clients : la vue « Codes » de Réglages › Plan comptable. */
export function CodesDuPlan({ cabinetId }: { cabinetId: string }) {
  const qc = useQueryClient();
  const acces = useMonAcces(cabinetId);
  const parametre = (acces.data?.droits ?? []).includes("cabinet.parametrer");
  const plan = usePlanDuLogiciel(cabinetId, null);
  const [dit, setDit] = useState<{ ok: boolean; texte: string } | null>(null);
  if (plan.isError) return <LectureEnEchec lectures={[plan]} ou={OU} />;
  if (!plan.data?.referentiel) return null;
  return (
    <>
      {dit ? <Dit {...dit} /> : null}
      <TableDesCodes
        plan={plan.data}
        modifiable={parametre}
        onDit={setDit}
        onChoisi={() =>
          void qc.invalidateQueries({ queryKey: ["cab-plan-du-logiciel", cabinetId] })
        }
      />
    </>
  );
}

function Dit({ ok, texte }: { ok: boolean; texte: string }) {
  return (
    <p role={ok ? "status" : "alert"} className="cb-note num" data-ton={ok ? "ok" : "ko"}>
      {texte}
    </p>
  );
}

/**
 * Le guide d'export, en cartes : les étapes du logiciel, une par carte, et le guide complet
 * à un clic. Un logiciel sans guide écrit garde une phrase.
 */
function GuideEnCartes({
  logiciel,
  nom,
  onGuide,
}: {
  logiciel: string;
  nom: string;
  onGuide: (n: "compte" | "journal", etape: number) => void;
}) {
  const { t } = useI18n();
  const cartes = CARTES_DU_GUIDE[logiciel];
  return (
    <div className="cb-guide-cartes">
      {cartes ? (
        <div className="cb-guide-grille">
          {cartes.map(([geste, titre], i) => (
            <button
              key={titre}
              type="button"
              className="cb-guide-carte"
              onClick={() => onGuide("compte", CARTE_VERS_ETAPE[i] ?? 0)}
            >
              <span className="cb-guide-geste">{t(geste)}</span>
              <span>
                <b className="num">{i + 1}</b> · {t(titre)}
              </span>
            </button>
          ))}
        </div>
      ) : (
        <p className="cb-note">
          {t("cab.logiciel.guide.autre", { menu: t("cab.logiciel.guide.menu.comptes") })}
        </p>
      )}
      <div className="cb-biblio-outils">
        <button type="button" className="cb-bouton" data-plein onClick={() => onGuide("compte", 0)}>
          <Eye className="h-4 w-4" aria-hidden />
          {t("cab.logiciel.guide.voir", { logiciel: nom })}
        </button>
        <button type="button" className="cb-bouton" onClick={() => onGuide("journal", 0)}>
          {t("cab.logiciel.guide.journaux")}
        </button>
      </div>
    </div>
  );
}

/** Les cartes du guide : le geste vu dans le logiciel, puis l'étape. */
const CARTES_DU_GUIDE: Readonly<Record<string, ReadonlyArray<readonly [MessageKey, MessageKey]>>> =
  {
    odoo: [
      ["cab.logiciel.guide.odoo.geste.1", "cab.logiciel.guide.carte.1"],
      ["cab.logiciel.guide.odoo.geste.2", "cab.logiciel.guide.carte.2"],
      ["cab.logiciel.guide.odoo.geste.3", "cab.logiciel.guide.carte.3"],
      ["cab.logiciel.guide.odoo.geste.4", "cab.logiciel.guide.carte.4"],
    ],
  };

/** L'étape du pas-à-pas qu'ouvre chaque carte (la maquette : 1, 2, 4, 5). */
const CARTE_VERS_ETAPE: readonly number[] = [0, 1, 3, 4];

function GuideDExport({
  nature,
  onFermer,
}: {
  nature: "compte" | "journal";
  onFermer: () => void;
}) {
  const { t } = useI18n();
  const menu = t(
    nature === "compte" ? "cab.logiciel.guide.menu.comptes" : "cab.logiciel.guide.menu.journaux",
  );
  const etapes: readonly MessageKey[] = ["cab.logiciel.guide.autre", "cab.logiciel.guide.deposer"];
  return (
    <FenetreDuGeste
      titre={t(
        nature === "compte"
          ? "cab.logiciel.guide.titre.comptes"
          : "cab.logiciel.guide.titre.journaux",
      )}
      lede={t("cab.logiciel.guide.lede")}
      onFermer={onFermer}
    >
      <ol className="cb-guide">
        {etapes.map((cle, i) => (
          <li key={cle}>
            <span className="cb-etape-rond num" aria-hidden>
              {i + 1}
            </span>
            <span>{t(cle, { menu })}</span>
          </li>
        ))}
      </ol>
    </FenetreDuGeste>
  );
}

/** Chaque code de Malica en face du code du logiciel ; à choisir d'abord. */
function TableDesCodes({
  plan,
  modifiable,
  onDit,
  onChoisi,
}: {
  plan: PlanDuLogiciel;
  modifiable: boolean;
  onDit: (d: { ok: boolean; texte: string } | null) => void;
  onChoisi: () => void;
}) {
  const { t, locale } = useI18n();
  const [tous, setTous] = useState(false);
  const referentiel = plan.referentiel!;
  const natures = useQuery({
    queryKey: ["cab-natures-de-journal", locale],
    queryFn: () => office().exports.naturesDeJournal(locale),
  });
  const natureDe = (code: string | null) =>
    (natures.data ?? []).find((n) => n.code === code)?.libelle ?? null;
  const aChoisir = codesAChoisir(plan);
  const montres = useMemo(
    () =>
      [...(tous || aChoisir.length === 0 ? plan.codes : aChoisir)].sort(
        (a, b) => Number(a.traduit !== null) - Number(b.traduit !== null),
      ),
    [tous, plan.codes, aChoisir],
  );
  const choisir = useMutation({
    mutationFn: (v: { code: CodeTraduit; cible: string }) =>
      office().exports.choisirUnCode(referentiel.id, v.code.nature, v.code.code, v.cible),
    onMutate: () => onDit(null),
    onSuccess: onChoisi,
    onError: (e) => onDit({ ok: false, texte: texteDeLErreur(e, OU, t("common.error")) }),
  });

  return (
    <div className="cb-codes">
      <div className="cb-lots-tete">
        <h2>{t("cab.logiciel.codes.titre")}</h2>
        <span className="flex-1" />
        <div className="cb-biblio-outils" role="group">
          <button
            type="button"
            className="cb-puce"
            aria-pressed={!tous && aChoisir.length > 0}
            disabled={aChoisir.length === 0}
            onClick={() => setTous(false)}
          >
            {t("cab.logiciel.codes.aChoisir", { count: aChoisir.length })}
          </button>
          <button
            type="button"
            className="cb-puce"
            aria-pressed={tous || aChoisir.length === 0}
            onClick={() => setTous(true)}
          >
            {t("cab.logiciel.codes.tous", { count: plan.codes.length })}
          </button>
        </div>
      </div>
      <CodesNonLus referentielId={referentiel.id} />
      {montres.length === 0 ? (
        <EmptyState>{t("cab.logiciel.codes.vide")}</EmptyState>
      ) : (
        <div className="cb-lots-table" role="table">
          <div className="cb-codes-ligne" data-tete role="row">
            <span role="columnheader">{t("cab.logiciel.codes.malica")}</span>
            <span role="columnheader">{t("cab.logiciel.codes.logiciel")}</span>
            <span role="columnheader">{t("cab.logiciel.codes.origine")}</span>
          </div>
          {montres.map((c) => (
            <div key={`${c.nature}:${c.code}`} className="cb-codes-ligne" role="row">
              <span role="cell">
                <b className="num">{c.code}</b>{" "}
                <small>
                  {c.nature === "journal"
                    ? (natureDe(c.natureDeJournal) ?? t("cab.logiciel.nature.journal"))
                    : t("cab.logiciel.nature.compte")}
                  {c.libelle ? ` · ${c.libelle}` : ""}
                </small>
              </span>
              <span role="cell">
                {modifiable ? (
                  <ChoixDuCode
                    code={c}
                    referentielId={referentiel.id}
                    occupe={choisir.isPending}
                    onChoisir={(cible) => choisir.mutate({ code: c, cible })}
                  />
                ) : (
                  <span className="num">
                    {c.traduit ?? "—"}
                    {c.libelleTraduit ? <small> · {c.libelleTraduit}</small> : null}
                  </span>
                )}
              </span>
              <span role="cell">
                <span className="cb-etiq" data-ton={c.traduit === null ? "am" : "ok"}>
                  {t(
                    c.origine
                      ? `cab.logiciel.origine.${c.origine}`
                      : "cab.logiciel.origine.aChoisir",
                  )}
                </span>
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Les codes d'une nature dans le plan importé ; `lire` à faux suit la lecture sans la lancer. */
function useCodesDuLogiciel(referentielId: string, nature: CodeTraduit["nature"], lire: boolean) {
  return useQuery({
    queryKey: ["cab-codes-du-logiciel", referentielId, nature],
    queryFn: () => office().exports.codesDuLogiciel(referentielId, nature),
    enabled: lire,
  });
}

/** Les listes de codes qui n'ont pas pu se lire, dites une fois au-dessus des lignes. */
function CodesNonLus({ referentielId }: { referentielId: string }) {
  const comptes = useCodesDuLogiciel(referentielId, "compte", false);
  const journaux = useCodesDuLogiciel(referentielId, "journal", false);
  return <LectureEnEchec lectures={[comptes, journaux]} ou={OU} />;
}

/**
 * La liste où l'on choisit : les candidats de la base d'abord ; sans candidat, tous les codes
 * de cette nature dans le plan importé.
 */
function ChoixDuCode({
  code,
  referentielId,
  occupe,
  tous: toujoursTous = false,
  onChoisir,
}: {
  code: CodeTraduit;
  referentielId: string;
  occupe: boolean;
  /** Seulement la liste complète : les candidats sont déjà en boutons à côté. */
  tous?: boolean;
  onChoisir: (cible: string) => void;
}) {
  const { t } = useI18n();
  const [ouvert, setOuvert] = useState(toujoursTous);
  const tous = useCodesDuLogiciel(
    referentielId,
    code.nature,
    ouvert || code.candidats.length === 0,
  );
  const options =
    code.candidats.length > 0 && !ouvert
      ? code.candidats
      : (tous.data ?? []).filter(
          (x) => code.nature === "journal" || x.code.startsWith(code.code.slice(0, 1)),
        );
  return (
    <span className="cb-codes-choix">
      <select
        className="cb-export-select num"
        aria-label={t("cab.logiciel.codes.choisir", { code: code.code })}
        value={code.traduit ?? ""}
        disabled={occupe}
        onChange={(e) => e.target.value && onChoisir(e.target.value)}
      >
        <option value="">
          {t(toujoursTous ? "cab.logiciel.codes.autres" : "cab.logiciel.codes.choisir.vide")}
        </option>
        {code.traduit && !options.some((o) => o.code === code.traduit) ? (
          <option value={code.traduit}>
            {code.traduit} · {code.libelleTraduit ?? ""}
          </option>
        ) : null}
        {options.map((o) => (
          <option key={o.code} value={o.code}>
            {o.code} · {o.libelle}
          </option>
        ))}
      </select>
      {code.candidats.length > 0 && !ouvert ? (
        <button type="button" className="cb-bouton" data-petit onClick={() => setOuvert(true)}>
          {t("cab.logiciel.codes.autres")}
        </button>
      ) : null}
    </span>
  );
}
