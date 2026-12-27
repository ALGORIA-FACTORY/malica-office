/**
 * Les pièces d'un client en rubriques, cochables, et la pièce ouverte ou le journal des sorties à
 * droite. La même grille sert un mois ouvert (une rubrique par dossier) et une chemise ouverte
 * (une rubrique par mois ou par exercice).
 */
import { Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import type { Dispatch, ReactNode, SetStateAction } from "react";

import { ApercuDePiece } from "@/components/malica/apercu-de-piece";
import { PieceOuverte } from "@/components/malica/bibliotheque/piece-ouverte";
import { ImprimerLesPieces } from "@/components/malica/imprimer-les-pieces";
import { JournalDesSorties } from "@/components/malica/journal-des-sorties";
import { TelechargerDossierComptable } from "@/components/malica/telecharger-dossier-comptable";
import { useDossiers } from "@/hooks/use-dossiers";
import { useNomDeLaDeclaration } from "@/hooks/use-nom-de-la-piece";
import { useI18n, type MessageKey } from "@/i18n";
import { estUnePiece, piecesCompteesDe } from "@/lib/lecture";
import { dateEnChiffres, montant } from "@/lib/lisible";
import { MOT_CABINET } from "@/lib/statut";
import { TON_CABINET } from "@malica/socle/statut-d-envoi";
import type {
  ClientSummary,
  DocumentComptable,
  StatutPapier,
} from "@malica/socle/ports/repositories";

/**
 * L'adresse d'un état du panneau : le client, puis le mois « AAAA-MM » ou la chemise (`dossier`
 * sans mois), la pièce, le journal des sorties.
 */
export interface Niveau {
  client?: string | undefined;
  mois?: string | undefined;
  dossier?: string | undefined;
  piece?: string | undefined;
  journal?: boolean | undefined;
}

/** La pastille du papier d'une pièce, dans une ligne : le mot et son habit. */
const PAPIER: Record<StatutPapier | "aucun", { mot: MessageKey; habit: string }> = {
  aucun: { mot: "cab.biblio.papier.aucun", habit: "aucun" },
  a_classer: { mot: "cab.biblio.papier.aClasser", habit: "a-classer" },
  imprimee: { mot: "cab.biblio.papier.imprimee", habit: "az" },
  classee: { mot: "cab.biblio.papier.classee", habit: "ok" },
};

/** La feuille dessinée d'une pièce quand l'aperçu manque : la maquette en montre une. */
export function Feuille({
  pieceId,
  petite = false,
}: {
  pieceId?: string | undefined;
  petite?: boolean;
}) {
  return (
    <span className="cb-feuille" data-petite={petite ? "" : undefined} aria-hidden>
      {pieceId ? <ApercuDePiece pieceId={pieceId} className="cb-feuille-apercu" /> : null}
    </span>
  );
}

/** Une rubrique de la liste : un dossier du mois, ou une période de la chemise. */
export interface Rubrique {
  cle: string;
  titre: string;
  pieces: DocumentComptable[];
}

export function GrilleDesPieces({
  client,
  cabinetId,
  rubriques,
  ouverte,
  journal,
  coches,
  setCoches,
  base,
  aller,
  entete,
  saisir,
}: {
  client: ClientSummary;
  cabinetId: string;
  rubriques: readonly Rubrique[];
  /** La pièce ouverte à droite, si l'adresse en nomme une. */
  ouverte: DocumentComptable | undefined;
  /** Le journal des sorties prend la place de la pièce, à droite. */
  journal: boolean;
  coches: ReadonlySet<string>;
  setCoches: Dispatch<SetStateAction<Set<string>>>;
  /** L'adresse de la liste, que la pièce ouverte complète. */
  base: Omit<Niveau, "client">;
  aller: (n: Omit<Niveau, "client">) => void;
  /** Les gestes au-dessus de la liste. */
  entete?: ReactNode;
  /** La chemise d'où une pièce sans écriture ouvre la sienne ; absent : pas de ce geste ici. */
  saisir?: { chemise: string; admet: (d: DocumentComptable) => boolean };
}) {
  const { t } = useI18n();
  const { types } = useDossiers();
  const nomType = (code: string | null) =>
    types.find((ty) => ty.code === code)?.libelle ?? t("cab.biblio.document");
  const aCote = journal ? "journal" : ouverte ? "piece" : null;
  /*
   * UNE RUBRIQUE COMPTE SES PIÈCES (pilote, 24 décembre 2026) : un reçu ou un document joint n'est
   * pas une pièce de plus. Il reste dans la liste, sous « Documents joints », pour que le nombre
   * d'une rubrique soit celui de sa tuile sans que rien ne disparaisse.
   */
  const enPieces = rubriques
    .map((x) => ({ ...x, pieces: piecesCompteesDe(x.pieces) }))
    .filter((x) => x.pieces.length > 0);
  const joints = rubriques.flatMap((x) => x.pieces.filter((d) => !estUnePiece(d)));
  const enRubriques: readonly Rubrique[] =
    joints.length > 0
      ? [...enPieces, { cle: "_joints", titre: t("cab.review.joints"), pieces: joints }]
      : enPieces;
  const chemiseASaisir = (d: DocumentComptable) => (saisir?.admet(d) ? saisir.chemise : null);
  return (
    <div className="cb-mois-grille" data-a-cote={aCote ?? undefined}>
      <div className="cb-mois-liste">
        {entete}
        {enRubriques.map((x) => (
          <section key={x.cle} className="cb-mois-section" aria-label={x.titre}>
            <h4 className="cb-mois-rubrique">
              <span>{x.titre}</span>
              <span className="num">{x.pieces.length}</span>
              <span className="cb-trait" aria-hidden />
            </h4>
            <ul>
              {x.pieces.map((d) => (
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
                  vers={{ ...base, piece: d.id }}
                  client={client}
                  cabinetId={cabinetId}
                  aSaisirDepuis={chemiseASaisir(d)}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
      {journal ? (
        <JournalDesSorties
          cabinetId={cabinetId}
          clientId={client.tenantId}
          onFermer={() => aller(base)}
        />
      ) : ouverte ? (
        <PieceOuverte
          piece={ouverte}
          client={client}
          cabinetId={cabinetId}
          nomType={nomType(ouverte.type)}
          aSaisirDepuis={chemiseASaisir(ouverte)}
          onFermer={() => aller(base)}
        />
      ) : null}
    </div>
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
  aSaisirDepuis,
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
  /** La chemise d'où la pièce ouvre son écriture libre ; `null` : elle n'en attend pas. */
  aSaisirDepuis: string | null;
}) {
  const { t, locale } = useI18n();
  const nomDeLaDeclaration = useNomDeLaDeclaration();
  const titre =
    nomDeLaDeclaration({ ...d, typeDeDocument: d.type }) ?? d.tiers ?? d.reference ?? nomType;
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
      {aSaisirDepuis ? (
        <Link
          to="/cabinet/piece/$pieceId"
          params={{ pieceId: d.id }}
          search={{ chemise: aSaisirDepuis }}
          className="cb-panneau-bouton cb-piece-saisir"
        >
          <Plus aria-hidden />
          {t("cab.depot.titre.libre")}
        </Link>
      ) : null}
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
