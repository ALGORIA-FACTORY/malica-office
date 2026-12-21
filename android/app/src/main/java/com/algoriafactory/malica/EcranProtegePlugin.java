package com.algoriafactory.malica;

import android.view.WindowManager;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * L'écran protégé, quand le verrouillage est actif (Réglages › Verrouillage) :
 * Android ne garde aucune image de l'application dans les applications
 * récentes, et ne laisse ni capture ni enregistrement de l'écran. Sans cela,
 * l'aperçu des applications récentes montrerait le dossier ouvert, même
 * l'application verrouillée.
 */
@CapacitorPlugin(name = "EcranProtege")
public class EcranProtegePlugin extends Plugin {

    @PluginMethod
    public void poser(PluginCall call) {
        boolean protege = Boolean.TRUE.equals(call.getBoolean("protege", false));
        getActivity()
            .runOnUiThread(
                () -> {
                    if (protege) {
                        getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
                    } else {
                        getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
                    }
                    call.resolve();
                }
            );
    }
}
