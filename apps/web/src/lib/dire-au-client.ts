/**
 * Dire une phrase dans la langue d'un CLIENT, depuis l'écran du cabinet.
 *
 * Le cabinet décide dans sa langue ; le client lit dans la sienne
 * (`@malica/socle/conseil`). L'écran ne porte pas les trois dictionnaires
 * entiers : il charge celui du client (et le français, son repli) comme il
 * charge le sien, puis compose avec `texteDans`.
 */
import { langueDuClient, texteDans, type Dire } from "@malica/socle/conseil";

import { chargerLaLangue, dictionnaireCharge } from "@/i18n/dictionnaires";

export async function direAuClient(langue: string | null | undefined): Promise<Dire> {
  await Promise.all([chargerLaLangue(langueDuClient(langue)), chargerLaLangue("fr")]);
  return (l, cle, vars) => texteDans(dictionnaireCharge, l, cle, vars);
}
