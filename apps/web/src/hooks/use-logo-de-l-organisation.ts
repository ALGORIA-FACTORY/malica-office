/**
 * Le logo d'une organisation, en adresse `blob:` : la base dit sa version
 * (`identite.logoDeLOrganisation`), puis les octets se lisent une fois par version. Une version
 * changée se recharge ; l'adresse est rendue à la mémoire quand elle change.
 */
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";

import { lireLeLogo } from "@/lib/logo-de-l-organisation";
import { office } from "@/verticals/malica-office/composition";

export const cleDuLogo = (orgId: string) => ["logo-de-l-organisation", orgId] as const;

export function useLogoDeLOrganisation(orgId: string): {
  version: string | null;
  adresse: string | null;
} {
  const version = useQuery({
    queryKey: cleDuLogo(orgId),
    queryFn: () => office().identity.logoDeLOrganisation(orgId),
  });
  const v = version.data ?? null;
  const octets = useQuery({
    queryKey: [...cleDuLogo(orgId), v],
    queryFn: () => lireLeLogo(orgId),
    enabled: v !== null,
    staleTime: Infinity,
  });
  const blob = v ? (octets.data ?? null) : null;
  const adresse = useMemo(() => (blob ? URL.createObjectURL(blob) : null), [blob]);
  useEffect(
    () => () => {
      if (adresse) URL.revokeObjectURL(adresse);
    },
    [adresse],
  );
  return { version: v, adresse };
}
