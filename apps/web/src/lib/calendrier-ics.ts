/**
 * Le calendrier des échéances, en fichier iCalendar (RFC 5545), pour l'agenda de la personne.
 *
 * Une échéance non faite devient un événement d'une journée, à la date retenue. Le texte vient des
 * données (l'obligation, sa période, le client) : rien n'est écrit en dur ici que la syntaxe du
 * format.
 */
export interface EvenementDEcheance {
  id: string;
  /** La date retenue, AAAA-MM-JJ. */
  date: string;
  titre: string;
  description: string;
}

/** Échappe un texte selon la RFC 5545 (§ 3.3.11). */
function texte(valeur: string): string {
  return valeur
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

/** Plie une ligne au-delà de 75 octets (§ 3.1). */
function plier(ligne: string): string {
  const octets = new TextEncoder();
  const morceaux: string[] = [];
  let courant = "";
  for (const c of ligne) {
    if (octets.encode(courant + c).length > (morceaux.length === 0 ? 75 : 74)) {
      morceaux.push(courant);
      courant = c;
    } else {
      courant += c;
    }
  }
  morceaux.push(courant);
  return morceaux.join("\r\n ");
}

const jour = (iso: string) => iso.slice(0, 10).replace(/-/g, "");

/** Le lendemain d'une date AAAA-MM-JJ : la fin exclusive d'un événement d'une journée. */
function lendemain(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export function calendrierIcs(
  evenements: readonly EvenementDEcheance[],
  produit: string,
  maintenant: Date,
): string {
  const horodatage = maintenant
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
  const lignes = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:${texte(produit)}`,
    "CALSCALE:GREGORIAN",
    ...evenements.flatMap((e) => [
      "BEGIN:VEVENT",
      `UID:${e.id}`,
      `DTSTAMP:${horodatage}`,
      `DTSTART;VALUE=DATE:${jour(e.date)}`,
      `DTEND;VALUE=DATE:${jour(lendemain(e.date))}`,
      `SUMMARY:${texte(e.titre)}`,
      `DESCRIPTION:${texte(e.description)}`,
      "END:VEVENT",
    ]),
    "END:VCALENDAR",
  ];
  return lignes.map(plier).join("\r\n") + "\r\n";
}
