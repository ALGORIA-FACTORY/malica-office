/**
 * Les pièces communes des pages de la comptabilité qui suivent le modèle « livre » de la maquette
 * (Échéances, et les livres du dossier) : le choix du dossier en tête, quatre tuiles, un tableau.
 *
 * Rien de métier ici : chaque page donne ses colonnes, ses lignes et ce que fait un clic.
 */
import { Check, ChevronDown, Users } from "lucide-react";
import { useCallback, useRef, useState, type ReactNode } from "react";

import { useSuperposition } from "@/hooks/use-superposition";
import { useI18n } from "@/i18n";

/** Les initiales d'un nom : les deux premiers mots, en capitales. */
function initiales(nom: string): string {
  return (
    nom
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((m) => [...m][0]!.toLocaleUpperCase())
      .join("") || "·"
  );
}

/**
 * Le dossier courant, choisi dans la liste des clients : une puce à initiales, un menu. Une vue de
 * portefeuille y ajoute « Tous les clients », en tête et par défaut (`onTous`).
 */
export function ChoixDuDossier({
  clients,
  courant,
  onChoisir,
  onTous,
}: {
  clients: ReadonlyArray<{ id: string; nom: string }>;
  courant: string | null;
  onChoisir: (id: string) => void;
  onTous?: () => void;
}) {
  const { t } = useI18n();
  const [ouvert, setOuvert] = useState(false);
  const menu = useRef<HTMLDivElement | null>(null);
  const fermer = useCallback(() => setOuvert(false), []);
  useSuperposition(ouvert, fermer, menu);
  if (!clients[0]) return null;
  const choisi = clients.find((c) => c.id === courant) ?? (onTous ? null : clients[0]);
  const nom = choisi?.nom ?? t("cab.equipe.tousLesClients");
  const options = [
    ...(onTous ? [{ id: null, nom: t("cab.equipe.tousLesClients"), choisir: onTous }] : []),
    ...clients.map((c) => ({ ...c, choisir: () => onChoisir(c.id) })),
  ];
  return (
    <div className="cb-choix-dossier">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={ouvert}
        onClick={() => setOuvert((o) => !o)}
        className="cb-choix-dossier-puce"
      >
        <span aria-hidden className="cb-initiales">
          {choisi ? initiales(nom) : <Users className="h-3.5 w-3.5" />}
        </span>
        <span className="truncate">
          <span className="sr-only">{t("cab.echeances.dossier")}</span> {nom}
        </span>
        <ChevronDown className="h-3.5 w-3.5 flex-none" aria-hidden />
      </button>
      {ouvert ? (
        <div ref={menu} role="menu" className="cb-choix-dossier-menu">
          {options.map((c) => (
            <button
              key={c.id ?? ""}
              type="button"
              role="menuitemradio"
              aria-checked={c.id === (choisi?.id ?? null)}
              onClick={() => {
                c.choisir();
                setOuvert(false);
              }}
            >
              <span className="truncate">{c.nom}</span>
              {c.id === (choisi?.id ?? null) ? (
                <Check className="h-4 w-4 flex-none" aria-hidden />
              ) : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export type TonDuLivre = "ok" | "am" | "ko" | "az";

/** Quatre tuiles : un intitulé, un nombre, un ton quand le nombre signale quelque chose. */
export function TuilesDuLivre({
  tuiles,
}: {
  tuiles: ReadonlyArray<{
    cle: string;
    intitule: ReactNode;
    valeur: ReactNode;
    ton?: TonDuLivre | undefined;
  }>;
}) {
  return (
    <div className="cb-livre-tuiles">
      {tuiles.map((k) => (
        <div key={k.cle} className="cb-livre-tuile">
          <span>{k.intitule}</span>
          <strong
            className="num"
            data-ton={k.ton}
            // Un montant de plusieurs millions se resserre au lieu de sortir de sa tuile.
            data-long={typeof k.valeur === "string" && k.valeur.length > 10 ? "" : undefined}
          >
            {k.valeur}
          </strong>
        </div>
      ))}
    </div>
  );
}

/** Une pastille d'état, à droite d'une ligne. */
export function EtatDuLivre({ ton, children }: { ton: TonDuLivre; children: ReactNode }) {
  return (
    <span className="cb-livre-etat" data-ton={ton}>
      {children}
    </span>
  );
}

export interface ColonneDuLivre {
  titre: string;
  /** Une largeur de grille CSS : `1.4fr`, `120px`. */
  largeur: string;
  /** Aligné à la fin : les montants, l'état. */
  fin?: boolean;
  /** En chiffres : police mono. */
  chiffres?: boolean;
}

interface LigneDuLivre {
  cle: string;
  cellules: readonly ReactNode[];
  onOuvrir?: () => void;
  /** Vient de changer : la ligne s'éclaire un instant, pour que l'œil la retrouve. */
  neuve?: boolean;
}

/** Des lignes sous un même titre, avec leur nombre et le geste qui vaut pour toutes. */
export interface GroupeDuLivre {
  cle: string;
  titre: string;
  geste?: ReactNode;
  lignes: readonly LigneDuLivre[];
}

/**
 * Le tableau d'un livre : un en-tête, des lignes, en groupes quand la page en donne. Une ligne qui
 * s'ouvre l'est par un bouton dans sa première cellule, étendu à toute la ligne : le clic et le
 * clavier y mènent.
 */
export function TableauDuLivre({
  legende,
  colonnes,
  ...contenu
}: {
  legende: string;
  colonnes: readonly ColonneDuLivre[];
} & ({ lignes: readonly LigneDuLivre[] } | { groupes: readonly GroupeDuLivre[] })) {
  const grille = { gridTemplateColumns: colonnes.map((c) => c.largeur).join(" ") };
  // Plusieurs montants : au téléphone, chacun prend sa ligne et dit son nom.
  const nommes = colonnes.filter((c) => c.fin).length > 1;
  const groupes: ReadonlyArray<Omit<GroupeDuLivre, "titre"> & { titre?: string }> =
    "groupes" in contenu ? contenu.groupes : [{ cle: "", lignes: contenu.lignes }];
  return (
    <div className="cb-livre-tableau" role="table" aria-label={legende}>
      <div role="rowgroup">
        <div role="row" className="cb-livre-tete" style={grille}>
          {colonnes.map((c) => (
            <span key={c.titre} role="columnheader" data-fin={c.fin ? "" : undefined}>
              {c.titre}
            </span>
          ))}
        </div>
      </div>
      {groupes.map((g) => (
        <div key={g.cle} role="rowgroup">
          {g.titre ? (
            <div role="row" className="cb-livre-groupe">
              <h2 role="cell" aria-colspan={colonnes.length - 1}>
                {g.titre} <span className="num">{g.lignes.length}</span>
              </h2>
              <span role="cell">{g.geste}</span>
            </div>
          ) : null}
          {g.lignes.map((l) => (
            <div
              key={l.cle}
              role="row"
              className="cb-livre-ligne"
              data-neuve={l.neuve ? "" : undefined}
              data-nommes={nommes ? "" : undefined}
              style={grille}
            >
              {l.cellules.map((cellule, i) => (
                <span
                  key={i}
                  role="cell"
                  data-fin={colonnes[i]?.fin ? "" : undefined}
                  data-nom={nommes && colonnes[i]?.fin ? colonnes[i].titre : undefined}
                  data-chiffres={colonnes[i]?.chiffres ? "" : undefined}
                  data-premiere={i === 0 ? "" : undefined}
                >
                  {/* La ligne s'ouvre par sa première cellule ; le bouton couvre toute la ligne. */}
                  {i === 0 && l.onOuvrir ? (
                    <button type="button" className="cb-livre-ouvrir" onClick={l.onOuvrir}>
                      {cellule}
                    </button>
                  ) : (
                    cellule
                  )}
                </span>
              ))}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
