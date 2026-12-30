/** La saisie des montants d'une déclaration de TVA, à côté du calcul de Malica. */
import type { MontantsDeTva } from "@malica/socle/ports/repositories";
import { saisieDecimale, saisieSignee } from "@malica/socle/saisie-decimale";
import { estNul, sommeDecimale } from "@malica/socle/somme-decimale";
import { useState } from "react";

import { useTvaADeclarer } from "@/hooks/use-declarations-de-tva";
import { useI18n } from "@/i18n";
import { jourLocal, montantASaisir } from "@/lib/lisible";

export const LIGNES = [
  ["collectee", "pme.tva.collectee"],
  ["deductible", "pme.tva.deductible"],
  ["credit", "cab.tva.credit"],
] as const;
type Ligne = (typeof LIGNES)[number][0];

/** La TVA retenue à un fournisseur étranger a sa ligne, à part, quand le mois en porte une. */
export type Champ = Ligne | "tvaRetenue";

const oppose = (v: string) => (v.startsWith("-") ? v.slice(1) : `-${v}`);

interface Saisie {
  pour: string;
  montants?: Partial<Record<Champ, string>>;
  motif?: string;
  deposeeLe?: string;
}

/** Ce que la fenêtre montre et ce qu'elle enverra ; `aEnvoyer` nul : il manque quelque chose. */
export function useMontantsDeTva(clientId: string, periode: string | null) {
  const { locale } = useI18n();
  // Ce qui est saisi vaut pour cette déclaration : une autre société ou un autre mois repart du calcul.
  const pour = `${clientId}/${periode}`;
  const [saisie, setSaisie] = useState<Saisie>({ pour });
  const {
    montants: saisis = {},
    motif = "",
    deposeeLe = jourLocal(new Date()),
  }: Partial<Saisie> = saisie.pour === pour ? saisie : {};
  const noter = (change: (s: Saisie) => Partial<Saisie>) =>
    setSaisie((s) => {
      const ici = s.pour === pour ? s : { pour };
      return { ...ici, ...change(ici) };
    });
  const lecture = useTvaADeclarer(clientId, periode);
  const calcul = lecture.data ?? null;
  const decimales = calcul?.decimales ?? 0;
  const affiche = (l: Champ) =>
    saisis[l] ?? (calcul?.[l] == null ? "" : montantASaisir(calcul[l], locale));
  const lus = calcul
    ? LIGNES.map(([l]) => saisieSignee(affiche(l))).filter((v): v is string => v !== null)
    : [];
  const net = (v: readonly (string | null)[]) =>
    v.length === LIGNES.length && v.every((x) => x !== null)
      ? sommeDecimale([v[0]!, oppose(v[1]!), oppose(v[2]!)], decimales)
      : null;
  const netCalcule = calcul && net(LIGNES.map(([l]) => calcul[l]));
  const netDeclare = net(lus);
  // La TVA retenue à un fournisseur étranger se verse en plus : un crédit de TVA ne la paie pas.
  const retenue = calcul?.tvaRetenue ?? null;
  const retenueLue = retenue === null ? "0" : saisieDecimale(affiche("tvaRetenue"));
  const aVerser = (solde: string | null, taxe: string | null) =>
    solde === null || taxe === null
      ? null
      : sommeDecimale([solde.startsWith("-") ? "0" : solde, taxe], decimales);
  const complet = lus.length === LIGNES.length && retenueLue !== null;
  const ecart =
    calcul !== null &&
    complet &&
    [
      ...LIGNES.map(([l], i) => [lus[i]!, calcul[l]] as const),
      [retenueLue, calcul.tvaRetenue ?? "0"] as const,
    ].some(
      ([lu, calcule]) =>
        calcule !== null && !estNul(sommeDecimale([lu, oppose(calcule)], decimales), decimales),
    );
  const aEnvoyer: MontantsDeTva | null =
    calcul && complet && deposeeLe && (!ecart || motif.trim())
      ? {
          collectee: lus[0]!,
          deductible: lus[1]!,
          credit: lus[2]!,
          ...(retenue === null ? {} : { tvaRetenue: retenueLue }),
          motif: ecart ? motif.trim() : null,
          deposeeLe,
        }
      : null;
  return {
    periode,
    lecture,
    calcul,
    affiche,
    saisir: (l: Champ, v: string) => noter((s) => ({ montants: { ...s.montants, [l]: v } })),
    netCalcule,
    netDeclare,
    /** Le total avec la TVA retenue ; nul des deux côtés : le mois n'en porte aucune. */
    aVerserCalcule: retenue === null ? null : aVerser(netCalcule, retenue),
    aVerserDeclare: retenue === null ? null : aVerser(netDeclare, retenueLue),
    porteUneRetenue: retenue !== null,
    complet,
    ecart,
    motif,
    setMotif: (v: string) => noter(() => ({ motif: v })),
    deposeeLe,
    setDeposeeLe: (v: string) => noter(() => ({ deposeeLe: v })),
    aEnvoyer,
  };
}
