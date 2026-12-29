package com.algoriafactory.malica;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.firebase.FirebaseApp;

/**
 * Ce que le greffon des avis de Capacitor ne dit pas : cette application
 * sait-elle recevoir un avis (une construction sans configuration Firebase
 * s'arrêterait à l'inscription), et comment rouvrir des avis coupés dans le
 * téléphone.
 */
@CapacitorPlugin(name = "AvisDuTelephone")
public class AvisDuTelephonePlugin extends Plugin {

    /** Le canal nommé par le manifeste (`default_notification_channel_id`). */
    @Override
    public void load() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationChannel canal = new NotificationChannel(
            getContext().getString(R.string.canal_des_avis),
            getContext().getString(R.string.canal_des_avis_nom),
            NotificationManager.IMPORTANCE_DEFAULT
        );
        // Recréer un canal existant ne change que son nom : la langue suit, le choix de la personne reste.
        getContext().getSystemService(NotificationManager.class).createNotificationChannel(canal);
    }

    @PluginMethod
    public void disponible(PluginCall call) {
        call.resolve(new JSObject().put("disponible", !FirebaseApp.getApps(getContext()).isEmpty()));
    }

    @PluginMethod
    public void ouvrirLesReglages(PluginCall call) {
        String paquet = getContext().getPackageName();
        Intent reglages = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, paquet)
            : new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", paquet, null));
        getActivity().startActivity(reglages);
        call.resolve();
    }
}
