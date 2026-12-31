package br.ia.nsmusic.responder

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.RemoteInput
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import androidx.core.app.NotificationCompat
import java.util.Locale
import java.util.concurrent.Executors

class WhatsAppNotificationListener : NotificationListenerService() {

    private val executor = Executors.newFixedThreadPool(12) // cada mensagem espera uns 6 s no servidor
    private val downloadExecutor = Executors.newFixedThreadPool(2)
    private var followUps: RecordingFollowUps? = null

    // Caminho de resposta mais novo de cada conversa: é por ele que o aviso sai minutos depois.
    private val replyTargets = object : LinkedHashMap<String, Pair<Notification.Action, RemoteInput>>(64, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Pair<Notification.Action, RemoteInput>>?): Boolean {
            return size > 150
        }
    }

    private fun senderKey(sender: String) = sender.trim().lowercase(Locale.ROOT)

    override fun onCreate() {
        super.onCreate()
        followUps = RecordingFollowUps(applicationContext) { sender, result -> deliverFollowUp(sender, result) }
    }
    private val recentKeys = object : LinkedHashMap<String, Long>(128, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Long>?): Boolean {
            return size > 200
        }
    }

    companion object {
        /** O Android ligou mesmo o leitor. A permissão pode estar ativa com ele desligado. */
        @Volatile
        var connected = false
            private set

        private const val KEY_LAST_SEEN = "last_whatsapp_seen_at"

        fun lastSeenAt(context: Context): Long =
            context.getSharedPreferences(AppConfig.PREFS_NAME, Context.MODE_PRIVATE).getLong(KEY_LAST_SEEN, 0L)

        /** Pede ao Android para religar o leitor. */
        fun reconnect(context: Context) {
            try {
                NotificationListenerService.requestRebind(ComponentName(context, WhatsAppNotificationListener::class.java))
            } catch (_: Exception) {
                // sem permissão: a tela já mostra PENDENTE
            }
        }

        const val CHANNEL_ID = "ns_responder_audio"
        const val EXTRA_AUTO_SHARE_ID = "auto_share_id"
        // "_v2": o Android não deixa tirar a bolinha de um canal que já existe.
        const val CHANNEL_HUMAN_ID = "ns_responder_humano_v2"
        private const val OLD_CHANNEL_HUMAN_ID = "ns_responder_humano"
        const val EXTRA_AUTO_SHARE_VIDEO_ID = "auto_share_video_id"
        const val EXTRA_OPEN_CHAT_ID = "open_chat_id"

        fun waitingNotificationId(waitingId: String): Int = ("espera:" + waitingId).hashCode()

        private val chatIntents = object : LinkedHashMap<String, PendingIntent>(64, 0.75f, true) {
            override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, PendingIntent>?): Boolean {
                return size > 100
            }
        }

        fun getChatIntent(sender: String): PendingIntent? {
            val key = sender.trim().lowercase(Locale.ROOT)
            if (key.isEmpty()) return null
            return synchronized(chatIntents) { chatIntents[key] }
        }

        private fun putChatIntent(sender: String, pi: PendingIntent?) {
            val key = sender.trim().lowercase(Locale.ROOT)
            if (key.isEmpty() || pi == null) return
            synchronized(chatIntents) { chatIntents[key] = pi }
        }
    }

    override fun onDestroy() {
        connected = false
        executor.shutdownNow()
        downloadExecutor.shutdownNow()
        followUps?.shutdown()
        super.onDestroy()
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn == null) return
        val pkg = sbn.packageName ?: return
        if (pkg != AppConfig.PKG_WHATSAPP_BUSINESS && pkg != AppConfig.PKG_WHATSAPP_PERSONAL) return

        val config = AppConfig.load(this)
        if (pkg == AppConfig.PKG_WHATSAPP_BUSINESS || !config.onlyBusiness) {
            getSharedPreferences(AppConfig.PREFS_NAME, Context.MODE_PRIVATE)
                .edit().putLong(KEY_LAST_SEEN, System.currentTimeMillis()).apply()
        }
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

        // Guarda o atalho original da conversa para abrir com 1 toque na Atividade recente
        putChatIntent(sender, notification.contentIntent)
        synchronized(replyTargets) { replyTargets[senderKey(sender)] = replyTarget }
        followUps?.runOverdue()

        // Contato silenciado manualmente pelo dono: bloqueia antes de chamar o servidor
        if (ResponderStore.isSenderMuted(this, sender)) return

        // Evita responder duplicado quando o WhatsApp reatualiza a mesma notificação
        val bucket = sbn.postTime / 6_000L
        val isPhoto = ChatPhoto.isPhoto(message)
        // Foto: a notificação volta igual quando o download termina; a hora da mensagem não muda.
        val moment = if (isPhoto) ChatPhoto.timestamp(notification).takeIf { it > 0L } ?: bucket else bucket
        val dedupKey = "$pkg|$sender|$message|$moment"
        synchronized(recentKeys) {
            val now = System.currentTimeMillis()
            val prev = recentKeys[dedupKey]
            if (prev != null && now - prev < (if (isPhoto) 60_000L else 15_000L)) return
            recentKeys[dedupKey] = now
        }

        val (action, remoteInput) = replyTarget
        executor.execute {
            try {
                if (config.replyDelayMs > 0L) {
                    Thread.sleep(config.replyDelayMs)
                }

                val photo = if (isPhoto) waitForPhoto(sbn) else null

                val result = WebhookClient.postMessage(
                    webhookUrl = config.webhookUrl,
                    packageName = pkg,
                    sender = sender,
                    message = message,
                    isGroup = isGroup,
                    isTestMessage = false,
                    photoJpegBase64 = photo,
                )

                if (!result.ok) {
                    ResponderStore.addLog(this, sender, message, "ERRO: ${result.error}", false)
                    notifyUi()
                    return@execute
                }

                if (result.followRecording) followUps?.start(sender)

                val handoff = result.handoff
                if (handoff != null) {
                    val (client, entered) = ResponderStore.upsertWaiting(this, sender, message, handoff)
                    showWaitingNotification(client, alert = entered || handoff.isNew)
                    WaitingBadge.update(this)
                }

                if (result.replies.isEmpty()) {
                    val note = if (handoff != null) "(esperando você responder)" else "(silêncio / sem resposta)"
                    ResponderStore.addLog(this, sender, message, note, true)
                    notifyUi()
                    return@execute
                }

                var queuedByAudioJob = false
                for ((idx, replyText) in result.replies.withIndex()) {
                    if (idx > 0) Thread.sleep(700L)
                    val sent = sendRemoteReply(action, remoteInput, replyText)
                    ResponderStore.addLog(
                        this,
                        sender,
                        message,
                        if (sent) replyText else "Falha ao enviar via RemoteInput",
                        sent,
                        phoneOverride = result.audioJob?.phone ?: "",
                    )
                    if (sent && result.audioJob != null && !queuedByAudioJob) {
                        queuedByAudioJob = true
                        handleAudioJob(sender, message, replyText, result.audioJob)
                    } else if (sent && result.audioJob == null && shouldQueueAudio(replyText)) {
                        ResponderStore.addAudioQueueItem(this, sender, message, replyText)
                    }
                }
                notifyUi()
            } catch (e: Exception) {
                ResponderStore.addLog(this, sender, message, "ERRO: ${e.message ?: "falha"}", false)
                notifyUi()
            }
        }
    }

    /** A foto costuma chegar uns segundos depois do aviso "📷 Foto", na mesma notificação. */
    private fun waitForPhoto(sbn: StatusBarNotification): String? {
        val moment = ChatPhoto.timestamp(sbn.notification)
        ChatPhoto.read(this, sbn.notification)?.let { return it }
        for (attempt in 1..6) {
            Thread.sleep(1_500L)
            val current = try {
                getActiveNotifications(arrayOf(sbn.key))?.firstOrNull()?.notification
            } catch (_: Exception) {
                null
            } ?: return null
            // Já chegou outra mensagem: a última da notificação não é mais esta foto.
            if (ChatPhoto.timestamp(current) != moment) return null
            ChatPhoto.read(this, current)?.let { return it }
        }
        return null
    }

    /** A versão nova saiu (ou travou): responde na conversa. Sem caminho de resposta, avisa o dono. */
    private fun deliverFollowUp(sender: String, result: FollowUpResult) {
        val config = AppConfig.load(this)
        if (!config.enabled || ResponderStore.isSenderMuted(this, sender)) return
        val target = synchronized(replyTargets) { replyTargets[senderKey(sender)] }
        var allSent = true
        for (text in result.replies) {
            val sent = target != null && sendRemoteReply(target.first, target.second, text)
            if (!sent) allSent = false
            ResponderStore.addLog(this, sender, "(versão nova)", if (sent) text else "Não consegui avisar: $text", sent)
        }
        val handoff = result.handoff ?: if (allSent) null else WebhookHandoff(
            isNew = true,
            reason = "A versão nova ficou pronta e não consegui avisar. Mande o link da página para o cliente.",
            customerName = "",
            honoreeName = "",
            orderNumber = "",
            phone = "",
            urgent = false,
        )
        if (handoff != null) {
            val (client, _) = ResponderStore.upsertWaiting(this, sender, result.replies.firstOrNull() ?: "", handoff)
            showWaitingNotification(client, alert = true)
            WaitingBadge.update(this)
        }
        notifyUi()
    }

    private fun handleAudioJob(
        sender: String,
        incoming: String,
        replyText: String,
        job: WebhookAudioJob
    ) {
        val urls = job.tracks.map { it.url }
        val itemId = ResponderStore.addAudioQueueItem(
            context = this,
            sender = sender,
            incoming = incoming,
            reply = replyText,
            orderCodeOverride = job.orderNumber,
            phoneOverride = job.phone,
            honoreeName = job.honoreeName,
            status = "baixando",
            trackUrls = urls,
            videoUrls = job.videos.map { it.url },
        )
        notifyUi()

        downloadExecutor.execute {
            try {
                val paths = mutableListOf<String>()
                for ((idx, track) in job.tracks.withIndex()) {
                    val label = track.label.ifBlank { "${job.orderNumber.ifBlank { "nsmusic" }}_v${idx + 1}" }
                    val file = AudioShareHelper.downloadMp3(this, track.url, label)
                    paths.add(file.absolutePath)
                }
                ResponderStore.updateAudioQueueItem(this, itemId, "pronto", paths)
                notifyUi()
                if (paths.isNotEmpty()) showReadyNotification(itemId, job, sender, paths.size, isVideo = false)
            } catch (e: Exception) {
                ResponderStore.updateAudioQueueItem(
                    this,
                    itemId,
                    "erro",
                    emptyList(),
                    "Falha ao baixar MP3: ${e.message ?: "erro"}"
                )
                notifyUi()
            }
            if (job.videos.isNotEmpty()) downloadVideos(itemId, job, sender)
        }
    }

    /** Depois das músicas, para elas não esperarem o vídeo, que é bem maior. */
    private fun downloadVideos(itemId: String, job: WebhookAudioJob, sender: String) {
        try {
            val paths = job.videos.mapIndexed { idx, v ->
                AudioShareHelper.downloadVideo(this, v.url, v.label.ifBlank { "video_${idx + 1}" }).absolutePath
            }
            ResponderStore.updateQueueVideos(this, itemId, "pronto", paths)
            notifyUi()
            showReadyNotification(itemId, job, sender, paths.size, isVideo = true)
        } catch (_: Exception) {
            // O cartão mostra "Baixar e enviar" para tentar de novo.
            ResponderStore.updateQueueVideos(this, itemId, "erro")
            notifyUi()
        }
    }

    private fun showReadyNotification(
        itemId: String,
        job: WebhookAudioJob,
        sender: String,
        fileCount: Int,
        isVideo: Boolean,
    ) {
        // Um aviso para as músicas e outro para os vídeos: cada toque abre o envio do seu.
        val notifId = (if (isVideo) "video:$itemId" else itemId).hashCode()
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(
                CHANNEL_ID,
                "Músicas prontas para enviar",
                NotificationManager.IMPORTANCE_HIGH
            )
            nm.createNotificationChannel(ch)
        }

        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(if (isVideo) EXTRA_AUTO_SHARE_VIDEO_ID else EXTRA_AUTO_SHARE_ID, itemId)
        }
        val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val pendingIntent = PendingIntent.getActivity(this, notifId, openIntent, piFlags)

        val nome = job.honoreeName.ifBlank { sender }
        val text = "$nome · $fileCount ${if (isVideo) "vídeo(s)" else "faixa(s)"} no celular. Toque para abrir no WhatsApp."
        val notif = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle(if (isVideo) "Vídeo pronto p/ enviar" else "Música pronta p/ enviar")
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .build()

        try {
            nm.notify(notifId, notif)
        } catch (_: SecurityException) {
            // POST_NOTIFICATIONS não concedida no Android 13+
        }
    }

    /** Depois de reiniciar o celular as notificações somem: repõe a bolinha de quem ainda espera. */
    override fun onListenerConnected() {
        super.onListenerConnected()
        connected = true
        WaitingBadge.update(this)
        notifyUi()
    }

    /** O Android às vezes desliga o leitor sozinho (depois de atualizar o app, por exemplo). */
    override fun onListenerDisconnected() {
        super.onListenerDisconnected()
        connected = false
        reconnect(applicationContext)
        notifyUi()
    }

    /** Avisa que um cliente precisa do dono. Tocar abre a conversa no WhatsApp. */
    private fun showWaitingNotification(client: WaitingClient, alert: Boolean) {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            nm.deleteNotificationChannel(OLD_CHANNEL_HUMAN_ID)
            nm.createNotificationChannel(
                NotificationChannel(
                    CHANNEL_HUMAN_ID,
                    "Clientes que precisam de você",
                    NotificationManager.IMPORTANCE_HIGH
                ).apply { setShowBadge(false) } // quem conta na bolinha é o WaitingBadge
            )
        }
        val notifId = waitingNotificationId(client.id)
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(EXTRA_OPEN_CHAT_ID, client.id)
        }
        val pendingIntent = PendingIntent.getActivity(
            this,
            notifId,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val text = "${client.reason}\nÚltima mensagem: ${client.lastMessage}"
        val notif = NotificationCompat.Builder(this, CHANNEL_HUMAN_ID)
            .setSmallIcon(android.R.drawable.ic_dialog_alert)
            .setContentTitle("${if (client.urgent) "URGENTE" else "Precisa de você"}: ${client.customerName.ifBlank { client.sender }}")
            .setContentText(client.reason)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setSilent(!alert)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .build()
        try {
            WaitingBadge.setXiaomiCount(notif, 0)
            nm.notify(notifId, notif)
        } catch (_: SecurityException) {
            // POST_NOTIFICATIONS não concedida: o cartão continua na tela do app
        }
    }

    private fun notifyUi() {
        val intent = Intent(ResponderStore.ACTION_QUEUE_UPDATED).apply {
            setPackage(packageName)
        }
        sendBroadcast(intent)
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
