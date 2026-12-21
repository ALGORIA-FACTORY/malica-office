/**
 * La situation fiscale — lue sur la carte d'identification, arrêtée par la personne.
 *
 * Écran de la PME : régime, assujettissement à la TVA, forme de la société et exercice du
 * dossier. Le dirigeant photographie sa carte ; Malica lit et REMPLIT le formulaire sans
 * l'enregistrer, et ce qu'elle n'a pas su lire reste vide au lieu d'être deviné. La personne
 * corrige, puis enregistre : c'est elle qui arrête (R10).
 *
 * Sans cette fiche, Malica ne peut ni qualifier une opération ni répondre sur une
 * déduction. Les régimes et les formes proposés viennent de la base (R8), pas du code. Il
 * n'existe pas de maquette de cet écran : il emploie les éléments de la famille « papiers ».
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useState } from "react";

import { FichierNonPdf, files, type PickedFile } from "@/capabilities/files";
import { Aide, type ParagrapheDAide } from "@/components/malica/aide";
import { MalicaAvatar } from "@/components/malica/office-ui";
import { usePme, type CaptureKind } from "@/components/malica/pme-context";
import { SourcesDeCapture } from "@/components/malica/sources-de-capture";
import { usePriseDeVue } from "@/hooks/use-prise-de-vue";
import { useI18n } from "@/i18n";
import type { MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { libelleDuRegime } from "@/lib/libelle-du-regime";
import { office } from "@/verticals/malica-office/composition";
import type { RegimeDisponible } from "@malica/socle/ports/repositories";
import { useRevenir } from "@/hooks/use-revenir";
import { useDossiers } from "@/hooks/use-dossiers";
import { clePiecesLues } from "@/hooks/use-pieces-lues";
import { deposerUnPapier } from "@/lib/deposer-un-papier";
import { vidage } from "@/lib/hors-ligne";
import { MatriculeDeLaFiche } from "@/components/malica/matricule-de-la-fiche";
import type { CasesDuMatriculeLues } from "@/lib/etat-du-matricule";
import { dossierDeLaPiece } from "@/lib/dossiers";
import { ecrireJourEtMois, joursDuMois, lireJourEtMois } from "@/lib/jour-de-cloture";
import { RAISON_LONGUE } from "@/lib/lecture";
import { visibiliteALaCapture } from "@/lib/visibilite-a-la-capture";
import { codeDeLecture } from "@malica/socle/issue-de-lecture";

export const Route = createFileRoute("/_authenticated/pme/fiche")({
  head: () => ({
    meta: [
      { title: "Votre situation fiscale — Malica Office" },
      {
        name: "description",
        content:
          "Le régime, l'assujettissement à la TVA et l'exercice du dossier, lus sur la carte d'identification fiscale et confirmés par vous.",
      },
      { property: "og:title", content: "Votre situation fiscale — Malica Office" },
      {
        property: "og:description",
        content: "Photographiez votre carte : je lis, vous confirmez.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: FicheFiscale,
});

const OU = "routes/_authenticated/pme.fiche";

/**
 * Le type sous lequel la carte lue entre dans la bibliothèque.
 *
 * Un CODE du référentiel (`ref.document_types`), comme `recu_de_paiement` ou
 * `justificatif_paiement` ailleurs — pas une valeur réglementaire. Son dossier
 * (« Fiscal et social ») n'est pas écrit ici : il vient de
 * `ref.document_types.dossier`, et la base refuse un code qu'elle ne connaît pas
 * (`refus.referentiel.type_de_document`).
 */
const TYPE_DE_LA_CARTE = "carte_identification_fiscale";

/** Ce que la lecture a lu, et de quoi le ranger — le PDF n'est fabriqué qu'après une lecture réussie. */
interface CarteALire {
  image: Blob;
  papier: () => Promise<PickedFile | null>;
}

/**
 * La situation fiscale du dossier — lue sur la carte, arrêtée par la personne.
 *
 * ============================================================ POURQUOI CET ÉCRAN
 *
 * Sans lui, Malica ignore si le dossier est assujetti à la TVA et s'il relève
 * du réel. Elle ne peut donc ni qualifier une opération, ni répondre sur une
 * déduction — ses deux issues seraient de supposer en silence, ou d'interroger
 * le client à chaque question.
 *
 * ============================================================ POURQUOI LA CARTE
 *
 * Le référentiel fiscal porte ceci : « Condition d'application du taux 3 % aux
 * personnes physiques : présentation de la CARTE D'IDENTIFICATION FISCALE
 * régime réel » — Article 52-I-a. Le droit tunisien désigne lui-même cette
 * carte comme la preuve du régime. La lire est plus sûr que de la demander :
 * un dirigeant se trompe sur son régime, la carte non.
 *
 * ====================================================== ELLE LIT, VOUS ARRÊTEZ
 *
 * La lecture REMPLIT le formulaire, elle ne l'enregistre pas. Tout reste
 * modifiable, et ce qu'elle n'a pas su lire reste vide au lieu d'être deviné.
 * C'est R10 : Malica propose, l'expert arrête le paramétrage.
 *
 * ================================================= IL N'Y A PAS DE DESSIN DE CET ÉCRAN
 *
 * Mesuré, et c'est le fait central de cette conversion. La maquette
 * `malica-manquants.html` dessine SIX vues — `prive`, `rub`, `ech`, `tva`,
 * `cab`, `arr` — et aucune n'est la fiche. `rub` est le renommage des
 * rubriques, pas l'identité de l'entreprise : la prendre pour elle aurait été
 * une erreur de lecture.
 *
 * On n'invente donc pas un dessin : on EMPLOIE les primitives de la famille,
 * relevées une à une dans `styles-pme.css` sous
 * `[data-surface="pme"] [data-famille="papiers"]`. La fiche est un formulaire,
 * et cette famille en porte déjà le vocabulaire :
 *
 *   `.pan` + `.pan p` + `.pan .champ`      le panneau, sa question, son champ
 *   `.pan .chx` + `button` + `button.on`   un choix parmi plusieurs
 *   `.pan .fixe`                           la mention qui ne bouge pas
 *   `.pan .bil` + `b`                      le bilan de ce qui va être inscrit
 *   `.pan .b` + `button` + `button.sec`    les actions, de poids différents
 *   `.sec:not(button)` + `h2` + `span`     le titre de section et son compteur
 *   `.sgn` + `.dit`                        la voix de Malica
 *   `.mur`                                 une mention d'information
 *   `.card` + `p`                          le mur d'erreur (comme `pme.regler`)
 *   `.go` + `.pr`                          l'engagement, en bas
 *
 * `rub.premium` rendu a servi d'exemple de référence de ce langage en
 * situation ; il n'a pas servi de dessin.
 *
 * ========================================== LES QUATRE ARBITRAGES, FAUTE DE DESSIN
 *
 * 1. UN `.top`, PARCE QUE LES SIX VUES EN ONT UN. Mesure : les six vues
 *    dessinées portent toutes `.top` avec un `.ttl` (« Rubriques », « TVA du
 *    mois », « Votre société »…). La convention de la famille est donc qu'un
 *    écran porte son en-tête. Conséquence assumée, et c'est la règle du dépôt
 *    qui la produit : `.app:has([data-ecran] .top) > header{display:none}`
 *    masque l'en-tête du layout — donc `EntetePme`, le sélecteur de dossier.
 *    `pme.regler` a déjà arbitré ainsi, et c'est validé.
 *
 * 2. `.chx` PARTOUT, JAMAIS `.seg`. La famille offre les deux. `.seg button`
 *    est en `flex:1` : il répartit à parts égales et suppose donc qu'on
 *    connaisse le NOMBRE d'options. Or les options viennent de la base
 *    (`regimesDisponibles`, `formesDisponibles`) : leur cardinalité n'est pas
 *    connue à l'écriture. `.pan .chx` est en `flex-wrap:wrap` et tolère
 *    n'importe quel nombre. Choisir `.seg` aurait été parier sur le
 *    référentiel ; R8 l'interdit. `.seg` reste donc inemployé ici.
 *
 * 3. QUATRE PANNEAUX, PAS HUIT. `.pan .champ` n'a pas de `margin-top` dans la
 *    feuille : il y est dessiné comme PREMIER enfant du panneau (`rub` renomme
 *    une seule chose). Un panneau par champ aurait donné huit `.sec` à
 *    1,0625 rem — un formulaire en titres. On groupe donc par décision : le
 *    régime, la société, l'exercice, l'arrêt.
 *
 * 4. LE POIDS DES DEUX ACTIONS. Enregistrer ENGAGE : c'est `.go .pr`, le
 *    bouton d'engagement de la famille — celui par lequel `arr` crée la
 *    société. `.go .sc2` reste inemployé : aucune seconde action de bas de
 *    page n'est vraie ici, et `.top .bk` fait déjà le retour. On ne fabrique
 *    pas un bouton pour remplir une primitive.
 *
 *    Photographier AIDE à remplir. Ce fut le bouton léger `.pan .b
 *    button.sec`, ouvrant un autre écran de caméra que les pièces ; depuis le
 *    23 novembre 2026 (« je veux tous comme 2 »), ce sont les trois sources
 *    d'« Ajouter des pièces » (`SourcesDeCapture`), à l'identique : une seule
 *    capture dans le produit, et la carte se prend comme une pièce.
 *
 * ============================================ LES TROIS TROUS, ET CE QU'ILS ÉTAIENT
 *
 * Cette conversion en a signalé trois. **Deux étaient des artefacts de relevé,
 * un seul était réel** — et les trois sont tranchés dans la feuille, le
 * 18 octobre, avec des valeurs lues et non choisies :
 *
 * - `.foot` n'était PAS absent. `[data-surface="pme"] .foot` est déclaré au
 *   niveau de la surface : il peint les treize écrans. Le relevé le cherchait
 *   sous `[data-famille="papiers"]`, où il n'a effectivement aucune règle — et
 *   en a conclu qu'il était nu. La phrase de clôture reprend donc `.foot`.
 *
 * - L'état éteint n'était PAS absent non plus. La feuille écrit ses états
 *   éteints en SÉLECTEUR D'ATTRIBUT — `.btn[disabled]{opacity:.4}` — jamais en
 *   pseudo-classe `:disabled`. Un relevé cherchant `:disabled` trouve zéro
 *   règle et refait en style en ligne, à la même valeur, ce qui existait.
 *   La famille a maintenant sa propre règle `[disabled]`, au `.4` de la
 *   surface, sur ses quatre primitives de bouton. Les deux `style={ETEINT}`
 *   de ce fichier sont partis avec.
 *
 * - Le champ de saisie, lui, manquait VRAIMENT. `.pan .champ` existe, mais le
 *   dessin ne l'emploie qu'en premier enfant et sur un `<div>` d'affichage,
 *   jamais sur un `<input>` — qui n'hérite ni la police ni la couleur et ne
 *   prend pas la largeur de son conteneur. La feuille porte les deux règles
 *   qui manquaient, avec le `.75rem` de `.pan p` et `.pan .chx`.
 *
 * La leçon, et elle vaut au-delà de cet écran : **un grep trop étroit ressemble
 * à une absence.** Deux fois sur trois ici, le relevé a conclu « 0 règle » là
 * où la règle existait sous une autre forme ou à une autre portée. Chercher
 * une classe sous le seul sélecteur attendu ne dit pas qu'elle n'est pas
 * peinte ailleurs.
 */
function FicheFiscale() {
  const { t, locale } = useI18n();
  const pme = usePme();
  /** Société archivée : la fiche se lit, rien ne s'y choisit ni ne s'y saisit (re-test F-21). */
  const archivee = pme.archivee === true;
  const qc = useQueryClient();
  const navigate = useNavigate();
  const revenir = useRevenir();

  const [erreur, setErreur] = useState<string | null>(null);
  const [luDeLaCarte, setLuDeLaCarte] = useState<Set<string>>(new Set());
  const [rangee, setRangee] = useState(false);
  /** Le matricule lu sur la carte : `undefined` tant qu'aucune carte n'est lue, `null` s'il n'y est pas. */
  const [matriculeLu, setMatriculeLu] = useState<string | null | undefined>(undefined);
  /** Les cases du matricule relues une à une sur la carte, quand le numéro ne s'est pas composé. */
  const [casesLues, setCasesLues] = useState<CasesDuMatriculeLues | null>(null);
  /** La clé de la carte dans la file : la correction du matricule cite la pièce qu'elle devient. */
  const [cleDeLaCarte, setCleDeLaCarte] = useState<string | null>(null);
  const [matriculeCorrige, setMatriculeCorrige] = useState<{ lettre: boolean } | null>(null);
  const sept = useDossiers();
  /** Le dossier de la bibliothèque où la carte entre : lu dans le référentiel, jamais écrit ici. */
  const dossierDeLaCarte = sept.parCode(
    dossierDeLaPiece({ typeDeDocument: TYPE_DE_LA_CARTE, kind: null }, sept.types),
  );

  const [regimeImposition, setRegimeImposition] = useState("");
  const [regimeTva, setRegimeTva] = useState("");
  const [prorata, setProrata] = useState("");
  const [secteur, setSecteur] = useState("");
  const [debut, setDebut] = useState("");
  const [cloture, setCloture] = useState("");
  const [forme, setForme] = useState("");
  const [mode, setMode] = useState("");

  const regimes = useQuery({
    queryKey: ["regimes", pme.jurisdiction],
    queryFn: () => office().identity.regimesDisponibles(pme.jurisdiction),
  });
  const formes = useQuery({
    queryKey: ["formes", pme.jurisdiction],
    queryFn: () => office().identity.formesDisponibles(pme.jurisdiction),
  });
  // Les codes viennent du référentiel ; leur libellé, du dictionnaire.
  const choixDe = (axe: "forme" | "mode") =>
    (formes.data ?? [])
      .filter((f) => f.axe === axe)
      .map((f) => ({ code: f.code, libelle: libelleDuChoix(axe, f.code, t) }));

  const courante = useQuery({
    queryKey: ["fiche", pme.tenantId],
    queryFn: () => office().identity.ficheCourante(pme.tenantId),
  });

  const parAxe = (axe: RegimeDisponible["axe"]) =>
    (regimes.data ?? [])
      .filter((r) => r.axe === axe)
      .map((r) => ({ ...r, libelle: libelleDuRegime(r, t) }));

  /**
   * Le fondement légal du régime choisi, tel que la base le porte.
   *
   * `RegimeDisponible` porte un champ `fondement` : il se lit dans le ⓘ du titre
   * (6 décembre 2026), sous le nom de son axe. Rien n'est inventé : si la base ne
   * donne pas de fondement, le paragraphe n'existe pas.
   */
  const fondementDe = (axe: RegimeDisponible["axe"], code: string) =>
    code
      ? ((regimes.data ?? []).find((r) => r.axe === axe && r.code === code)?.fondement ?? null)
      : null;

  /*
   * La fiche en place remplit le formulaire.
   *
   * Sans cela, un expert qui revient sur cet écran voit des champs vides
   * alors qu'une situation EST établie — et l'enregistrer effacerait ce qui y
   * était, puisque la nouvelle fiche clôture l'ancienne. On modifie ce qui
   * existe, on ne repart pas de zéro.
   *
   * Une seule fois : la garde empêche d'écraser ce que la personne vient de
   * saisir à chaque nouvelle réponse du serveur.
   */
  const [seme, setSeme] = useState(false);
  useEffect(() => {
    const f = courante.data;
    if (!f || seme) return;
    setRegimeImposition(f.regimeImposition ?? "");
    setRegimeTva(f.regimeTva ?? "");
    setProrata(f.prorataTva ?? "");
    setSecteur(f.secteur ?? "");
    setDebut(f.debutActivite ?? "");
    setCloture(f.clotureExercice ?? "");
    setForme(f.formeJuridique ?? "");
    setMode(f.modeDepot ?? "");
    setSeme(true);
  }, [courante.data, seme]);

  /*
   * ======================================== LA CARTE LUE ENTRE DANS LA BIBLIOTHÈQUE
   *
   * 6 décembre 2026, le dirigeant : la carte importée doit se retrouver dans la
   * bibliothèque, avec les documents fiscaux. Elle y entre par le MÊME chemin
   * qu'une pièce photographiée (`deposerUnPapier`) : la file, hors ligne compris,
   * la visibilité de la capture (`personnel` : rien ne part au cabinet sans un
   * geste), et le dossier que le référentiel donne à son type. La file ne
   * demande pas de lecture d'un papier `personnel` : la carte, déjà lue ici,
   * n'est pas relue — ni payée — une seconde fois.
   *
   * Seulement après une lecture RÉUSSIE : une photo floue que l'œil n'a pas pu
   * lire n'a rien à faire dans la bibliothèque.
   *
   * La carte arrive donc dans Privé, pas dans la bibliothèque de la société :
   * c'est le choix le plus sûr (aucune pièce ne quitte l'espace privé sans un
   * geste), et le message `pme.fiche.carteRangee` le dit tel quel au lieu de
   * promettre la bibliothèque. Le geste « Ranger » de la page de la pièce fait
   * le reste.
   */
  const rangement = useMutation({
    mutationFn: async (papier: CarteALire["papier"]) => {
      const pris = await papier();
      if (!pris) return null;
      return deposerUnPapier(pris, {
        tenantId: pme.tenantId,
        entityId: pme.entityId,
        vis: visibiliteALaCapture({ mandatActif: pme.aUnCabinet }),
        documentKind: TYPE_DE_LA_CARTE,
      });
    },
    onSuccess: async (cle) => {
      if (cle === null) return;
      setRangee(true);
      setCleDeLaCarte(cle);
      await qc.invalidateQueries({ queryKey: clePiecesLues(pme.tenantId) });
    },
    onError: (e: unknown) =>
      setErreur(
        t("pme.fiche.carteNonRangee", { raison: texteDeLErreur(e, OU, t("common.error")) }),
      ),
  });

  /** Une image, lue par l'œil, qui remplit le formulaire sans rien décider. */
  const lecture = useMutation({
    // Les octets partent tels quels : l'œil les reçoit par leur propre route,
    // sans passer par une adresse de données de plusieurs mégaoctets.
    mutationFn: async (carte: CarteALire) => ({
      res: await office().malica.lireCarte({
        jurisdiction: pme.jurisdiction,
        tenantId: pme.tenantId,
        fichier: carte.image,
      }),
      papier: carte.papier,
    }),
    onMutate: () => {
      setRangee(false);
      setCleDeLaCarte(null);
      setMatriculeLu(undefined);
      setCasesLues(null);
      setMatriculeCorrige(null);
    },
    onSuccess: ({ res, papier }) => {
      setErreur(null);
      const c = res.carte;
      const lus = new Set<string>();
      // On ne remplit QUE ce qui a été lu. Un champ absent reste vide : c'est
      // une information, pas un trou à combler.
      if (c.regime_imposition) {
        setRegimeImposition(c.regime_imposition);
        lus.add("regime_imposition");
      }
      if (c.regime_tva) {
        setRegimeTva(c.regime_tva);
        lus.add("regime_tva");
      }
      if (c.activite) {
        setSecteur(c.activite);
        lus.add("secteur");
      }
      if (c.debut_activite) {
        setDebut(c.debut_activite);
        lus.add("debut_activite");
      }
      setLuDeLaCarte(lus);
      setMatriculeLu(c.matricule_fiscal);
      setCasesLues(c.matricule_cases ?? null);
      rangement.mutate(papier);
    },
    onError: (e: unknown) => {
      // La lecture parle en codes (« lecture.illisible ») : la même phrase que pour une pièce.
      const code = e instanceof Error ? codeDeLecture(e.message) : null;
      setErreur(code ? t(RAISON_LONGUE[code]) : texteDeLErreur(e, OU, t("common.error")));
    },
  });

  /*
   * ======================================== LA CARTE SE PREND COMME UNE PIÈCE
   *
   * 23 novembre 2026, sur Android : la carte ouvrait l'ancien écran de cadrage
   * (« Cadrez la facture entière dans l'écran »), quand les pièces ouvraient
   * le scanner de l'appareil. « Je veux tous comme 2. » La carte emploie donc
   * les mêmes sources que « Ajouter des pièces » (`SourcesDeCapture`), la
   * même caméra (`usePriseDeVue`) et les mêmes sélecteurs (`files.choisir`).
   *
   * Ce qui ne change pas : l'image obtenue part à `lecture`, la même lecture
   * qu'avant, qui remplit sans enregistrer et marque ce qu'elle a lu.
   */
  const importer = useMutation({
    // Une carte se lit sur une face : un seul fichier, le premier.
    mutationFn: async (moyen: CaptureKind) => (await files.choisir(moyen, false))[0] ?? null,
    // Importée, la carte est déjà un PDF (une image est cadrée et encodée par `files`).
    onSuccess: (pris) => {
      if (pris) lecture.mutate({ image: pris.blob, papier: () => Promise.resolve(pris) });
    },
    onError: (e: unknown) =>
      setErreur(
        e instanceof FichierNonPdf
          ? t("pme.file.pasUnPdf", { noms: e.noms.join(", ") })
          : texteDeLErreur(e, OU, t("common.error")),
      ),
  });
  const prise = usePriseDeVue({
    // Une carte tient sur une face : le scanner de l'appareil s'arrête à une page.
    pagesMax: 1,
    surPages: (pages, dejaCadrees) => {
      const image = pages[0];
      // L'œil lit l'image ; la bibliothèque garde un PDF, comme pour toute pièce photographiée.
      if (image)
        lecture.mutate({
          image,
          papier: () => files.scanPages([image], { dejaCadree: dejaCadrees }, "carte"),
        });
    },
    /*
     * Le repli DOIT photographier : sur un téléphone en HTTP, là où notre
     * cadrage est refusé, c'est le seul chemin. L'appareil photo natif donne
     * la même image, et la lecture qui suit est identique.
     */
    surRepli: () => importer.mutate("photo"),
  });
  /*
   * ========================================== LE MATRICULE, COMPARÉ À LA CARTE
   *
   * 7 décembre 2026 : le matricule inscrit à l'inscription se montre ici, et la carte lue le
   * confirme ou le contredit. La forme de lecture vient du pack (R4) ; la correction passe par
   * sa porte, sur un geste confirmé, avec la carte rangée comme preuve au journal.
   */
  const formatDuMatricule = useQuery({
    queryKey: ["format-du-matricule", pme.jurisdiction],
    queryFn: () => office().identity.formatDuMatricule(pme.jurisdiction),
    enabled: matriculeLu !== undefined,
    staleTime: Infinity,
  });
  const correctionDuMatricule = useMutation({
    mutationFn: async (matricule: string) => {
      // La carte part par la file : on attend la pièce qu'elle devient, sans bloquer au-delà.
      const element = cleDeLaCarte ? await vidage().attendre(cleDeLaCarte, 8_000) : null;
      return office().identity.corrigerMatricule({
        tenantId: pme.tenantId,
        matricule,
        pieceId: element?.pieceId ?? null,
      });
    },
    onSuccess: async (r) => {
      setErreur(null);
      setMatriculeCorrige({ lettre: r.avertissement === "lettre" });
      await qc.invalidateQueries({ queryKey: ["my-organizations"] });
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  const occupe = lecture.isPending || importer.isPending || rangement.isPending;

  const enregistrement = useMutation({
    mutationFn: () =>
      office().identity.etablirFiche({
        tenantId: pme.tenantId,
        regimeImposition: regimeImposition || null,
        regimeTva: regimeTva || null,
        prorataTva: regimeTva === PARTIEL && prorata ? Number(prorata) : null,
        secteur: secteur.trim() || null,
        debutActivite: debut || null,
        clotureExercice: cloture || null,
        formeJuridique: forme || null,
        modeDepot: mode || null,
        // La source dit d'où vient la fiche, et elle ne ment pas : « carte »
        // seulement si l'œil a réellement rempli quelque chose.
        source: luDeLaCarte.size > 0 ? ("carte" as const) : ("saisie" as const),
        validFrom: AUJOURDHUI(),
      }),
    onSuccess: async () => {
      setErreur(null);
      await qc.invalidateQueries({ queryKey: ["fiche", pme.tenantId] });
      void navigate({ to: "/pme" });
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  /*
   * Le bilan, compté — pas estimé.
   *
   * `.pan .bil` est la primitive du « voici ce qui va être inscrit ». Elle a
   * besoin d'un chiffre vrai : on compte les sept champs que `etablirFiche`
   * transporte toujours. Le prorata n'y est pas — il n'existe que pour un
   * assujetti partiel, et un total qui bougerait selon la TVA ne se lirait
   * pas.
   */
  const CHAMPS = [regimeImposition, regimeTva, secteur.trim(), debut, cloture, forme, mode];
  const remplis = CHAMPS.filter((v) => v !== "").length;

  const rien = remplis === 0;
  // Les listes et la fiche viennent de la base ; si elle ne répond pas, on le dit.
  const echecLecture =
    regimes.error ?? formes.error ?? courante.error ?? formatDuMatricule.error ?? null;
  const dateLisible = (iso: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(iso)
      ? new Intl.DateTimeFormat(locale, {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          timeZone: "UTC",
        }).format(new Date(`${iso}T00:00:00Z`))
      : iso;

  const marque = t("fiche.marqueLue");

  /*
   * Le 6 décembre 2026 (maquette « Régime d'imposition ») : l'écran ne garde que
   * les gestes — la carte, les pastilles, les dates, Enregistrer. Les explications,
   * les fondements légaux que la base porte, le bilan et la source passent derrière
   * le ⓘ du titre : rien n'est perdu, rien ne s'écrit en permanence.
   */
  const fondements = (["imposition", "tva"] as const)
    .map((axe) => ({
      axe,
      texte: fondementDe(axe, axe === "imposition" ? regimeImposition : regimeTva),
    }))
    .filter((x): x is { axe: "imposition" | "tva"; texte: string } => x.texte !== null);
  const aide: ParagrapheDAide[] = [
    {
      texte: courante.data
        ? t("fiche.dejaEtablie", { depuis: dateLisible(courante.data.validFrom) })
        : t("fiche.sous"),
    },
    { texte: t("fiche.promesse") },
    ...fondements.map((x) => ({
      titre: t(x.axe === "imposition" ? "fiche.champ.imposition" : "fiche.champ.tva"),
      texte: x.texte,
    })),
    { titre: t("fiche.champ.forme"), texte: t("fiche.aide.forme") },
    {
      titre: dateLisible(AUJOURDHUI()),
      texte: `${remplis} ${t("pme.fiche.bilSur")} ${CHAMPS.length} ${t("pme.fiche.bilChamps")} ${
        courante.data ? t("pme.fiche.bilRemplace") : t("pme.fiche.bilPremiere")
      }`,
    },
    {
      titre:
        luDeLaCarte.size > 0 ? t("pme.fiche.fixeSourceCarte") : t("pme.fiche.fixeSourceSaisie"),
      texte: t("pme.fiche.regleSaisie"),
    },
  ];

  return (
    /*
     * `data-famille="papiers"` fait descendre les règles de la famille ;
     * `data-ecran="fiche"` est l'identité de l'écran. Les marges négatives annulent
     * le `px-4 py-5` du `<main>` du layout : `.top` et `.pad` portent leurs gouttières.
     */
    <div
      data-ecran="fiche"
      data-famille="papiers"
      className="-mx-4 -my-5 flex min-h-0 flex-1 flex-col"
    >
      {/* ── le retour aux Réglages, le titre, son ⓘ ─────────────────────── */}
      <div className="top">
        <button
          type="button"
          className="bk"
          aria-label={t("pme.regler.retour")}
          onClick={() => revenir("/pme/reglages")}
        >
          <svg viewBox="0 0 24 24" className="g" aria-hidden>
            <path d="M14.5 5.5L8 12l6.5 6.5" />
          </svg>
        </button>
        <span className="ttl">{t("fiche.champ.imposition")}</span>
        <Aide titre={t("fiche.champ.imposition")} paragraphes={aide} />
      </div>

      {/* Sur poste de bureau, deux colonnes : la carte et sa prise de vue à gauche, la fiche à droite. */}
      <div className="pad bp-deux bp-fiche">
        <div className="bp-colonne">
          {/* ── la voix de Malica, avec son visage ─────────────────────────
              Sans « Photographier » ni « Importer », sa phrase n'a plus d'objet (re-test F-21). */}
          {archivee ? null : (
            <div className="fi-voix">
              <MalicaAvatar size={44} alt="" rond />
              <p>{t("fiche.voix")}</p>
            </div>
          )}
          {lecture.isPending ? (
            <p className="fi-etat" role="status">
              {t("fiche.lecture")}
            </p>
          ) : null}
          {/*
           * Les trois sources d'« Ajouter des pièces », à l'identique : le grand bouton
           * vert, puis les deux imports. Elles AIDENT à remplir, elles n'engagent rien.
           * Une société archivée se lit, elle ne s'écrit plus (re-test F-21).
           */}
          {archivee ? null : (
            <SourcesDeCapture
              occupe={occupe}
              onPhotographier={prise.photographier}
              onImporter={importer.mutate}
            />
          )}

          <MatriculeDeLaFiche
            inscrit={pme.matricule}
            lu={matriculeLu}
            cases={casesLues}
            format={formatDuMatricule.data}
            lecture={archivee}
            enCours={correctionDuMatricule.isPending}
            onCorriger={(mf) => correctionDuMatricule.mutate(mf)}
          />
          {matriculeCorrige ? (
            <div className="mur" role="status">
              <IconeInfo />
              <p>
                {t("fiche.mf.corrige")}
                {matriculeCorrige.lettre ? ` ${t("fiche.mf.lettre")}` : ""}
              </p>
            </div>
          ) : null}

          {luDeLaCarte.size > 0 ? (
            <div className="mur">
              <IconeInfo />
              <p>{t("fiche.lu", { count: luDeLaCarte.size })}</p>
            </div>
          ) : null}
          {rangee && dossierDeLaCarte ? (
            <div className="mur" role="status">
              <IconeInfo />
              <p>{t("pme.fiche.carteRangee", { dossier: dossierDeLaCarte.libelle })}</p>
            </div>
          ) : null}

          {/* Le mur d'erreur, comme `pme.regler` l'a arrêté : `.card` + `p`. */}
          {erreur || echecLecture ? (
            <div className="card" role="alert">
              <p>{erreur ?? texteDeLErreur(echecLecture, OU, t("common.error"))}</p>
            </div>
          ) : null}
        </div>

        <div className="bp-colonne">
          {/* ── le régime, la TVA, la forme, le dépôt : des pastilles ──── */}
          <div className="pan">
            <Axe
              lecture={archivee}
              label={t("fiche.champ.imposition")}
              options={parAxe("imposition")}
              valeur={regimeImposition}
              onChange={setRegimeImposition}
              vide={t("fiche.nonRenseigne")}
              marque={luDeLaCarte.has("regime_imposition") ? marque : undefined}
            />
            <Axe
              lecture={archivee}
              label={t("fiche.champ.tva")}
              options={parAxe("tva")}
              valeur={regimeTva}
              onChange={(v) => {
                setRegimeTva(v);
                if (v !== PARTIEL) setProrata("");
              }}
              vide={t("fiche.nonRenseigne")}
              marque={luDeLaCarte.has("regime_tva") ? marque : undefined}
            />
            {/* Le prorata n'existe que pour un assujetti partiel : la base le
              refuse ailleurs, l'écran ne le propose donc pas ailleurs. */}
            {regimeTva === PARTIEL ? (
              <Champ
                lecture={archivee}
                label={t("fiche.champ.prorata")}
                valeur={prorata}
                onChange={setProrata}
                type="number"
                aide={t("fiche.aide.prorata")}
              />
            ) : null}
            {/* La forme et le mode de dépôt décident des délais : sans les deux,
              Malica ne dérive aucune échéance — et le dit. */}
            <Axe
              lecture={archivee}
              label={t("fiche.champ.forme")}
              options={choixDe("forme")}
              valeur={forme}
              onChange={setForme}
              vide={t("fiche.nonRenseigne")}
            />
            <Axe
              lecture={archivee}
              label={t("fiche.champ.mode")}
              options={choixDe("mode")}
              valeur={mode}
              onChange={setMode}
              vide={t("fiche.nonRenseigne")}
            />
          </div>

          {/* ── l'activité et l'exercice ───────────────────────────────── */}
          <div className="pan">
            <Champ
              lecture={archivee}
              label={t("fiche.champ.secteur")}
              valeur={secteur}
              onChange={setSecteur}
              marque={luDeLaCarte.has("secteur") ? marque : undefined}
            />
            <div className="fi-dates">
              <div>
                <Champ
                  lecture={archivee}
                  label={t("fiche.champ.debut")}
                  valeur={debut}
                  onChange={setDebut}
                  type="date"
                  marque={luDeLaCarte.has("debut_activite") ? marque : undefined}
                />
              </div>
              <div>
                <ChampJourEtMois
                  lecture={archivee}
                  label={t("fiche.champ.cloture")}
                  valeur={cloture}
                  onChange={setCloture}
                  aide={t("fiche.aide.clotureJourMois")}
                />
              </div>
            </div>
          </div>

          {/* `.go .pr` : le bouton d'engagement de la famille. */}
          {archivee ? null : (
            <div className="go">
              <button
                type="button"
                className="pr"
                disabled={rien || enregistrement.isPending}
                onClick={() => enregistrement.mutate()}
              >
                {t("fiche.enregistrer")}
              </button>
            </div>
          )}
        </div>
      </div>

      {prise.ecran}
    </div>
  );
}

/**
 * Le code du référentiel qui ouvre le prorata.
 *
 * Il était écrit trois fois en clair dans le corps de l'écran. C'est toujours
 * un code du référentiel écrit dans le composant — un défaut PRÉEXISTANT au
 * regard de R8, qui reste signalé et non corrigé ici : le réparer demande que
 * la base dise elle-même quel axe TVA ouvre un prorata (un drapeau sur
 * `RegimeDisponible`), et cela se décide au contrat, pas dans une route.
 * Nommé une seule fois, au moins, pour que la correction soit un geste.
 */
const PARTIEL = "partiel";

/** La date que `etablirFiche` inscrira — la même que le bilan annonce. */
const AUJOURDHUI = () => new Date().toISOString().slice(0, 10);

/** Le libellé d'un code du référentiel, dans la langue de la personne. */
function libelleDuChoix(axe: "forme" | "mode", code: string, t: (k: MessageKey) => string) {
  /*
   * DÉFAUT PRÉEXISTANT, SIGNALÉ. La LISTE vient bien de la base
   * (`formesDisponibles`) — R8 est tenue sur ce qui compte. Mais les libellés
   * passent par cette table de quatre entrées écrite ici : une forme nouvelle
   * au référentiel s'afficherait par son code brut. `FormeDisponible` ne
   * porte pas de `libelle`, là où `RegimeDisponible` en porte un — c'est au
   * contrat que ça se répare, pas dans cette route.
   */
  const CLES: Record<string, MessageKey> = {
    "forme.physique": "fiche.forme.physique",
    "forme.morale": "fiche.forme.morale",
    "mode.papier": "fiche.mode.papier",
    "mode.electronique": "fiche.mode.electronique",
  };
  const cle = CLES[`${axe}.${code}`];
  return cle ? t(cle) : code;
}

/**
 * Un axe du référentiel, répondu par un choix parmi plusieurs.
 *
 * `.pan .chx` et non `.seg` : les options viennent de la base, leur nombre
 * n'est pas connu à l'écriture, et `.chx` est en `flex-wrap:wrap` quand
 * `.seg button` est en `flex:1`. Voir l'arbitrage n° 2 de l'en-tête.
 *
 * « Non renseigné » est la première pastille et non une absence : sans elle,
 * une valeur posée ne se retirerait plus — le `<select>` qu'on remplace avait
 * une option vide, le groupe de boutons doit avoir la sienne.
 */
function Axe({
  label,
  options,
  valeur,
  onChange,
  vide,
  marque,
  lecture = false,
}: {
  label: string;
  options: ReadonlyArray<{ code: string; libelle: string }>;
  valeur: string;
  onChange: (v: string) => void;
  vide: string;
  marque?: string | undefined;
  /** Société archivée (re-test F-21) : la valeur se lit, elle ne se choisit plus. */
  lecture?: boolean;
}) {
  if (lecture)
    return (
      <>
        <p>
          <b>{label}</b>
        </p>
        <p>{options.find((o) => o.code === valeur)?.libelle ?? vide}</p>
      </>
    );
  return (
    <>
      {/*
       * `.pan p` est le seul porteur de texte du panneau : le `<b>` distingue
       * la question de l'aide, qui est un `.pan p` elle aussi. La famille n'a
       * pas de primitive d'étiquette — c'est le troisième trou nommé.
       */}
      <p>
        <b>{label}</b>
        {marque ? ` · ${marque}` : ""}
      </p>
      <div className="chx" role="group" aria-label={label}>
        <button
          type="button"
          className={valeur === "" ? "on" : undefined}
          aria-pressed={valeur === ""}
          onClick={() => onChange("")}
        >
          {vide}
        </button>
        {options.map((o) => (
          <button
            key={o.code}
            type="button"
            className={valeur === o.code ? "on" : undefined}
            aria-pressed={valeur === o.code}
            onClick={() => onChange(o.code)}
          >
            {o.libelle}
          </button>
        ))}
      </div>
    </>
  );
}

/** Un champ libre ou une date. `.pan .champ`, la seule primitive de champ. */
function Champ({
  label,
  valeur,
  onChange,
  type,
  aide,
  marque,
  lecture = false,
}: {
  label: string;
  valeur: string;
  onChange: (v: string) => void;
  type?: string | undefined;
  aide?: string | undefined;
  marque?: string | undefined;
  /** Société archivée (re-test F-21) : la valeur se lit, elle ne se saisit plus. */
  lecture?: boolean;
}) {
  const id = useId();
  return (
    <>
      <p id={`${id}-l`}>
        <b>{label}</b>
        {marque ? ` · ${marque}` : ""}
      </p>
      {/*
       * `aria-labelledby` et non `<label>` : `.pan p` est un paragraphe, et un
       * `<p>` dans un `<label>` n'est pas du contenu phrasé — ce serait du
       * balisage invalide. L'étiquette reste donc accessible sans sortir de la
       * primitive.
       */}
      <input
        id={id}
        aria-labelledby={`${id}-l`}
        className="champ"
        type={type ?? "text"}
        value={valeur}
        readOnly={lecture}
        onChange={(e) => onChange(e.target.value)}
      />
      {aide ? <p>{aide}</p> : null}
    </>
  );
}

/**
 * La clôture de l'exercice en jour et en mois, dans la langue du lecteur (banc du 6 décembre
 * 2026 : un champ « 12-31 » et son aide « MM-JJ » étaient techniques). La fiche la garde toujours
 * « MM-JJ » (`lib/jour-de-cloture`) : rien ne change dans la donnée. Tant qu'un des deux manque,
 * la valeur rendue est vide.
 */
function ChampJourEtMois({
  label,
  valeur,
  onChange,
  aide,
  lecture = false,
}: {
  label: string;
  valeur: string;
  onChange: (v: string) => void;
  aide: string;
  lecture?: boolean;
}) {
  const { t, locale } = useI18n();
  const id = useId();
  const lue = lireJourEtMois(valeur);
  const [mois, setMois] = useState<number | null>(lue?.mois ?? null);
  const [jour, setJour] = useState<number | null>(lue?.jour ?? null);
  // La fiche chargée (ou vidée) d'ailleurs : les deux listes la suivent. Un choix à moitié fait
  // rend une valeur vide ; il ne s'efface pas pour autant.
  useEffect(() => {
    const v = lireJourEtMois(valeur);
    if (v) {
      setMois(v.mois);
      setJour(v.jour);
    } else if (valeur === "" && mois !== null && jour !== null) {
      setMois(null);
      setJour(null);
    }
    // Seule la valeur reçue relance la synchronisation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valeur]);
  const choisir = (m: number | null, j: number | null) => {
    // Un 31 qui passe en avril devient un 30 : le jour suit le mois.
    const jj = m !== null && j !== null ? Math.min(j, joursDuMois(m)) : j;
    setMois(m);
    setJour(jj);
    onChange(m !== null && jj !== null ? ecrireJourEtMois(m, jj) : "");
  };
  const nomDuMois = new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" });
  const nombre = new Intl.NumberFormat(locale);
  const jours = Array.from({ length: mois === null ? 31 : joursDuMois(mois) }, (_, i) => i + 1);
  // Société archivée : la clôture se lit (« 31 décembre »), comme les autres champs ; rien ne se choisit.
  if (lecture)
    return (
      <>
        <p id={`${id}-l`}>
          <b>{label}</b>
        </p>
        <input
          className="champ"
          aria-labelledby={`${id}-l`}
          readOnly
          value={
            lue
              ? new Intl.DateTimeFormat(locale, {
                  day: "numeric",
                  month: "long",
                  timeZone: "UTC",
                }).format(new Date(Date.UTC(2000, lue.mois - 1, lue.jour)))
              : ""
          }
        />
      </>
    );
  return (
    <>
      <p id={`${id}-l`}>
        <b>{label}</b>
      </p>
      <div className="fi-jour-mois" role="group" aria-labelledby={`${id}-l`}>
        <select
          className="champ"
          aria-label={t("fiche.cloture.jour")}
          value={jour ?? ""}
          onChange={(e) => choisir(mois, e.target.value === "" ? null : Number(e.target.value))}
        >
          <option value="">{t("fiche.cloture.jour")}</option>
          {jours.map((j) => (
            <option key={j} value={j}>
              {nombre.format(j)}
            </option>
          ))}
        </select>
        <select
          className="champ"
          aria-label={t("fiche.cloture.mois")}
          value={mois ?? ""}
          onChange={(e) => choisir(e.target.value === "" ? null : Number(e.target.value), jour)}
        >
          <option value="">{t("fiche.cloture.mois")}</option>
          {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
            <option key={m} value={m}>
              {nomDuMois.format(new Date(Date.UTC(2000, m - 1, 1)))}
            </option>
          ))}
        </select>
      </div>
      <p>{aide}</p>
    </>
  );
}

/* ── les icônes, relevées sur les vues rendues de la maquette ──────────────
 *
 * Elles ne sont posées QUE là où la feuille les dimensionne : `.top .bk svg`,
 * `.mur svg`. Une icône ailleurs serait une icône sans taille.
 */

/** Le cercle d'information — relevé sur `rub` et `arr`. */
function IconeInfo() {
  return (
    <svg viewBox="0 0 24 24" className="g" aria-hidden>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5.5M12 7.8v.3" />
    </svg>
  );
}
