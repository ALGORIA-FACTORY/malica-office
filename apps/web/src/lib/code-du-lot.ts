/** « 044 » : le numéro d'un lot sur trois chiffres, tel que la maquette l'écrit (« L044 »). */
export const codeDuLot = (n: number) => String(n).padStart(3, "0");
