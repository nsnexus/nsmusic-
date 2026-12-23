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
)

data class AudioQueueItem(
    val id: String,
    val time: String,
    val sender: String,
    val phoneDigits: String,
    val orderCode: String,
    val note: String,
    val done: Boolean = false,
)

object ResponderStore {
    private const val KEY_LOGS = "activity_logs"
    private const val KEY_AUDIO_QUEUE = "audio_queue"
    private const val MAX_LOGS = 40
    private const val MAX_QUEUE = 50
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
    fun addLog(context: Context, sender: String, incoming: String, reply: String, ok: Boolean) {
        val prefs = context.getSharedPreferences(AppConfig.PREFS_NAME, Context.MODE_PRIVATE)
        val arr = JSONArray(prefs.getString(KEY_LOGS, "[]") ?: "[]")
        val next = JSONArray()
        next.put(
            JSONObject()
                .put("time", nowLabel())
                .put("sender", sender.take(80))
                .put("incoming", incoming.take(180))
                .put("reply", reply.take(220))
                .put("ok", ok)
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
                )
            )
        }
        return list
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
        reply: String
    ) {
        val prefs = context.getSharedPreferences(AppConfig.PREFS_NAME, Context.MODE_PRIVATE)
        val arr = try {
            JSONArray(prefs.getString(KEY_AUDIO_QUEUE, "[]") ?: "[]")
        } catch (_: Exception) {
            JSONArray()
        }
        val code = extractOrderCode("$incoming $reply")
        val phone = extractPhoneDigits(sender)
        val itemId = "${System.currentTimeMillis()}_${sender.hashCode()}"

        // Evita duplicar o mesmo cliente pendente na fila
        val next = JSONArray()
        next.put(
            JSONObject()
                .put("id", itemId)
                .put("time", nowLabel())
                .put("sender", sender.take(80))
                .put("phoneDigits", phone)
                .put("orderCode", code)
                .put("note", reply.take(180))
                .put("done", false)
        )
        for (i in 0 until arr.length()) {
            if (next.length() >= MAX_QUEUE) break
            val existing = arr.optJSONObject(i) ?: continue
            val samePending = !existing.optBoolean("done", false) &&
                existing.optString("sender").equals(sender, ignoreCase = true) &&
                existing.optString("orderCode") == code
            if (!samePending) {
                next.put(existing)
            }
        }
        prefs.edit().putString(KEY_AUDIO_QUEUE, next.toString()).apply()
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
            list.add(
                AudioQueueItem(
                    id = o.optString("id"),
                    time = o.optString("time"),
                    sender = o.optString("sender"),
                    phoneDigits = o.optString("phoneDigits"),
                    orderCode = o.optString("orderCode"),
                    note = o.optString("note"),
                    done = o.optBoolean("done", false),
                )
            )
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
}
