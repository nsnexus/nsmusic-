package br.ia.nsmusic.responder

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

data class WebhookResult(
    val ok: Boolean,
    val replies: List<String>,
    val error: String = "",
)

object WebhookClient {
    private const val CONNECT_TIMEOUT_MS = 10_000
    private const val READ_TIMEOUT_MS = 15_000

    fun postMessage(
        webhookUrl: String,
        packageName: String,
        sender: String,
        message: String,
        isGroup: Boolean,
        isTestMessage: Boolean = false,
    ): WebhookResult {
        val cleanUrl = webhookUrl.trim()
        if (!cleanUrl.startsWith("https://") && !cleanUrl.startsWith("http://")) {
            return WebhookResult(false, emptyList(), "URL inválida (precisa começar com https://).")
        }

        val appMessenger = if (packageName == AppConfig.PKG_WHATSAPP_BUSINESS) {
            "WhatsApp Business"
        } else {
            "WhatsApp"
        }

        val payload = JSONObject()
            .put("appMessenger", appMessenger)
            .put("messengerPackageName", packageName)
            .put(
                "query",
                JSONObject()
                    .put("sender", sender)
                    .put("message", message)
                    .put("isGroup", isGroup)
                    .put("groupParticipant", "")
                    .put("ruleId", 0)
                    .put("isTestMessage", isTestMessage)
            )

        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(cleanUrl).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = CONNECT_TIMEOUT_MS
                readTimeout = READ_TIMEOUT_MS
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                setRequestProperty("Accept", "application/json")
            }

            val bytes = payload.toString().toByteArray(Charsets.UTF_8)
            conn.outputStream.use { it.write(bytes) }

            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""

            if (code !in 200..299) {
                return WebhookResult(false, emptyList(), "Servidor respondeu HTTP $code")
            }

            val json = JSONObject(body)
            val arr = json.optJSONArray("replies")
            val replies = mutableListOf<String>()
            if (arr != null) {
                for (i in 0 until arr.length()) {
                    val msg = arr.optJSONObject(i)?.optString("message")?.trim() ?: ""
                    if (msg.isNotEmpty()) replies.add(msg)
                }
            }
            WebhookResult(true, replies)
        } catch (e: Exception) {
            WebhookResult(false, emptyList(), e.message ?: "Erro de conexão")
        } finally {
            conn?.disconnect()
        }
    }
}
