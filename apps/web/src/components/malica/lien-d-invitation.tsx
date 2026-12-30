/**
 * Le lien d'une invitation que l'on vient d'émettre, à transmettre soi-même.
 *
 * Il ne se relit pas : la base n'en garde que l'empreinte. Il se copie donc maintenant, et un
 * appareil qui refuse la copie le montre en clair plutôt que de se taire. Le serveur le rend
 * entier quand il connaît l'adresse publique ; sinon il se compose depuis celle de l'écran.
 */
import type { InvitationEnvoyee } from "@malica/socle/ports/repositories";
import { useState } from "react";

import { useI18n } from "@/i18n";

export type LienEmis = Pick<InvitationEnvoyee, "jeton" | "lien">;

export function LienDInvitation({ emis, className }: { emis: LienEmis; className: string }) {
  const { t } = useI18n();
  const [copie, setCopie] = useState<"faite" | "refusee" | null>(null);
  const lien = emis.lien ?? `${window.location.origin}/invitation#${emis.jeton}`;

  const copier = async () => {
    try {
      await navigator.clipboard.writeText(lien);
      setCopie("faite");
    } catch {
      setCopie("refusee");
    }
  };

  return (
    <>
      <button type="button" className={className} onClick={() => void copier()}>
        {t(copie === "faite" ? "pme.inviterCompta.copie" : "pme.inviterCompta.copier")}
      </button>
      {copie === "refusee" ? (
        <code dir="ltr" className="block select-all break-all text-[12px]">
          {lien}
        </code>
      ) : null}
    </>
  );
}
