package br.ia.nsmusic.responder

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import java.util.concurrent.Executors

class MainActivity : AppCompatActivity() {

    private val bgColor = Color.parseColor("#0B1120")
    private val cardColor = Color.parseColor("#111C33")
    private val borderColor = Color.parseColor("#1E2A47")
    private val textPrimary = Color.parseColor("#F1F5F9")
    private val textMuted = Color.parseColor("#94A3B8")
    private val green = Color.parseColor("#22C55E")
    private val greenDark = Color.parseColor("#04130A")
    private val red = Color.parseColor("#EF4444")
    private val amber = Color.parseColor("#F59E0B")

    private val io = Executors.newSingleThreadExecutor()

    private lateinit var listenerStatusText: TextView
    private lateinit var batteryStatusText: TextView
    private lateinit var enabledSwitch: Switch
    private lateinit var onlyBusinessCheck: CheckBox
    private lateinit var ignoreGroupsCheck: CheckBox
    private lateinit var webhookInput: EditText
    private lateinit var delayInput: EditText
    private lateinit var mp3UrlInput: EditText
    private lateinit var mp3PhoneInput: EditText
    private lateinit var testResultText: TextView
    private lateinit var queueContainer: LinearLayout
    private lateinit var logsContainer: LinearLayout

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val config = AppConfig.load(this)

        val scroll = ScrollView(this).apply {
            setBackgroundColor(bgColor)
            isFillViewport = true
        }
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(20), dp(16), dp(36))
        }
        scroll.addView(root)

        // Cabeçalho
        root.addView(TextView(this).apply {
            text = "NS Responder"
            textSize = 24f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(textPrimary)
        })
        root.addView(TextView(this).apply {
            text = "Auto-resposta oficial por notificação + envio rápido de MP3"
            textSize = 13f
            setTextColor(textMuted)
            setPadding(0, dp(2), 0, dp(16))
        })

        // Card: Status & Permissões
        val statusCard = card()
        listenerStatusText = TextView(this).apply { textSize = 14f; typeface = Typeface.DEFAULT_BOLD }
        batteryStatusText = TextView(this).apply { textSize = 13f; setPadding(0, dp(4), 0, dp(10)) }
        enabledSwitch = Switch(this).apply {
            text = "Auto-resposta ligada"
            textSize = 15f
            setTextColor(textPrimary)
            isChecked = config.enabled
            setPadding(0, dp(4), 0, dp(10))
            setOnCheckedChangeListener { _, checked ->
                saveCurrentConfig(forceEnabled = checked)
                toast(if (checked) "Auto-resposta LIGADA" else "Auto-resposta PAUSADA")
            }
        }
        statusCard.addView(sectionTitle("Status do celular"))
        statusCard.addView(listenerStatusText)
        statusCard.addView(batteryStatusText)
        statusCard.addView(enabledSwitch)
        statusCard.addView(rowButtons(
            actionButton("Acesso às notificações", green, greenDark) {
                startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
            },
            actionButton("Bateria sem restrição", cardColor, textPrimary, bordered = true) {
                startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
            }
        ))
        root.addView(statusCard)
        root.addView(spacer(14))

        // Card: Webhook NS Music
        val configCard = card()
        configCard.addView(sectionTitle("Conexão com a NS Music"))
        webhookInput = inputField(
            hint = "https://nsmusic.ia.br/api/whatsapp/autoresponder/SEU_SEGREDO",
            value = config.webhookUrl,
            type = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
        )
        configCard.addView(label("URL do Webhook"))
        configCard.addView(webhookInput)

        delayInput = inputField(
            hint = "1500",
            value = config.replyDelayMs.toString(),
            type = InputType.TYPE_CLASS_NUMBER
        )
        configCard.addView(label("Atraso antes de responder (ms)"))
        configCard.addView(delayInput)

        onlyBusinessCheck = CheckBox(this).apply {
            text = "Responder apenas WhatsApp Business"
            setTextColor(textPrimary)
            isChecked = config.onlyBusiness
        }
        ignoreGroupsCheck = CheckBox(this).apply {
            text = "Ignorar grupos"
            setTextColor(textPrimary)
            isChecked = config.ignoreGroups
        }
        configCard.addView(onlyBusinessCheck)
        configCard.addView(ignoreGroupsCheck)

        testResultText = TextView(this).apply {
            textSize = 13f
            setTextColor(textMuted)
            setPadding(0, dp(8), 0, 0)
        }
        configCard.addView(rowButtons(
            actionButton("Salvar", green, greenDark) {
                saveCurrentConfig()
                toast("Configuração salva")
            },
            actionButton("Testar conexão", cardColor, textPrimary, bordered = true) {
                saveCurrentConfig()
                runWebhookTest()
            }
        ))
        configCard.addView(testResultText)
        root.addView(configCard)
        root.addView(spacer(14))

        // Card: Enviar MP3 (1 toque)
        val audioCard = card()
        audioCard.addView(sectionTitle("Enviar MP3 no WhatsApp (1 toque)"))
        audioCard.addView(TextView(this).apply {
            text = "Cole o link do áudio MP3 (ex.: do R2) e opcionalmente o telefone do cliente. O app baixa e abre pronto para enviar."
            textSize = 12.5f
            setTextColor(textMuted)
            setPadding(0, 0, 0, dp(8))
        })
        mp3UrlInput = inputField("https://...musica.mp3", "", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI)
        mp3PhoneInput = inputField("Telefone opcional (ex.: 5511999999999)", "", InputType.TYPE_CLASS_PHONE)
        audioCard.addView(label("Link do MP3"))
        audioCard.addView(mp3UrlInput)
        audioCard.addView(label("Telefone do cliente (opcional)"))
        audioCard.addView(mp3PhoneInput)
        audioCard.addView(rowButtons(
            actionButton("Baixar e enviar MP3", green, greenDark) {
                shareMp3FromInputs()
            },
            actionButton("Limpar cache", cardColor, textPrimary, bordered = true) {
                val removed = AudioShareHelper.clearAll(this)
                toast("$removed arquivo(s) removido(s)")
            }
        ))
        root.addView(audioCard)
        root.addView(spacer(14))

        // Card: Fila de músicas (clientes passados para você)
        val queueCard = card()
        val queueHeader = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        queueHeader.addView(sectionTitle("Fila de músicas pendentes").apply {
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            setPadding(0, 0, 0, 0)
        })
        queueHeader.addView(smallButton("Atualizar") { renderQueue() })
        queueHeader.addView(spacerH(6))
        queueHeader.addView(smallButton("Limpar") {
            ResponderStore.clearAudioQueue(this)
            renderQueue()
        })
        queueCard.addView(queueHeader)
        queueCard.addView(spacer(8))
        queueContainer = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        queueCard.addView(queueContainer)
        root.addView(queueCard)
        root.addView(spacer(14))

        // Card: Atividade recente
        val logsCard = card()
        val logsHeader = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        logsHeader.addView(sectionTitle("Atividade recente").apply {
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            setPadding(0, 0, 0, 0)
        })
        logsHeader.addView(smallButton("Atualizar") { renderLogs() })
        logsHeader.addView(spacerH(6))
        logsHeader.addView(smallButton("Limpar") {
            ResponderStore.clearLogs(this)
            renderLogs()
        })
        logsCard.addView(logsHeader)
        logsCard.addView(spacer(8))
        logsContainer = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        logsCard.addView(logsContainer)
        root.addView(logsCard)

        setContentView(scroll)
    }

    override fun onResume() {
        super.onResume()
        updatePermissionStatus()
        renderQueue()
        renderLogs()
    }

    override fun onDestroy() {
        io.shutdownNow()
        super.onDestroy()
    }

    private fun saveCurrentConfig(forceEnabled: Boolean? = null) {
        val delay = delayInput.text.toString().trim().toLongOrNull()?.coerceIn(0L, 15_000L) ?: 1500L
        val config = AppConfig(
            webhookUrl = webhookInput.text.toString().trim(),
            enabled = forceEnabled ?: enabledSwitch.isChecked,
            onlyBusiness = onlyBusinessCheck.isChecked,
            ignoreGroups = ignoreGroupsCheck.isChecked,
            replyDelayMs = delay,
        )
        AppConfig.save(this, config)
    }

    private fun runWebhookTest() {
        val url = webhookInput.text.toString().trim()
        if (url.isBlank()) {
            testResultText.text = "Cole a URL do webhook primeiro."
            testResultText.setTextColor(amber)
            return
        }
        testResultText.text = "Testando conexão..."
        testResultText.setTextColor(textMuted)
        io.execute {
            val res = WebhookClient.postMessage(
                webhookUrl = url,
                packageName = AppConfig.PKG_WHATSAPP_BUSINESS,
                sender = "5500000000000",
                message = "teste",
                isGroup = false,
                isTestMessage = true,
            )
            runOnUiThread {
                if (res.ok) {
                    val reply = res.replies.firstOrNull() ?: "OK (sem texto)"
                    testResultText.text = "OK: $reply"
                    testResultText.setTextColor(green)
                } else {
                    testResultText.text = "Falhou: ${res.error}"
                    testResultText.setTextColor(red)
                }
            }
        }
    }

    private fun shareMp3FromInputs() {
        val url = mp3UrlInput.text.toString().trim()
        val phone = mp3PhoneInput.text.toString().trim()
        if (url.isBlank()) {
            toast("Cole o link do MP3 primeiro.")
            return
        }
        toast("Baixando MP3...")
        val preferBusiness = onlyBusinessCheck.isChecked
        io.execute {
            try {
                val file = AudioShareHelper.downloadMp3(this, url, "nsmusic")
                runOnUiThread {
                    try {
                        AudioShareHelper.shareMp3ToWhatsApp(this, file, phone, preferBusiness)
                    } catch (e: Exception) {
                        toast("Erro ao abrir WhatsApp: ${e.message}")
                    }
                }
            } catch (e: Exception) {
                runOnUiThread { toast("Erro: ${e.message}") }
            }
        }
    }

    private fun updatePermissionStatus() {
        val granted = isNotificationListenerEnabled()
        listenerStatusText.text = if (granted) {
            "Acesso às notificações: ATIVO"
        } else {
            "Acesso às notificações: PENDENTE (toque abaixo para ativar)"
        }
        listenerStatusText.setTextColor(if (granted) green else red)

        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
        val ignoring = pm?.isIgnoringBatteryOptimizations(packageName) == true
        batteryStatusText.text = if (ignoring) {
            "Bateria: sem restrição (ótimo)"
        } else {
            "Bateria: otimizada (recomendado liberar para não pausar em segundo plano)"
        }
        batteryStatusText.setTextColor(if (ignoring) green else amber)
    }

    private fun isNotificationListenerEnabled(): Boolean {
        val flat = Settings.Secure.getString(contentResolver, "enabled_notification_listeners") ?: return false
        return flat.split(":").any { it.contains(packageName) }
    }

    private fun renderQueue() {
        queueContainer.removeAllViews()
        val items = ResponderStore.getAudioQueue(this)
        if (items.isEmpty()) {
            queueContainer.addView(TextView(this).apply {
                text = "Nenhum cliente aguardando MP3 agora."
                textSize = 13f
                setTextColor(textMuted)
                setPadding(0, dp(4), 0, dp(4))
            })
            return
        }
        for (item in items) {
            val box = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                background = roundedBox(bgColor, borderColor, 12)
                setPadding(dp(12), dp(10), dp(12), dp(10))
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = dp(8) }
            }
            val title = buildString {
                append(item.sender)
                if (item.orderCode.isNotEmpty()) append(" · ${item.orderCode}")
                append(" (${item.time})")
            }
            box.addView(TextView(this).apply {
                text = title
                textSize = 13.5f
                typeface = Typeface.DEFAULT_BOLD
                setTextColor(textPrimary)
            })
            box.addView(TextView(this).apply {
                text = item.note
                textSize = 12f
                setTextColor(textMuted)
                setPadding(0, dp(3), 0, dp(8))
            })
            box.addView(rowButtons(
                actionButton("Abrir atendimento", green, greenDark) {
                    val toCopy = item.orderCode.ifEmpty { item.phoneDigits.ifEmpty { item.sender } }
                    copyToClipboard("Pedido", toCopy)
                    toast("Copiado: $toCopy")
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(AppConfig.ATENDIMENTO_URL)))
                },
                actionButton("Feito", cardColor, textPrimary, bordered = true) {
                    ResponderStore.markAudioDone(this, item.id)
                    renderQueue()
                }
            ))
            queueContainer.addView(box)
        }
    }

    private fun renderLogs() {
        logsContainer.removeAllViews()
        val logs = ResponderStore.getLogs(this)
        if (logs.isEmpty()) {
            logsContainer.addView(TextView(this).apply {
                text = "Nenhuma resposta registrada ainda."
                textSize = 13f
                setTextColor(textMuted)
                setPadding(0, dp(4), 0, dp(4))
            })
            return
        }
        for (entry in logs.take(25)) {
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                background = roundedBox(bgColor, borderColor, 10)
                setPadding(dp(10), dp(8), dp(10), dp(8))
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = dp(6) }
            }
            row.addView(TextView(this).apply {
                text = "${entry.time} · ${entry.sender}"
                textSize = 12f
                typeface = Typeface.DEFAULT_BOLD
                setTextColor(if (entry.ok) green else red)
            })
            row.addView(TextView(this).apply {
                text = "Cliente: ${entry.incoming}"
                textSize = 12f
                setTextColor(textPrimary)
            })
            row.addView(TextView(this).apply {
                text = "Resposta: ${entry.reply}"
                textSize = 12f
                setTextColor(textMuted)
            })
            logsContainer.addView(row)
        }
    }

    private fun copyToClipboard(label: String, value: String) {
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
        cm.setPrimaryClip(ClipData.newPlainText(label, value))
    }

    private fun toast(msg: String) {
        Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()
    }

    private fun card(): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        background = roundedBox(cardColor, borderColor, 16)
        setPadding(dp(14), dp(14), dp(14), dp(14))
    }

    private fun sectionTitle(title: String): TextView = TextView(this).apply {
        text = title
        textSize = 15f
        typeface = Typeface.DEFAULT_BOLD
        setTextColor(textPrimary)
        setPadding(0, 0, 0, dp(8))
    }

    private fun label(text: String): TextView = TextView(this).apply {
        this.text = text
        textSize = 12f
        setTextColor(textMuted)
        setPadding(0, dp(8), 0, dp(4))
    }

    private fun inputField(hint: String, value: String, type: Int): EditText = EditText(this).apply {
        this.hint = hint
        setHintTextColor(Color.parseColor("#64748B"))
        setText(value)
        setTextColor(textPrimary)
        textSize = 14f
        inputType = type
        background = roundedBox(bgColor, borderColor, 10)
        setPadding(dp(12), dp(10), dp(12), dp(10))
    }

    private fun actionButton(
        text: String,
        bg: Int,
        fg: Int,
        bordered: Boolean = false,
        onClick: () -> Unit
    ): Button = Button(this).apply {
        this.text = text
        isAllCaps = false
        textSize = 13f
        typeface = Typeface.DEFAULT_BOLD
        setTextColor(fg)
        background = roundedBox(bg, if (bordered) borderColor else bg, 10)
        setPadding(dp(10), dp(10), dp(10), dp(10))
        minHeight = dp(44)
        setOnClickListener { onClick() }
    }

    private fun smallButton(text: String, onClick: () -> Unit): Button = Button(this).apply {
        this.text = text
        isAllCaps = false
        textSize = 11.5f
        setTextColor(textPrimary)
        background = roundedBox(bgColor, borderColor, 8)
        setPadding(dp(10), dp(6), dp(10), dp(6))
        minHeight = dp(34)
        minWidth = dp(52)
        setOnClickListener { onClick() }
    }

    private fun rowButtons(left: View, right: View): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        setPadding(0, dp(10), 0, 0)
        addView(left, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { rightMargin = dp(6) })
        addView(right, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { leftMargin = dp(6) })
    }

    private fun spacer(dpHeight: Int): View = View(this).apply {
        layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(dpHeight))
    }

    private fun spacerH(dpWidth: Int): View = View(this).apply {
        layoutParams = LinearLayout.LayoutParams(dp(dpWidth), 1)
    }

    private fun roundedBox(fill: Int, stroke: Int, radiusDp: Int): GradientDrawable = GradientDrawable().apply {
        setColor(fill)
        setStroke(dp(1), stroke)
        cornerRadius = dp(radiusDp).toFloat()
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
}
