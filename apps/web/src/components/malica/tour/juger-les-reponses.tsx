/**
 * Tour › Parler à Malica : poser une question d'essai et juger la réponse, puis lire en nombres ce que
 * valent les réponses des trente derniers jours (maquette approuvée le 25 décembre 2026).
 *
 * La question d'essai est posée depuis une organisation dont l'opérateur est membre : la tour n'ouvre pas la
 * conversation d'un client. Les comptes ne portent ni question, ni réponse, ni société.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { ReponseDeMalica } from "@/components/malica/conversation-malica";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useConversationMalica } from "@/hooks/use-conversation-malica";
import { useGesteUnique } from "@/hooks/use-geste-unique";
import { useMesEspaces } from "@/hooks/use-mes-espaces";
import { useI18n } from "@/i18n";
import { quantite } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";

import { BOUTON, CARTE, CHAMP, SECONDAIRE, TEXTE, TITRE, OU, useRetour } from "./commun";
import { BandeauDeChiffres, PuceDeFiltre, Tableau } from "./ui";

const CLE = ["tour-qualite-assistant"] as const;
const VERDICTS = ["juste", "faux"] as const;

export function JugerUneReponse() {
  const { t } = useI18n();
  const { organisations, pmeOrgs, cabinetOrgs } = useMesEspaces();
  const essai = pmeOrgs[0] ?? cabinetOrgs[0] ?? null;
  return (
    <section className={CARTE}>
      <h2 className={TITRE}>{t("tour.juger.titre")}</h2>
      <LectureEnEchec lectures={[organisations]} ou={`${OU}/juger-les-reponses`} />
      {essai ? (
        <LEssai tenantId={essai.id} espace={essai.kind === "cabinet" ? "cabinet" : "pme"} />
      ) : organisations.isSuccess ? (
        <p className={TEXTE}>{t("tour.juger.sansOrganisation")}</p>
      ) : null}
    </section>
  );
}

function LEssai({ tenantId, espace }: { tenantId: string; espace: "pme" | "cabinet" }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const { tours, enCours, envoyer, nouveau, panneau } = useConversationMalica(tenantId);
  const { retour, setRetour, echec, classe, role } = useRetour();
  const [question, setQuestion] = useState("");
  const [verdict, setVerdict] = useState<(typeof VERDICTS)[number] | null>(null);
  const [attendu, setAttendu] = useState("");
  const reponse = tours.at(-1)?.role === "assistant" ? tours.at(-1)! : null;
  const messageId = reponse && !reponse.enCours ? reponse.messageId : undefined;

  const demander = (q: string) => {
    setRetour(null);
    setVerdict(null);
    setAttendu("");
    void envoyer(q);
  };
  const juger = useGesteUnique({
    mutationFn: (v: { messageId: string; verdict: "juste" | "faux" }) =>
      office().conversations.juger({
        tenantId,
        ...v,
        attendu: v.verdict === "faux" ? attendu.trim() || null : null,
      }),
    onSuccess: async () => {
      setRetour(t("tour.fait"));
      setQuestion("");
      setVerdict(null);
      setAttendu("");
      nouveau();
      await qc.invalidateQueries({ queryKey: CLE });
    },
    onError: echec,
  });

  return (
    <>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (question.trim() !== "" && !enCours) demander(question);
        }}
      >
        <label className="min-w-[16rem] flex-1 space-y-1 text-[12.5px]">
          <span>{t("tour.juger.question")}</span>
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            className={`${CHAMP} min-h-[44px] w-full`}
          />
        </label>
        <button
          type="submit"
          disabled={question.trim() === "" || enCours}
          className={`${SECONDAIRE} min-h-[44px]`}
        >
          {t("tour.juger.demander")}
        </button>
      </form>
      {reponse ? (
        <div className="space-y-2 border-t border-border pt-3 text-[14px]" data-reponse-d-essai>
          <ReponseDeMalica
            tour={reponse}
            tenantId={tenantId}
            espace={espace}
            panneau={panneau}
            surSuggestion={(q) => {
              setQuestion(q);
              demander(q);
            }}
          />
        </div>
      ) : null}
      {messageId ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (verdict) juger.mutate({ messageId, verdict });
          }}
        >
          {VERDICTS.map((v) => (
            <PuceDeFiltre
              key={v}
              libelle={t(`tour.juger.${v}`)}
              actif={verdict === v}
              onClick={() => setVerdict(v)}
            />
          ))}
          {verdict === "faux" ? (
            <label className="min-w-[14rem] flex-1 space-y-1 text-[12.5px]">
              <span>{t("tour.juger.attendue")}</span>
              <input
                value={attendu}
                onChange={(e) => setAttendu(e.target.value)}
                className={`${CHAMP} min-h-[44px] w-full`}
              />
            </label>
          ) : null}
          <button
            type="submit"
            disabled={verdict === null || juger.isPending}
            className={`${BOUTON} min-h-[44px]`}
          >
            {t("tour.enregistrer")}
          </button>
        </form>
      ) : null}
      {retour ? (
        <p role={role} className={classe}>
          {retour}
        </p>
      ) : null}
    </>
  );
}

function useQualite() {
  const { locale } = useI18n();
  const lecture = useQuery({ queryKey: CLE, queryFn: () => office().tour.qualiteDeLAssistant() });
  return { lecture, data: lecture.data, n: (v: number) => quantite(String(v), locale) };
}

export function LaQualiteDesReponses() {
  const { t } = useI18n();
  const { lecture, data, n } = useQualite();
  return (
    <section className={CARTE}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className={TITRE}>{t("tour.qualite.titre")}</h2>
        <p className={TEXTE}>{t("tour.qualite.periode")}</p>
      </div>
      <LectureEnEchec lectures={[lecture]} ou={`${OU}/juger-les-reponses`} />
      {data ? (
        <BandeauDeChiffres
          chiffres={[
            {
              cle: "jugees",
              libelle: t("tour.qualite.jugees"),
              valeur: n(data.justes + data.fausses),
            },
            { cle: "justes", libelle: t("tour.qualite.justes"), valeur: n(data.justes) },
            {
              cle: "fausses",
              libelle: t("tour.qualite.fausses"),
              valeur: n(data.fausses),
              ton: "stop",
            },
          ]}
        />
      ) : null}
    </section>
  );
}

export function LesControlesAutomatiques() {
  const { t } = useI18n();
  const { lecture, data, n } = useQualite();
  return (
    <section className={CARTE}>
      <h2 className={TITRE}>{t("tour.controles.titre")}</h2>
      <LectureEnEchec lectures={[lecture]} ou={`${OU}/juger-les-reponses`} />
      {data ? (
        <Tableau
          legende={t("tour.controles.titre")}
          colonnes={[
            { libelle: t("tour.controles.col.fait") },
            { libelle: t("tour.controles.col.reponses"), fin: true },
          ]}
        >
          {(["retirer", "completer", "signaler"] as const).map((suite) => (
            <tr key={suite} data-controle={suite}>
              <td>{t(`tour.controles.${suite}`)}</td>
              <td className="num text-end">{n(data.controles[suite] ?? 0)}</td>
            </tr>
          ))}
        </Tableau>
      ) : null}
      <p className={TEXTE}>{t("tour.controles.aide")}</p>
    </section>
  );
}
