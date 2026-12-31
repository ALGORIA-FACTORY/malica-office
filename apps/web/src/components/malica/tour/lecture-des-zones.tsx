import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import type { FournisseurIa, MaillonDesZones } from "@malica/socle/ports/repositories";

import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useI18n, type MessageKey } from "@/i18n";
import { office } from "@/verticals/malica-office/composition";

import { BOUTON, CARTE, CHAMP, TEXTE, TITRE, OU, ltr, useRetour } from "./commun";
import { MaillonReglable } from "./maillon-reglable";

/**
 * La lecture des zones par l'IA (décision du dirigeant, 10 décembre 2026 : « quel que soit le
 * modèle, géré par la tour, plug and play »).
 *
 * Quand le moteur ne lit pas une case, un modèle lit sa découpe et le moteur vérifie. La tour
 * voit et règle ici la chaîne des zones (rang 1 le principal, rang 2 le repli : fournisseur,
 * modèle, période et plafond), à part de la désignation et de l'assistant, et elle branche un
 * fournisseur sans code : protocole, adresse, accès, délai. Jamais une clé : le nom de la
 * variable du serveur qui la porte. La base refuse un modèle sans tarif, deux fois le même
 * fournisseur, une clé qui n'est pas une clé d'IA, un jeton Google hors de Google ; l'écran
 * relaie le refus.
 */
const PROTOCOLES: ReadonlyArray<FournisseurIa["protocole"]> = ["anthropic", "openai", "gemini"];
const LIBELLE_DU_PROTOCOLE: Readonly<Record<FournisseurIa["protocole"], MessageKey>> = {
  anthropic: "tour.zones.protocole.anthropic",
  openai: "tour.zones.protocole.openai",
  gemini: "tour.zones.protocole.gemini",
};
const LIBELLE_DE_L_ACCES: Readonly<Record<FournisseurIa["acces"], MessageKey>> = {
  cle: "tour.zones.acces.cle",
  gcp: "tour.zones.acces.gcp",
};
const CLE_DE_LA_TOUR = ["tour-zones"];

export function LaLectureDesZones() {
  const { t, locale } = useI18n();
  const etat = useQuery({ queryKey: CLE_DE_LA_TOUR, queryFn: () => office().tour.zones() });
  const quand = (iso: string) =>
    new Intl.DateTimeFormat(langueDesNombres(locale), {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));

  return (
    <div className={CARTE} data-lecture-des-zones>
      <h2 className={TITRE}>{t("tour.zones")}</h2>
      <p className={TEXTE}>{t("tour.zones.aide")}</p>
      <LectureEnEchec lectures={[etat]} ou={`${OU}/lecture-des-zones`} />
      {(etat.data?.maillons ?? []).map((m) => (
        <UnMaillon key={m.rang} maillon={m} modeles={etat.data?.modeles ?? []} />
      ))}
      <h3 className="pt-2 text-[13px] font-semibold">{t("tour.zones.fournisseurs")}</h3>
      <ul className="space-y-1">
        {(etat.data?.fournisseurs ?? []).map((f) => (
          <li key={f.fournisseur} className={TEXTE} data-fournisseur={f.fournisseur}>
            {t("tour.zones.fournisseur.ligne", {
              fournisseur: f.fournisseur,
              protocole: t(LIBELLE_DU_PROTOCOLE[f.protocole]),
              acces:
                f.acces === "cle" && f.cle_env
                  ? `${t(LIBELLE_DE_L_ACCES.cle)} ${ltr(f.cle_env)}`
                  : t(LIBELLE_DE_L_ACCES[f.acces]),
              delai: String(f.delai_ms / 1000),
            })}
            <br />
            <span dir="ltr" className="break-all">
              {f.url}
            </span>
          </li>
        ))}
      </ul>
      {/* Un code connu se préremplit : sans la liste lue, on écraserait un réglage sans le voir. */}
      {etat.data ? <BrancherUnFournisseur fournisseurs={etat.data.fournisseurs} /> : null}
      <h3 className="pt-2 text-[13px] font-semibold">{t("tour.zones.pannes")}</h3>
      {etat.data && etat.data.pannes.length === 0 ? (
        <p className={TEXTE}>{t("tour.zones.aucunePanne")}</p>
      ) : (
        <ul className="space-y-1">
          {(etat.data?.pannes ?? []).map((p, i) => (
            <li key={`${p.le}-${i}`} className={TEXTE}>
              {quand(p.le)} — {p.modele} : <span dir="ltr">{p.erreur}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function UnMaillon({
  maillon,
  modeles,
}: {
  maillon: MaillonDesZones;
  modeles: ReadonlyArray<{ fournisseur: string; modele: string }>;
}) {
  return (
    <MaillonReglable
      maillon={{ ...maillon, nom: `${maillon.fournisseur} · ${maillon.modele}` }}
      choixInitial={`${maillon.fournisseur}|${maillon.modele}`}
      choix={modeles.map((m) => ({
        valeur: `${m.fournisseur}|${m.modele}`,
        libelle: `${m.fournisseur} — ${m.modele}`,
      }))}
      libelleDuChoix="tour.zones.modele"
      cleDeRequete={CLE_DE_LA_TOUR}
      regler={(choix, periode, plafond, motif) => {
        const [fournisseur = "", modele = ""] = choix.split("|");
        return office().tour.reglerZones(
          maillon.rang,
          fournisseur,
          modele,
          periode,
          plafond,
          motif,
        );
      }}
    />
  );
}

/** Brancher un fournisseur nouveau, ou régler celui qu'on choisit : prérempli de son réglage. */
function BrancherUnFournisseur({ fournisseurs }: { fournisseurs: readonly FournisseurIa[] }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const { retour, setRetour, echec, classe, role } = useRetour();
  const [code, setCode] = useState("");
  const [protocole, setProtocole] = useState<FournisseurIa["protocole"]>("openai");
  const [url, setUrl] = useState("");
  const [acces, setAcces] = useState<FournisseurIa["acces"]>("cle");
  const [cleEnv, setCleEnv] = useState("");
  const [delai, setDelai] = useState("90");
  const [motif, setMotif] = useState("");

  // Un code connu préremplit son réglage en vigueur : on règle, on ne retape pas.
  useEffect(() => {
    const f = fournisseurs.find((x) => x.fournisseur === code.trim());
    if (!f) return;
    setProtocole(f.protocole);
    setUrl(f.url);
    setAcces(f.acces);
    setCleEnv(f.cle_env ?? "");
    setDelai(String(f.delai_ms / 1000));
  }, [code, fournisseurs]);

  const delaiValide = /^\d{1,3}$/.test(delai.trim());
  const brancher = useMutation({
    mutationFn: () =>
      office().tour.reglerFournisseurIa(
        code.trim(),
        protocole,
        url.trim(),
        acces,
        acces === "cle" ? cleEnv.trim() : null,
        Number(delai.trim()) * 1000,
        motif,
      ),
    onSuccess: async () => {
      setRetour(t("tour.fait"));
      setMotif("");
      await qc.invalidateQueries({ queryKey: CLE_DE_LA_TOUR });
    },
    onError: echec,
  });

  return (
    <div className="space-y-2 border-t border-border pt-3" data-brancher-un-fournisseur>
      <p className="text-[13px] font-semibold">{t("tour.zones.brancher")}</p>
      <div className="flex flex-col gap-2">
        <label className={TEXTE}>
          {t("tour.zones.code")}
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            list="fournisseurs-ia"
            dir="ltr"
            aria-label={t("tour.zones.code")}
            className={`${CHAMP} mt-1 w-full`}
          />
          <datalist id="fournisseurs-ia">
            {fournisseurs.map((f) => (
              <option key={f.fournisseur} value={f.fournisseur} />
            ))}
          </datalist>
        </label>
        <label className={TEXTE}>
          {t("tour.zones.protocole")}
          <select
            value={protocole}
            onChange={(e) => setProtocole(PROTOCOLES.find((p) => p === e.target.value) ?? "openai")}
            aria-label={t("tour.zones.protocole")}
            className={`${CHAMP} mt-1 w-full`}
          >
            {PROTOCOLES.map((p) => (
              <option key={p} value={p}>
                {t(LIBELLE_DU_PROTOCOLE[p])}
              </option>
            ))}
          </select>
        </label>
        <label className={TEXTE}>
          {t("tour.zones.url")}
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            dir="ltr"
            inputMode="url"
            aria-label={t("tour.zones.url")}
            className={`${CHAMP} mt-1 w-full`}
          />
        </label>
        <p className={TEXTE}>{t("tour.zones.url.aide")}</p>
        <label className={TEXTE}>
          {t("tour.zones.acces")}
          <select
            value={acces}
            onChange={(e) => setAcces(e.target.value === "gcp" ? "gcp" : "cle")}
            aria-label={t("tour.zones.acces")}
            className={`${CHAMP} mt-1 w-full`}
          >
            <option value="cle">{t(LIBELLE_DE_L_ACCES.cle)}</option>
            <option value="gcp">{t(LIBELLE_DE_L_ACCES.gcp)}</option>
          </select>
        </label>
        {acces === "cle" ? (
          <label className={TEXTE}>
            {t("tour.zones.cleEnv")}
            <input
              value={cleEnv}
              onChange={(e) => setCleEnv(e.target.value)}
              dir="ltr"
              autoComplete="off"
              aria-label={t("tour.zones.cleEnv")}
              className={`${CHAMP} mt-1 w-full`}
            />
          </label>
        ) : null}
        <label className={TEXTE}>
          {t("tour.zones.delai")}
          <input
            value={delai}
            onChange={(e) => setDelai(e.target.value)}
            inputMode="numeric"
            aria-label={t("tour.zones.delai")}
            className={`${CHAMP} mt-1 w-full`}
          />
        </label>
        <input
          value={motif}
          onChange={(e) => setMotif(e.target.value)}
          placeholder={t("common.motif")}
          aria-label={t("common.motif")}
          className={CHAMP}
        />
        <button
          type="button"
          className={BOUTON}
          disabled={
            brancher.isPending ||
            motif.trim() === "" ||
            code.trim() === "" ||
            url.trim() === "" ||
            !delaiValide
          }
          onClick={() => brancher.mutate()}
        >
          {t("tour.enregistrer")}
        </button>
      </div>
      {retour ? (
        <p className={classe} role={role}>
          {retour}
        </p>
      ) : null}
    </div>
  );
}
