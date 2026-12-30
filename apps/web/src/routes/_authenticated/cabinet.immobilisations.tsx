/**
 * Immobilisations et amortissements — le registre du cabinet.
 *
 * ============================================================== POURQUOI
 *
 * Un écran, un exercice : chaque bien y lit sa dotation de l'année, sa valeur
 * nette et ce qui reste à constater. La méthode et la durée viennent de la
 * catégorie du pack, jamais d'une saisie libre ; le plan sort du Socle, et
 * l'écran ne calcule rien — il additionne des chaînes exactes pour les quatre
 * chiffres du bandeau, et c'est tout.
 *
 * Constater une dotation ferme la base : le bien ne se modifie plus. La fiche
 * du bien — plan complet, cession, dépréciation, écritures — s'ouvre depuis la
 * ligne du tableau : rien de ce que le moteur sait faire n'est perdu.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { useCabinet, useMalicaPanel } from "@/components/malica/cabinet-context";
import { AnnulerLeConstat } from "@/components/malica/annuler-le-constat";
import { ConfirmerLEcriture } from "@/components/malica/confirmer-l-ecriture";
import { EnteteDesLivres } from "@/components/malica/entete-des-livres";
import { FenetreDuGeste } from "@/components/malica/fenetre-du-geste";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { TableDEcriture } from "@/components/malica/table-d-ecriture";
import { TableauDuLivre, TuilesDuLivre } from "@/components/malica/page-de-livre";
import {
  ActionButton,
  EmptyState,
  InkCell,
  InkTable,
  InkTableRow,
  MalicaNote,
  SectionRepliable,
  SectionTitle,
} from "@/components/malica/office-ui";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { jourLocal, montant, montantSigne } from "@/lib/lisible";
import { phraseDuRefus } from "@/lib/refus-de-saisie";
import { useDossierDesLivres } from "@/hooks/use-dossier-des-livres";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import {
  exerciceDeLaDate,
  exerciceDuDossier,
  finDuMois,
  nomDeLExercice,
} from "@malica/socle/exercice";
import { saisieDecimale } from "@malica/socle/saisie-decimale";
import { estNul, sommeDecimale } from "@malica/socle/somme-decimale";
import { office } from "@/verticals/malica-office/composition";
import type { AnnulationDeConstat, Asset, SocleParams } from "@malica/socle/ports/repositories";
import type { AmortissementV1 } from "@malica/socle/contracts/amortissement.v1";
import {
  computeAmortissement,
  computeCession,
  computeDepreciation,
  datesDeLExercice,
  exerciceDuPlan,
  situationDuPlan,
  sortieDuPlan,
  vncNette,
  type AmortissementParams,
} from "@malica/socle/engines/immo/amortissement";
import {
  ecritureDeDepreciation,
  ecritureDeDotation,
  ecritureDeSortie,
} from "@malica/socle/engines/immo/ecritures";

export const Route = createFileRoute("/_authenticated/cabinet/immobilisations")({
  staticData: { titre: "cab.nav.immo" },
  head: () => ({
    meta: [
      {
        name: "description",
        content:
          "Fiches d'immobilisation, dotations d'amortissement et dépréciations calculées par le Socle.",
      },
      { property: "og:title", content: "Immobilisations — Malica Office" },
      {
        property: "og:description",
        content:
          "Fiches d'immobilisation, dotations d'amortissement et dépréciations calculées par le Socle.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: CabinetImmobilisations,
});

const OU = "routes/_authenticated/cabinet.immobilisations";
const FIELD = "border border-border bg-background px-2 py-1 text-[13px] outline-none";
const LABEL = "block text-[10px] uppercase tracking-wide text-muted-foreground";

type Volet = "plan" | "cession" | "dep" | "ecritures";

/** Méthode, durée et coefficient : lus à la catégorie du pack, jamais saisis. */
interface ReglesDuPack {
  method: "lineaire" | "degressif";
  dureeAnnees: number;
  coefficient: string;
}

interface AssetForm {
  id: string | null;
  categoryId: string;
  label: string;
  miseEnService: string;
  valeurBrute: string;
  valeurResiduelle: string;
  /** Rien tant qu'aucune catégorie n'est choisie : l'écran n'invente pas de durée. */
  regles: ReglesDuPack | null;
  status: "en_service" | "cede" | "rebute";
}

function emptyForm(): AssetForm {
  return {
    id: null,
    categoryId: "",
    label: "",
    miseEnService: jourLocal(new Date()),
    valeurBrute: "",
    valeurResiduelle: "0",
    regles: null,
    status: "en_service",
  };
}

function fromAsset(a: Asset): AssetForm {
  return {
    id: a.id,
    categoryId: a.categoryId,
    label: a.label,
    miseEnService: a.miseEnService,
    valeurBrute: a.valeurBrute,
    valeurResiduelle: a.valeurResiduelle,
    regles: { method: a.method, dureeAnnees: a.dureeAnnees, coefficient: a.coefficient },
    status: a.status,
  };
}

/** Une perte se constate à une fin de mois : celle du mois en cours si elle est arrivée, sinon la précédente. */
function derniereFinDeMois(jour: string): string {
  const fin = finDuMois(jour.slice(0, 7));
  if (jour === fin) return fin;
  const premier = new Date(`${jour.slice(0, 7)}-01T00:00:00Z`);
  premier.setUTCDate(0);
  return premier.toISOString().slice(0, 10);
}

/** Un montant saisi, ou null tant qu'il ne peut pas partir : vide, illisible, trop précis. */
function montantSaisi(texte: string, decimals: number | undefined): string | null {
  return decimals === undefined || phraseDuRefus(texte, decimals) !== null
    ? null
    : saisieDecimale(texte);
}

/** Le plan d'un bien, sans ses dépréciations. */
function parametresDuPlan(a: Asset, currency: string, params: SocleParams): AmortissementParams {
  return {
    currency,
    decimals: params.moneyDecimals,
    method: a.method,
    dureeAnnees: a.dureeAnnees,
    coefficient: a.coefficient,
    valeurBrute: a.valeurBrute,
    valeurResiduelle: a.valeurResiduelle,
    miseEnService: a.miseEnService,
    cloture: a.cloture,
    cloturesDotees: a.cloturesDotees,
    enUneFois: a.amortiEnUneFois,
  };
}

/** Le constat à annuler, comme la fenêtre le nomme, et ses écritures. */
interface AAnnuler {
  id: string;
  nom: string;
  ecritures: string[];
}

/** L'écriture à relire avant qu'elle ne parte. */
type AConfirmer = { quoi: "dotation"; cloture: string } | { quoi: "sortie" | "depreciation" };

function CabinetImmobilisations() {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();
  const [assetId, setAssetId] = useState<string | null>(null);
  const [form, setForm] = useState<AssetForm | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exerciceChoisi, setExerciceChoisi] = useState<number | null>(null);
  const [volets, setVolets] = useState<Record<Volet, boolean>>({
    plan: true,
    cession: false,
    dep: false,
    ecritures: false,
  });
  const [aConfirmer, setAConfirmer] = useState<AConfirmer | null>(null);
  const [aAnnuler, setAAnnuler] = useState<AAnnuler | null>(null);
  const aujourdhui = jourLocal(new Date());
  const basculer = (v: Volet) => setVolets((s) => ({ ...s, [v]: !s[v] }));

  // Le dossier est celui de l'en-tête des livres : le même d'un onglet à l'autre.
  const { clients: rows, dossier, lecture: lectureDesClients } = useDossierDesLivres();
  const client = rows.find((c) => c.tenantId === dossier?.id) ?? null;
  /** « Céder » : la liste des biens en service, pour choisir lequel sort. */
  const [choixDeSortie, setChoixDeSortie] = useState(false);

  const pack = useQuery({
    queryKey: ["pack", client?.jurisdiction],
    queryFn: () => office().referential.activePack(client!.jurisdiction),
    enabled: !!client,
  });
  const params = useQuery({
    queryKey: ["socle-params", pack.data?.id],
    queryFn: () => office().referential.socleParams(pack.data!.id),
    enabled: !!pack.data,
  });
  const categories = useQuery({
    queryKey: ["immo-categories", pack.data?.id, locale],
    queryFn: () => office().immo.categories(pack.data!.id, locale),
    enabled: !!pack.data,
  });
  const assets = useQuery({
    queryKey: ["immo-assets", client?.tenantId],
    queryFn: () => office().immo.listAssets(client!.tenantId),
    enabled: !!client,
  });
  const dotations = useQuery({
    queryKey: ["immo-dotations", client?.tenantId],
    queryFn: () => office().immo.dotations(client!.tenantId),
    enabled: !!client,
  });
  const depreciations = useQuery({
    queryKey: ["immo-depreciations", client?.tenantId],
    queryFn: () => office().immo.depreciations(client!.tenantId),
    enabled: !!client,
  });
  const cessions = useQuery({
    queryKey: ["immo-cessions", client?.tenantId],
    queryFn: () => office().immo.cessions(client!.tenantId),
    enabled: !!client,
  });

  const annulations = useQuery({
    queryKey: ["immo-annulations", client?.tenantId],
    queryFn: () => office().immo.annulations(client!.tenantId),
    enabled: !!client,
  });

  // Une fiche, un nouveau bien : le début d'activité n'est lu que pour avertir.
  const fiche = useQuery({
    queryKey: ["fiche", client?.tenantId],
    queryFn: () => office().identity.ficheCourante(client!.tenantId),
    enabled: !!client && form !== null,
  });
  const comptes = useQuery({
    queryKey: ["immo-comptes", assetId, pack.data?.id],
    queryFn: () => office().immo.comptesDuBien(assetId!, pack.data!.id),
    enabled: !!assetId && !!pack.data && aConfirmer !== null,
  });

  const assetRows = useMemo(() => assets.data ?? [], [assets.data]);
  const asset = assetRows.find((a) => a.id === assetId) ?? null;
  // Les décimales viennent du pack, sans repli : tant qu'elles ne sont pas
  // lues, aucun total n'est rendu (R4).
  const decimals = params.data?.moneyDecimals;
  const categoryRows = categories.data ?? [];

  // Les plans sortent du Socle : durée, coefficient et décimales viennent du pack.
  const plans = useMemo(() => {
    const m = new Map<string, AmortissementV1>();
    // Sans les dépréciations, le plan serait celui d'origine : rien ne se calcule à leur place.
    if (!params.data || !client || !depreciations.data) return m;
    for (const a of assetRows) {
      try {
        m.set(
          a.id,
          computeAmortissement({
            ...parametresDuPlan(a, client.currency, params.data),
            depreciations: depreciations.data.filter((d) => d.assetId === a.id),
          }),
        );
      } catch {
        // Paramètres illisibles : la ligne le dit, l'écran ne devine pas.
      }
    }
    return m;
  }, [assetRows, params.data, client, depreciations.data]);
  const plan = asset ? (plans.get(asset.id) ?? null) : null;

  // L'exercice lu : celui d'aujourd'hui, ou l'un de ceux que les plans touchent.
  const cloture = assetRows[0]?.cloture ?? "12-31";
  const exerciceCourant = exerciceDeLaDate(cloture, jourLocal(new Date()));
  const exercices = useMemo(() => {
    const s = new Set<number>([exerciceCourant]);
    for (const p of plans.values()) for (const l of p.lignes) s.add(l.exercice);
    return [...s].sort((a, b) => a - b);
  }, [plans, exerciceCourant]);
  const exercice =
    exerciceChoisi !== null && exercices.includes(exerciceChoisi)
      ? exerciceChoisi
      : exerciceCourant;

  // Les lignes du registre pour l'exercice lu.
  const registre = assetRows.map((a) => {
    const p = plans.get(a.id) ?? null;
    return {
      a,
      plan: p,
      s: p ? situationDuPlan(p, exercice) : null,
      // La valeur nette d'un exercice retire les dépréciations constatées jusqu'à sa fin.
      deprecie: sommeDecimale(
        (depreciations.data ?? [])
          .filter((d) => p && d.assetId === a.id && exerciceDuPlan(p, d.at) <= exercice)
          .map((d) => d.mouvement),
        decimals,
      ),
    };
  });
  const netDe = (r: (typeof registre)[number]) =>
    r.s && decimals !== undefined
      ? vncNette({ decimals, vncAmortie: r.s.vnc, cumulDepreciation: r.deprecie })
      : null;
  const enService = registre.filter((r) => r.a.status === "en_service");
  const situations = enService.flatMap((r) => (r.s ? [r.s] : []));
  const dotationsExercice = situations.flatMap((s) => (s.ligne ? [s.ligne.dotation] : []));
  // L'addition exacte de chaînes du Socle — ou rien tant que les décimales
  // du pack ou les biens ne sont pas lus.
  const total = (valeurs: string[]) =>
    decimals !== undefined && assets.isSuccess && depreciations.isSuccess
      ? sommeDecimale(valeurs, decimals)
      : null;
  // Les tuiles : la valeur brute, la dotation de l'exercice et la valeur nette des biens en service.
  const kpis = {
    vb: total(enService.map((r) => r.a.valeurBrute)),
    dotations: total(dotationsExercice),
    vnc: total(enService.flatMap((r) => netDe(r) ?? [])),
  };

  const assetDotations = (dotations.data ?? []).filter((d) => d.assetId === asset?.id);
  const constatees = new Set(assetDotations.map((d) => d.cloture));
  const assetDepreciations = (depreciations.data ?? []).filter((d) => d.assetId === asset?.id);
  const assetCessions = (cessions.data ?? []).filter((c) => c.assetId === asset?.id);
  const assetAnnulations = (annulations.data ?? []).filter((n) => n.assetId === asset?.id);
  const cumulDepreciation = sommeDecimale(
    assetDepreciations.map((d) => d.mouvement),
    decimals,
  );
  const derniereDepreciation =
    assetDepreciations
      .map((d) => d.at)
      .sort()
      .at(-1) ?? null;
  // Un geste se décide sur ce que les livres portent : une lecture manquée le ferme.
  const livresDuBien = [dotations, depreciations, cessions, annulations];
  const livresLus = livresDuBien.every((l) => l.isSuccess);

  // ------------------------------------------------------------ dépréciation
  const [depAt, setDepAt] = useState(() => derniereFinDeMois(jourLocal(new Date())));
  const [recouvrable, setRecouvrable] = useState("");
  const [depNote, setDepNote] = useState("");

  // La valeur nette au jour de la dépréciation : l'amortissement de l'année compte jusqu'à elle.
  const depPlan =
    plan && decimals !== undefined && depAt >= plan.mise_en_service
      ? sortieDuPlan(plan, depAt, decimals)
      : null;
  const vncNetteValue =
    depPlan && decimals !== undefined
      ? vncNette({ decimals, vncAmortie: depPlan.vncAmortie, cumulDepreciation })
      : null;
  // Le plafond d'une reprise : la valeur nette du plan d'origine, sans aucune dépréciation.
  const vncSansDepreciation =
    asset && params.data && client && depPlan
      ? sortieDuPlan(
          computeAmortissement(parametresDuPlan(asset, client.currency, params.data)),
          depAt,
          params.data.moneyDecimals,
        ).vncAmortie
      : null;
  const recouvrableSaisie = montantSaisi(recouvrable, decimals);

  const depreciation =
    client &&
    decimals !== undefined &&
    vncNetteValue !== null &&
    vncSansDepreciation !== null &&
    recouvrableSaisie !== null
      ? computeDepreciation({
          currency: client.currency,
          decimals,
          at: depAt,
          vnc: vncNetteValue,
          valeurRecouvrable: recouvrableSaisie,
          cumulAvant: cumulDepreciation,
          vncSansDepreciation,
        })
      : null;

  // --------------------------------------------------- écritures du Socle
  const ecritureIds = [
    ...assetDotations.map((d) => d.ecritureId),
    ...assetDepreciations.map((d) => d.ecritureId ?? null),
    ...assetCessions.flatMap((c) => [c.ecritureId, c.ecriturePrixId]),
    ...assetAnnulations.flatMap((n) => n.ecritures),
  ].filter((id): id is string => !!id);

  const ecritures = useQuery({
    queryKey: ["immo-ecritures", asset?.id, ecritureIds.join(",")],
    queryFn: () => office().office.ecrituresByIds(ecritureIds),
    enabled: ecritureIds.length > 0,
  });

  // ------------------------------------------------------------- mutations
  const reussi = () => {
    setError(null);
    setAConfirmer(null);
    setAAnnuler(null);
    invalidate();
  };
  const refuse = (e: unknown) => setError(texteDeLErreur(e, OU, t("common.error")));
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["immo-cessions", client?.tenantId] });
    qc.invalidateQueries({ queryKey: ["immo-assets", client?.tenantId] });
    qc.invalidateQueries({ queryKey: ["immo-dotations", client?.tenantId] });
    qc.invalidateQueries({ queryKey: ["immo-depreciations", client?.tenantId] });
    qc.invalidateQueries({ queryKey: ["immo-annulations", client?.tenantId] });
    qc.invalidateQueries({ queryKey: ["immo-ecritures"] });
  };

  /*
   * ======================================== FAIRE SORTIR UNE IMMOBILISATION
   *
   * L'écran ne calcule RIEN (R2). La dotation de l'exercice de sortie, le
   * cumul et la VNC amortie sortent du plan du Socle (`sortieDuPlan`), la VNC
   * nette et le résultat de `vncNette` puis `computeCession`. La saisie se
   * limite au motif, à la date, au prix et à sa TVA. La base refait le compte
   * sur ses livres et passe les écritures (`immo_sortir`, 20261130140000).
   */
  const [sortMotif, setSortMotif] = useState<"cede" | "rebute">("cede");
  const [cessAt, setCessAt] = useState(() => jourLocal(new Date()));
  const [cessPrix, setCessPrix] = useState("");
  const [cessTva, setCessTva] = useState("");

  const sortiePlan = (() => {
    if (!plan || decimals === undefined || cessAt < plan.mise_en_service) return null;
    return sortieDuPlan(plan, cessAt, decimals);
  })();
  const vncACession =
    sortiePlan && decimals !== undefined
      ? vncNette({ decimals, vncAmortie: sortiePlan.vncAmortie, cumulDepreciation })
      : null;
  const prixSaisi = sortMotif === "rebute" ? "0" : montantSaisi(cessPrix, decimals);
  const tvaSaisie =
    sortMotif === "rebute" || cessTva.trim() === "" ? "0" : montantSaisi(cessTva, decimals);
  const cession =
    client && decimals !== undefined && vncACession !== null && prixSaisi !== null
      ? computeCession({
          currency: client.currency,
          decimals,
          at: cessAt,
          prix: prixSaisi,
          vnc: vncACession,
        })
      : null;

  const sortir = useMutation({
    mutationFn: async () => {
      if (!asset || !cession || !sortiePlan || !pack.data || tvaSaisie === null)
        throw new Error("cession.missing");
      return office().immo.sortir({
        assetId: asset.id,
        motif: sortMotif,
        at: cession.at,
        exercice: sortiePlan.exercice,
        mois: sortiePlan.mois,
        dotation: sortiePlan.dotation,
        cumul: sortiePlan.cumul,
        prixHt: cession.prix,
        tva: tvaSaisie,
        packVersionId: pack.data.id,
      });
    },
    onSuccess: () => {
      setCessPrix("");
      setCessTva("");
      reussi();
    },
    onError: refuse,
  });

  const saveAsset = useMutation({
    mutationFn: async (input: AssetForm) => {
      // Le bouton est inactif dans ces cas ; ceci ne sert qu'à ne jamais écrire sans règles.
      if (!client || !pack.data || !input.regles) throw new Error("client.missing");
      if (input.id) {
        await office().immo.updateAsset({
          id: input.id,
          label: input.label,
          miseEnService: input.miseEnService,
          valeurBrute: input.valeurBrute,
          valeurResiduelle: input.valeurResiduelle,
          ...input.regles,
          status: input.status,
        });
        return input.id;
      }
      return office().immo.createAsset({
        tenantId: client.tenantId,
        entityId: null,
        categoryId: input.categoryId,
        label: input.label,
        miseEnService: input.miseEnService,
        valeurBrute: input.valeurBrute,
        valeurResiduelle: input.valeurResiduelle,
        ...input.regles,
        devise: client.currency,
        packVersionId: pack.data.id,
      });
    },
    onSuccess: (id) => {
      setForm(null);
      setError(null);
      setAssetId(id);
      invalidate();
    },
    onError: refuse,
  });

  const record = useMutation({
    mutationFn: async (input: { assetId: string; cloture: string }) => {
      const ligne = plans.get(input.assetId)?.lignes.find((l) => l.cloture === input.cloture);
      if (!ligne || !pack.data) throw new Error("plan.missing");
      return office().immo.constaterDotation({
        assetId: input.assetId,
        exercice: ligne.exercice,
        months: ligne.months,
        dotation: ligne.dotation,
        cumul: ligne.cumul,
        vnc: ligne.vnc,
        packVersionId: pack.data.id,
        // Deux exercices peuvent se clore la même année : la date dit lequel est doté.
        date: ligne.cloture < aujourdhui ? ligne.cloture : aujourdhui,
      });
    },
    onSuccess: reussi,
    onError: refuse,
  });

  const recordDep = useMutation({
    mutationFn: async () => {
      if (!asset || !pack.data || !depreciation) throw new Error("depreciation.missing");
      return office().immo.constaterDepreciation({
        assetId: asset.id,
        at: depreciation.at,
        vnc: depreciation.vnc,
        valeurRecouvrable: depreciation.valeur_recouvrable,
        mouvement: depreciation.mouvement,
        cumul: depreciation.cumul_apres,
        packVersionId: pack.data.id,
        note: depNote.trim() || null,
      });
    },
    onSuccess: () => {
      setRecouvrable("");
      setDepNote("");
      reussi();
    },
    onError: refuse,
  });

  const annuler = useMutation({
    mutationFn: (input: { constatId: string; motif: string }) =>
      office().immo.annulerLeConstat(input),
    onSuccess: reussi,
    onError: refuse,
  });

  useMalicaPanel(<MalicaNote>{t("cab.immo.voice")}</MalicaNote>, [locale]);

  useEffect(() => {
    setForm(null);
    setError(null);
    setAConfirmer(null);
    setAAnnuler(null);
  }, [client?.tenantId]);

  // Mandat terminé : l'archive se relit, rien ne s'y ajoute (règle 10, F-05 ; la base refuse aussi).
  const lectureSeule = client !== null && client.engagementStatus !== "actif";
  const constate = assetDotations.length + assetDepreciations.length + assetCessions.length > 0;
  const canEdit = livresLus && !constate && !lectureSeule;
  const dotationAConfirmer =
    aConfirmer?.quoi === "dotation"
      ? (plan?.lignes.find((l) => l.cloture === aConfirmer.cloture) ?? null)
      : null;
  const depreciationPrete =
    livresLus &&
    !lectureSeule &&
    depNote.trim() !== "" &&
    depreciation !== null &&
    !estNul(depreciation.mouvement, decimals);
  const sortiePrete = livresLus && !lectureSeule && cession !== null && tvaSaisie !== null;
  /** La mise en service, au mois : « 03/2024 ». */
  const moisLisible = (iso: string) =>
    new Intl.DateTimeFormat(langueDesNombres(locale), {
      month: "2-digit",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
  const dateLisible = (iso: string) =>
    new Intl.DateTimeFormat(langueDesNombres(locale), {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
  const methodeDuree = (a: Pick<Asset, "method" | "dureeAnnees">) =>
    `${t(`cab.immo.method.${a.method}`)} · ${t("cab.immo.duree.ans", { count: a.dureeAnnees })}`;
  const categorieDe = (a: Asset) => categoryRows.find((c) => c.id === a.categoryId)?.label ?? null;

  /* ---- le formulaire du bien : nouveau sous le masthead, modifié dans la fiche */
  const formValeurs = form
    ? {
        brute: montantSaisi(form.valeurBrute, decimals),
        residuelle: montantSaisi(form.valeurResiduelle, decimals),
      }
    : null;
  // Sous le seuil de la base, le bien s'amortit en une fois : la durée et la résiduelle se taisent.
  const faibleValeur = useQuery({
    queryKey: [
      "immo-faible-valeur",
      client?.tenantId,
      pack.data?.id,
      form?.miseEnService,
      formValeurs?.brute,
    ],
    queryFn: () =>
      office().immo.seuilDeFaibleValeur({
        tenantId: client!.tenantId,
        packVersionId: pack.data!.id,
        miseEnService: form!.miseEnService,
        valeurBrute: formValeurs!.brute!,
        devise: client!.currency,
      }),
    enabled: !!client && !!pack.data && !!form?.miseEnService && !!formValeurs?.brute,
  });
  const seuil = faibleValeur.data ?? null;
  const refusDuChamp = (texte: string) => {
    const cle = decimals === undefined ? null : phraseDuRefus(texte, decimals);
    return cle ? (
      <span role="alert" className="block text-[12.5px] text-signal-stop">
        {t(cle)}
      </span>
    ) : null;
  };
  const avantLeDebut =
    !!form?.miseEnService &&
    !!fiche.data?.debutActivite &&
    form.miseEnService < fiche.data.debutActivite;
  const formulaire = form ? (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (formValeurs?.brute && formValeurs.residuelle)
          saveAsset.mutate({
            ...form,
            valeurBrute: formValeurs.brute,
            valeurResiduelle: seuil === null ? formValeurs.residuelle : "0",
          });
      }}
    >
      {form.id ? <SectionTitle>{t("cab.immo.edit")}</SectionTitle> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1">
          <span className={LABEL}>{t("cab.immo.category")}</span>
          <select
            className={`${FIELD} w-full`}
            value={form.categoryId}
            disabled={!!form.id}
            required
            onChange={(e) => {
              const cat = categoryRows.find((c) => c.id === e.target.value);
              setForm({
                ...form,
                categoryId: e.target.value,
                // Méthode, durée et coefficient viennent du pack, jamais d'une saisie libre.
                regles: cat
                  ? {
                      method: cat.method,
                      dureeAnnees: cat.dureeAnnees,
                      coefficient: cat.coefficient,
                    }
                  : null,
              });
            }}
          >
            <option value="">—</option>
            {categoryRows.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className={LABEL}>{t("cab.immo.asset")}</span>
          <input
            className={`${FIELD} w-full`}
            value={form.label}
            required
            onChange={(e) => setForm({ ...form, label: e.target.value })}
          />
        </label>
        <label className="space-y-1">
          <span className={LABEL}>{t("cab.immo.mes")}</span>
          <input
            type="date"
            className={`${FIELD} num w-full`}
            value={form.miseEnService}
            max={aujourdhui}
            required
            onChange={(e) => setForm({ ...form, miseEnService: e.target.value })}
          />
          {avantLeDebut ? (
            <span role="status" className="block text-[12.5px] text-signal-warn">
              {t("cab.immo.mes.avant")}
            </span>
          ) : null}
        </label>
        <label className="space-y-1">
          <span className={LABEL}>{t("cab.immo.vb")}</span>
          <input
            inputMode="decimal"
            className={`${FIELD} num w-full`}
            value={form.valeurBrute}
            required
            onChange={(e) => setForm({ ...form, valeurBrute: e.target.value })}
          />
          {refusDuChamp(form.valeurBrute)}
        </label>
        {seuil === null ? (
          <label className="space-y-1">
            <span className={LABEL}>{t("cab.immo.vr")}</span>
            <input
              inputMode="decimal"
              className={`${FIELD} num w-full`}
              value={form.valeurResiduelle}
              required
              onChange={(e) => setForm({ ...form, valeurResiduelle: e.target.value })}
            />
            {refusDuChamp(form.valeurResiduelle)}
          </label>
        ) : null}
        {/* L'état ne se choisit pas : un bien sort par une cession ou une mise au
            rebut, avec son écriture (volet « Sortie »). */}
        {form.id ? (
          <div className="space-y-1">
            <span className={LABEL}>{t("cab.immo.status")}</span>
            <span className={`${FIELD} block w-full bg-muted`}>
              {t(`cab.immo.status.${form.status}`)}
            </span>
          </div>
        ) : null}
      </div>
      {seuil !== null && client ? (
        <p className="text-[12.5px]" role="status">
          {t("cab.immo.faible", { seuil: montant(seuil, locale), currency: client.currency })}
        </p>
      ) : form.regles ? (
        <p className="num text-[11px] text-muted-foreground">
          {t("cab.immo.fromPack", {
            method: t(`cab.immo.method.${form.regles.method}`),
            duree: form.regles.dureeAnnees,
            coefficient: form.regles.coefficient,
          })}
        </p>
      ) : null}
      <div className="flex gap-2">
        <ActionButton
          type="submit"
          variant="ink"
          disabled={
            saveAsset.isPending ||
            !form.regles ||
            !pack.data ||
            !formValeurs?.brute ||
            !formValeurs.residuelle
          }
        >
          {t("cab.immo.save")}
        </ActionButton>
        <ActionButton onClick={() => setForm(null)}>{t("cab.immo.cancel")}</ActionButton>
      </div>
    </form>
  ) : null;

  const enServiceTries = registre.filter((r) => r.a.status === "en_service");
  /** « Annuler le constat » : sur le dernier constat du bien, le seul que la base défait. */
  const boutonAnnuler = (constat: AAnnuler) =>
    livresLus && !lectureSeule && constat.id === asset?.dernierConstatId ? (
      <ActionButton
        key={constat.id}
        onClick={() => {
          setError(null);
          setAConfirmer(null);
          setAAnnuler(constat);
        }}
      >
        {t("cab.immo.annuler")}
      </ActionButton>
    ) : null;
  /** L'exercice d'une dotation, comme le plan le nomme. */
  const nomDeLaDotation = (close: string) =>
    nomDeLExercice(
      plan?.lignes.find((l) => l.cloture === close) ??
        exerciceDuDossier(close.slice(5), Number(close.slice(0, 4))),
    );
  const nomDuConstat = (
    nature: AnnulationDeConstat["nature"],
    quand: { cloture?: string | null; at?: string | null },
  ) =>
    [
      t(
        nature === "dotation"
          ? "cab.immo.dotation"
          : nature === "depreciation"
            ? "cab.immo.ligne.deprec"
            : "cab.immo.cession.title",
      ),
      quand.at ? dateLisible(quand.at) : nomDeLaDotation(quand.cloture!),
    ].join(" · ");
  const fermerLeFormulaire = () => {
    setForm(null);
    setError(null);
  };
  const fermerLaFiche = () => {
    fermerLeFormulaire();
    setAConfirmer(null);
    setAssetId(null);
  };

  return (
    <div className="cb-page">
      <EnteteDesLivres
        gestes={
          lectureSeule ? (
            <span data-immo-lecture-seule className="cb-surtitre">
              {t("cab.archive.badge")}
            </span>
          ) : (
            <>
              <button
                type="button"
                className="cb-bouton"
                disabled={enServiceTries.length === 0}
                onClick={() => setChoixDeSortie(true)}
              >
                {t("cab.immo.ceder")}
              </button>
              <button
                type="button"
                className="cb-bouton"
                data-plein=""
                disabled={!pack.data}
                onClick={() => {
                  setAssetId(null);
                  setForm(emptyForm());
                }}
              >
                <Plus className="h-4 w-4" aria-hidden />
                {t("cab.immo.new")}
              </button>
            </>
          )
        }
      />

      <LectureEnEchec
        lectures={[lectureDesClients, pack, params, assets, ...livresDuBien]}
        ou={OU}
      />
      {lectureDesClients.isPending ? (
        <p role="status" className="text-[13px] text-muted-foreground">
          {t("common.loading")}
        </p>
      ) : !lectureDesClients.data ? null : rows.length === 0 ? (
        <p className="cb-vide">{t("cab.clients.empty")}</p>
      ) : (
        <>
          {error && !asset && !form ? (
            <p className="text-[13px] text-signal-stop" role="alert">
              {error}
            </p>
          ) : null}

          {pack.isSuccess && pack.data === null ? (
            <p className="cb-vide">{t("cab.immo.sansPack")}</p>
          ) : null}

          <TuilesDuLivre
            tuiles={[
              {
                cle: "biens",
                intitule: t("cab.immo.kpi.biens"),
                valeur: assets.data ? enService.length : "—",
              },
              {
                cle: "vb",
                intitule: t("cab.immo.vb"),
                valeur: kpis.vb === null ? "—" : montant(kpis.vb, locale),
              },
              {
                cle: "dotation",
                intitule: (
                  <label className="cb-tuile-choix">
                    <span className="sr-only">{t("cab.immo.exercice")}</span>
                    {t("cab.immo.dotation")}
                    <select
                      value={exercice}
                      onChange={(e) => setExerciceChoisi(Number(e.target.value))}
                    >
                      {exercices.map((y) => (
                        <option key={y} value={y}>
                          {nomDeLExercice(datesDeLExercice(plans.values(), cloture, y))}
                        </option>
                      ))}
                    </select>
                  </label>
                ),
                valeur: kpis.dotations === null ? "—" : montant(kpis.dotations, locale),
              },
              {
                cle: "vnc",
                intitule: t("cab.immo.kpi.vn"),
                valeur: kpis.vnc === null ? "—" : montant(kpis.vnc, locale),
              },
            ]}
          />

          {assets.isError ? null : assets.isPending ? (
            <p role="status" className="text-[13px] text-muted-foreground">
              {t("common.loading")}
            </p>
          ) : assetRows.length === 0 ? (
            <p className="cb-vide">{t("cab.immo.empty")}</p>
          ) : (
            <TableauDuLivre
              legende={t("cab.immo.assets")}
              colonnes={[
                { titre: t("cab.immo.asset"), largeur: "minmax(0,1.6fr)" },
                { titre: t("cab.immo.mes"), largeur: "110px" },
                { titre: t("cab.immo.brut"), largeur: "130px", fin: true, chiffres: true },
                {
                  titre: t("cab.immo.dotation"),
                  largeur: "130px",
                  fin: true,
                  chiffres: true,
                },
                { titre: t("cab.immo.net"), largeur: "130px", fin: true, chiffres: true },
              ]}
              lignes={registre.map((ligne) => {
                const { a, plan: p, s: sit } = ligne;
                const net = netDe(ligne);
                const enServiceLigne = a.status === "en_service";
                return {
                  cle: a.id,
                  onOuvrir: () => {
                    setForm(null);
                    setAssetId(a.id);
                  },
                  cellules: [
                    <span key="b">
                      {a.label}
                      {!p && params.isSuccess && depreciations.isSuccess ? (
                        <span className="block text-[11px] font-normal text-signal-stop">
                          {t("cab.immo.calcul.illisible")}
                        </span>
                      ) : !enServiceLigne ? (
                        <span className="cb-surtitre block font-normal">
                          {t(`cab.immo.status.${a.status}`)}
                        </span>
                      ) : null}
                    </span>,
                    <span key="m" className="num">
                      {moisLisible(a.miseEnService)}
                    </span>,
                    montant(a.valeurBrute, locale),
                    enServiceLigne && sit?.ligne ? montant(sit.ligne.dotation, locale) : "—",
                    enServiceLigne && net !== null ? montant(net, locale) : "—",
                  ],
                };
              })}
            />
          )}

          {/* ---- le nouveau bien */}
          {form && !form.id ? (
            <FenetreDuGeste titre={t("cab.immo.new")} refus={error} onFermer={fermerLeFormulaire}>
              {formulaire}
            </FenetreDuGeste>
          ) : null}

          {/* ---- Céder : quel bien sort du bilan */}
          {choixDeSortie ? (
            <FenetreDuGeste
              titre={t("cab.immo.ceder")}
              lede={t("cab.immo.ceder.lede")}
              onFermer={() => setChoixDeSortie(false)}
            >
              <div className="flex flex-col gap-2">
                {enServiceTries.map(({ a }) => (
                  <button
                    key={a.id}
                    type="button"
                    className="cb-bouton justify-between"
                    onClick={() => {
                      setChoixDeSortie(false);
                      setForm(null);
                      setAssetId(a.id);
                      setVolets((v) => ({ ...v, cession: true }));
                    }}
                  >
                    <span className="truncate">{a.label}</span>
                    <span className="num">{montant(a.valeurBrute, locale)}</span>
                  </button>
                ))}
              </div>
            </FenetreDuGeste>
          ) : null}

          {/* ---- la fiche du bien */}
          {asset && aAnnuler ? (
            <AnnulerLeConstat
              key={aAnnuler.id}
              constat={aAnnuler.nom}
              bien={asset.label}
              // Un constat d'avant sans écriture n'a rien à contre-passer.
              ecritures={
                aAnnuler.ecritures.length === 0
                  ? []
                  : ecritures.data?.filter((e) => aAnnuler.ecritures.includes(e.id))
              }
              enCours={annuler.isPending}
              refus={error}
              onConfirmer={(motif) => annuler.mutate({ constatId: aAnnuler.id, motif })}
              onFermer={() => {
                setError(null);
                setAAnnuler(null);
              }}
            />
          ) : asset ? (
            <FenetreDuGeste
              titre={asset.label}
              lede={[
                categorieDe(asset),
                asset.amortiEnUneFois ? t("cab.immo.faible.court") : methodeDuree(asset),
                t(`cab.immo.status.${asset.status}`),
              ]
                .filter((x): x is string => !!x)
                .join(" · ")}
              large
              refus={error}
              onFermer={fermerLaFiche}
            >
              <section>
                <div className="flex flex-wrap items-center gap-2">
                  {canEdit ? (
                    <button
                      type="button"
                      className="cb-bouton"
                      onClick={() => setForm(fromAsset(asset))}
                    >
                      {t("cab.immo.edit")}
                    </button>
                  ) : constate ? (
                    <span className="cb-surtitre">{t("cab.immo.locked")}</span>
                  ) : null}
                </div>

                <div className="mt-5 space-y-6">
                  <LectureEnEchec lectures={livresDuBien} ou={OU} />
                  {form && form.id === asset.id ? formulaire : null}

                  {!plan && params.isSuccess && depreciations.isSuccess ? (
                    <EmptyState>{t("cab.immo.calcul.illisible")}</EmptyState>
                  ) : (
                    <>
                      {/* ---- le plan complet */}
                      {plan ? (
                        <SectionRepliable
                          titre={t("cab.immo.plan")}
                          ouvert={volets.plan}
                          onBascule={() => basculer("plan")}
                          resume={t("cab.immo.plan.resume", { count: plan.lignes.length })}
                        >
                          <InkTable
                            caption={t("cab.immo.plan")}
                            className="cab-table-serre"
                            head={[
                              t("cab.immo.exercice"),
                              t("cab.immo.months"),
                              t("cab.immo.base"),
                              t("cab.immo.dotation"),
                              t("cab.immo.cumul"),
                              t("cab.immo.vnc"),
                              "",
                            ]}
                            empile
                          >
                            {plan.lignes.map((l) => (
                              <InkTableRow key={l.cloture}>
                                <InkCell numeric>{nomDeLExercice(l)}</InkCell>
                                <InkCell numeric label={t("cab.immo.months")}>
                                  {l.months}
                                </InkCell>
                                <InkCell numeric label={t("cab.immo.base")}>
                                  {montant(l.base, locale)}
                                </InkCell>
                                <InkCell numeric label={t("cab.immo.dotation")}>
                                  {montant(l.dotation, locale)}
                                </InkCell>
                                <InkCell numeric label={t("cab.immo.cumul")}>
                                  {montant(l.cumul, locale)}
                                </InkCell>
                                <InkCell numeric label={t("cab.immo.vnc")}>
                                  {montant(l.vnc, locale)}
                                </InkCell>
                                <InkCell className="text-end">
                                  {constatees.has(l.cloture) ? (
                                    <span className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-signal-ok">
                                      {t("cab.immo.recorded")}
                                    </span>
                                  ) : l.from > jourLocal(new Date()) ? (
                                    // Un exercice qui n'est pas ouvert ne se constate pas (ANO-CAB-002).
                                    <span className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                                      {t("cab.immo.aVenir")}
                                    </span>
                                  ) : asset.status === "en_service" &&
                                    !estNul(l.dotation, decimals) ? (
                                    <button
                                      type="button"
                                      disabled={record.isPending || lectureSeule || !livresLus}
                                      onClick={() =>
                                        setAConfirmer({ quoi: "dotation", cloture: l.cloture })
                                      }
                                      className="border border-foreground bg-foreground px-2.5 py-1.5 text-[9.5px] font-semibold uppercase tracking-[0.12em] text-background hover:bg-background hover:text-foreground disabled:opacity-40"
                                    >
                                      {t("cab.immo.record")}
                                    </button>
                                  ) : null}
                                </InkCell>
                              </InkTableRow>
                            ))}
                          </InkTable>
                          <p className="num text-[11px] text-muted-foreground">
                            {t("cab.immo.totals", {
                              dotations: montant(plan.totals.dotations, locale),
                              vnc: montant(plan.totals.vnc_finale, locale),
                              currency: plan.currency,
                            })}
                          </p>
                          {assetDotations.map((d) =>
                            boutonAnnuler({
                              id: d.id,
                              nom: nomDuConstat("dotation", d),
                              ecritures: [d.ecritureId].filter((id) => id !== null),
                            }),
                          )}
                          {dotationAConfirmer ? (
                            <ConfirmerLEcriture
                              key={dotationAConfirmer.cloture}
                              titre={`${t("cab.immo.dotation")} ${nomDeLExercice(dotationAConfirmer)}`}
                              lignes={ecritureDeDotation(dotationAConfirmer.dotation)}
                              comptes={comptes.data}
                              enCours={record.isPending}
                              onConfirmer={() =>
                                record.mutate({
                                  assetId: asset.id,
                                  cloture: dotationAConfirmer.cloture,
                                })
                              }
                              onAnnuler={() => setAConfirmer(null)}
                            />
                          ) : null}
                        </SectionRepliable>
                      ) : null}

                      {/* ---- la sortie : cession ou mise au rebut */}
                      <SectionRepliable
                        titre={t("cab.immo.cession.title")}
                        ouvert={volets.cession}
                        onBascule={() => basculer("cession")}
                        resume={
                          asset.status !== "en_service"
                            ? t(`cab.immo.status.${asset.status}`)
                            : undefined
                        }
                      >
                        {asset.status !== "en_service" ? (
                          <p className="text-[12px] text-muted-foreground">
                            {t(`cab.immo.cession.deja.${asset.status}`)}
                          </p>
                        ) : (
                          <div className="space-y-3 border border-border p-4">
                            <div className="flex flex-wrap items-end gap-3">
                              <label className="space-y-1">
                                <span className={LABEL}>{t("cab.immo.cession.motif")}</span>
                                <select
                                  className={FIELD}
                                  value={sortMotif}
                                  onChange={(e) =>
                                    setSortMotif(e.target.value as "cede" | "rebute")
                                  }
                                >
                                  <option value="cede">{t("cab.immo.cession.motif.cede")}</option>
                                  <option value="rebute">
                                    {t("cab.immo.cession.motif.rebute")}
                                  </option>
                                </select>
                              </label>
                              <label className="space-y-1">
                                <span className={LABEL}>{t("cab.immo.cession.at")}</span>
                                <input
                                  type="date"
                                  className={`${FIELD} num`}
                                  value={cessAt}
                                  max={aujourdhui}
                                  onChange={(e) => setCessAt(e.target.value)}
                                />
                              </label>
                              {sortMotif === "cede" ? (
                                <>
                                  <label className="space-y-1">
                                    <span className={LABEL}>{t("cab.immo.cession.prix")}</span>
                                    <input
                                      inputMode="decimal"
                                      className={`${FIELD} num`}
                                      value={cessPrix}
                                      onChange={(e) => setCessPrix(e.target.value)}
                                    />
                                    {refusDuChamp(cessPrix)}
                                  </label>
                                  <label className="space-y-1">
                                    <span className={LABEL}>{t("cab.immo.cession.tva")}</span>
                                    <input
                                      inputMode="decimal"
                                      className={`${FIELD} num`}
                                      value={cessTva}
                                      onChange={(e) => setCessTva(e.target.value)}
                                    />
                                    {refusDuChamp(cessTva)}
                                  </label>
                                </>
                              ) : null}
                            </div>
                            <dl className="grid grid-cols-1 gap-2 text-[12.5px] sm:grid-cols-3">
                              <div>
                                <dt className={LABEL}>{t("cab.immo.cession.dotation")}</dt>
                                <dd className="num">
                                  {sortiePlan ? montant(sortiePlan.dotation, locale) : "—"}
                                </dd>
                              </div>
                              <div>
                                <dt className={LABEL}>{t("cab.immo.cession.vnc")}</dt>
                                <dd className="num">
                                  {vncACession === null ? "—" : montant(vncACession, locale)}
                                </dd>
                              </div>
                              <div>
                                <dt className={LABEL}>{t("cab.immo.cession.resultat")}</dt>
                                <dd className="num">
                                  {cession ? montantSigne(cession.resultat, locale) : "—"}
                                </dd>
                              </div>
                            </dl>
                            <ActionButton
                              variant="ink"
                              onClick={() => setAConfirmer({ quoi: "sortie" })}
                              disabled={!sortiePrete || sortir.isPending}
                            >
                              {t(`cab.immo.cession.record.${sortMotif}`)}
                            </ActionButton>
                            {aConfirmer?.quoi === "sortie" &&
                            sortiePrete &&
                            cession &&
                            sortiePlan &&
                            decimals !== undefined ? (
                              <ConfirmerLEcriture
                                titre={t(`cab.immo.cession.motif.${sortMotif}`)}
                                lignes={ecritureDeSortie({
                                  decimals,
                                  valeurBrute: asset.valeurBrute,
                                  dotation: sortiePlan.dotation,
                                  dejaDote:
                                    assetDotations.find((d) => d.cloture === sortiePlan.cloture)
                                      ?.dotation ?? "0",
                                  cumul: sortiePlan.cumul,
                                  cumulDepreciation,
                                  vnc: cession.vnc,
                                  prix: cession.prix,
                                  tva: tvaSaisie,
                                })}
                                comptes={comptes.data}
                                enCours={sortir.isPending}
                                onConfirmer={() => sortir.mutate()}
                                onAnnuler={() => setAConfirmer(null)}
                              />
                            ) : null}
                          </div>
                        )}
                        {assetCessions.length > 0 ? (
                          <>
                            <InkTable
                              caption={t("cab.immo.cession.title")}
                              head={[
                                t("cab.immo.cession.at"),
                                t("cab.immo.cession.motif"),
                                t("cab.immo.cession.prix"),
                                t("cab.immo.cession.vnc"),
                                t("cab.immo.cession.resultat"),
                              ]}
                              empile
                            >
                              {assetCessions.map((c) => (
                                <InkTableRow key={c.id}>
                                  <InkCell numeric>{dateLisible(c.at)}</InkCell>
                                  <InkCell label={t("cab.immo.cession.motif")}>
                                    {t(`cab.immo.cession.motif.${c.motif}`)}
                                  </InkCell>
                                  <InkCell numeric label={t("cab.immo.cession.prix")}>
                                    {montant(c.prix, locale)}
                                  </InkCell>
                                  <InkCell numeric label={t("cab.immo.cession.vnc")}>
                                    {montant(c.vnc, locale)}
                                  </InkCell>
                                  <InkCell numeric label={t("cab.immo.cession.resultat")}>
                                    {montantSigne(c.resultat, locale)}
                                  </InkCell>
                                </InkTableRow>
                              ))}
                            </InkTable>
                            {assetCessions.map((c) =>
                              boutonAnnuler({
                                id: c.id,
                                nom: nomDuConstat("sortie", c),
                                ecritures: [c.ecritureId, c.ecriturePrixId].filter(
                                  (id) => id !== null,
                                ),
                              }),
                            )}
                          </>
                        ) : null}
                      </SectionRepliable>

                      {/* ---- les dépréciations */}
                      <SectionRepliable
                        titre={t("cab.immo.dep.title")}
                        ouvert={volets.dep}
                        onBascule={() => basculer("dep")}
                        resume={t("cab.immo.dep.resume", { count: assetDepreciations.length })}
                      >
                        {asset.status === "en_service" ? (
                          <>
                            <div className="flex flex-wrap items-end gap-3 border border-border p-4">
                              <label className="space-y-1">
                                <span className={LABEL}>{t("cab.immo.dep.at")}</span>
                                <input
                                  type="date"
                                  className={`${FIELD} num`}
                                  value={depAt}
                                  min={derniereDepreciation ?? asset.miseEnService}
                                  max={aujourdhui}
                                  onChange={(e) => setDepAt(e.target.value)}
                                />
                              </label>
                              <label className="space-y-1">
                                <span className={LABEL}>{t("cab.immo.dep.vnc")}</span>
                                <span className={`${FIELD} num block bg-muted`}>
                                  {vncNetteValue === null ? "—" : montant(vncNetteValue, locale)}
                                </span>
                              </label>
                              <label className="space-y-1">
                                <span className={LABEL}>{t("cab.immo.dep.recouvrable")}</span>
                                <input
                                  inputMode="decimal"
                                  className={`${FIELD} num`}
                                  value={recouvrable}
                                  onChange={(e) => setRecouvrable(e.target.value)}
                                />
                                {refusDuChamp(recouvrable)}
                              </label>
                              <label className="grow space-y-1">
                                <span className={LABEL}>{t("cab.immo.dep.note")}</span>
                                <input
                                  className={`${FIELD} w-full`}
                                  value={depNote}
                                  required
                                  onChange={(e) => setDepNote(e.target.value)}
                                />
                              </label>
                              <ActionButton
                                variant="ink"
                                onClick={() => setAConfirmer({ quoi: "depreciation" })}
                                disabled={!depreciationPrete || recordDep.isPending}
                              >
                                {/* Le signe se lit sur la chaîne : aucun flottant sur un montant. */}
                                {depreciation?.mouvement.startsWith("-")
                                  ? t("cab.immo.dep.reprise")
                                  : t("cab.immo.dep.record")}
                              </ActionButton>
                            </div>
                            {depreciation ? (
                              <p className="num text-[11px] text-muted-foreground">
                                {t("cab.immo.dep.result", {
                                  mouvement: montant(depreciation.mouvement, locale),
                                  cumul: montant(depreciation.cumul_apres, locale),
                                  currency: depreciation.currency,
                                })}
                              </p>
                            ) : null}
                            <p className="text-[12px] text-muted-foreground">
                              {t("cab.immo.dep.fiscal")}
                            </p>
                            {aConfirmer?.quoi === "depreciation" && depreciationPrete ? (
                              <ConfirmerLEcriture
                                titre={t(
                                  depreciation.mouvement.startsWith("-")
                                    ? "cab.immo.ligne.reprise"
                                    : "cab.immo.ligne.deprec",
                                )}
                                lignes={ecritureDeDepreciation(depreciation.mouvement)}
                                comptes={comptes.data}
                                enCours={recordDep.isPending}
                                onConfirmer={() => recordDep.mutate()}
                                onAnnuler={() => setAConfirmer(null)}
                              />
                            ) : null}
                          </>
                        ) : null}
                        {assetDepreciations.length > 0 ? (
                          <>
                            <InkTable
                              caption={t("cab.immo.dep.title")}
                              head={[
                                t("cab.immo.dep.at"),
                                t("cab.immo.dep.vnc"),
                                t("cab.immo.dep.recouvrable"),
                                t("cab.immo.dep.mouvement"),
                                t("cab.immo.cumul"),
                                t("cab.immo.dep.note"),
                              ]}
                              empile
                            >
                              {assetDepreciations.map((d) => (
                                <InkTableRow key={d.id}>
                                  <InkCell numeric>{dateLisible(d.at)}</InkCell>
                                  <InkCell numeric label={t("cab.immo.dep.vnc")}>
                                    {montant(d.vnc, locale)}
                                  </InkCell>
                                  <InkCell numeric label={t("cab.immo.dep.recouvrable")}>
                                    {montant(d.valeurRecouvrable, locale)}
                                  </InkCell>
                                  <InkCell numeric label={t("cab.immo.dep.mouvement")}>
                                    {montant(d.mouvement, locale)}
                                  </InkCell>
                                  <InkCell numeric label={t("cab.immo.cumul")}>
                                    {montant(d.cumul, locale)}
                                  </InkCell>
                                  <InkCell label={t("cab.immo.dep.note")}>{d.note ?? "—"}</InkCell>
                                </InkTableRow>
                              ))}
                            </InkTable>
                            {assetDepreciations.map((d) =>
                              boutonAnnuler({
                                id: d.id,
                                nom: nomDuConstat("depreciation", d),
                                ecritures: [d.ecritureId].filter((id) => id !== null),
                              }),
                            )}
                          </>
                        ) : (
                          <EmptyState>{t("cab.immo.dep.empty")}</EmptyState>
                        )}
                      </SectionRepliable>

                      {/* ---- ce qui a été annulé, et pourquoi */}
                      {assetAnnulations.length > 0 ? (
                        <section className="space-y-3">
                          <SectionTitle>{t("cab.immo.annulations")}</SectionTitle>
                          <InkTable
                            caption={t("cab.immo.annulations")}
                            head={[
                              t("cab.immo.annulations.constat"),
                              t("cab.immo.annulations.le"),
                              t("cab.immo.cession.motif"),
                            ]}
                            empile
                          >
                            {assetAnnulations.map((n) => (
                              <InkTableRow key={n.id}>
                                <InkCell>{nomDuConstat(n.nature, n)}</InkCell>
                                <InkCell numeric label={t("cab.immo.annulations.le")}>
                                  {dateLisible(n.createdAt)}
                                </InkCell>
                                <InkCell label={t("cab.immo.cession.motif")}>{n.motif}</InkCell>
                              </InkTableRow>
                            ))}
                          </InkTable>
                        </section>
                      ) : null}

                      {/* ---- les écritures du Socle */}
                      <SectionRepliable
                        titre={t("cab.immo.ecritures")}
                        ouvert={volets.ecritures}
                        onBascule={() => basculer("ecritures")}
                        resume={t("cab.immo.ecritures.resume", {
                          count: (ecritures.data ?? []).length,
                        })}
                      >
                        {(ecritures.data ?? []).length === 0 ? (
                          <EmptyState>{t("cab.immo.ecritures.empty")}</EmptyState>
                        ) : (
                          (ecritures.data ?? []).map((e) => (
                            <article key={e.id} className="space-y-2 border border-border p-4">
                              <header className="flex flex-wrap items-baseline justify-between gap-2">
                                <h3 className="text-[13px] font-semibold">{e.libelle}</h3>
                                <p className="num text-[11px] text-muted-foreground">
                                  {e.journal} · {dateLisible(e.dateEcriture)} ·{" "}
                                  {t(
                                    e.status === "booked"
                                      ? "cab.immo.ecriture.booked"
                                      : e.status === "supervisee"
                                        ? "cab.immo.ecriture.supervisee"
                                        : "cab.immo.ecriture.proposee",
                                  )}
                                </p>
                              </header>
                              <TableDEcriture
                                titre={e.libelle}
                                lignes={e.lines.map((l) => ({
                                  compte: l.accountCode,
                                  libelle: l.libelle,
                                  debit: montant(l.debit, locale),
                                  credit: montant(l.credit, locale),
                                }))}
                              />
                            </article>
                          ))
                        )}
                      </SectionRepliable>
                    </>
                  )}
                </div>
              </section>
            </FenetreDuGeste>
          ) : null}
        </>
      )}
    </div>
  );
}
