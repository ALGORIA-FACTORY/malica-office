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
import { Check, FileUp, HelpCircle } from "lucide-react";
import { useMemo, useRef, useState, type ReactNode } from "react";

import { FenetreLaterale } from "@/components/malica/fenetre-laterale";
import { EmptyState } from "@/components/malica/office-ui";
import { useMonAcces } from "@/hooks/use-mon-acces";
import { aujourdHui, codesAChoisir, usePlanDuLogiciel } from "@/hooks/use-plan-du-logiciel";
import { useI18n, type MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { dateEnChiffres, jourOuInstant } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";

const OU = "components/malica/plan-du-logiciel";

/** Le fichier part en JSON (base 64) : sous la limite d'un appel, avec sa marge. */
const TAILLE_MAX = 700 * 1024;

const INSTANT: Intl.DateTimeFormatOptions = {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
};

function lireEnBase64(fichier: File): Promise<string> {
  return new Promise((ok, ko) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, ""));
    r.onerror = () => ko(r.error);
    r.readAsDataURL(fichier);
  });
}

/** Une étape : son numéro ou sa coche, sa question, puis ses boutons ou son résultat. */
function Etape({
  numero,
  titre,
  faite,
  resultat,
  onModifier,
  children,
}: {
  numero: number;
  titre: string;
  faite: boolean;
  resultat?: ReactNode;
  onModifier?: (() => void) | undefined;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <li className="cb-etape" data-faite={faite || undefined}>
      <span className="cb-etape-rond num" aria-hidden>
        {faite ? <Check className="h-4 w-4" /> : numero}
      </span>
      <div className="cb-etape-corps">
        <h3>{titre}</h3>
        {faite ? (
          <div className="cb-etape-resultat">
            <span>{resultat}</span>
            {onModifier ? (
              <button type="button" className="cb-bouton" data-petit onClick={onModifier}>
                {t("cab.logiciel.modifier")}
              </button>
            ) : null}
          </div>
        ) : (
          children
        )}
      </div>
    </li>
  );
}

export function PlanEtCodes({
  cabinetId,
  clientId,
}: {
  cabinetId: string;
  /** Le dossier ; rien pour le plan de tous les clients (Réglages). */
  clientId: string | null;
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
  const [dit, setDit] = useState<{ ok: boolean; texte: string } | null>(null);
  const [veutUnPlan, setVeutUnPlan] = useState(false);
  const [modifier, setModifier] = useState<"mode" | "logiciel" | "import" | null>(null);
  const [effet, setEffet] = useState(aujourdHui);
  const [guide, setGuide] = useState<"compte" | "journal" | null>(null);

  const rafraichir = () => {
    void qc.invalidateQueries({ queryKey: ["cab-plan-du-logiciel", cabinetId] });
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
      rafraichir();
    },
    onError: echec,
  });
  const importer = useMutation({
    mutationFn: async (v: { nature: "compte" | "journal"; fichier: File }) => {
      if (v.fichier.size > TAILLE_MAX) throw new Error("cab.logiciel.import.tropGros");
      return office().exports.importerLePlan(
        cabinetId,
        clientId,
        v.nature,
        v.fichier.name,
        await lireEnBase64(v.fichier),
      );
    },
    onMutate: () => setDit(null),
    onSuccess: (r, v) => {
      setDit({
        ok: true,
        texte: t(
          v.nature === "compte" ? "cab.logiciel.import.comptes" : "cab.logiciel.import.journaux",
          {
            count: v.nature === "compte" ? r.comptes : r.journaux,
            version: r.version,
          },
        ),
      });
      setModifier(null);
      rafraichir();
    },
    onError: (e) =>
      e instanceof Error && e.message === "cab.logiciel.import.tropGros"
        ? setDit({ ok: false, texte: t("cab.logiciel.import.tropGros") })
        : echec(e),
  });

  const p = plan.data;
  const nomDe = (code: string | null) =>
    (logiciels.data ?? []).find((l) => l.code === code)?.libelle ?? code ?? "";
  const aChoisir = codesAChoisir(p);

  if (plan.isPending) return <p className="cb-note">{t("common.loading")}</p>;
  if (plan.isError || !p)
    return (
      <p role="alert" className="cb-note" data-ton="ko">
        {texteDeLErreur(plan.error, OU, t("common.error"))}
      </p>
    );

  // Le plan d'un dossier, quand il est le même pour tous : il se règle ailleurs.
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
        {p.referentiel ? (
          <TableDesCodes plan={p} modifiable={parametre} onDit={setDit} onChoisi={rafraichir} />
        ) : null}
        {dit ? <Dit {...dit} /> : null}
      </section>
    );
  }

  const peutRegler = clientId !== null || parametre;
  const modeFait = clientId !== null || (p.mode !== null && modifier !== "mode");
  const logicielFait =
    (clientId === null ? p.mode === "un" : p.logiciel !== null) && modifier !== "logiciel";
  const montrerLogiciel = clientId !== null || p.mode === "un" || veutUnPlan;
  const importFait =
    p.referentiel !== null &&
    p.referentiel.comptes > 0 &&
    p.referentiel.journaux > 0 &&
    modifier !== "import";
  const parClient =
    clientId === null && p.mode === "par_client" && modifier === null && !veutUnPlan;
  const pret = parClient || (logicielFait && importFait && aChoisir.length === 0);
  const dernierChoix = p.choix[0] ?? null;

  return (
    <section className="cb-logiciel" aria-label={t("cab.logiciel.titre")}>
      <ol className="cb-etapes">
        {clientId === null ? (
          <Etape
            numero={1}
            titre={t("cab.logiciel.mode.question")}
            faite={modeFait && !veutUnPlan}
            resultat={
              p.mode === "un" ? t("cab.logiciel.mode.un") : t("cab.logiciel.mode.parClient")
            }
            onModifier={peutRegler ? () => setModifier("mode") : undefined}
          >
            {peutRegler ? (
              <div className="cb-biblio-outils">
                <button
                  type="button"
                  className="cb-puce"
                  aria-pressed={veutUnPlan || p.mode === "un"}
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
                  aria-pressed={p.mode === "par_client" && !veutUnPlan}
                  disabled={choisir.isPending}
                  onClick={() => choisir.mutate({ logiciel: null, effet: aujourdHui() })}
                >
                  {t("cab.logiciel.mode.non")}
                </button>
              </div>
            ) : (
              <p className="cb-note">{t("cab.logiciel.reserve")}</p>
            )}
          </Etape>
        ) : null}

        {montrerLogiciel ? (
          <Etape
            numero={clientId === null ? 2 : 1}
            titre={t(clientId === null ? "cab.logiciel.quel" : "cab.logiciel.quelPourCeClient")}
            faite={logicielFait}
            resultat={
              dernierChoix?.logiciel
                ? t("cab.logiciel.choisi", {
                    logiciel: nomDe(dernierChoix.logiciel),
                    jour: dateEnChiffres(dernierChoix.effetLe, locale),
                  })
                : nomDe(p.logiciel)
            }
            onModifier={peutRegler ? () => setModifier("logiciel") : undefined}
          >
            <div className="cb-biblio-outils">
              {(logiciels.data ?? []).map((l: LogicielComptable) => (
                <button
                  key={l.code}
                  type="button"
                  className="cb-puce"
                  aria-pressed={p.logiciel === l.code}
                  disabled={choisir.isPending || !peutRegler}
                  onClick={() => choisir.mutate({ logiciel: l.code, effet })}
                >
                  {l.libelle}
                </button>
              ))}
              {clientId !== null ? (
                <label className="cb-logiciel-effet">
                  <span>{t("cab.logiciel.effet")}</span>
                  <input
                    type="date"
                    className="num"
                    value={effet}
                    onChange={(e) => setEffet(e.target.value || aujourdHui())}
                  />
                </label>
              ) : null}
            </div>
            {p.choix.length > 1 ? (
              <ul className="cb-logiciel-historique">
                {p.choix.map((c) => (
                  <li key={c.creeLe} className="num">
                    {c.logiciel
                      ? t("cab.logiciel.choisi", {
                          logiciel: nomDe(c.logiciel),
                          jour: dateEnChiffres(c.effetLe, locale),
                        })
                      : t("cab.logiciel.mode.parClient")}
                    {" · "}
                    {[c.parNom, jourOuInstant(c.creeLe, locale, INSTANT)]
                      .filter(Boolean)
                      .join(" · ")}
                  </li>
                ))}
              </ul>
            ) : null}
          </Etape>
        ) : null}

        {logicielFait && p.logiciel ? (
          <Etape
            numero={clientId === null ? 3 : 2}
            titre={t("cab.logiciel.import.question", { logiciel: nomDe(p.logiciel) })}
            faite={importFait}
            resultat={
              p.referentiel
                ? t("cab.logiciel.import.fait", {
                    version: p.referentiel.version,
                    comptes: p.referentiel.comptes,
                    journaux: p.referentiel.journaux,
                    quand: jourOuInstant(p.referentiel.creeLe, locale, INSTANT),
                  })
                : null
            }
            onModifier={peutRegler ? () => setModifier("import") : undefined}
          >
            <div className="cb-logiciel-imports">
              {(["compte", "journal"] as const).map((nature) => (
                <Depot
                  key={nature}
                  nature={nature}
                  nombre={
                    nature === "compte"
                      ? (p.referentiel?.comptes ?? 0)
                      : (p.referentiel?.journaux ?? 0)
                  }
                  occupe={importer.isPending}
                  onFichier={(fichier) => importer.mutate({ nature, fichier })}
                  onGuide={() => setGuide(nature)}
                />
              ))}
            </div>
          </Etape>
        ) : null}
      </ol>

      {dit ? <Dit {...dit} /> : null}

      {pret ? (
        <div className="cb-pret" data-ton="ok">
          <Check className="h-5 w-5" aria-hidden />
          <p>
            {parClient
              ? t("cab.logiciel.pret.parClient")
              : t("cab.logiciel.pret", { logiciel: nomDe(p.logiciel) })}
          </p>
        </div>
      ) : aChoisir.length > 0 && importFait ? (
        <div className="cb-pret" data-ton="am">
          <p>{t("cab.logiciel.aChoisir", { count: aChoisir.length })}</p>
        </div>
      ) : null}

      {p.referentiel && logicielFait ? (
        <TableDesCodes plan={p} modifiable={peutRegler} onDit={setDit} onChoisi={rafraichir} />
      ) : null}

      {guide && p.logiciel ? (
        <GuideDExport logiciel={p.logiciel} nature={guide} onFermer={() => setGuide(null)} />
      ) : null}
    </section>
  );
}

function Dit({ ok, texte }: { ok: boolean; texte: string }) {
  return (
    <p role={ok ? "status" : "alert"} className="cb-note num" data-ton={ok ? "ok" : "ko"}>
      {texte}
    </p>
  );
}

/** Déposer le fichier des comptes ou des journaux, exporté du logiciel. */
function Depot({
  nature,
  nombre,
  occupe,
  onFichier,
  onGuide,
}: {
  nature: "compte" | "journal";
  nombre: number;
  occupe: boolean;
  onFichier: (f: File) => void;
  onGuide: () => void;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="cb-logiciel-depot" data-fait={nombre > 0 || undefined}>
      <b>{t(nature === "compte" ? "cab.logiciel.depot.comptes" : "cab.logiciel.depot.journaux")}</b>
      <span className="cb-note num">
        {nombre > 0
          ? t(nature === "compte" ? "cab.logiciel.nb.comptes" : "cab.logiciel.nb.journaux", {
              count: nombre,
            })
          : t("cab.logiciel.depot.vide")}
      </span>
      <input
        ref={ref}
        type="file"
        hidden
        accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) onFichier(f);
        }}
      />
      <div className="cb-biblio-outils">
        <button
          type="button"
          className="cb-bouton"
          data-plein
          disabled={occupe}
          onClick={() => ref.current?.click()}
        >
          <FileUp className="h-4 w-4" aria-hidden />
          {t("cab.logiciel.depot.choisir")}
        </button>
        <button type="button" className="cb-bouton" data-petit onClick={onGuide}>
          <HelpCircle className="h-4 w-4" aria-hidden />
          {t("cab.logiciel.guide")}
        </button>
      </div>
    </div>
  );
}

/** Les étapes pour exporter la liste du logiciel, une par une. */
const ETAPES_DU_GUIDE: Readonly<Record<string, readonly MessageKey[]>> = {
  odoo: [
    "cab.logiciel.guide.odoo.1",
    "cab.logiciel.guide.odoo.2",
    "cab.logiciel.guide.odoo.3",
    "cab.logiciel.guide.odoo.4",
    "cab.logiciel.guide.deposer",
  ],
};

function GuideDExport({
  logiciel,
  nature,
  onFermer,
}: {
  logiciel: string;
  nature: "compte" | "journal";
  onFermer: () => void;
}) {
  const { t } = useI18n();
  const menu = t(
    nature === "compte" ? "cab.logiciel.guide.menu.comptes" : "cab.logiciel.guide.menu.journaux",
  );
  const etapes = ETAPES_DU_GUIDE[logiciel] ?? [
    "cab.logiciel.guide.autre",
    "cab.logiciel.guide.deposer",
  ];
  return (
    <FenetreLaterale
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
    </FenetreLaterale>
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
  const { t } = useI18n();
  const [tous, setTous] = useState(false);
  const referentiel = plan.referentiel!;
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
                  {t(
                    c.nature === "compte"
                      ? "cab.logiciel.nature.compte"
                      : "cab.logiciel.nature.journal",
                  )}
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

/**
 * La liste où l'on choisit : les candidats de la base d'abord ; sans candidat, tous les codes
 * de cette nature dans le plan importé.
 */
function ChoixDuCode({
  code,
  referentielId,
  occupe,
  onChoisir,
}: {
  code: CodeTraduit;
  referentielId: string;
  occupe: boolean;
  onChoisir: (cible: string) => void;
}) {
  const { t } = useI18n();
  const [ouvert, setOuvert] = useState(false);
  const tous = useQuery({
    queryKey: ["cab-codes-du-logiciel", referentielId, code.nature],
    queryFn: () => office().exports.codesDuLogiciel(referentielId, code.nature),
    enabled: ouvert || code.candidats.length === 0,
  });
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
        <option value="">{t("cab.logiciel.codes.choisir.vide")}</option>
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
