package com.algoriafactory.malica;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.DataInputStream;
import java.io.File;
import java.io.IOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/** La file avancée sans page : ce qui part, dans quel ordre, et ce qui reste à la page. */
public class FileDEnvoiTest {

    private static final String PIECE = "11111111-1111-4111-8111-111111111111";

    @Rule
    public TemporaryFolder disque = new TemporaryFolder();

    /** Un serveur HTTP réduit : celui du JDK ne se voit pas depuis une épreuve Android. */
    private ServerSocket serveur;
    private final List<String> appels = Collections.synchronizedList(new ArrayList<>());
    private final Map<String, Integer> statuts = new HashMap<>();
    private String dernierFichier;
    private String dernierJeton;

    @Before
    public void demarrer() throws IOException {
        serveur = new ServerSocket(0, 50, InetAddress.getLoopbackAddress());
        Thread ecoute = new Thread(() -> {
            while (!serveur.isClosed()) {
                try (Socket appel = serveur.accept()) {
                    repondre(appel);
                } catch (IOException e) {
                    // Le serveur se ferme à la fin de l'épreuve.
                }
            }
        });
        ecoute.setDaemon(true);
        ecoute.start();
    }

    @After
    public void arreter() throws IOException {
        serveur.close();
    }

    @SuppressWarnings("deprecation")
    private void repondre(Socket appel) throws IOException {
        try (DataInputStream entree = new DataInputStream(appel.getInputStream())) {
            String chemin = entree.readLine().split(" ")[1];
            int taille = 0;
            for (String ligne = entree.readLine(); !ligne.isEmpty(); ligne = entree.readLine()) {
                String[] parts = ligne.split(": ", 2);
                if (parts[0].equalsIgnoreCase("Content-Length")) taille = longueur(parts[1]);
                if (parts[0].equalsIgnoreCase("Authorization")) dernierJeton = parts[1];
            }
            byte[] corps = new byte[taille];
            entree.readFully(corps);
            appels.add(chemin);
            if (chemin.endsWith("/contenu")) dernierFichier = new String(corps, StandardCharsets.UTF_8);
            String reponse = "{\"resultat\":{\"id\":\"" + PIECE + "\"}}";
            String tete = "HTTP/1.1 " + statuts.getOrDefault(chemin, 200) + " .\r\nConnection: close\r\nContent-Length: "
                + reponse.length() + "\r\n\r\n";
            appel.getOutputStream().write((tete + reponse).getBytes(StandardCharsets.UTF_8));
        }
    }

    /** Une longueur illisible est une demande mal formée, pas une panne de l'épreuve. */
    private static int longueur(String valeur) throws IOException {
        try {
            return Integer.parseInt(valeur.trim());
        } catch (NumberFormatException e) {
            throw new IOException("Content-Length illisible : " + valeur, e);
        }
    }

    private void ranger(String cle, String compte, String creeLe) throws Exception {
        JSONObject entetes = new JSONObject().put("Content-Type", "image/jpeg");
        JSONArray envoi = new JSONArray()
            .put(new JSONObject().put("etat", "enregistree").put("requete",
                new JSONObject().put("chemin", "/rpc").put("entetes", entetes).put("corps", "{}")))
            .put(new JSONObject().put("etat", "deposee").put("octets", true).put("dejaFait", new JSONArray().put(409))
                .put("requete", new JSONObject().put("chemin", "/pieces/{piece}/contenu").put("entetes", entetes)))
            .put(new JSONObject().put("etat", "lecture_demandee").put("requete",
                new JSONObject().put("chemin", "/malica/lectures/{piece}?attendre=0").put("entetes", new JSONObject())));
        ecrire(cle + ".json", new JSONObject().put("cle", cle).put("compteId", compte).put("creeLe", creeLe)
            .put("pieceId", JSONObject.NULL).put("envoi", envoi).toString());
        ecrire(cle + ".pdf", "octets de " + cle);
    }

    private void ecrire(String nom, String contenu) throws IOException {
        Files.write(new File(disque.getRoot(), nom).toPath(), contenu.getBytes(StandardCharsets.UTF_8));
    }

    private JSONObject avance(String cle) throws Exception {
        File fichier = new File(disque.getRoot(), cle + ".avance");
        return fichier.isFile() ? new JSONObject(new String(Files.readAllBytes(fichier.toPath()), StandardCharsets.UTF_8)) : null;
    }

    private FileDEnvoi.Bilan vider(String compte, String jeton, FileDEnvoi.Interruption interruption) {
        String base = "http://" + serveur.getInetAddress().getHostAddress() + ":" + serveur.getLocalPort();
        return new FileDEnvoi(disque.getRoot(), base, "coque-android/1.0.0").vider(
            new FileDEnvoi.Session() {
                @Override
                public String compteId() {
                    return compte;
                }

                @Override
                public String ouvrir() {
                    return jeton;
                }
            },
            interruption
        );
    }

    private FileDEnvoi.Bilan vider() {
        return vider("moi", "acces", () -> false);
    }

    private static final String DEPOT = "/pieces/" + PIECE + "/contenu";
    private static final String LECTURE = "/malica/lectures/" + PIECE + "?attendre=0";

    @Test
    public void unePhotoPartEntiere() throws Exception {
        ranger("a", "moi", "2026-12-29T08:00:00Z");
        assertEquals(FileDEnvoi.Bilan.FINI, vider());
        assertEquals(List.of("/rpc", DEPOT, LECTURE), appels);
        assertEquals("octets de a", dernierFichier);
        assertEquals("Bearer acces", dernierJeton);
        assertEquals("lecture_demandee", avance("a").getString("etat"));
        assertEquals(PIECE, avance("a").getString("pieceId"));
        // La photo et sa fiche restent : c'est la page qui les retire.
        assertTrue(new File(disque.getRoot(), "a.pdf").isFile());
    }

    @Test
    public void arriveeElleNeRepartPas() throws Exception {
        ranger("a", "moi", "2026-12-29T08:00:00Z");
        vider();
        appels.clear();
        assertEquals(FileDEnvoi.Bilan.FINI, vider());
        assertTrue(appels.isEmpty());
    }

    @Test
    public void unePanneSeReprendAuPasSuivant() throws Exception {
        ranger("a", "moi", "2026-12-29T08:00:00Z");
        statuts.put(DEPOT, 503);
        assertEquals(FileDEnvoi.Bilan.A_REPRENDRE, vider());
        assertEquals("enregistree", avance("a").getString("etat"));
        statuts.clear();
        appels.clear();
        assertEquals(FileDEnvoi.Bilan.FINI, vider());
        assertEquals(List.of(DEPOT, LECTURE), appels);
    }

    @Test
    public void desOctetsDejaDeposesNeBloquentPas() throws Exception {
        ranger("a", "moi", "2026-12-29T08:00:00Z");
        statuts.put(DEPOT, 409);
        assertEquals(FileDEnvoi.Bilan.FINI, vider());
        assertEquals("lecture_demandee", avance("a").getString("etat"));
    }

    @Test
    public void unRefusResteALaPageEtLaisseLesAutresPartir() throws Exception {
        ranger("a", "moi", "2026-12-29T08:00:00Z");
        ranger("b", "moi", "2026-12-29T09:00:00Z");
        statuts.put(DEPOT, 413);
        assertEquals(FileDEnvoi.Bilan.FINI, vider());
        assertEquals("enregistree", avance("a").getString("etat"));
        assertEquals(List.of("/rpc", DEPOT, "/rpc", DEPOT), appels);
    }

    @Test
    public void laPhotoDUnAutreCompteNePartPas() throws Exception {
        ranger("a", "une autre personne", "2026-12-29T08:00:00Z");
        assertEquals(FileDEnvoi.Bilan.FINI, vider());
        assertEquals(FileDEnvoi.Bilan.FINI, vider(null, "acces", () -> false));
        assertTrue(appels.isEmpty());
        assertNull(avance("a"));
    }

    @Test
    public void sansSessionRienNePart() throws Exception {
        ranger("a", "moi", "2026-12-29T08:00:00Z");
        assertEquals(FileDEnvoi.Bilan.A_REPRENDRE, vider("moi", null, () -> false));
        assertTrue(appels.isEmpty());
    }

    @Test
    public void laPageReprendLaMainEntreDeuxPas() throws Exception {
        ranger("a", "moi", "2026-12-29T08:00:00Z");
        assertEquals(FileDEnvoi.Bilan.A_REPRENDRE, vider("moi", "acces", () -> !appels.isEmpty()));
        assertEquals(List.of("/rpc"), appels);
        assertEquals("enregistree", avance("a").getString("etat"));
    }

    @Test
    public void unVerrouAttenduSeSait() throws Exception {
        Verrous.Verrou verrou = new Verrous.Verrou();
        assertTrue(verrou.essayer(0));
        assertFalse(verrou.attendu());
        Thread page = new Thread(() -> {
            try {
                verrou.prendre();
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        });
        page.start();
        while (!verrou.attendu()) Thread.sleep(5);
        verrou.rendre();
        page.join();
        assertFalse(verrou.attendu());
        assertFalse(verrou.essayer(0));
    }
}
