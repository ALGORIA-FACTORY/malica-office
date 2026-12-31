/**
 * Rapprochement bancaire — l'écran du cabinet (maquette du 28 décembre 2026).
 *
 * Le relevé d'un mois, en trois groupes : ce que Malica a trouvé et que la comptabilité valide, ce
 * qu'elle ne sait pas et qui attend une réponse, ce qui est terminé. Une ligne s'ouvre dans sa
 * fenêtre (`FenetreDUneLigne`), où tout se change.
 *
 * L'appariement est déterministe et vient du Socle, dans les tolérances du pack ; les écritures
 * viennent du serveur. Aucun chiffre n'est produit ici : les totaux affichés sont l'addition
 * exacte de montants déjà rendus. Chaque geste est consigné (R7).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useMemo, useState } from "react";

import { useMalicaPanel } from "@/components/malica/cabinet-context";
import { EnteteDesLivres } from "@/components/malica/entete-des-livres";
import { FenetreDUneLigne, type ContexteDuReleve } from "@/components/malica/fenetre-d-une-ligne";
import { FenetreDuGeste } from "@/components/malica/fenetre-du-geste";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { MalicaNote } from "@/components/malica/office-ui";
import { RelevesLusDuDossier } from "@/components/malica/releves-lus-du-dossier";
import {
  EtatDuLivre,
  TableauDuLivre,
  TuilesDuLivre,
  type GroupeDuLivre,
} from "@/components/malica/page-de-livre";
import { useDossierDesLivres } from "@/hooks/use-dossier-des-livres";
import { useMoisDuCabinet } from "@/hooks/use-mois-du-cabinet";
import { monthBounds } from "@/hooks/use-tva";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { jourEtMois, montant, sansSigne } from "@/lib/lisible";
import { ecrituresALaMain, pairesProposees } from "@/lib/paires-proposees";
import { ceQueLaLigneRegle } from "@/lib/reglements-de-la-ligne";
import { choixParCode, lignesARapprocher, type LigneARapprocher } from "@/lib/releve-a-rapprocher";
import { lignesReglees, validerLaReponse } from "@/lib/valider-une-ligne";
import { office } from "@/verticals/malica-office/composition";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import { sensDeLaLigne } from "@malica/socle/engines/banque/ecriture-de-ligne";
import { facturesDuCompte } from "@malica/socle/engines/banque/reglement-de-ligne";
import { operationsDejaAuCompte } from "@malica/socle/engines/banque/operations-du-releve";
import {
  lireLeReleveColle,
  type LigneCollee,
  type LigneRefusee,
} from "@malica/socle/engines/banque/releve-colle";
import { estNul, sommeDecimale } from "@malica/socle/somme-decimale";
import type { BankBookLine } from "@malica/socle/ports/repositories";

import "@/styles-rapprochement.css";

export const Route = createFileRoute("/_authenticated/cabinet/rapprochement")({
  staticData: { titre: "cab.nav.banque" },
  head: () => ({
    meta: [
      {
        name: "description",
        content:
          "Lettrage des lignes bancaires avec les écritures, délettrage motivé et journal complet.",
      },
      { property: "og:title", content: "Rapprochement bancaire — Malica Office" },
      {
        property: "og:description",
        content:
          "Lettrage des lignes bancaires avec les écritures, délettrage motivé et journal complet.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  /*
   * La ligne qu'une revue de relevé demande à traiter : l'écran s'ouvre sur son compte, son mois et
   * sa fiche (maquette « Revue par chemise », 24 décembre 2026).
   */
  validateSearch: (s: Record<string, unknown>): { compte?: string; ligne?: string } => ({
    ...(typeof s["compte"] === "string" && s["compte"] ? { compte: s["compte"] } : {}),
    ...(typeof s["ligne"] === "string" && s["ligne"] ? { ligne: s["ligne"] } : {}),
  }),
  component: CabinetRapprochement,
});

/** Ce qu'un import a fait : comptes, lignes rendues à la personne, lignes déjà là autrement. */
interface BilanDeLImport {
  added: number;
  skipped: number;
  refusees: readonly LigneRefusee[];
  autrement: readonly LigneCollee[];
}

/** Le libellé d'une écriture : un lien vers sa pièce, quand elle en a une. */
function EcritureRef({ book }: { book: BankBookLine }) {
  const { t } = useI18n();
  const libelle = <span dir="auto">{book.label || "—"}</span>;
  return book.pieceId ? (
    <Link
      to="/cabinet/piece/$pieceId"
      params={{ pieceId: book.pieceId }}
      className="underline decoration-dotted underline-offset-4"
      title={t("cab.banque.openpiece")}
    >
      {libelle}
    </Link>
  ) : (
    libelle
  );
}

/** Ce que l'import a fait, et ce qui revient à la personne. */
function Bilan({ bilan }: { bilan: BilanDeLImport }) {
  const { t } = useI18n();
  const { added, skipped, refusees, autrement } = bilan;
  return (
    <>
      {added + skipped > 0 ? (
        <p role="status" className="cb-fen-note num">
          {t("cab.banque.imported", { added, skipped })}
        </p>
      ) : null}
      {autrement.length > 0 ? (
        <div role="status" className="cb-fen-note">
          <p>{t("cab.banque.import.autrement")}</p>
          <ul>
            {autrement.map((l, i) => (
              <li key={i} dir="auto">
                {[l.at, l.label, l.montant].join(" · ")}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {refusees.length > 0 ? (
        <div role="alert" className="cb-fen-alerte">
          <p>{t("cab.banque.import.refusees", { count: refusees.length })}</p>
          <ul>
            {refusees.map((l, i) => (
              <li key={i}>
                <bdi>{l.texte}</bdi> : {t(`cab.banque.import.refus.${l.motif}`)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
}

/** Le compte comptable du compte bancaire ouvert, et de quoi le corriger. */
function CompteComptable({
  code,
  saisie,
  onSaisie,
  enCours,
  onCorriger,
}: {
  code: string;
  /** `null` : le numéro se lit, il ne se corrige pas. */
  saisie: string | null;
  onSaisie: (code: string | null) => void;
  enCours: boolean;
  onCorriger: () => void;
}) {
  const { t } = useI18n();
  const bouton = (texte: string, onClick: () => void, inactif = false) => (
    <button
      type="button"
      className="cb-bouton"
      data-petit=""
      disabled={enCours || inactif}
      onClick={onClick}
    >
      {texte}
    </button>
  );
  if (saisie === null)
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="cb-fen-note">
          {t("cab.banque.newaccount.code")} <bdi className="num">{code}</bdi>
        </span>
        {bouton(t("cab.banque.compte.corriger"), () => onSaisie(code))}
      </div>
    );
  return (
    <div className="flex flex-col gap-2">
      <label className="cb-champ-bloc">
        {t("cab.banque.newaccount.code")}
        <input
          type="text"
          inputMode="numeric"
          autoComplete="off"
          className="num"
          value={saisie}
          onChange={(e) => onSaisie(e.target.value)}
        />
      </label>
      <div className="flex justify-end gap-2">
        {bouton(t("common.cancel"), () => onSaisie(null))}
        {bouton(
          t("cab.banque.compte.corriger"),
          onCorriger,
          !saisie.trim() || saisie.trim() === code,
        )}
      </div>
    </div>
  );
}

const OU = "routes/_authenticated/cabinet.rapprochement";

/** La valeur du choix « ouvrir un compte », dans la liste des comptes de l'import. */
const NOUVEAU = "__nouveau";

function CabinetRapprochement() {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const demande = Route.useSearch();
  const [compteId, setCompteId] = useState<string | null>(demande.compte ?? null);
  // Le mois du cabinet, à son fuseau, tant que le comptable n'en choisit pas un autre.
  const moisDuCabinet = useMoisDuCabinet();
  const [periodeChoisie, setPeriod] = useState<string | null>(null);
  const [csv, setCsv] = useState("");
  // Ce qui est ouvert : l'import, la validation groupée, ou la fenêtre d'une ligne du relevé.
  const [volet, setVolet] = useState<"import" | "valider" | { ligneId: string } | null>(
    demande.ligne ? { ligneId: demande.ligne } : null,
  );
  const [importInfo, setImportInfo] = useState<BilanDeLImport | null>(null);
  /** D'où vient le relevé à importer : un relevé que Malica a lu, ou le fichier de la banque. */
  const [source, setSource] = useState<"lus" | "fichier">("lus");
  const [error, setError] = useState<string | null>(null);
  /** Les lignes que le dernier geste a changées : elles s'éclairent un instant. */
  const [neuves, setNeuves] = useState<readonly string[]>([]);

  const enClair = (e: unknown) => texteDeLErreur(e, OU, t("common.error"));

  // Le dossier est celui de l'en-tête des livres : le même d'un onglet à l'autre.
  const { clients: rows, chargement: clientsEnCours, dossier } = useDossierDesLivres();
  const client = rows.find((c) => c.tenantId === dossier?.id) ?? null;
  // Mandat terminé : l'archive se relit, rien ne s'y ajoute (la base refuse aussi).
  const lectureSeule = client !== null && client.engagementStatus !== "actif";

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
  const motifs = useQuery({
    // Les motifs d'un délettrage, pas ceux d'un retour de pièce.
    queryKey: ["motifs", locale, "delettrage"],
    queryFn: () => office().supervision.motifs(locale, "delettrage"),
  });
  // Le journal et l'audit nomment aussi les délettrages d'avant le
  // 5 novembre 2026, faits avec un motif de retour : leurs libellés restent
  // lisibles, même si ces motifs ne se proposent plus (revue de #254).
  const motifsPourIgnorer = useQuery({
    queryKey: ["motifs", locale, "ligne_ignoree"],
    queryFn: () => office().supervision.motifs(locale, "ligne_ignoree"),
  });
  const motifsDeRetour = useQuery({
    queryKey: ["motifs", locale, "retour"],
    queryFn: () => office().supervision.motifs(locale, "retour"),
  });
  const comptes = useQuery({
    queryKey: ["banque-comptes", client?.tenantId],
    queryFn: () => office().banque.listAccounts(client!.tenantId),
    enabled: !!client,
  });
  const familles = useQuery({
    queryKey: ["familles-bancaires", locale],
    queryFn: () => office().banque.familles(locale),
    staleTime: Infinity,
  });
  const compteRows = comptes.data ?? [];
  const compte = compteRows.find((c) => c.id === compteId) ?? compteRows[0] ?? null;

  /*
   * ============================================ OUVRIR UN COMPTE BANCAIRE
   *
   * `banque.createAccount` existait dans le contrat ET dans l'API, avec sa
   * requête d'insertion — et AUCUN écran ne l'appelait. Le rapprochement était
   * donc inutilisable pour un dossier neuf : il affichait « aucun compte » et
   * n'offrait aucun moyen d'en ouvrir un. Un audit des méthodes jamais
   * atteintes l'a montré ; rien dans le code ne le disait.
   */
  const [ouvrirCompte, setOuvrirCompte] = useState(false);
  const [nouveauLabel, setNouveauLabel] = useState("");
  const [nouveauCode, setNouveauCode] = useState("");
  const [nouveauIban, setNouveauIban] = useState("");

  const creerCompte = useMutation({
    mutationFn: () =>
      office().banque.createAccount({
        tenantId: client!.tenantId,
        // L'entité est facultative : un dossier n'en a pas toujours plusieurs.
        entityId: null,
        label: nouveauLabel.trim(),
        iban: nouveauIban.trim() || null,
        devise: client!.currency,
        accountCode: nouveauCode.trim(),
      }),
    onSuccess: async (id) => {
      setError(null);
      setOuvrirCompte(false);
      setNouveauLabel("");
      setNouveauCode("");
      setNouveauIban("");
      await qc.invalidateQueries({ queryKey: ["banque-comptes", client?.tenantId] });
      setCompteId(id);
    },
    onError: (e: unknown) => setError(enClair(e)),
  });

  /** Le compte comptable qu'on corrige, tant que rien n'a été passé depuis ce compte bancaire. */
  const [codeCorrige, setCodeCorrige] = useState<string | null>(null);
  const corrigerLeCompte = useMutation({
    mutationFn: () =>
      office().banque.corrigerLeCompte({ compteId: compte!.id, accountCode: codeCorrige!.trim() }),
    onSuccess: async () => {
      setError(null);
      setCodeCorrige(null);
      await qc.invalidateQueries({ queryKey: ["banque-comptes", client?.tenantId] });
    },
    onError: (e: unknown) => setError(enClair(e)),
  });

  const compteValide = nouveauLabel.trim().length > 0 && nouveauCode.trim().length > 0;

  const lignes = useQuery({
    queryKey: ["banque-lignes", client?.tenantId, compte?.id],
    queryFn: () => office().banque.lines(client!.tenantId, compte!.id),
    enabled: !!client && !!compte,
  });

  // Sans choix, l'écran s'ouvre sur le plus ancien mois qui a des lignes de
  // relevé ouvertes : il s'ouvrait sur le mois du cabinet, vide, alors que
  // trois lignes d'octobre attendaient (recette du 5 novembre 2026). Rien
  // d'ouvert : le dernier mois du relevé, terminé, plutôt qu'un mois du cabinet sans aucune ligne.
  const premierMoisOuvert = useMemo(
    () =>
      (lignes.data ?? [])
        .filter((l) => l.status === "ouverte")
        .map((l) => l.at.slice(0, 7))
        .sort()[0] ?? null,
    [lignes.data],
  );
  const dernierMoisDuReleve = useMemo(
    () =>
      (lignes.data ?? [])
        .map((l) => l.at.slice(0, 7))
        .sort()
        .at(-1) ?? null,
    [lignes.data],
  );
  /** Des lignes, et plus une seule ouverte, tous mois confondus. */
  const toutEstTraite = dernierMoisDuReleve !== null && premierMoisOuvert === null;
  const moisDeLaLigneDemandee =
    (lignes.data ?? []).find((l) => l.id === demande.ligne)?.at.slice(0, 7) ?? null;
  // Le mois ouvert le reste tant qu'il a des lignes : la dernière validée ne l'emporte pas.
  const [moisTenu, setMoisTenu] = useState<{ compteId: string; mois: string } | null>(null);
  const aDesLignes = (mois: string) => (lignes.data ?? []).some((l) => l.at.startsWith(mois));
  const tenu = moisTenu && moisTenu.compteId === compte?.id ? moisTenu.mois : null;
  const period =
    periodeChoisie ??
    (tenu && aDesLignes(tenu) ? tenu : null) ??
    moisDeLaLigneDemandee ??
    premierMoisOuvert ??
    dernierMoisDuReleve ??
    moisDuCabinet;
  if (compte && period !== tenu && aDesLignes(period))
    setMoisTenu({ compteId: compte.id, mois: period });
  const bornes = monthBounds(period);
  // Toutes les écritures sans ligne de relevé, quelle que soit leur date : un loyer inscrit il y a un
  // mois doit se voir avant d'être inscrit une seconde fois.
  const bookLines = useQuery({
    queryKey: ["banque-book", client?.tenantId, compte?.accountCode],
    queryFn: () =>
      office().banque.bookLines({
        tenantId: client!.tenantId,
        accountCode: compte!.accountCode,
        from: null,
        to: null,
        aLettrer: true,
      }),
    enabled: !!client && !!compte,
  });
  /*
   * Les factures inscrites dont le règlement reste à inscrire : ce qu'une
   * ligne sans vis-à-vis peut éteindre (recette du 11 novembre 2026).
   */
  const facturesOuvertes = useQuery({
    queryKey: ["banque-factures-ouvertes", client?.tenantId],
    queryFn: () => office().banque.facturesOuvertes(client!.tenantId),
    enabled: !!client,
  });

  const etat = useQuery({
    queryKey: ["banque-etat", client?.tenantId],
    queryFn: () => office().banque.etat(client!.tenantId),
    enabled: !!client,
  });
  const journal = useQuery({
    queryKey: ["banque-journal", client?.tenantId],
    queryFn: () => office().banque.lettrages(client!.tenantId),
    enabled: !!client,
  });

  /** L'appariement est déterministe : le Socle décide, l'écran ne fait que montrer. */
  const result = useMemo(() => {
    if (!params.data || !client || !compte || !lignes.data || !bookLines.data) return null;
    return pairesProposees(
      lignes.data,
      bookLines.data,
      compte.devise || client.currency,
      params.data,
    );
  }, [params.data, client, compte, lignes.data, bookLines.data]);

  /** Ce que chaque ligne ouverte du mois peut recevoir comme écriture. */
  const propositions = useQuery({
    queryKey: ["banque-propositions", compte?.id, period],
    queryFn: () => office().banque.propositions({ compteId: compte!.id, ...bornes }),
    enabled: !!compte,
  });
  const inscrites = useQuery({
    queryKey: ["banque-inscrites", compte?.id],
    queryFn: () => office().banque.inscrites(compte!.id),
    enabled: !!compte,
  });

  const refresh = () => {
    // Un geste change le relevé, le livre, les factures et ce que les autres lignes attendent.
    void qc.invalidateQueries({
      predicate: ({ queryKey: [cle] }) => typeof cle === "string" && cle.startsWith("banque-"),
    });
  };

  /** Un geste sur une ligne : fait, sa fenêtre se ferme et le relevé montre ce qui a changé. */
  const faire = useMutation({
    mutationFn: ({ geste }: { ligneIds: readonly string[]; geste: () => Promise<unknown> }) =>
      geste(),
    onSuccess: (_r, { ligneIds }) => {
      setError(null);
      setNeuves(ligneIds);
      setVolet(null);
      refresh();
    },
    onError: (e: unknown) => setError(enClair(e)),
  });

  /** Valider ce que Malica a trouvé, une ligne après l'autre : un refus n'arrête pas les autres. */
  const toutValider = useMutation({
    mutationFn: async (vues: readonly LigneARapprocher[]) => {
      const faites: string[] = [];
      const refus: unknown[] = [];
      for (const vue of vues) {
        try {
          await validerLaReponse(vue);
          faites.push(...lignesReglees(vue));
        } catch (e) {
          refus.push(e);
        }
      }
      return { faites, refus };
    },
    onSuccess: ({ faites, refus }) => {
      setNeuves(faites);
      if (refus.length === 0) setVolet(null);
      setError(
        refus.length === 0
          ? null
          : t("cab.banque.valider.refusees", { count: refus.length, motif: enClair(refus[0]) }),
      );
      refresh();
    },
  });

  const importer = useMutation({
    mutationFn: async (): Promise<BilanDeLImport> => {
      const { lignes: lues, refusees } = lireLeReleveColle(csv, decimales!);
      if (!client || !compte || lues.length === 0)
        return { added: 0, skipped: 0, refusees, autrement: [] };
      // Le serveur écarte ce qui est déjà au compte ; ce qui y est sous un autre libellé se dit.
      const deja = operationsDejaAuCompte(lues, lignes.data ?? []);
      const added = await office().banque.importLines({
        tenantId: client.tenantId,
        compteId: compte.id,
        batchId: crypto.randomUUID(),
        lines: lues,
      });
      return {
        added,
        skipped: lues.length - added,
        refusees,
        autrement: lues.filter((l, i) => deja[i] && deja[i].label !== l.label),
      };
    },
    onSuccess: (r) => {
      setError(null);
      // Une ligne qui n'a pas été lue reste à l'écran, telle que la personne l'a collée.
      setCsv(r.refusees.map((l) => l.texte).join("\n"));
      setImportInfo(r);
      if (r.added > 0) refresh();
    },
    onError: (e: unknown) => setError(enClair(e)),
  });

  useMalicaPanel(<MalicaNote>{t("cab.banque.voice")}</MalicaNote>, [locale]);

  /* ---- ce que l'écran lit */
  const lignesRows = lignes.data ?? [];
  const bookRows = bookLines.data ?? [];
  const bookById = useMemo(
    () => new Map((bookLines.data ?? []).map((b) => [b.id, b])),
    [bookLines.data],
  );
  const lignesParId = useMemo(
    () => new Map((lignes.data ?? []).map((l) => [l.id, l])),
    [lignes.data],
  );
  const motifParId = new Map(
    [...(motifsDeRetour.data ?? []), ...(motifsPourIgnorer.data ?? []), ...(motifs.data ?? [])].map(
      (m) => [m.id, m],
    ),
  );
  const motifsDesLignes = useMemo(
    () => choixParCode(familles.data ?? [], "motif"),
    [familles.data],
  );
  const operations = useMemo(() => choixParCode(familles.data ?? [], "operation"), [familles.data]);
  const devise = compte?.devise || client?.currency || "";
  const decimales = params.data?.moneyDecimals;
  // Sans pack, la lecture des paramètres n'est jamais lancée : elle resterait
  // « en attente » pour toujours, et l'écran avec elle. On n'attend donc les
  // paramètres que lorsqu'un pack existe.
  const chargement =
    !!compte &&
    (lignes.isPending ||
      bookLines.isPending ||
      propositions.isPending ||
      facturesOuvertes.isPending ||
      familles.isPending ||
      pack.isPending ||
      (!!pack.data && params.isPending));
  // Une lecture tombée laisserait croire que Malica n'a rien trouvé : on le dit.
  const lectures = [
    comptes,
    lignes,
    bookLines,
    propositions,
    facturesOuvertes,
    familles,
    etat,
    inscrites,
    pack,
    params,
  ];
  /**
   * Malica ne propose que ce qu'elle a pu comparer à tout : sans le journal, les factures ou les
   * réglages, une opération déjà inscrite passerait pour nouvelle.
   */
  const toutEstLu = [
    lignes,
    bookLines,
    propositions,
    facturesOuvertes,
    familles,
    pack,
    params,
  ].every((q) => q.isSuccess);

  /* ---- le relevé de la période, du plus récent au plus ancien, comme la maquette */
  const releve = useMemo(
    () =>
      (lignes.data ?? [])
        .filter((l) => l.at.startsWith(period))
        .sort((x, y) => (x.at < y.at ? 1 : x.at > y.at ? -1 : 0)),
    [lignes.data, period],
  );
  // Les mois qu'on peut ouvrir : ceux du relevé, le mois du cabinet et le mois ouvert.
  const moisDuReleve = [
    ...new Set([period, moisDuCabinet, ...lignesRows.map((l) => l.at.slice(0, 7))]),
  ].sort((x, y) => (x < y ? 1 : x > y ? -1 : 0));
  const factures = useMemo(
    () => facturesDuCompte(facturesOuvertes.data ?? [], devise, client?.currency ?? devise),
    [facturesOuvertes.data, devise, client?.currency],
  );
  const vues = useMemo(
    () =>
      lignesARapprocher({
        lignes: releve,
        paires: toutEstLu ? (result?.paires ?? []) : [],
        ambigues: toutEstLu ? (result?.ambigues ?? []) : [],
        auJournal:
          toutEstLu && params.data
            ? ecrituresALaMain(releve, bookLines.data ?? [], devise, params.data)
            : new Map(),
        factures,
        propositions: toutEstLu ? (propositions.data ?? []) : [],
        motifs: motifsDesLignes,
        devise,
        decimales: decimales ?? 0,
      }),
    [
      releve,
      toutEstLu,
      result,
      bookLines.data,
      params.data,
      factures,
      propositions.data,
      motifsDesLignes,
      devise,
      decimales,
    ],
  );
  /** Ce qui est ignoré se compte à part de ce qui est rapproché. */
  const du = (groupe: LigneARapprocher["groupe"] | "ignoree") =>
    vues.filter((v) => (v.ligne.status === "ignoree" ? "ignoree" : v.groupe) === groupe);
  const trouvees = du("trouvee");
  const aValider = trouvees.filter((v) => v.porteuse === null);
  const ouvertes = releve.filter((l) => l.status === "ouverte");
  const rapprochees = releve.filter((l) => l.status === "rapprochee").length;
  /** Ce qui reste à expliquer : les sorties et les entrées s'ajoutent, elles ne se compensent pas. */
  const reste =
    decimales === undefined
      ? null
      : sommeDecimale(
          ouvertes.map((l) => sansSigne(l.montant)),
          decimales,
        );
  /** Les écritures du mois que le relevé n'explique pas. */
  const sansLigne = bookRows.filter(
    (b) =>
      toutEstLu &&
      !b.lettree &&
      b.at.startsWith(period) &&
      !result?.paires.some((p) => p.book_id === b.id),
  );
  const inscriteDe = new Map(
    (inscrites.data ?? []).filter((e) => e.vivante).map((e) => [e.ligneId, e]),
  );

  const vueOuverte =
    volet && typeof volet === "object"
      ? (vues.find((v) => v.ligne.id === volet.ligneId) ?? null)
      : null;
  const contexte: ContexteDuReleve | null =
    client && compte && decimales !== undefined
      ? {
          tenantId: client.tenantId,
          jurisdiction: client.jurisdiction,
          compte,
          devise,
          decimales,
          packVersionId: pack.data?.id ?? null,
          familles: familles.data ?? [],
          motifs: motifsDesLignes,
          operations,
          factures,
          lignes: lignesParId,
          ecritures: bookById,
        }
      : null;

  const nomDuMois = (mois: string) =>
    new Intl.DateTimeFormat(langueDesNombres(locale), {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${mois}-01T00:00:00Z`));

  const champ = "cb-champ-bloc";
  const erreurVisible = error ? (
    <p role="alert" className="cb-fen-alerte">
      {error}
    </p>
  ) : null;
  const fermer = () => {
    setVolet(null);
    setError(null);
  };
  /** Une ligne qui attend une réponse ne s'ouvre que lorsque tout est lu ; une ligne finie se relit. */
  const sOuvre = ({ groupe }: LigneARapprocher) =>
    (toutEstLu && !lectureSeule) || groupe === "terminee";
  /** La TVA d'une commission s'ouvre sur la commission : les deux se valident ensemble. */
  const ouvrir = ({ ligne, porteuse }: LigneARapprocher) => {
    setError(null);
    setVolet({ ligneId: porteuse ?? ligne.id });
  };

  /** Ce que Malica dit d'une ligne, en quelques mots ; le libellé de la banque se lit dessous. */
  const ditDe = (vue: LigneARapprocher): string => {
    const { ligne, reponse, doute, porteuse } = vue;
    if (porteuse) return t("cab.banque.tva_de");
    if (doute === "ecart" && reponse?.type === "livre")
      return t("cab.banque.pourquoi.ecart", {
        montant: montant(sansSigne(reponse.paire.ecart_montant), locale),
      });
    if (doute === "ambigue" || doute === "au_journal") return t(`cab.banque.pourquoi.${doute}`);
    if (reponse?.type === "livre")
      return t("cab.banque.deja", { libelle: bookById.get(reponse.paire.book_id)?.label ?? "" });
    if (reponse?.type === "facture") return ceQueLaLigneRegle(reponse.facture, locale, t);
    const code =
      reponse?.type === "ecriture"
        ? reponse.ecriture.nature?.code
        : inscriteDe.get(ligne.id)?.nature;
    const motif = code ? motifsDesLignes.get(code) : undefined;
    if (motif) return `${motif.famille.libelle} › ${motif.libelle}`;
    return vue.groupe === "question"
      ? t(`cab.banque.pourquoi.${sensDeLaLigne(ligne.montant)}`)
      : "";
  };
  const gesteDe = (vue: LigneARapprocher) => {
    if (vue.groupe === "terminee")
      return (
        <EtatDuLivre ton={vue.ligne.status === "rapprochee" ? "ok" : "az"}>
          {t(`cab.banque.status.${vue.ligne.status}`)}
        </EtatDuLivre>
      );
    if (vue.porteuse || lectureSeule) return null;
    const question = vue.groupe === "question";
    const nom = t(question ? "cab.banque.repondre" : "cab.banque.valider");
    return (
      <button
        type="button"
        className="cb-bouton"
        data-petit=""
        aria-label={`${nom} : ${vue.ligne.label}`}
        disabled={faire.isPending || !toutEstLu}
        onClick={() =>
          question
            ? ouvrir(vue)
            : faire.mutate({
                ligneIds: lignesReglees(vue),
                geste: () => validerLaReponse(vue),
              })
        }
      >
        {nom}
      </button>
    );
  };
  const montants = (valeur: string) => {
    const sort = sensDeLaLigne(valeur) === "debit";
    const lu = montant(sansSigne(valeur), locale);
    return [sort ? lu : "", sort ? "" : lu];
  };
  const jour = (at: string) => (
    <span key="d" className="num">
      {jourEtMois(at, locale)}
    </span>
  );
  const groupes: GroupeDuLivre[] = [
    ...(
      [
        ["trouvee", "cab.banque.groupe.trouvees"],
        ["question", "cab.banque.groupe.questions"],
        ["terminee", "cab.banque.groupe.terminees"],
        ["ignoree", "cab.banque.groupe.ignorees"],
      ] as const
    ).map(([groupe, titre]): GroupeDuLivre => ({
      cle: groupe,
      titre: t(titre),
      ...(groupe === "trouvee" && !lectureSeule
        ? {
            geste: (
              <button
                type="button"
                className="cb-bouton"
                data-plein=""
                disabled={!toutEstLu}
                onClick={() => {
                  setError(null);
                  setVolet("valider");
                }}
              >
                {t("cab.banque.tout_valider")}
              </button>
            ),
          }
        : {}),
      lignes: du(groupe).map((vue) => {
        const dit = ditDe(vue);
        return {
          cle: vue.ligne.id,
          ...(sOuvre(vue) ? { onOuvrir: () => ouvrir(vue) } : {}),
          neuve: neuves.includes(vue.ligne.id),
          cellules: [
            jour(vue.ligne.at),
            <span key="l" className="cb-livre-dit">
              <span dir="auto">{dit || vue.ligne.label}</span>
              {dit ? (
                <small>
                  <bdi>{vue.ligne.label}</bdi>
                </small>
              ) : null}
              {vue.reponse?.type === "ecriture" && vue.reponse.ecriture.appris ? (
                <span className="cb-etiq" data-ton="ok">
                  {t("cab.banque.appris")}
                </span>
              ) : null}
            </span>,
            ...montants(vue.ligne.montant),
            gesteDe(vue),
          ],
        };
      }),
    })),
    {
      cle: "sans-ligne",
      titre: t("cab.banque.orphansbook"),
      lignes: sansLigne.map((b) => ({
        cle: b.id,
        cellules: [jour(b.at), <EcritureRef key="l" book={b} />, ...montants(b.montant), null],
      })),
    },
  ].filter((g) => g.lignes.length > 0);

  return (
    <div className="cb-page">
      <EnteteDesLivres
        comptes={{ "/cabinet/rapprochement": ouvertes.length }}
        gestes={
          <>
            {compte ? (
              <Link
                to="/cabinet/etat-de-rapprochement"
                search={{ compte: compte.id }}
                className="cb-bouton"
              >
                {t("cab.etat.titre")}
              </Link>
            ) : null}
            {lectureSeule ? (
              <span className="cb-surtitre">{t("cab.archive.badge")}</span>
            ) : (
              <button
                type="button"
                className="cb-bouton"
                data-plein=""
                disabled={!client}
                onClick={() => {
                  setSource("lus");
                  setVolet("import");
                }}
              >
                <Plus className="h-4 w-4" aria-hidden />
                {t("cab.banque.import")}
              </button>
            )}
          </>
        }
      />

      {/* Sans pack, aucune tolérance ne se lit : le lettrage attend, et on le dit. */}
      {pack.isSuccess && pack.data === null ? (
        <p role="alert" className="cb-fen-alerte">
          {t("cab.banque.sansPack")}
        </p>
      ) : null}

      <TuilesDuLivre
        tuiles={[
          {
            cle: "lignes",
            intitule:
              compteRows.length > 1 ? (
                <label className="cb-tuile-choix">
                  {t("cab.banque.lines")}
                  <span className="sr-only">{t("cab.banque.account")}</span>
                  <select value={compte?.id ?? ""} onChange={(e) => setCompteId(e.target.value)}>
                    {compteRows.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                t("cab.banque.lines")
              ),
            valeur: compte && lignes.isSuccess ? releve.length : "—",
          },
          {
            cle: "rapprochees",
            intitule: t("cab.banque.kpi.rapprochees"),
            valeur: compte && lignes.isSuccess ? rapprochees : "—",
            ton: rapprochees > 0 ? "ok" : undefined,
          },
          {
            cle: "atraiter",
            intitule: t("cab.banque.a_traiter"),
            valeur: compte && lignes.isSuccess ? ouvertes.length : "—",
            ton: ouvertes.length > 0 ? "am" : undefined,
          },
          {
            cle: "reste",
            intitule: (
              <label className="cb-tuile-choix">
                {t("cab.banque.reste")}
                <span className="sr-only">{t("pme.tva.period")}</span>
                <select value={period} onChange={(e) => setPeriod(e.target.value)}>
                  {moisDuReleve.map((m) => (
                    <option key={m} value={m}>
                      {nomDuMois(m)}
                    </option>
                  ))}
                </select>
              </label>
            ),
            valeur: compte && lignes.isSuccess && reste !== null ? montant(reste, locale) : "—",
            ton: compte && reste !== null && !estNul(reste, decimales) ? "am" : undefined,
          },
        ]}
      />

      <LectureEnEchec lectures={lectures} ou={OU} />
      {toutEstTraite ? (
        <p role="status" className="cb-note" data-ton="ok">
          {t("cab.banque.toutTraite")}
        </p>
      ) : null}
      {error && volet === null ? erreurVisible : null}

      {clientsEnCours || (!!client && comptes.isPending) || chargement ? (
        <p role="status" className="text-[13px] text-muted-foreground">
          {t("common.loading")}
        </p>
      ) : !client ? (
        <p className="cb-vide">{t("cab.clients.empty")}</p>
      ) : comptes.isError || (lignes.isError && groupes.length === 0) ? null : !compte ? (
        <p className="cb-vide">{t("cab.banque.noaccount")}</p>
      ) : groupes.length === 0 ? (
        <p className="cb-vide">{t("cab.banque.nolines")}</p>
      ) : (
        <TableauDuLivre
          legende={t("cab.banque.lines")}
          colonnes={[
            { titre: t("cab.stocks.date"), largeur: "90px" },
            { titre: t("cab.banque.label"), largeur: "minmax(0,1.6fr)" },
            { titre: t("cab.jdj.col.debit"), largeur: "130px", fin: true, chiffres: true },
            { titre: t("cab.jdj.col.credit"), largeur: "130px", fin: true, chiffres: true },
            { titre: t("cab.banque.action"), largeur: "140px", fin: true },
          ]}
          groupes={groupes}
        />
      )}

      {/* ---- importer un relevé : le compte, puis le fichier */}
      {volet === "import" && client && !lectureSeule ? (
        <FenetreDuGeste
          large
          titre={t("cab.banque.import")}
          sousTitre={client.name}
          onFermer={fermer}
        >
          <div className="rl-source" role="group" aria-label={t("cab.banque.import")}>
            {(["lus", "fichier"] as const).map((s) => (
              <button
                key={s}
                type="button"
                className="cb-puce"
                aria-pressed={source === s}
                onClick={() => setSource(s)}
              >
                {t(s === "lus" ? "cab.banque.source.lus" : "cab.banque.source.fichier")}
              </button>
            ))}
          </div>
          {comptes.isError ? (
            <LectureEnEchec lectures={[comptes]} ou={OU} />
          ) : source === "lus" ? (
            <RelevesLusDuDossier
              tenantId={client.tenantId}
              devise={client.currency}
              comptes={compteRows.filter((c) => c.active)}
              onImporte={refresh}
              onFichier={() => setSource("fichier")}
            />
          ) : (
            <div className="flex flex-col gap-4">
              <p className="cb-fen-note">
                {t("cab.banque.csvhint")}. {t("cab.banque.csvhint.format")}
              </p>
              <label className={champ}>
                {t("cab.banque.account")}
                <select
                  value={compteRows.length === 0 || ouvrirCompte ? NOUVEAU : (compte?.id ?? "")}
                  onChange={(e) => {
                    if (e.target.value === NOUVEAU) return setOuvrirCompte(true);
                    setOuvrirCompte(false);
                    setCodeCorrige(null);
                    setCompteId(e.target.value);
                  }}
                >
                  {compteRows.map((c) => (
                    <option key={c.id} value={c.id}>
                      {[c.label, c.iban].filter(Boolean).join(" · ")}
                    </option>
                  ))}
                  <option value={NOUVEAU}>{t("cab.banque.newaccount")}</option>
                </select>
              </label>
              {compteRows.length === 0 || ouvrirCompte ? (
                <>
                  {[
                    {
                      key: "label",
                      libelle: t("cab.banque.newaccount.label"),
                      valeur: nouveauLabel,
                      poser: setNouveauLabel,
                    },
                    {
                      key: "code",
                      libelle: t("cab.banque.newaccount.code"),
                      valeur: nouveauCode,
                      poser: setNouveauCode,
                    },
                    {
                      key: "iban",
                      libelle: t("cab.banque.newaccount.iban"),
                      valeur: nouveauIban,
                      poser: setNouveauIban,
                    },
                  ].map((c) => (
                    <label key={c.key} htmlFor={`nouveau-compte-${c.key}`} className={champ}>
                      {c.libelle}
                      <input
                        id={`nouveau-compte-${c.key}`}
                        name={`nouveau-compte-${c.key}`}
                        type="text"
                        autoComplete="off"
                        value={c.valeur}
                        onChange={(e) => c.poser(e.target.value)}
                        inputMode={c.key === "code" ? "numeric" : undefined}
                        className={c.key === "label" ? undefined : "num"}
                      />
                    </label>
                  ))}
                  <div className="flex justify-end">
                    <button
                      type="button"
                      className="cb-bouton"
                      data-plein=""
                      onClick={() => creerCompte.mutate()}
                      disabled={!compteValide || creerCompte.isPending}
                    >
                      {t("cab.banque.newaccount.create")}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <CompteComptable
                    code={compte?.accountCode ?? ""}
                    saisie={codeCorrige}
                    onSaisie={setCodeCorrige}
                    enCours={corrigerLeCompte.isPending}
                    onCorriger={() => corrigerLeCompte.mutate()}
                  />
                  <label className={champ}>
                    {t("cab.banque.lines")}
                    <textarea
                      value={csv}
                      onChange={(e) => setCsv(e.target.value)}
                      rows={8}
                      spellCheck={false}
                      className="num"
                    />
                  </label>
                  {importInfo ? <Bilan bilan={importInfo} /> : null}
                  <div className="flex justify-end">
                    <button
                      type="button"
                      className="cb-bouton"
                      data-plein=""
                      disabled={
                        importer.isPending ||
                        csv.trim().length === 0 ||
                        decimales === undefined ||
                        !lignes.isSuccess
                      }
                      onClick={() => importer.mutate()}
                    >
                      {t("cab.banque.importrun")}
                    </button>
                  </div>
                </>
              )}
              {erreurVisible}
            </div>
          )}
        </FenetreDuGeste>
      ) : null}

      {/* ---- valider d'un geste tout ce que Malica a trouvé */}
      {volet === "valider" && compte && !lectureSeule ? (
        <FenetreDuGeste
          titre={t("cab.banque.valider.titre", { count: trouvees.length })}
          sousTitre={`${compte.label} · ${nomDuMois(period)}`}
          onFermer={fermer}
        >
          <div className="flex flex-col gap-4">
            <ul className="cb-fam-effets">
              {(
                [
                  ["cab.banque.valider.lettrees", (v) => v.reponse?.type === "livre"],
                  ["cab.banque.valider.inscrites", (v) => v.reponse?.type !== "livre"],
                ] as const satisfies ReadonlyArray<[string, (v: LigneARapprocher) => boolean]>
              ).map(([cle, est]) => {
                const count = trouvees.filter(est).length;
                return count > 0 ? <li key={cle}>{t(cle, { count })}</li> : null;
              })}
            </ul>
            <div className="cb-saisie-pied">
              <button type="button" className="cb-bouton" onClick={fermer}>
                {t("common.cancel")}
              </button>
              <button
                type="button"
                className="cb-bouton"
                data-plein=""
                disabled={toutValider.isPending || !toutEstLu || aValider.length === 0}
                onClick={() => toutValider.mutate(aValider)}
              >
                {t("cab.banque.valider")}
              </button>
            </div>
            {erreurVisible}
          </div>
        </FenetreDuGeste>
      ) : null}

      {/* ---- la fenêtre d'une ligne du relevé : ce qu'elle attend, et ce qui a été fait */}
      {vueOuverte && contexte && !chargement && sOuvre(vueOuverte) ? (
        <FenetreDUneLigne
          key={vueOuverte.ligne.id}
          vue={vueOuverte}
          passe={{
            lettrees: (etat.data ?? [])
              .filter((e) => e.active && e.ligneId === vueOuverte.ligne.id)
              .map((e) => e.ecritureId),
            inscrites: (inscrites.data ?? []).filter((e) => e.ligneId === vueOuverte.ligne.id),
            journal: (journal.data ?? []).filter((j) => j.ligneId === vueOuverte.ligne.id),
          }}
          contexte={contexte}
          lectures={[etat, inscrites, journal, motifs, motifsDeRetour, motifsPourIgnorer]}
          motifsDuDelettrage={motifs.data ?? []}
          motifsPourIgnorer={motifsPourIgnorer.data ?? []}
          nomDuMotif={(id) => motifParId.get(id)?.label}
          erreur={error}
          enCours={faire.isPending}
          lectureSeule={lectureSeule}
          onFaire={(ligneIds, geste) => faire.mutate({ ligneIds, geste })}
          onFermer={fermer}
        />
      ) : null}
    </div>
  );
}
