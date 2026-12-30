/**
 * L'adresse de Qwen : toutes les formes saisies se réduisent à la même origine.
 */
import { expect, it } from "vitest";

import { origineQwen } from "../origine-qwen.ts";

it.each([
  "https://h.example",
  "https://h.example/",
  "https://h.example/compatible-mode",
  "https://h.example/compatible-mode/v1",
  "https://h.example/compatible-mode/v1/",
])("l'adresse de Qwen se réduit à son origine : %s", (base) => {
  expect(origineQwen(base)).toBe("https://h.example");
});
