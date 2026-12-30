/**
 * La carte « Licences » de la tour — chaque licence, et les gestes qui la soldent (6 décembre 2026).
 *
 * Toutes les licences, celles sans société et celles dont les sociétés sont toutes archivées comprises,
 * marquées comme telles : le titulaire, l'offre, le statut et son motif de suspension, les sociétés (ou
 * « Aucune société rattachée »), les demandes impayées. Les
 * gestes sont ceux de la base (`office().tour`) : retirer une demande, suspendre, reprendre, résilier,
 * désigner la société, archiver ou réactiver une société. Chacun dit son effet en une ligne, puis se
 * confirme avec un motif ; la base juge, l'écran transmet et dit le retour.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { libelleDOffre, useCatalogueDesOffres } from "@/hooks/use-offres";
import { useI18n, type MessageKey } from "@/i18n";
import { jourOuInstant, montant, montantEtDevise } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";
import type { LicenceVueDeLaTour } from "@malica/socle/ports/repositories";

import { CLE_DE_LA_LISTE } from "./a-traiter";
import { CLE_DU_COMPTEUR } from "./compteur-a-traiter";
import { BOUTON, CARTE, CHAMP, SECONDAIRE, TEXTE, TITRE, OU, ltr, useRetour } from "./commun";
import { CLE_ARCHIVEES, CLE_CLIENTS, CLE_LICENCES } from "./donnees";

const DRAPEAU = "border border-signal-warn px-2 text-[11.5px] font-medium text-signal-warn";

/** Un geste de la carte : sur la licence, sur une de ses sociétés, ou sur une de ses demandes. */
type Geste =
  | { quoi: "retirer_demande"; id: string }
  | { quoi: "suspendre" | "reprendre" | "resilier" | "rattacher" | "prolonger_essai"; id: string }
  | { quoi: "archiver" | "reactiver_societe"; id: string; derniere: boolean };

const LIBELLE: Record<Geste["quoi"], MessageKey> = {
  retirer_demande: "tour.atraiter.geste.retirer_demande",
  suspendre: "tour.atraiter.geste.suspendre",
  reprendre: "tour.licences.geste.reprendre",
  resilier: "tour.atraiter.geste.resilier",
  rattacher: "tour.atraiter.geste.rattacher",
  archiver: "tour.licences.geste.archiver",
  reactiver_societe: "tour.atraiter.geste.reactiver_societe",
  prolonger_essai: "tour.licences.geste.prolonger_essai",
};

const effetDe = (g: Geste): MessageKey => {
  switch (g.quoi) {
    case "archiver":
      return g.derniere ? "tour.licences.effet.archiver_derniere" : "tour.licences.effet.archiver";
    case "reprendre":
      return "tour.licences.effet.reprendre";
    case "prolonger_essai":
      return "tour.licences.effet.prolonger_essai";
    default:
      return `tour.atraiter.effet.${g.quoi}`;
  }
};

const cleDe = (g: Geste) => `${g.quoi}:${g.id}`;

/** Les gestes d'une licence, d'après son statut et ses sociétés : jamais un geste que la base refuserait d'office. */
function gestesDeLaLicence(l: LicenceVueDeLaTour): Geste[] {
  if (l.statut === "resiliee") return [];
  const g: Geste[] = [];
  if (l.etat_societes === "sans_societe") g.push({ quoi: "rattacher", id: l.licence_id });
  g.push({ quoi: l.statut === "suspendue" ? "reprendre" : "suspendre", id: l.licence_id });
  if (l.etat_societes !== "servie") g.push({ quoi: "resilier", id: l.licence_id });
  if (l.essai_fin !== null) g.push({ quoi: "prolonger_essai", id: l.licence_id });
  return g;
}

export function LesLicences() {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const { retour, setRetour, echec, classe, role } = useRetour();
  const licences = useQuery({
    queryKey: CLE_LICENCES,
    queryFn: () => office().tour.licences(),
  });
  // Le nom de l'offre, tel que le catalogue le porte (`ref.offres.libelle`) — jamais son code.
  const catalogue = useCatalogueDesOffres();
  const offreDe = (code: string) => libelleDOffre(catalogue.data, code);
  const [ouvert, setOuvert] = useState<Geste | null>(null);
  const [motif, setMotif] = useState("");
  const [societe, setSociete] = useState("");
  const [jusquAu, setJusquAu] = useState("");

  const agir = useMutation({
    mutationFn: async (g: Geste) => {
      const tour = office().tour;
      const m = motif.trim();
      switch (g.quoi) {
        case "retirer_demande":
          return tour.demandeRetirer(g.id, m);
        case "suspendre":
          return tour.suspendre(g.id, m);
        case "reprendre":
          return tour.reprendre(g.id, m);
        case "resilier":
          return tour.licenceResilier(g.id, m);
        case "rattacher":
          return tour.licenceRattacher(g.id, societe.trim(), m);
        case "prolonger_essai":
          return tour.essaiProlonger(g.id, jusquAu, m);
        case "archiver":
          return tour.archiverOrganisation(g.id, m);
        case "reactiver_societe":
          return tour.reactiverOrganisation(g.id, m);
      }
    },
    onSuccess: async () => {
      setRetour(t("tour.atraiter.fait"));
      setOuvert(null);
      setMotif("");
      setSociete("");
      setJusquAu("");
      for (const queryKey of [
        CLE_LICENCES,
        CLE_DE_LA_LISTE,
        CLE_DU_COMPTEUR,
        CLE_CLIENTS,
        CLE_ARCHIVEES,
      ])
        await qc.invalidateQueries({ queryKey });
    },
    onError: echec,
  });

  // Sans isolation : le format arabe porte déjà ses marques de sens.
  const date = (iso: string) =>
    jourOuInstant(iso, locale, { day: "2-digit", month: "2-digit", year: "numeric" });

  const phrase = retour ? (
    <p className={classe} role={role}>
      {retour}
    </p>
  ) : null;
  /** Un geste s'ouvre toujours vide : rien ne passe d'une ligne à l'autre. */
  const ouvrir = (g: Geste | null) => {
    setOuvert(g);
    setMotif("");
    setSociete("");
    setJusquAu("");
    setRetour(null);
  };

  /** Le bouton d'un geste, puis, ouvert, son effet en une ligne et sa confirmation motivée. */
  const bouton = (g: Geste) => (
    <button
      key={cleDe(g)}
      type="button"
      className={`${SECONDAIRE} min-h-11`}
      aria-expanded={ouvert !== null && cleDe(ouvert) === cleDe(g)}
      onClick={() => ouvrir(ouvert && cleDe(ouvert) === cleDe(g) ? null : g)}
    >
      {t(LIBELLE[g.quoi])}
    </button>
  );
  const confirmation = (gestes: Geste[]) => {
    const g = gestes.find((x) => ouvert && cleDe(x) === cleDe(ouvert));
    if (!g) return null;
    return (
      <div className="mt-2 flex flex-col gap-2" data-confirmation={g.quoi}>
        <p className="text-[13px] font-medium text-foreground">{t(effetDe(g))}</p>
        {g.quoi === "rattacher" ? (
          <input
            value={societe}
            onChange={(e) => setSociete(e.target.value)}
            placeholder={t("tour.atraiter.societe")}
            aria-label={t("tour.atraiter.societe")}
            className={`${CHAMP} min-h-11`}
            dir="ltr"
          />
        ) : null}
        {g.quoi === "prolonger_essai" ? (
          <label className={`${TEXTE} flex flex-col gap-1`}>
            {t("tour.licences.essai_jusqu_au")}
            <input
              type="date"
              value={jusquAu}
              onChange={(e) => setJusquAu(e.target.value)}
              className={`${CHAMP} min-h-11`}
              dir="ltr"
            />
          </label>
        ) : null}
        <input
          value={motif}
          onChange={(e) => setMotif(e.target.value)}
          placeholder={t("common.motif")}
          aria-label={t("common.motif")}
          className={`${CHAMP} min-h-11`}
        />
        <span className="flex flex-wrap gap-2">
          <button
            type="button"
            className={`${BOUTON} min-h-11`}
            disabled={
              agir.isPending ||
              motif.trim() === "" ||
              (g.quoi === "rattacher" && societe.trim() === "") ||
              (g.quoi === "prolonger_essai" && jusquAu === "")
            }
            onClick={() => agir.mutate(g)}
          >
            {t("tour.licences.confirmer")}
          </button>
          <button type="button" className={`${SECONDAIRE} min-h-11`} onClick={() => ouvrir(null)}>
            {t("common.cancel")}
          </button>
        </span>
        {phrase}
      </div>
    );
  };

  const liste = licences.data ?? [];
  return (
    <div className={CARTE} data-licences>
      <h2 className={TITRE}>{t("tour.licences")}</h2>
      <LectureEnEchec lectures={[licences, catalogue]} ou={`${OU}/licences`} />
      {licences.isSuccess && liste.length === 0 ? (
        <p className={TEXTE} role="status">
          {t("tour.licences.aucune")}
        </p>
      ) : null}
      <ul className="divide-y divide-border">
        {liste.map((l) => {
          const statut = t(`tour.licences.statut.${l.statut}` as MessageKey);
          const actives = l.societes.filter((s) => s.archivee_le === null).length;
          const gestesLicence = gestesDeLaLicence(l);
          const gestesSocietes: Geste[] = l.societes.map((s) =>
            s.archivee_le === null
              ? { quoi: "archiver", id: s.id, derniere: actives === 1 }
              : { quoi: "reactiver_societe", id: s.id, derniere: false },
          );
          const gestesDemandes: Geste[] = l.demandes.map((d) => ({
            quoi: "retirer_demande",
            id: d.demande_id,
          }));
          return (
            <li
              key={l.licence_id}
              className="space-y-2 py-3"
              data-licence={l.licence_id}
              data-etat-societes={l.etat_societes}
            >
              <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
                <span className="min-w-[220px] flex-1">
                  <span className="block font-medium text-foreground">
                    {l.titulaire_nom ?? t("tour.licences.titulaire_inconnu")}
                    {l.titulaire_email ? (
                      <span className={`${TEXTE} ms-2`} dir="ltr">
                        {l.titulaire_email}
                      </span>
                    ) : null}
                  </span>
                  <span className={`${TEXTE} block`}>
                    {l.lectures_droit === null
                      ? t("tour.licences.ligne_courte", { offre: offreDe(l.offre_code), statut })
                      : t("tour.licences.ligne", {
                          offre: offreDe(l.offre_code),
                          statut,
                          lectures: l.lectures_consommees ?? 0,
                          droit: l.lectures_droit,
                          sieges: l.sieges_occupes ?? 0,
                          recharges: l.recharges_disponibles ?? 0,
                        })}
                  </span>
                  {l.essai_fin ? (
                    <span className={`${TEXTE} block`} data-essai-fin={l.essai_fin}>
                      {t("tour.licences.essai_fin", { date: date(l.essai_fin) })}
                    </span>
                  ) : null}
                  {l.motif_suspension ? (
                    <span className={`${TEXTE} block`} data-motif={l.motif_suspension}>
                      {t(`tour.licences.motif.${l.motif_suspension}` as MessageKey)}
                    </span>
                  ) : null}
                </span>
                {l.etat_societes === "servie" ? null : (
                  <span className={DRAPEAU} data-drapeau={l.etat_societes}>
                    {t(
                      l.etat_societes === "sans_societe"
                        ? "tour.licences.sans_societe"
                        : "tour.licences.toutes_archivees",
                    )}
                  </span>
                )}
                <span className="flex flex-wrap gap-2">{gestesLicence.map(bouton)}</span>
              </div>
              {confirmation(gestesLicence)}

              {l.societes.length === 0 ? (
                <p className={TEXTE}>{t("tour.licences.aucune_societe")}</p>
              ) : null}
              {l.societes.map((s, i) => (
                <div key={s.id} data-societe={s.id}>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <span className={`${TEXTE} flex-1`}>
                      <b className="text-foreground">{s.nom}</b>
                      {s.archivee_le ? (
                        <> · {t("tour.licences.archivee_le", { date: date(s.archivee_le) })}</>
                      ) : null}
                    </span>
                    {bouton(gestesSocietes[i]!)}
                  </div>
                  {confirmation([gestesSocietes[i]!])}
                </div>
              ))}

              {l.demandes.map((d, i) => (
                <div key={d.demande_id} data-demande={d.demande_id}>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <span className={`${TEXTE} flex-1`}>
                      {t("tour.licences.demande", {
                        montant: ltr(montantEtDevise(montant(d.montant_ttc, locale), d.devise)),
                        du: date(d.du),
                        au: d.au ? date(d.au) : "—",
                        cree: date(d.cree_le),
                      })}
                    </span>
                    {bouton(gestesDemandes[i]!)}
                  </div>
                  {confirmation([gestesDemandes[i]!])}
                </div>
              ))}
            </li>
          );
        })}
      </ul>
      {ouvert === null ? phrase : null}
    </div>
  );
}
