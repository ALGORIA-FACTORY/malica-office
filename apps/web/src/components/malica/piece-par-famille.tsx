/**
 * L'écran d'une pièce par famille de document : carte fiscale, déclaration CNSS, PV d'AGO, relevé
 * bancaire (maquettes validées par le dirigeant le 8 décembre 2026, planche A) ; statuts, extrait
 * RNE, attestation CNSS, contrat, bail, reçu, et la pièce lue sans grille (audit du 9 décembre 2026).
 *
 * ================================================================= CE QU'IL EST
 *
 * Pas de TTC, pas d'onglet Règlement, pas de carte « charges et TVA » : ces pièces n'en ont pas.
 * L'information clé passe en tête (le matricule comparé à la fiche, la masse salariale, l'affectation
 * du résultat, les soldes), avec le contrôle que le MOTEUR a établi — jamais l'IA, et jamais un
 * verdict juridique (« Malica ne dit pas si une décision est valable »). Chaque valeur garde sa
 * citation : la toucher ouvre la pièce sur sa zone.
 *
 * ============================================================ PILOTÉ PAR LA BASE
 *
 * Aucune famille n'est écrite ici. La vue (`capture.vueDeLaLecture`) porte `ref.grille_vue` (les
 * rôles, les groupes, ce qui se masque — masqué AVANT de quitter le serveur) et `ref.grille_ecran`
 * (la pastille, le groupe clé, le contrôle, les onglets, l'échéance posée par le comptable). Ce qui
 * s'en dérive vit dans `lib/ecran-de-la-famille.ts`.
 *
 * =========================================================== CE QUI N'EST PAS ICI
 *
 * Lecture seule : rien ne se corrige au crayon sur ces familles. Le seul geste qui écrit une donnée
 * est la correction du matricule de la société d'après la carte, par sa porte auditée
 * (`organisation_corriger_matricule`). Aucune échéance n'est calculée : elle est posée par le
 * comptable ou la Tour. Les gestes du circuit sont ceux de la fiche d'une facture, par le même
 * composant (`gestes-de-la-piece.tsx`) : envoyer, garder, ranger, rappeler, demander la suppression,
 * supprimer, renvoyer ou garder un retour du comptable, mettre au privé, retourner au siège.
 *
 * ================================================================ L'ÉCRAN SOBRE
 *
 * Une famille qui n'a rien d'autre à lire que la pièce (`ecranSobre` : statuts, extrait RNE,
 * attestation CNSS, contrat, bail, reçu, pièce non reconnue — décision du dirigeant, 9 décembre
 * 2026) prend l'en-tête de la fiche : le TYPE en titre (jamais « Pièce », sans crayon), la vignette,
 * le statut, la pastille « famille · type » et son crayon. Aucun champ, sauf le montant reçu d'un
 * reçu prouvé par le moteur. Puis la note, trois gestes (« Transmettre au comptable », « Classer dans
 * la société », « Garder en privé ») et peu de mots.
 *
 * Le vocabulaire des états et des gestes est celui de l'écran commun : `MotDuChamp` (lu, prouvé,
 * à vérifier), `BoutonDEnregistrement` (la roue, puis la coche, jamais « Enregistré. »),
 * `useRetourDuGeste` (la ligne touchée revient sous les yeux, avec son halo).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState, type CSSProperties, type ReactNode } from "react";

import { ApercuDePiece } from "@/components/malica/apercu-de-piece";
import { BoutonDEnregistrement } from "@/components/malica/bouton-d-enregistrement";
import { CoteACote } from "@/components/malica/cote-a-cote";
import {
  FeuilleDeLaLecture,
  type CaseACorriger,
  type SensDeLaLigne,
} from "@/components/malica/feuille-de-la-lecture";
import { DocumentView } from "@/components/malica/document-view";
import {
  CarteDeDecision,
  CarteDuCircuit,
  CarteDuRetourDuCircuit,
  DemandesDuCircuit,
  GestesQuiFinissent,
  RefusDuRappel,
  SortiesDuCircuit,
} from "@/components/malica/gestes-de-la-piece";
import { MotDuChamp } from "@/components/malica/mot-du-champ";
import { NoteDeLaPiece } from "@/components/malica/note-de-la-piece";
import { VisionneuseDeLaPiece } from "@/components/malica/visionneuse-de-la-piece";
import { MalicaAvatar } from "@/components/malica/office-ui";
import { QuestionDuType } from "@/components/malica/question-du-type";
import { usePme } from "@/components/malica/pme-context";
import { useDossiers } from "@/hooks/use-dossiers";
import { clePiecesLues } from "@/hooks/use-pieces-lues";
import { useMonCabinet } from "@/hooks/use-mon-cabinet";
import { useRetourDuGeste } from "@/hooks/use-retour-du-geste";
import { useRevenir } from "@/hooks/use-revenir";
import { useBureau } from "@/hooks/use-bureau";
import { useDecimales } from "@/hooks/use-decimales";
import { useSuperposition } from "@/hooks/use-superposition";
import { useGestesDeLaPiece } from "@/hooks/use-gestes-de-la-piece";
import { decisionDuCircuit, gestesSobres, retourDuCircuit } from "@/lib/gestes-de-la-piece";
import { useI18n, type MessageKey } from "@/i18n";
import { dossierDeLaPiece } from "@/lib/dossiers";
import {
  aRapprocher,
  controleDeLaFamille,
  ecranSobre,
  etatDeLaTete,
  etatDeLaValeur,
  montantAVerifier,
  groupesDeLaLecture,
  ligneDeRangee,
  ongletsDeLaFamille,
  rendreLaValeur,
  teteDeLaFamille,
  titreDeLaGrille,
  valeursDuGroupe,
  type MiseEnForme,
} from "@/lib/ecran-de-la-famille";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { etatDuMatricule } from "@/lib/etat-du-matricule";
import { ouEnEstLaPiece } from "@/lib/fiche-de-la-piece";
import { isoleEnLtr, jourOuInstant, momentDeLEnvoi, montant, montantEtDevise } from "@/lib/lisible";
import { motDuStatut } from "@/lib/statut";
import { office } from "@/verticals/malica-office/composition";
import { poserLeType } from "@/lib/type-au-crayon";
import type { Citation } from "@malica/socle/ports/repositories";
import { STATUTS_PRECISABLES } from "@malica/socle/statut-de-la-piece";
import { statutDuCircuit, TON_PME } from "@malica/socle/statut-d-envoi";
import type { RangeeDeLaVue, ValeurDeLaVue, VueDeLaLecture } from "@malica/socle/vue-de-la-lecture";

import "@/styles-pme-famille.css";

const cle = (c: string) => c as MessageKey;
const OU = "components/malica/piece-par-famille";

/**
 * L'aiguillage de l'écran d'une pièce : une pièce lue sous une grille qui a son écran de famille
 * (`vue.ecran`) prend cet écran ; toute autre — une facture, une pièce non lue, une vue qui ne
 * répond pas — garde l'écran commun, inchangé.
 */
export function EcranSelonLaFamille({ pieceId, commun }: { pieceId: string; commun: ReactNode }) {
  const { locale } = useI18n();
  const vue = useQuery({
    queryKey: ["vue-de-la-lecture", pieceId, locale],
    queryFn: () => office().capture.vueDeLaLecture(pieceId, locale),
  });
  if (vue.isPending) return null;
  // Une relecture peut changer la grille (le type choisi) : l'écran repart de zéro.
  return vue.data?.ecran ? (
    <PieceParFamille key={vue.data.grille} pieceId={pieceId} vue={vue.data} />
  ) : (
    <>{commun}</>
  );
}

function PieceParFamille({ pieceId, vue }: { pieceId: string; vue: VueDeLaLecture }) {
  const { t, locale } = useI18n();
  const pme = usePme();
  const qc = useQueryClient();
  const revenir = useRevenir();
  const sept = useDossiers();
  const cabinet = useMonCabinet(pme.tenantId);
  const { signaler, region } = useRetourDuGeste();
  const ecran = vue.ecran!;
  const sobre = ecranSobre(vue);
  const bureau = useBureau();
  const onglets = ongletsDeLaFamille(vue);
  const [onglet, setOnglet] = useState(onglets[0]?.code ?? "piece");
  const [zone, setZone] = useState<Citation | null>(null);
  // La vignette ouvre la pièce en plein écran, comme sur la facture ; le retour la referme d'abord.
  const [montrerPiece, setMontrerPiece] = useState(false);
  useSuperposition(
    montrerPiece,
    useCallback(() => setMontrerPiece(false), []),
  );
  const [erreur, setErreur] = useState<string | null>(null);
  const [matriculeGarde, setMatriculeGarde] = useState(false);
  const [aConfirmer, setAConfirmer] = useState<string | null>(null);
  const [choisirLeType, setChoisirLeType] = useState(false);

  const dossier = useQuery({
    queryKey: ["piece", pieceId],
    queryFn: () => office().capture.dossier(pieceId),
  });
  const piece = dossier.data?.piece ?? null;

  /*
   * LE CRAYON DE LA LECTURE (24 décembre 2026, maquette validée par le dirigeant) : chaque champ
   * de l'en-tête et chaque ligne d'un relevé se corrigent, tant que la pièce n'est pas engagée.
   * La correction s'inscrit à côté de la lecture (`capture.corrigerLaLecture`) ; le relevé se
   * rejuge par le Socle et l'écran redit s'il ferme. Pas de crayon sans les décimales de la devise.
   */
  const decimales = useDecimales();
  const corrigible = piece !== null && STATUTS_PRECISABLES.has(piece.status) && decimales !== null;
  const [crayon, setCrayon] = useState<{
    titre: string;
    cases: CaseACorriger[];
    sens: { lu: SensDeLaLigne | null } | null;
    corrections: (
      valeurs: Readonly<Record<string, string | null>>,
      sens: SensDeLaLigne | null,
    ) => { champ: string; rang: number | null; valeur: string | null }[];
  } | null>(null);
  const [crayonFaitLe, setCrayonFaitLe] = useState(0);
  const [crayonErreur, setCrayonErreur] = useState<string | null>(null);
  const corrigerLaLecture = useMutation({
    mutationFn: (corrections: { champ: string; rang: number | null; valeur: string | null }[]) =>
      office().capture.corrigerLaLecture(pieceId, corrections),
    onSuccess: async () => {
      setCrayonErreur(null);
      setCrayonFaitLe(Date.now());
      await qc.invalidateQueries({ queryKey: ["vue-de-la-lecture", pieceId] });
    },
    onError: (e: unknown) => setCrayonErreur(texteDeLErreur(e, OU, t("common.error"))),
  });
  const genreDuChamp = (type: string): CaseACorriger["genre"] | null =>
    type === "montant" ? "montant" : type === "date" ? "date" : type === "texte" ? "texte" : null;
  const ouvrirLeCrayon = (c: NonNullable<typeof crayon>) => {
    setCrayonErreur(null);
    setCrayonFaitLe(0);
    setCrayon(c);
  };
  /** Le crayon d'un champ de l'en-tête ; `null` quand il ne se corrige pas d'ici. */
  const crayonDuChamp = (x: ValeurDeLaVue, libelle: string) => {
    const genre = genreDuChamp(x.type);
    if (!corrigible || !x.champ || x.masquee || genre === null) return null;
    const champ = x.champ;
    return () =>
      ouvrirLeCrayon({
        titre: t("pme.crayon.titre", { champ: libelle }),
        cases: [{ cle: champ, libelle, genre, lu: x.valeur, initiale: x.valeur ?? "" }],
        sens: null,
        corrections: (v) => [{ champ, rang: null, valeur: v[champ] ?? null }],
      });
  };
  /** Le crayon d'une ligne : libellé, date, montant et sens, envoyés ensemble. */
  const crayonDeLaRangee = (r: RangeeDeLaVue, titre: string) => {
    if (!corrigible) return null;
    const de = (role: string) => r.valeurs.find((x) => x.role === role);
    const debit = de("debit");
    const credit = de("credit");
    if (!debit?.champ || !credit?.champ) return null;
    const cases: CaseACorriger[] = [];
    for (const role of ["libelle", "date"]) {
      const x = de(role);
      const genre = x ? genreDuChamp(x.type) : null;
      if (x?.champ && genre)
        cases.push({
          cle: x.champ,
          libelle: t(cle(`pme.vue.role.${role}`)),
          genre,
          lu: x.valeur,
          initiale: x.valeur ?? "",
        });
    }
    const montantLu = debit.valeur ?? credit.valeur;
    cases.push({
      cle: "montant",
      libelle: t("pme.crayon.montant"),
      genre: "montant",
      lu: montantLu,
      initiale: montantLu ?? "",
    });
    const [cDebit, cCredit] = [debit.champ, credit.champ];
    return () =>
      ouvrirLeCrayon({
        titre: t("pme.crayon.titre", { champ: titre }),
        cases,
        sens: { lu: debit.valeur !== null ? "debit" : credit.valeur !== null ? "credit" : null },
        corrections: (v, sens) => [
          ...cases
            .filter((c) => c.cle !== "montant")
            .map((c) => ({ champ: c.cle, rang: r.rang, valeur: v[c.cle] ?? null })),
          { champ: cDebit, rang: r.rang, valeur: sens === "debit" ? (v["montant"] ?? null) : null },
          {
            champ: cCredit,
            rang: r.rang,
            valeur: sens === "credit" ? (v["montant"] ?? null) : null,
          },
        ],
      });
  };

  const jour = useCallback(
    (iso: string | null) =>
      iso
        ? jourOuInstant(iso, locale, { day: "2-digit", month: "2-digit", year: "numeric" })
        : null,
    [locale],
  );
  const mise: MiseEnForme = { t, locale, devise: pme.currency, jour };
  const tete = teteDeLaFamille(vue, mise);
  const etat = etatDeLaTete(vue);

  /* ---------------------------------------------------- le matricule, comparé à la fiche */
  const cles = ecran.groupeCle ? valeursDuGroupe(vue, ecran.groupeCle) : [];
  const lu = cles[0];
  const formatDuMatricule = useQuery({
    queryKey: ["format-du-matricule", pme.jurisdiction],
    queryFn: () => office().identity.formatDuMatricule(pme.jurisdiction),
    enabled: ecran.controle === "matricule",
    staleTime: Infinity,
  });
  const etatMatricule =
    ecran.controle === "matricule"
      ? etatDuMatricule(pme.matricule, lu?.valeur ?? null, formatDuMatricule.data)
      : null;
  const controle = controleDeLaFamille(vue, mise, {
    etat: etatMatricule,
    inscrit: pme.matricule,
  });
  const correction = useMutation({
    mutationFn: (matricule: string) =>
      office().identity.corrigerMatricule({ tenantId: pme.tenantId, matricule, pieceId }),
    onSuccess: async (r) => {
      setErreur(null);
      setAConfirmer(null);
      await qc.invalidateQueries({ queryKey: ["my-organizations"] });
      signaler(
        "cle",
        [t("fiche.mf.corrige"), r.avertissement === "lettre" ? t("fiche.mf.lettre") : ""]
          .filter(Boolean)
          .join(" "),
        r.avertissement === "lettre" ? "attente" : "ok",
      );
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  /* ------------------------------------------------------------- les gestes du circuit */
  const faits = piece
    ? {
        id: pieceId,
        vis: piece.vis,
        status: piece.status,
        gardeeLe: piece.gardeeLe ?? null,
        suivi: dossier.data!.suivi,
        circuit: dossier.data!.circuit,
        // Une pièce typée lue n'est ni un reçu qui accompagne, ni refusée à la lecture.
        accompagne: false,
        lectureRefusee: dossier.data!.lectureRefusee ?? null,
      }
    : null;
  /** Le statut du Socle, le même que la liste : sans comptabilité, la pièce est « Rangée ». */
  const statut =
    piece && dossier.data
      ? statutDuCircuit({
          vis: piece.vis,
          status: piece.status,
          gardeeLe: piece.gardeeLe ?? null,
          suivi: dossier.data.suivi,
          circuit: dossier.data.circuit,
          comptabilite: cabinet.isSuccess ? cabinet.data !== null : null,
        })
      : null;
  const invalider = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["piece", pieceId] }),
      qc.invalidateQueries({ queryKey: ["pieces", pme.tenantId] }),
      qc.invalidateQueries({ queryKey: clePiecesLues(pme.tenantId) }),
    ]);
  };
  const g = useGestesDeLaPiece({
    pieceId,
    faits,
    statut,
    auteurDuCircuit: dossier.data?.circuit?.auteur ?? null,
    vueParLeCabinet: dossier.data?.suivi?.vuePar ?? null,
    ou: OU,
    invalider,
    surErreur: setErreur,
    surEnvoyee: () =>
      signaler("statut", t("pme.transmettre.faite", { cabinet: cabinet.data?.name ?? "" }), "ok"),
    surGardee: () => signaler("statut", t("pme.garder.confirme"), "ok"),
    surRangee: () => signaler("statut", t("pme.famille.suivi.bibliotheque"), "ok"),
    surSupprimee: async () => {
      await invalider();
      revenir("/pme/list");
    },
  });
  const { seLit: retourSeLit, enCours: retourEnCours } = retourDuCircuit(g);
  const allerA = (o: string) => {
    if (!onglets.some((x) => x.code === o)) return;
    setOnglet(o);
    document.getElementById("onglets-de-la-piece")?.scrollIntoView({ behavior: "smooth" });
  };
  /**
   * LE TYPE NON RECONNU (contrôle `type`) : la personne choisit le type, par la feuille et la porte
   * de l'écran commun (`QuestionDuType`, `capture.preciser`), et le jugement suit (`analyser`). La
   * pièce se range au dossier choisi et se relit sous ce type par le moteur seul (`poserLeType`) :
   * ce qu'il ne prouve pas se montre signalé, jamais affirmé.
   */
  const retyper = useMutation({
    mutationFn: async ({
      code,
      grille,
      sens,
    }: {
      code: string;
      grille?: string;
      sens?: "facture_achat" | "facture_vente";
    }) => {
      // Le côté dit (ou proposé au cabinet) l'emporte sur le côté lu, comme sur l'écran commun.
      const precisions = dossier.data?.precisions ?? {};
      await poserLeType(
        pieceId,
        { code, ...(grille ? { grille } : {}), ...(sens ? { sens } : {}) },
        {
          type: piece?.documentKind,
          sens: precisions["sens"] ?? precisions["sens_propose"] ?? piece?.documentKind,
          confirme: piece?.documentKindStatut === "confirme",
          rangeSelonLeCote: Boolean(sept.types.find((x) => x.code === code)?.dossierSiVente),
        },
      );
      await office().capture.analyser(pieceId);
    },
    onSuccess: async () => {
      setErreur(null);
      // Le type choisi a son écran (un chèque, une déclaration d'import) : la vue change avec lui.
      await Promise.all([
        invalider(),
        qc.invalidateQueries({ queryKey: ["vue-de-la-lecture", pieceId] }),
      ]);
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });
  /*
   * LE NOM DE LA PIÈCE (décision du dirigeant, 9 décembre 2026, 21 h 14) : Malica a reconnu le
   * type, l'écran dit sa grille ; sinon (`controle` « type » : aucune grille désignée), il dit le
   * type que la personne a choisi — le dossier de la capture, ou un type précis du crayon —, et
   * sans choix, celui du dossier qui reçoit l'inconnu (« Autre »). Jamais « non reconnu ».
   * La puce dit la famille, puis le type — une seule fois quand ils portent le même mot.
   */
  const typeDeLaPersonne = ecran.controle === "type";
  const libelleDuDossier =
    sept.parCode(
      piece
        ? dossierDeLaPiece(
            { typeDeDocument: piece.documentKind, kind: null },
            sept.types,
            sept.inconnu?.code ?? null,
          )
        : null,
    )?.libelle ?? null;
  const motDeLaGrille = t(titreDeLaGrille(vue.grille));
  const motDuType = typeDeLaPersonne
    ? (sept.types.find((x) => x.code === (piece?.documentKind ?? sept.inconnu?.typeParDefaut))
        ?.libelle ?? motDeLaGrille)
    : motDeLaGrille;
  const motDeLaFamille = typeDeLaPersonne
    ? (libelleDuDossier ?? motDuType)
    : t(cle(`pme.famille.${ecran.famille}`));
  const puceDuType = motDeLaFamille === motDuType ? motDuType : `${motDeLaFamille} · ${motDuType}`;

  /* ------------------------------------------------------------- une valeur et sa zone */
  // Une valeur citée montre sa zone : sur la pièce de gauche au bureau, en plein écran ailleurs.
  const voir = (x: ValeurDeLaVue) =>
    x.citation
      ? () => {
          setZone({ field: x.role, page: x.citation!.page, bbox: x.citation!.bbox, zone: null });
          if (!bureau) setMontrerPiece(true);
        }
      : undefined;

  const ligne = (x: ValeurDeLaVue) => {
    const cache = montantAVerifier(x);
    const rendu = cache ? null : rendreLaValeur(x, mise);
    const libelle = t(cle(`pme.vue.role.${x.role}`));
    const action = voir(x);
    const contenu = (
      <>
        <span className="bd">
          <span className="lb">{libelle}</span>
          {cache ? (
            <MotDuChamp etat={etatDeLaValeur("signale")} />
          ) : rendu === null ? null : (
            <MotDuChamp etat={etatDeLaValeur(x.statut)} />
          )}
          {x.masquee ? <span className="rs">{t("pme.famille.masquee")}</span> : null}
        </span>
        <span
          className={rendu === null ? "vl am" : x.type === "montant" ? "vl" : "vl fam-texte"}
          data-type={x.type}
        >
          {cache ? (
            t("pme.famille.montantSurLaPiece")
          ) : rendu === null ? (
            t("pme.capture.lu.nonLu")
          ) : (
            <bdi>{rendu}</bdi>
          )}
        </span>
      </>
    );
    const ouvrir = crayonDuChamp(x, libelle);
    const leCrayon = ouvrir ? (
      <button
        type="button"
        className="f-crayon"
        onClick={ouvrir}
        aria-label={t("pme.crayon.modifier", { champ: libelle })}
        title={t("pme.crayon.modifier", { champ: libelle })}
      >
        <svg viewBox="0 0 24 24" className="g" aria-hidden>
          <path d="M4 20h4L19 9l-4-4L4 16z" />
        </svg>
      </button>
    ) : null;
    if (leCrayon)
      return (
        <div key={x.role} className="f-ligne" data-corrige={x.corrige ? "" : undefined}>
          {action ? (
            <button
              type="button"
              className="f-source"
              onClick={action}
              aria-label={t("pme.famille.voir", { champ: libelle })}
            >
              {contenu}
            </button>
          ) : (
            <span className="f-source">{contenu}</span>
          )}
          {leCrayon}
        </div>
      );
    return action ? (
      <button
        key={x.role}
        type="button"
        className="f-ligne"
        onClick={action}
        aria-label={t("pme.famille.voir", { champ: libelle })}
      >
        {contenu}
      </button>
    ) : (
      <div key={x.role} className="f-ligne">
        {contenu}
      </div>
    );
  };

  /* ------------------------------------------------------------------ la décision */
  const proposition = etatMatricule?.proposition ?? null;
  const decision: ReactNode = (() => {
    // Retournée par le comptable : la carte du retour remplace la décision (renvoyer, garder,
    // supprimer, selon le circuit). Tant que le retour se lit, aucune carte.
    if (retourSeLit)
      return (
        <div className="f-dec az" role="status">
          <p className="f-dec-titre">{t("common.loading")}</p>
        </div>
      );
    if (retourEnCours)
      return (
        <CarteDuRetourDuCircuit
          g={g}
          retour={retourEnCours}
          onGeste={() => allerA("suivi")}
          onReprendreLaPhoto={() =>
            piece && pme.reprendreLaPhoto({ id: piece.id, vis: piece.vis, ensuite: "fiche" })
          }
          onVoirLeFait={() => allerA("suivi")}
        />
      );
    if (sobre) {
      // Le siège envoie au propriétaire, le propriétaire tranche ce qu'il en a reçu : la décision
      // du circuit. Sinon, les trois gestes ; décidée, la carte du résultat.
      const duSiege = g.auProprietaire || g.recu ? decisionDuCircuit(g, t) : null;
      return (
        <>
          {piece ? <NoteDeLaPiece g={g} /> : null}
          {!piece ? null : duSiege ? (
            <CarteDeDecision decision={duSiege} sansSous />
          ) : (
            <GestesQuiFinissent
              gestes={gestesSobres(g, t)}
              apres={<CarteDuCircuit g={g} sobre />}
              sansComptable={g.sansComptable}
            />
          )}
        </>
      );
    }
    if (proposition && !matriculeGarde)
      return (
        <div className="f-dec am">
          <div className="f-dec-tete">
            <MalicaAvatar size={44} alt="Malica" rond />
            <div>
              <p className="f-dec-titre">{t("pme.famille.matricule.question")}</p>
              {aConfirmer ? (
                <p className="f-dec-sous" role="status">
                  {pme.matricule
                    ? t("fiche.mf.confirmer", {
                        avant: isoleEnLtr(pme.matricule),
                        apres: isoleEnLtr(aConfirmer),
                      })
                    : t("fiche.mf.confirmerInscrire", { apres: isoleEnLtr(aConfirmer) })}
                </p>
              ) : null}
            </div>
          </div>
          <div className="f-dec-gestes deux">
            {aConfirmer ? (
              <>
                <BoutonDEnregistrement
                  libelle={t("fiche.mf.oui")}
                  libelleEnCours={t("pme.enregistrement.enCours")}
                  fait={t("fiche.mf.corrige")}
                  enCours={correction.isPending}
                  faitLe={0}
                  classe="pr"
                  onClick={() => correction.mutate(aConfirmer)}
                />
                <button type="button" onClick={() => setAConfirmer(null)}>
                  {t("fiche.mf.non")}
                </button>
              </>
            ) : (
              <>
                <button type="button" className="pr" onClick={() => setAConfirmer(proposition)}>
                  {t("pme.famille.matricule.corriger")}
                </button>
                <button type="button" onClick={() => setMatriculeGarde(true)}>
                  {t("pme.famille.matricule.garder")}
                </button>
              </>
            )}
          </div>
        </div>
      );
    if (!piece) return null;
    if (piece.vis === "personnel")
      return (
        <div className="f-dec">
          <div className="f-dec-tete">
            <MalicaAvatar size={44} alt="Malica" rond />
            <p className="f-dec-titre">
              {libelleDuDossier
                ? t("pme.famille.ranger.question", { dossier: libelleDuDossier })
                : t("pme.famille.ranger.bibliotheque")}
            </p>
          </div>
          <div className="f-dec-gestes">
            <BoutonDEnregistrement
              libelle={t("pme.prive.ranger")}
              libelleEnCours={t("pme.enregistrement.enCours")}
              fait={t("pme.famille.suivi.bibliotheque")}
              enCours={g.versLaSociete.isPending}
              faitLe={0}
              classe="pr"
              onClick={() => g.versLaSociete.mutate()}
            />
          </div>
        </div>
      );
    const duCircuit = decisionDuCircuit(g, t);
    return duCircuit ? <CarteDeDecision decision={duCircuit} /> : null;
  })();

  /* ------------------------------------------------------------------ les panneaux */
  const [principale, ...autres] = cles;
  const renduLu =
    principale && !montantAVerifier(principale) ? rendreLaValeur(principale, mise) : null;
  /*
   * Sur un écran sobre, le montant se montre prouvé ou se lit sur la pièce : jamais « je n'ai pas
   * lu » (décision du dirigeant, 9 décembre 2026 : ni « non reconnu », ni « non lu »).
   */
  const principalCache = principale
    ? montantAVerifier(principale) || (sobre && renduLu === null)
    : false;
  const renduPrincipal = principalCache ? null : renduLu;

  const panneauDesGroupes = (groupes: VueDeLaLecture["groupes"], avecEcheance: boolean) => (
    <>
      {groupes.map((g) => (
        <section
          key={g.code}
          className="fam-groupe"
          aria-label={t(cle(`pme.vue.groupe.${g.code}`))}
        >
          {groupes.length > 1 ? <h2>{t(cle(`pme.vue.groupe.${g.code}`))}</h2> : null}
          <div className="f-carte">
            {avecEcheance && g === groupes[0] ? <LigneDEcheance /> : null}
            {g.valeurs.map(ligne)}
          </div>
        </section>
      ))}
      {avecEcheance && groupes.length === 0 ? (
        <div className="f-carte">
          <LigneDEcheance />
        </div>
      ) : null}
    </>
  );

  const panneauDe = (code: string) => {
    const o = onglets.find((x) => x.code === code);
    if (!o) return null;
    if (o.groupe)
      return panneauDesGroupes(
        vue.groupes.filter((g) => g.code === o.groupe),
        false,
      );
    if (o.code === "lecture")
      return panneauDesGroupes(groupesDeLaLecture(vue), ecran.echeancePosee);
    if (o.code === "rangees")
      return (
        <>
          {vue.rangees.length === 0 ? (
            <p className="fam-note">{t("pme.capture.lu.nonLu")}</p>
          ) : (
            <div className="f-carte">
              {vue.rangees.map((r) => {
                const l = ligneDeRangee(vue, r, mise);
                const titre = l.titre ?? t(cle(`pme.vue.rangee.${vue.grille}`), { n: r.rang });
                const ouvrir = crayonDeLaRangee(r, titre);
                /*
                 * Le solde après la ligne, que Malica calcule depuis l'ancien solde (maquette du
                 * 24 décembre 2026) ; « corrigée » quand une personne l'a relue.
                 */
                const details = [
                  ...l.details,
                  ...(r.soldeCalcule
                    ? [
                        t("pme.famille.soldeCalcule", {
                          solde: montantEtDevise(montant(r.soldeCalcule, locale), pme.currency),
                        }),
                      ]
                    : []),
                  ...(r.valeurs.some((x) => x.corrige) ? [t("pme.famille.corrigee")] : []),
                ];
                return (
                  <div key={r.rang} className="f-ligne fam-rangee" data-statut={r.statut}>
                    <span className="bd">
                      <span className="lb-a">{titre}</span>
                      {details.length > 0 ? (
                        <span className="rs">{details.join(" · ")}</span>
                      ) : null}
                      {aRapprocher(vue) ? (
                        <span className="fam-az">
                          {l.facture
                            ? `${t("pme.famille.aRapprocher")} · ${t("pme.famille.factureCitee", { ref: l.facture })}`
                            : t("pme.famille.aRapprocher")}
                        </span>
                      ) : r.statut === "signale" ? (
                        <MotDuChamp etat={etatDeLaValeur("signale")} />
                      ) : r.statut === "prouve" ? (
                        <MotDuChamp etat={etatDeLaValeur("prouve")} />
                      ) : null}
                    </span>
                    {l.montant ? (
                      <span className="vl">
                        <bdi>{l.montant}</bdi>
                      </span>
                    ) : null}
                    {ouvrir ? (
                      <button
                        type="button"
                        className="f-crayon"
                        onClick={ouvrir}
                        aria-label={t("pme.crayon.modifier", { champ: titre })}
                        title={t("pme.crayon.modifier", { champ: titre })}
                      >
                        <svg viewBox="0 0 24 24" className="g" aria-hidden>
                          <path d="M4 20h4L19 9l-4-4L4 16z" />
                        </svg>
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
          <p className="fam-note">{t(cle(`pme.vue.note.${vue.grille}`))}</p>
        </>
      );
    // Le suivi : où elle est rangée, son passage chez le cabinet, la carte du circuit (sur un écran
    // sobre, elle suit déjà les gestes), puis les sorties — dont « Supprimer cette pièce ».
    return piece ? (
      <>
        <Suivi
          piece={piece}
          suivi={dossier.data!.suivi}
          nomDuCabinet={dossier.data!.suivi?.vuePar ?? cabinet.data?.name ?? null}
        />
        {sobre ? null : <CarteDuCircuit g={g} />}
        <SortiesDuCircuit g={g} />
      </>
    ) : null;
  };
  const panneau = panneauDe(onglet);

  if (montrerPiece)
    return (
      <VisionneuseDeLaPiece
        contenu={dossier.data?.contenu}
        zone={zone}
        label={motDuType}
        fermer={() => setMontrerPiece(false)}
      />
    );

  return (
    <div data-ecran="dossier" className="fam">
      <div className="top">
        <button
          type="button"
          className="bk"
          aria-label={t("pme.regler.retour")}
          onClick={() => revenir("/pme/list")}
        >
          <svg viewBox="0 0 24 24" className="g" aria-hidden>
            <path d="M14.5 5.5L8 12l6.5 6.5" />
          </svg>
        </button>
        <span className="ttl">{motDuType}</span>
        {sobre ? (
          <button
            type="button"
            className="bk"
            aria-label={t("pme.piece.plusDActions")}
            onClick={() => allerA("suivi")}
          >
            <svg viewBox="0 0 24 24" className="g" aria-hidden>
              <circle cx="5" cy="12" r="1.2" />
              <circle cx="12" cy="12" r="1.2" />
              <circle cx="19" cy="12" r="1.2" />
            </svg>
          </button>
        ) : (
          <span className="fam-pastille">{t(cle(`pme.famille.${ecran.famille}`))}</span>
        )}
      </div>

      <CoteACote
        document={
          bureau ? (
            dossier.data?.contenu ? (
              <DocumentView contenu={dossier.data.contenu} highlight={zone} label={motDuType} />
            ) : (
              <p className="pb-vide">{t("pme.doc.error")}</p>
            )
          ) : null
        }
      >
        {sobre ? (
          /*
           * L'EN-TÊTE SOBRE, fidèle à la facture : la vignette, la pastille du circuit, le nom du
           * type (sans crayon : il ne se corrige pas, il se choisit) et la puce famille · type, dont
           * le crayon change le type tant que la pièce n'est pas engagée — la base le redit.
           */
          <div className="f-id">
            <button
              type="button"
              className="f-vign"
              aria-label={t("pme.famille.voirLaPiece")}
              onClick={() => setMontrerPiece(true)}
            >
              <ApercuDePiece pieceId={pieceId} />
            </button>
            <div className="f-qui">
              {statut ? (
                <span className={`f-etat ${TON_PME[statut.statut]}`} data-retour-cle="statut">
                  <i />
                  {g.motDuStatut(statut)}
                </span>
              ) : (
                <span className={`f-etat ${etat.ton}`} data-retour-cle="statut">
                  <i />
                  {etat.count === undefined ? t(etat.cle) : t(etat.cle, { count: etat.count })}
                </span>
              )}
              <div className="f-nom-bloc">
                <h1 className="f-nom">
                  <span>{motDuType}</span>
                </h1>
              </div>
              <div className="f-typ" data-retour-cle="type">
                {piece && STATUTS_PRECISABLES.has(piece.status) ? (
                  <button
                    type="button"
                    className="puce"
                    disabled={retyper.isPending}
                    onClick={() => setChoisirLeType(true)}
                    aria-label={`${puceDuType} — ${t("pme.piece.type.modifier")}`}
                  >
                    {puceDuType}
                    <svg viewBox="0 0 24 24" className="g" aria-hidden>
                      <path d="M4 20h4L19 9l-4-4L4 16z" />
                    </svg>
                  </button>
                ) : (
                  <span className="puce">{puceDuType}</span>
                )}
              </div>
            </div>
          </div>
        ) : (
          /*
           * L'en-tête d'un écran à relire : la vignette, comme sur la facture et l'écran sobre — elle
           * ouvre la pièce en plein écran (11 décembre 2026 : ces écrans n'en avaient pas).
           */
          <div className="fam-tete avec-vignette">
            <button
              type="button"
              className="f-vign"
              aria-label={t("pme.famille.voirLaPiece")}
              onClick={() => setMontrerPiece(true)}
            >
              <ApercuDePiece pieceId={pieceId} />
            </button>
            <div className="fam-tete-texte">
              <span className={`f-etat ${etat.ton}`} data-retour-cle="statut">
                <i />
                {etat.count === undefined ? t(etat.cle) : t(etat.cle, { count: etat.count })}
              </span>
              <h1>{typeDeLaPersonne ? motDuType : (tete.titre ?? motDeLaGrille)}</h1>
              {tete.sous ? <p className="fam-sous">{tete.sous}</p> : null}
            </div>
          </div>
        )}

        {principale ? (
          <div className="fam-cle" data-retour-cle="cle">
            <span className="fam-cle-lb">{t(cle(`pme.vue.role.${principale.role}`))}</span>
            <button
              type="button"
              className={renduPrincipal === null ? "fam-cle-v am" : "fam-cle-v"}
              onClick={voir(principale)}
              disabled={!voir(principale)}
              aria-label={t("pme.famille.voir", {
                champ: t(cle(`pme.vue.role.${principale.role}`)),
              })}
            >
              <bdi>
                {principalCache
                  ? t("pme.famille.montantSurLaPiece")
                  : (renduPrincipal ?? controle?.vide ?? t("pme.capture.lu.nonLu"))}
              </bdi>
            </button>
            {autres.length > 0 ? <div className="fam-cle-autres">{autres.map(ligne)}</div> : null}
            {controle ? (
              <p className="fam-controle" data-ton={controle.ton}>
                <span aria-hidden className="ic">
                  {controle.ton === "ok" ? "✓" : controle.ton === "am" ? "!" : "·"}
                </span>
                <span>{controle.texte}</span>
              </p>
            ) : null}
          </div>
        ) : null}

        <DemandesDuCircuit g={g} />
        <RefusDuRappel g={g} />
        {!sobre && piece ? <NoteDeLaPiece g={g} /> : null}
        {decision}
        {crayon && decimales !== null ? (
          <FeuilleDeLaLecture
            titre={crayon.titre}
            cases={crayon.cases}
            sens={crayon.sens}
            devise={pme.currency}
            decimales={decimales}
            enCours={corrigerLaLecture.isPending}
            faitLe={crayonFaitLe}
            erreur={crayonErreur}
            onEnregistrer={(valeurs, sens) =>
              corrigerLaLecture.mutate(crayon.corrections(valeurs, sens))
            }
            onFermer={() => setCrayon(null)}
            onTermine={() => setCrayon(null)}
          />
        ) : null}
        {choisirLeType && piece ? (
          <QuestionDuType
            documents={[motDuType]}
            actuel={{ typeDeDocument: piece.documentKind, kind: null, grille: vue.grille }}
            sensAuCabinet={cabinet.data?.tientLesLivres ?? false}
            mode="correction"
            onRepondre={(code, sens, grille) => {
              setChoisirLeType(false);
              retyper.mutate({ code, ...(grille ? { grille } : {}), ...(sens ? { sens } : {}) });
            }}
            onAnnuler={() => setChoisirLeType(false)}
          />
        ) : null}

        {erreur ? (
          <div className="rev">
            <span className="q lock">
              <i />
              {t("common.error")}
            </span>
            <p>{erreur}</p>
          </div>
        ) : null}

        {sobre ? (
          /*
           * L'écran sobre n'a rien à lire : pas d'onglets. La pièce s'ouvre par la vignette, en plein
           * écran, comme sur la facture ; dessous, son suivi, titré, et ses sorties. Au bureau, la
           * pièce est à gauche, comme sur la facture (recette du 9 décembre 2026).
           */
          <section className="f-pan f-suivi" aria-labelledby="titre-du-suivi">
            <h2 id="titre-du-suivi" className="f-sec">
              {t("pme.famille.onglet.suivi")}
            </h2>
            {panneauDe("suivi")}
          </section>
        ) : (
          <>
            <div
              className={onglets.length > 3 ? "f-ong fam-ong serre" : "f-ong fam-ong"}
              role="tablist"
              id="onglets-de-la-piece"
              aria-label={t("pme.piece.onglets")}
              style={{ "--n": onglets.length } as CSSProperties}
            >
              {onglets.map((o) => (
                <button
                  key={o.code}
                  type="button"
                  role="tab"
                  id={`onglet-${o.code}`}
                  aria-controls={`panneau-${o.code}`}
                  aria-selected={onglet === o.code}
                  onClick={() => setOnglet(o.code)}
                >
                  {t(o.libelle)}
                </button>
              ))}
            </div>
            <div
              className="f-pan"
              role="tabpanel"
              id={`panneau-${onglet}`}
              aria-labelledby={`onglet-${onglet}`}
            >
              {panneau}
            </div>
          </>
        )}
      </CoteACote>
      {region}
    </div>
  );
}

/** L'échéance d'une famille qui en porte une : posée par le comptable, jamais calculée par Malica. */
function LigneDEcheance() {
  const { t } = useI18n();
  return (
    <div className="f-ligne">
      <span className="bd">
        <span className="lb">{t("pme.famille.echeance")}</span>
        <span className="fam-az">{t("pme.famille.echeance.posee")}</span>
      </span>
      <span className="vl" aria-label={t("pme.famille.echeance.posee")}>
        —
      </span>
    </div>
  );
}

/** Où en est la pièce : où elle est rangée, et son passage chez le cabinet. */
function Suivi({
  piece,
  suivi,
  nomDuCabinet,
}: {
  piece: { vis: string; createdAt: string };
  suivi: Parameters<typeof ouEnEstLaPiece>[0];
  nomDuCabinet: string | null;
}) {
  const { t, locale } = useI18n();
  const etapes = ouEnEstLaPiece(suivi);
  return (
    <>
      <div className="f-carte f-cab">
        <p className="f-cab-etat">
          {piece.vis === "personnel"
            ? t("pme.famille.suivi.privee")
            : piece.vis === "partage"
              ? t("pme.piece.ou")
              : t("pme.famille.suivi.bibliotheque")}
        </p>
        <p className="fam-note">
          {t("pme.famille.suivi.deposee", { date: momentDeLEnvoi(piece.createdAt, locale).quand })}
        </p>
      </div>
      {piece.vis === "partage" ? (
        <div className="f-carte f-jr">
          {etapes.map((e) => (
            <div key={e.cle} className={e.le !== null ? "faite" : "attente"}>
              <i />
              <span>
                {motDuStatut({ statut: e.cle, chez: "cabinet", qui: null }, nomDuCabinet, t)}
              </span>
              <u>{e.le ? momentDeLEnvoi(e.le, locale).quand : t("pme.piece.ou.avenir")}</u>
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}
