package br.ia.nsmusic.widget;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;

import java.text.NumberFormat;
import java.util.Locale;

/**
 * Saldo de créditos da Kie: aparece no topo do widget e avisa quando está acabando (em 26/12/2026
 * zerou sem ninguém ver e 1.005 pedidos ficaram sem música). Um aviso por faixa; recarregou, rearma.
 */
final class Creditos {
    static final long AVISO = 50_000;
    static final long URGENTE = 10_000;
    static final int POR_MUSICA = 12;
    private static final String URL_CREDITOS = "https://nsmusic.ia.br/api/widget/creditos";
    private static final String CANAL = "creditos_kie";
    private static final int ID_AVISO = 50;

    private Creditos() {}

    /** Busca o saldo, guarda e avisa se passou de uma faixa. Falhou: mantém o último. Fora da thread principal. */
    static void atualizar(Context c, String chave) {
        Resumo.Busca b = Resumo.buscar(URL_CREDITOS, chave, 12000);
        if (b.json == null || !b.json.has("creditos")) return;
        long saldo = b.json.optLong("creditos", -1);
        if (saldo < 0) return;
        SharedPreferences p = Resumo.prefs(c);
        int antes = p.getInt("creditos_faixa", 0);
        int agora = faixa(saldo);
        p.edit().putLong("creditos", saldo).apply();
        // Só marca como avisado se o Android deixou mostrar; senão tenta de novo na próxima.
        if (agora > antes && !avisar(c, saldo, agora)) return;
        if (agora < antes && agora == 0) gerente(c).cancel(ID_AVISO);
        p.edit().putInt("creditos_faixa", agora).apply();
    }

    /** 0 = tranquilo, 1 = chegou nos 50 mil, 2 = quase zerando. */
    static int faixa(long saldo) {
        return saldo <= URGENTE ? 2 : saldo <= AVISO ? 1 : 0;
    }

    /** Último saldo conhecido, ou -1. */
    static long ultimo(Context c) {
        return Resumo.prefs(c).getLong("creditos", -1);
    }

    static String formatar(long n) {
        return NumberFormat.getIntegerInstance(new Locale("pt", "BR")).format(n);
    }

    static boolean podeAvisar(Context c) {
        return gerente(c).areNotificationsEnabled();
    }

    private static NotificationManager gerente(Context c) {
        return (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
    }

    private static boolean avisar(Context c, long saldo, int faixa) {
        NotificationManager nm = gerente(c);
        NotificationChannel canal = new NotificationChannel(CANAL, "Créditos da Kie", NotificationManager.IMPORTANCE_HIGH);
        canal.setDescription("Avisa quando o saldo da Kie está acabando");
        nm.createNotificationChannel(canal);
        if (!nm.areNotificationsEnabled()) return false;

        String texto = "Restam " + formatar(saldo) + " créditos, umas " + formatar(saldo / POR_MUSICA)
                + " músicas. Recarregue para não parar de gerar.";
        PendingIntent abrir = PendingIntent.getActivity(c, 3,
                new Intent(Intent.ACTION_VIEW, Uri.parse("https://kie.ai")),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        nm.notify(ID_AVISO, new Notification.Builder(c, CANAL)
                .setSmallIcon(android.R.drawable.stat_sys_warning)
                .setContentTitle(faixa == 2 ? "🚨 Kie quase zerando!" : "⚡ Créditos da Kie acabando")
                .setContentText(texto)
                .setStyle(new Notification.BigTextStyle().bigText(texto))
                .setContentIntent(abrir)
                .setAutoCancel(true)
                .build());
        return true;
    }
}
