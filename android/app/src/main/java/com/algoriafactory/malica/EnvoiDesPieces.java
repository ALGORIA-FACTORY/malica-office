package com.algoriafactory.malica;

import android.content.Context;
import android.content.SharedPreferences;
import androidx.annotation.NonNull;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.io.File;
import java.util.concurrent.TimeUnit;

/**
 * Fait partir ce qui attend dans la file dès que le réseau est là, même
 * l'application fermée ou le téléphone redémarré.
 *
 * Android choisit le moment. La page, si elle est ouverte, garde la main : elle
 * tient le verrou de la file pendant qu'elle envoie, et ce travail repasse plus tard.
 */
public class EnvoiDesPieces extends Worker {

    private static final String NOM = "envoi-des-pieces";
    private static final String REGLAGES = "envoi-des-pieces";
    private static final String BASE = "base";
    private static final String CLIENT = "client";
    /** Le dossier de `depot-fichiers.ts`, sous le répertoire de données de l'application. */
    private static final String DOSSIER = "file-d-attente";
    /** Le temps laissé à la page, qui envoie d'abord. */
    private static final int AVANCE_DE_LA_PAGE_S = 15;
    private static final int REPRISE_S = 60;

    public EnvoiDesPieces(@NonNull Context contexte, @NonNull WorkerParameters parametres) {
        super(contexte, parametres);
    }

    static void programmer(Context contexte, String base, String client) {
        contexte
            .getSharedPreferences(REGLAGES, Context.MODE_PRIVATE)
            .edit()
            .putString(BASE, base)
            .putString(CLIENT, client)
            .apply();
        OneTimeWorkRequest travail = new OneTimeWorkRequest.Builder(EnvoiDesPieces.class)
            .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setInitialDelay(AVANCE_DE_LA_PAGE_S, TimeUnit.SECONDS)
            .setBackoffCriteria(BackoffPolicy.LINEAR, REPRISE_S, TimeUnit.SECONDS)
            .build();
        WorkManager.getInstance(contexte).enqueueUniqueWork(NOM, ExistingWorkPolicy.KEEP, travail);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context contexte = getApplicationContext();
        SharedPreferences reglages = contexte.getSharedPreferences(REGLAGES, Context.MODE_PRIVATE);
        String base = reglages.getString(BASE, null);
        String client = reglages.getString(CLIENT, null);
        if (base == null || client == null) return Result.success();
        try {
            if (!Verrous.FILE.essayer(0)) return Result.retry();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return Result.retry();
        }
        try {
            FileDEnvoi file = new FileDEnvoi(new File(contexte.getFilesDir(), DOSSIER), base, client);
            FileDEnvoi.Bilan bilan = file.vider(
                new SessionGardee(contexte, base, client),
                () -> isStopped() || Verrous.FILE.attendu()
            );
            return bilan == FileDEnvoi.Bilan.FINI ? Result.success() : Result.retry();
        } finally {
            Verrous.FILE.rendre();
        }
    }
}
