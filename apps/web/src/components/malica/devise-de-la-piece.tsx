/**
 * La devise de la pièce (25 décembre 2026, maquette approuvée).
 *
 * Retenue, elle se lit en une rangée, comme le sens, avec son origine ; une autre se choisit d'un
 * geste. Quand rien ne la prouve, ou que la pièce en imprime plusieurs, elle se confirme d'abord :
 * aucune n'est choisie d'avance, celle du dossier comprise. Le geste est une précision au nom de la
 * personne (`currency`, `reglerUnDouteDeLecture`) ; la pièce est rejugée et la proposition se
 * relit. Les devises viennent du référentiel, leurs noms de la langue de l'écran.
 */
import type { PropositionDePiece } from "@malica/socle/ports/repositories";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";

import { useI18n, type MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { office } from "@/verticals/malica-office/composition";

const OU = "components/malica/devise-de-la-piece";

const CLE_DE_L_ORIGINE = {
  lue: "cab.devise.origine.lue",
  dossier: "cab.devise.origine.dossier",
  dite: "cab.devise.origine.dite",
} as const satisfies Record<string, MessageKey>;

export function DeviseDeLaPiece({
  pieceId,
  proposition,
  occupe,
  onChoisie,
}: {
  pieceId: string;
  proposition: PropositionDePiece | undefined;
  /** Un autre geste est en cours sur la pièce. */
  occupe: boolean;
  /** La devise est dite : l'écran relit la proposition. */
  onChoisie: () => Promise<unknown>;
}) {
  const { t, locale } = useI18n();
  const [toutes, setToutes] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const choisir = useMutation({
    mutationFn: (code: string) => office().office.reglerUnDouteDeLecture(pieceId, "currency", code),
    onMutate: () => setErreur(null),
    onSuccess: onChoisie,
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });
  const devise = proposition?.devise;
  if (!devise) return null;

  const eteint = occupe || choisir.isPending;
  const noms = new Intl.DisplayNames([locale], { type: "currency" });
  const alerte = erreur ? (
    <p role="alert" className="text-[12.5px] text-signal-stop">
      {erreur}
    </p>
  ) : null;

  if (devise.code !== null && devise.origine !== null) {
    const auteur = (proposition.champsCorriges ?? []).find((c) => c.champ === "currency");
    return (
      <>
        <div className="cb-ecr-sens">
          <span className="cb-surtitre-maj">{t("cab.devise.court")}</span>
          <div className="cb-seg" role="group" aria-label={t("cab.devise.changer")}>
            {devise.choix.map((code) => (
              <button
                key={code}
                type="button"
                title={noms.of(code)}
                aria-pressed={code === devise.code}
                disabled={eteint}
                onClick={() => code !== devise.code && choisir.mutate(code)}
              >
                {code}
              </button>
            ))}
          </div>
          <span className="cb-ecr-sens-note">
            {devise.origine === "dite" && auteur && !auteur.parVous && auteur.par
              ? t("cab.devise.origine.ditePar", { par: auteur.par })
              : t(CLE_DE_L_ORIGINE[devise.origine])}
          </span>
        </div>
        {alerte}
      </>
    );
  }

  // Plusieurs devises imprimées se départagent entre elles ; une seule, loin des montants, non.
  const aDepartager = devise.imprimees.length > 1 && !toutes;
  const offertes = aDepartager
    ? devise.imprimees
    : devise.choix.map((code) => ({ code, total: null }));
  const [premiere] = devise.imprimees;
  return (
    <div className="cb-rv-carte cb-devise" data-attente="">
      <div className="cb-rv-tete">
        <span className="cb-surtitre-maj" id="devise-de-la-piece">
          {t("cab.devise.titre")}
        </span>
        <span className="cb-etiq" data-ton="am">
          {t("cab.devise.aConfirmer")}
        </span>
      </div>
      <p className="text-[14px]">
        {devise.imprimees.length > 2
          ? t("cab.devise.plusieurs")
          : devise.imprimees.length === 2
            ? t("cab.devise.deux")
            : premiere
              ? t("cab.devise.ailleurs", { devise: premiere.code })
              : t("cab.devise.aucune")}
      </p>
      <div className="cb-devise-choix" role="group" aria-labelledby="devise-de-la-piece">
        {offertes.map(({ code, total }) => (
          <button key={code} type="button" disabled={eteint} onClick={() => choisir.mutate(code)}>
            <strong>
              {total ? (
                <bdi className="num" dir="ltr">
                  {total}
                </bdi>
              ) : (
                code
              )}
            </strong>
            <span>
              {noms.of(code)}
              {code === devise.dossier ? ` · ${t("cab.devise.duDossier")}` : ""}
            </span>
          </button>
        ))}
      </div>
      {aDepartager ? (
        <div>
          <button type="button" className="cb-btn-fin" onClick={() => setToutes(true)}>
            {t("cab.devise.autre")}
          </button>
        </div>
      ) : null}
      {alerte}
    </div>
  );
}
