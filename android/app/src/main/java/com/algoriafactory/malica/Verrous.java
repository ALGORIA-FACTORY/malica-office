package com.algoriafactory.malica;

import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Ce qui ne se fait jamais à deux : avancer la file d'envoi, tourner le jeton de
 * la session. La page et l'envoi application fermée vivent dans le même
 * processus ; s'il meurt, le verrou meurt avec lui.
 */
final class Verrous {

    static final class Verrou {
        private final Semaphore place = new Semaphore(1, true);
        private final AtomicInteger attendus = new AtomicInteger();

        /** Attend son tour, et le fait savoir à qui travaille. */
        void prendre() throws InterruptedException {
            attendus.incrementAndGet();
            try {
                place.acquire();
            } finally {
                attendus.decrementAndGet();
            }
        }

        boolean essayer(long secondes) throws InterruptedException {
            return place.tryAcquire(secondes, TimeUnit.SECONDS);
        }

        void rendre() {
            place.release();
        }

        /** Quelqu'un attend : celui qui travaille s'arrête après le pas en cours. */
        boolean attendu() {
            return attendus.get() > 0;
        }
    }

    static final Verrou FILE = new Verrou();
    static final Verrou SESSION = new Verrou();

    static Verrou nomme(String nom) {
        if ("file".equals(nom)) return FILE;
        if ("session".equals(nom)) return SESSION;
        return null;
    }

    private Verrous() {}
}
