/** Des gestes l'un après l'autre, qu'ils aboutissent ou non. */
export function enSerie() {
  let dernier: Promise<unknown> = Promise.resolve();
  return <T>(geste: () => Promise<T>): Promise<T> => {
    const suivant = dernier.then(geste);
    dernier = suivant.catch(() => undefined);
    return suivant;
  };
}
