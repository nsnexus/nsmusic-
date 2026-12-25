package br.ia.nsmusic.responder

import android.app.Notification
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.util.Base64
import androidx.core.app.NotificationCompat
import java.io.ByteArrayOutputStream

/** Foto que o cliente mandou, tirada da própria notificação do WhatsApp (sem acessar a galeria). */
object ChatPhoto {
    private const val MAX_SIDE = 1600
    private val PHOTO_TEXT = Regex("^(📷|📸|🖼)|^(foto|imagem|photo|image)$", RegexOption.IGNORE_CASE)

    fun isPhoto(message: String): Boolean = PHOTO_TEXT.containsMatchIn(message.trim())

    private fun lastMessage(notification: Notification): NotificationCompat.MessagingStyle.Message? = try {
        NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(notification)?.messages?.lastOrNull()
    } catch (_: Exception) {
        null
    }

    /** Hora da mensagem: o WhatsApp reposta a mesma notificação quando a foto termina de baixar. */
    fun timestamp(notification: Notification): Long = lastMessage(notification)?.timestamp ?: 0L

    /** JPEG em base64, ou null enquanto a foto não estiver na notificação. Fora da thread da tela. */
    fun read(context: Context, notification: Notification): String? {
        return try {
            val last = lastMessage(notification)
            val uri = last?.dataUri
            val fromUri = if (uri != null && last.dataMimeType?.startsWith("image/") == true) decode(context, uri) else null
            val bitmap = fromUri ?: picture(notification) ?: return null
            encode(bitmap)
        } catch (_: Exception) {
            null
        } catch (_: OutOfMemoryError) {
            null
        }
    }

    @Suppress("DEPRECATION")
    private fun picture(notification: Notification): Bitmap? =
        notification.extras?.getParcelable(Notification.EXTRA_PICTURE) as? Bitmap

    private fun decode(context: Context, uri: Uri): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        context.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
        val side = maxOf(bounds.outWidth, bounds.outHeight)
        if (side <= 0) return null
        var sample = 1
        while (side / (sample * 2) >= MAX_SIDE) sample *= 2
        val options = BitmapFactory.Options().apply { inSampleSize = sample }
        return context.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, options) }
    }

    private fun encode(original: Bitmap): String {
        val side = maxOf(original.width, original.height)
        val bitmap = if (side > MAX_SIDE) {
            val scale = MAX_SIDE.toFloat() / side
            Bitmap.createScaledBitmap(
                original,
                (original.width * scale).toInt().coerceAtLeast(1),
                (original.height * scale).toInt().coerceAtLeast(1),
                true,
            )
        } else {
            original
        }
        val out = ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.JPEG, 85, out)
        return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }
}
