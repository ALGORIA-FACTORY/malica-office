/** Un refus métier, rendu comme tel au client (22023), jamais comme une panne. */
export function refusMetier(message: string): Error {
  return Object.assign(new Error(message), { code: "22023" });
}
