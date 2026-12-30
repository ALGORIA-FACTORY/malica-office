/**
 * Les sources d'une réponse, en bas, rangées par origine ; et le panneau qui ouvre celle qu'on
 * touche : le texte de loi entier, le passage cité surligné, et ce qui l'a changé.
 */
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useSuperposition } from "@/hooks/use-superposition";
import { useI18n, type MessageKey } from "@/i18n";
import { origineDe, type OrigineDeSource, type SourceNumerotee } from "@/lib/citations-de-reponse";
import { jourDeLaPiece } from "@/lib/lisible";
import { passagesCites } from "@/lib/passages-cites";
import { office } from "@/verticals/malica-office/composition";

type Espace = "pme" | "cabinet";

const ORIGINES: Record<OrigineDeSource, MessageKey> = {
  corpus: "pme.assistant.origine.corpus",
  internet: "pme.assistant.origine.internet",
  dossier: "pme.assistant.origine.dossier",
  calcul: "pme.assistant.origine.calcul",
  connaissances: "pme.assistant.origine.connaissances",
};

const PIECE = {
  pme: "/pme/piece/$pieceId",
  cabinet: "/cabinet/piece/$pieceId",
} as const;

/** Au-delà, chaque origine ne montre que ses premières sources, et un geste ouvre le reste. */
const TOUTES_MONTREES = 6;
const PREMIERES = 3;

export function SourcesDeMalica({
  sources,
  espace,
  ouverte,
  surOuvrir,
}: {
  sources: readonly SourceNumerotee[];
  espace: Espace;
  ouverte: number | null;
  surOuvrir: (numero: number) => void;
}) {
  const { t } = useI18n();
  const [depliees, setDepliees] = useState<ReadonlySet<OrigineDeSource>>(new Set());
  const groupes = new Map<OrigineDeSource, SourceNumerotee[]>();
  for (const s of sources) {
    const origine = origineDe(s.source);
    groupes.set(origine, [...(groupes.get(origine) ?? []), s]);
  }
  return (
    <div className="sources" role="group" aria-label={t("pme.assistant.sources")}>
      {[...groupes].map(([origine, siennes]) => {
        const replie =
          sources.length > TOUTES_MONTREES &&
          siennes.length > PREMIERES + 1 &&
          !depliees.has(origine);
        const [premiere, ...suivantes] = (replie ? siennes.slice(0, PREMIERES) : siennes).map(
          (s) => (
            <Puce
              key={s.source.cle}
              {...s}
              espace={espace}
              ouverte={ouverte === s.numero}
              surOuvrir={surOuvrir}
            />
          ),
        );
        return [
          <span key={origine} className="origine">
            <span>{t(ORIGINES[origine])}</span>
            {premiere}
          </span>,
          ...suivantes,
          replie ? (
            <button
              key={`${origine}-suite`}
              type="button"
              className="puce"
              onClick={() => setDepliees((d) => new Set([...d, origine]))}
            >
              {t("common.toutVoir")} ({siennes.length})
            </button>
          ) : null,
        ];
      })}
    </div>
  );
}

/** Une pièce ou une page s'ouvre d'un geste ; le reste se lit dans le panneau. */
function Puce({
  numero,
  source,
  espace,
  ouverte,
  surOuvrir,
}: SourceNumerotee & { espace: Espace; ouverte: boolean; surOuvrir: (numero: number) => void }) {
  const contenu = (
    <>
      <b>{numero}</b>
      {source.titre}
    </>
  );
  if (source.genre === "piece" && source.objetId)
    return (
      <Link className="puce" to={PIECE[espace]} params={{ pieceId: source.objetId }}>
        {contenu}
      </Link>
    );
  if (source.genre === "web" && source.url)
    // Une page trouvée sur internet : elle s'ouvre ailleurs, sans rien dire d'où l'on vient.
    return (
      <a className="puce" href={source.url} target="_blank" rel="noopener noreferrer nofollow">
        {contenu}
      </a>
    );
  return (
    <button type="button" className="puce" aria-pressed={ouverte} onClick={() => surOuvrir(numero)}>
      {contenu}
    </button>
  );
}

/**
 * Le panneau d'une source : à côté de la conversation sur un ordinateur, par-dessus sur un
 * téléphone. La conversation reste lisible et cliquable ; `Échap` et le retour le ferment.
 */
export function PanneauDeLaSource({
  source,
  espace,
  fermer,
}: {
  source: SourceNumerotee["source"];
  espace: Espace;
  fermer: () => void;
}) {
  const { t } = useI18n();
  const bouton = useRef<HTMLButtonElement>(null);
  useSuperposition(true, fermer);
  useEffect(() => {
    bouton.current?.focus();
  }, [source.cle]);
  return createPortal(
    <aside className="panneau-de-source" aria-label={source.titre}>
      <header>
        <div>
          <small>{t(ORIGINES[origineDe(source)])}</small>
          <h2>{source.titre}</h2>
        </div>
        <button ref={bouton} type="button" aria-label={t("common.fermer")} onClick={fermer}>
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </header>
      {source.article?.lecture && source.article.numero ? (
        <TexteDeLoi
          extrait={source.extrait ?? ""}
          article={{ ...source.article, numero: source.article.numero }}
          lecture={source.article.lecture}
          espace={espace}
        />
      ) : (
        <p className="texte">{source.extrait}</p>
      )}
      {source.genre === "piece" && source.objetId ? (
        <Link className="suite" to={PIECE[espace]} params={{ pieceId: source.objetId }}>
          {t("pme.assistant.source.ouvrirLaPiece")}
        </Link>
      ) : null}
      {source.genre === "web" && source.url ? (
        <a className="suite" href={source.url} target="_blank" rel="noopener noreferrer nofollow">
          {t("pme.assistant.source.ouvrirLaPage")}
        </a>
      ) : null}
    </aside>,
    document.querySelector("[data-surface]") ?? document.body,
  );
}

/** L'article dans la version du jour de la réponse. Tant qu'il n'est pas lu, le passage cité seul. */
function TexteDeLoi({
  extrait,
  article,
  lecture,
  espace,
}: {
  extrait: string;
  article: { corpus: string; numero: string; validFrom: string | null; etat?: string };
  lecture: { jurisdiction: string; jour: string };
  espace: Espace;
}) {
  const { t, locale } = useI18n();
  const texte = useInfiniteQuery({
    queryKey: ["texte-du-corpus", lecture, article.corpus, article.numero],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      office().corpus.ouvrirLeTexte({
        ...lecture,
        corpus: article.corpus,
        numero: article.numero,
        partie: pageParam,
      }),
    getNextPageParam: (lu) => (lu && lu.partie < lu.parties ? lu.partie + 1 : undefined),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const passage = texte.data?.pages[0]?.passage;
  const changements = passage?.lecture?.changements ?? [];
  const codes = [...new Set(changements.map((c) => c.corpus))];
  const noms = useQuery({
    queryKey: ["noms-des-corpus", codes],
    queryFn: () => office().conseil.nomsDesCorpus(codes),
    enabled: codes.length > 0,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const cite = useRef<HTMLElement>(null);
  const entier = texte.data?.pages.map((p) => p?.passage.texte ?? "").join("");
  const morceaux = entier ? passagesCites(entier, extrait) : null;
  const lu = entier !== undefined;
  // Entre accolades : ce geste rend une promesse, qui n'est pas un nettoyage.
  useEffect(() => {
    void cite.current?.scrollIntoView?.({ block: "center" });
  }, [lu]);

  const depuis = passage?.validFrom ?? article.validFrom;
  const nomDuTexte = (c: { corpus: string; numero: string }) =>
    t("pme.assistant.source.article", {
      texte: noms.data?.[c.corpus] ?? c.corpus,
      numero: c.numero,
    });
  const premierCite = morceaux?.findIndex((m) => m.cite);
  return (
    <>
      {morceaux ? null : <blockquote className="texte">{extrait}</blockquote>}
      <LectureEnEchec
        lectures={[texte, noms]}
        ou="malica : texte de la source"
        surface={espace === "pme" ? "societe" : "comptabilite"}
      />
      {entier ? (
        <div
          className="texte"
          dir={passage?.langue === "ar" ? "rtl" : "ltr"}
          lang={passage?.langue === "ar" ? "ar" : "fr"}
        >
          {morceaux
            ? morceaux.map((m, i) =>
                m.cite ? (
                  <mark key={i} ref={i === premierCite ? cite : undefined}>
                    {m.texte}
                  </mark>
                ) : (
                  m.texte
                ),
              )
            : entier}
        </div>
      ) : texte.isPending ? (
        <p className="lit" role="status">
          {t("common.loading")}
        </p>
      ) : null}
      {texte.hasNextPage ? (
        <button
          type="button"
          className="suite"
          disabled={texte.isFetchingNextPage}
          onClick={() => void texte.fetchNextPage()}
        >
          {t("common.lireLaSuite")}
        </button>
      ) : null}
      <ol className="histoire">
        {depuis ? (
          <li>
            <b>{jourDeLaPiece(depuis, locale)}</b>
            {t("pme.assistant.source.depuis")}
          </li>
        ) : null}
        {noms.isLoading
          ? null
          : changements.map((c) => (
              <li key={`${c.corpus} ${c.numero}`}>
                {c.effetLe ? <b>{jourDeLaPiece(c.effetLe, locale)}</b> : null}
                {t(c.aVenir ? "pme.assistant.source.aVenir" : "pme.assistant.source.modifie", {
                  texte: nomDuTexte(c),
                })}
              </li>
            ))}
        {article.etat ? (
          <li>
            <b>{article.etat}</b>
          </li>
        ) : null}
      </ol>
    </>
  );
}
