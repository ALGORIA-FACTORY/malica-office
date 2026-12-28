// @vitest-environment jsdom
/** Ce qui doit repartir seul repart : tout de suite, au retour du réseau, au premier plan. */
import { expect, it, vi } from "vitest";

import { auRetour } from "../au-retour";

it("rejoue le geste au retour du réseau et au premier plan, jusqu'à l'arrêt", () => {
  const geste = vi.fn();
  const visible = vi.spyOn(document, "visibilityState", "get");
  const arreter = auRetour(geste);
  expect(geste).toHaveBeenCalledTimes(1);
  window.dispatchEvent(new Event("online"));
  expect(geste).toHaveBeenCalledTimes(2);
  visible.mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  expect(geste).toHaveBeenCalledTimes(2);
  visible.mockReturnValue("visible");
  document.dispatchEvent(new Event("visibilitychange"));
  expect(geste).toHaveBeenCalledTimes(3);
  arreter();
  window.dispatchEvent(new Event("online"));
  document.dispatchEvent(new Event("visibilitychange"));
  expect(geste).toHaveBeenCalledTimes(3);
  visible.mockRestore();
});
