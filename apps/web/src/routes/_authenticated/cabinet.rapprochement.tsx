/**
 * Rapprochement bancaire — l'écran du cabinet.
 *
 * ============================================================== POURQUOI
 *
 * L'appariement est déterministe et vient du Socle : montant, date,
 * référence, dans les tolérances du pack de juridiction. L'écran montre ce
 * que le moteur propose ; l'expert lettre, ignore ou délettre — avec un
 * motif gouverné — et chaque geste est consigné (R7).
 *
 * Aucun chiffre n'est produit ici. Les totaux affichés sont l'addition
 * exacte, en entiers, de montants que le Socle a déjà rendus ; le taux de
 * lignes rapprochées compte des lignes, il ne décide rien.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";

import { useMalicaPanel } from "@/components/malica/cabinet-context";
import { EnteteDesLivres } from "@/components/malica/entete-des-livres";
import { FenetreLaterale } from "@/components/malica/fenetre-laterale";
import { MalicaNote } from "@/components/malica/office-ui";
import {
  EtatDuLivre,
  TableauDuLivre,
  TuilesDuLivre,
  type TonDuLivre,
} from "@/components/malica/page-de-livre";
import { useDossierDesLivres } from "@/hooks/use-dossier-des-livres";
import { useMoisDuCabinet } from "@/hooks/use-mois-du-cabinet";
import { monthBounds } from "@/hooks/use-tva";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { dateEnChiffres, jourEtMois, montant } from "@/lib/lisible";
import { estNul, sommeDecimale } from "@malica/socle/somme-decimale";
import { office } from "@/verticals/malica-office/composition";
import type { BankBookLine, BankStatementLine } from "@malica/socle/ports/repositories";
import { computeRapprochement } from "@malica/socle/engines/banque/rapprochement";
import {
  lignesDuReglement,
  reglementsDesLignes,
} from "@malica/socle/engines/banque/reglement-de-ligne";

export const Route = createFileRoute("/_authenticated/cabinet/rapprochement")({
  head: () => ({
    meta: [
      { title: "Rapprochement bancaire — Malica Office" },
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
  component: CabinetRapprochement,
});

/** Clé d'idempotence d'une ligne de relevé : zéro doublon à l'import. */
function importKey(
  compteId: string,
  at: string,
  label: string,
  montant: string,
  reference: string | null,
) {
  return [
    compteId,
    at,
    label.trim().toUpperCase(),
    montant,
    (reference ?? "").trim().toUpperCase(),
  ].join("|");
}

function parseCsv(
  compteId: string,
  raw: string,
): Array<{
  at: string;
  label: string;
  montant: string;
  reference: string | null;
  idempotencyKey: string;
}> {
  const out: Array<{
    at: string;
    label: string;
    montant: string;
    reference: string | null;
    idempotencyKey: string;
  }> = [];
  for (const line of raw.split(/\r?\n/)) {
    const row = line.trim();
    if (!row) continue;
    const cols = row.split(/[;\t]/).map((c) => c.trim());
    if (cols.length < 3) continue;
    const at = cols[0] ?? "";
    const label = cols[1] ?? "";
    const reference = cols[3] ?? "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(at)) continue;
    // Le montant reste une chaîne : aucun calcul monétaire hors du Socle.
    const amount = (cols[2] ?? "").replace(/\s/g, "").replace(",", ".");
    if (!/^-?\d+(\.\d+)?$/.test(amount)) continue;
    const ref = reference.length > 0 ? reference : null;
    out.push({
      at,
      label,
      montant: amount,
      reference: ref,
      idempotencyKey: importKey(compteId, at, label, amount, ref),
    });
  }
  return out;
}

/** L'opposé d'un montant décimal : on bascule le signe, on ne calcule pas. */
function oppose(valeur: string): string {
  const propre = valeur.trim();
  return propre.startsWith("-") ? propre.slice(1) : `-${propre}`;
}

/** Le montant sans son signe — un écart se lit en valeur absolue. */
function sansSigne(valeur: string): string {
  const propre = valeur.trim();
  return propre.startsWith("-") ? propre.slice(1) : propre;
}

/** La valeur du choix « ouvrir un compte », dans la liste des comptes de l'import. */
const NOUVEAU = "__nouveau";

type T = ReturnType<typeof useI18n>["t"];

/** Le libellé d'une écriture — lien vers sa pièce quand elle en a une. */
function EcritureRef({ book, titre }: { book: BankBookLine | undefined; titre: string }) {
  if (!book) return <span>—</span>;
  if (book.pieceId) {
    return (
      <Link
        to="/cabinet/piece/$pieceId"
        params={{ pieceId: book.pieceId }}
        className="underline decoration-dotted underline-offset-4"
        title={titre}
      >
        {book.label || "—"}
      </Link>
    );
  }
  return <span>{book.label || "—"}</span>;
}

/**
 * Une paire — proposée ou retenue : la ligne du relevé face à l'écriture, le score et l'écart
 * entre les deux, les gestes dessous.
 *
 * Défini hors du composant d'écran : les gestes portent des champs de saisie, et un composant
 * recréé à chaque rendu leur ferait perdre le focus.
 */
function Paire({
  bank,
  book,
  score,
  ecartMontant,
  ecartJours,
  decimals,
  actions,
  t,
  locale,
}: {
  bank: BankStatementLine | undefined;
  book: BankBookLine | undefined;
  score: number;
  ecartMontant: string;
  ecartJours: number;
  decimals: number | undefined;
  actions: ReactNode;
  t: T;
  locale: string;
}) {
  // Montant exact : le vert ; dans la tolérance sans être exact : l'ambre.
  const exact = estNul(ecartMontant, decimals);
  const largeur = Math.min(100, Math.max(0, score));
  const pourcent = new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 0,
  }).format(largeur / 100);
  const cote = (titre: string, libelle: ReactNode, date: string | undefined, valeur?: string) => (
    <div className="cb-paire-cote">
      <span className="cb-paire-titre">{titre}</span>
      <span className="cb-paire-libelle" dir="auto">
        {libelle}
      </span>
      <span className="num cb-paire-date">{date ? dateEnChiffres(date, locale) : "—"}</span>
      <strong className="num">{valeur ? montant(valeur, locale) : "—"}</strong>
    </div>
  );
  return (
    <li className="cb-paire">
      <div className="cb-paire-face">
        {cote(t("cab.banque.line"), bank?.label ?? "—", bank?.at, bank?.montant)}
        {cote(
          t("cab.banque.book"),
          <EcritureRef book={book} titre={t("cab.banque.openpiece")} />,
          book?.at,
          book?.montant,
        )}
      </div>
      <div className="cb-paire-score" data-ton={exact ? "ok" : "am"}>
        <span className="num" title={t("cab.banque.score")}>
          {pourcent}
        </span>
        <span aria-hidden className="cb-paire-jauge">
          <span style={{ width: `${largeur}%` }} />
        </span>
        <span className="num">
          {t("cab.banque.pair.ecart", {
            days: Math.abs(ecartJours),
            amount: montant(sansSigne(ecartMontant), locale),
          })}
        </span>
      </div>
      <div className="cb-paire-gestes">{actions}</div>
    </li>
  );
}

/** Les lignes d'une écriture proposée : compte, sens, montant. */
function LignesProposees({
  lignes,
  t,
  locale,
}: {
  lignes: ReadonlyArray<{
    account_code: string;
    debit: string;
    credit: string;
    tax_code?: string | null;
  }>;
  t: T;
  locale: string;
}) {
  return (
    <ul className="cb-fen-liste">
      {lignes.map((x) => (
        <li key={x.account_code}>
          <span className="num">
            {x.account_code}
            {x.tax_code ? ` · ${x.tax_code}` : ""}
          </span>
          <span className="num">
            {x.debit !== "0"
              ? `${t("cab.jdj.col.debit")} ${montant(x.debit, locale)}`
              : `${t("cab.jdj.col.credit")} ${montant(x.credit, locale)}`}
          </span>
        </li>
      ))}
    </ul>
  );
}

function CabinetRapprochement() {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const [compteId, setCompteId] = useState<string | null>(null);
  // Le mois du cabinet, à son fuseau, tant que le comptable n'en choisit pas un autre.
  const moisDuCabinet = useMoisDuCabinet();
  const [periodeChoisie, setPeriod] = useState<string | null>(null);
  const [csv, setCsv] = useState("");
  // Le volet ouvert : l'import, les propositions, ou la fiche d'une ligne du relevé.
  const [volet, setVolet] = useState<"import" | "rapprocher" | { ligneId: string } | null>(null);
  const [importInfo, setImportInfo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unmatch, setUnmatch] = useState<{ ligneId: string; motifId: string; note: string } | null>(
    null,
  );

  // Le dossier est celui de l'en-tête des livres : le même d'un onglet à l'autre.
  const { clients: rows, chargement: clientsEnCours, dossier } = useDossierDesLivres();
  const client = rows.find((c) => c.tenantId === dossier?.id) ?? null;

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
  const motifsDeRetour = useQuery({
    queryKey: ["motifs", locale, "retour"],
    queryFn: () => office().supervision.motifs(locale, "retour"),
  });
  const comptes = useQuery({
    queryKey: ["banque-comptes", client?.tenantId],
    queryFn: () => office().banque.listAccounts(client!.tenantId),
    enabled: !!client,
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
    onError: (e: unknown) =>
      setError(texteDeLErreur(e, "routes/_authenticated/cabinet.rapprochement", t("common.error"))),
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
  // d'ouvert : le mois du cabinet, comme avant.
  const premierMoisOuvert = useMemo(
    () =>
      (lignes.data ?? [])
        .filter((l) => l.status === "ouverte")
        .map((l) => l.at.slice(0, 7))
        .sort()[0] ?? null,
    [lignes.data],
  );
  const period = periodeChoisie ?? premierMoisOuvert ?? moisDuCabinet;
  const { from, to } = monthBounds(period);
  const bookLines = useQuery({
    queryKey: ["banque-book", client?.tenantId, compte?.accountCode, from, to],
    queryFn: () =>
      office().banque.bookLines({
        tenantId: client!.tenantId,
        accountCode: compte!.accountCode,
        from,
        to,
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

  /** Les frais bancaires des lignes ouvertes du compte, composés par le serveur. */
  const fraisProposes = useQuery({
    queryKey: ["banque-frais", client?.tenantId, compte?.id],
    queryFn: () => office().banque.fraisProposes(client!.tenantId, compte!.id),
    enabled: !!client && !!compte,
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
    const bank = lignes.data
      .filter((l) => l.status === "ouverte")
      .map((l) => ({
        id: l.id,
        at: l.at,
        label: l.label,
        montant: l.montant,
        reference: l.reference,
      }));
    const book = bookLines.data
      .filter((b) => !b.lettree)
      .map((b) => ({
        id: b.id,
        at: b.at,
        label: b.label,
        montant: b.montant,
        reference: b.reference,
      }));
    if (bank.length === 0 || book.length === 0) return null;
    return computeRapprochement(
      {
        currency: compte.devise || client.currency,
        decimals: params.data.moneyDecimals,
        toleranceJours: params.data.rapprochementToleranceJours,
        toleranceMontant: params.data.rapprochementToleranceMontant,
      },
      bank,
      book,
    );
  }, [params.data, client, compte, lignes.data, bookLines.data]);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["banque-lignes", client?.tenantId] });
    void qc.invalidateQueries({ queryKey: ["banque-book", client?.tenantId] });
    void qc.invalidateQueries({ queryKey: ["banque-etat", client?.tenantId] });
    void qc.invalidateQueries({ queryKey: ["banque-journal", client?.tenantId] });
    // Les frais se recomposent sur les lignes ouvertes : un import, un lettrage les change.
    void qc.invalidateQueries({ queryKey: ["banque-frais", client?.tenantId] });
  };

  const importer = useMutation({
    mutationFn: async () => {
      if (!client || !compte) return { added: 0, skipped: 0 };
      const parsed = parseCsv(compte.id, csv);
      // Dédoublonnage local puis clé d'idempotence en base : deux murs, zéro doublon.
      const seen = new Set<string>();
      const unique = parsed.filter((l) => {
        if (seen.has(l.idempotencyKey)) return false;
        seen.add(l.idempotencyKey);
        return true;
      });
      const added = await office().banque.importLines({
        tenantId: client.tenantId,
        compteId: compte.id,
        batchId: crypto.randomUUID(),
        lines: unique,
      });
      return { added, skipped: parsed.length - added };
    },
    onSuccess: (r) => {
      setError(null);
      setCsv("");
      setImportInfo(t("cab.banque.imported", { added: r.added, skipped: r.skipped }));
      refresh();
    },
    onError: (e: unknown) =>
      setError(texteDeLErreur(e, "routes/_authenticated/cabinet.rapprochement", t("common.error"))),
  });

  const lettrer = useMutation({
    mutationFn: async (paire: {
      bank_id: string;
      book_id: string;
      score: number;
      ecart_montant: string;
      ecart_jours: number;
      reference_exacte: boolean;
    }) => {
      // Le bouton est inactif sans pack ; ceci ne sert qu'à ne jamais lettrer sans version.
      if (!pack.data) throw new Error("pack.missing");
      await office().banque.lettrer({
        ligneId: paire.bank_id,
        ecritureId: paire.book_id,
        score: paire.score,
        ecartMontant: paire.ecart_montant,
        ecartJours: paire.ecart_jours,
        referenceExacte: paire.reference_exacte,
        packVersionId: pack.data.id,
      });
    },
    onSuccess: () => {
      setError(null);
      refresh();
    },
    onError: (e: unknown) =>
      setError(texteDeLErreur(e, "routes/_authenticated/cabinet.rapprochement", t("common.error"))),
  });

  const delettrer = useMutation({
    mutationFn: async (input: { ligneId: string; motifId: string; note: string }) => {
      await office().banque.delettrer({
        ligneId: input.ligneId,
        motifId: input.motifId,
        note: input.note.trim() ? input.note.trim() : null,
      });
    },
    onSuccess: () => {
      setError(null);
      setUnmatch(null);
      refresh();
    },
    onError: (e: unknown) =>
      setError(texteDeLErreur(e, "routes/_authenticated/cabinet.rapprochement", t("common.error"))),
  });

  const ignorer = useMutation({
    mutationFn: (ligneId: string) => office().banque.setLineStatus(ligneId, "ignoree"),
    onSuccess: () => {
      setError(null);
      refresh();
    },
    onError: (e: unknown) =>
      setError(texteDeLErreur(e, "routes/_authenticated/cabinet.rapprochement", t("common.error"))),
  });

  const inscrireLesFrais = useMutation({
    mutationFn: (ligneId: string) => office().banque.inscrireLesFrais(ligneId),
    onSuccess: () => {
      setError(null);
      refresh();
    },
    onError: (e: unknown) =>
      setError(texteDeLErreur(e, "routes/_authenticated/cabinet.rapprochement", t("common.error"))),
  });

  useMalicaPanel(<MalicaNote>{t("cab.banque.voice")}</MalicaNote>, [locale]);

  /* ---- ce que l'écran lit */
  const lignesRows = lignes.data ?? [];
  const bookRows = bookLines.data ?? [];
  const bookById = new Map(bookRows.map((b) => [b.id, b]));
  const bankById = new Map(lignesRows.map((b) => [b.id, b]));
  const motifRows = motifs.data ?? [];
  const motifById = new Map([...(motifsDeRetour.data ?? []), ...motifRows].map((m) => [m.id, m]));
  const actifs = (etat.data ?? []).filter((e) => e.active);
  const actifParLigne = new Map(actifs.map((e) => [e.ligneId, e]));
  const ouvertes = lignesRows.filter((l) => l.status === "ouverte");
  const nonLettrees = bookRows.filter((b) => !b.lettree);
  const decimals = params.data?.moneyDecimals;
  const devise = compte?.devise || client?.currency || "";
  // Sans pack, la lecture des paramètres n'est jamais lancée : elle resterait
  // « en attente » pour toujours, et l'écran avec elle. On n'attend donc les
  // paramètres que lorsqu'un pack existe.
  const chargement =
    !!compte &&
    (lignes.isPending ||
      bookLines.isPending ||
      pack.isPending ||
      (!!pack.data && params.isPending));

  /*
   * Les totaux : l'addition exacte, en entiers, de ce que le Socle a rendu.
   * Ce n'est pas un moteur — rien ici ne décide d'un appariement — et le
   * chiffre se lit même quand un côté est vide, là où le moteur se tait.
   */
  const totaux =
    decimals !== undefined && compte
      ? (() => {
          const bank = sommeDecimale(
            ouvertes.map((l) => l.montant),
            decimals,
          );
          const book = sommeDecimale(
            nonLettrees.map((b) => b.montant),
            decimals,
          );
          return { bank, book, ecart: sommeDecimale([bank, oppose(book)], decimals) };
        })()
      : null;

  /* ---- les orphelines : ce que le moteur n'a pas su apparier */
  const orphelinesBanque = result
    ? result.bank_orphelines.flatMap((id) => {
        const l = bankById.get(id);
        return l ? [l] : [];
      })
    : ouvertes;
  const orphelinesLivre = result
    ? result.book_orphelines.flatMap((id) => {
        const b = bookById.get(id);
        return b ? [b] : [];
      })
    : nonLettrees;

  /*
   * Ce que le Socle propose pour une ligne sans vis-à-vis : la facture
   * ouverte qu'elle règle, et l'écriture de règlement (tiers de la facture,
   * compte de la banque). Aucun chiffre n'est produit ici.
   */
  const reglements = new Map(
    reglementsDesLignes(orphelinesBanque, facturesOuvertes.data ?? []).map((r) => [r.ligneId, r]),
  );
  /** Les frais : une TVA mariée s'inscrit avec ses frais, par le bouton des frais. */
  const frais = new Map((fraisProposes.data ?? []).map((f) => [f.ligneId, f]));

  /* ---- le relevé de la période, du plus récent au plus ancien, comme la maquette */
  const releve = lignesRows
    .filter((l) => l.at.startsWith(period))
    .sort((x, y) => (x.at < y.at ? 1 : x.at > y.at ? -1 : 0));
  // Les mois qu'on peut ouvrir : ceux du relevé, le mois du cabinet et le mois ouvert.
  const moisDuReleve = [
    ...new Set([period, moisDuCabinet, ...lignesRows.map((l) => l.at.slice(0, 7))]),
  ].sort((x, y) => (x < y ? 1 : x > y ? -1 : 0));
  const pairParLigne = new Map((result?.paires ?? []).map((p) => [p.bank_id, p]));
  const rapprocheesDuMois = releve.filter((l) => l.status === "rapprochee").length;
  const aClasserDuMois = releve.filter((l) => l.status === "ouverte").length;
  const ligneOuverte =
    volet && typeof volet === "object" ? (bankById.get(volet.ligneId) ?? null) : null;

  const horodatage = (iso: string) =>
    new Intl.DateTimeFormat(locale, {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));

  const nomDuMois = (mois: string) =>
    new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(
      new Date(`${mois}-01T00:00:00Z`),
    );

  /** L'état d'une ligne, dans les mots de la maquette : lettrée, à lettrer, à classer. */
  const etatDe = (l: BankStatementLine): { ton: TonDuLivre; texte: string } =>
    l.status === "rapprochee"
      ? { ton: "ok", texte: t("cab.banque.action.lettre") }
      : l.status === "ignoree"
        ? { ton: "az", texte: t("cab.banque.status.ignoree") }
        : pairParLigne.has(l.id)
          ? { ton: "am", texte: t("cab.banque.geste.alettrer") }
          : { ton: "am", texte: t("cab.banque.geste.aclasser") };

  const champ = "cb-champ-bloc";
  const erreurVisible = error ? (
    <p role="alert" className="cb-fen-alerte">
      {error}
    </p>
  ) : null;
  const ignorerLa = (ligneId: string) => (
    <button
      type="button"
      className="cb-bouton"
      data-petit=""
      disabled={ignorer.isPending}
      onClick={() => ignorer.mutate(ligneId)}
    >
      {t("cab.banque.ignore")}
    </button>
  );
  const lettrerLa = (p: NonNullable<typeof result>["paires"][number]) => (
    <button
      type="button"
      className="cb-bouton"
      data-plein=""
      data-petit=""
      disabled={lettrer.isPending || !pack.data}
      onClick={() => lettrer.mutate(p)}
    >
      {t("cab.banque.match")}
    </button>
  );
  const fermer = () => {
    setVolet(null);
    setUnmatch(null);
    setError(null);
  };

  return (
    <div className="cb-page">
      <EnteteDesLivres
        comptes={{ "/cabinet/rapprochement": aClasserDuMois }}
        gestes={
          <>
            <button
              type="button"
              className="cb-bouton"
              disabled={!compte}
              onClick={() => setVolet("rapprocher")}
            >
              {t("cab.banque.rapprocher")}
            </button>
            <button
              type="button"
              className="cb-bouton"
              data-plein=""
              disabled={!client}
              onClick={() => setVolet("import")}
            >
              <Plus className="h-4 w-4" aria-hidden />
              {t("cab.banque.import")}
            </button>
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
            valeur: compte ? releve.length : "—",
          },
          {
            cle: "rapprochees",
            intitule: t("cab.banque.kpi.rapprochees"),
            valeur: compte ? rapprocheesDuMois : "—",
            ton: rapprocheesDuMois > 0 ? "ok" : undefined,
          },
          {
            cle: "aclasser",
            intitule: t("cab.banque.geste.aclasser"),
            valeur: compte ? aClasserDuMois : "—",
            ton: aClasserDuMois > 0 ? "am" : undefined,
          },
          {
            cle: "ecart",
            intitule: (
              <label className="cb-tuile-choix">
                {t("cab.banque.ecart")}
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
            valeur: totaux ? montant(sansSigne(totaux.ecart), locale) : "—",
            ton: totaux && !estNul(totaux.ecart, decimals) ? "am" : undefined,
          },
        ]}
      />

      {clientsEnCours || (!!client && comptes.isPending) || chargement ? (
        <p role="status" className="text-[13px] text-muted-foreground">
          {t("common.loading")}
        </p>
      ) : !client ? (
        <p className="cb-vide">{t("cab.clients.empty")}</p>
      ) : !compte ? (
        <p className="cb-vide">{t("cab.banque.noaccount")}</p>
      ) : releve.length === 0 ? (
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
          lignes={releve.map((l) => {
            const e = etatDe(l);
            const sortie = l.montant.trim().startsWith("-");
            return {
              cle: l.id,
              onOuvrir: () => {
                setUnmatch(null);
                setError(null);
                setVolet({ ligneId: l.id });
              },
              cellules: [
                <span key="d" className="num">
                  {jourEtMois(l.at, locale)}
                </span>,
                <span key="l" dir="auto">
                  {l.label}
                </span>,
                sortie ? montant(sansSigne(l.montant), locale) : "",
                sortie ? "" : montant(l.montant, locale),
                <EtatDuLivre key="e" ton={e.ton}>
                  {e.texte}
                </EtatDuLivre>,
              ],
            };
          })}
        />
      )}

      {/* ---- importer un relevé : le compte, puis le fichier */}
      {volet === "import" && client ? (
        <FenetreLaterale
          titre={t("cab.banque.import")}
          lede={t("cab.banque.csvhint")}
          onFermer={fermer}
        >
          <div className="flex flex-col gap-4">
            <label className={champ}>
              {t("cab.banque.account")}
              <select
                value={compteRows.length === 0 || ouvrirCompte ? NOUVEAU : (compte?.id ?? "")}
                onChange={(e) => {
                  if (e.target.value === NOUVEAU) return setOuvrirCompte(true);
                  setOuvrirCompte(false);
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
                {importInfo ? <p className="cb-fen-note num">{importInfo}</p> : null}
                <div className="flex justify-end">
                  <button
                    type="button"
                    className="cb-bouton"
                    data-plein=""
                    disabled={importer.isPending || csv.trim().length === 0}
                    onClick={() => importer.mutate()}
                  >
                    {t("cab.banque.importrun")}
                  </button>
                </div>
              </>
            )}
            {erreurVisible}
          </div>
        </FenetreLaterale>
      ) : null}

      {/* ---- rapprocher : ce que le moteur propose, et ce qui reste sans vis-à-vis */}
      {volet === "rapprocher" && compte ? (
        <FenetreLaterale
          large
          titre={t("cab.banque.rapprocher")}
          lede={
            params.data
              ? t("cab.banque.tolerances", {
                  days: params.data.rapprochementToleranceJours,
                  amount: montant(params.data.rapprochementToleranceMontant, locale),
                  currency: devise,
                })
              : undefined
          }
          onFermer={fermer}
        >
          <div className="flex flex-col gap-4">
            <p className="cb-fen-rubrique">{t("cab.banque.suggest")}</p>
            {!result || result.paires.length === 0 ? (
              <p className="cb-fen-note">{t("cab.banque.nopair")}</p>
            ) : (
              <ul className="cb-paires">
                {result.paires.map((p) => (
                  <Paire
                    key={`${p.bank_id}-${p.book_id}`}
                    bank={bankById.get(p.bank_id)}
                    book={bookById.get(p.book_id)}
                    score={p.score}
                    ecartMontant={p.ecart_montant}
                    ecartJours={p.ecart_jours}
                    decimals={decimals}
                    t={t}
                    locale={locale}
                    actions={
                      <>
                        {ignorerLa(p.bank_id)}
                        {lettrerLa(p)}
                      </>
                    }
                  />
                ))}
              </ul>
            )}
            <p className="cb-fen-rubrique">{t("cab.banque.orphansbook")}</p>
            {orphelinesLivre.length === 0 ? (
              <p className="cb-fen-note">
                {bookRows.length === 0 ? t("cab.banque.nobook") : t("cab.banque.noorphansbook")}
              </p>
            ) : (
              <ul className="cb-fen-liste">
                {orphelinesLivre.map((b) => (
                  <li key={b.id}>
                    <span className="min-w-0 truncate" dir="auto">
                      <EcritureRef book={b} titre={t("cab.banque.openpiece")} />
                    </span>
                    <span className="num">
                      {dateEnChiffres(b.at, locale)} · {montant(b.montant, locale)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {erreurVisible}
          </div>
        </FenetreLaterale>
      ) : null}

      {/* ---- la fiche d'une ligne du relevé : ce qu'elle attend, et ce qui a été fait */}
      {ligneOuverte && compte ? (
        <FenetreLaterale
          large
          titre={ligneOuverte.label}
          lede={
            <span className="num">
              {[
                dateEnChiffres(ligneOuverte.at, locale),
                ligneOuverte.reference
                  ? t("cab.banque.pair.ref", { ref: ligneOuverte.reference })
                  : null,
                `${montant(ligneOuverte.montant, locale)} ${devise}`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          }
          onFermer={fermer}
        >
          <div className="flex flex-col gap-4">
            <div>
              <EtatDuLivre ton={etatDe(ligneOuverte).ton}>{etatDe(ligneOuverte).texte}</EtatDuLivre>
            </div>
            {ligneOuverte.status === "ouverte" ? (
              pairParLigne.has(ligneOuverte.id) ? (
                <ul className="cb-paires">
                  <Paire
                    bank={ligneOuverte}
                    book={bookById.get(pairParLigne.get(ligneOuverte.id)!.book_id)}
                    score={pairParLigne.get(ligneOuverte.id)!.score}
                    ecartMontant={pairParLigne.get(ligneOuverte.id)!.ecart_montant}
                    ecartJours={pairParLigne.get(ligneOuverte.id)!.ecart_jours}
                    decimals={decimals}
                    t={t}
                    locale={locale}
                    actions={
                      <>
                        {ignorerLa(ligneOuverte.id)}
                        {lettrerLa(pairParLigne.get(ligneOuverte.id)!)}
                      </>
                    }
                  />
                </ul>
              ) : reglements.has(ligneOuverte.id) ? (
                <>
                  <p className="cb-fen-rubrique">
                    {t("cab.banque.reglement.propose", {
                      facture:
                        [
                          reglements.get(ligneOuverte.id)!.facture.reference,
                          reglements.get(ligneOuverte.id)!.facture.tiers,
                        ]
                          .filter(Boolean)
                          .join(" · ") ||
                        dateEnChiffres(reglements.get(ligneOuverte.id)!.facture.date, locale),
                    })}
                  </p>
                  <span className="sr-only">{t("cab.banque.reglement.ecriture")}</span>
                  <LignesProposees
                    lignes={lignesDuReglement(
                      ligneOuverte,
                      reglements.get(ligneOuverte.id)!.facture,
                      compte.accountCode,
                    )}
                    t={t}
                    locale={locale}
                  />
                  <div className="flex flex-wrap justify-end gap-2">
                    {ignorerLa(ligneOuverte.id)}
                    <Link
                      to="/cabinet/piece/$pieceId"
                      params={{ pieceId: reglements.get(ligneOuverte.id)!.facture.pieceId }}
                      className="cb-bouton"
                      data-plein=""
                      data-petit=""
                    >
                      {t("cab.banque.reglement.ouvrir")}
                    </Link>
                  </div>
                </>
              ) : frais.has(ligneOuverte.id) ? (
                <>
                  <p className="cb-fen-rubrique">
                    {t(
                      frais.get(ligneOuverte.id)!.porteLeGeste
                        ? "cab.banque.frais.propose"
                        : "cab.banque.frais.tva_mariee",
                    )}
                  </p>
                  <LignesProposees
                    lignes={frais.get(ligneOuverte.id)!.lignes}
                    t={t}
                    locale={locale}
                  />
                  <div className="flex flex-wrap justify-end gap-2">
                    {ignorerLa(ligneOuverte.id)}
                    {frais.get(ligneOuverte.id)!.porteLeGeste ? (
                      <button
                        type="button"
                        className="cb-bouton"
                        data-plein=""
                        data-petit=""
                        disabled={inscrireLesFrais.isPending}
                        onClick={() => inscrireLesFrais.mutate(ligneOuverte.id)}
                      >
                        {t(
                          frais.get(ligneOuverte.id)!.mariee
                            ? "cab.banque.frais.inscrire_avec_tva"
                            : "cab.banque.frais.inscrire",
                        )}
                      </button>
                    ) : null}
                  </div>
                </>
              ) : (
                <>
                  <p className="cb-fen-note">{t("cab.banque.nopair")}</p>
                  <div className="flex justify-end">{ignorerLa(ligneOuverte.id)}</div>
                </>
              )
            ) : ligneOuverte.status === "rapprochee" && actifParLigne.has(ligneOuverte.id) ? (
              (() => {
                const e = actifParLigne.get(ligneOuverte.id)!;
                const open = unmatch?.ligneId === e.ligneId;
                const motif = open ? motifById.get(unmatch!.motifId) : undefined;
                return (
                  <ul className="cb-paires">
                    <Paire
                      bank={ligneOuverte}
                      book={bookById.get(e.ecritureId)}
                      score={e.score}
                      ecartMontant={e.ecartMontant}
                      ecartJours={e.ecartJours}
                      decimals={decimals}
                      t={t}
                      locale={locale}
                      actions={
                        open ? (
                          <div className="flex w-full flex-col gap-2.5">
                            <label className={champ}>
                              {t("cab.banque.motif")}
                              <select
                                value={unmatch!.motifId}
                                onChange={(ev) =>
                                  setUnmatch({ ...unmatch!, motifId: ev.target.value })
                                }
                              >
                                <option value="">—</option>
                                {motifRows.map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.label}
                                  </option>
                                ))}
                              </select>
                            </label>
                            {motif?.requiresNote ? (
                              <label className={champ}>
                                {t("cab.banque.note")}
                                <input
                                  aria-required="true"
                                  aria-describedby={`note-requise-${e.ligneId}`}
                                  value={unmatch!.note}
                                  onChange={(ev) =>
                                    setUnmatch({ ...unmatch!, note: ev.target.value })
                                  }
                                />
                              </label>
                            ) : null}
                            {/* Le bouton reste inactif sans note : on dit pourquoi. */}
                            {motif?.requiresNote && unmatch!.note.trim().length === 0 ? (
                              <p id={`note-requise-${e.ligneId}`} className="cb-fen-note">
                                {t("cab.banque.note.requise")}
                              </p>
                            ) : null}
                            <div className="flex flex-wrap justify-end gap-2">
                              <button
                                type="button"
                                className="cb-bouton"
                                data-petit=""
                                onClick={() => setUnmatch(null)}
                              >
                                {t("common.cancel")}
                              </button>
                              <button
                                type="button"
                                className="cb-bouton"
                                data-plein=""
                                data-petit=""
                                disabled={
                                  delettrer.isPending ||
                                  !unmatch!.motifId ||
                                  (!!motif?.requiresNote && unmatch!.note.trim().length === 0)
                                }
                                onClick={() => delettrer.mutate(unmatch!)}
                              >
                                {t("cab.banque.unmatch")}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="cb-bouton"
                            data-petit=""
                            onClick={() =>
                              setUnmatch({ ligneId: e.ligneId, motifId: "", note: "" })
                            }
                          >
                            {t("cab.banque.unmatch")}
                          </button>
                        )
                      }
                    />
                  </ul>
                );
              })()
            ) : null}

            {/* Le journal de la ligne : chaque lettrage et délettrage, avec son motif. */}
            {(journal.data ?? []).some((j) => j.ligneId === ligneOuverte.id) ? (
              <>
                <p className="cb-fen-rubrique">{t("cab.banque.journal")}</p>
                <ul className="cb-fen-liste">
                  {(journal.data ?? [])
                    .filter((j) => j.ligneId === ligneOuverte.id)
                    .map((j) => (
                      <li key={j.id}>
                        <span className="min-w-0">
                          {t(`cab.banque.action.${j.action}`)}
                          {j.motifId && motifById.get(j.motifId)
                            ? ` · ${motifById.get(j.motifId)!.label}`
                            : ""}
                          {j.note ? ` · ${j.note}` : ""}
                        </span>
                        <span className="num">{horodatage(j.createdAt)}</span>
                      </li>
                    ))}
                </ul>
              </>
            ) : null}
            {erreurVisible}
          </div>
        </FenetreLaterale>
      ) : null}
    </div>
  );
}
