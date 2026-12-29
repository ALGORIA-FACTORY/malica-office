package com.algoriafactory.malica;

import android.webkit.WebView;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.WebViewListener;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * La page et l'envoi application fermée se passent la main
 * (`capabilities/envoi-application-fermee.ts`).
 */
@CapacitorPlugin(name = "EnvoiDesPieces")
public class EnvoiDesPiecesPlugin extends Plugin {

    /** Attendre un verrou ne doit retenir ni l'écran, ni les autres greffons, ni l'autre verrou. */
    private final ExecutorService attente = Executors.newCachedThreadPool();
    /** Les verrous de la page. Une page qui disparaît les laisserait pris. */
    private final Set<Verrous.Verrou> tenus = new HashSet<>();
    /** Le numéro de la page : ce que demandait une page disparue ne se prend plus. */
    private int page = 0;

    @Override
    public void load() {
        getBridge().addWebViewListener(
            new WebViewListener() {
                @Override
                public void onPageStarted(WebView vue) {
                    // Une page rechargée (mise à jour en vol) ne rend plus rien.
                    oublierLaPage();
                }
            }
        );
    }

    @PluginMethod
    public void prendre(PluginCall call) {
        Verrous.Verrou verrou = Verrous.nomme(call.getString("verrou"));
        if (verrou == null) {
            call.reject("verrou inconnu");
            return;
        }
        int demandeuse;
        synchronized (tenus) {
            demandeuse = page;
        }
        attente.execute(() -> {
            try {
                verrou.prendre();
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                call.reject("attente interrompue");
                return;
            }
            synchronized (tenus) {
                if (demandeuse != page) {
                    verrou.rendre();
                    return;
                }
                tenus.add(verrou);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void rendre(PluginCall call) {
        Verrous.Verrou verrou = Verrous.nomme(call.getString("verrou"));
        synchronized (tenus) {
            if (tenus.remove(verrou)) verrou.rendre();
        }
        call.resolve();
    }

    @PluginMethod
    public void programmer(PluginCall call) {
        String base = call.getString("base");
        String client = call.getString("client");
        if (base == null || client == null) {
            call.reject("adresse ou version absente");
            return;
        }
        EnvoiDesPieces.programmer(getContext().getApplicationContext(), base, client);
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        oublierLaPage();
        attente.shutdownNow();
    }

    private void oublierLaPage() {
        synchronized (tenus) {
            page += 1;
            for (Verrous.Verrou verrou : tenus) verrou.rendre();
            tenus.clear();
        }
    }
}
