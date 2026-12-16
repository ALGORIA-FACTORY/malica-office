/**
 * Qui je suis dans cette organisation, et ce que le référentiel m'y ouvre
 * (`acces.monAcces` : le rôle, la plateforme, les droits).
 *
 * Une seule définition de la requête : dix écrans la réécrivaient, sous trois
 * clés différentes (« mon-acces », « pme-acces », « cab-acces ») — trois
 * lectures du même fait, et un changement de rôle que deux écrans ignoraient.
 *
 * Les droits (lot 4, « Malica sans blocage ») décident de ce que l'écran
 * MONTRE — « Envoyer » au propriétaire ou au comptable, « Garder »,
 * « Retourner » au siège. Ils ne décident de rien : chaque porte de la base
 * refait le contrôle.
 */
import type { Droit, MonAcces } from "@malica/socle/ports/repositories";
import { useQuery } from "@tanstack/react-query";

import { office } from "@/verticals/malica-office/composition";

const DIX_MINUTES = 10 * 60 * 1000;

export function useMonAcces(tenantId: string | null | undefined) {
  return useQuery({
    queryKey: ["mon-acces", tenantId] as const,
    queryFn: () => office().acces.monAcces(tenantId!),
    enabled: Boolean(tenantId),
    staleTime: DIX_MINUTES,
  });
}

/**
 * La base accepterait-elle que j'arrête ce paramétrage pour ce dossier
 * (`app.peut_arreter_le_parametrage`) ? L'expert et le collaborateur affecté,
 * pas l'assistant ni un collaborateur à qui le dossier n'est pas confié : une
 * règle de la base, posée telle quelle, jamais recopiée d'après le rôle
 * (recette H-19). Sans dossier, rien n'est demandé.
 */
export function usePeutArreterPourLeDossier(
  cabinetId: string,
  dossierId: string | null | undefined,
) {
  return useQuery({
    queryKey: ["peut-arreter-le-parametrage", cabinetId, "dossier", dossierId] as const,
    queryFn: () => office().acces.peutArreterLeParametrage(cabinetId, "dossier", dossierId!),
    enabled: Boolean(cabinetId && dossierId),
    staleTime: DIX_MINUTES,
  });
}

/**
 * Puis-je valider les écritures de ce dossier (`app.peut_superviser`) ? Lu à la base, jamais
 * déduit du rôle (recette H-19). `undefined` tant que la réponse n'est pas là : rien n'est fermé.
 */
export function usePeutSuperviser(dossierId: string | null | undefined) {
  return useQuery({
    queryKey: ["peut-superviser", dossierId] as const,
    queryFn: () => office().acces.peutSuperviser(dossierId!),
    enabled: Boolean(dossierId),
    staleTime: DIX_MINUTES,
  });
}

/** Le droit est-il ouvert ? Faux tant que l'accès n'est pas lu : rien n'est promis. */
export function aLeDroit(acces: MonAcces | null | undefined, droit: Droit): boolean {
  return acces?.droits.includes(droit) ?? false;
}
