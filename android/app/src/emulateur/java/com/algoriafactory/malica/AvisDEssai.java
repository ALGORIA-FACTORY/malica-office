package com.algoriafactory.malica;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import java.util.HashMap;
import java.util.Map;

/**
 * L'émulateur de la CI n'a pas les services de Google : l'avis lui arrive par
 * `adb shell am broadcast` (android/maestro-ci/lire-un-avis.sh), avec les mêmes
 * données que celles du serveur. Dans cette saveur seulement.
 */
public class AvisDEssai extends BroadcastReceiver {

    @Override
    public void onReceive(Context contexte, Intent intention) {
        Map<String, String> avis = new HashMap<>();
        for (String cle : new String[] { "code", "titre", "corps", "chemin" }) avis.put(cle, intention.getStringExtra(cle));
        AvisDeMalica.montrer(contexte, "essai", avis);
    }
}
