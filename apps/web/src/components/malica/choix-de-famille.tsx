/**
 * La famille et l'opération d'une ligne du relevé : deux cases qui les disent, et un choix en
 * cartes où tout le référentiel tient (maquette « Rapprochement bancaire », 28 décembre 2026).
 *
 * Une carte ouvre ses sous-familles juste dessous ; la recherche trouve une sous-famille à son nom
 * ou à ses synonymes. Seul ce que le sens de l'argent admet se propose. Rien n'est écrit ici : les
 * familles, leurs mots, leurs icônes et les fréquentes viennent de la base (`banque.familles`).
 */
import type { SensDuReleve } from "@malica/socle/engines/banque/ecriture-de-ligne";
import { sansAccents } from "@malica/socle/engines/banque/frais-de-ligne";
import type { ChoixBancaire, FamilleBancaire } from "@malica/socle/ports/repositories";
import { ChevronRight, Search } from "lucide-react";
import { Fragment, useMemo, useState } from "react";

import { IconeDeFamille } from "@/components/malica/icone-de-famille";
import { useI18n } from "@/i18n";
import type { ChoixDansSaFamille } from "@/lib/releve-a-rapprocher";

type Axe = FamilleBancaire["axe"];

/** Ce qu'une recherche montre : au-delà, un mot de plus trouve mieux qu'une liste à parcourir. */
const RESULTATS = 18;

/** Les deux cases d'une ligne ; sans `onChoisir`, elles se lisent. */
export function CasesDeLaLigne({
  motif,
  operation,
  onChoisir,
}: {
  motif: ChoixDansSaFamille | undefined;
  operation: ChoixDansSaFamille | undefined;
  onChoisir?: (axe: Axe) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="cb-fam-cases">
      {([motif, operation] as const).map((choix, i) => (
        <button
          key={i}
          type="button"
          className="cb-fam-case"
          disabled={!onChoisir}
          onClick={() => onChoisir?.(i === 0 ? "motif" : "operation")}
        >
          <IconeDeFamille nom={choix?.famille.icone} />
          <span>
            <small>{t(i === 0 ? "cab.banque.famille" : "cab.banque.operation")}</small>
            <strong>{choix?.libelle ?? t("cab.banque.a_choisir")}</strong>
            {choix ? <span>{choix.famille.libelle}</span> : null}
          </span>
          {onChoisir ? <ChevronRight className="cb-fam-chevron" aria-hidden /> : null}
        </button>
      ))}
    </div>
  );
}

/** Une famille qui s'ouvre se voit, même au bas de la fenêtre. */
const montrer = (el: HTMLElement | null) => el?.scrollIntoView?.({ block: "nearest" });

const pourLaRecherche = (s: string) => sansAccents(s).toLowerCase();

/** Les choix qu'une recherche trouve : au nom d'abord, à ses mots ensuite, à sa famille enfin. */
export function chercherUnChoix(
  familles: readonly FamilleBancaire[],
  recherche: string,
): Array<{ famille: FamilleBancaire; choix: ChoixBancaire }> {
  const mots = pourLaRecherche(recherche).split(/\s+/).filter(Boolean);
  /** 0 : chaque mot cherché en commence un du texte ; 1 : il est dedans ; sinon rien. */
  const dit = (...textes: Array<string | null>) => {
    const texte = pourLaRecherche(textes.filter(Boolean).join(" "));
    if (!mots.every((m) => texte.includes(m))) return null;
    const debuts = texte.split(/[^\p{L}\p{N}]+/u);
    return mots.every((m) => debuts.some((d) => d.startsWith(m))) ? 0 : 1;
  };
  return familles
    .flatMap((famille) =>
      famille.choix.map((choix) => {
        const essais = [
          dit(choix.libelle),
          dit(choix.libelle, choix.mots),
          dit(choix.libelle, choix.mots, famille.libelle, famille.mots),
        ];
        const ou = essais.findIndex((e) => e !== null);
        return { famille, choix, rang: ou < 0 ? null : ou * 2 + essais[ou]! };
      }),
    )
    .filter((r) => r.rang !== null)
    .sort((a, b) => a.rang! - b.rang!)
    .slice(0, RESULTATS);
}

export function ChoixDeFamille({
  axe,
  familles: toutes,
  sens,
  choisi,
  onChoisir,
}: {
  axe: Axe;
  familles: readonly FamilleBancaire[];
  sens: SensDuReleve;
  /** Le choix en place : sa famille s'ouvre d'emblée. */
  choisi: string | null;
  onChoisir: (code: string) => void;
}) {
  const { t } = useI18n();
  const familles = useMemo(
    () =>
      toutes
        .filter((f) => f.axe === axe)
        .map((f) => ({ ...f, choix: f.choix.filter((c) => (c.sens ?? sens) === sens) }))
        .filter((f) => f.choix.length > 0),
    [toutes, axe, sens],
  );
  const [ouverte, setOuverte] = useState<string | null>(
    () => familles.find((f) => f.choix.some((c) => c.code === choisi))?.code ?? null,
  );
  const [recherche, setRecherche] = useState("");
  const cherche = recherche.trim() !== "";
  const resultats = cherche ? chercherUnChoix(familles, recherche) : [];
  const frequentes = familles.flatMap((famille) =>
    famille.choix.filter((c) => c.frequentePour === sens).map((choix) => ({ famille, choix })),
  );

  const puce = (choix: ChoixBancaire, famille?: FamilleBancaire) => (
    <button
      key={choix.code}
      type="button"
      className="cb-fam-puce"
      aria-pressed={choix.code === choisi}
      onClick={() => onChoisir(choix.code)}
    >
      {choix.libelle}
      {famille ? <small>{famille.libelle}</small> : null}
    </button>
  );

  return (
    <div className="cb-fam-choix">
      <div className="cb-fam-haut">
        <label className="cb-champ">
          <Search className="cb-fam-chevron" aria-hidden />
          <input
            type="search"
            value={recherche}
            onChange={(e) => setRecherche(e.target.value)}
            aria-label={t("cab.banque.chercher")}
            placeholder={t(
              axe === "motif" ? "cab.banque.chercher.motif" : "cab.banque.chercher.operation",
            )}
          />
        </label>
      </div>
      {cherche ? (
        resultats.length > 0 ? (
          <div className="cb-fam-puces">{resultats.map((r) => puce(r.choix, r.famille))}</div>
        ) : (
          <p className="cb-vide">{t("cab.banque.chercher.aucune")}</p>
        )
      ) : (
        <>
          {frequentes.length > 0 ? (
            <>
              <p className="cb-fen-rubrique">{t("cab.banque.frequentes")}</p>
              <div className="cb-fam-puces">{frequentes.map((r) => puce(r.choix, r.famille))}</div>
              <p className="cb-fen-rubrique">{t("cab.banque.toutes")}</p>
            </>
          ) : null}
          <div className="cb-fam-cartes">
            {familles.map((f) => (
              <Fragment key={f.code}>
                <button
                  type="button"
                  className="cb-fam-carte"
                  aria-expanded={f.code === ouverte}
                  onClick={() => setOuverte(f.code === ouverte ? null : f.code)}
                >
                  <IconeDeFamille nom={f.icone} />
                  <span>{f.libelle}</span>
                </button>
                {f.code === ouverte ? (
                  <div ref={montrer} className="cb-fam-sous" role="group" aria-label={f.libelle}>
                    {f.choix.map((c) => puce(c))}
                  </div>
                ) : null}
              </Fragment>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
