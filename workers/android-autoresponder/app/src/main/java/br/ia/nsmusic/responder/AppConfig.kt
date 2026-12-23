package br.ia.nsmusic.responder

import android.content.Context

data class AppConfig(
    val webhookUrl: String = "",
    val enabled: Boolean = false,
    val onlyBusiness: Boolean = true,
    val ignoreGroups: Boolean = true,
    val replyDelayMs: Long = 1500L,
) {
    companion object {
        const val PREFS_NAME = "ns_responder_prefs"
        const val PKG_WHATSAPP_BUSINESS = "com.whatsapp.w4b"
        const val PKG_WHATSAPP_PERSONAL = "com.whatsapp"
        const val ATENDIMENTO_URL = "https://nsmusic.ia.br/admin/atendimento"

        fun load(context: Context): AppConfig {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            return AppConfig(
                webhookUrl = prefs.getString("webhook_url", "")?.trim() ?: "",
                enabled = prefs.getBoolean("enabled", false),
                onlyBusiness = prefs.getBoolean("only_business", true),
                ignoreGroups = prefs.getBoolean("ignore_groups", true),
                replyDelayMs = prefs.getLong("reply_delay_ms", 1500L),
            )
        }

        fun save(context: Context, config: AppConfig) {
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString("webhook_url", config.webhookUrl.trim())
                .putBoolean("enabled", config.enabled)
                .putBoolean("only_business", config.onlyBusiness)
                .putBoolean("ignore_groups", config.ignoreGroups)
                .putLong("reply_delay_ms", config.replyDelayMs)
                .apply()
        }
    }
}
