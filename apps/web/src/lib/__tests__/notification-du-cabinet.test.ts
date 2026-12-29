/**
 * Ce que Malica Office demande de payer à la comptabilité se compte parmi ce qui attend un geste, et
 * mène à la page de sa facture.
 */
import type { Notification } from "@malica/socle/ports/repositories";
import { describe, expect, it } from "vitest";

import { ATTEND_LE_CABINET, ailleursDeLaNotification } from "../notification-du-cabinet";

const avis = (kind: string) => ({ kind, payload: {}, readAt: null }) as unknown as Notification;

describe("les avis de facturation de la comptabilité", () => {
  it.each(["releve.cabinet", "releve.bloque", "releve.suspension_proche", "releve.suspendu"])(
    "%s attend un geste et mène à la facture",
    (kind) => {
      expect(ATTEND_LE_CABINET.has(kind)).toBe(true);
      expect(ailleursDeLaNotification(avis(kind))).toBe("/cabinet/honoraires");
    },
  );

  it.each(["facture.emise.cabinet", "facture.reglee.cabinet", "paiement.recu.cabinet"])(
    "%s informe : elle mène à la facture sans attendre de geste",
    (kind) => {
      expect(ATTEND_LE_CABINET.has(kind)).toBe(false);
      expect(ailleursDeLaNotification(avis(kind))).toBe("/cabinet/honoraires");
    },
  );
});
