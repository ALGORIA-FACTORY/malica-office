package com.algoriafactory.malica;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Base64;
import java.io.IOException;
import java.security.SecureRandom;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * La session que la page a gardée dans le stockage de l'application
 * (`jetons.ts`), reprise sans elle.
 *
 * Le jeton long tourne à chaque usage. Le tour suit la même règle que la page
 * (`rafraichir.ts`) : le secret suivant est rangé AVANT d'être proposé, donc une
 * réponse perdue se rattrape. Un refus, lui, ne se conclut pas ici : la page
 * saura si la session est finie.
 */
final class SessionGardee implements FileDEnvoi.Session {

    /** Le rangement du greffon Preferences de Capacitor, et les clés de `jetons.ts`. */
    private static final String RANGEMENT = "CapacitorStorage";
    private static final String LONG = "malica.jeton-long";
    private static final String PROCHAIN = "malica.jeton-prochain";
    private static final String COMPTE = "malica.compte";
    private static final String FERMETURES = "malica.sessions-a-fermer";
    private static final int ATTENTE_S = 20;

    private final SharedPreferences rangement;
    private final String base;
    private final String client;

    SessionGardee(Context contexte, String base, String client) {
        this.rangement = contexte.getSharedPreferences(RANGEMENT, Context.MODE_PRIVATE);
        this.base = base;
        this.client = client;
    }

    @Override
    public String compteId() {
        try {
            String compte = rangement.getString(COMPTE, null);
            return compte == null ? null : new JSONObject(compte).getString("id");
        } catch (JSONException e) {
            return null;
        }
    }

    @Override
    public String ouvrir() throws IOException {
        try {
            if (!Verrous.SESSION.essayer(ATTENTE_S)) return null;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return null;
        }
        try {
            return tourner();
        } catch (JSONException e) {
            return null;
        } finally {
            Verrous.SESSION.rendre();
        }
    }

    private String tourner() throws IOException, JSONException {
        String jeton = rangement.getString(LONG, null);
        if (jeton == null) return null;
        String garde = rangement.getString(PROCHAIN, null);
        String prochain = garde != null && !garde.equals(jeton) ? garde : tirerUnSecret();
        if (!prochain.equals(garde) && !rangement.edit().putString(PROCHAIN, prochain).commit()) return null;

        FileDEnvoi.Reponse reponse = FileDEnvoi.poster(
            base + "/auth/rafraichir",
            client,
            new JSONObject().put("jetonRafraichissement", jeton).put("prochain", prochain)
        );
        if (!reponse.ok()) return null;
        JSONObject corps = new JSONObject(reponse.corps);
        String neuf = corps.getString("jetonRafraichissement");
        // La personne s'est déconnectée, ou une autre est entrée, pendant l'appel :
        // ce jeton n'est plus à personne ici, la page le rendra au serveur.
        if (!jeton.equals(rangement.getString(LONG, null))) {
            String attente = rangement.getString(FERMETURES, null);
            JSONArray liste = attente == null ? new JSONArray() : new JSONArray(attente);
            rangement.edit().putString(FERMETURES, liste.put(neuf).toString()).commit();
            return null;
        }
        rangement.edit().putString(LONG, neuf).remove(PROCHAIN).commit();
        return corps.getString("jeton");
    }

    /** 32 octets en base64url : la forme des jetons longs du serveur. */
    private static String tirerUnSecret() {
        byte[] octets = new byte[32];
        new SecureRandom().nextBytes(octets);
        return Base64.encodeToString(octets, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
    }
}
