package br.ia.nsmusic.responder

import android.content.Context
import android.os.SystemClock
import org.json.JSONArray
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Clientes esperando a versão nova da música. De minuto em minuto pergunta ao servidor se ficou
 * pronta; quando fica, entrega a mensagem para o listener responder na conversa.
 *
 * Com a tela apagada o Android pode segurar o relógio, por isso cada notificação do WhatsApp também
 * confere quem já passou da hora (`runOverdue`). A lista fica salva: reiniciar não perde ninguém.
 */
class RecordingFollowUps(
    private val context: Context,
    private val onResult: (sender: String, result: FollowUpResult) -> Unit,
) {
    private class Item(val sender: String) {
        var nextAt = SystemClock.elapsedRealtime() + INTERVAL_MS
        var tries = 0
        var running = false
    }

    private val items = HashMap<String, Item>()
    private val scheduler = Executors.newScheduledThreadPool(3)

    init {
        for (sender in load()) items[keyOf(sender)] = Item(sender)
        scheduler.scheduleWithFixedDelay({ runOverdue() }, 15, 15, TimeUnit.SECONDS)
    }

    fun start(sender: String) {
        synchronized(items) {
            items[keyOf(sender)] = Item(sender)
            save()
        }
    }

    fun runOverdue() {
        val now = SystemClock.elapsedRealtime()
        val due = synchronized(items) {
            items.values.filter { !it.running && it.nextAt <= now }.onEach { it.running = true }
        }
        for (item in due) {
            try {
                scheduler.execute { check(item) }
            } catch (_: Exception) {
                return // o serviço está fechando
            }
        }
    }

    fun shutdown() = scheduler.shutdownNow()

    private fun check(item: Item) {
        val result = try {
            WebhookClient.checkRecording(AppConfig.load(context).webhookUrl, item.sender)
        } catch (_: Exception) {
            null
        }
        val deliver = synchronized(items) {
            item.running = false
            item.tries += 1
            item.nextAt = SystemClock.elapsedRealtime() + INTERVAL_MS
            // Se ele pediu outra gravação enquanto a consulta corria, este item já foi trocado.
            val current = items[keyOf(item.sender)] === item
            val finished = result?.finished == true || item.tries >= MAX_TRIES
            if (current && finished) {
                items.remove(keyOf(item.sender))
                save()
            }
            current && result != null && result.finished
        }
        if (deliver && result != null) onResult(item.sender, result)
    }

    private fun keyOf(sender: String) = sender.trim().lowercase(Locale.ROOT)

    private fun prefs() = context.getSharedPreferences(AppConfig.PREFS_NAME, Context.MODE_PRIVATE)

    private fun load(): List<String> = try {
        val arr = JSONArray(prefs().getString(KEY, "[]") ?: "[]")
        (0 until arr.length()).map { arr.optString(it) }.filter { it.isNotBlank() }
    } catch (_: Exception) {
        emptyList()
    }

    private fun save() {
        prefs().edit().putString(KEY, JSONArray(items.values.map { it.sender }).toString()).apply()
    }

    companion object {
        private const val KEY = "recording_followups"
        private const val INTERVAL_MS = 60_000L
        private const val MAX_TRIES = 40 // o servidor desiste em 20 min; sobra para internet ruim
    }
}
