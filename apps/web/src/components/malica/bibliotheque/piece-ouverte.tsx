/**
 * La pièce ouverte à droite d'un mois de la bibliothèque — maquette validée du 13 décembre
 * 2026 : son original, son écriture, son historique ; l'imprimer pour classer, ou la
 * réimprimer en duplicata une fois sortie. L'original n'est jamais tamponné : seules les
 * copies le sont (`impression-pdf.ts`).
 */
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Plus, X } from "lucide-react";
import { useState } from "react";

import { ApercuDePiece } from "@/components/malica/apercu-de-piece";
import { DocumentView } from "@/components/malica/document-view";
import { ImprimerLesPieces } from "@/components/malica/imprimer-les-pieces";
import { ImprimerPourClasser } from "@/components/malica/imprimer-pour-classer";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { ResumeDuReleve } from "@/components/malica/resume-du-releve";
import { useNomDeLaDeclaration } from "@/hooks/use-nom-de-la-piece";
import { useI18n, type MessageKey } from "@/i18n";
import { libelleDeLAction } from "@/lib/champ-lisible";
import { jourOuInstant, montant } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";
import type { ClientSummary, DocumentComptable } from "@malica/socle/ports/repositories";
import { useReleveDeLaPiece } from "@/hooks/use-releve-de-la-piece";

const OU = "components/malica/bibliotheque/piece-ouverte";
const ONGLETS = ["original", "ecriture", "historique"] as const;
type Onglet = (typeof ONGLETS)[number];
const MOT_DE_L_ONGLET: Record<Onglet, MessageKey> = {
  original: "cab.biblio.piece.original",
  ecriture: "cab.biblio.piece.ecriture",
  historique: "cab.biblio.piece.historique",
};
const INSTANT: Intl.DateTimeFormatOptions = {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
};

export function PieceOuverte({
  piece,
  client,
  cabinetId,
  nomType,
  aSaisirDepuis,
  onFermer,
}: {
  piece: DocumentComptable;
  client: ClientSummary;
  cabinetId: string;
  nomType: string;
  /** La chemise d'où la pièce ouvre son écriture libre ; `null` : elle n'en attend pas. */
  aSaisirDepuis: string | null;
  onFermer: () => void;
}) {
  const { t } = useI18n();
  const nomDeLaDeclaration = useNomDeLaDeclaration();
  const [onglet, setOnglet] = useState<Onglet>("original");
  const titre =
    nomDeLaDeclaration({ ...piece, typeDeDocument: piece.type }) ??
    piece.tiers ??
    piece.reference ??
    nomType;
  // Un relevé dit ses soldes et son rapprochement ; toute autre pièce garde son aperçu.
  const releve = useReleveDeLaPiece(piece.tenantId, piece.id);
  const sortie = piece.papier === "imprimee" || piece.papier === "classee";
  return (
    <aside className="cb-piece-ouverte" aria-label={titre}>
      <div className="cb-piece-ouverte-tete">
        <span>
          <b>{titre}</b>
          <span className="num">{piece.reference ?? "—"}</span>
        </span>
        <button
          type="button"
          className="cb-panneau-rond"
          data-fond
          onClick={onFermer}
          aria-label={t("cab.biblio.piece.fermer")}
        >
          <X aria-hidden />
        </button>
      </div>
      <div className="cb-seg cb-piece-onglets" role="tablist">
        {ONGLETS.map((o) => (
          <button
            key={o}
            type="button"
            role="tab"
            aria-selected={onglet === o}
            aria-pressed={onglet === o}
            onClick={() => setOnglet(o)}
          >
            {t(MOT_DE_L_ONGLET[o])}
          </button>
        ))}
      </div>
      {onglet === "original" ? (
        <div className="cb-piece-original">
          <ApercuDePiece
            pieceId={piece.id}
            taille="page"
            className="cb-piece-page"
            repli={(lecture) =>
              lecture.isError ? (
                <LectureEnEchec lectures={[lecture]} ou={OU} surface="comptabilite" />
              ) : (
                <OriginalSansImage pieceId={piece.id} label={titre} />
              )
            }
          />
          <span className="cb-etiq" data-ton="ok">
            {t("cab.biblio.piece.intact")}
          </span>
          {releve ? <ResumeDuReleve {...releve} devise={client.currency} /> : null}
        </div>
      ) : onglet === "ecriture" ? (
        <EcritureDeLaPiece piece={piece} />
      ) : (
        <HistoriqueDeLaPiece piece={piece} />
      )}
      <div className="cb-piece-ouverte-pied">
        {piece.papier === "a_classer" ? (
          <ImprimerPourClasser
            cabinetId={cabinetId}
            pieces={[piece]}
            perimetre={titre}
            nom={`${client.name} ${titre}`}
            complet
            onMarquees={() => undefined}
          />
        ) : (
          <ImprimerLesPieces
            cabinetId={cabinetId}
            pieces={[piece.id]}
            portee="piece"
            nom={`${client.name} ${titre}`}
            titre={`${client.name} · ${titre}`}
            libelle={t(sortie ? "cab.biblio.piece.reimprimer" : "cab.biblio.imprimer.piece")}
          />
        )}
        {aSaisirDepuis ? (
          <Link
            to="/cabinet/piece/$pieceId"
            params={{ pieceId: piece.id }}
            search={{ chemise: aSaisirDepuis }}
            className="cb-panneau-bouton"
            data-plein
          >
            <Plus aria-hidden />
            {t("cab.depot.titre.libre")}
          </Link>
        ) : null}
        <Link
          to="/cabinet/piece/$pieceId"
          params={{ pieceId: piece.id }}
          className="cb-panneau-bouton"
        >
          {t("cab.biblio.piece.revue")}
        </Link>
        {releve && (releve.releve.importable || releve.releve.importees.length > 0) ? (
          <Link
            to="/cabinet/piece/$pieceId"
            params={{ pieceId: piece.id }}
            search={{ onglet: "rapprochement" }}
            className="cb-panneau-bouton"
            data-plein
          >
            {t("cab.revue.apercu.rapprocher")}
          </Link>
        ) : null}
      </div>
    </aside>
  );
}

/** Un original dont la page ne se dessine pas ici : la visionneuse, qui sait passer la main. */
function OriginalSansImage({ pieceId, label }: { pieceId: string; label: string }) {
  const { t } = useI18n();
  const original = useQuery({
    queryKey: ["original", pieceId],
    queryFn: async () => (await office().capture.apercu(pieceId))?.arrayBuffer() ?? null,
  });
  if (original.isError)
    return <LectureEnEchec lectures={[original]} ou={OU} surface="comptabilite" />;
  if (original.isPending) return <p className="cb-note">{t("common.loading")}</p>;
  if (!original.data) return <p className="cb-note">{t("cab.biblio.missing")}</p>;
  return (
    <div className="w-full">
      <DocumentView contenu={original.data} highlight={null} label={label} />
    </div>
  );
}

function EcritureDeLaPiece({ piece }: { piece: DocumentComptable }) {
  const { t, locale } = useI18n();
  const pieceId = piece.id;
  const ecritures = useQuery({
    queryKey: ["ecritures-de-la-piece", pieceId],
    queryFn: () => office().office.ecrituresForPiece(pieceId),
  });
  if (ecritures.isPending) return <p className="cb-piece-onglet-note">{t("common.loading")}</p>;
  if (ecritures.isError)
    return (
      <div className="cb-piece-onglet-note">
        <LectureEnEchec lectures={[ecritures]} ou={OU} surface="comptabilite" />
      </div>
    );
  const vivante = ecritures.data.find((e) => e.vivante) ?? ecritures.data[0];
  if (!vivante) return <p className="cb-piece-onglet-note">{t("cab.biblio.piece.sansEcriture")}</p>;
  return (
    <div className="cb-piece-ecriture">
      <p className="cb-piece-onglet-note">
        {vivante.journal} · {vivante.libelle}
      </p>
      <ul>
        {vivante.lines.map((l) => (
          <li key={l.ordinal}>
            <span className="num">{l.accountCode}</span>
            <span>{l.libelle}</span>
            <span className="num">{Number(l.debit) ? montant(l.debit, locale) : ""}</span>
            <span className="num">{Number(l.credit) ? montant(l.credit, locale) : ""}</span>
          </li>
        ))}
      </ul>
      {/* Le lot d'export qui porte l'écriture, et son lien vers Logiciel › Historique (prototype). */}
      {piece.lotNumero ? (
        <p className="cb-piece-onglet-note flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>
            {t("cab.biblio.piece.lot")} <span className="num">n° {piece.lotNumero}</span>
          </span>
          <Link
            to="/cabinet/export"
            search={{ onglet: "historique", client: piece.tenantId }}
            className="cb-lien"
          >
            {t("cab.biblio.piece.voirLot")}
          </Link>
        </p>
      ) : null}
    </div>
  );
}

function HistoriqueDeLaPiece({ piece }: { piece: DocumentComptable }) {
  const { t, locale } = useI18n();
  const audit = useQuery({
    queryKey: ["audit-de-la-piece", piece.id],
    queryFn: () => office().supervision.auditForPiece(piece.id),
  });
  if (audit.isPending) return <p className="cb-piece-onglet-note">{t("common.loading")}</p>;
  if (audit.isError)
    return (
      <div className="cb-piece-onglet-note">
        <LectureEnEchec lectures={[audit]} ou={OU} surface="comptabilite" />
      </div>
    );
  return (
    <ol className="cb-piece-historique">
      {piece.papierLe && (piece.papier === "imprimee" || piece.papier === "classee") ? (
        <li data-ton={piece.papier === "classee" ? "ok" : "az"}>
          <b>
            {t(
              piece.papier === "classee"
                ? "cab.biblio.piece.histoire.classee"
                : "cab.biblio.piece.histoire.imprimee",
            )}
          </b>
          <span>{jourOuInstant(piece.papierLe, locale, INSTANT)}</span>
        </li>
      ) : null}
      {audit.data.map((e) => (
        <li key={e.id}>
          <b>{libelleDeLAction(e.action, t, e.payload)}</b>
          <span>{jourOuInstant(e.at, locale, INSTANT)}</span>
        </li>
      ))}
    </ol>
  );
}
