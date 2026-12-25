package br.ia.nsmusic.responder

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.widget.Toast
import androidx.core.content.FileProvider
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

object AudioShareHelper {
    private const val MAX_FILE_BYTES = 25L * 1024L * 1024L // 25 MB
    private const val MAX_VIDEO_BYTES = 85L * 1024L * 1024L // o site aceita vídeo de até 80 MB
    private const val MAX_AGE_MS = 24L * 60L * 60L * 1000L // 24 h
    private const val FOLDER_NAME = "shared_audios"

    private fun audioDir(context: Context): File {
        val dir = File(context.cacheDir, FOLDER_NAME)
        if (!dir.exists()) dir.mkdirs()
        return dir
    }

    fun cleanupOldFiles(context: Context) {
        val dir = File(context.cacheDir, FOLDER_NAME)
        if (!dir.exists()) return
        val cutoff = System.currentTimeMillis() - MAX_AGE_MS
        dir.listFiles()?.forEach { file ->
            if (file.lastModified() < cutoff) file.delete()
        }
    }

    fun clearAll(context: Context): Int {
        val dir = File(context.cacheDir, FOLDER_NAME)
        if (!dir.exists()) return 0
        var count = 0
        dir.listFiles()?.forEach { file ->
            if (file.delete()) count += 1
        }
        return count
    }

    fun downloadMp3(context: Context, audioUrl: String, fileLabel: String = "musica"): File =
        download(context, audioUrl, fileLabel, "mp3", MAX_FILE_BYTES)

    fun downloadVideo(context: Context, videoUrl: String, fileLabel: String = "video"): File =
        download(context, videoUrl, fileLabel, "mp4", MAX_VIDEO_BYTES)

    private fun download(context: Context, fileUrl: String, fileLabel: String, ext: String, maxBytes: Long): File {
        val cleanUrl = fileUrl.trim()
        if (!cleanUrl.startsWith("https://") && !cleanUrl.startsWith("http://")) {
            throw IllegalArgumentException("Link do arquivo inválido (precisa começar com https://).")
        }
        cleanupOldFiles(context)

        val safeName = fileLabel.replace(Regex("[^A-Za-z0-9_-]"), "_").take(36).ifEmpty { "musica" }
        val outFile = File(audioDir(context), "${safeName}_${System.currentTimeMillis()}.$ext")

        val conn = (URL(cleanUrl).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 15_000
            readTimeout = 45_000
            instanceFollowRedirects = true
        }
        try {
            val code = conn.responseCode
            if (code !in 200..299) {
                throw IllegalStateException("Falha ao baixar (HTTP $code).")
            }
            var total = 0L
            conn.inputStream.use { input ->
                outFile.outputStream().use { output ->
                    val buf = ByteArray(16 * 1024)
                    while (true) {
                        val read = input.read(buf)
                        if (read <= 0) break
                        total += read
                        if (total > maxBytes) {
                            throw IllegalStateException("Arquivo maior que ${maxBytes / (1024 * 1024)} MB.")
                        }
                        output.write(buf, 0, read)
                    }
                }
            }
            if (total < 1024L) {
                throw IllegalStateException("Arquivo baixado vazio ou inválido.")
            }
            return outFile
        } catch (e: Exception) {
            outFile.delete()
            throw e
        } finally {
            conn.disconnect()
        }
    }

    fun shareMp3ToWhatsApp(
        context: Context,
        file: File,
        phoneDigits: String = "",
        preferBusiness: Boolean = true,
        fallbackLabel: String = "",
    ) {
        shareMultipleMp3ToWhatsApp(context, listOf(file), phoneDigits, preferBusiness, fallbackLabel)
    }

    fun shareMultipleMp3ToWhatsApp(
        context: Context,
        files: List<File>,
        phoneDigits: String = "",
        preferBusiness: Boolean = true,
        fallbackLabel: String = "",
        mimeType: String = "audio/mpeg",
    ) {
        val validFiles = files.filter { it.exists() && it.length() > 0L }
        if (validFiles.isEmpty()) {
            throw IllegalStateException("Nenhum arquivo encontrado no cache.")
        }

        val uris = ArrayList<Uri>(validFiles.map { file ->
            FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        })

        val baseIntent = if (uris.size == 1) {
            Intent(Intent.ACTION_SEND).apply {
                type = mimeType
                putExtra(Intent.EXTRA_STREAM, uris[0])
            }
        } else {
            Intent(Intent.ACTION_SEND_MULTIPLE).apply {
                type = mimeType
                putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris)
            }
        }

        baseIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        val digits = phoneDigits.filter { it.isDigit() }
        if (digits.length in 10..15) {
            val brDigits = if (digits.length in 10..11) "55$digits" else digits
            baseIntent.putExtra("jid", "$brDigits@s.whatsapp.net")
        }

        // Copia o telefone (sem DDI 55, melhor para busca no WhatsApp) ou nome, caso o
        // WhatsApp abra a lista de contatos (comum com ACTION_SEND_MULTIPLE).
        val copyValue = when {
            digits.startsWith("55") && digits.length >= 12 -> digits.substring(2)
            digits.length >= 8 -> digits
            else -> fallbackLabel.trim()
        }
        if (copyValue.isNotEmpty()) {
            val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
            cm?.setPrimaryClip(ClipData.newPlainText("Contato WhatsApp", copyValue))
            Toast.makeText(
                context,
                "Copiado: $copyValue (se abrir lista, cole na busca)",
                Toast.LENGTH_SHORT
            ).show()
        }

        val targetPkg = pickInstalledWhatsApp(context, preferBusiness)
        if (targetPkg != null) {
            baseIntent.setPackage(targetPkg)
            baseIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            context.startActivity(baseIntent)
        } else {
            val chooser = Intent.createChooser(baseIntent, "Enviar pelo WhatsApp").apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(chooser)
        }
    }

    private fun pickInstalledWhatsApp(context: Context, preferBusiness: Boolean): String? {
        val order = if (preferBusiness) {
            listOf(AppConfig.PKG_WHATSAPP_BUSINESS, AppConfig.PKG_WHATSAPP_PERSONAL)
        } else {
            listOf(AppConfig.PKG_WHATSAPP_PERSONAL, AppConfig.PKG_WHATSAPP_BUSINESS)
        }
        val pm = context.packageManager
        for (pkg in order) {
            try {
                pm.getPackageInfo(pkg, PackageManager.GET_ACTIVITIES)
                return pkg
            } catch (_: Exception) {
                // não instalado
            }
        }
        return null
    }
}
