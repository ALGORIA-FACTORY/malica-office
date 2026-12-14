/**
 * Affecter un dossier à un collaborateur, dans la fenêtre de côté de la page Équipe.
 *
 * Malica rédige le briefing depuis les faits du dossier ; l'expert relit et complète. La base
 * tranche (`collab.assign`, `collab.desaffecter`) ; rien ne s'efface (R7) : une affectation
 * retirée reste au journal comme passée.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { useState } from "react";

import { useCabinet } from "@/components/malica/cabinet-context";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { office } from "@/verticals/malica-office/composition";
import type { Assignment, CabinetMember, ClientSummary } from "@malica/socle/ports/repositories";

const OU = "components/malica/affecter-un-dossier";

export function AffecterUnDossier({
  mandats,
  membres,
  affectations,
  client: clientInitial = "",
  collaborateur: collabInitial = "",
}: {
  mandats: readonly ClientSummary[];
  membres: readonly CabinetMember[];
  affectations: readonly Assignment[];
  client?: string;
  collaborateur?: string;
}) {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();
  const [clientId, setClientId] = useState(clientInitial);
  const [userId, setUserId] = useState(collabInitial);
  const [briefing, setBriefing] = useState("");
  const [erreur, setErreur] = useState<string | null>(null);
  const [fait, setFait] = useState<"affecte" | "retire" | null>(null);
  const nomDe = (m: CabinetMember) => m.nom ?? m.email;

  const rafraichir = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["cab-assignments", org.id] }),
      // La file du jour porte le collaborateur de chaque dossier : elle change aussi.
      qc.invalidateQueries({ queryKey: ["cab-queue", org.id] }),
    ]);

  const redaction = useMutation({
    mutationFn: () =>
      office().malica.redigerLeBriefing({
        cabinetId: org.id,
        clientId,
        collaborateur: membres.find((m) => m.userId === userId)?.email ?? "",
        langue: locale,
      }),
    onSuccess: (r) => {
      setErreur(null);
      setBriefing(r.texte);
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("cab.pil.affecter.rediger.erreur"))),
  });
  const affecter = useMutation({
    mutationFn: () =>
      office().collab.assign({
        cabinetTenantId: org.id,
        clientTenantId: clientId,
        collaboratorId: userId,
        briefing: briefing.trim() || null,
      }),
    onSuccess: async () => {
      setErreur(null);
      setFait("affecte");
      setBriefing("");
      await rafraichir();
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });
  // Le collaborateur qui tient le dossier choisi : on peut lui retirer le dossier.
  const affecteA = clientId
    ? affectations.find((a) => a.active && a.clientTenantId === clientId)
    : undefined;
  const desaffecter = useMutation({
    mutationFn: () =>
      office().collab.desaffecter({ cabinetTenantId: org.id, clientTenantId: clientId }),
    onSuccess: async () => {
      setErreur(null);
      setFait("retire");
      await rafraichir();
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  return (
    <form
      id="affecter"
      onSubmit={(e) => {
        e.preventDefault();
        if (clientId && userId) affecter.mutate();
      }}
      className="cb-formulaire"
    >
      <label className="cb-champ-bloc">
        <span>{t("cab.pil.affecter.client")}</span>
        <select value={clientId} onChange={(e) => setClientId(e.target.value)} required>
          <option value="">—</option>
          {mandats.map((c) => (
            <option key={c.tenantId} value={c.tenantId}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <label className="cb-champ-bloc">
        <span>{t("cab.pil.affecter.collab")}</span>
        <select value={userId} onChange={(e) => setUserId(e.target.value)} required>
          <option value="">—</option>
          {membres.map((m) => (
            <option key={m.userId} value={m.userId}>
              {nomDe(m)}
            </option>
          ))}
        </select>
      </label>
      <label className="cb-champ-bloc">
        <span>{t("cab.pil.affecter.briefing")}</span>
        <textarea value={briefing} onChange={(e) => setBriefing(e.target.value)} rows={6} />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="cb-bouton"
          disabled={!clientId || !userId || redaction.isPending}
          onClick={() => redaction.mutate()}
        >
          <Sparkles size={14} aria-hidden />
          {redaction.isPending
            ? t("cab.pil.affecter.rediger.attente")
            : t("cab.pil.affecter.rediger")}
        </button>
        <button
          type="submit"
          className="cb-bouton"
          data-plein
          disabled={!clientId || !userId || affecter.isPending}
        >
          {t("cab.pil.affecter.submit")}
        </button>
      </div>
      {redaction.isSuccess && briefing ? (
        <p className="cb-note" data-ton="ok">
          {t("cab.pil.affecter.redige")}
        </p>
      ) : null}
      {affecteA ? (
        <div className="flex flex-wrap items-center gap-3 text-[13px] text-[var(--cb-t2)]">
          <span>
            {t("cab.pil.affecter.actuel", {
              email: (() => {
                const m = membres.find((x) => x.userId === affecteA.collaboratorId);
                return m ? nomDe(m) : "—";
              })(),
            })}
          </span>
          <button
            type="button"
            className="cb-bouton"
            data-petit
            disabled={desaffecter.isPending}
            onClick={() => desaffecter.mutate()}
          >
            {t("cab.pil.affecter.retirer")}
          </button>
        </div>
      ) : null}
      {fait ? (
        <p role="status" className="cb-note" data-ton="ok">
          {t(fait === "affecte" ? "cab.pil.affecter.fait" : "cab.pil.affecter.retire")}
        </p>
      ) : null}
      {erreur ? (
        <p role="alert" className="cb-note" data-ton="ko">
          {erreur}
        </p>
      ) : null}
    </form>
  );
}
