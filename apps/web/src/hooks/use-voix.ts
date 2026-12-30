/**
 * La voix avec Malica — planche 8, approuvée le 7 novembre 2026.
 *
 * Deux choses que le navigateur sait déjà faire, et rien d'autre :
 *   — écouter (`SpeechRecognition`) : la question dite devient le texte
 *     envoyé à Malica, par le même appel que le clavier ;
 *   — lire à voix haute (`speechSynthesis`) la réponse d'une question posée
 *     à la voix.
 *
 * « Que ce qui existe » : là où l'appareil ne sait pas écouter (certaines
 * coques Android, Firefox), le micro ne s'affiche pas. Un bouton qui ne fait
 * rien se tape une fois, pas deux.
 */
import { useCallback, useEffect, useRef, useState } from "react";

interface ResultatDeDictee {
  readonly isFinal: boolean;
  readonly 0: { readonly transcript: string };
}
interface EvenementDeDictee {
  readonly resultIndex: number;
  readonly results: ArrayLike<ResultatDeDictee>;
}
interface Dictee {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: EvenementDeDictee) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { readonly error?: string }) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
/** Pourquoi la dictée s'est arrêtée sans rien donner. */
export type PanneDeDictee = "refus" | "sansMicro" | "reseau" | "silence" | "echec";

/**
 * Les codes du navigateur (`SpeechRecognitionErrorEvent.error`). `service-not-allowed` n'est pas ici :
 * c'est la dictée que l'appareil refuse, pas le micro ; elle se dit comme une panne ordinaire.
 */
const PANNES: Readonly<Record<string, PanneDeDictee>> = {
  "not-allowed": "refus",
  "audio-capture": "sansMicro",
  network: "reseau",
  "no-speech": "silence",
};

type ConstructeurDeDictee = new () => Dictee;

function constructeur(): ConstructeurDeDictee | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: ConstructeurDeDictee;
    webkitSpeechRecognition?: ConstructeurDeDictee;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** La langue parlée, au format que le navigateur attend. */
function langueParlee(locale: string): string {
  if (locale.startsWith("ar")) return "ar-TN";
  if (locale.startsWith("en")) return "en-US";
  return "fr-FR";
}

export function useVoix(locale: string) {
  const [ecoute, setEcoute] = useState(false);
  const [entendu, setEntendu] = useState("");
  const [panne, setPanne] = useState<PanneDeDictee | null>(null);
  const [parle, setParle] = useState(false);
  const dictee = useRef<Dictee | null>(null);
  const [disponible, setDisponible] = useState(false);

  // Lu après le montage : le rendu serveur ne connaît pas le navigateur.
  const [peutLire, setPeutLire] = useState(false);
  useEffect(() => {
    setDisponible(constructeur() !== null);
    setPeutLire("speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined");
  }, []);

  useEffect(
    () => () => {
      dictee.current?.abort();
      if (typeof window !== "undefined") window.speechSynthesis?.cancel();
    },
    [],
  );

  const ecouter = useCallback(() => {
    const C = constructeur();
    if (!C) return;
    window.speechSynthesis?.cancel();
    setParle(false);
    const d = new C();
    d.lang = langueParlee(locale);
    d.interimResults = true;
    d.continuous = false;
    let quelqueChose = false;
    // Une dictée remplacée ou abandonnée se termine après coup : elle ne parle plus pour l'écran.
    const finir = (raison: PanneDeDictee) => {
      if (dictee.current !== d) return;
      setEcoute(false);
      if (!quelqueChose) setPanne((deja) => deja ?? raison);
    };
    d.onresult = (e) => {
      let texte = "";
      for (let i = 0; i < e.results.length; i += 1) texte += e.results[i]![0].transcript;
      quelqueChose = texte.trim() !== "";
      setEntendu(texte);
    };
    d.onend = () => finir("silence");
    d.onerror = (e) => finir(PANNES[e.error ?? ""] ?? "echec");
    dictee.current = d;
    setEntendu("");
    setPanne(null);
    setEcoute(true);
    try {
      d.start();
    } catch {
      finir("echec");
    }
  }, [locale]);

  /** Arrêter d'écouter ; ce qui a été entendu reste dans `entendu`. */
  const arreter = useCallback(() => {
    dictee.current?.stop();
    setEcoute(false);
  }, []);

  const annuler = useCallback(() => {
    const d = dictee.current;
    dictee.current = null;
    d?.abort();
    setEcoute(false);
    setEntendu("");
    setPanne(null);
  }, []);

  /** Lire une réponse à voix haute, si l'appareil sait le faire. */
  const lire = useCallback(
    (texte: string) => {
      const s = typeof window !== "undefined" ? window.speechSynthesis : undefined;
      if (!s || typeof SpeechSynthesisUtterance === "undefined") return;
      s.cancel();
      const u = new SpeechSynthesisUtterance(texte);
      u.lang = langueParlee(locale);
      u.onend = () => setParle(false);
      u.onerror = () => setParle(false);
      setParle(true);
      s.speak(u);
    },
    [locale],
  );

  const taire = useCallback(() => {
    window.speechSynthesis?.cancel();
    setParle(false);
  }, []);

  return {
    disponible,
    peutLire,
    ecoute,
    entendu,
    panne,
    parle,
    ecouter,
    arreter,
    annuler,
    lire,
    taire,
  };
}
