/**
 * Un nombre à décimales, tapé comme on l'écrit : « 1 250,500 », « 1250.5 » ou en chiffres arabes.
 *
 * Pas un `type="number"` : selon la langue du navigateur (Chrome en arabe ou en anglais), il efface
 * la virgule tapée — « 1250,500 » y devient 1 250 500 — et la molette en change la valeur.
 *
 * Un nombre se lit de gauche à droite, en arabe aussi : sans quoi « -2,5 » s'y lirait « 2,5- » et
 * « 1 250 », « 250 1 ». Le champ garde pourtant sa place du texte : le bord de début de l'écran.
 *
 * L'écran reçoit le nombre relu (« 1250.500 »), vide tant qu'il ne se lit pas ; le champ garde ce
 * qui est tapé et, dans un formulaire, dit pourquoi il ne part pas.
 */
import { saisieDecimale } from "@malica/socle/saisie-decimale";
import { useLayoutEffect, useRef, useState, type InputHTMLAttributes } from "react";

import { useI18n } from "@/i18n";
import { montantASaisir } from "@/lib/lisible";
import { phraseDuRefus } from "@/lib/refus-de-saisie";
import { cn } from "@/lib/utils";

type Attributs = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "onChange" | "max">;

export function ChampDecimal({
  valeur,
  onChange,
  decimales = 3,
  signe = false,
  borne,
  className,
  ...reste
}: Attributs & {
  valeur: string;
  onChange: (valeur: string) => void;
  decimales?: number;
  /** Une quantité peut être négative (une reprise). */
  signe?: boolean;
  borne?: { max: number; message: string };
}) {
  const { t, locale } = useI18n();
  const champ = useRef<HTMLInputElement>(null);
  const [tape, setTape] = useState({ texte: "", valeur: "" });
  const texte = tape.valeur === valeur && tape.texte ? tape.texte : montantASaisir(valeur, locale);
  const sansSigne = signe ? texte.replace(/^\s*[-−]/u, "") : texte;
  const refus = phraseDuRefus(sansSigne, decimales);
  const message = refus ? t(refus) : borne && Number(valeur) > borne.max ? borne.message : "";
  useLayoutEffect(() => champ.current?.setCustomValidity(message), [message]);
  return (
    <input
      autoComplete="off"
      {...reste}
      ref={champ}
      type="text"
      dir="ltr"
      className={cn("rtl:text-right", className)}
      inputMode={signe ? "text" : "decimal"}
      value={texte}
      onChange={(e) => {
        const saisi = e.target.value;
        const positif = signe ? saisi.replace(/^\s*[-−]/u, "") : saisi;
        const lu = saisieDecimale(positif);
        const relu = lu === null ? "" : positif === saisi ? lu : `-${lu}`;
        setTape({ texte: saisi, valeur: relu });
        onChange(relu);
      }}
    />
  );
}
