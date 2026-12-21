/**
 * Le téléphone de la société, avec l'indicatif de son pays (décision du dirigeant,
 * 21 décembre 2026) : l'arrivée (« Votre société ») et « Ajouter une société ».
 *
 * Les pays, leur indicatif, leur découpage d'affichage et leur exemple viennent du référentiel
 * (`ref.indicatifs_telephoniques`) ; aucun n'est écrit ici. La règle du numéro aussi : le champ
 * demande à la base ce qu'elle pense de la saisie (`telephone_examiner`, la même fonction que la
 * porte qui écrit) et dit l'état qu'elle rend — numéro au format international, ou raison du refus.
 * Le champ ne fait que présenter : regrouper les chiffres, reconnaître un numéro collé au format
 * international pour choisir le pays de son indicatif.
 *
 * Le pays proposé d'abord est celui de la juridiction, s'il est au référentiel. Sinon, rien n'est
 * choisi d'office : la personne choisit.
 */
import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import type { IndicatifTelephonique, TelephoneExamine } from "@malica/socle/ports/repositories";

import { useI18n } from "@/i18n";
import { nomDuPays } from "@/lib/nom-du-pays";
import { chiffresRegroupes, paysDeLIndicatif } from "@/lib/telephone-saisi";
import { office } from "@/verticals/malica-office/composition";

import "@/styles-champ-du-telephone.css";

export interface SaisieDuTelephone {
  readonly pays: string;
  readonly saisie: string;
}

const DRAPEAUX = import.meta.glob<string>("../../assets/drapeaux/*.svg", {
  eager: true,
  query: "?url",
  import: "default",
});

function drapeau(pays: string): string | undefined {
  return DRAPEAUX[`../../assets/drapeaux/${pays}.svg`];
}

const sansAccent = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function ChampDuTelephone({
  juridiction,
  value,
  onChange,
  onExamen,
  montrerErreur,
  variante = "arrivee",
}: {
  /** La juridiction de la société : son pays est proposé d'abord. */
  readonly juridiction: string;
  readonly value: SaisieDuTelephone;
  readonly onChange: (valeur: SaisieDuTelephone) => void;
  /** Ce que la base dit de la saisie en cours ; `null` tant qu'elle n'a pas répondu. */
  readonly onExamen?: (examen: TelephoneExamine | null) => void;
  /** Dire l'erreur même sans que le champ ait été quitté (après « Continuer »). */
  readonly montrerErreur: boolean;
  readonly variante?: "arrivee" | "ecran";
}) {
  const { t, locale } = useI18n();
  const id = useId();
  const aideId = `${id}-aide`;
  const listeId = `${id}-liste`;
  const racine = useRef<HTMLDivElement>(null);
  const recherche = useRef<HTMLInputElement>(null);
  const [ouvert, setOuvert] = useState(false);
  const [filtre, setFiltre] = useState("");
  const [quitte, setQuitte] = useState(false);

  const indicatifs = useQuery({
    queryKey: ["indicatifs-telephoniques"],
    queryFn: () => office().referential.indicatifsTelephoniques(),
    staleTime: Infinity,
  });
  const liste = useMemo(() => indicatifs.data ?? [], [indicatifs.data]);
  const ligne = liste.find((l) => l.pays === value.pays);

  // Le pays de la juridiction, choisi d'office s'il est au référentiel (et seulement alors).
  useEffect(() => {
    if (value.pays === "" && liste.some((l) => l.pays === juridiction)) {
      onChange({ pays: juridiction, saisie: value.saisie });
    }
  }, [juridiction, liste, onChange, value.pays, value.saisie]);

  // La base examine la saisie un instant après la dernière frappe.
  const [differe, setDiffere] = useState(value);
  useEffect(() => {
    const minuteur = setTimeout(() => setDiffere(value), 250);
    return () => clearTimeout(minuteur);
  }, [value]);
  const aExaminer = differe.pays !== "" && /\d/.test(differe.saisie);
  const examen = useQuery({
    queryKey: ["telephone-examine", differe.pays, differe.saisie],
    queryFn: () => office().referential.examinerTelephone(differe.pays, differe.saisie),
    enabled: aExaminer,
    staleTime: Infinity,
  });
  const aJour = differe.pays === value.pays && differe.saisie === value.saisie;
  const etat = useMemo<TelephoneExamine | null>(() => {
    const sans = { e164: null, indicatif: null, min: null, max: null, exemple: null };
    if (!/\d/.test(value.saisie)) return { raison: "requis", ...sans };
    if (value.pays === "") return { raison: "pays", ...sans };
    return aJour && examen.data ? examen.data : null;
  }, [value.saisie, value.pays, aJour, examen.data]);
  useEffect(() => onExamen?.(etat), [etat, onExamen]);

  const valide = etat !== null && etat.raison === null;
  const erreur = etat !== null && etat.raison !== null && (montrerErreur || quitte);
  const message = (() => {
    if (!etat || etat.raison === null) return null;
    switch (etat.raison) {
      case "requis":
        return t("refus.telephone.requis");
      case "pays":
        return t("refus.telephone.pays");
      case "indicatif":
        return t("refus.telephone.indicatif", { indicatif: etat.indicatif ?? "" });
      case "longueur":
        return etat.min === etat.max
          ? t("refus.telephone.longueur", { chiffres: String(etat.min) })
          : t("refus.telephone.longueur_plage", { min: String(etat.min), max: String(etat.max) });
      case "debut":
        return t("refus.telephone.debut", { exemple: etat.exemple ?? "" });
    }
  })();

  // Fermer la liste : Échap, ou un geste en dehors.
  useEffect(() => {
    if (!ouvert) return;
    const dehors = (e: PointerEvent) => {
      if (!racine.current?.contains(e.target as Node)) setOuvert(false);
    };
    const echap = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOuvert(false);
    };
    document.addEventListener("pointerdown", dehors);
    document.addEventListener("keydown", echap);
    recherche.current?.focus();
    return () => {
      document.removeEventListener("pointerdown", dehors);
      document.removeEventListener("keydown", echap);
    };
  }, [ouvert]);

  const nom = (pays: string) => nomDuPays(pays, locale);
  const q = sansAccent(filtre.trim()).replace(/^\+/, "");
  const trouves = liste
    .filter((l) => q === "" || sansAccent(nom(l.pays)).includes(q) || l.indicatif.startsWith(q))
    .sort((a, b) => nom(a.pays).localeCompare(nom(b.pays), locale));
  const groupes = [
    {
      cle: "juridiction",
      titre: t("onboarding.telephone.groupe.juridiction"),
      pays: trouves.filter((l) => l.pays === juridiction),
    },
    {
      cle: "bceao",
      titre: t("onboarding.telephone.groupe.bceao"),
      pays: trouves.filter((l) => l.pays !== juridiction && l.zone === "bceao"),
    },
    {
      cle: "autres",
      titre: t("onboarding.telephone.groupe.autres"),
      pays: trouves.filter((l) => l.pays !== juridiction && l.zone !== "bceao"),
    },
  ].filter((g) => g.pays.length > 0);

  const choisir = (pays: string) => {
    onChange({ pays, saisie: value.saisie });
    setOuvert(false);
    setFiltre("");
  };

  const saisir = (brut: string) => {
    const colle = paysDeLIndicatif(brut, liste);
    if (colle) {
      onChange(colle);
      return;
    }
    onChange({ pays: value.pays, saisie: brut.replace(/\D/g, "").slice(0, 15) });
  };

  const image = drapeau(value.pays);
  return (
    <div className="tel-champ" data-variante={variante} ref={racine}>
      <label htmlFor={id} className="tel-etiquette">
        {t("onboarding.telephone")}
      </label>
      <div className="tel-cadre" data-erreur={erreur ? "1" : undefined} dir="ltr">
        <button
          type="button"
          className="tel-pays"
          aria-haspopup="listbox"
          aria-expanded={ouvert}
          aria-controls={listeId}
          aria-label={
            ligne
              ? `${t("onboarding.telephone.choisirPays")}, ${nom(ligne.pays)} +${ligne.indicatif}`
              : t("onboarding.telephone.choisirPays")
          }
          onClick={() => setOuvert((o) => !o)}
          data-pays={value.pays || undefined}
        >
          {image ? <img src={image} alt="" width={27} height={18} /> : null}
          {ligne ? <span className="tel-indicatif">+{ligne.indicatif}</span> : null}
          <svg
            width="14"
            height="14"
            viewBox="0 0 16 16"
            aria-hidden
            data-ouvert={ouvert || undefined}
          >
            <path d="M4 6l4 4 4-4" />
          </svg>
        </button>
        <input
          id={id}
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          aria-required="true"
          aria-invalid={erreur}
          aria-describedby={aideId}
          placeholder={ligne?.exemple}
          value={chiffresRegroupes(value.saisie, ligne)}
          onChange={(e) => saisir(e.target.value)}
          onBlur={() => setQuitte(true)}
          data-telephone
        />
        {valide ? (
          <span className="tel-valide" role="img" aria-label={t("onboarding.telephone.valide")}>
            <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden>
              <path d="M3 8.5l3 3 7-7" />
            </svg>
          </span>
        ) : null}
      </div>
      {erreur ? (
        <p id={aideId} role="alert" className="tel-erreur">
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden>
            <circle cx="8" cy="8" r="6.5" />
            <path d="M8 4.5v4.2M8 11.2v.3" />
          </svg>
          <span>{message}</span>
        </p>
      ) : valide ? (
        <p id={aideId} className="tel-aide">
          {t("onboarding.telephone.enregistre")}{" "}
          <bdi dir="ltr" className="tel-e164" data-e164>
            {etat.e164}
          </bdi>
        </p>
      ) : (
        <p id={aideId} className="tel-aide">
          {t("onboarding.telephone.aide")}
        </p>
      )}

      {ouvert ? (
        <div className="tel-liste" role="dialog" aria-label={t("onboarding.telephone.choisirPays")}>
          <input
            ref={recherche}
            className="tel-recherche"
            value={filtre}
            onChange={(e) => setFiltre(e.target.value)}
            placeholder={t("onboarding.telephone.chercher")}
            aria-label={t("onboarding.telephone.chercher")}
            aria-controls={listeId}
          />
          <div id={listeId} role="listbox" aria-label={t("onboarding.telephone.choisirPays")}>
            {groupes.map((g) => (
              <div key={g.cle} role="group" aria-label={g.titre}>
                <p className="tel-groupe" aria-hidden>
                  {g.titre}
                </p>
                {g.pays.map((l) => {
                  const choisi = l.pays === value.pays;
                  const src = drapeau(l.pays);
                  return (
                    <button
                      key={l.pays}
                      type="button"
                      role="option"
                      aria-selected={choisi}
                      className="tel-option"
                      onClick={() => choisir(l.pays)}
                    >
                      {src ? <img src={src} alt="" width={27} height={18} /> : null}
                      <span className="tel-nom">{nom(l.pays)}</span>
                      <bdi dir="ltr" className="tel-code">
                        +{l.indicatif}
                      </bdi>
                      {choisi ? (
                        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
                          <path d="M3 8.5l3 3 7-7" />
                        </svg>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ))}
            {groupes.length === 0 ? (
              <p className="tel-rien">{t("onboarding.telephone.rien")}</p>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
