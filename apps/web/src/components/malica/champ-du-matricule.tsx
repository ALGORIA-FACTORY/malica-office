/**
 * Le champ du matricule fiscal, le même partout où on le tape : l'arrivée, la première visite,
 * une société de plus, la fiche d'un client du cabinet.
 *
 * Le gabarit du matricule est affiché derrière la saisie (« ________/_/_/___ ») : la personne
 * tape les chiffres et les lettres, les séparateurs se posent seuls, un caractère qui ne va pas
 * dans sa case est refusé tout de suite, et la case dit ce qu'elle attend. Un matricule collé est
 * remis en forme. La forme vient du pack (`identite.formatDuMatricule`) : sans elle (juridiction
 * pas encore choisie), le champ reste libre.
 *
 * Un matricule déjà enregistré s'affiche tel qu'il est : le masque ne s'applique qu'à la frappe.
 */
import { useQuery } from "@tanstack/react-query";
import { useId, useLayoutEffect, useRef, useState, type InputHTMLAttributes } from "react";

import { useI18n } from "@/i18n";
import { office } from "@/verticals/malica-office/composition";
import { gabaritDuMatricule, masquer, type CaseDuMatricule } from "@/lib/masque-du-matricule";
import { cn } from "@/lib/utils";

import "@/styles-champ-du-matricule.css";

type Attributs = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "dir">;

export function ChampDuMatricule({
  jurisdiction,
  value,
  onChange,
  className,
  ...attributs
}: Attributs & {
  /** La juridiction dont le pack donne la forme ; vide, le champ est libre. */
  readonly jurisdiction: string;
  readonly value: string;
  readonly onChange: (valeur: string) => void;
}) {
  const { t } = useI18n();
  const aideId = useId();
  const champ = useRef<HTMLInputElement>(null);
  const [attendu, setAttendu] = useState<CaseDuMatricule | null>(null);
  const [cadre, setCadre] = useState<React.CSSProperties>({});
  const format = useQuery({
    queryKey: ["format-du-matricule", jurisdiction],
    queryFn: () => office().identity.formatDuMatricule(jurisdiction),
    enabled: jurisdiction !== "",
    staleTime: Infinity,
  });
  // Une forme sans noyau ni groupes ne masque rien : le champ reste libre.
  const forme =
    format.data && typeof format.data.noyau === "number" && Array.isArray(format.data.groupes)
      ? format.data
      : null;
  const gabarit = forme ? gabaritDuMatricule(forme) : null;
  // Le gabarit ne se montre que derrière une saisie qu'il porte (pas un matricule d'avant).
  const porte = forme !== null && masquer(value, forme).texte === value;

  /*
   * Le gabarit se pose exactement sous le texte du champ : même police, même retrait. Le champ
   * garde le style de chaque écran ; on lit le sien plutôt que de le recopier.
   */
  useLayoutEffect(() => {
    const el = champ.current;
    if (!el) return;
    const s = getComputedStyle(el);
    setCadre({
      paddingInlineStart: `calc(${s.paddingLeft} + ${s.borderLeftWidth})`,
      fontSize: s.fontSize,
      letterSpacing: s.letterSpacing,
    });
  }, [gabarit]);

  const aide = attendu ? t(attendu === "chiffre" ? "mf.masque.chiffre" : "mf.masque.lettre") : null;
  const decrit = [attributs["aria-describedby"], aide ? aideId : null].filter(Boolean).join(" ");

  return (
    <span className="champ-mf">
      <span className="champ-mf-boite" dir="ltr">
        <input
          {...attributs}
          ref={champ}
          dir="ltr"
          value={value}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          aria-invalid={attendu ? true : undefined}
          aria-describedby={decrit || undefined}
          className={cn(className, gabarit && "champ-mf-saisie")}
          onChange={(e) => {
            if (!forme) {
              onChange(e.target.value);
              return;
            }
            const m = masquer(e.target.value, forme);
            setAttendu(m.attendu);
            onChange(m.texte);
          }}
          onBlur={(e) => {
            setAttendu(null);
            attributs.onBlur?.(e);
          }}
        />
        {gabarit && porte && !attributs.disabled ? (
          <span className="champ-mf-gabarit" style={cadre} aria-hidden>
            <span className="champ-mf-tape">{value}</span>
            {gabarit.slice(value.length)}
          </span>
        ) : null}
      </span>
      {aide ? (
        <span id={aideId} role="status" className="champ-mf-refus">
          {aide}
        </span>
      ) : null}
    </span>
  );
}
