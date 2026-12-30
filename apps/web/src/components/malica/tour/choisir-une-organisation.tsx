/**
 * Choisir une organisation dans la tour : on écrit un nom ou un matricule, on prend une ligne. Une seule
 * recherche pour le support, les seuils, les plafonds et les réquisitions.
 */
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useI18n } from "@/i18n";
import { office } from "@/verticals/malica-office/composition";
import type { OrganisationEmettrice } from "@malica/socle/ports/repositories";

import { CHAMP, OU } from "./commun";

export function ChoisirUneOrganisation({
  choisie,
  choisir,
}: {
  choisie: OrganisationEmettrice | null;
  choisir: (o: OrganisationEmettrice | null) => void;
}) {
  const { t } = useI18n();
  const [texte, setTexte] = useState("");
  const trouvees = useQuery({
    queryKey: ["tour-organisations", texte],
    queryFn: () => office().tour.chercherOrganisations(texte),
    enabled: choisie === null && texte.trim().length >= 2,
  });
  return (
    <div className="min-w-0 space-y-2">
      <input
        type="search"
        value={choisie ? choisie.nom : texte}
        onChange={(e) => {
          setTexte(e.target.value);
          choisir(null);
        }}
        aria-label={t("tour.support.chercher")}
        placeholder={t("tour.support.chercher")}
        className={`${CHAMP} min-h-[44px] w-full`}
      />
      <LectureEnEchec lectures={[trouvees]} ou={`${OU}/choisir-une-organisation`} />
      {choisie === null && (trouvees.data ?? []).length > 0 ? (
        <ul className="divide-y divide-border border border-border">
          {(trouvees.data ?? []).map((o) => (
            <li key={o.organisation_id}>
              <button
                type="button"
                onClick={() => choisir(o)}
                className="min-h-[44px] w-full px-3 py-2 text-start text-[13px] hover:bg-muted"
              >
                {o.nom}
                <span className="ms-2 text-muted-foreground" dir="ltr">
                  {o.matricule ?? "—"}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
