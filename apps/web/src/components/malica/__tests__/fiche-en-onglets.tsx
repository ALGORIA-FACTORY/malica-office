/**
 * La fiche d'un client telle que la page de son dossier la rend : les onglets de la
 * fiche, l'onglet demandé ouvert d'abord. Les épreuves de la fiche passent par elle.
 */
import { useState, type ComponentProps } from "react";

import { ContenuDeLaFiche, type OngletFiche } from "@/components/malica/clients/fiche-client";

type Donnees = Omit<ComponentProps<typeof ContenuDeLaFiche>, "courant" | "aller" | "dossier">;

export function FicheEnOnglets({
  ongletInitial,
  ...donnees
}: Donnees & { ongletInitial: OngletFiche }) {
  const [onglet, setOnglet] = useState<OngletFiche | "dossier">(ongletInitial);
  return <ContenuDeLaFiche {...donnees} courant={onglet} aller={setOnglet} />;
}
