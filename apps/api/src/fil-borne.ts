/**
 * Un travail dans un fil à part, borné en temps et en mémoire.
 *
 * pdf.js, sous Node, fait tout son travail dans des microtâches du fil qui l'appelle : aucune
 * minuterie n'y a la main, et un PDF pathologique tiendrait l'API entière. Un fil, lui, se TERMINE
 * de l'extérieur, et son tas se borne (`resourceLimits`). Partagé par le rendu (`miniature.ts`) et
 * la lecture des PDF (`malica/lecture/pdf-pages.ts`).
 */
import { Worker } from "node:worker_threads";

export interface BornesDuFil {
  delaiMs: number;
  /** Le tas JavaScript du fil, en Mo ; les pixels des images vivent hors de ce tas. */
  memoireMo: number;
}

export type IssueDuFil<R> = { fini: true; valeur: R } | { fini: false; borne: "delai" | "memoire" };

/**
 * Lance `module` et lui donne `donnees`. `recevoir` est appelé à chaque message : il rend
 * `{ valeur }` quand le travail est fini, `{ prolonger }` pour accorder du temps de plus (un
 * travail qui avance page par page), ou rien. Le fil est terminé dans tous les cas. Une erreur du
 * fil autre que ses bornes LÈVE.
 */
export function dansUnFilBorne<M, R>(
  module: URL,
  donnees: unknown,
  transferts: ArrayBuffer[],
  bornes: BornesDuFil,
  recevoir: (message: M) => { valeur: R } | { prolonger: number } | undefined,
): Promise<IssueDuFil<R>> {
  return new Promise((resoudre, rejeter) => {
    const fil = new Worker(module, {
      workerData: donnees,
      transferList: transferts,
      resourceLimits: { maxOldGenerationSizeMb: bornes.memoireMo },
    });
    let reglee = false;
    const regler = (suite: () => void) => {
      if (reglee) return;
      reglee = true;
      clearTimeout(minuterie);
      void fil.terminate();
      suite();
    };
    const auDelai = () => regler(() => resoudre({ fini: false, borne: "delai" }));
    let echeance = performance.now() + bornes.delaiMs;
    let minuterie = setTimeout(auDelai, bornes.delaiMs);
    fil.on("message", (message: M) => {
      if (reglee) return;
      try {
        const suite = recevoir(message);
        if (!suite) return;
        if ("valeur" in suite) {
          regler(() => resoudre({ fini: true, valeur: suite.valeur }));
          return;
        }
        echeance += suite.prolonger;
        clearTimeout(minuterie);
        minuterie = setTimeout(auDelai, Math.max(0, echeance - performance.now()));
      } catch (erreur) {
        regler(() => rejeter(erreur));
      }
    });
    fil.once("error", (erreur: Error & { code?: string }) =>
      regler(() =>
        erreur.code === "ERR_WORKER_OUT_OF_MEMORY"
          ? resoudre({ fini: false, borne: "memoire" })
          : rejeter(erreur),
      ),
    );
    fil.once("exit", (code) =>
      regler(() => rejeter(new Error(`travail sur le PDF interrompu (code ${code})`))),
    );
  });
}
