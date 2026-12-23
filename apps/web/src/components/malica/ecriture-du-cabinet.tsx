/**
 * L'écriture d'une pièce, côté comptable (« Malica sans blocage », maquette
 * « Pièce côté comptabilité », validée le 28 octobre 2026).
 *
 * Le défaut qui l'a fait naître, relevé sur staging le 29 octobre : sur une
 * pièce au montant illisible, l'écran disait « Lue — le client n'a pas
 * confirmé », éteignait « Inscrire » (le Socle ne proposait rien) et
 * proposait de « Demander au client de confirmer ». Le comptable ne pouvait
 * rien faire. Le client ne confirme plus rien ; rien ne bloque.
 *
 * Une table, toujours modifiable — l'écriture prise en charge, sinon la
 * proposition du Socle, sinon des lignes à saisir. Deux gestes, côte à
 * côte : VALIDER (ou SAISIR l'écriture quand rien n'est proposé) et
 * RETOURNER au client. Validée telle que proposée : « validée » ; modifiée ou
 * saisie : « forcée », avec le nom et l'heure. Les explications sont dans le
 * i, jamais dans l'écran.
 */
import {
  controlerLaSaisie,
  ecartDeLaSaisie,
  type LigneSaisie,
} from "@malica/socle/ecriture-saisie";
import { critiquerLibelle } from "@malica/socle/engines/libelle";
import type {
  CompteDuPlan,
  Ecriture,
  OrigineDuSens,
  PropositionDePiece,
  RejetMotif,
} from "@malica/socle/ports/repositories";
import type { StatutCabinet, SuiviDEnvoi } from "@malica/socle/statut-d-envoi";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Check, ChevronDown, Plus, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import portraitMalica from "@/assets/malica.webp";

import { Aide } from "@/components/malica/aide";
import { TauxAChoisir } from "@/components/malica/taux-a-choisir";
import { AvoirARattacher } from "@/components/malica/avoir-a-rattacher";
import { CoursDeLaPiece } from "@/components/malica/cours-de-change";
import type { RetourEnvoye } from "@/components/malica/envoye";
import { RetournerAuClient } from "@/components/malica/retourner-au-client";
import { ListeDesComptes, SaisieDeCompte } from "@/components/malica/saisie-compte";
import { useI18n, type MessageKey } from "@/i18n";
import {
  ecritureDeDepart,
  originesDeDepart,
  inchangee,
  LIGNE_VIDE,
  relue,
  type EcritureEnSaisie,
} from "@/lib/ecriture-du-cabinet";
import { AffichageSignale } from "@/components/malica/affichage-signale";
import { TimbreAQualifier } from "@/components/malica/timbre-a-qualifier";
import { CLE_DE_LA_BIBLIOTHEQUE } from "@/hooks/use-impression";
import { usePeutSuperviser } from "@/hooks/use-mon-acces";
import { libelleDuControle } from "@/lib/champ-lisible";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { dateEnChiffres, montant } from "@/lib/lisible";
import { MOT_CABINET } from "@/lib/statut";
import { tauxOfferts } from "@/lib/taux-a-choisir";
import { office } from "@/verticals/malica-office/composition";

const OU = "components/malica/ecriture-du-cabinet";
/** Une seule liste du plan pour l'écran. */
const LISTE_DES_COMPTES = "plan-de-l-ecriture";
/** Ce qui retient le bouton d'inscrire, que le bouton cite. */
const RAISON_DU_BOUTON = "raison-de-l-inscription";

/** Ce que dit l'origine du sens, en mots (recette du 14 novembre 2026). */
const CLE_DE_L_ORIGINE = {
  declare: "cab.sens.origine.declare",
  lu: "cab.sens.origine.lu",
  confirme: "cab.sens.origine.confirme",
} as const satisfies Record<OrigineDuSens, MessageKey>;

/** Le libellé que le plan donne à ce compte — celui du cabinet d'abord. */
function libelleDuPlan(plan: readonly CompteDuPlan[], code: string): string | null {
  const comptes = plan.filter((c) => c.code === code.trim());
  return comptes.find((c) => c.origine === "cabinet")?.libelle ?? comptes[0]?.libelle ?? null;
}

/** L'endroit où la revue pose la barre des gestes, sous les deux colonnes. */
export const CIBLE_DES_GESTES = "gestes-de-la-revue";

export function EcritureDuCabinet({
  pieceId,
  clientId,
  statut,
  suivi,
  vivante,
  proposition,
  typeAEtablir,
  sens,
  dateLue,
  libellePropose,
  plan,
  decimales,
  motifs,
  codesDeTaxe,
  illisible,
  onRetournee,
  onInscrite,
  libre = null,
  typeActuel = null,
  recueLe = null,
  doutes = null,
  articlesLus = 0,
}: {
  pieceId: string;
  /** Le dossier du client : le journal du jour s'ouvre sur lui. */
  clientId: string;
  statut: StatutCabinet;
  suivi: SuiviDEnvoi | null;
  /** L'écriture vivante de la pièce, inscrite ; `null` s'il n'y en a pas. */
  vivante: Ecriture | null;
  /** Ce que le Socle propose, ou pourquoi il ne propose rien ; absent sans lecture. */
  proposition: PropositionDePiece | undefined;
  /** Le type de la pièce ne porte pas d'écriture, ou manque : le comptable le choisit (R2). */
  typeAEtablir: boolean;
  /**
   * Le sens (achat ou vente) est à trancher par le comptable : la lecture ne
   * le dit pas ou se contredit. `lu` : le sens lu, s'il y en a un. `null`
   * quand rien n'est à trancher.
   */
  sens: { lu: string | null } | null;
  /** La date lue sur la pièce, pour une écriture saisie. */
  dateLue: string | null;
  /** Le libellé que Malica compose pour cette pièce, pour une écriture saisie. */
  libellePropose: string | null;
  plan: readonly CompteDuPlan[];
  /** Les décimales de la devise, du pack ; `null` tant qu'on ne les a pas (R4). */
  decimales: number | null;
  motifs: readonly RejetMotif[];
  /** Les codes de taxe du pack, en vigueur, traduits : le choix d'une ligne. */
  codesDeTaxe: ReadonlyArray<{ code: string; label: string }>;
  /**
   * L'écriture prise en charge ne se lit pas comme une facture : la PME
   * garde sa lecture tant que le comptable ne l'a pas reprise.
   */
  illisible: boolean;
  onRetournee: (r: RetourEnvoye) => void;
  /** L'écriture vient d'être inscrite : la revue passe à la suite. */
  onInscrite?: () => void;
  /**
   * La pièce est d'un type sans proposition qui admet une écriture libre
   * (`ref.document_types.issue = 'libre'`, décision du 14 décembre 2026) : son type et le seul
   * journal que le référentiel lui donne. La proposition est grisée ; un interrupteur ouvre la
   * saisie, sinon la pièce se classe sans écriture.
   */
  libre?: { type: string; journal: string; ouverte?: boolean } | null;
  /** Le type de la pièce, tel qu'il est retenu : le sens allumé dans la carte « Sens ». */
  typeActuel?: string | null;
  /** Quand la pièce est arrivée : le second mois où l'écriture peut se classer. */
  recueLe?: string | null;
  /** Les doutes de lecture à régler, entre le classement et l'écriture (maquette de la revue). */
  doutes?: React.ReactNode;
  /** Le nombre d'articles de la lecture : le taux choisi s'y pose (`TauxAChoisir`). */
  articlesLus?: number;
}) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const peutSuperviser = usePeutSuperviser(clientId);
  const depart = ecritureDeDepart(vivante, proposition);
  // Une pièce en devise : l'origine de chaque ligne de départ, rang pour rang.
  const origines = originesDeDepart(vivante, proposition);
  const saisieDeDepart = (): EcritureEnSaisie =>
    depart.depart === "rien"
      ? {
          journal: libre?.journal ?? "",
          date: dateLue ?? "",
          libelle: libellePropose ?? "",
          lignes: [LIGNE_VIDE, LIGNE_VIDE],
        }
      : depart;
  const [saisie, setSaisie] = useState<EcritureEnSaisie>(saisieDeDepart);
  // L'écriture libre sur une pièce sans proposition : fermée tant que le comptable ne l'ouvre pas,
  // sauf sur une note justificative, établie pour elle.
  const [libreOuverte, setLibreOuverte] = useState(libre?.ouverte === true);
  /*
   * La saisie repart de ce qui existe dès que cela change : une autre
   * écriture prise en charge, une autre proposition (son empreinte). Revue
   * de #148 : un cours corrigé rafraîchissait la proposition, mais la saisie
   * gardait les montants convertis à l'ancien cours — ils ne correspondaient
   * plus à la proposition, et l'écriture partait « forcée », sans son cours.
   */
  // Le journal d'une écriture libre en fait partie : les types du référentiel peuvent arriver
  // après l'ouverture de l'écran, et la saisie prend alors leur journal (revue de #573).
  const cleDuDepart = `${vivante?.id ?? "-"}|${proposition?.ok ? (proposition.empreinte ?? "p") : "r"}|${libre?.journal ?? ""}`;
  const [departLu, setDepartLu] = useState(cleDuDepart);
  if (departLu !== cleDuDepart) {
    setDepartLu(cleDuDepart);
    setSaisie(saisieDeDepart());
    if (libre?.ouverte) setLibreOuverte(true);
  }
  const [type, setType] = useState("");
  const libreFermee = libre !== null && !libreOuverte && vivante === null;
  // La feuille de retour : un retour bloquant, ou un complément demandé (motifs d'avertissement).
  const [feuille, setFeuille] = useState<"retour" | "complement" | null>(null);
  // « Pas d'écriture » : le choix du type qui n'en porte pas, ouvert d'un geste.
  const [sansEcriture, setSansEcriture] = useState(false);
  const [typeSansEcriture, setTypeSansEcriture] = useState("");
  const [erreur, setErreur] = useState<string | null>(null);
  /*
   * Maquette « Malica Comptabilité », approuvée le 8 novembre 2026 : ce que
   * Malica propose se lit d'abord en une phrase et quelques lignes ; le
   * formulaire complet s'ouvre sur « Modifier ». Rien n'est retiré.
   */
  const [modifier, setModifier] = useState(false);
  const [ligneOuverte, setLigneOuverte] = useState<number | null>(null);
  const [tampon, setTampon] = useState(false);
  // L'écran peut disparaître pendant le tampon (le comptable passe à la pièce
  // suivante) : ce qui suit l'attente ne touche plus un écran démonté. Sans
  // cette garde, la fin du tampon arrivait après le démontage et, en épreuve,
  // après la fin de l'environnement (« window is not defined », 11 nov. 2026).
  // La garde ne retient que les mises à jour d'état : une première version
  // abandonnait toute la suite du tampon, dont le passage à la pièce suivante
  // (e2e cabinet, 11 nov. 2026).
  const monte = useRef(true);
  useEffect(() => {
    monte.current = true;
    return () => {
      monte.current = false;
    };
  }, []);

  const journaux = useQuery({
    queryKey: ["journaux", locale],
    queryFn: () => office().referential.journaux(locale),
    staleTime: 60 * 60 * 1000,
  });
  const types = useQuery({
    queryKey: ["types-document", locale],
    queryFn: () => office().referential.typesDeDocument(locale),
    // Toujours lu : « Pas d'écriture » propose les types qui n'en portent pas.
    staleTime: 60 * 60 * 1000,
  });
  /*
   * Les deux sens sont les types qui portent une écriture, lus au
   * référentiel. Celui que la lecture a lu passe en premier — le geste
   * principal, à gauche ; l'autre, de même taille, le contredit.
   */
  const sensPossibles = (types.data ?? [])
    .filter((d) => d.porteEcriture)
    .sort((a, b) => Number(b.code === sens?.lu) - Number(a.code === sens?.lu));

  const lignes = saisie.lignes.map(relue);
  const controle = decimales === null ? null : controlerLaSaisie(lignes, decimales);
  /** Ce qui manque pour équilibrer : prérempli dans « + Débit », « + Crédit » et « Équilibrer ». */
  const ecart = decimales === null ? null : ecartDeLaSaisie(lignes, decimales);
  /** Une ligne de plus, du côté choisi, préremplie de l'écart quand c'est le côté court. */
  const ajouterLigne = (cote: "debit" | "credit") =>
    setSaisie((s) => ({
      ...s,
      lignes: [...s.lignes, { ...LIGNE_VIDE, [cote]: ecart?.cote === cote ? ecart.montant : "" }],
    }));
  /**
   * Équilibrer : l'écart va sur la dernière ligne qui n'a encore aucun montant (un compte posé,
   * le montant à venir), sinon sur une ligne nouvelle. Le geste est visible, jamais automatique.
   */
  const equilibrer = () => {
    if (!ecart) return;
    setSaisie((s) => {
      const vides = s.lignes.flatMap((l, j) => (!l.debit.trim() && !l.credit.trim() ? [j] : []));
      const vide = vides.at(-1) ?? -1;
      if (vide === -1)
        return { ...s, lignes: [...s.lignes, { ...LIGNE_VIDE, [ecart.cote]: ecart.montant }] };
      return {
        ...s,
        lignes: s.lignes.map((l, j) => (j === vide ? { ...l, [ecart.cote]: ecart.montant } : l)),
      };
    });
  };
  const telleQuelle = decimales !== null && inchangee({ ...saisie, lignes }, depart, decimales);
  const prise = statut === "validee" || statut === "forcee";
  const deja = useQuery({
    queryKey: ["deja-comptabilisee", pieceId],
    queryFn: () => office().office.dejaComptabilisee(pieceId),
    enabled: !prise,
  });
  const doublon = prise ? null : (deja.data ?? null);
  /*
   * La maquette du 14 décembre 2026 montre l'écriture proposée directement modifiable, ligne à
   * ligne. Le résumé ne reste que pour une écriture déjà prise en charge : elle se relit avant
   * de se changer.
   */
  const resume =
    !modifier && (prise || vivante !== null) && depart.depart !== "rien" && telleQuelle;
  /*
   * Un compte que le plan du dossier ne connaît pas : la base refusera
   * l'écriture. « Forcer l'écriture » restait cliquable sous « Inconnu du plan
   * — la base refusera » (recette du 11 novembre 2026) ; il s'éteint et dit
   * pourquoi. Le plan pas encore chargé ne juge rien.
   */
  const horsPlan =
    plan.length === 0
      ? undefined
      : saisie.lignes
          .map((l) => l.account_code.trim())
          .find((code) => code !== "" && libelleDuPlan(plan, code) === null);
  /** Ce qui manque avant d'inscrire, dit par la même phrase que le refus du serveur. */
  const manque: string | null =
    controle === null
      ? t("common.loading")
      : doublon
        ? t("refus.ecriture.doublon")
        : horsPlan
          ? t("refus.ecriture.compte_hors_plan", { compte: horsPlan })
          : !saisie.journal
            ? t("refus.ecriture.journal")
            : !saisie.date
              ? t("cab.ecriture.date.manque")
              : !saisie.libelle.trim()
                ? t("cab.ecriture.libelle.manque")
                : typeAEtablir && !type
                  ? t("refus.inscription.type_inconnu")
                  : controle.defaut
                    ? t(`refus.ecriture.${controle.defaut}`)
                    : null;

  /*
   * Une saisie encore vierge (une écriture libre qui s'ouvre) : ce qui manque se lit comme un
   * guide, pas comme une faute. Le rouge vient dès que la saisie a commencé.
   */
  const vierge =
    // Le journal d'une écriture libre est posé par le référentiel : il ne dit pas qu'on a commencé.
    (!saisie.journal || libre !== null) &&
    saisie.lignes.every((l) => !l.account_code.trim() && !l.debit.trim() && !l.credit.trim());

  const relire = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["piece", pieceId] }),
      qc.invalidateQueries({ queryKey: ["ecritures", pieceId] }),
      qc.invalidateQueries({ queryKey: ["proposition", pieceId] }),
      qc.invalidateQueries({ queryKey: ["piece-audit", pieceId] }),
      qc.invalidateQueries({ queryKey: ["cab-queue"] }),
      qc.invalidateQueries({ queryKey: ["cab-clients"] }),
      // La chemise d'où l'on vient relit l'état de la pièce.
      qc.invalidateQueries({ queryKey: [CLE_DE_LA_BIBLIOTHEQUE] }),
    ]);
  /*
   * Telle que proposée — ou telle qu'inscrite par le client, du temps où il
   * confirmait encore, et pas encore prise en charge : le serveur valide,
   * « validée ». Changée ou saisie : la saisie part, relue — « forcée ».
   */
  const validation =
    telleQuelle && (depart.depart === "proposee" || (depart.depart === "inscrite" && !prise));
  const inscrire = useMutation({
    mutationFn: () =>
      validation
        ? // L'empreinte de la proposition affichée : le serveur inscrit celle-là,
          // ou refuse si elle a changé depuis (`refus.proposition.changee`).
          office().office.valider(
            pieceId,
            depart.depart === "proposee" && proposition?.ok
              ? (proposition.empreinte ?? null)
              : null,
          )
        : office().office.forcer({
            pieceId,
            journal: saisie.journal,
            date: saisie.date,
            libelle: saisie.libelle.trim(),
            lignes,
            typeDeDocument: libre ? libre.type : typeAEtablir ? type : null,
          }),
    onMutate: () => setErreur(null),
    onSuccess: async () => {
      setTampon(true);
      await new Promise((fin) => setTimeout(fin, 700));
      // Seul l'état de CET écran se garde : relire et passer à la suite valent
      // même s'il a été remplacé pendant le tampon.
      if (monte.current) setTampon(false);
      await relire();
      onInscrite?.();
    },
    onError: (e: unknown) => {
      if (monte.current) setErreur(texteDeLErreur(e, OU, t("common.error")));
    },
  });

  /*
   * « Pas d'écriture » : la pièce est classée sous un type qui ne porte pas d'écriture, et sort
   * de la file. Une écriture reste possible ensuite : prise en charge, elle passe avant.
   */
  const typesSansEcriture = (types.data ?? []).filter(
    (d) => !d.porteEcriture && (d.proposeALaCapture || d.proposeEnCorrection),
  );
  const classer = useMutation({
    mutationFn: () =>
      office().supervision.classerSansEcriture(pieceId, libre ? libre.type : typeSansEcriture),
    onMutate: () => setErreur(null),
    onSuccess: async () => {
      setSansEcriture(false);
      await relire();
      onInscrite?.();
    },
    onError: (e: unknown) => {
      if (monte.current) setErreur(texteDeLErreur(e, OU, t("common.error")));
    },
  });

  // Trancher le sens : une précision datée à son nom, puis le Socle rejuge.
  const trancher = useMutation({
    mutationFn: (code: string) => office().office.trancherLeSens(pieceId, code),
    onMutate: () => setErreur(null),
    onSuccess: relire,
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  const changerLigne = (index: number, patch: Partial<LigneSaisie>) =>
    setSaisie((s) => ({
      ...s,
      lignes: s.lignes.map((l, i) => {
        if (i !== index) return l;
        const suivante = { ...l, ...patch };
        // Le libellé suit le compte tant qu'il est celui du plan : il ne se
        // recopie pas à la main (`saisie-compte.tsx`).
        if (patch.account_code !== undefined) {
          const avant = libelleDuPlan(plan, l.account_code);
          if (!l.libelle.trim() || l.libelle === avant)
            suivante.libelle = libelleDuPlan(plan, patch.account_code) ?? "";
        }
        return suivante;
      }),
    }));

  /*
   * Deux gestes vers le client, comme la maquette : retourner la pièce (un motif bloquant) ou
   * demander un complément (un motif d'avertissement : un justificatif, une imputation à revoir).
   * Le référentiel des motifs dit la gravité ; sans motif d'un côté, le retour les garde tous.
   */
  const motifsDuComplement = motifs.filter((m) => m.severity === "avertissement");
  const motifsBloquants = motifs.filter((m) => m.severity !== "avertissement");
  const motifsDuRetour = motifsBloquants.length > 0 ? motifsBloquants : motifs;
  const enDate = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00`);
  const jourMois = (iso: string) =>
    new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit" }).format(enDate(iso));
  const moisLong = (iso: string) =>
    new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(enDate(iso));
  const moisSeul = (iso: string) =>
    new Intl.DateTimeFormat(locale, { month: "long" }).format(enDate(iso));
  /** Le mois de la pièce, et celui de son arrivée s'il diffère : les deux classements possibles. */
  const moisPossibles = [dateLue, recueLe]
    .filter((d): d is string => Boolean(d))
    .map((d) => d.slice(0, 10))
    .filter((d, i, tous) => tous.findIndex((x) => x.slice(0, 7) === d.slice(0, 7)) === i);
  /** Les lignes venues de la proposition portent leur taux ; une ligne ajoutée le choisit. */
  const lignesDeDepart = depart.depart === "rien" ? 0 : depart.lignes.length;
  /*
   * La barre des gestes va sous les deux colonnes quand l'écran lui garde sa place ; ailleurs
   * (une épreuve, un autre écran), elle reste sous l'écriture.
   */
  const [cible, setCible] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const ici = document.getElementById(CIBLE_DES_GESTES);
    if (ici !== cible) setCible(ici);
  }, [cible]);
  const enBarre = (barre: React.ReactNode) => (cible ? createPortal(barre, cible) : barre);
  /** Ce que le moteur a vérifié sur la saisie : l'équilibre, les taux, l'absence de doublon. */
  const preuves = [
    t("cab.ecriture.equilibree"),
    ...[...new Set(lignes.map((l) => l.tax_code).filter((c): c is string => !!c))].map(
      (c) => codesDeTaxe.find((x) => x.code === c)?.label ?? c,
    ),
    ...(deja.isSuccess && !doublon ? [t("cab.ecriture.preuve.sans_doublon")] : []),
  ];
  const heure = (iso: string) =>
    new Intl.DateTimeFormat(locale, {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  // Un libellé encore vide n'appelle pas de remarque : « ce qui manque » le dit déjà.
  const remarques = saisie.libelle.trim() ? critiquerLibelle(saisie.libelle) : [];
  // Le bouton dit ce qui partira : la proposition telle quelle se valide ;
  // une ligne changée, c'est forcer — avec son nom.
  const principal =
    depart.depart === "rien"
      ? t("cab.ecriture.saisir")
      : validation
        ? t("cab.ecriture.valider")
        : t("cab.ecriture.forcer");

  return (
    <section className="space-y-3" aria-labelledby="ecriture-du-cabinet">
      {/*
       * D'où vient le sens que la proposition retient (recette du 14 novembre 2026) : une
       * déclaration de la PME, une lecture, ou une confirmation. La comptabilité le change ici,
       * tant que rien n'est inscrit : le même geste que le sens à trancher.
       */}
      {proposition?.sensOrigine && vivante === null ? (
        <div className="cb-ecr-sens">
          <span className="cb-surtitre-maj">{t("cab.sens.court")}</span>
          <div className="cb-seg" role="group" aria-label={t("cab.sens.origine.changer")}>
            {sensPossibles.map((d) => (
              <button
                key={d.code}
                type="button"
                aria-pressed={d.code === typeActuel}
                disabled={trancher.isPending || inscrire.isPending}
                onClick={() => d.code !== typeActuel && trancher.mutate(d.code)}
              >
                {d.libelle}
              </button>
            ))}
          </div>
          <span className="cb-ecr-sens-note">{t(CLE_DE_L_ORIGINE[proposition.sensOrigine])}</span>
        </div>
      ) : null}

      {sens && proposition && !proposition.ok ? (
        <div className="space-y-2.5 border border-signal-warn bg-card px-3.5 py-3">
          <p id="sens-a-trancher" className="flex items-center text-[14px] font-semibold">
            {t("cab.sens.titre")}
            <Aide
              titre={t("cab.sens.titre")}
              paragraphes={[
                { texte: t("cab.sens.aide.pourquoi") },
                { texte: t("cab.sens.aide.trace") },
                { texte: t("cab.sens.aide.forcer") },
                // La raison du Socle, telle qu'il l'a posée.
                { texte: proposition.raison },
              ]}
            />
          </p>
          <div className="grid grid-cols-2 gap-2.5" role="group" aria-labelledby="sens-a-trancher">
            {sensPossibles.map((d, i) => (
              <button
                key={d.code}
                type="button"
                disabled={trancher.isPending || inscrire.isPending}
                onClick={() => trancher.mutate(d.code)}
                className={
                  i === 0
                    ? "min-h-[48px] border border-foreground bg-foreground px-4 text-[14px] font-semibold text-background hover:bg-background hover:text-foreground disabled:opacity-50"
                    : "min-h-[48px] border border-border bg-card px-4 text-[14px] font-semibold hover:bg-accent disabled:opacity-50"
                }
              >
                {d.libelle}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {/*
       * Une pièce en devise : le cours qui manque, à saisir en un geste, ou
       * celui que l'écriture proposée applique, à corriger. Une écriture
       * inscrite porte le sien : rien à saisir ici.
       */}
      {vivante === null ? (
        <>
          <CoursDeLaPiece pieceId={pieceId} proposition={proposition} onRejugee={relire} />
          {/* Un avoir : sa facture d'origine, à rattacher en un geste. */}
          <AvoirARattacher pieceId={pieceId} proposition={proposition} onRattachee={relire} />
          {/* Un avoir qui imprime un timbre : il se qualifie avant toute validation. */}
          <TimbreAQualifier pieceId={pieceId} proposition={proposition} onQualifie={relire} />
          {/* Des taux de même valeur que la pièce ne sépare pas : le comptable en choisit un. */}
          <TauxAChoisir
            pieceId={pieceId}
            proposition={proposition}
            articlesLus={articlesLus}
            codesDeTaxe={codesDeTaxe}
            onChoisi={relire}
          />
        </>
      ) : null}

      {sens && proposition && !proposition.ok ? null : depart.depart === "rien" &&
        proposition &&
        !proposition.ok &&
        proposition.raisonCode !== "taux_de_change" &&
        proposition.raisonCode !== "facture_d_origine" &&
        tauxOfferts(proposition, articlesLus).length === 0 ? (
        proposition.raisonCode === "date_hors_referentiel" ? (
          /*
           * Une date hors de tout pack — le plus souvent mal lue : une alerte
           * à vérifier, dite dans la langue de la personne, la date citée.
           */
          <p
            role="status"
            className="flex items-center border border-signal-warn bg-card px-3.5 py-2.5 text-[13.5px] text-signal-warn"
          >
            {t("cab.ecriture.date_hors_referentiel")}
            <Aide
              titre={t("cab.ecriture.date_hors_referentiel")}
              paragraphes={[
                {
                  texte: t("cab.ecriture.date_hors_referentiel.aide", {
                    date: dateEnChiffres(proposition.dateHorsReferentiel ?? "", locale),
                  }),
                },
              ]}
            />
          </p>
        ) : (
          <p className="flex items-center border border-signal-stop bg-card px-3.5 py-2.5 text-[13.5px] text-signal-stop">
            {t("cab.ecriture.rien")}
            <Aide
              titre={t("cab.ecriture.rien.pourquoi")}
              /*
               * La raison vient du serveur, en français, et porte les motifs des contrôles :
               * une seule phrase, construite là où le jugement est posé. Elle va dans le i
               * seulement (maquette validée du 23 décembre 2026 : moins de texte à l'écran).
               */
              paragraphes={[{ texte: proposition.raison }]}
            />
          </p>
        )
      ) : null}

      <h2 id="ecriture-du-cabinet" className="sr-only">
        {t("cab.ecriture.titre")}
      </h2>

      {/* Une écriture ancienne que le dernier jugement met en défaut : on le dit avant Valider. */}
      {vivante !== null &&
      !prise &&
      proposition?.ok === false &&
      (proposition.verdictCode === "anomalie" || proposition.verdictCode === "rejet") ? (
        <p
          role="status"
          className="flex items-center border border-signal-warn bg-card px-3.5 py-2.5 text-[13px]"
        >
          {t("cab.ecriture.aRevoir")}
          {/* Les codes des contrôles, traduits : `raison` est une phrase française (R12). */}
          {(proposition.controlesEnDefaut ?? []).length > 0 ? (
            <Aide
              titre={t("cab.ecriture.aRevoir")}
              paragraphes={(proposition.controlesEnDefaut ?? []).map((code) => ({
                texte: libelleDuControle(code, t),
              }))}
            />
          ) : null}
        </p>
      ) : null}

      {illisible ? (
        <p
          role="status"
          className="flex items-center border border-signal-warn bg-card px-3.5 py-2.5 text-[13px] text-signal-warn"
        >
          {t("cab.ecriture.illisible")}
          <Aide
            titre={t("cab.ecriture.illisible")}
            paragraphes={[{ texte: t("cab.ecriture.illisible.aide") }]}
          />
        </p>
      ) : null}

      {/*
       * Ce que la proposition porte en réserve : la nature d'une vente que le
       * Socle n'a pas prouvée (le compte de repli), un timbre au tarif d'une
       * catégorie d'émetteur que rien ne confirme, ou le mois de TVA à vérifier. Un mot ; le détail dans le i.
       */}
      {vivante === null && proposition?.ok
        ? (proposition.reserves ?? []).map((r) => (
            <p
              key={r.code}
              role="status"
              className="flex items-center border border-signal-warn bg-card px-3.5 py-2.5 text-[13px] text-signal-warn"
            >
              {t(`cab.ecriture.reserve.${r.code}`)}
              <Aide
                titre={t(`cab.ecriture.reserve.${r.code}`)}
                paragraphes={[
                  r.code === "categorie_d_emetteur"
                    ? {
                        texte: t(`cab.ecriture.reserve.${r.code}.aide`, {
                          montant: montant(r.montant, locale),
                        }),
                      }
                    : { texte: t(`cab.ecriture.reserve.${r.code}.aide`) },
                  // Le mois de TVA dit pourquoi il est à vérifier.
                  ...(r.code === "mois_de_tva"
                    ? [{ texte: t(`cab.ecriture.reserve.mois_de_tva.${r.raison}`) }]
                    : []),
                  ...("articles" in r && r.articles.length > 0
                    ? [
                        {
                          texte: t("cab.ecriture.reserve.articles", {
                            articles: r.articles.join(" · "),
                          }),
                        },
                      ]
                    : []),
                ]}
              />
            </p>
          ))
        : null}
      {vivante === null && proposition?.ok && proposition.avoir?.traitement ? (
        <p role="status" className="flex items-center text-[12.5px] font-medium">
          {t(`cab.avoir.${proposition.avoir.traitement}`)}
          <Aide titre={t("cab.avoir.titre")} paragraphes={[{ texte: t("cab.avoir.aide") }]} />
        </p>
      ) : null}

      {suivi?.prise && suivi.priseLe ? (
        <p role="status" className="text-[12.5px] font-medium text-signal-ok">
          {t("cab.ecriture.prise", {
            statut: t(MOT_CABINET[suivi.prise]),
            par: suivi.prisePar ?? "",
            quand: heure(suivi.priseLe),
          })}
        </p>
      ) : null}

      {doublon ? (
        <div className="cab-monte space-y-2 rounded-xl border border-signal-warn bg-card px-4 py-3">
          <p className="text-[15px] font-semibold">{t("cab.ecriture.doublon.titre")}</p>
          <p className="text-[14px] leading-snug">
            {t("cab.ecriture.doublon.texte", {
              numero: doublon.numero,
              montant: doublon.ttc ? montant(doublon.ttc, locale) : "—",
            })}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setFeuille("retour")}
              disabled={statut === "retournee"}
              className="min-h-[44px] rounded-full bg-foreground px-4 text-[14px] font-semibold text-background disabled:opacity-50"
            >
              {t("cab.ecriture.doublon.ecarter")}
            </button>
            <Link
              to="/cabinet/piece/$pieceId"
              params={{ pieceId: doublon.pieceId }}
              className="inline-flex min-h-[44px] items-center rounded-full border border-border bg-card px-4 text-[14px]"
            >
              {t("cab.ecriture.doublon.comparer")}
            </Link>
          </div>
        </div>
      ) : null}

      {/*
       * Le classement, comme la maquette : le mois et le journal où l'écriture va, proposés par
       * Malica. Quand la pièce est reçue un autre mois que sa date, les deux mois se choisissent ;
       * en choisir un pose la date de l'écriture (elle part alors « forcée », avec son nom).
       */}
      {depart.depart === "proposee" && vivante === null && saisie.date ? (
        <div className="cb-ecr-classement">
          <div className="cb-ecr-tete">
            <span className="cb-surtitre-maj">{t("cab.ecriture.classement")}</span>
            <span>
              {[
                dateLue ? t("cab.ecriture.dateFacture", { date: jourMois(dateLue) }) : null,
                recueLe ? t("cab.jour.recueLe", { date: jourMois(recueLe) }) : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </div>
          <div className="cb-ecr-classement-ligne">
            <span className="cb-ecr-destination">
              {moisLong(saisie.date)} ›{" "}
              {(journaux.data ?? []).find((j) => j.code === saisie.journal)?.libelle ??
                saisie.journal}
            </span>
            {telleQuelle ? (
              <span className="cb-etiq" data-ton="az">
                <img src={portraitMalica} alt="" className="cb-ecr-malica" />
                {t("cab.ecriture.proposeParMalica")}
              </span>
            ) : null}
            {moisPossibles.length > 1 ? (
              <span className="cb-ecr-mois" role="group" aria-label={t("cab.ecriture.classement")}>
                {moisPossibles.map((iso) => (
                  <button
                    key={iso}
                    type="button"
                    aria-pressed={saisie.date.slice(0, 7) === iso.slice(0, 7)}
                    onClick={() => setSaisie((x) => ({ ...x, date: iso }))}
                  >
                    {moisSeul(iso)}
                  </button>
                ))}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {vivante === null ? doutes : null}

      {libre !== null && vivante === null ? (
        <div className="cb-carte space-y-3 px-4 py-3.5">
          <div
            className={`space-y-1 rounded-xl border border-border bg-muted/40 px-3.5 py-3 ${libreOuverte ? "opacity-50" : "opacity-70"}`}
          >
            <p className="text-[14px] font-semibold">{t("cab.libre.titre")}</p>
            <p className="text-[13px] text-muted-foreground">{t("cab.libre.pourquoi")}</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={libreOuverte}
            onClick={() => setLibreOuverte((o) => !o)}
            className="flex min-h-[44px] w-full items-center gap-3 rounded-xl bg-muted/40 px-3.5 text-start"
          >
            <span
              aria-hidden
              className={`relative h-[22px] w-9 flex-none rounded-full ${libreOuverte ? "bg-signal-ok" : "bg-border"}`}
            >
              <span
                className={`absolute top-[2px] h-[18px] w-[18px] rounded-full bg-white ${libreOuverte ? "start-4" : "start-[2px]"}`}
              />
            </span>
            <span className="flex flex-col">
              <span className="text-[14px]">{t("cab.libre.ouvrir")}</span>
              <span className="text-[12px] text-muted-foreground">
                {t("cab.libre.journal", { journal: libre.journal })}
              </span>
            </span>
          </button>
        </div>
      ) : null}

      {libreFermee ? null : resume ? (
        <div className="cab-monte space-y-3">
          <div className="flex items-start gap-3">
            <img
              src={portraitMalica}
              alt=""
              className="h-10 w-10 shrink-0 rounded-full object-cover"
            />
            <div className="min-w-0">
              <p className="text-[12px] text-muted-foreground">
                {t(
                  depart.depart === "proposee"
                    ? "cab.ecriture.malica_propose"
                    : "cab.ecriture.inscrite",
                )}
              </p>
              <p className="text-[17px] font-semibold leading-snug [overflow-wrap:anywhere]">
                {saisie.libelle}
              </p>
            </div>
          </div>
          {controle && !controle.defaut ? (
            <ul className="flex flex-wrap gap-1.5" aria-label={t("cab.ecriture.preuves")}>
              {preuves.map((preuve, i) => (
                <li
                  key={preuve}
                  style={{ animationDelay: `${120 + i * 90}ms` }}
                  className="cab-preuve inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-[12px] font-medium"
                >
                  <Check className="h-3 w-3 text-signal-ok" aria-hidden />
                  {preuve}
                </li>
              ))}
            </ul>
          ) : null}
          <div className="relative overflow-hidden rounded-xl border border-border bg-card">
            <ul>
              {lignes.map((l, i) => {
                const auCredit = Number(l.credit || "0") > 0;
                const ouverte = ligneOuverte === i;
                const nom = l.libelle || libelleDuPlan(plan, l.account_code) || "";
                return (
                  <li
                    key={i}
                    className="cab-ligne border-b border-border last:border-b-0"
                    style={{ animationDelay: `${60 + i * 70}ms` }}
                  >
                    <button
                      type="button"
                      aria-expanded={ouverte}
                      onClick={() => setLigneOuverte(ouverte ? null : i)}
                      className="flex min-h-[56px] w-full items-center gap-3 py-2.5 pe-3 text-start hover:bg-accent"
                      style={{ paddingInlineStart: auCredit ? 32 : 14 }}
                    >
                      <span className="num w-[52px] shrink-0 text-[13px] text-muted-foreground">
                        {l.account_code}
                      </span>
                      <span className="min-w-0 flex-1 text-[14px] leading-tight [overflow-wrap:anywhere]">
                        {nom}
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        {t(auCredit ? "cab.ecriture.credit_court" : "cab.ecriture.debit_court")}
                      </span>
                      <span
                        className="num w-[92px] shrink-0 text-end text-[14px] font-medium"
                        dir="ltr"
                      >
                        {montant(auCredit ? l.credit : l.debit, locale)}
                      </span>
                      <ChevronDown
                        className={
                          ouverte
                            ? "h-4 w-4 shrink-0 rotate-180 text-muted-foreground transition-transform"
                            : "h-4 w-4 shrink-0 text-muted-foreground transition-transform"
                        }
                        aria-hidden
                      />
                    </button>
                    {ouverte ? (
                      <div className="cab-monte flex flex-wrap items-center gap-x-4 gap-y-1 bg-muted px-4 py-2.5 text-[13px]">
                        <span>
                          {libelleDuPlan(plan, l.account_code) ?? t("cab.ecriture.compte.inconnu")}
                        </span>
                        {l.tax_code ? (
                          <span className="text-muted-foreground">
                            {codesDeTaxe.find((c) => c.code === l.tax_code)?.label ?? l.tax_code}
                          </span>
                        ) : null}
                        {origines[i] ? (
                          <span className="num text-muted-foreground" dir="ltr">
                            {montant(origines[i]!.montant, locale)} {origines[i]!.devise} ×{" "}
                            {montant(origines[i]!.taux, locale)}
                          </span>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => setModifier(true)}
                          className="min-h-[36px] font-semibold underline-offset-4 hover:underline"
                        >
                          {t("cab.ecriture.changer_compte")}
                        </button>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            {controle?.totalDebit ? (
              <p className="flex justify-between bg-muted px-4 py-2.5 text-[13px]">
                <span className="font-semibold">{t("cab.ecriture.debit_egal_credit")}</span>
                <span className="num font-medium" dir="ltr">
                  {montant(controle.totalDebit, locale)}
                </span>
              </p>
            ) : null}
            {controle ? (
              <AffichageSignale
                pieceId={pieceId}
                ecran="comptabilite"
                source={depart.depart}
                valeurs={{ total_debit: controle.totalDebit, total_credit: controle.totalCredit }}
              />
            ) : null}
            {tampon ? (
              <div className="absolute inset-0 flex items-center justify-center bg-background/70">
                <span className="cab-tampon rounded-lg border-[3px] border-foreground px-6 py-2 text-[24px] font-bold tracking-[0.12em]">
                  {t("cab.ecriture.tampon")}
                </span>
              </div>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="cb-ecr-carte">
          <div className="cb-ecr-tete">
            <span className="cb-surtitre-maj">
              {t("cab.ecriture.proposee", {
                journal:
                  (journaux.data ?? []).find((j) => j.code === saisie.journal)?.libelle ??
                  saisie.journal,
              })}
            </span>
            {depart.depart === "rien" ? null : (
              <span className="num">{saisie.date ? dateEnChiffres(saisie.date, locale) : ""}</span>
            )}
          </div>
          {controle && !controle.defaut ? (
            <ul className="cb-ecr-preuves" aria-label={t("cab.ecriture.preuves")}>
              {preuves.map((preuve) => (
                <li key={preuve} className="cb-etiq" data-ton="ok">
                  <span className="cb-point" aria-hidden />
                  {preuve}
                </li>
              ))}
            </ul>
          ) : null}
          {/* Le journal, la date et le libellé se posent à la main quand rien n'est proposé. */}
          {depart.depart === "rien" ? (
            <div className="cb-ecr-champs">
              <label>
                {t("cab.ecriture.journal")}
                <select
                  value={saisie.journal}
                  disabled={libre !== null}
                  onChange={(e) => setSaisie((s) => ({ ...s, journal: e.target.value }))}
                >
                  <option value="">{t("cab.ecriture.journal.choisir")}</option>
                  {(journaux.data ?? []).map((j) => (
                    <option key={j.code} value={j.code}>
                      {j.code} — {j.libelle}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t("cab.ecriture.date")}
                <input
                  type="date"
                  value={saisie.date}
                  onChange={(e) => setSaisie((s) => ({ ...s, date: e.target.value }))}
                  className="num"
                />
              </label>
              <label>
                {t("cab.ecriture.libelle")}
                <input
                  type="text"
                  value={saisie.libelle}
                  onChange={(e) => setSaisie((s) => ({ ...s, libelle: e.target.value }))}
                />
              </label>
            </div>
          ) : null}
          {remarques.length > 0 ? (
            // Les remarques ne bloquent pas : l'expert reste maître de ce qu'il
            // écrit, mais il voit ce qu'un contrôleur verra.
            <ul className="space-y-0.5 text-[11px] text-signal-warn">
              {remarques.map((r) => (
                <li key={r.cle}>{t(r.cle, r.valeurs)}</li>
              ))}
            </ul>
          ) : null}
          {typeAEtablir ? (
            <div className="cb-ecr-champs">
              <label>
                {t("cab.ecriture.type")}
                <select value={type} onChange={(e) => setType(e.target.value)}>
                  <option value="">{t("cab.ecriture.type.choisir")}</option>
                  {(types.data ?? [])
                    .filter((d) => d.porteEcriture)
                    .map((d) => (
                      <option key={d.code} value={d.code}>
                        {d.libelle}
                      </option>
                    ))}
                </select>
              </label>
            </div>
          ) : null}

          <ListeDesComptes id={LISTE_DES_COMPTES} plan={plan} />
          {/*
           * Les lignes comme la maquette : compte, libellé, débit, crédit et la croix, chaque
           * champ modifiable sur place. Sur un téléphone, la grille passe en carte par ligne.
           */}
          <div className="cb-ecr-grille">
            <div aria-hidden className="cb-ecr-ligne cb-ecr-entetes">
              <span>{t("pme.journal.account")}</span>
              <span>{t("cab.ecriture.ligne.libelle")}</span>
              <span className="text-end">{t("pme.journal.debit")}</span>
              <span className="text-end">{t("pme.journal.credit")}</span>
              <span />
            </div>
            <ul>
              {saisie.lignes.map((l, i) => (
                <li key={i} className="cb-ecr-ligne">
                  <SaisieDeCompte
                    valeur={l.account_code}
                    onChange={(code) => changerLigne(i, { account_code: code })}
                    plan={plan}
                    label={t("cab.ecriture.ligne.champ", {
                      champ: t("pme.journal.account"),
                      n: i + 1,
                    })}
                    inconnuLabel={t("cab.ecriture.compte.inconnu")}
                    listeId={LISTE_DES_COMPTES}
                    collectifLabel={t("plan.collectif.court")}
                    fermeLabel={t("plan.ferme")}
                    originesLabels={{
                      officiel: t("plan.origin.officiel"),
                      extension: t("plan.origin.extension"),
                      cabinet: t("plan.origin.cabinet"),
                    }}
                  />
                  {/*
                   * Un nom par champ ET par ligne : « Débit » dix fois ne dit
                   * pas lequel (lecteur d'écran, staging du 30 octobre 2026).
                   */}
                  <input
                    type="text"
                    aria-label={t("cab.ecriture.ligne.champ", {
                      champ: t("cab.ecriture.ligne.libelle"),
                      n: i + 1,
                    })}
                    value={l.libelle}
                    onChange={(e) => changerLigne(i, { libelle: e.target.value })}
                  />
                  {(["debit", "credit"] as const).map((cote) => (
                    <MontantSaisi
                      key={cote}
                      label={t("cab.ecriture.ligne.champ", {
                        champ: t(cote === "debit" ? "pme.journal.debit" : "pme.journal.credit"),
                        n: i + 1,
                      })}
                      valeur={l[cote]}
                      onChange={(v) => changerLigne(i, { [cote]: v })}
                    />
                  ))}
                  <button
                    type="button"
                    onClick={() =>
                      setSaisie((s) => ({ ...s, lignes: s.lignes.filter((_, j) => j !== i) }))
                    }
                    aria-label={t("cab.ecriture.ligne.champ", {
                      champ: t("cab.ecriture.ligne.retirer"),
                      n: i + 1,
                    })}
                    className="cb-ecr-retirer"
                  >
                    <X className="h-4 w-4" aria-hidden />
                  </button>
                  {/*
                   * Le taux de la ligne, choisi au référentiel du pack : une ligne de TVA le dit
                   * toujours (le serveur refuse sinon). La proposition le pré-remplit ; il se
                   * montre sur une ligne qui en porte un (pour le changer), ou qu'on vient d'ajouter.
                   */}
                  {depart.depart !== "rien" && i < lignesDeDepart && !l.tax_code ? null : (
                    <label className="cb-ecr-taxe">
                      <span>{t("cab.ecriture.ligne.taxe")}</span>
                      <select
                        aria-label={t("cab.ecriture.ligne.champ", {
                          champ: t("cab.ecriture.ligne.taxe"),
                          n: i + 1,
                        })}
                        value={l.tax_code ?? ""}
                        onChange={(e) => changerLigne(i, { tax_code: e.target.value || null })}
                      >
                        <option value="">—</option>
                        {codesDeTaxe.map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {/*
                   * Ce que la ligne vaut dans la devise de la pièce, et au cours de
                   * quel taux — tant que la saisie dit l'écriture de départ.
                   */}
                  {telleQuelle && origines[i] ? (
                    <p className="cb-ecr-devise num" dir="ltr">
                      {montant(origines[i]!.montant, locale)} {origines[i]!.devise} ×{" "}
                      {montant(origines[i]!.taux, locale)}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
            <div className="cb-ecr-ligne cb-ecr-total">
              <span>{t("cab.ecriture.total")}</span>
              <span>
                <span
                  id={RAISON_DU_BOUTON}
                  className="cb-etiq"
                  data-ton={manque === null ? "ok" : vierge ? "nu" : "ko"}
                  aria-live="polite"
                >
                  {manque ?? t("cab.ecriture.debit_egal_credit")}
                </span>
              </span>
              <span className="num text-end">
                <span className="sr-only">{t("pme.journal.debit")} </span>
                {controle?.totalDebit ? montant(controle.totalDebit, locale) : "—"}
              </span>
              <span className="num text-end">
                <span className="sr-only">{t("pme.journal.credit")} </span>
                {controle?.totalCredit ? montant(controle.totalCredit, locale) : "—"}
              </span>
              <span />
            </div>
            {/*
             * Ce que l'écran montre de la lecture ou de l'écriture, tel quel :
             * une saisie en cours n'est pas un résultat affiché.
             */}
            {telleQuelle && controle ? (
              <AffichageSignale
                pieceId={pieceId}
                ecran="comptabilite"
                source={depart.depart}
                valeurs={{ total_debit: controle.totalDebit, total_credit: controle.totalCredit }}
              />
            ) : null}
          </div>
          <div className="cb-ecr-pied">
            {(["debit", "credit"] as const).map((cote) => (
              <button
                key={cote}
                type="button"
                onClick={() => ajouterLigne(cote)}
                className="cb-etiq"
                data-ton="ok"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden />
                {t(cote === "debit" ? "pme.journal.debit" : "pme.journal.credit")}
              </button>
            ))}
            {ecart ? (
              <button
                type="button"
                onClick={equilibrer}
                title={t("cab.ecriture.equilibrer.aide", {
                  montant: montant(ecart.montant, locale),
                })}
                className="cb-etiq"
              >
                {t("cab.ecriture.equilibrer")}
              </button>
            ) : null}
            <span className="num">
              {t("cab.ecriture.lignes", { count: saisie.lignes.length })} ·{" "}
              {t("cab.ecriture.lignes.cotes", {
                debit: lignes.filter((l) => Number(l.debit || "0") > 0).length,
                credit: lignes.filter((l) => Number(l.credit || "0") > 0).length,
              })}
            </span>
          </div>
          {tampon ? (
            <div className="absolute inset-0 flex items-center justify-center bg-background/70">
              <span className="cab-tampon rounded-lg border-[3px] border-foreground px-6 py-2 text-[24px] font-bold tracking-[0.12em]">
                {t("cab.ecriture.tampon")}
              </span>
            </div>
          ) : null}
        </div>
      )}

      {/*
       * La barre des gestes, comme la maquette : retourner au client à gauche, en rouge ; puis
       * « Pas d'écriture », « Demander un complément » et le geste principal à droite.
       */}
      {enBarre(
        <div className="cab-actions cb-revue-gestes">
          <button
            type="button"
            disabled={inscrire.isPending || statut === "retournee"}
            onClick={() => setFeuille("retour")}
            className="cb-geste-retour"
          >
            {t("cab.ecriture.retourner")}
          </button>
          {libre === null && !prise && statut !== "classee" && typesSansEcriture.length > 0 ? (
            <button
              type="button"
              aria-expanded={sansEcriture}
              disabled={classer.isPending || statut === "retournee"}
              onClick={() => setSansEcriture((o) => !o)}
              className="cb-geste"
            >
              {t("cab.ecriture.sans")}
            </button>
          ) : null}
          {motifsDuComplement.length > 0 ? (
            <button
              type="button"
              disabled={inscrire.isPending || statut === "retournee"}
              onClick={() => setFeuille("complement")}
              className="cb-geste"
              data-raccourci="complement"
            >
              {t("cab.ecriture.complement")}
            </button>
          ) : null}
          {resume ? (
            <button type="button" onClick={() => setModifier(true)} className="cb-geste">
              {t("cab.ecriture.modifier")}
            </button>
          ) : null}
          {libreFermee ? (
            <button
              type="button"
              disabled={classer.isPending || statut === "retournee" || statut === "classee"}
              onClick={() => classer.mutate()}
              className="cb-geste"
              data-plein=""
            >
              {classer.isPending ? t("common.loading") : t("cab.ecriture.sans.classer")}
            </button>
          ) : prise && telleQuelle ? (
            <Link
              to="/cabinet/journal"
              search={{ client: clientId }}
              className="cb-geste"
              data-plein=""
            >
              {t("cab.nav.journal")}
            </Link>
          ) : validation && peutSuperviser.data === false ? (
            // La base refuserait la validation (`app.peut_superviser`) : le prototype dit à qui
            // la demander, et mène à Équipe, où le Responsable règle les rôles.
            <Link to="/cabinet/equipe" className="cb-geste" aria-disabled="true">
              <Check className="h-4 w-4" aria-hidden />
              {t("cab.ecriture.valider.aAccorder")}
            </Link>
          ) : (
            <button
              type="button"
              disabled={inscrire.isPending || tampon || manque !== null}
              aria-describedby={manque !== null ? RAISON_DU_BOUTON : undefined}
              onClick={() => inscrire.mutate()}
              className="cb-geste"
              data-plein=""
              data-raccourci="valider"
            >
              <Check className="h-4 w-4" aria-hidden />
              {inscrire.isPending ? t("common.loading") : principal}
            </button>
          )}
        </div>,
      )}
      {sansEcriture ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            classer.mutate();
          }}
          className="grid gap-2 border border-border bg-card p-3"
        >
          <label className="flex flex-col gap-1 text-[12.5px] font-semibold">
            {t("cab.ecriture.sans.type")}
            <select
              value={typeSansEcriture}
              onChange={(e) => setTypeSansEcriture(e.target.value)}
              required
              className="border border-border bg-background px-2 py-1.5 text-[13px] font-normal"
            >
              <option value="">{t("cab.ecriture.sans.choisir")}</option>
              {typesSansEcriture.map((d) => (
                <option key={d.code} value={d.code}>
                  {d.libelle}
                </option>
              ))}
            </select>
          </label>
          <p className="text-[12px] text-muted-foreground">{t("cab.ecriture.sans.aide")}</p>
          <button
            type="submit"
            disabled={classer.isPending || !typeSansEcriture}
            className="min-h-[40px] justify-self-start rounded-full bg-foreground px-4 text-[14px] font-semibold text-background disabled:opacity-40"
          >
            {t("cab.ecriture.sans.classer")}
          </button>
        </form>
      ) : null}
      {/* Résumé : la ligne des totaux n'est pas à l'écran, la raison se dit ici. */}
      {!libreFermee && resume && manque !== null && !(prise && telleQuelle) ? (
        <p id={RAISON_DU_BOUTON} className="text-[12.5px] text-signal-stop">
          {manque}
        </p>
      ) : null}
      {erreur ? (
        <p role="alert" className="text-[12.5px] text-signal-stop">
          {erreur}
        </p>
      ) : null}

      {feuille ? (
        <RetournerAuClient
          pieceId={pieceId}
          motifs={feuille === "complement" ? motifsDuComplement : motifsDuRetour}
          titre={t(feuille === "complement" ? "cab.ecriture.complement" : "cab.retour.titre")}
          onFermer={() => setFeuille(null)}
          onRetournee={async (r) => {
            setFeuille(null);
            onRetournee({ ...r, le: new Date().toISOString() });
            await relire();
          }}
        />
      ) : null}
    </section>
  );
}

/**
 * Un montant de la saisie : lu en chiffres du pays hors du champ (« 1 018,655 »), saisi tel quel
 * dedans. Un zéro ne s'affiche pas : la colonne vide dit le côté, comme la maquette.
 */
function MontantSaisi({
  valeur,
  onChange,
  label,
}: {
  valeur: string;
  onChange: (v: string) => void;
  label: string;
}) {
  const { locale } = useI18n();
  const [dedans, setDedans] = useState(false);
  const vide = !valeur.trim() || Number(valeur.replace(",", ".")) === 0;
  return (
    <input
      type="text"
      inputMode="decimal"
      dir="ltr"
      aria-label={label}
      value={dedans ? valeur : vide ? "" : montant(valeur, locale)}
      onFocus={() => setDedans(true)}
      onBlur={() => setDedans(false)}
      onChange={(e) => onChange(e.target.value)}
      className="num text-end"
    />
  );
}
