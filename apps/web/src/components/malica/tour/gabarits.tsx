/**
 * Tour › Gabarits de courriel (TOU-11) : le texte en vigueur de chaque courriel, par langue, avec ses variables
 * en évidence et le nombre de ses versions. Lecture seule : une modification reste une NOUVELLE version datée,
 * posée par migration (`notif.libelles_courriel`, versionnée par date d'effet) — jamais une ligne réécrite.
 * L'écran signale ce qui manque (une langue) ou diffère (des variables d'une langue à l'autre) ; il ne corrige rien.
 */
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { office } from "@/verticals/malica-office/composition";
import type { GabaritDeLaTour } from "@malica/socle/ports/repositories";

import { ALERTE, CARTE, CHAMP, OU, TEXTE, TITRE, dateLisible } from "./commun";
import { Squelette, Vide } from "./ui";

const LANGUES = ["fr", "en", "ar"] as const;
const VARIABLE = /\{([A-Za-z0-9_]+)\}/g;

const variablesDe = (texte: string): Set<string> =>
  new Set(Array.from(texte.matchAll(VARIABLE), (m) => m[1]!));

/** Un texte, ses `{variables}` en pastilles. */
function TexteAvecVariables({ texte }: { texte: string }) {
  const morceaux = texte.split(/(\{[A-Za-z0-9_]+\})/g);
  return (
    <>
      {morceaux.map((m, i) =>
        /^\{[A-Za-z0-9_]+\}$/.test(m) ? (
          <span
            key={i}
            data-variable
            dir="ltr"
            className="mx-0.5 inline-block bg-muted px-1 font-mono text-[11.5px]"
          >
            {m}
          </span>
        ) : (
          <span key={i}>{m}</span>
        ),
      )}
    </>
  );
}

function regrouper(gabarits: GabaritDeLaTour[]): Map<string, GabaritDeLaTour[]> {
  const parCle = new Map<string, GabaritDeLaTour[]>();
  for (const g of gabarits) parCle.set(g.cle, [...(parCle.get(g.cle) ?? []), g]);
  return parCle;
}

export function LesGabaritsDeCourriel() {
  const { t } = useI18n();
  const [recherche, setRecherche] = useState("");
  const q = useQuery({ queryKey: ["tour-gabarits"], queryFn: () => office().tour.gabarits() });
  const parCle = regrouper(q.data ?? []);
  const cles = [...parCle.keys()]
    .filter((c) => c.toLowerCase().includes(recherche.trim().toLowerCase()))
    .sort();

  return (
    <div className={CARTE}>
      <h2 className={TITRE}>{t("tour.gabarits.titre")}</h2>
      <p className={TEXTE}>{t("tour.gabarits.aide")}</p>
      <input
        type="search"
        value={recherche}
        onChange={(e) => setRecherche(e.target.value)}
        aria-label={t("tour.gabarits.chercher")}
        placeholder={t("tour.gabarits.chercher")}
        className={`${CHAMP} w-full`}
        dir="ltr"
      />
      {q.isError ? (
        <p role="alert" className="text-[12.5px] text-signal-stop">
          {texteDeLErreur(q.error, OU, t("common.error"))}
        </p>
      ) : q.isPending ? (
        <Squelette lignes={3} />
      ) : cles.length === 0 ? (
        <Vide titre={t("tour.gabarits.vide")} texte={t("tour.gabarits.videAide")} />
      ) : (
        <div className="space-y-4">
          {cles.map((cle) => {
            const versions = parCle.get(cle) ?? [];
            const presentes = LANGUES.filter((l) => versions.some((v) => v.locale === l));
            const manquantes = LANGUES.filter((l) => !presentes.includes(l));
            const ensembles = versions.map((v) => variablesDe(v.texte));
            const toutes = new Set(ensembles.flatMap((e) => [...e]));
            const differentes = [...toutes]
              .filter((v) => !ensembles.every((e) => e.has(v)))
              .sort()
              .map((v) => `{${v}}`);
            return (
              <section key={cle} data-gabarit className="space-y-2 border border-border p-3">
                <h3 className="break-all font-mono text-[13px] font-semibold" dir="ltr">
                  {cle}
                </h3>
                {manquantes.length > 0 ? (
                  <p className={ALERTE}>
                    {t("tour.gabarits.langueManquante", { langues: manquantes.join(", ") })}
                  </p>
                ) : null}
                {differentes.length > 0 ? (
                  <p className={ALERTE}>
                    {t("tour.gabarits.variablesDifferentes", { variables: differentes.join(", ") })}
                  </p>
                ) : null}
                {LANGUES.flatMap((l) => versions.filter((v) => v.locale === l)).map((v) => (
                  <div key={v.locale} className="space-y-1">
                    <p className="text-[11.5px] text-muted-foreground">
                      <span className="me-2 bg-muted px-1.5 py-0.5 font-medium uppercase">
                        {v.locale}
                      </span>
                      {t("tour.gabarits.versions", {
                        count: v.versions,
                        depuis: dateLisible(v.depuis),
                      })}
                    </p>
                    <p
                      data-langue={v.locale}
                      dir={v.locale === "ar" ? "rtl" : "ltr"}
                      className="whitespace-pre-wrap break-words text-[13px] leading-[1.6]"
                    >
                      <TexteAvecVariables texte={v.texte} />
                    </p>
                  </div>
                ))}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
