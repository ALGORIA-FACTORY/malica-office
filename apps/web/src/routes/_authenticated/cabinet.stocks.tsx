/**
 * Stocks et variation — la valorisation d'un article, mouvement par mouvement.
 *
 * ============================================================== POURQUOI
 *
 * L'écran du design : un kicker qui dit la méthode et le mois, la table des
 * mouvements valorisés, et à droite l'encart de variation d'inventaire qui se
 * constate d'un bouton. Tout chiffre vient du moteur de stock du Socle : la
 * méthode est celle du pack ou de l'article, les décimales celles du pack,
 * et l'écran ne fait que grouper les milliers dans la langue du lecteur.
 *
 * Les formulaires — article, mouvement, dépréciation — restent à portée,
 * derrière les boutons de l'en-tête ou dans des sections repliables : ils
 * n'écrasent plus la lecture.
 */
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { Fleche } from "@/components/malica/fleche";
import { useCabinet, useMalicaPanel } from "@/components/malica/cabinet-context";
import { EnteteDesLivres } from "@/components/malica/entete-des-livres";
import { FenetreDuGeste } from "@/components/malica/fenetre-du-geste";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { TableauDuLivre, TuilesDuLivre } from "@/components/malica/page-de-livre";
import { useDossierDesLivres } from "@/hooks/use-dossier-des-livres";
import {
  ActionButton,
  EmptyState,
  EnTeteCabinet,
  InkCell,
  InkTable,
  InkTableRow,
  MalicaNote,
  SectionRepliable,
  SectionTitle,
} from "@/components/malica/office-ui";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { jourLocal, montant, montantSigne, quantite } from "@/lib/lisible";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import { finDuMois } from "@malica/socle/exercice";
import { estNul, sommeDecimale } from "@malica/socle/somme-decimale";
import { saisieDecimale } from "@malica/socle/saisie-decimale";
import { phraseDuRefus } from "@/lib/refus-de-saisie";
import { cn } from "@/lib/utils";
import { useMoisDuCabinet } from "@/hooks/use-mois-du-cabinet";
import { office } from "@/verticals/malica-office/composition";
import type { StockItem, StockMouvementRow } from "@malica/socle/ports/repositories";
import {
  computeStock,
  computeStockDepreciation,
  computeStockVariation,
} from "@malica/socle/engines/stock/valorisation";

const SENS = { entree: "cab.stocks.sens.entree", sortie: "cab.stocks.sens.sortie" } as const;

export const Route = createFileRoute("/_authenticated/cabinet/stocks")({
  staticData: { titre: "cab.nav.stocks" },
  head: () => ({
    meta: [
      {
        name: "description",
        content:
          "Articles, mouvements, valorisation CUMP et FIFO et dépréciations calculées par Malica Office.",
      },
      { property: "og:title", content: "Stocks — Malica Office" },
      {
        property: "og:description",
        content:
          "Articles, mouvements, valorisation CUMP et FIFO et dépréciations calculées par Malica Office.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: CabinetStocks,
});

const OU = "routes/_authenticated/cabinet.stocks";
/** Une chaîne décimale telle que le Socle l'accepte — la virgule du clavier français est admise. */
const FIELD = "border border-border bg-card px-2.5 py-1.5 text-[12.5px] outline-none";
const LABEL = "block text-[9px] font-semibold uppercase tracking-[0.18em] text-muted-foreground";
const KICKER = "text-[9.5px] font-semibold uppercase tracking-[0.2em] text-muted-foreground";

/** Le formulaire s'ouvre en tête de la fiche : on y amène qui a cliqué plus bas. */
const montrer = (formulaire: HTMLFormElement | null) => formulaire?.scrollIntoView?.();

interface ItemForm {
  id: string | null;
  categoryId: string;
  reference: string;
  designation: string;
  unite: string;
  methode: "cump" | "fifo";
  active: boolean;
}

function emptyItemForm(methode: "cump" | "fifo"): ItemForm {
  return {
    id: null,
    categoryId: "",
    reference: "",
    designation: "",
    unite: "u",
    methode,
    active: true,
  };
}

function fromItem(i: StockItem): ItemForm {
  return {
    id: i.id,
    categoryId: i.categoryId ?? "",
    reference: i.reference,
    designation: i.designation,
    unite: i.unite,
    methode: i.methode,
    active: i.active,
  };
}

interface MouvementForm {
  sens: "entree" | "sortie";
  at: string;
  quantite: string;
  coutUnitaire: string;
  reference: string;
}

function emptyMouvementForm(): MouvementForm {
  return {
    sens: "entree",
    at: jourLocal(new Date()),
    quantite: "",
    coutUnitaire: "",
    reference: "",
  };
}

function CabinetStocks() {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();
  const [itemId, setItemId] = useState<string | null>(null);
  const [form, setForm] = useState<ItemForm | null>(null);
  const [mouvement, setMouvement] = useState<MouvementForm>(emptyMouvementForm);
  const [error, setError] = useState<string | null>(null);
  const aujourdhui = jourLocal(new Date());
  const [mouvOuvert, setMouvOuvert] = useState(false);
  const [articlesOuvert, setArticlesOuvert] = useState(false);
  const [depOuvert, setDepOuvert] = useState(false);
  const [ecrituresOuvert, setEcrituresOuvert] = useState(false);

  // Le dossier est celui de l'en-tête des livres : le même d'un onglet à l'autre.
  const { clients: rows, dossier, lecture: lectureDesClients } = useDossierDesLivres();
  const client = rows.find((c) => c.tenantId === dossier?.id) ?? null;
  // Mandat terminé : l'archive se relit, rien ne s'y ajoute (la base refuse aussi).
  const lectureSeule = client !== null && client.engagementStatus !== "actif";
  /** La feuille d'inventaire : les quantités théoriques, à compter et à imprimer. */
  const [feuille, setFeuille] = useState(false);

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
    queryKey: ["stock-categories", pack.data?.id, locale],
    queryFn: () => office().stocks.categories(pack.data!.id, locale),
    enabled: !!pack.data,
  });
  const items = useQuery({
    queryKey: ["stock-items", client?.tenantId],
    queryFn: () => office().stocks.listItems(client!.tenantId),
    enabled: !!client,
  });
  const itemRows = items.data ?? [];
  const item = itemRows.find((i) => i.id === itemId) ?? null;

  const mouvements = useQuery({
    queryKey: ["stock-mouvements", client?.tenantId, item?.id],
    queryFn: () => office().stocks.mouvements(client!.tenantId, item!.id),
    enabled: !!client && !!item,
  });
  const inventaires = useQuery({
    queryKey: ["stock-inventaires", client?.tenantId, item?.id],
    queryFn: () => office().stocks.inventaires(client!.tenantId, item!.id),
    enabled: !!client && !!item,
  });
  const depreciations = useQuery({
    queryKey: ["stock-depreciations", client?.tenantId, item?.id],
    queryFn: () => office().stocks.depreciations(client!.tenantId, item!.id),
    enabled: !!client && !!item,
  });

  const inventaireRows = inventaires.data ?? [];
  const depreciationRows = depreciations.data ?? [];

  // La valorisation vient du Socle ; la méthode est celle du pack ou de l'article,
  // les décimales celles du pack — sans repli : sans pack, rien ne se calcule (R4).
  // Un mouvement que le moteur refuse ne se montre pas en clair : sa raison part
  // au journal de l'atelier, l'écran dit une phrase lisible.
  const lecture = useMemo(() => {
    if (!item || !params.data || !client || !mouvements.data) return null;
    const decimals = params.data.moneyDecimals;
    try {
      const valo = computeStock(
        {
          currency: item.devise || client.currency,
          decimals,
          quantiteDecimals: params.data.stockQuantiteDecimals,
          methode: item.methode ?? params.data.stockMethode,
        },
        mouvements.data.map((m) => ({
          at: m.at,
          sens: m.sens,
          quantite: m.quantite,
          cout_unitaire: m.coutUnitaire,
          reference: m.reference,
        })),
      );
      return { valo, decimals, erreur: null };
    } catch (e) {
      return {
        valo: null,
        decimals,
        erreur: texteDeLErreur(e, OU, t("cab.stocks.valo.illisible")),
      };
    }
  }, [item, params.data, client, mouvements.data, t]);
  const valo = lecture?.valo ?? null;

  // ---------------------------------------------------- le registre des articles
  // Chaque article valorisé par le Socle, depuis ses mouvements (le même cache que sa fiche).
  const mouvementsDesArticles = useQueries({
    queries: itemRows.map((i) => ({
      queryKey: ["stock-mouvements", client?.tenantId, i.id],
      queryFn: () => office().stocks.mouvements(client!.tenantId, i.id),
      enabled: !!client,
    })),
  });

  // ------------------------------------------------------- variation d'inventaire
  // Le mois du cabinet, à son fuseau, tant que le comptable n'en choisit pas un autre.
  const moisDuCabinet = useMoisDuCabinet();
  const [periodeChoisie, setPeriod] = useState<string | null>(null);
  const period = periodeChoisie ?? moisDuCabinet;
  const registre = itemRows.map((i, n) => {
    const mv = mouvementsDesArticles[n]?.data;
    if (!mv || !params.data || !client) return { i, mv: mv ?? null, valo: null };
    try {
      const v = computeStock(
        {
          currency: i.devise || client.currency,
          decimals: params.data.moneyDecimals,
          quantiteDecimals: params.data.stockQuantiteDecimals,
          methode: i.methode ?? params.data.stockMethode,
        },
        mv.map((m) => ({
          at: m.at,
          sens: m.sens,
          quantite: m.quantite,
          cout_unitaire: m.coutUnitaire,
          reference: m.reference,
        })),
      );
      return { i, mv, valo: v };
    } catch {
      // Un article que le moteur refuse se dit dans sa fiche ; le registre ne devine pas.
      return { i, mv, valo: null };
    }
  });
  const registreLu = !!params.data && registre.length > 0 && registre.every((r) => r.valo !== null);
  // Le stock du registre au début et à la fin du mois lu : la valeur après le dernier
  // mouvement qui précède le mois, puis après le dernier qui lui appartient.
  const valeurAu = (v: NonNullable<(typeof registre)[number]["valo"]>, avant: boolean) =>
    v.lignes.filter((l) => (avant ? l.at.slice(0, 7) < period : l.at.slice(0, 7) <= period)).at(-1)
      ?.valeur_apres ?? "0";
  const tuilesDuStock =
    registreLu && params.data && client
      ? computeStockVariation({
          currency: client.currency,
          decimals: params.data.moneyDecimals,
          period,
          initial: sommeDecimale(
            registre.map((r) => valeurAu(r.valo!, true)),
            params.data.moneyDecimals,
          ),
          final: sommeDecimale(
            registre.map((r) => valeurAu(r.valo!, false)),
            params.data.moneyDecimals,
          ),
        })
      : null;
  // L'écriture d'un mois tombe dans ce mois : son dernier jour, ou aujourd'hui quand il court.
  const finDeLaPeriode = [finDuMois(period), aujourdhui].sort()[0]!;
  const [dateChoisie, setInvDate] = useState<string | null>(null);
  const invDate = dateChoisie?.slice(0, 7) === period ? dateChoisie : finDeLaPeriode;

  // Le stock de départ est le final du dernier mois constaté : les mois se constatent dans l'ordre.
  const dernierInventaire =
    inventaireRows.find((i) => inventaireRows.every((j) => j.period <= i.period)) ?? null;
  const periodeAnterieure = dernierInventaire !== null && period < dernierInventaire.period;
  const inventairePrecedent = inventaireRows.filter((i) => i.period < period).at(-1) ?? null;
  const stockInitial = inventairePrecedent?.final ?? "0";

  // Le stock final de la période : la valeur après le dernier mouvement qui la
  // précède ou lui appartient. Les lignes du moteur sont chronologiques.
  const stockFinal = valo
    ? (valo.lignes.filter((l) => l.at.slice(0, 7) <= period).at(-1)?.valeur_apres ?? "0")
    : null;

  const variation =
    lecture && client && stockFinal !== null && inventaires.data
      ? computeStockVariation({
          currency: item?.devise || client.currency,
          decimals: lecture.decimals,
          period,
          initial: stockInitial,
          final: stockFinal,
        })
      : null;

  const periodeDejaConstatee = inventaireRows.some((i) => i.period === period);
  const inventaireConstatable =
    !lectureSeule &&
    inventaires.isSuccess &&
    !periodeDejaConstatee &&
    !periodeAnterieure &&
    period <= aujourdhui.slice(0, 7) &&
    !!lecture &&
    !!variation &&
    !estNul(variation.variation, lecture.decimals);

  // Les entrées et sorties du mois : la somme exacte des lignes du moteur, en entiers.
  const duMois = useMemo(() => {
    if (!lecture?.valo) return null;
    const lignes = lecture.valo.lignes.filter((l) => l.at.slice(0, 7) === period);
    const somme = (sens: "entree" | "sortie") =>
      sommeDecimale(
        lignes.filter((l) => l.sens === sens).map((l) => l.valeur_mouvement),
        lecture.decimals,
      );
    return { entrees: somme("entree"), sorties: somme("sortie") };
  }, [lecture, period]);

  // ------------------------------------------------------------- dépréciation
  const [depAt, setDepAt] = useState(() => jourLocal(new Date()));
  const [valeurNette, setValeurNette] = useState("");
  const [depNote, setDepNote] = useState("");

  // Pas lu, un cumul n'est pas nul : il ne se dit pas, et rien ne se calcule dessus.
  const cumulDepreciation = depreciations.data
    ? sommeDecimale(
        depreciations.data.map((d) => d.mouvement),
        params.data?.moneyDecimals,
      )
    : null;

  // Le coût du stock à la date de la dépréciation, pas à la fin de tous les mouvements.
  const coutAuJour = valo
    ? (valo.lignes.filter((l) => l.at.slice(0, 10) <= depAt).at(-1)?.valeur_apres ?? "0")
    : null;

  // La saisie ne part au moteur que lorsqu'elle est un nombre : « abc » n'est
  // pas une valeur nette, et le moteur le refuserait en pleine lecture.
  // « 1 234,500 », « ١٢٣٫٥ » : la règle de toute saisie de montant (`saisieDecimale`).
  // Une valeur nette NÉGATIVE ne se saisit pas : la dépréciation d'un stock
  // ne le fait pas descendre sous zéro ; une perte au-delà du coût relève d'une
  // provision pour risques (NC 04 / IAS 2 et 37 — INCERTAIN, à confirmer par un
  // expert-comptable : le traitement de cette provision n'est pas outillé ici).
  // L'écran le dit au lieu de se taire (revue de la PR 144).
  const valeurNetteSaisie = saisieDecimale(valeurNette);
  const refusDeLaValeurNette = lecture
    ? phraseDuRefus(valeurNette, lecture.decimals, "cab.stocks.vnrNegative")
    : null;
  const depreciation =
    lecture &&
    client &&
    coutAuJour !== null &&
    valeurNetteSaisie !== null &&
    cumulDepreciation !== null
      ? computeStockDepreciation({
          currency: item?.devise || client.currency,
          decimals: lecture.decimals,
          at: depAt,
          valeurStock: coutAuJour,
          valeurNette: valeurNetteSaisie,
          cumulAvant: cumulDepreciation,
        })
      : null;
  const depreciationConstatable =
    !lectureSeule &&
    depreciations.isSuccess &&
    refusDeLaValeurNette === null &&
    !!lecture &&
    !!depreciation &&
    !estNul(depreciation.mouvement, lecture.decimals);

  // Une quantité et un coût se tapent à la française ; ce qui ne se lit pas ne part pas.
  const quantiteSaisie = saisieDecimale(mouvement.quantite);
  const coutSaisi = saisieDecimale(mouvement.coutUnitaire);
  const refusDuMouvement = params.data
    ? {
        quantite: phraseDuRefus(mouvement.quantite, params.data.stockQuantiteDecimals),
        cout:
          mouvement.sens === "entree"
            ? phraseDuRefus(mouvement.coutUnitaire, params.data.moneyDecimals)
            : null,
      }
    : null;
  const mouvementPret =
    quantiteSaisie !== null &&
    !estNul(quantiteSaisie, params.data?.stockQuantiteDecimals) &&
    (mouvement.sens === "sortie" || coutSaisi !== null) &&
    refusDuMouvement !== null &&
    !refusDuMouvement.quantite &&
    !refusDuMouvement.cout;

  // ---------------------------------------------------- écritures du Socle
  const ecritureIds = [
    ...inventaireRows.map((i) => i.ecritureId),
    ...depreciationRows.map((d) => d.ecritureId),
  ].filter((id): id is string => !!id);

  const ecritures = useQuery({
    queryKey: ["stock-ecritures", item?.id, ecritureIds.join(",")],
    queryFn: () => office().office.ecrituresByIds(ecritureIds),
    enabled: ecritureIds.length > 0,
  });

  // -------------------------------------------------------------- mutations
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["stock-items", client?.tenantId] });
    qc.invalidateQueries({ queryKey: ["stock-mouvements", client?.tenantId] });
    qc.invalidateQueries({ queryKey: ["stock-inventaires", client?.tenantId] });
    qc.invalidateQueries({ queryKey: ["stock-depreciations", client?.tenantId] });
    qc.invalidateQueries({ queryKey: ["stock-ecritures"] });
  };

  const saveItem = useMutation({
    mutationFn: async (input: ItemForm) => {
      if (!client || !pack.data) throw new Error("client.missing");
      if (input.id) {
        await office().stocks.updateItem({
          id: input.id,
          designation: input.designation,
          unite: input.unite,
          methode: input.methode,
          active: input.active,
        });
        return input.id;
      }
      const cat = (categories.data ?? []).find((c) => c.id === input.categoryId);
      if (!cat) throw new Error("category.missing");
      return office().stocks.createItem({
        tenantId: client.tenantId,
        entityId: null,
        categoryId: cat.id,
        reference: input.reference,
        designation: input.designation,
        unite: input.unite,
        methode: input.methode,
        // Les comptes viennent du pack, jamais d'une saisie libre.
        accountStock: cat.accountStock,
        accountVariation: cat.accountVariation,
        devise: client.currency,
        packVersionId: pack.data.id,
      });
    },
    onSuccess: (id) => {
      setForm(null);
      setError(null);
      setItemId(id);
      invalidate();
    },
    onError: (e: unknown) => setError(texteDeLErreur(e, OU, t("common.error"))),
  });

  const addMouvement = useMutation({
    mutationFn: async (input: MouvementForm) => {
      if (!client || !item || quantiteSaisie === null) throw new Error("item.missing");
      return office().stocks.addMouvement({
        tenantId: client.tenantId,
        itemId: item.id,
        sens: input.sens,
        at: input.at,
        quantite: quantiteSaisie,
        coutUnitaire: input.sens === "entree" ? coutSaisi : null,
        reference: input.reference.trim() || null,
      });
    },
    onSuccess: () => {
      setMouvement(emptyMouvementForm());
      setError(null);
      invalidate();
    },
    onError: (e: unknown) =>
      setError(
        e instanceof Error && e.message.includes("stocks_mouvements_uniq")
          ? t("cab.stocks.dup")
          : texteDeLErreur(e, OU, t("common.error")),
      ),
  });

  const constaterInventaire = useMutation({
    mutationFn: async () => {
      if (!item || !pack.data || !variation) throw new Error("variation.missing");
      return office().stocks.constaterInventaire({
        itemId: item.id,
        period: variation.period,
        initial: variation.initial,
        final: variation.final,
        variation: variation.variation,
        packVersionId: pack.data.id,
        date: invDate,
      });
    },
    onSuccess: () => {
      setError(null);
      invalidate();
    },
    // Une période déjà constatée revient en clé (`refus.stocks.inventaire_deja`),
    // que `texteDeLErreur` dit dans la langue de la personne.
    onError: (e: unknown) => setError(texteDeLErreur(e, OU, t("common.error"))),
  });

  const constaterDepreciation = useMutation({
    mutationFn: async () => {
      if (!item || !pack.data || !depreciation) throw new Error("depreciation.missing");
      return office().stocks.constaterDepreciation({
        itemId: item.id,
        at: depreciation.at,
        valeurStock: depreciation.valeur_stock,
        valeurNette: depreciation.valeur_nette,
        mouvement: depreciation.mouvement,
        cumul: depreciation.cumul_apres,
        packVersionId: pack.data.id,
        note: depNote.trim() || null,
      });
    },
    onSuccess: () => {
      setValeurNette("");
      setDepNote("");
      setError(null);
      invalidate();
    },
    onError: (e: unknown) => setError(texteDeLErreur(e, OU, t("common.error"))),
  });

  useMalicaPanel(<MalicaNote>{t("cab.stocks.voice")}</MalicaNote>, [locale]);

  useEffect(() => {
    setForm(null);
    setError(null);
  }, [client?.tenantId]);

  const categoryRows = categories.data ?? [];
  const devise = valo?.currency ?? item?.devise ?? client?.currency ?? "";

  // ---------------------------------------------------------------- lecture
  const jourCourt = (iso: string) =>
    new Intl.DateTimeFormat(langueDesNombres(locale), {
      day: "2-digit",
      month: "2-digit",
      timeZone: "UTC",
    }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
  const dateLisible = (iso: string) =>
    new Intl.DateTimeFormat(langueDesNombres(locale), {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
  const moisLong = (mois: string) =>
    new Intl.DateTimeFormat(langueDesNombres(locale), {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${mois}-01T00:00:00Z`));
  const signe = (valeur: string) =>
    Number(valeur) > 0 ? "text-signal-ok" : Number(valeur) < 0 ? "text-signal-stop" : "";

  // La méthode se lit dans le résultat du moteur, à défaut sur l'article, à défaut au pack.
  const methode = valo?.methode ?? item?.methode ?? params.data?.stockMethode ?? null;

  const categorie = form ? categoryRows.find((c) => c.id === form.categoryId) : undefined;

  // Les colonnes des mouvements : l'en-tête au bureau, le nom de chaque valeur
  // sur la carte du téléphone.
  const colMouvement = {
    date: t("cab.stocks.date"),
    sens: t("cab.stocks.sens"),
    quantite: t("cab.stocks.qty"),
    valeur: t("cab.stocks.col.valeur", { devise }),
    apres: t("cab.stocks.qtyafter"),
    // Le coût unitaire après mouvement — moyen en CUMP, du dernier lot en
    // FIFO : la colonne ne nomme pas une méthode.
    cout: t("cab.stocks.cu.apres"),
  };

  const fermerLeFormulaire = () => {
    setForm(null);
    setError(null);
  };
  const refusDuChamp = (cle: ReturnType<typeof phraseDuRefus> | undefined) =>
    cle ? (
      <span role="alert" className="block text-[12.5px] text-signal-stop">
        {t(cle)}
      </span>
    ) : null;
  const formulaire = form ? (
    <form
      key={form.id}
      ref={montrer}
      className="space-y-4 border border-border bg-card p-4"
      onSubmit={(e) => {
        e.preventDefault();
        saveItem.mutate(form);
      }}
    >
      <SectionTitle>{form.id ? t("cab.stocks.edit") : t("cab.stocks.new")}</SectionTitle>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="space-y-1">
          <span className={LABEL}>{t("cab.stocks.category")}</span>
          <select
            className={`${FIELD} w-full`}
            value={form.categoryId}
            disabled={!!form.id}
            required={!form.id}
            onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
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
          <span className={LABEL}>{t("cab.stocks.reference")}</span>
          <input
            className={`${FIELD} num w-full`}
            value={form.reference}
            disabled={!!form.id}
            required
            onChange={(e) => setForm({ ...form, reference: e.target.value })}
          />
        </label>
        <label className="space-y-1">
          <span className={LABEL}>{t("cab.stocks.designation")}</span>
          <input
            className={`${FIELD} w-full`}
            value={form.designation}
            required
            onChange={(e) => setForm({ ...form, designation: e.target.value })}
          />
        </label>
        <label className="space-y-1">
          <span className={LABEL}>{t("cab.stocks.unite")}</span>
          <input
            className={`${FIELD} w-full`}
            value={form.unite}
            required
            onChange={(e) => setForm({ ...form, unite: e.target.value })}
          />
        </label>
        <label className="space-y-1">
          <span className={LABEL}>{t("cab.stocks.method")}</span>
          <select
            className={`${FIELD} w-full`}
            value={form.methode}
            onChange={(e) => setForm({ ...form, methode: e.target.value as ItemForm["methode"] })}
          >
            <option value="cump">{t("cab.stocks.method.cump")}</option>
            <option value="fifo">{t("cab.stocks.method.fifo")}</option>
          </select>
        </label>
        {form.id ? (
          <label className="space-y-1">
            <span className={LABEL}>{t("cab.stocks.active")}</span>
            <select
              className={`${FIELD} w-full`}
              value={form.active ? "1" : "0"}
              onChange={(e) => setForm({ ...form, active: e.target.value === "1" })}
            >
              <option value="1">{t("cab.stocks.yes")}</option>
              <option value="0">{t("cab.stocks.no")}</option>
            </select>
          </label>
        ) : null}
      </div>
      {categorie ? (
        <p className="text-[11px] text-muted-foreground">
          <span className="num">
            {t("cab.stocks.comptes", {
              stock: categorie.accountStock,
              variation: categorie.accountVariation,
              provision: categorie.accountProvision,
            })}
          </span>
          {categorie.legalReference ? (
            <span className="mt-0.5 block text-signal-info">{categorie.legalReference}</span>
          ) : null}
        </p>
      ) : null}
      <div className="flex gap-2">
        <ActionButton variant="ink" type="submit" disabled={saveItem.isPending}>
          {t("cab.stocks.save")}
        </ActionButton>
        <ActionButton onClick={() => setForm(null)}>{t("cab.stocks.cancel")}</ActionButton>
      </div>
    </form>
  ) : null;

  const dernierMouvement = (mv: readonly StockMouvementRow[] | null) => {
    const m = mv ? [...mv].sort((a, b) => (a.at < b.at ? -1 : 1)).at(-1) : undefined;
    return m ? `${t(SENS[m.sens])} ${jourCourt(m.at)}` : "—";
  };

  return (
    <div className="cb-page">
      <EnteteDesLivres
        gestes={
          <>
            <button
              type="button"
              className="cb-bouton"
              disabled={!registreLu || itemRows.length === 0}
              onClick={() => setFeuille(true)}
            >
              {t("cab.stocks.feuille")}
            </button>
            {/* La méthode proposée au nouvel article est celle du pack : sans pack lu, pas de proposition. */}
            {lectureSeule ? (
              <span className="cb-surtitre">{t("cab.archive.badge")}</span>
            ) : (
              <button
                type="button"
                className="cb-bouton"
                data-plein=""
                disabled={!params.data}
                onClick={() => params.data && setForm(emptyItemForm(params.data.stockMethode))}
              >
                <Plus className="h-4 w-4" aria-hidden />
                {t("cab.stocks.new")}
              </button>
            )}
          </>
        }
      />

      <LectureEnEchec
        lectures={[lectureDesClients, pack, params, items, ...mouvementsDesArticles]}
        ou={OU}
      />
      {(item || form ? [] : [lecture?.erreur, error])
        .filter((m): m is string => !!m)
        .map((m) => (
          <p key={m} role="alert" className="text-[13px] text-signal-stop">
            {m}
          </p>
        ))}

      {lectureDesClients.isPending ? (
        <p role="status" className="text-[13px] text-muted-foreground">
          {t("common.loading")}
        </p>
      ) : !lectureDesClients.data ? null : rows.length === 0 ? (
        <p className="cb-vide">{t("cab.clients.empty")}</p>
      ) : pack.data === null ? (
        // Sans pack en vigueur, ni décimales ni méthode : on le dit, on ne devine pas (R4).
        <p className="cb-vide">{t("pack.none")}</p>
      ) : (
        <>
          <TuilesDuLivre
            tuiles={[
              {
                cle: "articles",
                intitule: t("cab.stocks.kpi.articles"),
                valeur: items.data?.length ?? "—",
              },
              {
                cle: "initial",
                intitule: t("cab.stocks.kpi.initial"),
                valeur: tuilesDuStock ? montant(tuilesDuStock.initial, locale) : "—",
              },
              {
                cle: "final",
                intitule: t("cab.stocks.kpi.final"),
                valeur: tuilesDuStock ? montant(tuilesDuStock.final, locale) : "—",
              },
              {
                cle: "variation",
                intitule: t("cab.stocks.kpi.variation"),
                valeur: tuilesDuStock ? montantSigne(tuilesDuStock.variation, locale) : "—",
                ...(tuilesDuStock &&
                params.data &&
                !estNul(tuilesDuStock.variation, params.data.moneyDecimals)
                  ? { ton: Number(tuilesDuStock.variation) > 0 ? ("ok" as const) : ("ko" as const) }
                  : {}),
              },
            ]}
          />

          {items.isPending ? (
            <p role="status" className="text-[13px] text-muted-foreground">
              {t("common.loading")}
            </p>
          ) : !items.data ? null : itemRows.length === 0 ? (
            <p className="cb-vide">{t("cab.stocks.empty")}</p>
          ) : (
            <TableauDuLivre
              legende={t("cab.stocks.articles")}
              colonnes={[
                { titre: t("cab.stocks.article"), largeur: "minmax(0,1.6fr)" },
                { titre: t("cab.stocks.qty"), largeur: "110px", fin: true, chiffres: true },
                { titre: t("cab.stocks.cu"), largeur: "130px", fin: true, chiffres: true },
                { titre: t("cab.stocks.valeur"), largeur: "130px", fin: true, chiffres: true },
                { titre: t("cab.stocks.mouvement"), largeur: "130px", fin: true },
              ]}
              lignes={registre.map(({ i, mv, valo: v }) => {
                const derniere = v?.lignes.at(-1);
                return {
                  cle: i.id,
                  onOuvrir: () => {
                    setForm(null);
                    setItemId(i.id);
                  },
                  cellules: [
                    <span key="a">
                      {i.designation}
                      {i.active ? null : (
                        <span className="cb-surtitre block font-normal">
                          {t("cab.stocks.inactif")}
                        </span>
                      )}
                    </span>,
                    v ? `${quantite(v.totals.quantite, locale)} ${i.unite}` : "—",
                    derniere ? montant(derniere.cump, locale) : "—",
                    v ? montant(v.totals.valeur, locale) : "—",
                    dernierMouvement(mv),
                  ],
                };
              })}
            />
          )}

          {/* ---- l'article, à créer ou à corriger */}
          {form && !form.id ? (
            <FenetreDuGeste titre={t("cab.stocks.new")} refus={error} onFermer={fermerLeFormulaire}>
              {formulaire}
            </FenetreDuGeste>
          ) : null}

          {/* ---- la feuille d'inventaire : la quantité théorique, la case du comptage */}
          {feuille ? (
            <FenetreDuGeste
              titre={t("cab.stocks.feuille")}
              lede={t("cab.stocks.feuille.lede", { date: jourCourt(new Date().toISOString()) })}
              large
              onFermer={() => setFeuille(false)}
            >
              <div className="cb-imprimable flex flex-col gap-4">
                <TableauDuLivre
                  legende={t("cab.stocks.feuille")}
                  colonnes={[
                    { titre: t("cab.stocks.article"), largeur: "minmax(0,1.6fr)" },
                    {
                      titre: t("cab.stocks.theorique"),
                      largeur: "110px",
                      fin: true,
                      chiffres: true,
                    },
                    { titre: t("cab.stocks.compte"), largeur: "110px", fin: true },
                  ]}
                  lignes={registre.map(({ i, valo: v }) => ({
                    cle: i.id,
                    cellules: [
                      `${i.reference} · ${i.designation}`,
                      v ? `${quantite(v.totals.quantite, locale)} ${i.unite}` : "—",
                      <span key="c" className="cb-case-a-remplir" aria-hidden />,
                    ],
                  }))}
                />
                <div>
                  <button type="button" className="cb-bouton" onClick={() => window.print()}>
                    {t("cab.jdj.imprimer")}
                  </button>
                </div>
              </div>
            </FenetreDuGeste>
          ) : null}

          {/* ---- la fiche de l'article : ses mouvements, son inventaire, sa dépréciation */}
          {item ? (
            <FenetreDuGeste
              titre={item.designation}
              lede={
                <>
                  <span className="num">{item.reference}</span> · {item.unite}
                  {methode ? ` · ${t(`cab.stocks.method.${methode}`)}` : ""}
                </>
              }
              large
              refus={error ?? lecture?.erreur ?? null}
              onFermer={() => {
                fermerLeFormulaire();
                setItemId(null);
              }}
            >
              <LectureEnEchec lectures={[params, mouvements, inventaires, depreciations]} ou={OU} />
              {lectureSeule ? null : (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="cb-bouton"
                    data-plein={mouvOuvert ? "" : undefined}
                    onClick={() => setMouvOuvert((o) => !o)}
                  >
                    {t("cab.stocks.mouvement.nouveau")}
                  </button>
                  <button
                    type="button"
                    className="cb-bouton"
                    onClick={() => setForm(fromItem(item))}
                  >
                    {t("cab.stocks.edit")}
                  </button>
                </div>
              )}
              {form && form.id === item.id ? formulaire : null}
              <div className="flex flex-col gap-8">
                {/* ---- le mouvement, derrière le bouton de l'en-tête */}
                {mouvOuvert && !lectureSeule ? (
                  <form
                    className="grid gap-3 border border-border bg-card p-4 sm:grid-cols-2 lg:grid-cols-6"
                    onSubmit={(e) => {
                      e.preventDefault();
                      addMouvement.mutate(mouvement);
                    }}
                  >
                    <label className="space-y-1">
                      <span className={LABEL}>{t("cab.stocks.sens")}</span>
                      <select
                        className={`${FIELD} w-full`}
                        value={mouvement.sens}
                        onChange={(e) =>
                          setMouvement({
                            ...mouvement,
                            sens: e.target.value as MouvementForm["sens"],
                          })
                        }
                      >
                        <option value="entree">{t("cab.stocks.sens.entree")}</option>
                        <option value="sortie">{t("cab.stocks.sens.sortie")}</option>
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className={LABEL}>{t("cab.stocks.date")}</span>
                      <input
                        type="date"
                        className={`${FIELD} num w-full`}
                        value={mouvement.at}
                        max={aujourdhui}
                        required
                        onChange={(e) => setMouvement({ ...mouvement, at: e.target.value })}
                      />
                    </label>
                    <label className="space-y-1">
                      <span className={LABEL}>{t("cab.stocks.qty")}</span>
                      <input
                        inputMode="decimal"
                        className={`${FIELD} num w-full`}
                        value={mouvement.quantite}
                        required
                        onChange={(e) => setMouvement({ ...mouvement, quantite: e.target.value })}
                      />
                      {refusDuChamp(refusDuMouvement?.quantite)}
                    </label>
                    <label className="space-y-1">
                      <span className={LABEL}>{t("cab.stocks.cu")}</span>
                      <input
                        inputMode="decimal"
                        className={`${FIELD} num w-full`}
                        value={mouvement.coutUnitaire}
                        disabled={mouvement.sens === "sortie"}
                        required={mouvement.sens === "entree"}
                        onChange={(e) =>
                          setMouvement({ ...mouvement, coutUnitaire: e.target.value })
                        }
                      />
                      {refusDuChamp(refusDuMouvement?.cout)}
                    </label>
                    <label className="space-y-1">
                      <span className={LABEL}>{t("cab.stocks.ref")}</span>
                      <input
                        className={`${FIELD} num w-full`}
                        value={mouvement.reference}
                        onChange={(e) => setMouvement({ ...mouvement, reference: e.target.value })}
                      />
                    </label>
                    <div className="flex items-end">
                      <ActionButton
                        variant="ink"
                        type="submit"
                        disabled={!mouvementPret || addMouvement.isPending}
                      >
                        {t("cab.stocks.addmouv")}
                      </ActionButton>
                    </div>
                  </form>
                ) : null}

                <div className="grid gap-8">
                  {/* ---- les mouvements valorisés */}
                  <section className="min-w-0 space-y-3">
                    <SectionTitle
                      action={
                        valo && valo.lignes.length > 0 ? (
                          <span className="num text-[10.5px] text-muted-foreground">
                            {t("cab.stocks.totals", {
                              quantite: quantite(valo.totals.quantite, locale),
                              valeur: montant(valo.totals.valeur, locale),
                              currency: valo.currency,
                            })}
                          </span>
                        ) : null
                      }
                    >
                      {t("cab.stocks.mouvements.titre")}
                    </SectionTitle>

                    {mouvements.isPending || params.isPending ? (
                      <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
                    ) : !valo ? null : valo.lignes.length === 0 ? (
                      <EmptyState>{t("cab.stocks.nomouv")}</EmptyState>
                    ) : (
                      // Au téléphone, un mouvement par carte (`cab-table-empile`) : chaque
                      // valeur porte le nom de sa colonne.
                      <div className="cab-table-empile overflow-x-auto border border-border bg-card">
                        <table className="min-w-full border-collapse text-[12.5px]">
                          <caption className="sr-only">{t("cab.stocks.mouvements.titre")}</caption>
                          <thead>
                            <tr className="border-b border-foreground">
                              {[
                                [colMouvement.date, false],
                                [colMouvement.sens, false],
                                [colMouvement.quantite, true],
                                [colMouvement.valeur, true],
                                [colMouvement.apres, true],
                                [colMouvement.cout, true],
                              ].map(([h, fin]) => (
                                <th
                                  key={String(h)}
                                  scope="col"
                                  className={cn(
                                    "whitespace-nowrap px-3 py-2 text-[9.5px] font-semibold uppercase tracking-[0.16em] text-muted-foreground",
                                    fin ? "text-end" : "text-start",
                                  )}
                                >
                                  {h}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {valo.lignes.map((l, index) => (
                              <tr
                                key={`${l.at}-${index}`}
                                className="border-b border-border last:border-b-0 hover:bg-secondary/60"
                              >
                                <td className="num whitespace-nowrap px-3 py-2 text-[11.5px]">
                                  {dateLisible(l.at)}
                                </td>
                                <td
                                  data-label={colMouvement.sens}
                                  className="whitespace-nowrap px-3 py-2"
                                >
                                  <span className="inline-flex items-center gap-2">
                                    <span
                                      aria-hidden
                                      className={cn(
                                        "inline-block h-[7px] w-[7px]",
                                        l.sens === "entree"
                                          ? "bg-foreground"
                                          : "bg-muted-foreground",
                                      )}
                                    />
                                    {t(`cab.stocks.sens.${l.sens}`)}
                                  </span>
                                </td>
                                <td
                                  data-label={colMouvement.quantite}
                                  className="num whitespace-nowrap px-3 py-2 text-end font-medium"
                                >
                                  {l.sens === "sortie"
                                    ? `−${quantite(l.quantite, locale)}`
                                    : quantite(l.quantite, locale)}
                                </td>
                                <td
                                  data-label={colMouvement.valeur}
                                  className="num whitespace-nowrap px-3 py-2 text-end font-medium"
                                >
                                  {montant(l.valeur_mouvement, locale)}
                                </td>
                                <td
                                  data-label={colMouvement.apres}
                                  className="num whitespace-nowrap px-3 py-2 text-end font-medium"
                                >
                                  {quantite(l.quantite_apres, locale)}
                                </td>
                                <td
                                  data-label={colMouvement.cout}
                                  className="num whitespace-nowrap px-3 py-2 text-end font-medium"
                                >
                                  {montant(l.cump, locale)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>

                  {/* ---- la variation d'inventaire */}
                  <aside className="min-w-0 space-y-4">
                    <div className="border border-border bg-card p-4">
                      <p className={KICKER}>{t("cab.stocks.inventaire")}</p>
                      <div className="mt-3 grid grid-cols-2 gap-2">
                        <label className="space-y-1">
                          <span className={LABEL}>{t("cab.stocks.period")}</span>
                          <input
                            type="month"
                            className={`${FIELD} num w-full`}
                            value={period}
                            min={dernierInventaire?.period}
                            max={aujourdhui.slice(0, 7)}
                            onChange={(e) => e.target.value && setPeriod(e.target.value)}
                          />
                        </label>
                        <label className="space-y-1">
                          <span className={LABEL}>{t("cab.stocks.invdate")}</span>
                          <input
                            type="date"
                            className={`${FIELD} num w-full`}
                            value={invDate}
                            min={`${period}-01`}
                            max={finDeLaPeriode}
                            onChange={(e) => e.target.value && setInvDate(e.target.value)}
                          />
                        </label>
                      </div>
                      <ul className="mt-4 space-y-3">
                        {[
                          {
                            key: "initial",
                            label: t("cab.stocks.initial"),
                            detail: inventairePrecedent
                              ? moisLong(inventairePrecedent.period)
                              : null,
                            value: variation ? montant(variation.initial, locale) : "—",
                            fort: false,
                            tone: "",
                          },
                          {
                            key: "entrees",
                            label: t("cab.stocks.var.entrees"),
                            detail: null,
                            value: duMois ? montantSigne(duMois.entrees, locale) : "—",
                            fort: false,
                            tone: "",
                          },
                          {
                            key: "sorties",
                            label: t("cab.stocks.var.sorties"),
                            detail: null,
                            value: duMois ? montant(duMois.sorties, locale) : "—",
                            fort: false,
                            tone: "",
                          },
                          {
                            key: "final",
                            label: t("cab.stocks.final"),
                            detail: null,
                            value: variation ? montant(variation.final, locale) : "—",
                            fort: true,
                            tone: "",
                          },
                          {
                            key: "variation",
                            label: t("cab.stocks.variation"),
                            detail: null,
                            value: variation ? montantSigne(variation.variation, locale) : "—",
                            fort: true,
                            tone: variation ? signe(variation.variation) : "",
                          },
                        ].map((v) => (
                          <li
                            key={v.key}
                            className={cn(
                              "flex items-baseline justify-between gap-3 border-t border-border pt-3",
                              v.fort ? "font-semibold" : "text-text-2",
                              v.tone,
                            )}
                          >
                            <span className="text-[12.5px]">
                              {v.label}
                              {v.detail ? (
                                <span className="num ms-1.5 text-[10.5px] font-normal text-muted-foreground">
                                  {v.detail}
                                </span>
                              ) : null}
                            </span>
                            <span className="num whitespace-nowrap text-[13px]">{v.value}</span>
                          </li>
                        ))}
                      </ul>
                      {periodeAnterieure && !periodeDejaConstatee ? (
                        <p role="status" className="mt-4 text-[12.5px] text-signal-warn">
                          {t("refus.stocks.periode_anterieure", {
                            periode: moisLong(dernierInventaire.period),
                          })}
                        </p>
                      ) : null}
                      <button
                        type="button"
                        disabled={!inventaireConstatable || constaterInventaire.isPending}
                        onClick={() => constaterInventaire.mutate()}
                        className="mt-5 w-full border border-foreground bg-foreground px-4 py-2.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-background transition-colors hover:bg-foreground/85 disabled:opacity-40 disabled:hover:bg-foreground"
                      >
                        {periodeDejaConstatee
                          ? t("cab.stocks.invdone")
                          : t("cab.stocks.constater.periode")}
                      </button>
                    </div>

                    {inventaireRows.length > 0 ? (
                      <div className="border border-border bg-card p-4">
                        <p className={KICKER}>{t("cab.stocks.historique")}</p>
                        <ul className="mt-3 divide-y divide-border">
                          {inventaireRows.map((i) => (
                            <li
                              key={i.id}
                              className="flex items-baseline justify-between gap-3 py-2 text-[12.5px]"
                            >
                              <span className="num">{moisLong(i.period)}</span>
                              <span className="num text-end">
                                <span className={cn("block", signe(i.variation))}>
                                  {montantSigne(i.variation, locale)}
                                </span>
                                <span className="block text-[10.5px] text-muted-foreground">
                                  {montant(i.initial, locale)} <Fleche /> {montant(i.final, locale)}
                                </span>
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </aside>
                </div>

                {/* ---- les articles du client */}
                <SectionRepliable
                  titre={t("cab.stocks.items")}
                  ouvert={articlesOuvert}
                  onBascule={() => setArticlesOuvert((o) => !o)}
                  resume={t("cab.stocks.articles.count", { count: itemRows.length })}
                >
                  <InkTable
                    caption={t("cab.stocks.items")}
                    head={[
                      t("cab.stocks.reference"),
                      t("cab.stocks.designation"),
                      t("cab.stocks.unite"),
                      t("cab.stocks.method"),
                      "",
                    ]}
                    empile
                  >
                    {itemRows.map((i) => (
                      <InkTableRow key={i.id}>
                        <InkCell numeric className={i.id === item.id ? "font-semibold" : ""}>
                          {i.reference}
                        </InkCell>
                        <InkCell
                          label={t("cab.stocks.designation")}
                          className={i.id === item.id ? "font-semibold" : ""}
                        >
                          {i.designation}
                          {/* Désactivé : il reste lisible, mais on le dit (recette du 5 novembre 2026). */}
                          {i.active ? null : (
                            <span className="ms-2 border border-border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                              {t("cab.stocks.inactif")}
                            </span>
                          )}
                        </InkCell>
                        <InkCell label={t("cab.stocks.unite")}>{i.unite}</InkCell>
                        <InkCell label={t("cab.stocks.method")}>
                          {t(`cab.stocks.method.${i.methode}`)}
                        </InkCell>
                        <InkCell>
                          <span className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => setItemId(i.id)}
                              className="border border-border px-2 py-1 text-[9.5px] font-semibold uppercase tracking-[0.14em] hover:bg-foreground hover:text-background"
                            >
                              {t("cab.stocks.open")}
                            </button>
                            {lectureSeule ? null : (
                              <button
                                type="button"
                                onClick={() => {
                                  setItemId(i.id);
                                  setForm(fromItem(i));
                                }}
                                className="border border-border px-2 py-1 text-[9.5px] font-semibold uppercase tracking-[0.14em] hover:bg-foreground hover:text-background"
                              >
                                {t("cab.stocks.edit")}
                              </button>
                            )}
                          </span>
                        </InkCell>
                      </InkTableRow>
                    ))}
                  </InkTable>
                </SectionRepliable>

                {/* ---- la dépréciation */}
                <SectionRepliable
                  titre={t("cab.stocks.depreciation")}
                  ouvert={depOuvert}
                  onBascule={() => setDepOuvert((o) => !o)}
                  resume={
                    <span className="num">
                      {t("cab.stocks.cumul")} :{" "}
                      {cumulDepreciation !== null ? montant(cumulDepreciation, locale) : "—"}
                    </span>
                  }
                >
                  <div className="space-y-4 border border-border bg-card p-4">
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <label className="space-y-1">
                        <span className={LABEL}>{t("cab.stocks.date")}</span>
                        <input
                          type="date"
                          className={`${FIELD} num w-full`}
                          value={depAt}
                          max={aujourdhui}
                          onChange={(e) => e.target.value && setDepAt(e.target.value)}
                        />
                      </label>
                      <label className="space-y-1">
                        <span className={LABEL}>{t("cab.stocks.vnr")}</span>
                        <input
                          inputMode="decimal"
                          className={`${FIELD} num w-full`}
                          value={valeurNette}
                          onChange={(e) => setValeurNette(e.target.value)}
                        />
                        {refusDuChamp(refusDeLaValeurNette)}
                      </label>
                      <label className="space-y-1 lg:col-span-2">
                        <span className={LABEL}>{t("cab.stocks.note")}</span>
                        <input
                          className={`${FIELD} w-full`}
                          value={depNote}
                          onChange={(e) => setDepNote(e.target.value)}
                        />
                      </label>
                    </div>
                    <ul className="grid gap-x-6 gap-y-2 text-[12.5px] sm:grid-cols-2">
                      <li className="flex items-baseline justify-between gap-3 border-t border-border pt-2 text-text-2">
                        <span>{t("cab.stocks.cost")}</span>
                        <span className="num">
                          {coutAuJour !== null ? montant(coutAuJour, locale) : "—"}
                        </span>
                      </li>
                      <li className="flex items-baseline justify-between gap-3 border-t border-border pt-2 text-text-2">
                        <span>{t("cab.stocks.cumul")}</span>
                        <span className="num">
                          {cumulDepreciation !== null ? montant(cumulDepreciation, locale) : "—"}
                        </span>
                      </li>
                      <li
                        className={cn(
                          "flex items-baseline justify-between gap-3 border-t border-border pt-2 font-semibold",
                          depreciation ? signe(depreciation.mouvement) : "",
                        )}
                      >
                        <span>{t("cab.stocks.movement")}</span>
                        <span className="num">
                          {depreciation ? montantSigne(depreciation.mouvement, locale) : "—"}
                        </span>
                      </li>
                      <li className="flex items-baseline justify-between gap-3 border-t border-border pt-2 font-semibold">
                        <span>{t("cab.stocks.cumulafter")}</span>
                        <span className="num">
                          {depreciation ? montant(depreciation.cumul_apres, locale) : "—"}
                        </span>
                      </li>
                    </ul>
                    <p className="text-[12px] text-muted-foreground">
                      {t("cab.stocks.dep.fiscal")}
                    </p>
                    <ActionButton
                      variant="ink"
                      disabled={!depreciationConstatable || constaterDepreciation.isPending}
                      onClick={() => constaterDepreciation.mutate()}
                    >
                      {depreciation && Number(depreciation.mouvement) < 0
                        ? t("cab.stocks.reprise")
                        : t("cab.stocks.constater")}
                    </ActionButton>
                  </div>

                  {depreciationRows.length > 0 ? (
                    <InkTable
                      caption={t("cab.stocks.depreciation")}
                      head={[
                        t("cab.stocks.date"),
                        t("cab.stocks.cost"),
                        t("cab.stocks.vnr"),
                        t("cab.stocks.movement"),
                        t("cab.stocks.cumul"),
                        t("cab.stocks.note"),
                      ]}
                      empile
                    >
                      {depreciationRows.map((d) => (
                        <InkTableRow key={d.id}>
                          <InkCell numeric>{dateLisible(d.at)}</InkCell>
                          <InkCell numeric label={t("cab.stocks.cost")}>
                            {montant(d.valeurStock, locale)}
                          </InkCell>
                          <InkCell numeric label={t("cab.stocks.vnr")}>
                            {montant(d.valeurNette, locale)}
                          </InkCell>
                          <InkCell
                            numeric
                            label={t("cab.stocks.movement")}
                            className={signe(d.mouvement)}
                          >
                            {montantSigne(d.mouvement, locale)}
                          </InkCell>
                          <InkCell numeric label={t("cab.stocks.cumul")}>
                            {montant(d.cumul, locale)}
                          </InkCell>
                          <InkCell label={t("cab.stocks.note")}>{d.note ?? "—"}</InkCell>
                        </InkTableRow>
                      ))}
                    </InkTable>
                  ) : null}
                </SectionRepliable>

                {/* ---- les écritures produites */}
                {ecritureIds.length > 0 ? (
                  <SectionRepliable
                    titre={t("cab.stocks.ecritures")}
                    ouvert={ecrituresOuvert}
                    onBascule={() => setEcrituresOuvert((o) => !o)}
                    resume={t("cab.stocks.ecritures.count", { count: ecritureIds.length })}
                  >
                    {ecritures.isPending ? (
                      <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
                    ) : (
                      (ecritures.data ?? []).map((e) => (
                        <div key={e.id} className="space-y-2 border border-border bg-card p-3">
                          <p className="text-[12px]">
                            <span className="num">{dateLisible(e.dateEcriture)}</span>
                            <span className="num ms-2 bg-foreground px-1 text-[9px] text-background">
                              {e.journal}
                            </span>
                            <span className="ms-2">{e.libelle}</span>
                          </p>
                          <InkTable
                            caption={e.libelle}
                            head={[
                              t("cab.stocks.account"),
                              t("cab.stocks.designation"),
                              t("cab.stocks.debit"),
                              t("cab.stocks.credit"),
                            ]}
                            empile
                          >
                            {e.lines.map((l) => (
                              <InkTableRow key={`${e.id}-${l.ordinal}`}>
                                <InkCell numeric>{l.accountCode}</InkCell>
                                <InkCell label={t("cab.stocks.designation")}>{l.libelle}</InkCell>
                                <InkCell numeric label={t("cab.stocks.debit")}>
                                  {montant(l.debit, locale)}
                                </InkCell>
                                <InkCell numeric label={t("cab.stocks.credit")}>
                                  {montant(l.credit, locale)}
                                </InkCell>
                              </InkTableRow>
                            ))}
                          </InkTable>
                        </div>
                      ))
                    )}
                  </SectionRepliable>
                ) : null}
              </div>
            </FenetreDuGeste>
          ) : null}
        </>
      )}
    </div>
  );
}
