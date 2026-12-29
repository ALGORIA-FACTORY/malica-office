package com.algoriafactory.malica;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Les greffons propres à l'application s'inscrivent avant que le pont ne démarre.
        registerPlugin(LangueDeLAppPlugin.class);
        registerPlugin(EcranProtegePlugin.class);
        registerPlugin(EnvoiDesPiecesPlugin.class);
        registerPlugin(AvisDuTelephonePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
