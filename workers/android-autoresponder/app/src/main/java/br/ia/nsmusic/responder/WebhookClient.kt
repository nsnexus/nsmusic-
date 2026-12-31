package br.ia.nsmusic.responder

import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

data class AudioTrack(
    val url: String,
    val label: String,
)

data class WebhookAudioJob(
    val orderId: String,
    val orderNumber: String,
    val honoreeName: String,
    val phone: String,
    val tracks: List<AudioTrack>,
    val videos: List<AudioTrack> = emptyList(), // vídeos com fotos já montados
)

/** Cliente que precisa do dono. `isNew` = acabou de ser passado; false = escreveu de novo enquanto espera. */
data class WebhookHandoff(
    val isNew: Boolean,
    val reason: String,
    val customerName: String,
    val honoreeName: String,
    val orderNumber: String,
    val phone: String,
    val urgent: Boolean = false, // pagamento parado: vai para a aba Urgente
)

/** `stillOpen` = tinha outro assunto esperando o dono: a conversa continua com ele. */
data class ReleaseResult(val ok: Boolean, val stillOpen: Boolean = false)

data class WebhookResult(
    val ok: Boolean,
    val replies: List<String>,
    val error: String = "",
    val audioJob: WebhookAudioJob? = null,
    val handoff: WebhookHandoff? = null,
    val followRecording: Boolean = false, // tem versão nova gravando: perguntar de novo até sair
)

data class FollowUpResult(
    val finished: Boolean,
    val replies: List<String>,
    val handoff: WebhookHandoff?,
)

object WebhookClient {
    private const val CONNECT_TIMEOUT_MS = 12_000
    private const val READ_TIMEOUT_MS = 35_000
    private const val PHOTO_READ_TIMEOUT_MS = 75_000

    fun postMessage(
        webhookUrl: String,
        packageName: String,
        sender: String,
        message: String,
        isGroup: Boolean,
        isTestMessage: Boolean = false,
        photoJpegBase64: String? = null,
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
            .put("recursos", JSONArray(listOf("videos", "acompanhar", "imagem", "so_video")))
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
            .apply {
                if (photoJpegBase64 != null) {
                    put("imagem", JSONObject().put("mime", "image/jpeg").put("base64", photoJpegBase64))
                }
            }
            .toString()
            .toByteArray(Charsets.UTF_8)
        // Ler o comprovante e consultar o banco leva mais tempo.
        val waitMs = if (photoJpegBase64 != null) PHOTO_READ_TIMEOUT_MS else READ_TIMEOUT_MS

        var lastError = "Erro de conexão"
        for (attempt in 1..2) {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL(cleanUrl).openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = CONNECT_TIMEOUT_MS
                    readTimeout = waitMs
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                    setRequestProperty("Accept", "application/json")
                }

                conn.outputStream.use { it.write(payload) }

                val code = conn.responseCode
                val stream = if (code in 200..299) conn.inputStream else conn.errorStream
                val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""

                if (code !in 200..299) {
                    lastError = "Servidor respondeu HTTP $code"
                    if (attempt == 1 && (code == 502 || code == 503 || code == 504)) {
                        Thread.sleep(1_200L)
                        continue
                    }
                    return WebhookResult(false, emptyList(), lastError)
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

                val audioJob = parseAudioJob(json.optJSONObject("audioJob"))
                return WebhookResult(true, replies, "", audioJob, parseHandoff(json.optJSONObject("atendimento")), json.optBoolean("acompanhar", false))
            } catch (e: java.net.SocketTimeoutException) {
                lastError = "Tempo esgotado (${waitMs / 1000}s)"
                // Não repete após esperar 35s inteiro para não travar o atendimento por 70s
                return WebhookResult(false, emptyList(), lastError)
            } catch (e: Exception) {
                lastError = e.message ?: "Erro de conexão"
                if (attempt == 1) {
                    try {
                        Thread.sleep(1_000L)
                    } catch (_: InterruptedException) {
                        return WebhookResult(false, emptyList(), lastError)
                    }
                    continue
                }
            } finally {
                conn?.disconnect()
            }
        }
        return WebhookResult(false, emptyList(), lastError)
    }

    /** A versão nova deste cliente já saiu? null = não deu para saber agora. Fora da thread da tela. */
    fun checkRecording(webhookUrl: String, sender: String): FollowUpResult? {
        val cleanUrl = webhookUrl.trim()
        if (!cleanUrl.startsWith("https://") || sender.isBlank()) return null
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(cleanUrl).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = CONNECT_TIMEOUT_MS
                readTimeout = READ_TIMEOUT_MS
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=UTF-8")
            }
            val payload = JSONObject()
                .put("acao", "acompanhar")
                .put("query", JSONObject().put("sender", sender))
                .toString()
                .toByteArray(Charsets.UTF_8)
            conn.outputStream.use { it.write(payload) }
            if (conn.responseCode !in 200..299) return null
            val json = JSONObject(conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() })
            val arr = json.optJSONArray("replies")
            val replies = mutableListOf<String>()
            for (i in 0 until (arr?.length() ?: 0)) {
                val msg = arr?.optJSONObject(i)?.optString("message")?.trim() ?: ""
                if (msg.isNotEmpty()) replies.add(msg)
            }
            FollowUpResult(json.optBoolean("fim", false), replies, parseHandoff(json.optJSONObject("atendimento")))
        } catch (_: Exception) {
            null
        } finally {
            conn?.disconnect()
        }
    }

    /**
     * Devolve a conversa para a atendente automática. Chamar fora da thread da tela.
     * `delivered` = o dono mandou os arquivos deste pedido: ela não manda os mesmos de novo.
     */
    fun returnToBot(webhookUrl: String, sender: String, delivered: Boolean, orderCode: String = ""): ReleaseResult {
        for (attempt in 1..3) {
            val result = tryReturnToBot(webhookUrl, sender, delivered, orderCode)
            if (result.ok) return result
            try {
                if (attempt < 3) Thread.sleep(1_500L * attempt)
            } catch (_: InterruptedException) {
                return result
            }
        }
        return ReleaseResult(false)
    }

    private fun tryReturnToBot(webhookUrl: String, sender: String, delivered: Boolean, orderCode: String): ReleaseResult {
        val cleanUrl = webhookUrl.trim()
        if (!cleanUrl.startsWith("https://") || sender.isBlank()) return ReleaseResult(false)
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(cleanUrl).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = CONNECT_TIMEOUT_MS
                readTimeout = READ_TIMEOUT_MS
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=UTF-8")
            }
            val payload = JSONObject()
                .put("acao", "devolver")
                .put("entregue", delivered)
                .put("pedido", orderCode)
                .put("query", JSONObject().put("sender", sender))
                .toString()
                .toByteArray(Charsets.UTF_8)
            conn.outputStream.use { it.write(payload) }
            if (conn.responseCode !in 200..299) return ReleaseResult(false)
            val json = JSONObject(conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() })
            ReleaseResult(json.optBoolean("ok", false), json.optBoolean("continua", false))
        } catch (_: Exception) {
            ReleaseResult(false)
        } finally {
            conn?.disconnect()
        }
    }

    private fun parseHandoff(obj: JSONObject?): WebhookHandoff? {
        if (obj == null) return null
        return WebhookHandoff(
            isNew = obj.optBoolean("novo", true),
            reason = obj.optString("motivo").trim(),
            customerName = obj.optString("cliente").trim(),
            honoreeName = obj.optString("homenageado").trim(),
            orderNumber = obj.optString("pedido").trim(),
            phone = obj.optString("telefone").trim(),
            urgent = obj.optString("prioridade").trim() == "alta",
        )
    }

    private fun parseAudioJob(obj: JSONObject?): WebhookAudioJob? {
        if (obj == null) return null
        val tracks = parseFiles(obj.optJSONArray("tracks"))
        val videos = parseFiles(obj.optJSONArray("videos"))
        if (tracks.isEmpty() && videos.isEmpty()) return null
        return WebhookAudioJob(
            orderId = obj.optString("orderId").trim(),
            orderNumber = obj.optString("orderNumber").trim(),
            honoreeName = obj.optString("honoreeName").trim(),
            phone = obj.optString("phone").trim(),
            tracks = tracks,
            videos = videos,
        )
    }

    private fun parseFiles(arr: JSONArray?): List<AudioTrack> {
        if (arr == null) return emptyList()
        val files = mutableListOf<AudioTrack>()
        for (i in 0 until arr.length()) {
            val t = arr.optJSONObject(i) ?: continue
            val url = t.optString("url").trim()
            if (url.startsWith("https://") || url.startsWith("http://")) {
                files.add(AudioTrack(url = url, label = t.optString("label").trim()))
            }
        }
        return files
    }
}
