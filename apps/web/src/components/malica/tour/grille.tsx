import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useI18n, type MessageKey } from "@/i18n";
import { saisieDecimale } from "@malica/socle/saisie-decimale";
import { jourLocal } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";
import type {
  GrilleProposee,
  LigneDeRecharge,
  LigneDOffre,
} from "@malica/socle/ports/repositories";

import {
  ALERTE,
  BOUTON,
  CARTE,
  CHAMP,
  SECONDAIRE,
  TEXTE,
  TITRE,
  OU,
  useRetour,
  dateLisible,
  ltr,
} from "./commun";
import { CLE_GRILLE } from "./donnees";

/** Les colonnes d'une offre qu'on règle, dans l'ordre de lecture, et leur libellé. */
const CHAMPS_OFFRE: Array<[string, MessageKey, "nombre" | "nombre_vide" | "case"]> = [
  ["prix_mensuel_ht", "tour.champ.prix_mensuel_ht", "nombre"],
  ["lectures_par_organisation", "tour.champ.lectures_par_organisation", "nombre"],
  ["sieges_inclus", "tour.champ.sieges_inclus", "nombre"],
  ["sieges_max", "tour.champ.sieges_max", "nombre_vide"],
  ["places_comptable_incluses", "tour.champ.places_comptable_incluses", "nombre"],
  ["prix_siege_sup", "tour.champ.prix_siege_sup", "nombre"],
  ["lectures_par_siege_sup", "tour.champ.lectures_par_siege_sup", "nombre"],
  ["organisations_incluses", "tour.champ.organisations_incluses", "nombre"],
  ["organisations_max", "tour.champ.organisations_max", "nombre_vide"],
  ["prix_organisation_sup", "tour.champ.prix_organisation_sup", "nombre"],
  ["recharges_permises", "tour.champ.recharges_permises", "case"],
];
const CHAMPS_RECHARGE: Array<[string, MessageKey]> = [
  ["prix_ht", "tour.champ.prix_ht"],
  ["lectures", "tour.champ.lectures"],
  ["validite_mois", "tour.champ.validite_mois"],
];

/** Les trous que la base nomme, et leur phrase. */
const TROUS: Record<string, MessageKey> = {
  preavis_insuffisant: "tour.trou.preavis_insuffisant",
  preavis_non_regle: "tour.trou.preavis_non_regle",
  date_deja_publiee: "tour.trou.date_deja_publiee",
  date_passee: "tour.trou.date_passee",
  offres_absentes: "tour.trou.offres_absentes",
  offre_manquante: "tour.trou.offre_manquante",
  rang_double: "tour.trou.rang_double",
  offre_incomplete: "tour.trou.offre_incomplete",
  places_incoherentes: "tour.trou.places_incoherentes",
  place_comptable_absente: "tour.trou.place_comptable_absente",
  places_comptable_decroissantes: "tour.trou.places_comptable_decroissantes",
  prix_non_croissant: "tour.trou.prix_non_croissant",
  lectures_non_croissantes: "tour.trou.lectures_non_croissantes",
  personnes_decroissantes: "tour.trou.personnes_decroissantes",
  monter_coute_plus_a_la_lecture: "tour.trou.monter_coute_plus_a_la_lecture",
  recharge_incomplete: "tour.trou.recharge_incomplete",
  recharge_brule_l_offre_suivante: "tour.trou.recharge_brule_l_offre_suivante",
  paliers_non_croissants: "tour.trou.paliers_non_croissants",
  gros_palier_moins_avantageux: "tour.trou.gros_palier_moins_avantageux",
};

/** Le détail d'un trou : un code ou une date (AAAA-MM-JJ), écrite en clair. Jamais une phrase. */
const datesLisibles = (detail: string) =>
  detail.replace(/\b\d{4}-\d{2}-\d{2}\b/gu, (iso) => ltr(dateLisible(iso)));

/**
 * Les offres et les recharges telles qu'elles partent, leurs nombres relus. Le champ garde ce qui
 * est tapé : le récrire à chaque touche déplacerait le curseur.
 */
function relue(g: GrilleProposee) {
  const lire =
    (cles: readonly string[]) =>
    <L extends object>(ligne: L): L => ({
      ...ligne,
      ...Object.fromEntries(
        Object.entries(ligne)
          .filter(([cle, v]) => cles.includes(cle) && typeof v === "string")
          .map(([cle, v]) => [cle, saisieDecimale(v as string) ?? v]),
      ),
    });
  return [
    g.offres.map(lire(CHAMPS_OFFRE.map(([cle]) => cle))),
    g.recharges.map(lire(CHAMPS_RECHARGE.map(([cle]) => cle))),
  ] as const;
}

/** Demain, au format de la base : une grille ne se publie jamais pour hier. */
function demain(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return jourLocal(d);
}

function LaGrilleProposee() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const { retour, setRetour, echec, classe, role } = useRetour();
  const enVigueur = useQuery({
    queryKey: CLE_GRILLE,
    queryFn: () => office().tour.grilleEnVigueur(),
  });
  const [grille, setGrille] = useState<GrilleProposee | null>(null);
  const [date, setDate] = useState(demain());
  const [motif, setMotif] = useState("");
  const [trous, setTrous] = useState<Array<{ code: string; detail: string }> | null>(null);

  useEffect(() => {
    if (enVigueur.data && !grille) setGrille(structuredClone(enVigueur.data));
  }, [enVigueur.data, grille]);

  const verifier = useMutation({
    mutationFn: () => office().tour.trousDeLaGrille(date, ...relue(grille!)),
    onSuccess: (r) => {
      setTrous(r);
      setRetour(r.length === 0 ? t("tour.grille.sansTrou") : null);
    },
    onError: echec,
  });
  const publier = useMutation({
    mutationFn: () => office().tour.publierGrille(date, ...relue(grille!), motif),
    onSuccess: async () => {
      setTrous(null);
      setRetour(t("tour.grille.publiee", { date: ltr(dateLisible(date)) }));
      setMotif("");
      await qc.invalidateQueries({ queryKey: CLE_GRILLE });
    },
    onError: echec,
  });

  if (!grille)
    return (
      <div className={CARTE}>
        <h2 className={TITRE}>{t("tour.grille")}</h2>
        <LectureEnEchec lectures={[enVigueur]} ou={`${OU}/grille`} />
        {enVigueur.isPending ? <p className={TEXTE}>{t("common.loading")}</p> : null}
      </div>
    );

  const changerOffre = (i: number, cle: string, valeur: string | boolean | null) => {
    const g = structuredClone(grille);
    (g.offres[i] as LigneDOffre)[cle] = valeur;
    setGrille(g);
    setTrous(null);
  };
  const changerRecharge = (i: number, cle: string, valeur: string) => {
    const g = structuredClone(grille);
    (g.recharges[i] as LigneDeRecharge)[cle] = valeur;
    setGrille(g);
    setTrous(null);
  };

  return (
    <div className={CARTE}>
      <h2 className={TITRE}>{t("tour.grille")}</h2>
      <LectureEnEchec lectures={[enVigueur]} ou={`${OU}/grille`} />
      <label className={`${TEXTE} block`}>
        {t("tour.grille.date")}{" "}
        <input
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className={CHAMP}
        />
      </label>

      <p className={TEXTE}>
        <b>{t("tour.grille.offres")}</b> — {t("tour.grille.vide")}
      </p>
      {grille.offres.map((o, i) => (
        <fieldset key={o.code} className="mt-2" data-offre={o.code}>
          <legend>
            <b>{String(o["libelle"] ?? o.code)}</b>
          </legend>
          <div className="grid grid-cols-2 gap-2">
            {CHAMPS_OFFRE.map(([cle, libelle, forme]) =>
              forme === "case" ? (
                <label key={cle} className={TEXTE}>
                  <input
                    type="checkbox"
                    checked={Boolean(o[cle])}
                    onChange={(e) => changerOffre(i, cle, e.target.checked)}
                  />{" "}
                  {t(libelle)}
                </label>
              ) : (
                <label key={cle} className={`${TEXTE} flex flex-col gap-1`}>
                  {t(libelle)}
                  <input
                    inputMode="decimal"
                    value={o[cle] === null || o[cle] === undefined ? "" : String(o[cle])}
                    onChange={(e) =>
                      changerOffre(
                        i,
                        cle,
                        forme === "nombre_vide" && e.target.value.trim() === ""
                          ? null
                          : e.target.value,
                      )
                    }
                    className={`${CHAMP} mt-auto flex-none`}
                  />
                </label>
              ),
            )}
          </div>
        </fieldset>
      ))}

      <p className={TEXTE}>
        <b>{t("tour.grille.recharges")}</b>
      </p>
      {grille.recharges.map((r, i) => (
        <fieldset key={r.code} className="mt-2" data-recharge={r.code}>
          <legend>
            {/* Le nom se compose du nombre de lectures, dans la langue de l'écran : le
                libellé de `ref.recharges` n'existe qu'en français (recette H-02). */}
            <b>
              {Number.isFinite(Number(r["lectures"]))
                ? t("tour.grille.recharge", { count: Number(r["lectures"]) })
                : r.code}
            </b>
          </legend>
          <div className="grid grid-cols-3 gap-2">
            {CHAMPS_RECHARGE.map(([cle, libelle]) => (
              <label key={cle} className={`${TEXTE} flex flex-col gap-1`}>
                {t(libelle)}
                <input
                  inputMode="decimal"
                  value={r[cle] === null || r[cle] === undefined ? "" : String(r[cle])}
                  onChange={(e) => changerRecharge(i, cle, e.target.value)}
                  className={`${CHAMP} mt-auto flex-none`}
                />
              </label>
            ))}
          </div>
        </fieldset>
      ))}

      <div className="mt-3 flex flex-col gap-2">
        <button
          type="button"
          className={BOUTON}
          disabled={verifier.isPending}
          onClick={() => verifier.mutate()}
        >
          {t("tour.grille.verifier")}
        </button>
        {(trous ?? []).map((x, k) => (
          <p key={`${x.code}-${k}`} className={ALERTE}>
            {TROUS[x.code]
              ? t(TROUS[x.code]!, { detail: datesLisibles(x.detail) })
              : `${x.code} ${x.detail}`}
          </p>
        ))}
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
          disabled={publier.isPending || motif.trim() === "" || trous === null || trous.length > 0}
          onClick={() => publier.mutate()}
        >
          {t("tour.grille.publier")}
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

/**
 * Les annonces de changement de prix : un prix publié se dit à tous au moins un mois avant sa
 * date d'effet. L'alerte n'arrive que dans l'application ; une personne qui échoue se reprend.
 */
function LesAnnoncesDePrix() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const { retour, setRetour, echec, classe, role } = useRetour();
  const annonces = useQuery({
    queryKey: ["tour-annonces-de-prix"],
    queryFn: () => office().tour.annoncesDePrix(),
  });
  const reprendre = useMutation({
    mutationFn: (grilleId: string) => office().tour.reprendreAnnonceDePrix(grilleId),
    onSuccess: (r) => {
      setRetour(t("tour.annonces.reprise", { emis: r.emis, erreurs: r.erreurs }));
      void qc.invalidateQueries({ queryKey: ["tour-annonces-de-prix"] });
    },
    onError: echec,
  });
  const liste = annonces.data ?? [];
  return (
    <div className={CARTE}>
      <h2 className={TITRE}>{t("tour.annonces")}</h2>
      <p className={TEXTE}>{t("tour.annonces.aide")}</p>
      <LectureEnEchec lectures={[annonces]} ou={`${OU}/grille`} />
      {annonces.isSuccess && liste.length === 0 ? (
        <p className={TEXTE}>{t("tour.annonces.aucune")}</p>
      ) : null}
      <ul className="divide-y divide-border">
        {liste.map((a) => (
          <li key={a.grille_id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
            <span className={`${TEXTE} min-w-[200px] flex-1`}>
              {t("tour.annonces.ligne", {
                date: ltr(dateLisible(a.effective_from)),
                avant: ltr(dateLisible(a.a_annoncer_avant)),
                restants: a.restants,
              })}
              {a.en_retard ? ` · ${t("tour.annonces.en_retard")}` : ""}
              {a.annoncee_le && a.restants === 0 ? ` · ${t("tour.annonces.faite")}` : ""}
            </span>
            {a.restants > 0 ? (
              <button
                type="button"
                className={SECONDAIRE}
                disabled={reprendre.isPending}
                onClick={() => reprendre.mutate(a.grille_id)}
              >
                {t("tour.annonces.reprendre")}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {retour ? (
        <p className={classe} role={role}>
          {retour}
        </p>
      ) : null}
    </div>
  );
}

export function LaGrille() {
  return (
    <div className="space-y-4">
      <LaGrilleProposee />
      <LesAnnoncesDePrix />
    </div>
  );
}
