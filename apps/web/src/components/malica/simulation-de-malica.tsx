/**
 * Une simulation dans une réponse : la personne change une valeur, choisit sa situation, et voit la
 * barre se refaire. Chaque montant vient du serveur, à la première réponse comme à chaque valeur
 * changée (`simuler`) : l'écran relit ce qui est tapé, et dessine. La situation se choisit sans
 * requête, elles sont toutes déjà calculées.
 */
import { useEffect, useRef, useState } from "react";

import type { BlocDeSimulation, SommeDeSimulation } from "@malica/socle/ports/assistant";
import { saisieDecimale } from "@malica/socle/saisie-decimale";

import { useI18n } from "@/i18n";
import { montantASaisir } from "@/lib/lisible";
import { cn } from "@/lib/utils";
import { office } from "@/verticals/malica-office/composition";

/** Le temps de finir d'écrire un nombre. */
const REPIT_MS = 250;

/** La couleur suit la place de la part dans la barre ; le libellé la nomme toujours à côté. */
const COULEURS = [
  "bg-[var(--acc,var(--signal-ok))]",
  "bg-foreground",
  "bg-muted-foreground/70",
  "bg-muted-foreground/35",
];

function Somme({ somme }: { somme: SommeDeSimulation }) {
  return (
    <bdi className="whitespace-nowrap font-mono text-[1.0625rem] font-semibold tabular-nums">
      {somme.valeur}
    </bdi>
  );
}

export function Simulation({
  bloc,
  onRefaite,
}: {
  bloc: BlocDeSimulation;
  /** Le bloc refait remplace celui que l'écran montre, et que l'export emporte. */
  onRefaite: (bloc: BlocDeSimulation) => void;
}) {
  const { t, locale } = useI18n();
  const [choisi, setChoisi] = useState(0);
  const [ecrites, setEcrites] = useState<Record<string, string>>(() =>
    Object.fromEntries(bloc.variables.map((v) => [v.id, montantASaisir(v.valeur, locale)])),
  );
  const [refus, setRefus] = useState<"saisie.refus.illisible" | "pme.bloc.simulation.echec" | null>(
    null,
  );
  const attente = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** La dernière demande : une réponse plus ancienne, arrivée après, ne la recouvre pas. */
  const demande = useRef(0);
  useEffect(
    () => () => {
      clearTimeout(attente.current);
      demande.current = -1;
    },
    [],
  );

  const ecrire = (id: string, texte: string) => {
    const suite = { ...ecrites, [id]: texte };
    setEcrites(suite);
    clearTimeout(attente.current);
    const numero = ++demande.current;
    const valeurs: Record<string, string> = {};
    for (const [nom, ecrite] of Object.entries(suite)) {
      const lue = saisieDecimale(ecrite);
      if (lue === null) {
        setRefus("saisie.refus.illisible");
        return;
      }
      valeurs[nom] = lue;
    }
    setRefus(null);
    attente.current = setTimeout(() => {
      office()
        .malica.simuler({ simulation: bloc, valeurs, locale })
        .then((refaite) => {
          if (numero === demande.current) onRefaite(refaite);
        })
        .catch(() => {
          if (numero === demande.current) setRefus("pme.bloc.simulation.echec");
        });
    }, REPIT_MS);
  };

  const cas = bloc.cas[choisi] ?? bloc.cas[0]!;
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        {bloc.variables.map((v) => (
          <label key={v.id} className="flex items-center gap-2 text-[0.875rem]">
            <span className="text-muted-foreground">{v.libelle}</span>
            <input
              type="text"
              inputMode="decimal"
              dir="ltr"
              autoComplete="off"
              value={ecrites[v.id] ?? ""}
              aria-invalid={saisieDecimale(ecrites[v.id] ?? "") === null}
              onChange={(e) => ecrire(v.id, e.target.value)}
              className="h-11 w-28 shrink-0 rounded-[var(--bloc-r2,0px)] border border-border bg-background px-3 text-end font-mono text-base tabular-nums"
            />
            <span className="shrink-0 text-muted-foreground">{v.unite}</span>
          </label>
        ))}
      </div>
      {refus ? (
        <p role="alert" className="m-0 text-[0.8125rem] text-signal-stop">
          {t(refus)}
        </p>
      ) : null}
      {bloc.cas.length > 1 ? (
        <div
          role="group"
          aria-label={t("pme.bloc.simulation.choisir")}
          className="flex w-fit max-w-full flex-wrap gap-0.5 rounded-[1.375rem] bg-muted p-[3px]"
        >
          {bloc.cas.map((c, i) => (
            <button
              key={c.libelle}
              type="button"
              aria-pressed={i === choisi}
              onClick={() => setChoisi(i)}
              className="min-h-[2.375rem] rounded-full px-3.5 text-[0.875rem] text-muted-foreground doigt:min-h-11 aria-pressed:bg-foreground aria-pressed:font-semibold aria-pressed:text-background"
            >
              {c.libelle}
            </button>
          ))}
        </div>
      ) : null}
      <div aria-hidden className="flex h-[2.125rem] gap-[3px]">
        {cas.parts.map((p, i) =>
          p.part > 0 ? (
            <span
              key={p.libelle}
              className={cn(
                "min-w-[3px] basis-0 rounded-[6px] motion-safe:transition-[flex-grow] motion-safe:duration-300",
                COULEURS[i],
              )}
              style={{ flexGrow: p.part }}
            />
          ) : null,
        )}
      </div>
      <dl aria-live="polite" className="m-0 flex flex-wrap gap-x-7 gap-y-3">
        {cas.parts.map((p, i) => (
          <div key={p.libelle}>
            <dt className="flex items-center gap-1.5 text-[0.8125rem] text-muted-foreground">
              <span aria-hidden className={cn("size-2.5 shrink-0 rounded-[3px]", COULEURS[i])} />
              {p.libelle}
            </dt>
            <dd className="m-0">
              <Somme somme={p} />
            </dd>
          </div>
        ))}
        {cas.total ? (
          <div className="ms-auto text-end">
            <dt className="text-[0.8125rem] text-muted-foreground">{cas.total.libelle}</dt>
            <dd className="m-0">
              <Somme somme={cas.total} />
            </dd>
          </div>
        ) : null}
      </dl>
    </div>
  );
}
