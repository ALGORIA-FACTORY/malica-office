/** L'inscription de cet appareil aux avis, liée à la session longue qu'il porte. */
import { reprendreLesAvis, type InscriptionDesAvis } from "@/capabilities/avis-du-telephone";
import { office } from "@/verticals/malica-office/composition";

import { transport } from "./transport";

export const inscriptionDesAvis: InscriptionDesAvis = {
  async inscrire(adresse) {
    const jetonLong = await transport().jetonLong();
    if (jetonLong) await office().identity.inscrireMonAppareil(adresse, jetonLong);
  },
  retirer: (adresse) => office().identity.retirerMonAppareil(adresse),
};

/** À l'ouverture d'une session. Sans réseau, l'inscription d'avant tient ; la suivante la refera. */
export const reprendreMesAvis = (): Promise<void> =>
  reprendreLesAvis(inscriptionDesAvis).catch(() => undefined);
