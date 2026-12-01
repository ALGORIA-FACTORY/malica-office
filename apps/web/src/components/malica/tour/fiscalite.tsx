/**
 * Fiscalité — la TVA et le droit de timbre se saisissent ici, jamais en SQL (décision du CEO, 1er décembre 2026).
 *
 * Quatre cartes, un même relevé (`tour.fiscaliteLire`) : ce qui est en vigueur et son historique daté ; la
 * publication d'une nouvelle période (loi de finances, à une date future) ; le contrôle d'une plage et le
 * comblement d'un trou passé ; le journal des gestes. La base juge : elle refuse une date passée, une période déjà
 * facturée, une référence légale ou un motif vide, et dit pourquoi par une clé. L'écran liste, transmet et dit le
 * refus dans la langue de la personne. Il n'écrit AUCUN taux ni montant : il affiche ce que la base rend, et dit
 * ce qu'un humain doit confirmer (l'expert-comptable), jamais un verdict fiscal.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";

import { useI18n, type MessageKey } from "@/i18n";
import { montant, montantEtDevise, quantite } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";
import type {
  ControleFiscalDeLaTour,
  FiscaliteDeLaTour,
  PlageFiscaleEnDefaut,
} from "@malica/socle/ports/repositories";
import { saisieDecimale } from "@malica/socle/saisie-decimale";

import { ALERTE, BOUTON, CARTE, CHAMP, SECONDAIRE, TEXTE, TITRE, useRetour } from "./commun";
import {
  fractionVersPourcent,
  genreDeDefaut,
  nombreDeDecimales,
  pourcentVersFraction,
} from "./fiscalite-lisible";

const CLE_DU_RELEVE = ["tour-fiscalite"] as const;
/**
 * Une date de la base (AAAA-MM-JJ) ou un instant, écrits JJ/MM/AAAA [HH:MM] avec des chiffres latins, quelle que
 * soit la langue : le formateur arabe y glisse des marques de sens (U+200F) qui retournent la date dans une
 * cellule lue de gauche à droite (relevé au contrôle visuel du 1er décembre 2026).
 */
function dateLisible(iso: string, avecHeure = false): string {
  if (iso.length === 10) return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
  const f = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
  return (avecHeure ? f : f.slice(0, 10)).replace(",", "");
}

/** Un fragment de gauche à droite dans une phrase écrite de droite à gauche : une date, un montant, un taux. */
const ltr = (s: string) => `⁦${s}⁩`;

/** Un nombre de la base qui n'est pas du texte (« 1.000000 ») : lu en quantité ; un code reste un code. */
const estUnNombre = (v: string) => /^\d+(\.\d+)?$/.test(v);

/** Le jour qui suit un jour (AAAA-MM-JJ), en UTC : une date n'a pas de fuseau. */
function lendemain(jour: string): string {
  const d = new Date(`${jour}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function useReleve() {
  return useQuery<FiscaliteDeLaTour>({
    queryKey: CLE_DU_RELEVE,
    queryFn: () => office().tour.fiscaliteLire(),
  });
}

/** Un champ à remplir : son libellé, une saisie de 44 px au moins, lue de gauche à droite quand c'est un nombre. */
function Champ(props: {
  libelle: string;
  valeur: string;
  onChange: (v: string) => void;
  type?: "text" | "date";
  nombre?: boolean;
  min?: string | undefined;
}) {
  return (
    <label className={`${TEXTE} block`}>
      {props.libelle}
      <input
        value={props.valeur}
        onChange={(e) => props.onChange(e.target.value)}
        type={props.type ?? "text"}
        inputMode={props.nombre ? "decimal" : undefined}
        min={props.min}
        className={`${CHAMP} mt-1 min-h-11 w-full`}
        dir={props.nombre || props.type === "date" ? "ltr" : undefined}
      />
    </label>
  );
}

/** Ce que la saisie d'un taux en pourcentage donne : la fraction de la base, `null` (vide) ou `undefined` (illisible). */
function fractionSaisie(texte: string): string | null | undefined {
  if (texte.trim() === "") return null;
  const lu = saisieDecimale(texte);
  return lu === null ? undefined : (pourcentVersFraction(lu) ?? undefined);
}

/** Ce que la saisie d'un timbre donne : la chaîne décimale (trois décimales au plus), `null` (vide) ou `undefined`. */
function timbreSaisi(texte: string): string | null | undefined {
  if (texte.trim() === "") return null;
  const lu = saisieDecimale(texte);
  return lu === null || nombreDeDecimales(lu) > 3 ? undefined : lu;
}

// ---------------------------------------------------------------------------------------------------------
// 1. En vigueur, et l'historique daté
// ---------------------------------------------------------------------------------------------------------

export function LaFiscaliteEnVigueur() {
  const { t, locale } = useI18n();
  const releve = useReleve();
  const d = releve.data;
  const jour = (iso: string) => dateLisible(iso);
  const vigueur = d?.en_vigueur;

  return (
    <div className={CARTE} data-fiscalite-vigueur>
      <h2 className={TITRE}>{t("tour.fiscalite.vigueur.titre")}</h2>
      <p className={TEXTE}>{t("tour.fiscalite.vigueur.aide")}</p>
      {releve.isError ? (
        <p className={ALERTE} role="alert">
          {t("common.error")}
        </p>
      ) : null}
      {d && vigueur ? (
        <>
          <p className={TEXTE}>
            {t("tour.fiscalite.jour", { jour: ltr(jour(d.jour)) })}
            {" · "}
            {t("tour.fiscalite.pack", { juridiction: d.juridiction, pack: ltr(d.pack) })}
          </p>
          {vigueur.refus ? (
            <p className={ALERTE} role="alert" data-fiscalite-trou-aujourdhui>
              {t("tour.fiscalite.trou_aujourdhui", { cause: t(vigueur.refus as MessageKey) })}
            </p>
          ) : (
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <dt className={TEXTE}>{t("tour.fiscalite.taux")}</dt>
                <dd className="font-mono text-[15px] text-foreground" dir="ltr">
                  {vigueur.taux ? `${quantite(fractionVersPourcent(vigueur.taux), locale)} %` : ""}
                </dd>
              </div>
              <div>
                <dt className={TEXTE}>{t("tour.fiscalite.timbre")}</dt>
                <dd className="font-mono text-[15px] text-foreground" dir="ltr">
                  {vigueur.timbre
                    ? montantEtDevise(
                        montant(vigueur.timbre.replace(/(\.\d{3})0+$/, "$1"), locale),
                        vigueur.devise,
                      )
                    : ""}
                </dd>
              </div>
              <div>
                <dt className={TEXTE}>{t("tour.fiscalite.code")}</dt>
                <dd className="font-mono text-[15px] text-foreground" dir="ltr">
                  {vigueur.code_tva}
                </dd>
              </div>
            </dl>
          )}
          <p className={TEXTE}>
            {d.prochaine_echeance
              ? t("tour.fiscalite.prochaine_echeance", { date: ltr(jour(d.prochaine_echeance)) })
              : t("tour.fiscalite.aucune_echeance")}
          </p>
          <p className={TEXTE} data-fiscalite-verdict>
            {t("tour.fiscalite.verdict")}
          </p>

          <h3 className="pt-2 text-[13px] font-semibold">{t("tour.fiscalite.historique")}</h3>
          {d.lignes.length === 0 ? (
            <p className={TEXTE}>{t("tour.fiscalite.aucune_ligne")}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-[13px]">
                <thead>
                  <tr className="border-b border-border text-start text-muted-foreground">
                    {(["nature", "code", "valeur", "du", "au", "reference"] as const).map((c) => (
                      <th key={c} className="py-2 pe-4 text-start font-medium">
                        {t(`tour.fiscalite.col.${c}` as MessageKey)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {d.lignes.map((l) => (
                    <tr
                      key={`${l.nature}:${l.code}:${l.valide_du}`}
                      data-fiscalite-ligne={l.nature}
                      data-sans-source={l.sans_source ? "oui" : "non"}
                      className="align-top"
                    >
                      <td className="py-2 pe-4">
                        {t(`tour.fiscalite.nature.${l.nature}` as MessageKey)}
                      </td>
                      <td className="py-2 pe-4 font-mono" dir="ltr">
                        {l.code}
                      </td>
                      <td className="py-2 pe-4 font-mono" dir="ltr">
                        {l.nature === "tva"
                          ? `${quantite(fractionVersPourcent(l.valeur), locale)} %`
                          : estUnNombre(l.valeur)
                            ? quantite(l.valeur, locale)
                            : l.valeur}
                      </td>
                      <td className="py-2 pe-4 font-mono" dir="ltr">
                        {jour(l.valide_du)}
                      </td>
                      <td className="py-2 pe-4 font-mono" dir="ltr">
                        {l.valide_au ? jour(l.valide_au) : t("tour.fiscalite.sans_fin")}
                      </td>
                      <td className="py-2 pe-4">
                        {l.reference ?? null}
                        {l.sans_source ? (
                          <span className={`${ALERTE} block`} data-a-confirmer>
                            {t("tour.fiscalite.a_confirmer", { jour: ltr(jour(d.jour)) })}
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------
// 2. Publier une nouvelle période
// ---------------------------------------------------------------------------------------------------------

export function PublierLaFiscalite() {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const { retour, setRetour, echec } = useRetour();
  const releve = useReleve();
  const [date, setDate] = useState("");
  const [taux, setTaux] = useState("");
  const [timbre, setTimbre] = useState("");
  const [code, setCode] = useState("");
  const [reference, setReference] = useState("");
  const [motif, setMotif] = useState("");

  const fraction = fractionSaisie(taux);
  const timbreLu = timbreSaisi(timbre);
  // Au moins une valeur, lisible : la base refuse le reste (référence, motif, date) par une clé nommée.
  const lisible =
    date !== "" &&
    fraction !== undefined &&
    timbreLu !== undefined &&
    (fraction !== null || timbreLu !== null);

  const publier = useMutation({
    mutationFn: () =>
      office().tour.fiscalitePublier(
        date,
        fraction ?? null,
        timbreLu ?? null,
        code.trim() === "" ? null : code.trim(),
        reference,
        motif,
      ),
    onSuccess: async () => {
      setRetour(t("tour.fiscalite.publier.fait", { date: ltr(dateLisible(date)) }));
      setTaux("");
      setTimbre("");
      setCode("");
      setReference("");
      setMotif("");
      await qc.invalidateQueries({ queryKey: CLE_DU_RELEVE });
    },
    onError: echec,
  });

  return (
    <div className={CARTE} data-fiscalite-publier>
      <h2 className={TITRE}>{t("tour.fiscalite.publier.titre")}</h2>
      <p className={TEXTE}>{t("tour.fiscalite.publier.aide")}</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Champ
          libelle={t("tour.fiscalite.publier.date")}
          valeur={date}
          onChange={setDate}
          type="date"
          min={releve.data ? lendemain(releve.data.jour) : undefined}
        />
        <Champ libelle={t("tour.fiscalite.publier.taux")} valeur={taux} onChange={setTaux} nombre />
        <Champ
          libelle={t("tour.fiscalite.publier.timbre")}
          valeur={timbre}
          onChange={setTimbre}
          nombre
        />
        <Champ libelle={t("tour.fiscalite.publier.code")} valeur={code} onChange={setCode} />
      </div>
      <Champ
        libelle={t("tour.fiscalite.publier.reference")}
        valeur={reference}
        onChange={setReference}
      />
      <Champ libelle={t("tour.fiscalite.motif")} valeur={motif} onChange={setMotif} />
      {!lisible && (taux !== "" || timbre !== "") ? (
        <p className={ALERTE} role="alert">
          {t("tour.fiscalite.saisie_invalide")}
        </p>
      ) : null}
      <button
        type="button"
        className={`${BOUTON} min-h-11`}
        disabled={publier.isPending || !lisible}
        onClick={() => publier.mutate()}
      >
        {t("tour.fiscalite.publier.valider")}
      </button>
      {retour ? (
        <p className={TEXTE} aria-live="polite" data-fiscalite-retour>
          {retour}
        </p>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------
// 3. Contrôler une plage, combler un trou passé
// ---------------------------------------------------------------------------------------------------------

function CombleUnTrou(props: { plage: PlageFiscaleEnDefaut; onFait: () => void }) {
  const { t, locale } = useI18n();
  const { retour, setRetour, echec } = useRetour();
  const [taux, setTaux] = useState("");
  const [timbre, setTimbre] = useState("");
  const [code, setCode] = useState("");
  const [reference, setReference] = useState("");
  const [motif, setMotif] = useState("");
  const fraction = fractionSaisie(taux);
  const timbreLu = timbreSaisi(timbre);
  const lisible =
    fraction !== undefined &&
    timbreLu !== undefined &&
    (fraction !== null || timbreLu !== null || code.trim() !== "");

  const combler = useMutation({
    mutationFn: () =>
      office().tour.fiscaliteCombler(
        props.plage.du,
        props.plage.au,
        fraction ?? null,
        timbreLu ?? null,
        code.trim() === "" ? null : code.trim(),
        reference,
        motif,
      ),
    onSuccess: () => {
      setRetour(
        t("tour.fiscalite.combler.fait", {
          du: ltr(dateLisible(props.plage.du)),
          au: ltr(dateLisible(props.plage.au)),
        }),
      );
      props.onFait();
    },
    onError: echec,
  });

  return (
    <div className="mt-2 flex flex-col gap-2" data-fiscalite-combler>
      <p className={TEXTE}>{t("tour.fiscalite.combler.aide")}</p>
      <Champ libelle={t("tour.fiscalite.combler.taux")} valeur={taux} onChange={setTaux} nombre />
      <Champ
        libelle={t("tour.fiscalite.combler.timbre")}
        valeur={timbre}
        onChange={setTimbre}
        nombre
      />
      <Champ libelle={t("tour.fiscalite.combler.code")} valeur={code} onChange={setCode} />
      <Champ
        libelle={t("tour.fiscalite.publier.reference")}
        valeur={reference}
        onChange={setReference}
      />
      <Champ libelle={t("tour.fiscalite.motif")} valeur={motif} onChange={setMotif} />
      <button
        type="button"
        className={`${BOUTON} min-h-11 self-start`}
        disabled={combler.isPending || !lisible}
        onClick={() => combler.mutate()}
      >
        {t("tour.fiscalite.combler.valider")}
      </button>
      {retour ? (
        <p className={TEXTE} aria-live="polite">
          {retour}
        </p>
      ) : null}
    </div>
  );
}

export function ControlerLaFiscalite() {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const { setRetour, echec, retour } = useRetour();
  const releve = useReleve();
  const d = releve.data;
  // La plage proposée : d'aujourd'hui à la prochaine échéance de la plateforme, telle que la base la dit.
  const [du, setDu] = useState<string | null>(null);
  const [au, setAu] = useState<string | null>(null);
  const duEff = du ?? d?.jour ?? "";
  const auEff = au ?? d?.prochaine_echeance ?? d?.jour ?? "";
  const [resultat, setResultat] = useState<ControleFiscalDeLaTour | null>(null);
  const [ouverte, setOuverte] = useState<string | null>(null);
  const jour = (iso: string) => ltr(dateLisible(iso));

  const controler = useMutation({
    mutationFn: () => office().tour.fiscaliteControler(duEff, auEff),
    onSuccess: async (r) => {
      setResultat(r);
      setRetour(null);
      await qc.invalidateQueries({ queryKey: CLE_DU_RELEVE });
    },
    onError: echec,
  });

  return (
    <div className={CARTE} data-fiscalite-controle>
      <h2 className={TITRE}>{t("tour.fiscalite.controle.titre")}</h2>
      <p className={TEXTE}>{t("tour.fiscalite.controle.aide")}</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Champ
          libelle={t("tour.fiscalite.controle.du")}
          valeur={duEff}
          onChange={setDu}
          type="date"
        />
        <Champ
          libelle={t("tour.fiscalite.controle.au")}
          valeur={auEff}
          onChange={setAu}
          type="date"
        />
      </div>
      <button
        type="button"
        className={`${SECONDAIRE} min-h-11`}
        disabled={controler.isPending || duEff === "" || auEff === ""}
        onClick={() => controler.mutate()}
      >
        {t("tour.fiscalite.controle.lancer")}
      </button>
      {retour ? (
        <p className={ALERTE} role="alert">
          {retour}
        </p>
      ) : null}

      {resultat ? (
        <div className="space-y-2" aria-live="polite" data-fiscalite-resultat>
          {resultat.plages.length === 0 ? (
            <p className={`${TEXTE} text-signal-ok`} data-fiscalite-sain>
              {t("tour.fiscalite.controle.sain", { du: jour(resultat.du), au: jour(resultat.au) })}
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {resultat.plages.map((p) => {
                const genre = genreDeDefaut(p.refus);
                const cle = `${p.refus}:${p.du}`;
                // Un trou se comble s'il est PASSÉ ; un jour à venir se corrige en publiant (la base le refuse aussi).
                const passe = d ? p.au <= d.jour : false;
                return (
                  <li key={cle} className="py-3" data-fiscalite-plage={genre}>
                    <p className="font-medium text-signal-stop">
                      {t(`tour.fiscalite.genre.${genre}` as MessageKey)}
                      {" · "}
                      <span dir="ltr" className="font-mono text-[13px]">
                        {t("tour.fiscalite.controle.plage", {
                          du: dateLisible(p.du),
                          au: dateLisible(p.au),
                          jours: p.jours,
                        })}
                      </span>
                    </p>
                    <p className={TEXTE}>
                      {t("tour.fiscalite.cause")} : {t(p.refus as MessageKey)}
                    </p>
                    {p.detail ? (
                      <details className={TEXTE}>
                        <summary className="min-h-11 cursor-pointer py-2">
                          {t("tour.fiscalite.detail_technique")}
                        </summary>
                        <p className="font-mono text-[12px]" dir="ltr">
                          {p.detail}
                        </p>
                      </details>
                    ) : null}
                    {genre === "trou" && passe ? (
                      <>
                        <button
                          type="button"
                          className={`${SECONDAIRE} min-h-11`}
                          aria-expanded={ouverte === cle}
                          onClick={() => setOuverte(ouverte === cle ? null : cle)}
                        >
                          {t("tour.fiscalite.combler.ouvrir")}
                        </button>
                        {ouverte === cle ? (
                          <CombleUnTrou
                            plage={p}
                            onFait={() => {
                              setOuverte(null);
                              void qc.invalidateQueries({ queryKey: CLE_DU_RELEVE });
                              controler.mutate();
                            }}
                          />
                        ) : null}
                      </>
                    ) : genre === "trou" ? (
                      <p className={ALERTE}>{t("tour.fiscalite.combler.futur")}</p>
                    ) : (
                      <p className={ALERTE}>{t("tour.fiscalite.combler.chevauchement")}</p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {resultat.echeance ? (
            resultat.echeance.ok ? (
              <p className={`${TEXTE} text-signal-ok`} data-fiscalite-echeance="couverte">
                {t("tour.fiscalite.echeance.ok", { jour: jour(resultat.echeance.jour) })}
              </p>
            ) : (
              <p className={ALERTE} role="alert" data-fiscalite-echeance="non-couverte">
                {t("tour.fiscalite.echeance.ko", {
                  jour: jour(resultat.echeance.jour),
                  cause: resultat.echeance.refus ? t(resultat.echeance.refus as MessageKey) : "",
                })}
              </p>
            )
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------
// 4. Le journal des gestes
// ---------------------------------------------------------------------------------------------------------

export function LeJournalDeLaFiscalite() {
  const { t, locale } = useI18n();
  const releve = useReleve();
  const journal = releve.data?.journal ?? [];
  const ligne = (children: ReactNode) => <span className={`${TEXTE} block`}>{children}</span>;
  return (
    <div className={CARTE} data-fiscalite-journal>
      <h2 className={TITRE}>{t("tour.fiscalite.journal.titre")}</h2>
      {releve.isSuccess && journal.length === 0 ? (
        <p className={TEXTE} role="status">
          {t("tour.fiscalite.journal.aucun")}
        </p>
      ) : null}
      <ul className="divide-y divide-border">
        {journal.map((j, i) => (
          <li key={`${j.le}:${i}`} className="py-3" data-fiscalite-geste={j.geste}>
            <span className="block font-medium text-foreground">
              {t(`tour.fiscalite.geste.${j.geste}` as MessageKey)}
              {" · "}
              {j.par}
              {" · "}
              <span dir="ltr" className="font-mono text-[13px]">
                {dateLisible(j.le, true)}
              </span>
            </span>
            {j.geste === "controlee"
              ? ligne(
                  t("tour.fiscalite.journal.controle", {
                    du: ltr(dateLisible(String(j.payload["du"]))),
                    au: ltr(dateLisible(String(j.payload["au"]))),
                    n: Number(j.payload["plages"] ?? 0),
                  }),
                )
              : null}
            {j.source ? ligne(t("tour.fiscalite.journal.source", { source: j.source })) : null}
            {j.motif ? ligne(t("tour.fiscalite.journal.motif", { motif: j.motif })) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
