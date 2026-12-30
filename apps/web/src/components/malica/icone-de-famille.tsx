/**
 * L'icône d'une famille bancaire : son nom vient de la base (`ref.familles_bancaires.icone`), son
 * dessin de lucide. Une table, et non tout lucide : seules ces icônes partent au navigateur. Un nom
 * absent d'ici fait tomber `les-familles-ont-leur-icone.test.ts`.
 */
import { CircleQuestionMark } from "lucide-react";

import { ICONES_DES_FAMILLES } from "@/lib/icones-des-familles";

/** Sans famille, un point d'interrogation : elle reste à choisir. */
export function IconeDeFamille({ nom }: { nom: string | undefined }) {
  const Icone = (nom && ICONES_DES_FAMILLES[nom]) || CircleQuestionMark;
  return <Icone className="cb-fam-icone" aria-hidden />;
}
