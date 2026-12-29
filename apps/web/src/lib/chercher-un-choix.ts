/** La recherche dans les choix bancaires, par famille. */
import { sansAccents } from "@malica/socle/engines/banque/frais-de-ligne";
import type { ChoixBancaire, FamilleBancaire } from "@malica/socle/ports/repositories";

/** Ce qu'une recherche montre : au-delà, un mot de plus trouve mieux qu'une liste à parcourir. */
const RESULTATS = 18;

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
