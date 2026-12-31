package br.ia.nsmusic.responder

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

data class LogEntry(
    val time: String,
    val sender: String,
    val incoming: String,
    val reply: String,
    val ok: Boolean,
    val phoneDigits: String = "",
)

data class ConversationThread(
    val key: String,
    val sender: String,
    val phoneDigits: String,
    val lastTime: String,
    val lastIncoming: String,
    val lastReply: String,
    val lastOk: Boolean,
    val messages: List<LogEntry>, // mais antiga -> mais recente
)

data class AudioQueueItem(
    val id: String,
    val time: String,
    val sender: String,
    val phoneDigits: String,
    val orderCode: String,
    val honoreeName: String,
    val note: String,
    val status: String, // "pendente", "baixando", "pronto", "erro"
    val localPaths: List<String>,
    val trackUrls: List<String>,
    val videoStatus: String, // "" = sem vídeo; "baixando", "pronto", "erro"
    val videoPaths: List<String>,
    val videoUrls: List<String>,
)

data class WaitingClient(
    val id: String,
    val sender: String,
    val phoneDigits: String,
    val customerName: String,
    val honoreeName: String,
    val orderCode: String,
    val reason: String,
    val lastMessage: String,
    val sinceMs: Long,
    val newMessages: Int, // quantas mandou depois de ser passado para o dono
    val urgent: Boolean, // pagamento parado
)

data class MutedContact(
    val id: String,
    val label: String,
    val digits: String,
    val lowerName: String,
    val expiresAtMs: Long, // 0L = permanente
)

object ResponderStore {
    const val ACTION_QUEUE_UPDATED = "br.ia.nsmusic.responder.QUEUE_UPDATED"
    private const val KEY_LOGS = "activity_logs"
    private const val KEY_AUDIO_QUEUE = "audio_queue"
    private const val KEY_MUTED_CONTACTS = "muted_contacts"
    private const val KEY_WAITING = "waiting_clients"
    private const val MAX_WAITING = 60
    private const val MAX_LOGS = 40
    private const val MAX_QUEUE = 50
    private const val MAX_MUTED = 200
    private val ORDER_CODE_REGEX = Regex("\\b(?:NS|US)-[A-Z0-9]{4,}(?:-[A-Z0-9]+)*", RegexOption.IGNORE_CASE)

    fun nowLabel(): String {
        return SimpleDateFormat("HH:mm:ss", Locale("pt", "BR")).format(Date())
    }

    fun extractOrderCode(text: String): String {
        return ORDER_CODE_REGEX.find(text)?.value?.uppercase(Locale.ROOT) ?: ""
    }

    fun extractPhoneDigits(sender: String): String {
        val digits = sender.filter { it.isDigit() }
        return if (digits.length in 10..15) digits else ""
    }

    @Synchronized
    fun addLog(
        context: Context,
        sender: String,
        incoming: String,
        reply: String,
        ok: Boolean,
        phoneOverride: String = "",
    ) {
        val prefs = context.getSharedPreferences(AppConfig.PREFS_NAME, Context.MODE_PRIVATE)
        val arr = try {
            JSONArray(prefs.getString(KEY_LOGS, "[]") ?: "[]")
        } catch (_: Exception) {
            JSONArray()
        }
        val phone = phoneOverride.filter { it.isDigit() }.ifBlank { extractPhoneDigits(sender) }
        val next = JSONArray()
        next.put(
            JSONObject()
                .put("time", nowLabel())
                .put("sender", sender.take(80))
                .put("incoming", incoming.take(180))
                .put("reply", reply.take(220))
                .put("ok", ok)
                .put("phoneDigits", phone)
        )
        for (i in 0 until minOf(arr.length(), MAX_LOGS - 1)) {
            next.put(arr.getJSONObject(i))
        }
        prefs.edit().putString(KEY_LOGS, next.toString()).apply()
    }

    @Synchronized
    fun getLogs(context: Context): List<LogEntry> {
        val prefs = context.getSharedPreferences(AppConfig.PREFS_NAME, Context.MODE_PRIVATE)
        val arr = try {
            JSONArray(prefs.getString(KEY_LOGS, "[]") ?: "[]")
        } catch (_: Exception) {
            JSONArray()
        }
        val list = mutableListOf<LogEntry>()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            list.add(
                LogEntry(
                    time = o.optString("time"),
                    sender = o.optString("sender"),
                    incoming = o.optString("incoming"),
                    reply = o.optString("reply"),
                    ok = o.optBoolean("ok", true),
                    phoneDigits = o.optString("phoneDigits", ""),
                )
            )
        }
        return list
    }

    @Synchronized
    fun getConversations(context: Context): List<ConversationThread> {
        val logs = getLogs(context) // mais recente primeiro
        val grouped = LinkedHashMap<String, MutableList<LogEntry>>()
        for (entry in logs) {
            val tail = normalizePhoneTail(entry.phoneDigits.ifBlank { entry.sender })
            val key = if (tail.isNotEmpty()) "tel:$tail" else "nome:${entry.sender.trim().lowercase(Locale.ROOT)}"
            grouped.getOrPut(key) { mutableListOf() }.add(entry)
        }
        return grouped.entries.map { (key, list) ->
            val latest = list.first()
            val phone = list.firstOrNull { it.phoneDigits.isNotBlank() }?.phoneDigits ?: ""
            ConversationThread(
                key = key,
                sender = latest.sender,
                phoneDigits = phone,
                lastTime = latest.time,
                lastIncoming = latest.incoming,
                lastReply = latest.reply,
                lastOk = latest.ok,
                messages = list.reversed(),
            )
        }
    }

    @Synchronized
    fun clearLogs(context: Context) {
        context.getSharedPreferences(AppConfig.PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_LOGS, "[]")
            .apply()
    }

    @Synchronized
    fun addAudioQueueItem(
        context: Context,
        sender: String,
        incoming: String,
        reply: String,
        orderCodeOverride: String = "",
        phoneOverride: String = "",
        honoreeName: String = "",
        status: String = "pendente",
        trackUrls: List<String> = emptyList(),
        videoUrls: List<String> = emptyList(),
    ): String {
        val prefs = context.getSharedPreferences(AppConfig.PREFS_NAME, Context.MODE_PRIVATE)
        val arr = try {
            JSONArray(prefs.getString(KEY_AUDIO_QUEUE, "[]") ?: "[]")
        } catch (_: Exception) {
            JSONArray()
        }
        val code = orderCodeOverride.ifBlank { extractOrderCode("$incoming $reply") }
        val phone = phoneOverride.filter { it.isDigit() }.ifBlank { extractPhoneDigits(sender) }
        val itemId = "${System.currentTimeMillis()}_${sender.hashCode()}"

        val urlsJson = JSONArray()
        trackUrls.forEach { urlsJson.put(it) }

        val next = JSONArray()
        next.put(
            JSONObject()
                .put("id", itemId)
                .put("time", nowLabel())
                .put("sender", sender.take(80))
                .put("phoneDigits", phone)
                .put("orderCode", code)
                .put("honoreeName", honoreeName.take(80))
                .put("note", reply.take(180))
                .put("status", status)
                .put("localPaths", JSONArray())
                .put("trackUrls", urlsJson)
                .put("videoUrls", JSONArray(videoUrls))
                .put("videoPaths", JSONArray())
                .put("videoStatus", if (videoUrls.isEmpty()) "" else "baixando")
        )
        for (i in 0 until arr.length()) {
            if (next.length() >= MAX_QUEUE) break
            val existing = arr.optJSONObject(i) ?: continue
            // Mesmo pedido: troca o cartão antigo só se o novo traz tudo o que ele tinha.
            val oldUrls = jsonArrayToList(existing.optJSONArray("trackUrls")) + jsonArrayToList(existing.optJSONArray("videoUrls"))
            val replaced = existing.optString("sender").equals(sender, ignoreCase = true) &&
                existing.optString("orderCode") == code && (trackUrls + videoUrls).containsAll(oldUrls)
            if (!replaced) {
                next.put(existing)
            }
        }
        prefs.edit().putString(KEY_AUDIO_QUEUE, next.toString()).apply()
        return itemId
    }

    @Synchronized
    fun updateAudioQueueItem(
        context: Context,
        id: String,
        status: String,
        localPaths: List<String> = emptyList(),
        note: String? = null,
    ) {
        val prefs = context.getSharedPreferences(AppConfig.PREFS_NAME, Context.MODE_PRIVATE)
        val arr = try {
            JSONArray(prefs.getString(KEY_AUDIO_QUEUE, "[]") ?: "[]")
        } catch (_: Exception) {
            JSONArray()
        }
        val pathsJson = JSONArray()
        localPaths.forEach { pathsJson.put(it) }

        val next = JSONArray()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            if (o.optString("id") == id) {
                o.put("status", status)
                o.put("localPaths", pathsJson)
                if (note != null) o.put("note", note.take(180))
            }
            next.put(o)
        }
        prefs.edit().putString(KEY_AUDIO_QUEUE, next.toString()).apply()
    }

    /** Os vídeos andam separados dos MP3: demoram mais, e um vídeo que falha não pode travar as músicas. */
    @Synchronized
    fun updateQueueVideos(context: Context, id: String, videoStatus: String, videoPaths: List<String> = emptyList()) {
        val prefs = context.getSharedPreferences(AppConfig.PREFS_NAME, Context.MODE_PRIVATE)
        val arr = try {
            JSONArray(prefs.getString(KEY_AUDIO_QUEUE, "[]") ?: "[]")
        } catch (_: Exception) {
            return
        }
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            if (o.optString("id") == id) {
                o.put("videoStatus", videoStatus)
                o.put("videoPaths", JSONArray(videoPaths))
            }
        }
        prefs.edit().putString(KEY_AUDIO_QUEUE, arr.toString()).apply()
    }

    @Synchronized
    fun getAudioQueueItem(context: Context, id: String): AudioQueueItem? {
        return getAudioQueue(context).firstOrNull { it.id == id }
    }

    @Synchronized
    fun getAudioQueue(context: Context): List<AudioQueueItem> {
        val prefs = context.getSharedPreferences(AppConfig.PREFS_NAME, Context.MODE_PRIVATE)
        val arr = try {
            JSONArray(prefs.getString(KEY_AUDIO_QUEUE, "[]") ?: "[]")
        } catch (_: Exception) {
            JSONArray()
        }
        val list = mutableListOf<AudioQueueItem>()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val localPaths = jsonArrayToList(o.optJSONArray("localPaths"))
            val trackUrls = jsonArrayToList(o.optJSONArray("trackUrls"))
            list.add(
                AudioQueueItem(
                    id = o.optString("id"),
                    time = o.optString("time"),
                    sender = o.optString("sender"),
                    phoneDigits = o.optString("phoneDigits"),
                    orderCode = o.optString("orderCode"),
                    honoreeName = o.optString("honoreeName"),
                    note = o.optString("note"),
                    status = o.optString("status", "pendente"),
                    localPaths = localPaths,
                    trackUrls = trackUrls,
                    videoStatus = o.optString("videoStatus"),
                    videoPaths = jsonArrayToList(o.optJSONArray("videoPaths")),
                    videoUrls = jsonArrayToList(o.optJSONArray("videoUrls")),
                )
            )
        }
        return list
    }

    private fun jsonArrayToList(arr: JSONArray?): List<String> {
        if (arr == null) return emptyList()
        val list = mutableListOf<String>()
        for (i in 0 until arr.length()) {
            val v = arr.optString(i).trim()
            if (v.isNotEmpty()) list.add(v)
        }
        return list
    }

    @Synchronized
    fun markAudioDone(context: Context, id: String) {
        val prefs = context.getSharedPreferences(AppConfig.PREFS_NAME, Context.MODE_PRIVATE)
        val arr = try {
            JSONArray(prefs.getString(KEY_AUDIO_QUEUE, "[]") ?: "[]")
        } catch (_: Exception) {
            JSONArray()
        }
        val next = JSONArray()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            if (o.optString("id") == id) continue
            next.put(o)
        }
        prefs.edit().putString(KEY_AUDIO_QUEUE, next.toString()).apply()
    }

    @Synchronized
    fun clearAudioQueue(context: Context) {
        context.getSharedPreferences(AppConfig.PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_AUDIO_QUEUE, "[]")
            .apply()
    }

    private val AJUSTE_REGEX = Regex("ajust|vers[ãa]o nova|pron[úu]nci", RegexOption.IGNORE_CASE)
    private val PAGAMENTO_REGEX = Regex("comprovante|pagou|paguei|pagar|pagamento|\\bpix\\b|reembols", RegexOption.IGNORE_CASE)

    private fun looksUrgent(reason: String): Boolean =
        PAGAMENTO_REGEX.containsMatchIn(reason) && !AJUSTE_REGEX.containsMatchIn(reason)

    fun waitingId(sender: String): String {
        val tail = normalizePhoneTail(sender)
        return if (tail.isNotEmpty()) "tel:$tail" else "nome:${sender.trim().lowercase(Locale.ROOT)}"
    }

    @Synchronized
    fun getWaiting(context: Context): List<WaitingClient> {
        val prefs = context.getSharedPreferences(AppConfig.PREFS_NAME, Context.MODE_PRIVATE)
        val arr = try {
            JSONArray(prefs.getString(KEY_WAITING, "[]") ?: "[]")
        } catch (_: Exception) {
            JSONArray()
        }
        val list = mutableListOf<WaitingClient>()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            list.add(
                WaitingClient(
                    id = o.optString("id"),
                    sender = o.optString("sender"),
                    phoneDigits = o.optString("phoneDigits"),
                    customerName = o.optString("customerName"),
                    honoreeName = o.optString("honoreeName"),
                    orderCode = o.optString("orderCode"),
                    reason = o.optString("reason"),
                    lastMessage = o.optString("lastMessage"),
                    sinceMs = o.optLong("sinceMs"),
                    newMessages = o.optInt("newMessages"),
                    // Cartões de antes da 1.12 não têm a prioridade: decide pelo motivo.
                    urgent = if (o.has("urgent")) o.optBoolean("urgent") else looksUrgent(o.optString("reason")),
                )
            )
        }
        return list.sortedBy { it.sinceMs } // quem espera há mais tempo em cima
    }

    private fun saveWaiting(context: Context, list: List<WaitingClient>) {
        val arr = JSONArray()
        list.takeLast(MAX_WAITING).forEach { w ->
            arr.put(
                JSONObject()
                    .put("id", w.id)
                    .put("sender", w.sender)
                    .put("phoneDigits", w.phoneDigits)
                    .put("customerName", w.customerName)
                    .put("honoreeName", w.honoreeName)
                    .put("orderCode", w.orderCode)
                    .put("reason", w.reason)
                    .put("lastMessage", w.lastMessage)
                    .put("sinceMs", w.sinceMs)
                    .put("newMessages", w.newMessages)
                    .put("urgent", w.urgent)
            )
        }
        context.getSharedPreferences(AppConfig.PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_WAITING, arr.toString())
            .apply()
    }

    /** Põe (ou atualiza) o cliente na lista. Devolve o cartão e se ele acabou de entrar nela. */
    @Synchronized
    fun upsertWaiting(
        context: Context,
        sender: String,
        message: String,
        handoff: WebhookHandoff,
    ): Pair<WaitingClient, Boolean> {
        val list = getWaiting(context).toMutableList()
        val id = waitingId(sender)
        val old = list.firstOrNull { it.id == id }
        val item = WaitingClient(
            id = id,
            sender = sender,
            phoneDigits = handoff.phone.ifBlank { extractPhoneDigits(sender) },
            customerName = handoff.customerName.ifBlank { old?.customerName ?: "" },
            honoreeName = handoff.honoreeName.ifBlank { old?.honoreeName ?: "" },
            orderCode = handoff.orderNumber.ifBlank { old?.orderCode ?: "" },
            reason = if (handoff.isNew || old == null) handoff.reason.take(220) else old.reason,
            lastMessage = message.take(220),
            sinceMs = old?.sinceMs ?: System.currentTimeMillis(),
            newMessages = if (old == null || handoff.isNew) 0 else old.newMessages + 1,
            urgent = handoff.urgent || (old?.urgent ?: false),
        )
        list.removeAll { it.id == id }
        list.add(item)
        saveWaiting(context, list.sortedBy { it.sinceMs })
        return Pair(item, old == null)
    }

    @Synchronized
    fun removeWaiting(context: Context, id: String) {
        saveWaiting(context, getWaiting(context).filter { it.id != id })
    }

    private fun normalizePhoneTail(raw: String): String {
        val digits = raw.filter { it.isDigit() }
        return if (digits.length >= 8) digits.takeLast(8) else ""
    }

    @Synchronized
    fun addMutedContact(context: Context, rawValue: String, durationHours: Int = 0): Boolean {
        val label = rawValue.trim()
        if (label.isEmpty()) return false
        val digits = normalizePhoneTail(label)
        val lowerName = label.lowercase(Locale.ROOT)
        val expiresAtMs = if (durationHours > 0) {
            System.currentTimeMillis() + durationHours * 3_600_000L
        } else {
            0L
        }

        val prefs = context.getSharedPreferences(AppConfig.PREFS_NAME, Context.MODE_PRIVATE)
        val existing = getMutedContacts(context)
        val next = JSONArray()
        next.put(
            JSONObject()
                .put("id", "${System.currentTimeMillis()}_${label.hashCode()}")
                .put("label", label.take(80))
                .put("digits", digits)
                .put("lowerName", lowerName.take(80))
                .put("expiresAtMs", expiresAtMs)
        )
        for (item in existing) {
            if (next.length() >= MAX_MUTED) break
            val sameDigits = digits.isNotEmpty() && item.digits == digits
            val sameName = item.lowerName == lowerName
            if (!sameDigits && !sameName) {
                next.put(
                    JSONObject()
                        .put("id", item.id)
                        .put("label", item.label)
                        .put("digits", item.digits)
                        .put("lowerName", item.lowerName)
                        .put("expiresAtMs", item.expiresAtMs)
                )
            }
        }
        prefs.edit().putString(KEY_MUTED_CONTACTS, next.toString()).apply()
        return true
    }

    @Synchronized
    fun getMutedContacts(context: Context): List<MutedContact> {
        val prefs = context.getSharedPreferences(AppConfig.PREFS_NAME, Context.MODE_PRIVATE)
        val arr = try {
            JSONArray(prefs.getString(KEY_MUTED_CONTACTS, "[]") ?: "[]")
        } catch (_: Exception) {
            JSONArray()
        }
        val now = System.currentTimeMillis()
        val list = mutableListOf<MutedContact>()
        val kept = JSONArray()
        var pruned = false
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val expires = o.optLong("expiresAtMs", 0L)
            if (expires > 0L && now >= expires) {
                pruned = true
                continue
            }
            kept.put(o)
            list.add(
                MutedContact(
                    id = o.optString("id"),
                    label = o.optString("label"),
                    digits = o.optString("digits"),
                    lowerName = o.optString("lowerName"),
                    expiresAtMs = expires,
                )
            )
        }
        if (pruned) {
            prefs.edit().putString(KEY_MUTED_CONTACTS, kept.toString()).apply()
        }
        return list
    }

    @Synchronized
    fun isSenderMuted(context: Context, sender: String): Boolean {
        val clean = sender.trim()
        if (clean.isEmpty()) return false
        val senderDigits = normalizePhoneTail(clean)
        val senderLower = clean.lowercase(Locale.ROOT)
        for (item in getMutedContacts(context)) {
            if (senderDigits.isNotEmpty() && item.digits.isNotEmpty() && item.digits == senderDigits) {
                return true
            }
            if (item.lowerName.isNotEmpty() && senderLower == item.lowerName) {
                return true
            }
        }
        return false
    }

    @Synchronized
    fun removeMutedContact(context: Context, id: String) {
        val prefs = context.getSharedPreferences(AppConfig.PREFS_NAME, Context.MODE_PRIVATE)
        val next = JSONArray()
        for (item in getMutedContacts(context)) {
            if (item.id == id) continue
            next.put(
                JSONObject()
                    .put("id", item.id)
                    .put("label", item.label)
                    .put("digits", item.digits)
                    .put("lowerName", item.lowerName)
                    .put("expiresAtMs", item.expiresAtMs)
            )
        }
        prefs.edit().putString(KEY_MUTED_CONTACTS, next.toString()).apply()
    }
}
