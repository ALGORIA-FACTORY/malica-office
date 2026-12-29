/**
 * `/pme/abonnement`, l'adresse des courriels : la page de l'abonnement sur le
 * web, les réglages dans la coque, qui ne vend rien.
 */
import { isRedirect } from "@tanstack/react-router";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.doUnmock("@/capabilities/coque");
  vi.resetModules();
});

async function destination(commerce: boolean): Promise<unknown> {
  vi.doMock("@/capabilities/coque", () => ({ COMMERCE: commerce }));
  const { Route } = await import("@/routes/_authenticated/pme.abonnement");
  try {
    (Route.options.beforeLoad as unknown as () => void)();
  } catch (e) {
    if (isRedirect(e)) return { to: e.options.to, search: e.options.search };
    throw e;
  }
  return null;
}

it("mène à l'abonnement sur le web", async () => {
  expect(await destination(true)).toEqual({
    to: "/pme/reglages",
    search: { page: "abonnement" },
  });
});

it("ramène aux réglages dans la coque, sans la page de l'abonnement", async () => {
  expect(await destination(false)).toEqual({ to: "/pme/reglages", search: undefined });
});
