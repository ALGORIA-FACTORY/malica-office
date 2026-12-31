/**
 * Ce que l'assistant et le conseil cité partagent dans la tour : la consigne versionnée
 * et le réglage des modèles.
 *
 * La consigne vit en base (R10) : publier en crée une version nouvelle, datée et motivée ;
 * la précédente reste lisible. Le réglage sépare le modèle courant de celui des questions
 * difficiles ; chaque écran y ajoute ses champs propres. La base refuse un modèle sans tarif
 * en vigueur (R8) et toute valeur hors de ses bornes. Les libellés sont les clés que
 * l'écran nomme en entier : rien n'est écrit ici en dur, et chaque clé reste lisible
 * telle quelle dans le code (la recherche des clés que rien ne lit la trouve).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";

import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useI18n, type MessageKey } from "@/i18n";

import {
  ALERTE,
  BOUTON,
  CARTE,
  CHAMP,
  SECONDAIRE,
  TEXTE,
  TITRE,
  OU,
  dateLisible,
  useRetour,
} from "./commun";

/** Le préfixe des clés de messages d'un écran. */
type Prefixe = "tour.assistant" | "tour.conseilCite";

type Libelle =
  | "consigne"
  | "consigne.aide"
  | "consigne.enVigueur"
  | "consigne.borne"
  | "publier"
  | "reglage"
  | "reglage.aide"
  | "mois"
  | "modeleCourant"
  | "modeleDifficile"
  | "longueurDifficile"
  | "motsDifficiles"
  | "borne";

/** Les clés de messages d'un écran, chacune tenue d'être `${préfixe}.${libellé}`. */
export type Messages<P extends Prefixe> = { readonly [L in Libelle]: `${P}.${L}` };

/** Ce que la base rend d'un écran à consigne et à modèles. */
interface EtatDesModeles<R> {
  /** `partie` : pour une consigne faite de plusieurs textes, chacun versionné à part. */
  consignes: Array<{
    id: string;
    partie?: string;
    texte: string;
    motif: string;
    decide_le: string;
  }>;
  reglage: R | null;
  modeles: string[];
  mois: { appels: number; cout: number };
}

/** Ce que la base rend du réglage commun aux deux écrans. */
interface ReglageLu {
  modele_courant: string;
  modele_difficile: string;
  longueur_difficile: number;
  mots_difficiles: string[];
}

/** Le réglage commun, tel qu'il part vers la base. */
interface ReglageCommun {
  modeleCourant: string;
  modeleDifficile: string;
  longueurDifficile: number;
  motsDifficiles: string[];
}

type CleCommune = "modeleCourant" | "modeleDifficile" | "longueurDifficile" | "motsDifficiles";

/** Les champs du réglage, tels que l'écran les saisit (en texte). */
type Saisie<K extends string> = Record<CleCommune | K, string>;

export const ENTIER = /^\d{1,5}$/;

/** Ce qu'un écran partage avec ses deux cartes : ses clés, sa requête et sa lecture. */
interface Ecran<R> {
  messages: Messages<Prefixe>;
  cle: readonly string[];
  lire: () => Promise<EtatDesModeles<R> | null>;
}

/**
 * La consigne d'un écran — le prompt système, versionné en base (R10).
 *
 * Faite de plusieurs parties, elle s'ouvre par onglets, dans l'ordre que rend la base ; un texte
 * commencé dans un onglet y reste quand on en regarde un autre. Une version précédente se reprend
 * d'un geste : son texte revient dans le champ, et se publie comme une version nouvelle.
 */
export function LaConsigne<R>({
  messages,
  cle,
  lire,
  publier: envoyer,
  lignes,
  parties,
}: Ecran<R> & {
  publier: (texte: string, motif: string, partie: string) => Promise<unknown>;
  lignes: number;
  /** Le nom de chaque partie, à l'écran. */
  parties?: Readonly<Record<string, MessageKey>>;
}) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const { retour, setRetour, echec, classe, role } = useRetour();
  const etat = useQuery({ queryKey: cle, queryFn: lire });
  const toutes = etat.data?.consignes ?? [];
  const onglets = [...new Set(toutes.map((c) => c.partie ?? ""))];
  const [choisie, setChoisie] = useState<string | null>(null);
  const partie = choisie ?? onglets[0] ?? "";
  const versions = toutes.filter((c) => (c.partie ?? "") === partie);
  const enVigueur = versions[0] ?? null;
  /** Ce qui est écrit et pas encore publié, par partie. */
  const [brouillons, setBrouillons] = useState<Record<string, string>>({});
  const texte = brouillons[partie] ?? enVigueur?.texte ?? "";
  const setTexte = (nouveau: string) => setBrouillons((b) => ({ ...b, [partie]: nouveau }));
  const [motif, setMotif] = useState("");

  const publier = useMutation({
    mutationFn: () => envoyer(texte, motif, partie),
    onSuccess: async () => {
      setRetour(t("tour.fait"));
      setMotif("");
      await qc.invalidateQueries({ queryKey: cle });
      setBrouillons(({ [partie]: _publie, ...reste }) => reste);
    },
    onError: echec,
  });

  const assezLongue = texte.trim().length >= 200;

  return (
    <div className={CARTE}>
      <h2 className={TITRE}>{t(messages["consigne"])}</h2>
      <p className={TEXTE}>{t(messages["consigne.aide"])}</p>
      <LectureEnEchec lectures={[etat]} ou={`${OU}/consigne-et-modeles`} />
      {onglets.length > 1 ? (
        <div role="tablist" aria-label={t(messages["consigne"])} className="flex flex-wrap gap-1.5">
          {onglets.map((o) => {
            const nom = parties?.[o];
            return (
              <button
                key={o}
                type="button"
                role="tab"
                aria-selected={o === partie}
                className={`${SECONDAIRE} aria-selected:bg-foreground aria-selected:text-background`}
                onClick={() => {
                  setChoisie(o);
                  setMotif("");
                  setRetour(null);
                }}
              >
                {nom ? t(nom) : o}
              </button>
            );
          })}
        </div>
      ) : null}
      {enVigueur ? (
        <p className={TEXTE}>
          {t(messages["consigne.enVigueur"], {
            date: dateLisible(enVigueur.decide_le, true),
            versions: String(versions.length),
          })}
        </p>
      ) : null}
      <textarea
        value={texte}
        onChange={(e) => setTexte(e.target.value)}
        rows={lignes}
        aria-label={t(messages["consigne"])}
        dir="auto"
        className="w-full border border-border bg-background p-2 font-mono text-[12.5px] leading-[1.5]"
      />
      {etat.isSuccess && !assezLongue ? (
        <p className={ALERTE}>{t(messages["consigne.borne"])}</p>
      ) : null}
      <div className="flex flex-col gap-2">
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
            publier.isPending ||
            !etat.isSuccess ||
            motif.trim() === "" ||
            !assezLongue ||
            texte.trim() === enVigueur?.texte.trim()
          }
          onClick={() => publier.mutate()}
        >
          {t(messages["publier"])}
        </button>
      </div>
      {retour ? (
        <p className={classe} role={role}>
          {retour}
        </p>
      ) : null}
      {versions.length > 1 ? (
        <details>
          <summary className={`${TEXTE} cursor-pointer`}>{t("tour.consigne.precedentes")}</summary>
          <ul className="mt-2 divide-y divide-border">
            {versions.slice(1).map((v) => (
              <li key={v.id} className="flex items-center justify-between gap-3 py-2">
                <span className={`${TEXTE} min-w-0`}>
                  <bdi>{dateLisible(v.decide_le, true)}</bdi> · <span dir="auto">{v.motif}</span>
                </span>
                <button
                  type="button"
                  className={`${SECONDAIRE} shrink-0`}
                  onClick={() => setTexte(v.texte)}
                >
                  {t("tour.consigne.reprendre")}
                </button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

/** Ce qu'un écran reçoit pour dessiner ses champs propres. */
interface Outils<K extends string> {
  champ: (cle: K, libelle: string, mode: "numeric" | "decimal" | "text") => ReactNode;
  choix: (cle: K, libelle: string, valeurs: readonly string[]) => ReactNode;
}

/**
 * Le réglage des modèles d'un écran : le modèle courant, celui des questions difficiles et
 * la règle simple qui les sépare, puis les champs propres de l'écran.
 *
 * `saisir` doit être stable (déclaré hors du composant) : il relit le réglage à chaque
 * réponse de la base.
 */
export function LeReglageDesModeles<R extends ReglageLu, K extends string>({
  messages,
  cle,
  lire,
  saisir,
  valide: propresValides,
  regler: envoyer,
  propres,
}: Ecran<R> & {
  saisir: (r: R) => Record<K, string>;
  valide: (s: Saisie<K>) => boolean;
  regler: (commun: ReglageCommun, s: Saisie<K>, motif: string) => Promise<unknown>;
  propres: (outils: Outils<K>) => ReactNode;
}) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const { retour, setRetour, echec, classe, role } = useRetour();
  const etat = useQuery({ queryKey: cle, queryFn: lire });
  const [s, setS] = useState<Saisie<K> | null>(null);
  const [motif, setMotif] = useState("");

  useEffect(() => {
    const r = etat.data?.reglage;
    if (!r) return;
    setS({
      modeleCourant: r.modele_courant,
      modeleDifficile: r.modele_difficile,
      longueurDifficile: String(r.longueur_difficile),
      motsDifficiles: r.mots_difficiles.join(", "),
      ...saisir(r),
    });
  }, [etat.data?.reglage, saisir]);

  const regler = useMutation({
    mutationFn: (v: Saisie<K>) =>
      envoyer(
        {
          modeleCourant: v.modeleCourant,
          modeleDifficile: v.modeleDifficile,
          longueurDifficile: Number(v.longueurDifficile),
          motsDifficiles: v.motsDifficiles
            .split(",")
            .map((m) => m.trim())
            .filter(Boolean),
        },
        v,
        motif,
      ),
    onSuccess: async () => {
      setRetour(t("tour.fait"));
      setMotif("");
      await qc.invalidateQueries({ queryKey: cle });
    },
    onError: echec,
  });

  if (!s) {
    return (
      <div className={CARTE}>
        <h2 className={TITRE}>{t(messages["reglage"])}</h2>
        <LectureEnEchec lectures={[etat]} ou={`${OU}/consigne-et-modeles`} />
      </div>
    );
  }

  const valide = ENTIER.test(s.longueurDifficile.trim()) && propresValides(s);
  const modeles = etat.data?.modeles ?? [];
  const champ = (cle: CleCommune | K, libelle: string, mode: "numeric" | "decimal" | "text") => (
    <label className={TEXTE} key={cle}>
      {libelle}
      <input
        value={s[cle]}
        onChange={(e) => setS({ ...s, [cle]: e.target.value })}
        inputMode={mode}
        aria-label={libelle}
        className={`${CHAMP} mt-1 w-full`}
      />
    </label>
  );
  const choix = (cle: CleCommune | K, libelle: string, valeurs: readonly string[]) => (
    <label className={TEXTE} key={cle}>
      {libelle}
      <select
        value={s[cle]}
        onChange={(e) => setS({ ...s, [cle]: e.target.value })}
        aria-label={libelle}
        className={`${CHAMP} mt-1 w-full`}
      >
        {[...new Set([s[cle], ...valeurs])].map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div className={CARTE}>
      <h2 className={TITRE}>{t(messages["reglage"])}</h2>
      <p className={TEXTE}>{t(messages["reglage.aide"])}</p>
      <LectureEnEchec lectures={[etat]} ou={`${OU}/consigne-et-modeles`} />
      {etat.data?.mois ? (
        <p className={TEXTE}>
          {t(messages["mois"], {
            appels: String(etat.data.mois.appels),
            cout: String(etat.data.mois.cout),
          })}
        </p>
      ) : null}
      <div className="mt-2 flex flex-col gap-2">
        {choix("modeleCourant", t(messages["modeleCourant"]), modeles)}
        {choix("modeleDifficile", t(messages["modeleDifficile"]), modeles)}
        {champ("longueurDifficile", t(messages["longueurDifficile"]), "numeric")}
        {champ("motsDifficiles", t(messages["motsDifficiles"]), "text")}
        {propres({ champ, choix })}
        {!valide ? <p className={ALERTE}>{t(messages["borne"])}</p> : null}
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
          disabled={regler.isPending || motif.trim() === "" || !valide}
          onClick={() => regler.mutate(s)}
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
