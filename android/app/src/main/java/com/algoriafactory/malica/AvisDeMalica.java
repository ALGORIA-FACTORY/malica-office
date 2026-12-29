package com.algoriafactory.malica;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.BitmapFactory;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;

import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Map;

/**
 * Un avis reçu, l'application ouverte ou fermée : Malica le dessine elle-même.
 *
 * Le serveur n'envoie que des données. Affiché par Google, un avis ne peut
 * porter ni le portrait de Malica ni le texte entier une fois déplié. La petite
 * icône reste le monogramme : Android l'exige, d'une seule couleur.
 */
public class AvisDeMalica extends MessagingService {

    /** La clé à laquelle le greffon reconnaît un avis touché (`handleOnNewIntent`). */
    private static final String CLE_DU_GREFFON = "google.message_id";

    /** Rien n'est transmis à la page : elle n'écoute que l'avis touché. */
    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        montrer(this, message.getMessageId(), message.getData());
    }

    static void montrer(Context contexte, String id, Map<String, String> avis) {
        String code = avis.get("code");
        String titre = avis.get("titre");
        String corps = avis.get("corps");
        if (code == null || titre == null || corps == null) return;

        Intent ouvrir = new Intent(contexte, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP)
            .putExtra(CLE_DU_GREFFON, id)
            .putExtra("chemin", avis.get("chemin"));
        PendingIntent toucher = PendingIntent.getActivity(
            contexte,
            code.hashCode(),
            ouvrir,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        Notification notification = new NotificationCompat.Builder(contexte, contexte.getString(R.string.canal_des_avis))
            .setSmallIcon(R.drawable.ic_stat_malica)
            .setColor(contexte.getColor(R.color.fond_coque_pme))
            .setLargeIcon(BitmapFactory.decodeResource(contexte.getResources(), R.drawable.portrait_malica))
            .setContentTitle(titre)
            .setContentText(corps)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(corps))
            .setContentIntent(toucher)
            .setAutoCancel(true)
            .build();
        // Un avis du même genre remplace le précédent, il ne s'empile pas.
        contexte.getSystemService(NotificationManager.class).notify(code, 0, notification);
    }
}
