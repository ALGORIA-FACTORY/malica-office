/**
 * Le calendrier des échéances exporté en iCalendar (`calendrier-ics.ts`) : une échéance devient un
 * événement d'une journée, le texte est échappé selon la RFC 5545 et chaque ligne finit en CRLF.
 * Un fichier mal formé est refusé en silence par l'agenda du téléphone : ce test le garde lisible.
 */
import { describe, expect, it } from "vitest";

import { calendrierIcs } from "../calendrier-ics";

describe("le calendrier des échéances en iCalendar", () => {
  const ics = calendrierIcs(
    [
      {
        id: "e1",
        date: "2026-12-31",
        titre: "Déclaration mensuelle; novembre, TVA",
        description: "Transports Ksar\nart. 39",
      },
    ],
    "Malica Office",
    new Date("2026-12-14T22:00:00.000Z"),
  );

  it("un événement d'une journée, à la date retenue, fin exclusive au lendemain", () => {
    expect(ics).toContain("DTSTART;VALUE=DATE:20261231");
    expect(ics).toContain("DTEND;VALUE=DATE:20270101");
    expect(ics).toContain("DTSTAMP:20261214T220000Z");
  });

  it("échappe le texte et termine chaque ligne par CRLF", () => {
    expect(ics).toContain("SUMMARY:Déclaration mensuelle\\; novembre\\, TVA");
    expect(ics).toContain("DESCRIPTION:Transports Ksar\\nart. 39");
    expect(ics.split("\r\n").every((l) => !l.includes("\n"))).toBe(true);
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
  });

  it("plie une ligne trop longue", () => {
    const long = calendrierIcs(
      [{ id: "e2", date: "2026-12-31", titre: "x".repeat(200), description: "" }],
      "p",
      new Date(0),
    );
    const resume = long.split("\r\n").filter((l) => l.startsWith("SUMMARY") || l.startsWith(" "));
    expect(resume.length).toBeGreaterThan(1);
    expect(resume.every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
  });
});
