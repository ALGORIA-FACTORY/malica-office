package com.algoriafactory.malica;

import androidx.appcompat.app.AppCompatDelegate;
import androidx.core.os.LocaleListCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * La langue de l'application, celle d'Android (Paramètres › Applications ›
 * Malica Office › Langue), tenue dans les deux sens avec celle de l'écran.
 *
 * Android 13 et plus la range lui-même ; avant, AppCompat la garde
 * (`autoStoreLocales`, AndroidManifest.xml). Les langues proposées sont celles
 * de `res/xml/locales_config.xml`, les mêmes que l'écran (`messages-langues.ts`).
 * L'activité déclare `locale|layoutDirection` dans ses `configChanges` : changer
 * de langue ne recrée pas la WebView, la page bascule d'elle-même.
 */
@CapacitorPlugin(name = "LangueDeLApp")
public class LangueDeLAppPlugin extends Plugin {

    /** La langue choisie pour l'application ; rien si la personne suit celle du téléphone. */
    @PluginMethod
    public void lire(PluginCall call) {
        LocaleListCompat langues = AppCompatDelegate.getApplicationLocales();
        JSObject reponse = new JSObject();
        if (!langues.isEmpty() && langues.get(0) != null) {
            reponse.put("langue", langues.get(0).getLanguage());
        }
        call.resolve(reponse);
    }

    /** Range la langue de l'écran comme langue de l'application. */
    @PluginMethod
    public void poser(PluginCall call) {
        String langue = call.getString("langue");
        if (langue == null || langue.isEmpty()) {
            call.reject("langue absente");
            return;
        }
        getActivity().runOnUiThread(() -> {
            AppCompatDelegate.setApplicationLocales(LocaleListCompat.forLanguageTags(langue));
            call.resolve();
        });
    }
}
