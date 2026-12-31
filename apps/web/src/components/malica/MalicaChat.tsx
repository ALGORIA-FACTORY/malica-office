/**
 * Le fil de Malica. Aucun texte pré-écrit, aucune simulation : chaque réponse
 * vient de l'assistant (`/malica/assistant`), journalisée dans
 * `agents.agent_runs` avec son coût et sa latence — qui restent au serveur.
 *
 * ============================================================ LES FILS GARDÉS
 *
 * Une conversation survit au rechargement : elle vit en base, elle porte un
 * titre que Malica propose au premier échange, et elle n'appartient qu'à la
 * personne qui l'a écrite — c'est la RLS qui le tient, pas cet écran.
 *
 * L'historique ne remonte plus d'ici vers le serveur. On envoie l'identifiant
 * du fil ; le serveur relit ce que la base l'autorise à relire. Un fil composé
 * par le navigateur serait un fil qu'on peut forger.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { ReponseDeMalica } from "@/components/malica/conversation-malica";
import {
  QuestionsFermeesAuCabinet,
  QuestionsRestantes,
} from "@/components/malica/questions-a-malica";
import { useConversationMalica } from "@/hooks/use-conversation-malica";
import { useJugement } from "@/hooks/use-jugement";
import { useQuestionsAMalica } from "@/hooks/use-questions-a-malica";
import { useI18n } from "@/i18n";
import { sansCoupure } from "@/lib/ecriture-de-la-reponse";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { cn } from "@/lib/utils";
import { office } from "@/verticals/malica-office/composition";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";

const OU = "components/malica/MalicaChat";

/** Un geste du fil qui n'a pas abouti. */
function EchecDuGeste({ erreur }: { erreur: unknown }) {
  const { t } = useI18n();
  if (!erreur) return null;
  return (
    <p role="alert" className="text-[11.5px] leading-snug text-signal-stop">
      {texteDeLErreur(erreur, OU, t("common.error"))}
    </p>
  );
}

/** Un verdict par message et par personne : on juge, on ne vote pas. */
function JugerLaReponse({ tenantId, messageId }: { tenantId: string; messageId: string }) {
  const { t } = useI18n();
  const { donne, juger, enCours, erreur } = useJugement(tenantId, messageId);
  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-border pt-2">
      <span className="text-[11px] text-muted-foreground">
        {t(donne ? `malica.juge.merci.${donne}` : "malica.juge.invite")}
      </span>
      {donne
        ? null
        : (["juste", "faux"] as const).map((verdict) => (
            <button
              key={verdict}
              type="button"
              disabled={enCours}
              onClick={() => juger(verdict)}
              className="border border-border px-2 py-0.5 text-[11px] hover:bg-accent disabled:opacity-40"
            >
              {t(`malica.juge.${verdict}`)}
            </button>
          ))}
      <EchecDuGeste erreur={erreur} />
    </div>
  );
}

export function MalicaChat({
  tenantId,
  pieceId,
  placeholder,
  className,
  technique = false,
}: {
  tenantId: string | null | undefined;
  pieceId?: string | null;
  placeholder?: string;
  className?: string;
  /**
   * Le pouce du comptable : juger une réponse juste ou fausse, pour la banque
   * de cas.
   *
   * Le modèle, ses jetons, sa latence et son coût ne s'affichent plus ici : ils
   * ne quittent pas le serveur (journal des agents, lisible de la tour). Un
   * dirigeant de PME n'a rien à faire de « deepseek-reasoner · 8609 jetons »,
   * et le cabinet le lit là où il se lit.
   *
   * Fermé par défaut : la surface qui en a besoin le demande.
   */
  technique?: boolean;
}) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();

  const conversation = useConversationMalica(tenantId);
  const { tours: turns, filId, enCours } = conversation;
  const { solde, epuisees } = useQuestionsAMalica(tenantId);
  const fermee = epuisees && !enCours;
  const [draft, setDraft] = useState("");
  const [vue, setVue] = useState<"fil" | "liste">("fil");
  // Deux gestes pour effacer : le premier demande, le second exécute. Un fil
  // supprimé ne se retrouve pas, et un seul tap n'est pas une décision.
  const [aEffacer, setAEffacer] = useState<string | null>(null);
  const [enRenommage, setEnRenommage] = useState<string | null>(null);
  const [nouveauTitre, setNouveauTitre] = useState("");
  const listRef = useRef<HTMLDivElement>(null);

  const fils = useQuery({
    queryKey: ["malica-fils", tenantId],
    queryFn: () => office().conversations.lister(tenantId!),
    enabled: !!tenantId,
  });

  const titreCourant = fils.data?.find((f) => f.id === filId)?.titre ?? "";

  const reprise = useMutation({
    mutationFn: (id: string) => office().conversations.ouvrir(id),
    onSuccess: (messages, id) => {
      conversation.reprendre(id, messages);
      setVue("fil");
      requestAnimationFrame(() => listRef.current?.scrollTo({ top: 1e6 }));
    },
  });

  const renommage = useMutation({
    mutationFn: (v: { conversationId: string; titre: string }) =>
      office().conversations.renommer(v),
    onSuccess: () => {
      setEnRenommage(null);
      void qc.invalidateQueries({ queryKey: ["malica-fils", tenantId] });
    },
  });

  const effacement = useMutation({
    mutationFn: (id: string) => office().conversations.supprimer(id),
    onSuccess: (_r, id) => {
      setAEffacer(null);
      if (id === filId) conversation.nouveau();
      void qc.invalidateQueries({ queryKey: ["malica-fils", tenantId] });
    },
  });

  // Changer de dossier change de fils : garder l'ancien à l'écran montrerait
  // les questions d'une société pendant qu'on en regarde une autre.
  const { nouveau } = conversation;
  useEffect(() => {
    nouveau();
    setVue("fil");
  }, [tenantId, nouveau]);

  /** Un seul échec à la fois sous la liste : celui du dernier geste. */
  const oublierLesEchecs = () => {
    reprise.reset();
    renommage.reset();
    effacement.reset();
  };

  function renommer(conversationId: string) {
    oublierLesEchecs();
    renommage.mutate({ conversationId, titre: nouveauTitre.trim() });
  }

  function submit() {
    const q = draft.trim();
    if (!q || enCours) return;
    setDraft("");
    poser(q);
  }

  function poser(q: string) {
    if (fermee) return;
    void conversation.envoyer(q, pieceId ? [pieceId] : []).then(() => {
      void qc.invalidateQueries({ queryKey: ["malica-fils", tenantId] });
      requestAnimationFrame(() => listRef.current?.scrollTo({ top: 1e6 }));
    });
  }

  function nouveauFil() {
    conversation.nouveau();
    setVue("fil");
  }

  const dateCourte = (iso: string) =>
    new Intl.DateTimeFormat(langueDesNombres(locale), { day: "2-digit", month: "short" }).format(
      new Date(iso),
    );

  /* ------------------------------------------------------------- la liste */
  if (vue === "liste") {
    return (
      <div className={cn("flex min-h-0 flex-col gap-3", className)}>
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
            {t("malica.fils.titre")}
          </p>
          <button
            type="button"
            onClick={() => setVue("fil")}
            className="border border-border px-2 py-1 text-[11px] hover:bg-accent"
          >
            {t("malica.fils.retour")}
          </button>
        </div>

        <LectureEnEchec lectures={[fils]} ou={OU} surface="comptabilite" />
        <EchecDuGeste erreur={reprise.error ?? renommage.error ?? effacement.error} />
        <div className="max-h-[42vh] min-h-0 space-y-2 overflow-y-auto">
          {fils.isPending ? (
            <p className="text-[12px] text-muted-foreground">{t("common.loading")}</p>
          ) : fils.isError && !fils.data ? null : (fils.data ?? []).length === 0 ? (
            <p className="text-[12px] leading-relaxed text-muted-foreground">
              {t("malica.fils.vide")}
            </p>
          ) : (
            (fils.data ?? []).map((f) => (
              <div key={f.id} className="border border-border px-3 py-2">
                {enRenommage === f.id ? (
                  <div className="flex items-center gap-2">
                    <input
                      value={nouveauTitre}
                      onChange={(e) => setNouveauTitre(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && nouveauTitre.trim()) {
                          renommer(f.id);
                        }
                        if (e.key === "Escape") setEnRenommage(null);
                      }}
                      aria-label={t("malica.fils.renommer")}
                      autoFocus
                      className="min-h-[30px] w-full border-b border-border bg-transparent text-[12.5px] outline-none"
                    />
                    <button
                      type="button"
                      disabled={!nouveauTitre.trim() || renommage.isPending}
                      onClick={() => renommer(f.id)}
                      className="flex-none border border-border px-2 py-1 text-[11px] disabled:opacity-40"
                    >
                      {t("malica.fils.valider")}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      oublierLesEchecs();
                      reprise.mutate(f.id);
                    }}
                    className="block w-full text-start"
                  >
                    <span className="block text-[13px] font-medium">
                      {f.titre || t("malica.fils.sansTitre")}
                    </span>
                    <span className="mt-0.5 block text-[11px] text-muted-foreground">
                      {dateCourte(f.updatedAt)} · {t("malica.fils.messages", { count: f.messages })}
                    </span>
                  </button>
                )}

                {aEffacer === f.id ? (
                  <div className="mt-2 flex items-center gap-2 border-t border-border pt-2">
                    <p className="min-w-0 flex-1 text-[11.5px] leading-snug">
                      {t("malica.fils.confirmer")}
                    </p>
                    <button
                      type="button"
                      onClick={() => setAEffacer(null)}
                      className="flex-none border border-border px-2 py-1 text-[11px]"
                    >
                      {t("common.cancel")}
                    </button>
                    <button
                      type="button"
                      disabled={effacement.isPending}
                      onClick={() => {
                        oublierLesEchecs();
                        effacement.mutate(f.id);
                      }}
                      className="flex-none border border-signal-stop px-2 py-1 text-[11px] text-signal-stop disabled:opacity-40"
                    >
                      {t("malica.fils.supprimer")}
                    </button>
                  </div>
                ) : enRenommage === f.id ? null : (
                  <div className="mt-2 flex gap-3 border-t border-border pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        setEnRenommage(f.id);
                        setNouveauTitre(f.titre);
                      }}
                      className="text-[11px] text-muted-foreground underline decoration-dotted underline-offset-4"
                    >
                      {t("malica.fils.renommer")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setAEffacer(f.id)}
                      className="text-[11px] text-muted-foreground underline decoration-dotted underline-offset-4"
                    >
                      {t("malica.fils.supprimer")}
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        <button
          type="button"
          onClick={nouveauFil}
          className="min-h-[36px] border border-foreground bg-foreground text-[12px] font-medium text-background"
        >
          {t("malica.fils.nouveau")}
        </button>
      </div>
    );
  }

  /* ---------------------------------------------------------------- le fil */
  return (
    <div className={cn("flex min-h-0 flex-col gap-3", className)}>
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 truncate text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
          {titreCourant || t("malica.fils.enCours")}
        </p>
        <span className="flex flex-none gap-1.5">
          {turns.length > 0 ? (
            <button
              type="button"
              onClick={nouveauFil}
              className="border border-border px-2 py-1 text-[11px] hover:bg-accent"
            >
              {t("malica.fils.nouveau")}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => setVue("liste")}
            className="border border-border px-2 py-1 text-[11px] hover:bg-accent"
          >
            {t("malica.fils.voir")}
          </button>
        </span>
      </div>

      <div ref={listRef} className="max-h-[42vh] min-h-0 space-y-3 overflow-y-auto">
        {turns.length === 0 && !fermee ? (
          <p className="text-[12px] leading-relaxed text-muted-foreground">
            {t("malica.chat.intro")}
          </p>
        ) : null}
        {turns.map((turn, i) => (
          <div
            key={`${conversation.ouverture}-${i}`}
            className={cn(
              "border border-border px-3 py-2 text-[12.5px] leading-relaxed",
              turn.role === "user" ? "bg-muted/40" : "bg-card",
            )}
          >
            <p className="mb-1 text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
              {turn.role === "user" ? t("malica.chat.you") : t("malica.chat.her")}
            </p>
            {turn.role === "user" ? (
              <p className="whitespace-pre-wrap">{sansCoupure(turn.contenu)}</p>
            ) : (
              <ReponseDeMalica
                tour={turn}
                tenantId={tenantId ?? ""}
                espace="cabinet"
                panneau={conversation.panneau}
                surSuggestion={poser}
              />
            )}
            {/*
             * Le pouce du comptable. C'est lui qui construit la banque de cas :
             * en quelques semaines d'usage réel, on a les vrais cas — ceux
             * qu'on pose — sans avoir écrit une question à froid.
             */}
            {technique && turn.role === "assistant" && turn.messageId && !turn.enCours ? (
              <JugerLaReponse tenantId={tenantId ?? ""} messageId={turn.messageId} />
            ) : null}
          </div>
        ))}
      </div>

      {fermee && solde ? (
        <p
          role="status"
          className="border border-border px-3 py-2.5 text-[12px] leading-relaxed text-muted-foreground"
        >
          <QuestionsFermeesAuCabinet solde={solde} suite={t("malica.questions.lisibles")} />
        </p>
      ) : (
        <>
          {solde ? (
            <p
              role="status"
              className="text-[12px] text-muted-foreground [&_b]:font-semibold [&_b]:text-foreground"
            >
              <QuestionsRestantes solde={solde} />
            </p>
          ) : null}
          <div className="flex items-center gap-2 border border-border px-2 py-1.5">
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
              }}
              placeholder={placeholder ?? t("malica.chat.placeholder")}
              aria-label={t("malica.chat.placeholder")}
              className="min-h-[36px] w-full bg-transparent text-[12.5px] outline-none placeholder:text-muted-foreground"
            />
            <button
              type="button"
              onClick={submit}
              disabled={enCours || !draft.trim()}
              className="min-h-[32px] border border-border px-2 text-[12px] disabled:opacity-40"
            >
              {t("malica.chat.send")}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
