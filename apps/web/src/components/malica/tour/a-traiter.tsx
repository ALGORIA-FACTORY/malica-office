/**
 * À traiter — tout ce qui attend une personne (lot S1, R8 : aucun silence).
 *
 * Une ligne par objet bloqué : un paiement reçu dont l'effet a échoué, une demande qui ne s'est pas
 * posée, une licence en erreur au passage du jour, un lien payé que personne n'a constaté, un relevé
 * non réglé, une descente refusée, une licence sans tarif, un solde créditeur, un dossier fermé pour
 * impayé, un virement d'un autre montant, une licence sans société ni titulaire nommable, une échéance
 * hors fenêtre, un périmètre coupé, un courriel de facture arrêté, une notification de paiement
 * inconnue (lot S1a), un réglage de la tour qui manque encore (base neuve, 20261231667300). La cause est nommée,
 * la porte qui sort de l'état est un geste de la tour : nominatif, motivé, audité. La base juge ;
 * l'écran liste, transmet et dit le retour. Le compteur du menu lit le même résumé.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useI18n, type MessageKey } from "@/i18n";
import { jourOuInstant, montant, montantEtDevise } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";
import type { AvoirAValider, LigneATraiter } from "@malica/socle/ports/repositories";
import { lireUnRefus } from "@malica/socle/refus-a-dire";

import { LAvoirAValider } from "./avoir-a-valider";
import type { CleDeSection } from "./cles-des-sections";

import { CLE_DU_COMPTEUR } from "./compteur-a-traiter";
import { CLE_LICENCES } from "./donnees";
import {
  BOUTON,
  CARTE,
  CHAMP,
  SECONDAIRE,
  TEXTE,
  TITRE,
  OU,
  useRetour,
  montantTape,
} from "./commun";
import { CLE_DU_TIMBRE } from "./timbre-a-declarer";

export const CLE_DE_LA_LISTE = ["tour-a-traiter"] as const;
/** Sous la clé de la liste : ce qui relit la liste relit aussi le détail des demandes d'avoir. */
const CLE_DES_AVOIRS = [...CLE_DE_LA_LISTE, "avoirs"] as const;

const FAMILLES: Record<string, MessageKey> = {
  paiement_a_regulariser: "tour.atraiter.famille.paiement_a_regulariser",
  demande_non_posee: "tour.atraiter.famille.demande_non_posee",
  passage_en_erreur: "tour.atraiter.famille.passage_en_erreur",
  lien_non_constate: "tour.atraiter.famille.lien_non_constate",
  releve_non_regle: "tour.atraiter.famille.releve_non_regle",
  descente_refusee: "tour.atraiter.famille.descente_refusee",
  periode_creditee: "tour.atraiter.famille.periode_creditee",
  avoir_a_valider: "tour.atraiter.famille.avoir_a_valider",
  facture_a_corriger: "tour.atraiter.famille.facture_a_corriger",
  licence_sans_tarif: "tour.atraiter.famille.licence_sans_tarif",
  courriel_en_echec: "tour.atraiter.famille.courriel_en_echec",
  verification_depassee: "tour.atraiter.famille.verification_depassee",
  solde_crediteur: "tour.atraiter.famille.solde_crediteur",
  dossier_ferme_impaye: "tour.atraiter.famille.dossier_ferme_impaye",
  releve_partiel: "tour.atraiter.famille.releve_partiel",
  licence_sans_societe: "tour.atraiter.famille.licence_sans_societe",
  licence_sans_titulaire: "tour.atraiter.famille.licence_sans_titulaire",
  licence_toutes_archivees: "tour.atraiter.famille.licence_toutes_archivees",
  demande_sans_societe: "tour.atraiter.famille.demande_sans_societe",
  echeance_hors_fenetre: "tour.atraiter.famille.echeance_hors_fenetre",
  perimetre_coupe_pme: "tour.atraiter.famille.perimetre_coupe_pme",
  perimetre_coupe_cabinets: "tour.atraiter.famille.perimetre_coupe_cabinets",
  courriel_transactionnel_abandonne: "tour.atraiter.famille.courriel_transactionnel_abandonne",
  notification_inconnue: "tour.atraiter.famille.notification_inconnue",
  societe_sans_licence: "tour.atraiter.famille.societe_sans_licence",
  notification_sans_destinataire: "tour.atraiter.famille.notification_sans_destinataire",
  echeance_sans_fuseau: "tour.atraiter.famille.echeance_sans_fuseau",
  courriel_bloque: "tour.atraiter.famille.courriel_bloque",
  recharge_automatique_inoperante: "tour.atraiter.famille.recharge_automatique_inoperante",
  notification_paiement_rejetee: "tour.atraiter.famille.notification_paiement_rejetee",
  reglage_manquant_emetteur: "tour.atraiter.famille.reglage_manquant_emetteur",
  reglage_manquant_banque: "tour.atraiter.famille.reglage_manquant_banque",
  reglage_manquant_paiement: "tour.atraiter.famille.reglage_manquant_paiement",
  reglage_manquant_facturation_pme: "tour.atraiter.famille.reglage_manquant_facturation_pme",
};

/**
 * Un réglage qui manque (base neuve ou remise à zéro) n'a pas de porte dans cette liste : il se règle
 * dans sa section de la tour, où l'écran mène. La ligne disparaît dès que le réglage est en vigueur.
 * Un solde se rembourse dans la section des factures, où il se lit avec sa provenance.
 */
const SECTION_DU_REGLAGE: Partial<Record<string, CleDeSection>> = {
  solde_crediteur: "factures",
  reglage_manquant_emetteur: "emetteur",
  reglage_manquant_banque: "factures",
  reglage_manquant_paiement: "paiement",
  reglage_manquant_facturation_pme: "facturation",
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
  | "prolonger"
  | "constater_virement"
  | "rattacher"
  | "designer_titulaire"
  | "ouvrir_licence"
  | "echeance_demander"
  | "echeance_en_pertes"
  | "rouvrir"
  | "rattraper"
  | "courriel_transmettre"
  | "passer_outre"
  | "respecter"
  | "notification_constatee"
  | "notification_sans_argent"
  | "clore"
  | "reprogrammer"
  | "clore_descente"
  | "reposter"
  | "retirer_demande"
  | "suspendre"
  | "resilier"
  | "reactiver_societe"
  | "regler_verification"
  | "garder_l_abonnement"
  | "arreter_l_abonnement"
  | "valider_l_avoir"
  | "refuser_l_avoir"
  | "retirer_l_avoir";

/** Ce que la porte prend en plus du motif : chaque champ a son libellé (`tour.atraiter.<champ>`). */
type Champ =
  | "reference"
  | "unites"
  | "montant"
  | "date"
  | "jusqu_au"
  | "arret_le"
  | "societe"
  | "titulaire"
  | "rattrapage"
  | "par_jour"
  | "decouvertes";

/** Les champs qui ne prennent que des chiffres. */
const ENTIERS: ReadonlySet<Champ> = new Set(["unites", "rattrapage", "par_jour", "decouvertes"]);
/** Les champs qui prennent un jour. */
const JOURS: ReadonlySet<Champ> = new Set(["date", "jusqu_au", "arret_le"]);

const CHAMPS_DU_GESTE: Partial<Record<Geste, readonly Champ[]>> = {
  rembourser: ["reference"],
  constater: ["reference", "unites"],
  prolonger: ["jusqu_au"],
  constater_virement: ["montant", "date", "reference"],
  rattacher: ["societe"],
  designer_titulaire: ["titulaire"],
  rouvrir: ["rattrapage"],
  regler_verification: ["par_jour", "decouvertes"],
  arreter_l_abonnement: ["arret_le"],
};

/**
 * Les gestes qui disent leur effet en une ligne avant d'être confirmés (licences sans société servie,
 * 6 décembre 2026) : la clé `tour.atraiter.effet.<geste>`.
 */
const EFFET: Partial<Record<Geste, MessageKey>> = {
  retirer_demande: "tour.atraiter.effet.retirer_demande",
  suspendre: "tour.atraiter.effet.suspendre",
  resilier: "tour.atraiter.effet.resilier",
  reactiver_societe: "tour.atraiter.effet.reactiver_societe",
  rattacher: "tour.atraiter.effet.rattacher",
  regler_verification: "tour.atraiter.effet.regler_verification",
  garder_l_abonnement: "tour.atraiter.effet.garder_l_abonnement",
  arreter_l_abonnement: "tour.atraiter.effet.arreter_l_abonnement",
  valider_l_avoir: "tour.atraiter.effet.valider_l_avoir",
};

/**
 * Une licence qu'aucune société ne sert se solde aussi par la suspension ou la résiliation, quelle que
 * soit la porte qui l'a listée (l'échec du passage, ou la licence vue sans société).
 */
const GESTES_DE_LA_FAMILLE: Partial<Record<string, readonly Geste[]>> = {
  licence_sans_societe: ["suspendre", "resilier"],
};

/**
 * Une demande d'avoir se tranche en connaissance de cause : aucun geste tant que son détail n'est pas
 * lu. Celle d'un autre se valide ou se refuse, la sienne se retire.
 */
function gestesDeLAvoir(demande: AvoirAValider | undefined): Geste[] {
  if (!demande) return [];
  return demande.demandee_par_moi ? ["retirer_l_avoir"] : ["valider_l_avoir", "refuser_l_avoir"];
}

/** L'effet d'un geste, dit avant sa validation : une facture corrigée peut attendre le règlement. */
function effetDe(geste: Geste, demande: AvoirAValider | undefined): MessageKey | undefined {
  return geste === "valider_l_avoir" && demande?.suite === "remplacee"
    ? "tour.atraiter.effet.valider_l_avoir_remplacee"
    : EFFET[geste];
}

/** Les gestes que la porte d'une ligne offre : d'après la porte nommée par la base, jamais devinés. */
function gestesDe(l: LigneATraiter, demande: AvoirAValider | undefined): Geste[] {
  if (l.porte === "plateforme.avoir_valider") return gestesDeLAvoir(demande);
  return [...gestesDeLaPorte(l), ...(GESTES_DE_LA_FAMILLE[l.famille] ?? [])];
}

function gestesDeLaPorte(l: LigneATraiter): Geste[] {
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
    case "plateforme.demande_prolonger":
      return ["prolonger"];
    case "plateforme.virement_constater":
      return ["constater_virement"];
    case "plateforme.licence_rattacher":
      return ["rattacher"];
    case "plateforme.demande_retirer":
      return ["retirer_demande"];
    case "plateforme.licence_resilier":
      // Les sociétés sont toutes archivées : en réactiver une rend la licence servie.
      return l.societe ? ["reactiver_societe", "suspendre", "resilier"] : ["suspendre", "resilier"];
    case "plateforme.licence_designer_titulaire":
      return ["designer_titulaire"];
    case "plateforme.licence_ouvrir":
      return ["ouvrir_licence"];
    case "plateforme.echeance_demander":
      return ["echeance_demander", "echeance_en_pertes"];
    case "plateforme.facturation_auto_regler":
      return ["rouvrir", "rattraper"];
    case "plateforme.courriel_transmettre":
      return ["courriel_transmettre", "passer_outre", "respecter"];
    case "plateforme.notification_inconnue_classer":
      return ["notification_constatee", "notification_sans_argent"];
    case "plateforme.blocage_clore":
      return ["clore"];
    case "plateforme.notification_reposter":
      return ["reposter"];
    case "plateforme.descente_reprogrammer":
      // La reprise et la clôture sont deux gestes d'une même ligne : le choix est celui de la tour.
      return ["reprogrammer", "clore_descente"];
    case "plateforme.verification_matricules_regler":
      return ["regler_verification"];
    case "plateforme.avoir_suite_dire":
      return ["garder_l_abonnement", "arreter_l_abonnement"];
    default:
      return [];
  }
}

/** Le périmètre d'une ligne de coupure : la famille le dit (`perimetre_coupe_pme`, `…_cabinets`). */
const perimetreDe = (l: LigneATraiter): "pme" | "cabinets" =>
  l.famille.endsWith("_cabinets") ? "cabinets" : "pme";

/** Le jour (AAAA-MM-JJ) d'une échéance : la base le date à minuit UTC. */
const jourDe = (depuis: string | null) => (depuis ?? "").slice(0, 10);

type Valeurs = Record<Champ, string>;
const VIDES: Valeurs = {
  reference: "",
  unites: "",
  montant: "",
  date: "",
  jusqu_au: "",
  arret_le: "",
  societe: "",
  titulaire: "",
  rattrapage: "",
  par_jour: "",
  decouvertes: "",
};

export function LesChosesATraiter() {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const { retour, setRetour, echec, classe, role } = useRetour();
  const liste = useQuery({
    queryKey: CLE_DE_LA_LISTE,
    queryFn: () => office().tour.aTraiter(),
  });
  const avoirs = useQuery({
    queryKey: CLE_DES_AVOIRS,
    queryFn: () => office().tour.avoirsAValider(),
    enabled: (liste.data ?? []).some((l) => l.famille === "avoir_a_valider"),
  });
  const [ouvert, setOuvert] = useState<{ cle: string; geste: Geste } | null>(null);
  const [motif, setMotif] = useState("");
  const [v, setV] = useState<Valeurs>(VIDES);

  const agir = useMutation({
    mutationFn: async (a: { l: LigneATraiter; geste: Geste }) => {
      const tour = office().tour;
      const id = a.l.objet_id;
      const m = motif.trim();
      switch (a.geste) {
        case "reprendre":
          return tour.paiementReprendre(id, m);
        case "rembourser":
          return tour.paiementRembourser(id, v.reference.trim(), m);
        case "mettre_en_solde":
          return tour.paiementTrancherAnomalie(id, "mettre_en_solde", m, null, null);
        case "constater":
          return tour.paiementConstater(id, v.reference.trim(), v.unites.trim(), m);
        case "reposer":
          return tour.demandeReposer(id, m);
        case "clore":
          return tour.blocageClore(a.l.famille, id, m);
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
        case "prolonger":
          return tour.demandeProlonger(id, v.jusqu_au, m);
        case "constater_virement":
          return tour.virementConstater(
            id,
            montantTape(v.montant, 3) ?? "",
            v.date,
            v.reference.trim(),
            m,
          );
        case "rattacher":
          return tour.licenceRattacher(id, v.societe.trim(), m);
        case "ouvrir_licence":
          return tour.licenceOuvrir(id, m);
        case "designer_titulaire":
          return tour.licenceDesignerTitulaire(id, v.titulaire.trim(), m);
        case "echeance_demander":
          return tour.echeanceDemander(id, jourDe(a.l.depuis), m);
        case "echeance_en_pertes":
          return tour.echeancePasserEnPertes(id, jourDe(a.l.depuis), m);
        case "rouvrir":
          return tour.reglerFacturationAuto(perimetreDe(a.l), true, Number(v.rattrapage), m);
        case "rattraper":
          return tour.facturationRattraper(perimetreDe(a.l), m);
        case "courriel_transmettre":
          return tour.courrielTransmettre(id, m);
        case "passer_outre":
          return tour.reglerTransactionnel(id, true, m);
        case "respecter":
          return tour.reglerTransactionnel(id, false, m);
        case "notification_constatee":
          return tour.notificationInconnueClasser(id, "constatee", m);
        case "notification_sans_argent":
          return tour.notificationInconnueClasser(id, "sans_argent", m);
        case "retirer_demande":
          return tour.demandeRetirer(id, m);
        case "suspendre":
          return tour.suspendre(id, m);
        case "resilier":
          return tour.licenceResilier(id, m);
        case "reactiver_societe":
          return tour.reactiverOrganisation(a.l.societe ?? "", m);
        case "regler_verification":
          return tour.reglerVerifications(id, Number(v.par_jour), Number(v.decouvertes), m);
        case "garder_l_abonnement":
          return tour.avoirSuiteDire(id, "geste", null, m);
        case "arreter_l_abonnement":
          return tour.avoirSuiteDire(id, "arret", v.arret_le, m);
        case "valider_l_avoir":
          return tour.validerAvoir(id, m);
        case "refuser_l_avoir":
        case "retirer_l_avoir":
          return tour.refuserAvoir(id, m);
      }
    },
    onSuccess: async () => {
      setRetour(t("tour.atraiter.fait"));
      setOuvert(null);
      setMotif("");
      setV(VIDES);
      await qc.invalidateQueries({ queryKey: CLE_DE_LA_LISTE });
      await qc.invalidateQueries({ queryKey: CLE_DU_COMPTEUR });
      await qc.invalidateQueries({ queryKey: CLE_LICENCES });
      // Un avoir émis d'ici change ce que la section des factures montre.
      await qc.invalidateQueries({ queryKey: ["tour-factures-emises"] });
      await qc.invalidateQueries({ queryKey: ["tour-soldes-crediteurs"] });
      await qc.invalidateQueries({ queryKey: CLE_DU_TIMBRE });
    },
    onError: echec,
  });

  const phrase = retour ? (
    <p className={classe} role={role}>
      {retour}
    </p>
  ) : null;
  /** Un geste s'ouvre toujours vide : rien ne passe d'une ligne, ni d'un geste, à l'autre. */
  const ouvrir = (suite: { cle: string; geste: Geste } | null) => {
    setOuvert(suite);
    setMotif("");
    setV(VIDES);
    setRetour(null);
  };

  const lignes = liste.data ?? [];
  // La cause est une clé ; une clé qui cite des valeurs se lit avec elles.
  const dire = (cle: string) => {
    const lu = lireUnRefus(cle);
    return t(lu.cle as MessageKey, lu.valeurs);
  };
  return (
    <div className={CARTE} data-a-traiter>
      <h2 className={TITRE}>{t("tour.atraiter.titre")}</h2>
      <p className={TEXTE}>{t("tour.atraiter.aide")}</p>
      <LectureEnEchec lectures={[liste, avoirs]} ou={`${OU}/a-traiter`} />
      {liste.isSuccess && lignes.length === 0 ? (
        <p className={TEXTE} role="status">
          {t("tour.atraiter.aucun")}
        </p>
      ) : null}
      <ul className="divide-y divide-border">
        {lignes.map((l) => {
          const cle = `${l.famille}:${l.objet_id}`;
          const estUnAvoir = l.famille === "avoir_a_valider";
          const demande = estUnAvoir
            ? avoirs.data?.find((a) => a.demande_id === l.objet_id)
            : undefined;
          const gestes = gestesDe(l, demande);
          const geste = ouvert?.cle === cle ? ouvert.geste : null;
          const effet = geste ? effetDe(geste, demande) : undefined;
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
                      {t("tour.atraiter.cause")} : {dire(l.cle_du_refus)}
                    </span>
                  ) : null}
                  {demande ? <LAvoirAValider demande={demande} depuis={l.depuis} /> : null}
                  {l.depuis && !demande ? (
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
                  <span className="font-mono text-[13px] text-foreground">
                    <bdi dir="ltr">
                      {montantEtDevise(montant(l.montant, locale), l.devise ?? "")}
                    </bdi>
                    {estUnAvoir ? ` ${t("tour.atraiter.avoir.ht")}` : null}
                  </span>
                ) : null}
                <span className="flex flex-wrap gap-2">
                  {SECTION_DU_REGLAGE[l.famille] ? (
                    <Link
                      to="/tour/$section"
                      params={{ section: SECTION_DU_REGLAGE[l.famille]! }}
                      className={`${SECONDAIRE} inline-flex min-h-11 items-center`}
                      data-regler-dans={SECTION_DU_REGLAGE[l.famille]}
                    >
                      {t("tour.atraiter.regler_dans_la_section")}
                    </Link>
                  ) : estUnAvoir && !demande ? null : gestes.length === 0 ? (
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
                        onClick={() => ouvrir(geste === g ? null : { cle, geste: g })}
                      >
                        {t(`tour.atraiter.geste.${g}` as MessageKey)}
                      </button>
                    ))
                  )}
                </span>
              </div>
              {demande?.demandee_par_moi ? (
                <p className={`${TEXTE} mt-1`}>{t("tour.atraiter.avoir.un_autre")}</p>
              ) : null}
              {geste ? (
                <div className="mt-2 flex flex-col gap-2">
                  {effet ? (
                    <p className="text-[13px] font-medium text-foreground" data-effet={geste}>
                      {t(effet)}
                    </p>
                  ) : null}
                  {(CHAMPS_DU_GESTE[geste] ?? []).map((c) => (
                    <label key={c} className={TEXTE}>
                      {t(`tour.atraiter.${c}` as MessageKey)}
                      <input
                        value={v[c]}
                        onChange={(e) =>
                          setV({
                            ...v,
                            [c]: ENTIERS.has(c)
                              ? e.target.value.replace(/\D/g, "")
                              : e.target.value,
                          })
                        }
                        type={JOURS.has(c) ? "date" : "text"}
                        inputMode={
                          ENTIERS.has(c) ? "numeric" : c === "montant" ? "decimal" : undefined
                        }
                        className={`${CHAMP} mt-1 min-h-11 w-full`}
                        dir="ltr"
                      />
                    </label>
                  ))}
                  <input
                    value={motif}
                    onChange={(e) => setMotif(e.target.value)}
                    placeholder={t("common.motif")}
                    aria-label={t("common.motif")}
                    className={`${CHAMP} min-h-11`}
                  />
                  <button
                    type="button"
                    className={`${BOUTON} min-h-11 self-start`}
                    disabled={
                      agir.isPending ||
                      motif.trim() === "" ||
                      (CHAMPS_DU_GESTE[geste] ?? []).some((c) =>
                        c === "montant" ? montantTape(v[c], 3) === null : v[c].trim() === "",
                      )
                    }
                    onClick={() => agir.mutate({ l, geste })}
                  >
                    {t("tour.atraiter.valider")}
                  </button>
                  {phrase}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {ouvert === null ? phrase : null}
    </div>
  );
}
