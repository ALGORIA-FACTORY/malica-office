package com.algoriafactory.malica;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.Iterator;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * La file d'envoi, avancée sans page ouverte.
 *
 * Chaque fiche (`file-d-attente/<cle>.json`) porte ce qui reste à envoyer, en
 * requêtes prêtes (`envoi.ts`). Cette classe les fait partir dans l'ordre et note
 * où elle en est dans `<cle>.avance`. Elle ne décide de rien d'autre : au premier
 * refus, elle laisse l'élément à la page, qui le rejoue sans doublon et le montre.
 *
 * Aucune classe d'Android ici : elle s'éprouve sur un poste.
 */
final class FileDEnvoi {

    enum Bilan {
        /** Plus rien à faire sans la page : tout est parti, ou refusé. */
        FINI,
        /** Il reste à envoyer : le réseau, le serveur ou la page ont interrompu. */
        A_REPRENDRE,
    }

    /** Ce que l'appareil garde de la session. */
    interface Session {
        /** Le compte ouvert ; `null` s'il n'y en a pas. */
        String compteId();

        /** Un jeton d'accès neuf ; `null` si la session ne se reprend pas maintenant. */
        String ouvrir() throws IOException;
    }

    /** Vrai si la page attend la file. */
    interface Interruption {
        boolean demandee();
    }

    static final class Reponse {
        final int statut;
        final String corps;

        Reponse(int statut, String corps) {
            this.statut = statut;
            this.corps = corps;
        }

        boolean ok() {
            return statut >= 200 && statut < 300;
        }

        /** Une réponse qui passera : les mêmes statuts que `estPassagere` dans la page. */
        boolean passagere() {
            return statut >= 500 || statut == 429 || statut == 408 || statut == 425;
        }
    }

    private static final String FICHE = ".json";
    private static final String AVANCE = ".avance";
    private static final String PIECE = "{piece}";
    private static final int CONNEXION_MS = 15_000;
    private static final int REPONSE_MS = 60_000;

    private final File dossier;
    private final String base;
    private final String client;

    FileDEnvoi(File dossier, String base, String client) {
        this.dossier = dossier;
        this.base = base;
        this.client = client;
    }

    Bilan vider(Session session, Interruption interruption) {
        String compte = session.compteId();
        if (compte == null) return Bilan.FINI;
        List<JSONObject> fiches = aEnvoyer(compte);
        if (fiches.isEmpty()) return Bilan.FINI;
        if (interruption.demandee()) return Bilan.A_REPRENDRE;
        try {
            String jeton = session.ouvrir();
            if (jeton == null) return Bilan.A_REPRENDRE;
            for (JSONObject fiche : fiches) {
                if (!envoyer(fiche, jeton, interruption)) return Bilan.A_REPRENDRE;
            }
            return Bilan.FINI;
        } catch (IOException e) {
            return Bilan.A_REPRENDRE;
        }
    }

    /** Les fiches de ce compte qui ont un reste à envoyer, de la plus ancienne à la plus récente. */
    private List<JSONObject> aEnvoyer(String compte) {
        List<JSONObject> fiches = new ArrayList<>();
        File[] fichiers = dossier.listFiles((d, nom) -> nom.endsWith(FICHE));
        if (fichiers == null) return fiches;
        for (File fichier : fichiers) {
            JSONObject fiche = lire(fichier);
            if (fiche == null || !compte.equals(fiche.optString("compteId"))) continue;
            if (restant(fiche).length() > 0) fiches.add(fiche);
        }
        fiches.sort(Comparator.comparing((f) -> f.optString("creeLe")));
        return fiches;
    }

    /** Les étapes de la fiche qui suivent celle que l'appareil a déjà notée. */
    private JSONArray restant(JSONObject fiche) {
        JSONArray etapes = fiche.optJSONArray("envoi");
        if (etapes == null) return new JSONArray();
        JSONObject avance = lire(fichier(fiche, AVANCE));
        if (avance == null) return etapes;
        for (int i = 0; i < etapes.length(); i += 1) {
            JSONObject etape = etapes.optJSONObject(i);
            if (etape == null || !etape.optString("etat").equals(avance.optString("etat"))) continue;
            JSONArray suite = new JSONArray();
            for (int j = i + 1; j < etapes.length(); j += 1) suite.put(etapes.opt(j));
            return suite;
        }
        return etapes;
    }

    /** Rend faux s'il faut s'arrêter et reprendre plus tard ; un refus, lui, laisse passer aux suivants. */
    private boolean envoyer(JSONObject fiche, String jeton, Interruption interruption) throws IOException {
        JSONArray etapes = restant(fiche);
        JSONObject avance = lire(fichier(fiche, AVANCE));
        String piece = avance != null ? avance.optString("pieceId") : texte(fiche, "pieceId");
        try {
            for (int i = 0; i < etapes.length(); i += 1) {
                if (interruption.demandee()) return false;
                JSONObject etape = etapes.getJSONObject(i);
                JSONObject requete = etape.optJSONObject("requete");
                if (requete != null) {
                    File octets = etape.optBoolean("octets") ? fichier(fiche, ".pdf") : null;
                    if (octets != null && !octets.isFile()) return true;
                    Reponse reponse = partir(requete, piece, octets, jeton);
                    if (reponse.passagere()) return false;
                    // La session ou la version sont à refaire : aucun autre élément ne passerait.
                    if (reponse.statut == 401 || reponse.statut == 426) return false;
                    if (!reponse.ok() && !contient(etape.optJSONArray("dejaFait"), reponse.statut)) return true;
                    if (piece == null) {
                        piece = texte(new JSONObject(reponse.corps).getJSONObject("resultat"), "id");
                        if (piece == null) return true;
                    }
                }
                noter(fiche, etape.getString("etat"), piece);
            }
            return true;
        } catch (JSONException e) {
            // Une réponse ou une fiche illisible : la page tranchera.
            return true;
        }
    }

    private Reponse partir(JSONObject requete, String piece, File octets, String jeton)
        throws IOException, JSONException {
        String chemin = requete.getString("chemin");
        if (piece != null) chemin = chemin.replace(PIECE, piece);
        HttpURLConnection appel = ouvrir(base + chemin, client);
        try {
            appel.setRequestProperty("Authorization", "Bearer " + jeton);
            JSONObject entetes = requete.getJSONObject("entetes");
            for (Iterator<String> noms = entetes.keys(); noms.hasNext(); ) {
                String nom = noms.next();
                appel.setRequestProperty(nom, entetes.getString(nom));
            }
            if (octets != null) {
                appel.setFixedLengthStreamingMode(octets.length());
                try (InputStream entree = new FileInputStream(octets); OutputStream sortie = appel.getOutputStream()) {
                    copier(entree, sortie);
                }
            } else {
                ecrireLeCorps(appel, requete.optString("corps"));
            }
            return repondre(appel);
        } finally {
            appel.disconnect();
        }
    }

    /** Un envoi JSON simple, pour le tour du jeton. */
    static Reponse poster(String adresse, String client, JSONObject corps) throws IOException {
        HttpURLConnection appel = ouvrir(adresse, client);
        try {
            appel.setRequestProperty("Content-Type", "application/json");
            ecrireLeCorps(appel, corps.toString());
            return repondre(appel);
        } finally {
            appel.disconnect();
        }
    }

    private static HttpURLConnection ouvrir(String adresse, String client) throws IOException {
        HttpURLConnection appel = (HttpURLConnection) URI.create(adresse).toURL().openConnection();
        appel.setRequestMethod("POST");
        appel.setDoOutput(true);
        appel.setInstanceFollowRedirects(false);
        appel.setConnectTimeout(CONNEXION_MS);
        appel.setReadTimeout(REPONSE_MS);
        appel.setRequestProperty("X-Malica-Client", client);
        return appel;
    }

    private static void ecrireLeCorps(HttpURLConnection appel, String corps) throws IOException {
        byte[] octets = corps.getBytes(StandardCharsets.UTF_8);
        appel.setFixedLengthStreamingMode(octets.length);
        try (OutputStream sortie = appel.getOutputStream()) {
            sortie.write(octets);
        }
    }

    private static Reponse repondre(HttpURLConnection appel) throws IOException {
        int statut = appel.getResponseCode();
        InputStream flux = statut >= 400 ? appel.getErrorStream() : appel.getInputStream();
        if (flux == null) return new Reponse(statut, "");
        try (InputStream entree = flux) {
            return new Reponse(statut, tout(entree));
        }
    }

    private void noter(JSONObject fiche, String etat, String piece) throws IOException, JSONException {
        JSONObject avance = new JSONObject().put("etat", etat).put("pieceId", piece);
        File provisoire = fichier(fiche, AVANCE + ".tmp");
        try (FileOutputStream sortie = new FileOutputStream(provisoire)) {
            sortie.write(avance.toString().getBytes(StandardCharsets.UTF_8));
            sortie.getFD().sync();
        }
        if (!provisoire.renameTo(fichier(fiche, AVANCE))) throw new IOException("avance non rangée");
    }

    private File fichier(JSONObject fiche, String extension) {
        // `getName` : une clé ne sort jamais du dossier.
        return new File(dossier, new File(fiche.optString("cle")).getName() + extension);
    }

    private static JSONObject lire(File fichier) {
        try (InputStream entree = new FileInputStream(fichier)) {
            return new JSONObject(tout(entree));
        } catch (IOException | JSONException e) {
            return null;
        }
    }

    private static String texte(JSONObject objet, String nom) {
        return objet.isNull(nom) ? null : objet.optString(nom);
    }

    private static boolean contient(JSONArray statuts, int statut) {
        for (int i = 0; statuts != null && i < statuts.length(); i += 1) {
            if (statuts.optInt(i) == statut) return true;
        }
        return false;
    }

    private static String tout(InputStream entree) throws IOException {
        ByteArrayOutputStream sortie = new ByteArrayOutputStream();
        copier(entree, sortie);
        return new String(sortie.toByteArray(), StandardCharsets.UTF_8);
    }

    private static void copier(InputStream entree, OutputStream sortie) throws IOException {
        byte[] tampon = new byte[16 * 1024];
        for (int lus = entree.read(tampon); lus >= 0; lus = entree.read(tampon)) sortie.write(tampon, 0, lus);
    }
}
