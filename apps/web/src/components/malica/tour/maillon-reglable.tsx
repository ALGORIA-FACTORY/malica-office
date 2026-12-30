import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { useI18n, type MessageKey } from "@/i18n";

import { ALERTE, BOUTON, CHAMP, TEXTE, useRetour, montantTape } from "./commun";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";

/** Ce que la tour voit d'un maillon d'une chaîne de modèles, quelle que soit la chaîne. */
export interface MaillonVu {
  rang: 1 | 2;
  /** Ce qui nomme le maillon dans son titre : son modèle, ou son fournisseur et son modèle. */
  nom: string;
  epuise: boolean;
  depense: number;
  plafond: number;
  periode: "jour" | "mois";
  motif: string;
  decide_le: string;
}

/**
 * Un maillon d'une chaîne de modèles (la désignation, les zones) : ce qu'il dépense sur son
 * plafond, qui l'a décidé et pourquoi, et le formulaire qui le règle — un choix, une période, un
 * plafond, un motif. Daté, motivé, en ajout seul : la base décide, l'écran relaie son refus.
 */
export function MaillonReglable({
  maillon,
  choixInitial,
  choix,
  libelleDuChoix,
  cleDeRequete,
  regler,
}: {
  maillon: MaillonVu;
  choixInitial: string;
  choix: ReadonlyArray<{ valeur: string; libelle: string }>;
  libelleDuChoix: MessageKey;
  cleDeRequete: readonly string[];
  regler: (
    choix: string,
    periode: "jour" | "mois",
    plafond: string,
    motif: string,
  ) => Promise<unknown>;
}) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const { retour, setRetour, echec, classe, role } = useRetour();
  const [valeur, setValeur] = useState(choixInitial);
  const [periode, setPeriode] = useState<"jour" | "mois">(maillon.periode);
  const [plafond, setPlafond] = useState(String(maillon.plafond));
  const [motif, setMotif] = useState("");

  useEffect(() => {
    setValeur(choixInitial);
    setPeriode(maillon.periode);
    setPlafond(String(maillon.plafond));
  }, [maillon, choixInitial]);

  const lu = montantTape(plafond, 4);
  const mutation = useMutation({
    mutationFn: () => regler(valeur, periode, lu ?? "", motif),
    onSuccess: async () => {
      setRetour(t("tour.fait"));
      setMotif("");
      await qc.invalidateQueries({ queryKey: cleDeRequete });
    },
    onError: echec,
  });
  const libellePeriode = (p: "jour" | "mois") =>
    t(p === "jour" ? "tour.designation.periode.jour" : "tour.designation.periode.mois");

  return (
    <div className="space-y-2 border-t border-border pt-3" data-maillon={maillon.rang}>
      <p className="text-[13px] font-semibold">
        {t(maillon.rang === 1 ? "tour.designation.rang.1" : "tour.designation.rang.2")} —{" "}
        {maillon.nom}{" "}
        <span className={maillon.epuise ? ALERTE : TEXTE}>
          ({t(maillon.epuise ? "tour.designation.epuise" : "tour.designation.disponible")})
        </span>
      </p>
      <p className={TEXTE}>
        {t("tour.designation.depense", {
          depense: String(Number(maillon.depense).toFixed(4)),
          plafond: String(maillon.plafond),
          periode: libellePeriode(maillon.periode),
        })}
      </p>
      <p className={TEXTE}>
        {t("tour.designation.decide", {
          date: new Intl.DateTimeFormat(langueDesNombres(locale), { dateStyle: "long" }).format(
            new Date(maillon.decide_le),
          ),
          motif: maillon.motif,
        })}
      </p>
      <div className="flex flex-col gap-2">
        <label className={TEXTE}>
          {t(libelleDuChoix)}
          <select
            value={valeur}
            onChange={(e) => setValeur(e.target.value)}
            aria-label={t(libelleDuChoix)}
            className={`${CHAMP} mt-1 w-full`}
          >
            {choix.map((c) => (
              <option key={c.valeur} value={c.valeur}>
                {c.libelle}
              </option>
            ))}
          </select>
        </label>
        <label className={TEXTE}>
          {t("tour.designation.periode")}
          <select
            value={periode}
            onChange={(e) => setPeriode(e.target.value === "jour" ? "jour" : "mois")}
            aria-label={t("tour.designation.periode")}
            className={`${CHAMP} mt-1 w-full`}
          >
            <option value="jour">{libellePeriode("jour")}</option>
            <option value="mois">{libellePeriode("mois")}</option>
          </select>
        </label>
        <label className={TEXTE}>
          {t("tour.designation.plafond")}
          <input
            value={plafond}
            onChange={(e) => setPlafond(e.target.value)}
            inputMode="decimal"
            aria-label={t("tour.designation.plafond")}
            className={`${CHAMP} mt-1 w-full`}
          />
        </label>
        {lu === null ? <p className={ALERTE}>{t("tour.ia.plafond.borne")}</p> : null}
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
          disabled={mutation.isPending || motif.trim() === "" || lu === null}
          onClick={() => mutation.mutate()}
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
