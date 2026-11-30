/**
 * À traiter — tout ce qui attend une personne (lot S1, R8 : aucun silence).
 *
 * Une ligne par objet bloqué : un paiement reçu dont l'effet a échoué, une demande qui ne s'est pas
 * posée, une licence en erreur au passage du jour, un lien payé que personne n'a constaté, un relevé
 * non réglé, une descente refusée, une licence sans tarif, un solde créditeur. La cause est nommée,
 * la porte qui sort de l'état est un geste de la tour : nominatif, motivé, audité. La base juge ;
 * l'écran liste, transmet et dit le retour. Le compteur du menu lit le même résumé.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { useI18n, type MessageKey } from "@/i18n";
import { jourOuInstant, montant, montantEtDevise } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";
import type { LigneATraiter } from "@malica/socle/ports/repositories";

import { CLE_DU_COMPTEUR } from "./compteur-a-traiter";
import { ALERTE, BOUTON, CARTE, CHAMP, SECONDAIRE, TEXTE, TITRE, useRetour } from "./commun";

const CLE_DE_LA_LISTE = ["tour-a-traiter"] as const;

const FAMILLES: Record<string, MessageKey> = {
  paiement_a_regulariser: "tour.atraiter.famille.paiement_a_regulariser",
  demande_non_posee: "tour.atraiter.famille.demande_non_posee",
  passage_en_erreur: "tour.atraiter.famille.passage_en_erreur",
  lien_non_constate: "tour.atraiter.famille.lien_non_constate",
  releve_non_regle: "tour.atraiter.famille.releve_non_regle",
  descente_refusee: "tour.atraiter.famille.descente_refusee",
  licence_sans_tarif: "tour.atraiter.famille.licence_sans_tarif",
  courriel_en_echec: "tour.atraiter.famille.courriel_en_echec",
  solde_crediteur: "tour.atraiter.famille.solde_crediteur",
  notification_sans_destinataire: "tour.atraiter.famille.notification_sans_destinataire",
  echeance_sans_fuseau: "tour.atraiter.famille.echeance_sans_fuseau",
  courriel_bloque: "tour.atraiter.famille.courriel_bloque",
  recharge_automatique_inoperante: "tour.atraiter.famille.recharge_automatique_inoperante",
  notification_paiement_rejetee: "tour.atraiter.famille.notification_paiement_rejetee",
};

/**
 * Les états dont la porte n'est pas un geste de la tour : le cabinet définit son fuseau, l'exploitant
 * corrige la clé ou l'horloge, le titulaire règle sa recharge. L'écran le dit, au lieu de se taire.
 */
const PORTE_AILLEURS = new Set([
  "echeance_sans_fuseau",
  "notification_paiement_rejetee",
  "recharge_automatique_inoperante",
]);

type Geste =
  | "reprendre"
  | "rembourser"
  | "mettre_en_solde"
  | "constater"
  | "reposer"
  | "rejouer"
  | "clore"
  | "reprendre_relance"
  | "reprogrammer"
  | "clore_descente"
  | "reposter";

/** Les gestes que la porte d'une ligne offre : d'après la porte nommée par la base, jamais devinés. */
function gestesDe(l: LigneATraiter): Geste[] {
  switch (l.porte) {
    case "plateforme.paiement_reprendre":
      return ["reprendre", "rembourser"];
    case "plateforme.paiement_trancher_anomalie":
      return ["mettre_en_solde", "rembourser"];
    case "plateforme.paiement_constater":
      return ["constater"];
    case "plateforme.demande_reposer":
      return ["reposer"];
    case "plateforme.facturation_rejouer":
      return ["rejouer"];
    case "plateforme.blocage_clore":
      return ["clore"];
    case "plateforme.relance_reprendre":
      return ["reprendre_relance"];
    case "plateforme.notification_reposter":
      return ["reposter"];
    case "plateforme.descente_reprogrammer":
      // La reprise et la clôture sont deux gestes d'une même ligne : le choix est celui de la tour.
      return ["reprogrammer", "clore_descente"];
    default:
      return [];
  }
}

/** Ce que la porte prend en plus du motif : une référence, des unités encaissées. */
const veutUneReference = (g: Geste) => g === "rembourser" || g === "constater";
const veutDesUnites = (g: Geste) => g === "constater";

export function LesChosesATraiter() {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const { retour, setRetour, echec } = useRetour();
  const liste = useQuery({
    queryKey: CLE_DE_LA_LISTE,
    queryFn: () => office().tour.aTraiter(),
  });
  const [ouvert, setOuvert] = useState<{ cle: string; geste: Geste } | null>(null);
  const [motif, setMotif] = useState("");
  const [reference, setReference] = useState("");
  const [unites, setUnites] = useState("");

  const agir = useMutation({
    mutationFn: async (a: { l: LigneATraiter; geste: Geste }) => {
      const tour = office().tour;
      const id = a.l.objet_id;
      const m = motif.trim();
      switch (a.geste) {
        case "reprendre":
          return tour.paiementReprendre(id, m);
        case "rembourser":
          return tour.paiementRembourser(id, reference.trim(), m);
        case "mettre_en_solde":
          return tour.paiementTrancherAnomalie(id, "mettre_en_solde", m, null, null);
        case "constater":
          return tour.paiementConstater(id, reference.trim(), unites.trim(), m);
        case "reposer":
          return tour.demandeReposer(id, m);
        case "clore":
          return tour.blocageClore(a.l.famille, id, m);
        case "reprendre_relance":
          return tour.relanceReprendre(id, m);
        case "reposter":
          return tour.notificationReposter(id, m);
        case "reprogrammer":
          return tour.descenteReprogrammer(id, m);
        case "clore_descente":
          return tour.descenteClore(id, m);
        case "rejouer":
          return tour.facturationRejouer(
            // Une comptabilité est à la fois l'objet et la société de sa ligne ; une licence a sa société.
            a.l.societe === a.l.objet_id ? "cabinets" : "pme",
            id,
            m,
          );
      }
    },
    onSuccess: async () => {
      setRetour(t("tour.atraiter.fait"));
      setOuvert(null);
      setMotif("");
      setReference("");
      setUnites("");
      await qc.invalidateQueries({ queryKey: CLE_DE_LA_LISTE });
      await qc.invalidateQueries({ queryKey: CLE_DU_COMPTEUR });
    },
    onError: echec,
  });

  const lignes = liste.data ?? [];
  return (
    <div className={CARTE} data-a-traiter>
      <h2 className={TITRE}>{t("tour.atraiter.titre")}</h2>
      <p className={TEXTE}>{t("tour.atraiter.aide")}</p>
      {liste.isError ? (
        <p className={ALERTE} role="alert">
          {t("common.error")}
        </p>
      ) : null}
      {liste.isSuccess && lignes.length === 0 ? (
        <p className={TEXTE} role="status">
          {t("tour.atraiter.aucun")}
        </p>
      ) : null}
      <ul className="divide-y divide-border">
        {lignes.map((l) => {
          const cle = `${l.famille}:${l.objet_id}`;
          const gestes = gestesDe(l);
          const geste = ouvert?.cle === cle ? ouvert.geste : null;
          const famille = FAMILLES[l.famille];
          return (
            <li key={cle} className="py-3" data-a-traiter-ligne={l.famille}>
              <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
                <span className="min-w-[220px] flex-1">
                  <span className="block font-medium text-foreground">
                    {famille ? t(famille) : l.famille}
                  </span>
                  {l.cle_du_refus ? (
                    <span className={`${TEXTE} block`}>
                      {t("tour.atraiter.cause")} : {t(l.cle_du_refus as MessageKey)}
                    </span>
                  ) : null}
                  {l.depuis ? (
                    <span className={`${TEXTE} block`}>
                      {t("tour.atraiter.depuis", {
                        date: jourOuInstant(l.depuis, locale, {
                          day: "2-digit",
                          month: "2-digit",
                          year: "numeric",
                        }),
                      })}
                    </span>
                  ) : null}
                </span>
                {l.montant ? (
                  <span className="font-mono text-[13px] text-foreground" dir="ltr">
                    {montantEtDevise(montant(l.montant, locale), l.devise ?? "")}
                  </span>
                ) : null}
                <span className="flex flex-wrap gap-2">
                  {gestes.length === 0 ? (
                    <span className={TEXTE}>
                      {t(
                        PORTE_AILLEURS.has(l.famille)
                          ? "tour.atraiter.porte_ailleurs"
                          : "tour.atraiter.sans_porte",
                      )}
                    </span>
                  ) : (
                    gestes.map((g) => (
                      <button
                        key={g}
                        type="button"
                        className={`${SECONDAIRE} min-h-11`}
                        aria-expanded={geste === g}
                        onClick={() => setOuvert(geste === g ? null : { cle, geste: g })}
                      >
                        {t(`tour.atraiter.geste.${g}` as MessageKey)}
                      </button>
                    ))
                  )}
                </span>
              </div>
              {geste ? (
                <div className="mt-2 flex flex-col gap-2">
                  {veutUneReference(geste) ? (
                    <label className={TEXTE}>
                      {t("tour.atraiter.reference")}
                      <input
                        value={reference}
                        onChange={(e) => setReference(e.target.value)}
                        className={`${CHAMP} mt-1 w-full`}
                        dir="ltr"
                      />
                    </label>
                  ) : null}
                  {veutDesUnites(geste) ? (
                    <label className={TEXTE}>
                      {t("tour.atraiter.unites")}
                      <input
                        value={unites}
                        onChange={(e) => setUnites(e.target.value.replace(/\D/g, ""))}
                        inputMode="numeric"
                        className={`${CHAMP} mt-1 w-full`}
                        dir="ltr"
                      />
                    </label>
                  ) : null}
                  <input
                    value={motif}
                    onChange={(e) => setMotif(e.target.value)}
                    placeholder={t("common.motif")}
                    aria-label={t("common.motif")}
                    className={CHAMP}
                  />
                  <button
                    type="button"
                    className={`${BOUTON} min-h-11 self-start`}
                    disabled={
                      agir.isPending ||
                      motif.trim() === "" ||
                      (veutUneReference(geste) && reference.trim() === "") ||
                      (veutDesUnites(geste) && unites.trim() === "")
                    }
                    onClick={() => agir.mutate({ l, geste })}
                  >
                    {t("tour.atraiter.valider")}
                  </button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {retour ? (
        <p className={TEXTE} aria-live="polite">
          {retour}
        </p>
      ) : null}
    </div>
  );
}
