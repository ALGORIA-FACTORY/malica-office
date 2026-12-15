/**
 * Les formats d'import du logiciel du cabinet (13 décembre 2026) — une fenêtre de côté,
 * ouverte depuis les lots d'écritures.
 *
 * L'équipe recopie le modèle d'import de son propre Sage, Odoo ou autre logiciel : le nom du
 * format, le séparateur, la décimale, le format des dates, l'en-tête, puis les colonnes dans
 * l'ordre du fichier, chacune avec son en-tête et le champ qu'elle porte. Rien n'est
 * pré-rempli ni supposé : un format neuf part sans colonne, sans séparateur choisi. La base
 * valide (portes `format_d_import_enregistrer` / `_archiver`) ; l'écran ne fait que guider.
 */
import { dateSelon, FORMATS_DE_DATE } from "@malica/socle/date-d-import";
import type { ChampDImport, ColonneDImport, FormatDImport } from "@malica/socle/ports/repositories";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import { useState, type ReactNode } from "react";

import { CHAMP, ETIQUETTE } from "@/components/malica/dessin-de-fenetre";
import { FenetreLaterale } from "@/components/malica/fenetre-laterale";
import { EmptyState } from "@/components/malica/office-ui";
import { useI18n, type MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { office } from "@/verticals/malica-office/composition";

const OU = "components/malica/formats-d-import";
const EXEMPLE_DE_DATE = "2026-12-31";

const LOGICIELS: ReadonlyArray<{ code: FormatDImport["logiciel"]; mot: MessageKey }> = [
  { code: "sage", mot: "cab.formats.logiciel.sage" },
  { code: "odoo", mot: "cab.formats.logiciel.odoo" },
  { code: "autre", mot: "cab.formats.logiciel.autre" },
];
const SEPARATEURS: ReadonlyArray<{ code: FormatDImport["separateur"]; mot: MessageKey }> = [
  { code: ";", mot: "cab.formats.separateur.point_virgule" },
  { code: ",", mot: "cab.formats.separateur.virgule" },
  { code: "|", mot: "cab.formats.separateur.barre" },
  { code: "tab", mot: "cab.formats.separateur.tab" },
];
const DECIMALES: ReadonlyArray<{ code: FormatDImport["decimale"]; mot: MessageKey }> = [
  { code: ".", mot: "cab.formats.decimale.point" },
  { code: ",", mot: "cab.formats.decimale.virgule" },
];

/** Un format en cours de saisie : les choix fermés restent vides tant qu'on ne les a pas faits. */
interface Brouillon {
  id: string | null;
  libelle: string;
  logiciel: FormatDImport["logiciel"] | "";
  separateur: FormatDImport["separateur"] | "";
  decimale: FormatDImport["decimale"] | "";
  formatDate: FormatDImport["formatDate"] | "";
  entete: boolean;
  ecritureUneFois: boolean;
  colonnes: ColonneDImport[];
  /** Vide : le format ne décrit pas de contacts. */
  colonnesDesContacts: ColonneDImport[];
}

const VIERGE: Brouillon = {
  id: null,
  libelle: "",
  logiciel: "",
  separateur: "",
  decimale: "",
  formatDate: "",
  entete: false,
  ecritureUneFois: false,
  colonnes: [],
  colonnesDesContacts: [],
};

/** Le brouillon, s'il est complet, tel que la porte le reçoit ; sinon `null`. */
function complet(b: Brouillon): (Omit<FormatDImport, "id"> & { id: string | null }) | null {
  const { logiciel, separateur, decimale, formatDate } = b;
  if (!b.libelle.trim() || !logiciel || !separateur || !decimale || !formatDate) return null;
  if (b.colonnes.length === 0) return null;
  const toutes = [...b.colonnes, ...b.colonnesDesContacts];
  if (toutes.some((c) => !c.champ)) return null;
  if (b.entete && toutes.some((c) => !c.entete.trim())) return null;
  return {
    ...b,
    logiciel,
    separateur,
    decimale,
    formatDate,
    colonnesDesContacts: b.colonnesDesContacts.length > 0 ? b.colonnesDesContacts : null,
  };
}

export function FormatsDImport({
  cabinetId,
  onFermer,
}: {
  cabinetId: string;
  onFermer: () => void;
}) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const [brouillon, setBrouillon] = useState<Brouillon | null>(null);
  const [aArchiver, setAArchiver] = useState<string | null>(null);
  const [dit, setDit] = useState<string | null>(null);

  const cle = ["cab-formats-d-import", cabinetId] as const;
  const formats = useQuery({
    queryKey: cle,
    queryFn: () => office().exports.formatsDImport(cabinetId),
  });
  const champs = useQuery({
    queryKey: ["champs-d-import", locale],
    queryFn: () => office().exports.champsDImport(locale),
    staleTime: Infinity,
  });

  const enregistrer = useMutation({
    mutationFn: (f: Omit<FormatDImport, "id"> & { id: string | null }) =>
      office().exports.enregistrerFormatDImport(cabinetId, f),
    onSuccess: (_id, f) => {
      setBrouillon(null);
      setDit(t("cab.formats.enregistre", { libelle: f.libelle.trim() }));
      void qc.invalidateQueries({ queryKey: cle });
    },
  });
  const archiver = useMutation({
    mutationFn: (f: FormatDImport) => office().exports.archiverFormatDImport(f.id),
    onSuccess: (_r, f) => {
      setAArchiver(null);
      setDit(t("cab.formats.archive", { libelle: f.libelle }));
      void qc.invalidateQueries({ queryKey: cle });
    },
  });

  const pret = brouillon ? complet(brouillon) : null;
  const poser = (p: Partial<Brouillon>) => setBrouillon((b) => (b ? { ...b, ...p } : b));

  return (
    <FenetreLaterale
      titre={t("cab.formats.titre")}
      lede={t("cab.formats.lede")}
      large
      onFermer={onFermer}
    >
      {dit ? (
        <p role="status" className="text-[12px] text-signal-ok">
          {dit}
        </p>
      ) : null}

      {brouillon === null ? (
        <>
          {formats.isPending ? (
            <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
          ) : formats.isError ? (
            <p role="alert" className="text-[12.5px] text-signal-stop">
              {texteDeLErreur(formats.error, OU, t("common.error"))}
            </p>
          ) : (formats.data ?? []).length === 0 ? (
            <EmptyState>{t("cab.formats.vide")}</EmptyState>
          ) : (
            <ul className="divide-y divide-border border border-border">
              {(formats.data ?? []).map((f) => (
                <li key={f.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px] font-medium">{f.libelle}</span>
                    <span className="num block text-[10.5px] text-muted-foreground">
                      {[
                        t(LOGICIELS.find((l) => l.code === f.logiciel)!.mot),
                        t(SEPARATEURS.find((s) => s.code === f.separateur)!.mot),
                        dateSelon(EXEMPLE_DE_DATE, f.formatDate),
                        t("cab.formats.nbColonnes", { count: f.colonnes.length }),
                        ...(f.colonnesDesContacts ? [t("cab.formats.avecContacts")] : []),
                      ].join(" · ")}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setDit(null);
                      setBrouillon({ ...f, colonnesDesContacts: f.colonnesDesContacts ?? [] });
                    }}
                    className="border border-border px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] hover:border-foreground"
                  >
                    {t("cab.formats.modifier")}
                  </button>
                  <button
                    type="button"
                    disabled={archiver.isPending}
                    onClick={() => (aArchiver === f.id ? archiver.mutate(f) : setAArchiver(f.id))}
                    className="border border-border px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] hover:border-foreground disabled:opacity-40"
                  >
                    {aArchiver === f.id
                      ? t("cab.formats.archiver.confirmer")
                      : t("cab.formats.archiver")}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {archiver.isError ? (
            <p role="alert" className="text-[12.5px] text-signal-stop">
              {texteDeLErreur(archiver.error, OU, t("common.error"))}
            </p>
          ) : null}
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => {
                setDit(null);
                setBrouillon({ ...VIERGE });
              }}
              className="border border-foreground bg-foreground px-4 py-2 text-[12px] font-semibold text-background"
            >
              {t("cab.formats.nouveau")}
            </button>
          </div>
        </>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (pret) enregistrer.mutate(pret);
          }}
        >
          <label className="block">
            <span className={ETIQUETTE}>{t("cab.formats.libelle")}</span>
            <input
              value={brouillon.libelle}
              maxLength={80}
              onChange={(e) => poser({ libelle: e.target.value })}
              className={CHAMP}
            />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <Choix
              etiquette={t("cab.formats.logiciel")}
              valeur={brouillon.logiciel}
              options={LOGICIELS.map((o) => ({ code: o.code, texte: t(o.mot) }))}
              onChoix={(v) => poser({ logiciel: v as Brouillon["logiciel"] })}
            />
            <Choix
              etiquette={t("cab.formats.separateur")}
              valeur={brouillon.separateur}
              options={SEPARATEURS.map((o) => ({ code: o.code, texte: t(o.mot) }))}
              onChoix={(v) => poser({ separateur: v as Brouillon["separateur"] })}
            />
            <Choix
              etiquette={t("cab.formats.decimale")}
              valeur={brouillon.decimale}
              options={DECIMALES.map((o) => ({ code: o.code, texte: t(o.mot) }))}
              onChoix={(v) => poser({ decimale: v as Brouillon["decimale"] })}
            />
            <Choix
              etiquette={t("cab.formats.formatDate")}
              valeur={brouillon.formatDate}
              options={FORMATS_DE_DATE.map((f) => ({
                code: f,
                texte: dateSelon(EXEMPLE_DE_DATE, f),
              }))}
              onChoix={(v) => poser({ formatDate: v as Brouillon["formatDate"] })}
            />
          </div>
          <label className="flex items-start gap-2 text-[12.5px]">
            <input
              type="checkbox"
              checked={brouillon.entete}
              onChange={(e) => poser({ entete: e.target.checked })}
              className="mt-0.5"
            />
            {t("cab.formats.entete")}
          </label>
          <label className="flex items-start gap-2 text-[12.5px]">
            <input
              type="checkbox"
              checked={brouillon.ecritureUneFois}
              onChange={(e) => poser({ ecritureUneFois: e.target.checked })}
              className="mt-0.5"
            />
            {t("cab.formats.ecritureUneFois")}
          </label>

          <ListeDeColonnes
            legende={t("cab.formats.colonnes")}
            ajouter={t("cab.formats.colonne.ajouter")}
            colonnes={brouillon.colonnes}
            champs={champs.data ?? []}
            onChange={(colonnes) => poser({ colonnes })}
          />
          <ListeDeColonnes
            legende={t("cab.formats.contacts")}
            aide={t("cab.formats.contacts.aide")}
            ajouter={t("cab.formats.contacts.ajouter")}
            colonnes={brouillon.colonnesDesContacts}
            champs={(champs.data ?? []).filter((x) => x.contacts)}
            onChange={(colonnesDesContacts) => poser({ colonnesDesContacts })}
          />

          {enregistrer.isError ? (
            <p role="alert" className="text-[12.5px] text-signal-stop">
              {texteDeLErreur(enregistrer.error, OU, t("common.error"))}
            </p>
          ) : null}
          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={() => {
                enregistrer.reset();
                setBrouillon(null);
              }}
              className="border border-border px-4 py-2 text-[12px]"
            >
              {t("common.cancel")}
            </button>
            <button
              type="submit"
              disabled={!pret || enregistrer.isPending}
              className="border border-foreground bg-foreground px-4 py-2 text-[12px] font-semibold text-background disabled:opacity-40"
            >
              {t("cab.formats.enregistrer")}
            </button>
          </div>
        </form>
      )}
    </FenetreLaterale>
  );
}

/** Les colonnes d'un fichier, dans son ordre : un en-tête et un champ chacune. */
function ListeDeColonnes({
  legende,
  aide,
  ajouter,
  colonnes,
  champs,
  onChange,
}: {
  legende: string;
  aide?: string;
  ajouter: string;
  colonnes: ColonneDImport[];
  champs: ReadonlyArray<ChampDImport>;
  onChange: (colonnes: ColonneDImport[]) => void;
}) {
  const { t } = useI18n();
  const colonne = (i: number, p: Partial<ColonneDImport>) =>
    onChange(colonnes.map((c, n) => (n === i ? { ...c, ...p } : c)));
  const deplacer = (i: number, vers: number) => {
    const c = [...colonnes];
    [c[i], c[vers]] = [c[vers]!, c[i]!];
    onChange(c);
  };
  return (
    <fieldset className="space-y-2">
      <legend className={ETIQUETTE}>{legende}</legend>
      {aide ? <p className="text-[11.5px] text-muted-foreground">{aide}</p> : null}
      <ol className="space-y-2">
        {colonnes.map((c, i) => {
          const n = i + 1;
          return (
            <li key={i} className="flex flex-wrap items-center gap-2">
              <span className="num w-6 text-end text-[11px] text-muted-foreground">{n}</span>
              <input
                value={c.entete}
                maxLength={80}
                onChange={(e) => colonne(i, { entete: e.target.value })}
                aria-label={`${legende} · ${t("cab.formats.colonne.entete", { n })}`}
                className="min-w-0 flex-1 border border-border bg-background px-2 py-1.5 text-[12.5px]"
              />
              <select
                value={c.champ}
                onChange={(e) => colonne(i, { champ: e.target.value })}
                aria-label={`${legende} · ${t("cab.formats.colonne.champ", { n })}`}
                className="min-w-0 flex-1 border border-border bg-background px-2 py-1.5 text-[12.5px]"
              >
                <option value="">{t("cab.formats.choisir")}</option>
                {champs.map((x) => (
                  <option key={x.code} value={x.code}>
                    {x.libelle}
                  </option>
                ))}
              </select>
              <BoutonIcone
                etiquette={t("cab.formats.colonne.monter", { n })}
                disabled={i === 0}
                onClick={() => deplacer(i, i - 1)}
              >
                <ArrowUp className="h-3.5 w-3.5" aria-hidden />
              </BoutonIcone>
              <BoutonIcone
                etiquette={t("cab.formats.colonne.descendre", { n })}
                disabled={i === colonnes.length - 1}
                onClick={() => deplacer(i, i + 1)}
              >
                <ArrowDown className="h-3.5 w-3.5" aria-hidden />
              </BoutonIcone>
              <BoutonIcone
                etiquette={t("cab.formats.colonne.retirer", { n })}
                onClick={() => onChange(colonnes.filter((_c, x) => x !== i))}
              >
                <X className="h-3.5 w-3.5" aria-hidden />
              </BoutonIcone>
            </li>
          );
        })}
      </ol>
      <button
        type="button"
        onClick={() => onChange([...colonnes, { entete: "", champ: "" }])}
        className="border border-dashed border-border px-3 py-1.5 text-[12px] hover:border-foreground"
      >
        {ajouter}
      </button>
    </fieldset>
  );
}

function Choix({
  etiquette,
  valeur,
  options,
  onChoix,
}: {
  etiquette: string;
  valeur: string;
  options: ReadonlyArray<{ code: string; texte: string }>;
  onChoix: (v: string) => void;
}) {
  const { t } = useI18n();
  return (
    <label className="block">
      <span className={ETIQUETTE}>{etiquette}</span>
      <select value={valeur} onChange={(e) => onChoix(e.target.value)} className={CHAMP}>
        <option value="" disabled>
          {t("cab.formats.choisir")}
        </option>
        {options.map((o) => (
          <option key={o.code} value={o.code}>
            {o.texte}
          </option>
        ))}
      </select>
    </label>
  );
}

function BoutonIcone({
  etiquette,
  disabled = false,
  onClick,
  children,
}: {
  etiquette: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={etiquette}
      disabled={disabled}
      onClick={onClick}
      className="flex h-8 w-8 items-center justify-center border border-border hover:border-foreground disabled:opacity-30"
    >
      {children}
    </button>
  );
}
