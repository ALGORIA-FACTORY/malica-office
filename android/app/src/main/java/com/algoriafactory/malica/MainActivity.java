package com.algoriafactory.malica;

import android.os.Bundle;

import androidx.activity.EdgeToEdge;

import com.getcapacitor.BridgeActivity;

/*
 * Bord à bord sur toutes les versions d'Android, pas seulement à partir de la
 * 15 où il est imposé : un seul comportement à éprouver, et la recommandation
 * de Play pour les applications qui visent le SDK 35 et plus. Les zones sûres
 * sont tenues par la page (SystemBars de Capacitor, `pt-safe`).
 */
public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        EdgeToEdge.enable(this);
        super.onCreate(savedInstanceState);
    }
}
