package br.ia.nsmusic.responder

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat

/**
 * Bolinha com o número no ícone do app: quantos clientes estão em "Precisam de você".
 *
 * O Android só mostra a bolinha enquanto existe uma notificação do app. Por isso há um aviso fixo e
 * sem som com o total, que só sai quando a lista zera. O aviso de cada cliente não conta na bolinha
 * (canal sem badge), senão o mesmo cliente seria contado duas vezes.
 */
object WaitingBadge {
    private const val CHANNEL_ID = "clientes_esperando_total"
    private const val NOTIFICATION_ID = 7001

    fun update(context: Context) {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        val waiting = ResponderStore.getWaiting(context)
        if (waiting.isEmpty()) {
            nm.cancel(NOTIFICATION_ID)
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            nm.createNotificationChannel(
                NotificationChannel(
                    CHANNEL_ID,
                    "Número no ícone (quantos esperam)",
                    NotificationManager.IMPORTANCE_DEFAULT
                ).apply {
                    setSound(null, null)
                    enableVibration(false)
                    setShowBadge(true)
                }
            )
        }
        val total = waiting.size
        val urgent = waiting.count { it.urgent }
        val names = waiting.joinToString(", ") { it.customerName.ifBlank { it.sender } }
        val openApp = PendingIntent.getActivity(
            context,
            NOTIFICATION_ID,
            Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val notif = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_dialog_alert)
            .setContentTitle((if (total == 1) "1 cliente esperando você" else "$total clientes esperando você") + (if (urgent > 0) " · $urgent urgente(s)" else ""))
            .setContentText(names)
            .setStyle(NotificationCompat.BigTextStyle().bigText(names))
            .setNumber(total)
            .setBadgeIconType(NotificationCompat.BADGE_ICON_SMALL)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setContentIntent(openApp)
            .build()
        setXiaomiCount(notif, total)
        try {
            nm.notify(NOTIFICATION_ID, notif)
        } catch (_: SecurityException) {
            // POST_NOTIFICATIONS não concedida: a lista continua na tela do app
        }
    }

    /** A Xiaomi ignora setNumber e lê o total de um campo próprio; nos outros celulares ele não existe. */
    fun setXiaomiCount(notif: Notification, total: Int) {
        try {
            val extra = notif.javaClass.getDeclaredField("extraNotification").get(notif) ?: return
            extra.javaClass.getDeclaredMethod("setMessageCount", Int::class.javaPrimitiveType).invoke(extra, total)
        } catch (_: Exception) {
            // não é Xiaomi
        }
    }
}
