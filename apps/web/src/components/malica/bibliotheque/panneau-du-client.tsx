/**
 * Le panneau d'un client sous les cartes de la bibliothèque — maquette validée du
 * 13 décembre 2026, planche « Bibliothèque », reprise au pixel le 14 décembre.
 *
 *   — l'en-tête : le client, « Imprimer pour classer », « Journal des sorties », Clients, ×.
 *   — les mois : une carte par mois, deux colonnes ; l'état, le total TTC, les pièces, le
 *     papier à classer ou à marquer, télécharger et imprimer le mois.
 *   — un mois ouvert : ses pièces rangées par dossier (`ref.dossiers`), cochables, avec leur
 *     statut comptable et leur statut papier ; la pièce ouverte, ou le journal des sorties,
 *     à droite.
 *
 * Chaque état a son adresse (client, mois, dossier, pièce, journal) : le retour du
 * navigateur et un lien partagé ramènent au même endroit.
 */
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Check, ChevronLeft, ChevronUp, X } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import { ApercuDePiece } from "@/components/malica/apercu-de-piece";
import { useMarquerClassees } from "@/components/malica/bibliotheque/marquer-classees";
import { PieceOuverte } from "@/components/malica/bibliotheque/piece-ouverte";
import { EmptyState } from "@/components/malica/office-ui";
import { ImprimerLesPieces } from "@/components/malica/imprimer-les-pieces";
import { ImprimerPourClasser } from "@/components/malica/imprimer-pour-classer";
import { JournalDesSorties } from "@/components/malica/journal-des-sorties";
import { useSorties } from "@/hooks/use-sorties";
import { TelechargerDossierComptable } from "@/components/malica/telecharger-dossier-comptable";
import { useDossiers } from "@/hooks/use-dossiers";
import { CLE_DE_LA_BIBLIOTHEQUE } from "@/hooks/use-impression";
import { useI18n, type MessageKey } from "@/i18n";
import {
  etatDu,
  moisDe,
  partDeLEtat,
  partSansMontant,
  rangerLesMois,
  sansMontantAttendu,
  totalDu,
  type EtatDuGroupe,
} from "@/lib/bibliotheque-par-mois";
import { dossierDeLaPiece } from "@/lib/dossiers";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { initialesDe } from "@/lib/initiales";
import { piecesCompteesDe } from "@/lib/lecture";
import { dateEnChiffres, montant } from "@/lib/lisible";
import { MOT_CABINET } from "@/lib/statut";
import { office } from "@/verticals/malica-office/composition";
import { TON_CABINET } from "@malica/socle/statut-d-envoi";
import type {
  ClientSummary,
  DocumentComptable,
  StatutPapier,
} from "@malica/socle/ports/repositories";

const OU = "components/malica/bibliotheque/panneau-du-client";

/** L'adresse d'un état du panneau : le client, puis le mois « AAAA-MM », le dossier, la pièce. */
export interface Niveau {
  client?: string | undefined;
  mois?: string | undefined;
  dossier?: string | undefined;
  piece?: string | undefined;
  journal?: boolean | undefined;
}

/** « 2026-06 » → « Juin 2026 », dans la langue de la personne. */
function nomDuMois(mois: string, locale: string): string {
  const [a, m] = mois.split("-").map(Number) as [number, number];
  const nom = new Date(Date.UTC(a, m - 1, 1)).toLocaleDateString(locale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  return nom.charAt(0).toLocaleUpperCase(locale) + nom.slice(1);
}

/** Le ton et le mot de l'état d'un mois ; `null` : rien à dire. */
const ETAT_DU_MOIS: Record<
  EtatDuGroupe,
  { ton: "am" | "az" | "ok"; mot: MessageKey; motPart?: MessageKey } | null
> = {
  a_valider: {
    ton: TON_CABINET.recue as "am",
    mot: "cab.biblio.etat.aValider",
    motPart: "cab.biblio.etat.aValider.part",
  },
  chez_le_client: {
    ton: TON_CABINET.retournee as "az",
    mot: "cab.biblio.etat.chezLeClient",
    motPart: "cab.biblio.etat.chezLeClient.part",
  },
  pret: { ton: TON_CABINET.validee as "ok", mot: "cab.biblio.etat.pret" },
  neutre: null,
};

/** La pastille du papier d'une pièce, dans une ligne : le mot et son habit. */
const PAPIER: Record<StatutPapier | "aucun", { mot: MessageKey; habit: string }> = {
  aucun: { mot: "cab.biblio.papier.aucun", habit: "aucun" },
  a_classer: { mot: "cab.biblio.papier.aClasser", habit: "a-classer" },
  imprimee: { mot: "cab.biblio.papier.imprimee", habit: "az" },
  classee: { mot: "cab.biblio.papier.classee", habit: "ok" },
};

export function PanneauDuClient({
  client,
  cabinetId,
  niveau,
}: {
  client: ClientSummary;
  cabinetId: string;
  niveau: Niveau;
}) {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const [dit, setDit] = useState<string | null>(null);
  const aller = (n: Omit<Niveau, "client">) =>
    void navigate({
      to: "/cabinet/bibliotheque",
      search: { client: client.tenantId, ...n },
      resetScroll: false,
    });
  /*
   * Le sommaire d'abord : il dit les mois, et si le dossier se restitue d'un coup. Au-delà
   * du plafond de l'API, on ne charge que le mois ouvert (revue de #219).
   */
  const sommaire = useQuery({
    queryKey: ["cab-bibliotheque-sommaire", cabinetId, client.tenantId],
    queryFn: () => office().supervision.moisDuDossier(cabinetId, client.tenantId),
  });
  const complet = sommaire.data
    ? sommaire.data.mois.reduce((n, m) => n + m.documents, 0) <= sommaire.data.plafond
    : false;
  const mois = niveau.mois ?? null;
  const documents = useQuery({
    queryKey: [CLE_DE_LA_BIBLIOTHEQUE, cabinetId, client.tenantId, complet ? null : mois],
    queryFn: () =>
      office().supervision.documents(cabinetId, client.tenantId, complet ? null : mois),
    enabled: sommaire.isSuccess && (complet || mois !== null),
  });
  const sorties = useSorties(cabinetId, client.tenantId);
  const tous = documents.data ?? [];
  const duMois = mois ? tous.filter((d) => moisDe(d) === mois) : tous;
  const perimetre = mois ? nomDuMois(mois, locale) : t("cab.biblio.classer.tout");

  // Échap remonte d'un niveau, hors d'un champ ou d'un dialogue ouvert.
  useEffect(() => {
    if (!mois) return;
    const surEchap = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector("dialog[open]")) return;
      if ((e.target as HTMLElement | null)?.closest("input, textarea, select")) return;
      aller(niveau.piece || niveau.journal ? { mois, dossier: niveau.dossier } : {});
    };
    window.addEventListener("keydown", surEchap);
    return () => window.removeEventListener("keydown", surEchap);
  });

  const enAttente = sommaire.isPending || (documents.isPending && documents.fetchStatus !== "idle");
  const echec = sommaire.error ?? documents.error;
  /** Le journal s'ouvre dans un mois : celui qui est ouvert, sinon le plus récent. */
  const ouvrirLeJournal = () => {
    if (niveau.journal) return aller({ mois: mois ?? undefined, dossier: niveau.dossier });
    const dernier =
      mois ??
      [...(sommaire.data?.mois ?? [])]
        .map((m) => m.mois)
        .sort()
        .at(-1);
    aller({ mois: dernier, dossier: niveau.dossier, journal: true });
  };

  return (
    <>
      <div className="cb-panneau-entete">
        <div className="cb-panneau-tete">
          <span className="cb-ini" aria-hidden>
            {initialesDe(client.name)}
          </span>
          <span className="cb-panneau-nom">
            <h2>{client.name}</h2>
            <span className="num">{client.legalId ?? client.jurisdiction}</span>
          </span>
        </div>
        <div className="cb-panneau-gestes">
          {client.archive ? null : (
            <ImprimerPourClasser
              cabinetId={cabinetId}
              pieces={duMois}
              perimetre={perimetre}
              nom={`${client.name} ${perimetre}`}
              complet={documents.isSuccess}
              onMarquees={(n) => setDit(t("cab.biblio.classer.marquees", { count: n }))}
            />
          )}
          <button
            type="button"
            className="cb-panneau-bouton"
            aria-pressed={niveau.journal === true}
            onClick={ouvrirLeJournal}
          >
            {t("cab.biblio.sortie.journal")}
            {sorties.data ? (
              <span className="cb-panneau-n" data-discret>
                {sorties.data.length}
              </span>
            ) : null}
          </button>
          <button
            type="button"
            className="cb-panneau-bouton"
            onClick={() =>
              document
                .querySelector(".cb-cartes-clients")
                ?.scrollIntoView({ block: "start", behavior: "smooth" })
            }
          >
            <ChevronUp aria-hidden />
            {t("cab.biblio.panneau.clients")}
          </button>
          <Link
            to="/cabinet/bibliotheque"
            search={{}}
            className="cb-panneau-rond"
            aria-label={t("cab.biblio.panneau.fermer")}
            title={t("cab.biblio.panneau.fermer")}
          >
            <X aria-hidden />
          </Link>
        </div>
      </div>
      {client.archive ? (
        <p role="status" className="cb-panneau-annonce" data-ton="am">
          {t("cab.archive.biblio")}
        </p>
      ) : null}
      {dit ? (
        <div role="status" className="cb-panneau-annonce" data-ton="ok">
          <Check aria-hidden />
          <span>{dit}</span>
          <button type="button" onClick={() => setDit(null)} aria-label={t("cab.biblio.fermer")}>
            <X aria-hidden />
          </button>
        </div>
      ) : null}
      {echec ? (
        <p role="alert" className="cb-panneau-annonce" data-ton="ko">
          {texteDeLErreur(echec, OU, t("common.error"))}
        </p>
      ) : enAttente ? (
        <p role="status" className="cb-panneau-annonce">
          {t("common.loading")}
        </p>
      ) : (sommaire.data?.mois.length ?? 0) === 0 ? (
        <div className="cb-panneau-corps">
          <EmptyState>{t("cab.biblio.empty")}</EmptyState>
        </div>
      ) : mois ? (
        <LeMoisOuvert
          client={client}
          cabinetId={cabinetId}
          mois={mois}
          pieces={duMois}
          niveau={niveau}
          aller={aller}
        />
      ) : (
        <LesMois
          client={client}
          cabinetId={cabinetId}
          pieces={complet ? tous : null}
          sommaire={sommaire.data!.mois}
        />
      )}
    </>
  );
}

/** Les mois du client, du plus récent ; un mois sans pièce a sa carte, rouge. */
function LesMois({
  client,
  cabinetId,
  pieces,
  sommaire,
}: {
  client: ClientSummary;
  cabinetId: string;
  /** `null` : un dossier volumineux, dont on ne lit que les comptes du sommaire. */
  pieces: DocumentComptable[] | null;
  sommaire: Array<{ mois: string; n: number }>;
}) {
  const parMois = new Map<string, number>();
  for (const m of sommaire) parMois.set(m.mois, (parMois.get(m.mois) ?? 0) + m.n);
  const cartes: ReactNode[] = [];
  for (const r of rangerLesMois([...parMois.keys()])) {
    if (r.genre === "trou") {
      // Chaque mois sans pièce, du plus récent au plus ancien.
      for (let m = r.du; m >= r.au; m = moisAvant(m))
        cartes.push(<CarteDuMois key={m} client={client} cabinetId={cabinetId} mois={m} />);
      continue;
    }
    cartes.push(
      <CarteDuMois
        key={r.mois}
        client={client}
        cabinetId={cabinetId}
        mois={r.mois}
        pieces={pieces ? pieces.filter((d) => moisDe(d) === r.mois) : undefined}
        compte={parMois.get(r.mois)!}
      />,
    );
  }
  return <ul className="cb-mois-cartes">{cartes}</ul>;
}

function moisAvant(mois: string): string {
  const [a, m] = mois.split("-").map(Number) as [number, number];
  return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, "0")}`;
}

/** La feuille dessinée d'une pièce quand l'aperçu manque : la maquette en montre une. */
function Feuille({ pieceId, petite = false }: { pieceId?: string | undefined; petite?: boolean }) {
  return (
    <span className="cb-feuille" data-petite={petite ? "" : undefined} aria-hidden>
      {pieceId ? <ApercuDePiece pieceId={pieceId} className="cb-feuille-apercu" /> : null}
    </span>
  );
}

function CarteDuMois({
  client,
  cabinetId,
  mois,
  pieces,
  compte = 0,
}: {
  client: ClientSummary;
  cabinetId: string;
  mois: string;
  /** Absent : un mois sans pièce, ou un dossier dont on ne lit que le compte. */
  pieces?: DocumentComptable[] | undefined;
  compte?: number;
}) {
  const { t, locale } = useI18n();
  const { types } = useDossiers();
  const nom = nomDuMois(mois, locale);
  // Les pièces, sans leurs reçus ni documents joints : la règle de la société.
  const n = pieces ? piecesCompteesDe(pieces).length : compte;
  const vide = n === 0;
  const vers = { client: client.tenantId, mois };
  const etat = pieces ? ETAT_DU_MOIS[etatDu(pieces)] : null;
  const part = pieces ? partDeLEtat(pieces) : null;
  const aClasser = pieces?.filter((d) => d.papier === "a_classer").length ?? 0;
  const aMarquer = pieces?.filter((d) => d.papier === "imprimee").length ?? 0;
  return (
    <li className="cb-mois-carte">
      <Link to="/cabinet/bibliotheque" search={vers} aria-label={nom} tabIndex={-1}>
        <Feuille pieceId={pieces?.[0]?.id} />
      </Link>
      <div className="cb-mois-carte-corps">
        <div className="cb-mois-carte-haut">
          <Link to="/cabinet/bibliotheque" search={vers} className="cb-mois-carte-titre">
            {nom}
          </Link>
          {vide ? (
            <span className="cb-mois-etat" data-ton="ko">
              <span className="cb-point" aria-hidden />
              {t("cab.biblio.mois.aucune")}
            </span>
          ) : etat ? (
            <span className="cb-mois-etat" data-ton={etat.ton}>
              <span className="cb-point" aria-hidden />
              {part && etat.motPart ? t(etat.motPart, { n: part.n, total: part.sur }) : t(etat.mot)}
            </span>
          ) : null}
        </div>
        {pieces ? <TotalDuMois pieces={pieces} types={types} vide={vide} /> : null}
        <div className="cb-mois-carte-bas">
          <span className="cb-mois-n">{t("cab.biblio.pieces", { count: n })}</span>
          {aClasser > 0 ? (
            <span className="cb-papier" data-habit="a-classer">
              {t("cab.biblio.papier.n.aClasser", { count: aClasser })}
            </span>
          ) : null}
          {aMarquer > 0 ? (
            <span className="cb-papier" data-habit="az">
              {t("cab.biblio.papier.n.aMarquer", { count: aMarquer })}
            </span>
          ) : null}
          <span className="cb-mois-gestes">
            <TelechargerDossierComptable
              cabinetId={cabinetId}
              clientId={client.tenantId}
              nomClient={`${client.name} ${nom}`}
              pieces={(pieces ?? []).map((d) => d.id)}
              libelle={t("cab.biblio.telechargerMois", { mois: nom })}
              compact
            />
            <ImprimerLesPieces
              cabinetId={cabinetId}
              pieces={(pieces ?? []).map((d) => d.id)}
              portee="dossier"
              nom={`${client.name} ${nom}`}
              titre={`${client.name} · ${nom}`}
              libelle={t("cab.biblio.imprimer.mois", { mois: nom })}
              compact
            />
          </span>
        </div>
      </div>
    </li>
  );
}

/** Le total TTC du mois, ou ce qui manque pour le dire ; jamais additionné de devises. */
function TotalDuMois({
  pieces,
  types,
  vide,
}: {
  pieces: DocumentComptable[];
  types: ReadonlyArray<{ code: string; famille: string; etabliParMalica: boolean }>;
  vide: boolean;
}) {
  const { t, locale } = useI18n();
  // Une pièce qui n'attend pas de montant (note justificative, non comptable) ne compte pas.
  const comptees = pieces.filter(
    (d) => !sansMontantAttendu(types.find((ty) => ty.code === d.type)),
  );
  const total = totalDu(comptees);
  // Une note justificative seule n'a pas de total : rien, plutôt qu'un « 0 » sans devise (15/12).
  if (vide || total.genre === "aucun") return null;
  if (total.genre === "a_saisir") {
    const part = partSansMontant(comptees);
    return (
      <span className="cb-mois-total" data-a-saisir>
        {part
          ? t("cab.biblio.ttcASaisir.part", { n: part.n, total: part.sur })
          : t("cab.biblio.ttcASaisir")}
      </span>
    );
  }
  if (total.genre === "devises")
    return <span className="cb-mois-total cb-mois-devises">{total.devises.join(" · ")}</span>;
  return (
    <span className="cb-mois-total">
      <b className="num">{montant(total.montant, locale)}</b>
      <span>{t("cab.biblio.ttc", { devise: total.devise })}</span>
    </span>
  );
}

/** Un mois ouvert : ses pièces par dossier, cochables ; la pièce ou le journal à droite. */
function LeMoisOuvert({
  client,
  cabinetId,
  mois,
  pieces,
  niveau,
  aller,
}: {
  client: ClientSummary;
  cabinetId: string;
  mois: string;
  pieces: DocumentComptable[];
  niveau: Niveau;
  aller: (n: Omit<Niveau, "client">) => void;
}) {
  const { t, locale } = useI18n();
  const { dossiers, types, inconnu } = useDossiers();
  const [coches, setCoches] = useState<Set<string>>(new Set());
  const nom = nomDuMois(mois, locale);
  const dossierDe = useMemo(
    () => (d: DocumentComptable) =>
      dossierDeLaPiece({ typeDeDocument: d.type, kind: null }, types, inconnu?.code ?? null) ??
      inconnu?.code ??
      "",
    [types, inconnu],
  );
  // Dans l'ordre du référentiel (`ref.dossiers`), les seuls dossiers qui ont une pièce.
  const presents = dossiers.filter((x) => pieces.some((d) => dossierDe(d) === x.code));
  const filtre = presents.some((x) => x.code === niveau.dossier) ? niveau.dossier! : null;
  const visibles = filtre ? pieces.filter((d) => dossierDe(d) === filtre) : pieces;
  const choisies = visibles.filter((d) => coches.has(d.id));
  const toutCoche = visibles.length > 0 && choisies.length === visibles.length;
  const aMarquer = visibles.filter((d) => d.papier === "imprimee");
  const ouverte = niveau.piece ? pieces.find((d) => d.id === niveau.piece) : undefined;
  const aCote = niveau.journal ? "journal" : ouverte ? "piece" : null;
  const nomType = (code: string | null) =>
    types.find((ty) => ty.code === code)?.libelle ?? t("cab.biblio.document");
  const nomDuChoix = `${client.name} ${nom}`;
  // Comme la maquette : les gestes portent sur les pièces cochées, et attendent une coche.
  const ids = choisies.map((d) => d.id);
  return (
    <>
      <div className="cb-mois-barre">
        <Link
          to="/cabinet/bibliotheque"
          search={{ client: client.tenantId }}
          className="cb-panneau-bouton"
        >
          <ChevronLeft aria-hidden />
          {t("cab.biblio.mois.retour")}
        </Link>
        <h3 className="cb-mois-titre">{nom}</h3>
        <span className="cb-mois-compte">
          {t("cab.biblio.pieces", { count: piecesCompteesDe(pieces).length })}
        </span>
        <span className="cb-pousse" />
        <div className="cb-seg" role="group" aria-label={t("cab.biblio.mois.dossiers")}>
          <button
            type="button"
            aria-pressed={filtre === null}
            onClick={() => {
              setCoches(new Set());
              aller({ mois, piece: niveau.piece, journal: niveau.journal });
            }}
          >
            {t("cab.biblio.filtre.tous")}
            <span className="cb-seg-n">{piecesCompteesDe(pieces).length}</span>
          </button>
          {presents.map((x) => (
            <button
              key={x.code}
              type="button"
              aria-pressed={filtre === x.code}
              onClick={() => {
                setCoches(new Set());
                aller({ mois, dossier: x.code, piece: niveau.piece, journal: niveau.journal });
              }}
            >
              {x.libelle}
              <span className="cb-seg-n">
                {piecesCompteesDe(pieces.filter((d) => dossierDe(d) === x.code)).length}
              </span>
            </button>
          ))}
        </div>
      </div>
      {pieces.length === 0 ? (
        <div className="cb-mois-vide">
          <span className="cb-mois-vide-icone" aria-hidden>
            <X />
          </span>
          <p>{t("cab.biblio.mois.aucunePour", { mois: nom })}</p>
          <Link
            to="/cabinet/bibliotheque"
            search={{ client: client.tenantId }}
            className="cb-panneau-bouton"
          >
            {t("cab.biblio.mois.autre")}
          </Link>
        </div>
      ) : (
        <div className="cb-mois-grille" data-a-cote={aCote ?? undefined}>
          <div className="cb-mois-liste">
            <div className="cb-mois-actions">
              <label className="cb-tout-cocher">
                <input
                  type="checkbox"
                  className="cb-case"
                  checked={toutCoche}
                  onChange={(e) =>
                    setCoches(e.target.checked ? new Set(visibles.map((d) => d.id)) : new Set())
                  }
                />
                {t("cab.biblio.toutCocher")}
              </label>
              <span className="cb-pousse" />
              <span className="cb-mois-actions-gestes">
                <TelechargerDossierComptable
                  cabinetId={cabinetId}
                  clientId={client.tenantId}
                  nomClient={nomDuChoix}
                  pieces={ids}
                  libelle={t("cab.biblio.toutTelecharger", { n: ids.length })}
                  principal
                />
                <ImprimerLesPieces
                  cabinetId={cabinetId}
                  pieces={ids}
                  portee="selection"
                  nom={nomDuChoix}
                  titre={nomDuChoix}
                  libelle={t("cab.biblio.imprimer.tout", { n: ids.length })}
                />
              </span>
              {aMarquer.length > 0 ? (
                <MarquerClassees cabinetId={cabinetId} pieces={aMarquer} />
              ) : null}
            </div>
            {(filtre ? presents.filter((x) => x.code === filtre) : presents).map((x) => {
              const du = visibles.filter((d) => dossierDe(d) === x.code);
              return (
                <section key={x.code} className="cb-mois-section" aria-label={x.libelle}>
                  <h4 className="cb-mois-rubrique">
                    <span>{x.libelle}</span>
                    <span className="num">{du.length}</span>
                    <span className="cb-trait" aria-hidden />
                  </h4>
                  <ul>
                    {du.map((d) => (
                      <LigneDePiece
                        key={d.id}
                        piece={d}
                        nomType={nomType(d.type)}
                        coche={coches.has(d.id)}
                        ouverte={ouverte?.id === d.id}
                        large={aCote === null}
                        cocher={(oui) =>
                          setCoches((s) => {
                            const suite = new Set(s);
                            if (oui) suite.add(d.id);
                            else suite.delete(d.id);
                            return suite;
                          })
                        }
                        vers={{ mois, dossier: filtre ?? undefined, piece: d.id }}
                        client={client}
                        cabinetId={cabinetId}
                      />
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
          {aCote === "journal" ? (
            <JournalDesSorties
              cabinetId={cabinetId}
              clientId={client.tenantId}
              onFermer={() => aller({ mois, dossier: filtre ?? undefined })}
            />
          ) : ouverte ? (
            <PieceOuverte
              piece={ouverte}
              client={client}
              cabinetId={cabinetId}
              nomType={nomType(ouverte.type)}
              onFermer={() => aller({ mois, dossier: filtre ?? undefined })}
            />
          ) : null}
        </div>
      )}
    </>
  );
}

function LigneDePiece({
  piece: d,
  nomType,
  coche,
  ouverte,
  large,
  cocher,
  vers,
  client,
  cabinetId,
}: {
  piece: DocumentComptable;
  nomType: string;
  coche: boolean;
  ouverte: boolean;
  /** Rien à droite : la ligne garde ses gestes télécharger et imprimer. */
  large: boolean;
  cocher: (oui: boolean) => void;
  vers: Omit<Niveau, "client">;
  client: ClientSummary;
  cabinetId: string;
}) {
  const { t, locale } = useI18n();
  const titre = d.tiers ?? d.reference ?? nomType;
  const papier = PAPIER[d.papier ?? "aucun"];
  return (
    <li className="cb-piece" data-ouverte={ouverte ? "" : undefined}>
      <input
        type="checkbox"
        className="cb-case"
        checked={coche}
        aria-label={t("cab.biblio.select", { reference: d.reference ?? titre })}
        onChange={(e) => cocher(e.target.checked)}
      />
      <Link
        to="/cabinet/bibliotheque"
        search={{ client: client.tenantId, ...vers }}
        resetScroll={false}
        className="cb-piece-lien"
      >
        <Feuille pieceId={d.id} petite />
        <span className="cb-piece-texte">
          <b>{titre}</b>
          <span>
            {[d.reference, nomType, dateEnChiffres(d.dateDeClassement, locale)]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
        <span className="cb-piece-montant num">
          {d.montant !== null ? `${montant(d.montant, locale)} ${d.devise}` : null}
        </span>
      </Link>
      <span className="cb-piece-etats">
        {d.comptabilisee ? (
          <span className="cb-etiq" data-plein>
            <span className="cb-point" aria-hidden />
            {t("cab.biblio.comptabilisee")}
          </span>
        ) : d.statut ? (
          <span className="cb-etiq" data-ton={TON_CABINET[d.statut]}>
            <span className="cb-point" aria-hidden />
            {t(MOT_CABINET[d.statut])}
          </span>
        ) : null}
        <span className="cb-papier" data-habit={papier.habit}>
          {t(papier.mot, {
            jour: d.papierLe ? dateEnChiffres(d.papierLe.slice(0, 10), locale).slice(0, 5) : "",
          })}
        </span>
      </span>
      {large ? (
        <span className="cb-piece-gestes">
          <TelechargerDossierComptable
            cabinetId={cabinetId}
            clientId={client.tenantId}
            nomClient={`${client.name} ${titre}`}
            pieces={[d.id]}
            libelle={t("cab.biblio.telechargerPiece")}
            compact
          />
          <ImprimerLesPieces
            cabinetId={cabinetId}
            pieces={[d.id]}
            portee="piece"
            nom={`${client.name} ${titre}`}
            titre={`${client.name} · ${titre}`}
            libelle={t("cab.biblio.imprimer.piece")}
            compact
          />
        </span>
      ) : null}
    </li>
  );
}

/** « Classées sur papier (n) » : les copies imprimées pour classer du mois sont rangées. */
function MarquerClassees({
  cabinetId,
  pieces,
}: {
  cabinetId: string;
  pieces: DocumentComptable[];
}) {
  const { t } = useI18n();
  const marquer = useMarquerClassees(cabinetId);
  return (
    <>
      <button
        type="button"
        className="cb-panneau-bouton"
        data-contour
        disabled={marquer.isPending}
        onClick={() => marquer.mutate(pieces.map((d) => d.id))}
      >
        <Check aria-hidden />
        {t("cab.biblio.classeesSurPapier", { n: pieces.length })}
      </button>
      {marquer.error ? (
        <p role="alert" className="cb-mois-alerte">
          {texteDeLErreur(marquer.error, OU, t("common.error"))}
        </p>
      ) : null}
    </>
  );
}
