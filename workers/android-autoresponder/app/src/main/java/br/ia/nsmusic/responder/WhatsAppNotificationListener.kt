package br.ia.nsmusic.responder

import android.app.Notification
import android.app.RemoteInput
import android.content.Intent
import android.os.Bundle
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import androidx.core.app.NotificationCompat
import java.util.concurrent.Executors

class WhatsAppNotificationListener : NotificationListenerService() {

    private val executor = Executors.newSingleThreadExecutor()
    private val recentKeys = object : LinkedHashMap<String, Long>(128, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Long>?): Boolean {
            return size > 200
        }
    }

    override fun onDestroy() {
        executor.shutdownNow()
        super.onDestroy()
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn == null) return
        val pkg = sbn.packageName ?: return
        if (pkg != AppConfig.PKG_WHATSAPP_BUSINESS && pkg != AppConfig.PKG_WHATSAPP_PERSONAL) return

        val config = AppConfig.load(this)
        if (!config.enabled || config.webhookUrl.isBlank()) return
        if (config.onlyBusiness && pkg != AppConfig.PKG_WHATSAPP_BUSINESS) return

        val notification = sbn.notification ?: return
        if ((notification.flags and Notification.FLAG_GROUP_SUMMARY) != 0) return

        val extras = notification.extras ?: return
        val isGroup = extras.getBoolean(Notification.EXTRA_IS_GROUP_CONVERSATION, false)
        if (config.ignoreGroups && isGroup) return

        val replyTarget = findReplyAction(notification) ?: return
        val extracted = extractSenderAndMessage(notification, extras) ?: return
        val (sender, message) = extracted
        if (sender.isBlank() || message.isBlank()) return

        // Evita responder duplicado quando o WhatsApp reatualiza a mesma notificação
        val bucket = sbn.postTime / 6_000L
        val dedupKey = "$pkg|$sender|$message|$bucket"
        synchronized(recentKeys) {
            val now = System.currentTimeMillis()
            val prev = recentKeys[dedupKey]
            if (prev != null && now - prev < 15_000L) return
            recentKeys[dedupKey] = now
        }

        val (action, remoteInput) = replyTarget
        executor.execute {
            try {
                if (config.replyDelayMs > 0L) {
                    Thread.sleep(config.replyDelayMs)
                }

                val result = WebhookClient.postMessage(
                    webhookUrl = config.webhookUrl,
                    packageName = pkg,
                    sender = sender,
                    message = message,
                    isGroup = isGroup,
                    isTestMessage = false,
                )

                if (!result.ok) {
                    ResponderStore.addLog(this, sender, message, "ERRO: ${result.error}", false)
                    return@execute
                }

                if (result.replies.isEmpty()) {
                    ResponderStore.addLog(this, sender, message, "(silêncio / sem resposta)", true)
                    return@execute
                }

                for ((idx, replyText) in result.replies.withIndex()) {
                    if (idx > 0) Thread.sleep(700L)
                    val sent = sendRemoteReply(action, remoteInput, replyText)
                    ResponderStore.addLog(
                        this,
                        sender,
                        message,
                        if (sent) replyText else "Falha ao enviar via RemoteInput",
                        sent,
                    )
                    if (sent && shouldQueueAudio(replyText)) {
                        ResponderStore.addAudioQueueItem(this, sender, message, replyText)
                    }
                }
            } catch (e: Exception) {
                ResponderStore.addLog(this, sender, message, "ERRO: ${e.message ?: "falha"}", false)
            }
        }
    }

    private fun shouldQueueAudio(replyText: String): Boolean {
        val lower = replyText.lowercase()
        return lower.contains("já vou te mandar suas músicas") ||
            lower.contains("ja vou te mandar suas musicas") ||
            lower.contains("mandar suas músicas") ||
            lower.contains("mandar suas musicas")
    }

    private fun extractSenderAndMessage(
        notification: Notification,
        extras: Bundle
    ): Pair<String, String>? {
        val style = try {
            NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(notification)
        } catch (_: Exception) {
            null
        }

        if (style != null && style.messages.isNotEmpty()) {
            val last = style.messages.last()
            val text = last.text?.toString()?.trim() ?: ""
            val selfName = style.user?.name?.toString()?.trim()
            val msgSender = last.person?.name?.toString()?.trim()
            if (!selfName.isNullOrEmpty() && msgSender == selfName) return null
            val conversationSender = style.conversationTitle?.toString()?.trim()
                ?: extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim()
                ?: msgSender
                ?: ""
            if (conversationSender.isNotEmpty() && text.isNotEmpty()) {
                return Pair(conversationSender, text)
            }
        }

        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim() ?: ""
        val text = (extras.getCharSequence(Notification.EXTRA_BIG_TEXT)
            ?: extras.getCharSequence(Notification.EXTRA_TEXT))?.toString()?.trim() ?: ""
        if (title.isEmpty() || text.isEmpty()) return null
        return Pair(title, text)
    }

    private fun findReplyAction(notification: Notification): Pair<Notification.Action, RemoteInput>? {
        val allActions = mutableListOf<Notification.Action>()
        notification.actions?.let { allActions.addAll(it) }
        try {
            Notification.WearableExtender(notification).actions?.let { allActions.addAll(it) }
        } catch (_: Exception) {
            // sem WearableExtender
        }

        for (action in allActions) {
            val inputs = action.remoteInputs ?: continue
            for (ri in inputs) {
                if (ri.allowFreeFormInput) {
                    return Pair(action, ri)
                }
            }
        }
        return null
    }

    private fun sendRemoteReply(
        action: Notification.Action,
        remoteInput: RemoteInput,
        replyText: String
    ): Boolean {
        return try {
            val intent = Intent()
            val bundle = Bundle()
            bundle.putCharSequence(remoteInput.resultKey, replyText)
            RemoteInput.addResultsToIntent(arrayOf(remoteInput), intent, bundle)
            action.actionIntent.send(this, 0, intent)
            true
        } catch (_: Exception) {
            false
        }
    }
}
