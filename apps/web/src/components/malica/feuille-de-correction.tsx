/**
 * La feuille du crayon : corriger une composante de la facture lue.
 *
 * ================================================================= POURQUOI
 *
 * 10 novembre 2026, décision du dirigeant : un crayon à côté de chaque
 * composante de la facture, comme pour le nom du tiers et le type de la pièce.
 * La feuille monte du bas, montre LA ZONE DE LA PHOTO du champ au-dessus de la
 * saisie, puis — la correction inscrite — le message du JUGEMENT.
 *
 * Le retour se voit (8 décembre 2026) : le bouton qui enregistre passe en Azure
 * avec sa roue, se resserre en pastille cochée, le jugement s'écrit au-dessus,
 * puis la feuille se ferme seule et l'écran ramène la ligne touchée. Il n'y a
 * plus de « Valider ces montants » : il fermait la feuille, rien de plus.
 *
 * ================================================================ CE QU'ELLE NE FAIT PAS
 *
 *   — elle ne calcule rien : « la facture tombe juste » est la réponse du
 *     moteur déterministe (`JugementDUneCorrection`), jamais un calcul d'écran ;
 *   — elle ne lit pas un flottant : la saisie passe par `saisieDecimale` et
 *     `refusDeSaisie` du Socle, aux décimales de la devise du référentiel ;
 *   — elle ne bloque pas : une facture qui ne ferme pas se dit, et la personne
 *     continue.
 *
 * Le texte rappelle, une fois et simplement : on corrige ce que la machine a
 * mal lu, on ne change pas la facture.
 */
import { useRef, useState, type ReactNode } from "react";

import { BoutonDEnregistrement } from "@/components/malica/bouton-d-enregistrement";
import { FeuilleDuBas } from "@/components/malica/feuille-du-bas";
import { useSuperposition } from "@/hooks/use-superposition";
import { useI18n } from "@/i18n";
import { jourLocal } from "@/lib/lisible";
import { phraseDuRefus } from "@/lib/refus-de-saisie";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import type { ChoixDeRetenue, JugementDUneCorrection } from "@malica/socle/ports/repositories";
import { saisieDecimale } from "@malica/socle/saisie-decimale";

/**
 * Ce que la saisie est : un montant (les décimales de la devise du référentiel),
 * une quantité, un libellé, un code de TVA CHOISI dans la liste du référentiel
 * à la date de la pièce — jamais un taux saisi (R4) —, ou une retenue à la source
 * CHOISIE dans la liste du référentiel (un taux, ou « aucune retenue ») : le
 * montant s'en calcule côté serveur, la personne ne le saisit pas. Une date
 * (10 décembre 2026) s'ouvre sur la date lue : la garder, c'est « C'est juste ».
 */
export type GenreDeSaisie = "montant" | "quantite" | "texte" | "code" | "retenue" | "date";

/** Une date au format de la base, `AAAA-MM-JJ`. */
const JOUR_ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * La valeur que `onEnregistrer` rend pour « aucune retenue » : vide, qu'aucun code du
 * référentiel ne porte.
 */
export const AUCUNE_RETENUE = "";

/** Les décimales d'une quantité : la borne que la base pose (`precision_de_lecture`). */
const DECIMALES_DE_QUANTITE = 6;

/** Un code de TVA du référentiel, avec son libellé traduit. */
export interface ChoixDeTva {
  code: string;
  label: string;
  taux: string;
}

export function FeuilleDeCorrection({
  champ,
  genre = "montant",
  choix = [],
  retenues,
  lu,
  luCanonique = null,
  retenue = null,
  devise,
  decimales,
  zone,
  enCours,
  faitLe,
  erreur,
  jugement,
  montantsRetenus,
  champsAVerifier,
  onEnregistrer,
  onFermer,
  onTermine,
}: {
  /** Le nom du champ, dans la langue de la personne (« TVA », « Total »). */
  champ: string;
  genre?: GenreDeSaisie;
  /** Les codes de TVA parmi lesquels choisir (`genre = "code"`) ; vide tant qu'ils se chargent. */
  choix?: readonly ChoixDeTva[];
  /**
   * Les retenues à la source du référentiel à la date de la pièce (`genre = "retenue"`) ;
   * absent tant qu'elles se chargent, vide quand le référentiel n'en porte aucune.
   */
  retenues?: readonly ChoixDeRetenue[] | undefined;
  /** Ce que la lecture a lu, tel qu'on l'affiche ; `null` si rien n'a été lu. */
  lu: string | null;
  /**
   * Ce que la lecture a lu, sous la forme que la porte attend (« 237.500 », « TVA19 ») ; `null`
   * si rien n'a été lu. Le redire, c'est « C'est juste » (9 décembre 2026) : le champ vide, ou le
   * choix lu laissé tel quel, confirme la lecture au lieu de laisser le bouton éteint.
   */
  luCanonique?: string | null;
  /** Une date : celle que la pièce retient aujourd'hui (dite, sinon lue), où le champ s'ouvre. */
  retenue?: string | null;
  devise: string;
  /** Les décimales de la devise du référentiel (R4), pour un montant. */
  decimales: number;
  /** La zone de la photo (`ZoneDeLaPhoto`). */
  zone: ReactNode;
  enCours: boolean;
  /** L'instant de l'écriture réussie (`submittedAt`), 0 sinon : la coche du bouton. */
  faitLe: number;
  /** Le refus, dit dans la langue de la personne. */
  erreur: string | null;
  /** Le jugement rendu après l'enregistrement ; `null` tant que la personne saisit. */
  jugement: JugementDUneCorrection | null;
  /** Les montants que le moteur retient, déjà libellés, quand la facture ferme ; ✎ sur le corrigé. */
  montantsRetenus: Array<{ libelle: string; valeur: string; corrige?: boolean }>;
  /** Les champs à vérifier, déjà libellés, quand elle ne ferme pas. */
  champsAVerifier: string[];
  onEnregistrer: (canonique: string) => void;
  onFermer: () => void;
  /** La coche a fini : la feuille se ferme, l'écran montre la ligne corrigée. */
  onTermine: () => void;
}) {
  const { t, locale } = useI18n();
  const feuille = useRef<HTMLDivElement | null>(null);
  // Une date s'ouvre sur la date lue (le sélecteur n'a pas de « vide » commode sur un téléphone).
  const [saisie, setSaisie] = useState(genre === "date" ? (retenue ?? luCanonique ?? "") : "");
  useSuperposition(true, onFermer, feuille);

  const aUneListe = genre === "code" || genre === "retenue";
  // Une liste s'ouvre sur ce que la lecture a lu, coché : le laisser, c'est « C'est juste ».
  const [choisi, setChoisi] = useState<string | null>(aUneListe ? luCanonique : null);
  const bornes = genre === "quantite" ? DECIMALES_DE_QUANTITE : decimales;
  const decimal = genre === "montant" || genre === "quantite";
  /** La personne ne change rien à ce qui a été lu : le bouton confirme la lecture. */
  const confirme =
    luCanonique !== null &&
    jugement === null &&
    (aUneListe
      ? choisi === luCanonique
      : genre === "date"
        ? saisie === luCanonique
        : saisie.trim() === "");
  const canonique = confirme
    ? luCanonique
    : decimal
      ? saisieDecimale(saisie)
      : aUneListe
        ? choisi
        : genre === "date"
          ? JOUR_ISO.test(saisie)
            ? saisie
            : null
          : saisie.replace(/\s+/g, " ").trim() || null;
  const refus = decimal && !confirme ? phraseDuRefus(saisie, bornes) : null;
  /** Ce qui est parti : une confirmation se dit sans « votre correction ». */
  const [envoiConfirme, setEnvoiConfirme] = useState(false);
  const peutEnregistrer = !enCours && canonique !== null && refus === null;
  const pourcent = new Intl.NumberFormat(langueDesNombres(locale), {
    style: "percent",
    maximumFractionDigits: 3,
  });
  const montantDuSeuil = new Intl.NumberFormat(langueDesNombres(locale), {
    minimumFractionDigits: decimales,
    maximumFractionDigits: decimales,
  });
  /** Les choix de la liste : un code de TVA, ou « aucune retenue » puis chaque retenue du référentiel. */
  const options: Array<{ cle: string; contenu: ReactNode }> =
    genre === "code"
      ? choix.map((c) => ({
          cle: c.code,
          contenu: (
            <>
              <span className="num font-semibold">{c.code}</span>
              <span className="text-text-2"> · {c.label}</span>
            </>
          ),
        }))
      : genre === "retenue"
        ? [
            { cle: AUCUNE_RETENUE, contenu: t("pme.crayon.retenue.aucune") },
            ...(retenues ?? []).map((r) => ({
              cle: r.code,
              contenu: (
                <>
                  <span>{r.libelle}</span>
                  <span className="num font-semibold"> · {pourcent.format(Number(r.taux))}</span>
                  <span className="block text-[12px] font-normal text-text-2">
                    {t(`pme.crayon.retenue.famille.${r.famille}`)}
                    {r.seuil !== null
                      ? ` · ${t("pme.crayon.retenue.seuil", {
                          seuil: montantDuSeuil.format(Number(r.seuil)),
                          devise,
                        })}`
                      : ""}
                  </span>
                </>
              ),
            })),
          ]
        : [];

  return (
    <FeuilleDuBas
      titre={t("pme.crayon.titre", { champ })}
      onFermer={onFermer}
      feuilleRef={feuille}
      disposition="flex flex-col gap-3.5 overflow-y-auto"
    >
      {jugement === null ? (
        <>
          {zone}
          <p className="num text-[13px] text-text-2">
            {lu !== null ? t("pme.crayon.lu", { valeur: lu }) : t("pme.crayon.luRien")}
          </p>
        </>
      ) : null}
      <form
        className="grid gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (peutEnregistrer && canonique !== null && jugement === null) {
            setEnvoiConfirme(confirme);
            onEnregistrer(canonique);
          }
        }}
      >
        {aUneListe ? (
          <div
            role="radiogroup"
            aria-label={
              genre === "retenue" ? t("pme.crayon.champRetenue") : t("pme.crayon.champCode")
            }
            className="grid gap-1.5"
          >
            <p className="text-[12px] font-semibold text-text-2">
              {genre === "retenue" ? t("pme.crayon.champRetenue") : t("pme.crayon.champCode")}
            </p>
            {options.map((o) => (
              <button
                key={o.cle}
                type="button"
                role="radio"
                aria-checked={choisi === o.cle}
                disabled={enCours || jugement !== null}
                onClick={() => setChoisi(o.cle)}
                className={`flex min-h-[48px] items-center justify-between gap-3 rounded-xl border px-3 py-1.5 text-start text-[14px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-foreground ${
                  choisi === o.cle ? "border-2 border-foreground font-semibold" : "border-border"
                }`}
              >
                <span>{o.contenu}</span>
                <span aria-hidden>{choisi === o.cle ? "●" : "○"}</span>
              </button>
            ))}
            {genre === "code" && choix.length === 0 ? (
              <p className="text-[12.5px] text-text-2">{t("common.loading")}</p>
            ) : null}
            {genre === "retenue" && retenues === undefined ? (
              <p className="text-[12.5px] text-text-2">{t("common.loading")}</p>
            ) : null}
            {genre === "retenue" && retenues?.length === 0 ? (
              <p className="text-[12.5px] text-text-2">{t("pme.crayon.retenue.vide")}</p>
            ) : null}
          </div>
        ) : (
          <>
            <label htmlFor="valeur-corrigee" className="text-[12px] font-semibold text-text-2">
              {genre === "montant"
                ? t("pme.crayon.champ", { devise })
                : genre === "quantite"
                  ? t("pme.crayon.champQuantite")
                  : genre === "date"
                    ? t("pme.crayon.champDate")
                    : t("pme.crayon.champTexte")}
            </label>
            <input
              id="valeur-corrigee"
              type={genre === "date" ? "date" : "text"}
              // La base refuse une date à venir : le sélecteur ne la propose pas.
              max={genre === "date" ? jourLocal(new Date()) : undefined}
              inputMode={decimal ? "decimal" : "text"}
              dir={decimal || genre === "date" ? "ltr" : "auto"}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              maxLength={decimal || genre === "date" ? undefined : 200}
              autoFocus
              value={saisie}
              disabled={enCours || jugement !== null}
              onChange={(e) => setSaisie(e.target.value)}
              aria-invalid={refus !== null}
              aria-describedby="valeur-corrigee-aide"
              className={`min-h-[48px] rounded-xl border border-border bg-background px-3 text-[17px] font-semibold text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-foreground ${decimal || genre === "date" ? "num" : ""}`}
            />
          </>
        )}
        {/* Moins de texte à l'écran (planches du 9 décembre 2026) : l'aide reste lue par le lecteur d'écran. */}
        <p id="valeur-corrigee-aide" className="sr-only">
          {genre === "retenue" ? t("pme.crayon.aideRetenue") : t("pme.crayon.aide")}
        </p>
        {refus !== null ? (
          <p
            role="alert"
            className="border-s-4 border-signal-stop ps-2 text-[12.5px] leading-[1.45]"
          >
            {t(refus, { max: bornes })}
          </p>
        ) : null}
        {erreur ? (
          <p
            role="alert"
            className="border-s-4 border-signal-stop ps-2 text-[12.5px] leading-[1.45]"
          >
            {erreur}
          </p>
        ) : null}
        {jugement !== null ? (
          jugement.ferme ? (
            <div className="grid gap-3" role="status" data-testid="correction-ferme">
              {/* Le texte est à l'encre (contraste AAA) ; la couleur du sens est la barre. */}
              <p className="border-s-4 border-signal-ok ps-3 text-[16px] font-semibold leading-[1.35]">
                <span aria-hidden className="text-signal-ok">
                  ✓{" "}
                </span>
                {envoiConfirme ? t("pme.crayon.fermeConfirme") : t("pme.crayon.ferme")}
              </p>
              <div className="border border-border bg-card p-3">
                <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-text-2">
                  {t("pme.crayon.retenus")}
                </p>
                {montantsRetenus.map((m) => (
                  <div key={m.libelle} className="flex items-baseline justify-between gap-3 py-0.5">
                    <span className="text-[13.5px]">
                      {m.corrige ? <span aria-hidden>✎ </span> : null}
                      {m.libelle}
                    </span>
                    <span className="num whitespace-nowrap text-[13.5px] font-semibold">
                      {m.valeur} {devise}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="grid gap-2" role="status" data-testid="correction-ne-ferme-pas">
              <p className="border-s-4 border-signal-ok ps-3 text-[16px] font-semibold leading-[1.35]">
                {envoiConfirme
                  ? t("pme.crayon.valeurRetenue.confirmee")
                  : t("pme.crayon.valeurRetenue")}
              </p>
              <p className="text-[13px] leading-[1.45] text-text-2">
                {champsAVerifier.length > 0
                  ? `${t("pme.crayon.aVerifier", {
                      champs: new Intl.ListFormat(locale, {
                        style: "long",
                        type: "conjunction",
                      }).format(champsAVerifier),
                    })} `
                  : ""}
                {t("pme.crayon.sansBloquer")}
              </p>
            </div>
          )
        ) : null}
        <BoutonDEnregistrement
          libelle={confirme ? t("pme.crayon.cestJuste") : t("pme.crayon.enregistrer")}
          libelleEnCours={t("pme.enregistrement.enCours")}
          fait={
            genre === "date"
              ? t(envoiConfirme ? "pme.crayon.date.confirmee" : "pme.crayon.date.corrigee")
              : jugement?.ferme === false
                ? t(
                    envoiConfirme
                      ? "pme.crayon.valeurRetenue.confirmee"
                      : "pme.crayon.valeurRetenue",
                  )
                : t(envoiConfirme ? "pme.crayon.fermeConfirme" : "pme.crayon.ferme")
          }
          enCours={enCours}
          faitLe={faitLe}
          incomplet={!peutEnregistrer && faitLe === 0}
          classe="min-h-[48px] w-full rounded-full bg-foreground px-4 text-[14.5px] font-semibold text-background disabled:opacity-40"
          auRepos={onTermine}
        />
        {jugement === null ? (
          <button
            type="button"
            onClick={onFermer}
            disabled={enCours}
            className="min-h-[44px] text-[13.5px] font-semibold"
          >
            {t("common.cancel")}
          </button>
        ) : null}
      </form>
    </FeuilleDuBas>
  );
}
