/**
 * La flèche « → » d'un lien ou d'un intervalle, qui se retourne en arabe (recette du 27 novembre 2026, UX-21 :
 * trois flèches de l'accueil du cabinet restaient tournées vers la droite en RTL). Un glyphe `→` n'est pas
 * un caractère miroir : le sens se retourne ici, par la variante `rtl:` de la feuille. Décorative : le lecteur
 * d'écran lit le lien, pas la flèche.
 */
import { cn } from "@/lib/utils";

export function Fleche({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn("inline-block rtl:-scale-x-100", className)}>
      →
    </span>
  );
}
