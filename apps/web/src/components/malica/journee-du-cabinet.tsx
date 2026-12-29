/**
 * Les pièces de la journée de la comptabilité (maquette « Aujourd'hui » du 13 décembre 2026) :
 * les pièces par client, les demandes des sociétés, les compléments attendus, les échéances.
 *
 * Rien n'est calculé ici au-delà d'un tri et d'un compte : la priorité vient de la pile
 * (`prioriteDe`), le montant de l'API (`montantDeLaPiece`), la réponse à une demande de la
 * porte `repondreSurPiece`, qui juge seule.
 */
import type { ClientSummary, Echeance, QueueItem } from "@malica/socle/ports/repositories";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { useState } from "react";

import { AccorderUneDemande } from "@/components/malica/accorder-une-demande";
import { ApercuDePiece } from "@/components/malica/apercu-de-piece";
import { LectureEnEchec, type LectureSuivie } from "@/components/malica/lecture-en-echec";
import { MotifDeLaDemande } from "@/components/malica/motif-de-la-demande";
import { PastilleDAlerte, PastilleDeRevue } from "@/components/malica/pastille-d-alerte";
import { useLimiteDuMotif } from "@/hooks/use-limite-du-motif";
import { useI18n, type MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import {
  montantDeLaPiece,
  prioriteDe,
  revueEnFile,
  TON_DE_LA_PRIORITE,
  MOT_DE_LA_PRIORITE,
} from "@/lib/file-cabinet";
import { initialesDe } from "@/lib/initiales";
import { jourDeLEcriture } from "@/lib/jour-de-l-ecriture";
import { montant } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";

const OU = "components/malica/journee-du-cabinet";

/** L'heure d'arrivée d'une pièce du jour, ou son jour pour une pièce plus ancienne. */
function arrivee(
  p: QueueItem,
  duJour: boolean,
  locale: string,
  t: (k: MessageKey, v?: Record<string, string | number>) => string,
) {
  const d = new Date(p.envoyeeLe);
  return duJour
    ? t("cab.jour.recue", {
        heure: new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(d),
      })
    : t("cab.jour.recueLe", { date: jourDeLEcriture(p.envoyeeLe, locale) });
}

/** Une pièce de la journée : sa miniature, ce qu'elle est, sa priorité, son montant. */
function LigneDuJour({ piece, duJour }: { piece: QueueItem; duJour: boolean }) {
  const { t, locale } = useI18n();
  const priorite = prioriteDe(piece);
  // Une pièce de chemise n'a pas de « doute » de facture : elle dit où en est sa revue.
  const revue = revueEnFile(piece);
  const m = montantDeLaPiece(piece);
  const detail = [piece.tiers ? piece.libelle : null, arrivee(piece, duJour, locale, t)]
    .filter(Boolean)
    .join(" · ");
  return (
    <Link to="/cabinet/piece/$pieceId" params={{ pieceId: piece.pieceId }} className="cb-ligne">
      <ApercuDePiece pieceId={piece.pieceId} className="vignette" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-medium">
          {piece.tiers ?? piece.libelle ?? t("cab.queue.sansEcriture")}
        </span>
        <span className="block truncate text-[12px] text-muted-foreground">{detail}</span>
      </span>
      <span className="cb-ligne-etats">
        {priorite && !(revue && priorite === "doute") ? (
          <span className="cb-etiq" data-ton={TON_DE_LA_PRIORITE[priorite]}>
            <span className="cb-point" aria-hidden />
            {t(MOT_DE_LA_PRIORITE[priorite])}
          </span>
        ) : null}
        {piece.status === "capturee" && !revue ? (
          <span className="cb-etiq">{t("cab.jour.lecture")}</span>
        ) : priorite === "complement" ? (
          <span className="cb-etiq">{t("cab.jour.chezClient")}</span>
        ) : piece.demandeEnAttente ? (
          <span className="cb-etiq">
            {t(
              piece.demandeEnAttente === "rappel"
                ? "cab.file.demande.rappel"
                : "cab.file.demande.suppression",
            )}
          </span>
        ) : revue ? (
          <PastilleDeRevue etat={revue} />
        ) : piece.alerte ? (
          <PastilleDAlerte alerte={piece.alerte} />
        ) : null}
      </span>
      <span className="cb-montant" dir="ltr">
        {m ? montant(m, locale) : ""}
      </span>
      <ChevronRight
        size={16}
        aria-hidden
        className="shrink-0 text-muted-foreground rtl:rotate-180"
      />
    </Link>
  );
}

/** Un client et ses pièces du moment, dans l'ordre de la file. */
export function CarteDuClient({
  client,
  nom,
  pieces,
  collaborateur,
  duJour,
}: {
  client: ClientSummary | null;
  nom: string;
  pieces: QueueItem[];
  collaborateur: string | null;
  duJour: boolean;
}) {
  const { t } = useI18n();
  return (
    <section className="cb-carte cb-client" aria-label={nom}>
      <header>
        <span className="cb-ini" aria-hidden>
          {initialesDe(nom)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-medium">{nom}</span>
          {client?.legalId ? <span className="cb-client-mf">{client.legalId}</span> : null}
        </span>
        {collaborateur ? (
          <span className="hidden text-[13px] text-muted-foreground sm:inline">
            {collaborateur}
          </span>
        ) : null}
        <span className="cb-etiq">{t("cab.jour.pieces", { count: pieces.length })}</span>
        <Link
          to="/cabinet/bibliotheque"
          search={{ client: pieces[0]!.tenantId }}
          className="cb-lien hidden sm:inline"
        >
          {t("cab.biblio.title")}
        </Link>
      </header>
      <div>
        {pieces.map((p) => (
          <LigneDuJour key={p.pieceId} piece={p} duJour={duJour} />
        ))}
      </div>
    </section>
  );
}

/** Une demande d'une société sur sa pièce : l'accorder, ou la refuser avec un motif. */
export function DemandeSurLaPiece({ piece, cabinetId }: { piece: QueueItem; cabinetId: string }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [refus, setRefus] = useState(false);
  const [motif, setMotif] = useState("");
  const limiteDuMotif = useLimiteDuMotif();
  const [erreur, setErreur] = useState<string | null>(null);
  const objet = piece.demandeEnAttente!;
  const repondre = useMutation({
    mutationFn: (accorde: boolean) =>
      office().collab.repondreSurPiece(
        piece.pieceId,
        objet,
        accorde,
        accorde ? null : motif.trim(),
      ),
    onMutate: () => setErreur(null),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["cab-queue", cabinetId] }),
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });
  return (
    <div className="flex flex-col gap-2">
      <Link
        to="/cabinet/piece/$pieceId"
        params={{ pieceId: piece.pieceId }}
        className="text-[14px] leading-[1.45] hover:underline"
      >
        {t(objet === "rappel" ? "cab.file.demande.rappel" : "cab.file.demande.suppression")} ·{" "}
        {piece.tiers ?? piece.libelle ?? t("cab.queue.sansEcriture")} · {piece.clientName}
      </Link>
      <MotifDeLaDemande motif={piece.demandeMotif} className="text-[13px] text-muted-foreground" />
      {refus ? (
        <input
          autoFocus
          dir="auto"
          value={motif}
          maxLength={limiteDuMotif}
          onChange={(e) => setMotif(e.target.value)}
          aria-label={t("cab.demande.motif")}
          placeholder={t("cab.demande.motif")}
          className="rounded-full border border-border bg-background px-4 text-[14px]"
        />
      ) : null}
      <div className="flex gap-2">
        <button
          type="button"
          className="cb-bouton flex-1"
          disabled={repondre.isPending || (refus && motif.trim().length === 0)}
          onClick={() => (refus ? repondre.mutate(false) : setRefus(true))}
        >
          {t("cab.demande.refuser")}
        </button>
        <AccorderUneDemande
          objet={objet}
          piece={piece}
          className="cb-bouton flex-1"
          enCours={repondre.isPending}
          onAccorder={() => repondre.mutate(true)}
        />
      </div>
      {erreur ? (
        <p role="alert" className="text-[12.5px] text-signal-stop">
          {erreur}
        </p>
      ) : null}
    </div>
  );
}

/** Les demandes des sociétés qui attendent la comptabilité ; rien quand il n'y en a pas. */
export function DemandesDesClients({
  pieces,
  cabinetId,
}: {
  pieces: QueueItem[];
  cabinetId: string;
}) {
  const { t } = useI18n();
  const demandes = pieces.filter((p) => p.demandeEnAttente);
  if (demandes.length === 0) return null;
  return (
    <section className="cb-carte cb-bloc" data-ton="am">
      <header>
        <h2>{t("cab.jour.demandes")}</h2>
        <span className="cb-compte num" data-attente="">
          {demandes.length}
        </span>
      </header>
      {demandes.slice(0, 3).map((p) => (
        <DemandeSurLaPiece key={p.pieceId} piece={p} cabinetId={cabinetId} />
      ))}
      {demandes.length > 1 ? (
        // Le prototype mène à la page Demandes, où chaque demande se traite.
        <Link to="/cabinet/demandes" className="cb-lien self-start">
          {t("cab.jour.demandes.toutes")}
        </Link>
      ) : null}
    </section>
  );
}

/** Les pièces retournées aux sociétés : le complément attendu, depuis quand. */
export function ComplementsEnAttente({
  pieces,
  limite,
}: {
  pieces: QueueItem[];
  /** Combien en montrer au plus ; toutes sinon. Le compte du titre reste entier. */
  limite?: number;
}) {
  const { t, locale } = useI18n();
  if (pieces.length === 0) return null;
  return (
    <section className="cb-carte cb-bloc">
      <header>
        <h2>{t("cab.jour.complements")}</h2>
        <span className="num text-[13px] text-muted-foreground">{pieces.length}</span>
      </header>
      {pieces.slice(0, limite).map((p) => (
        <div key={p.pieceId} className="flex items-center gap-2.5">
          <span className="cb-point text-[var(--cb-az)]" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14px]">
              {p.tiers ?? p.libelle ?? t("cab.queue.sansEcriture")} · {p.clientName}
            </span>
            <span className="block text-[12px] text-muted-foreground">
              {t("cab.jour.recueLe", { date: jourDeLEcriture(p.envoyeeLe, locale) })}
            </span>
          </span>
          <Link
            to="/cabinet/piece/$pieceId"
            params={{ pieceId: p.pieceId }}
            className="cb-bouton"
            data-petit=""
          >
            {t("cab.jour.ouvrir")}
          </Link>
        </div>
      ))}
    </section>
  );
}

/** Les échéances des trente prochains jours, rassemblées par obligation et par jour. */
export function EcheancesProches({
  echeances,
  lecture,
  nomDuClient,
}: {
  echeances: Echeance[];
  /** La lecture dont elles viennent : « aucune » ne se dit qu'une fois lue. */
  lecture: LectureSuivie & { isLoading: boolean; data?: unknown };
  nomDuClient: (tenantId: string) => string;
}) {
  const { t, locale } = useI18n();
  const groupes = new Map<string, { label: string; dueDate: string; clients: string[] }>();
  for (const e of echeances) {
    const cle = `${e.dueDate}|${e.label}`;
    const g = groupes.get(cle) ?? { label: e.label, dueDate: e.dueDate, clients: [] };
    g.clients.push(nomDuClient(e.tenantId));
    groupes.set(cle, g);
  }
  const lignes = [...groupes.values()].slice(0, 5);
  return (
    <section className="cb-carte cb-bloc">
      <header>
        <h2>{t("cab.jour.echeances")}</h2>
        <Link to="/cabinet/echeances" className="cb-lien">
          {t("cab.jour.calendrier")}
        </Link>
      </header>
      <LectureEnEchec lectures={[lecture]} ou={OU} surface="comptabilite" />
      {lecture.isLoading ? (
        <p role="status" className="text-[13px] text-muted-foreground">
          {t("common.loading")}
        </p>
      ) : lecture.isError && lecture.data === undefined ? null : lignes.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{t("cab.today.echeances.none")}</p>
      ) : (
        lignes.map((g) => (
          <div key={`${g.dueDate}|${g.label}`} className="flex items-center gap-3">
            <span className="cb-echeance-jour" dir="ltr">
              {new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit" }).format(
                new Date(`${g.dueDate.slice(0, 10)}T00:00:00`),
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px]">{g.label}</span>
              <span className="block truncate text-[12px] text-muted-foreground">
                {g.clients.length > 1
                  ? t("cab.jour.clients", { count: g.clients.length })
                  : g.clients[0]}
              </span>
            </span>
          </div>
        ))
      )}
    </section>
  );
}
