import type { MessageKey } from "@/i18n";

/** Les deux espaces nomment les mêmes chiffres et les mêmes sources du PV. */
export const CHIFFRES_PV: Record<string, MessageKey> = {
  ca: "cab.pv.chiffre.ca",
  charges: "cab.pv.chiffre.charges",
  resultat: "cab.pv.chiffre.resultat",
  tvaCollectee: "cab.pv.chiffre.tvaCollectee",
  tvaDeductible: "cab.pv.chiffre.tvaDeductible",
  tva: "cab.pv.chiffre.tva",
  tvaCredit: "cab.pv.chiffre.tvaCredit",
  tvaApresCredit: "cab.pv.chiffre.tvaApresCredit",
  tvaRetenue: "cab.pv.chiffre.tvaRetenue",
  tvaHorsCalcul: "cab.pv.chiffre.tvaHorsCalcul",
  pieces: "cab.pv.chiffre.pieces",
  aSuperviser: "cab.pv.chiffre.aSuperviser",
  retournees: "cab.pv.chiffre.retournees",
  retourneesDuMois: "cab.pv.chiffre.retourneesDuMois",
  echeances: "cab.pv.chiffre.echeances",
};
const SOURCES_PV: Record<string, MessageKey> = {
  pnl: "cab.pv.source.pnl",
  tva: "cab.pv.source.tva",
  declaration: "cab.pv.source.declaration",
  file: "cab.pv.source.file",
  calendrier: "cab.pv.source.calendrier",
};
/** La source d'un chiffre, en mots : une source que l'écran ne connaît pas vient du dossier, sans montrer son code. */
export const sourceDuChiffre = (source: string): MessageKey =>
  SOURCES_PV[source] ?? "cab.pv.source.dossier";
