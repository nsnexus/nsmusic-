package br.ia.nsmusic.responder

import android.Manifest
import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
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
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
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
    private lateinit var muteInput: EditText
    private lateinit var testResultText: TextView
    private lateinit var queueContainer: LinearLayout
    private lateinit var waitingTitleText: TextView
    private lateinit var waitingContainer: LinearLayout
    private lateinit var clearQueueBtn: Button
    private lateinit var tabButtons: Map<Tab, Button>
    private var chosenTab: Tab? = null // null = abre na primeira aba que tem alguém
    private lateinit var mutedTitleText: TextView
    private lateinit var mutedToggleBtn: Button
    private lateinit var mutedBodyLayout: LinearLayout
    private lateinit var mutedContainer: LinearLayout
    private lateinit var logsContainer: LinearLayout
    private var mutedExpanded = false

    /** Abas do atendimento (v1.12): pagamento parado primeiro, o resto depois, arquivos para mandar à parte. */
    private enum class Tab { URGENT, NORMAL, FILES }
    private val expandedThreads = mutableSetOf<String>()

    private val queueReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            updatePermissionStatus()
            renderWaiting()
            renderQueue()
            renderLogs()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        requestNotificationPermissionIfNeeded()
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
            text = "NS Responder v${packageManager.getPackageInfo(packageName, 0).versionName}"
            textSize = 24f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(textPrimary)
        })
        root.addView(TextView(this).apply {
            text = "Urgentes, normais e arquivos para enviar"
            textSize = 13f
            setTextColor(textMuted)
            setPadding(0, dp(2), 0, dp(16))
        })

        // Card: clientes que a atendente passou para o dono (v1.6)
        val waitingCard = card()
        val waitingHeader = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        waitingTitleText = sectionTitle("Atendimentos (0)").apply {
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            setPadding(0, 0, 0, 0)
        }
        waitingHeader.addView(waitingTitleText)
        clearQueueBtn = smallButton("Limpar") {
            ResponderStore.clearAudioQueue(this)
            renderQueue()
        }
        waitingHeader.addView(clearQueueBtn)
        waitingHeader.addView(spacerH(6))
        waitingHeader.addView(smallButton("Atualizar") {
            renderWaiting()
            renderQueue()
        })
        waitingCard.addView(waitingHeader)
        waitingCard.addView(spacer(10))
        val tabsRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        tabButtons = Tab.entries.associateWith { tab ->
            smallButton("") {
                chosenTab = tab
                renderWaiting()
                renderQueue()
            }.apply {
                textSize = 13f
                typeface = Typeface.DEFAULT_BOLD
                minHeight = dp(44)
                setPadding(dp(4), dp(8), dp(4), dp(8))
            }
        }
        tabButtons.values.forEachIndexed { idx, btn ->
            tabsRow.addView(btn, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                if (idx > 0) leftMargin = dp(6)
            })
        }
        waitingCard.addView(tabsRow)
        waitingCard.addView(spacer(10))
        waitingContainer = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        waitingCard.addView(waitingContainer)
        queueContainer = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        waitingCard.addView(queueContainer)
        root.addView(waitingCard)
        root.addView(spacer(14))

        // Card: Conversas (1 cartão por número/contato — toque para abrir histórico)
        val logsCard = card()
        val logsHeader = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        logsHeader.addView(sectionTitle("Conversas").apply {
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            setPadding(0, 0, 0, 0)
        })
        logsHeader.addView(smallButton("Atualizar") { renderLogs() })
        logsHeader.addView(spacerH(6))
        logsHeader.addView(smallButton("Limpar") {
            expandedThreads.clear()
            ResponderStore.clearLogs(this)
            renderLogs()
        })
        logsCard.addView(logsHeader)
        logsCard.addView(spacer(8))
        logsContainer = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        logsCard.addView(logsContainer)
        root.addView(logsCard)
        root.addView(spacer(14))

        // Card: Contatos silenciados (recolhido por padrão para não ocupar espaço)
        val mutedCard = card()
        val mutedHeader = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        mutedTitleText = sectionTitle("Silenciados (0)").apply {
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            setPadding(0, 0, 0, 0)
        }
        mutedToggleBtn = smallButton("Gerenciar") {
            mutedExpanded = !mutedExpanded
            mutedBodyLayout.visibility = if (mutedExpanded) View.VISIBLE else View.GONE
            mutedToggleBtn.text = if (mutedExpanded) "Ocultar" else "Gerenciar"
        }
        mutedHeader.addView(mutedTitleText)
        mutedHeader.addView(mutedToggleBtn)
        mutedCard.addView(mutedHeader)

        mutedBodyLayout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            setPadding(0, dp(10), 0, 0)
        }
        muteInput = inputField(
            hint = "Número ou nome do contato",
            value = "",
            type = InputType.TYPE_CLASS_TEXT
        )
        mutedBodyLayout.addView(muteInput)
        mutedBodyLayout.addView(rowButtons(
            actionButton("Silenciar 24h", amber, greenDark) {
                addMutedFromInput(24)
            },
            actionButton("Silenciar sempre", red, textPrimary) {
                addMutedFromInput(0)
            }
        ))
        mutedBodyLayout.addView(spacer(10))
        mutedContainer = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        mutedBodyLayout.addView(mutedContainer)
        mutedCard.addView(mutedBodyLayout)
        root.addView(mutedCard)
        root.addView(spacer(14))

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

        // Card: Enviar MP3 manual (1 toque)
        val audioCard = card()
        audioCard.addView(sectionTitle("Enviar MP3 por link (manual)"))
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

        // (card Conversas foi movido para cima na v1.4)

        setContentView(scroll)
        handleAutoShareIntent(intent)
        handleOpenChatIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleAutoShareIntent(intent)
        handleOpenChatIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        updatePermissionStatus()
        if (isNotificationListenerEnabled() && !WhatsAppNotificationListener.connected) {
            WhatsAppNotificationListener.reconnect(this)
            listenerStatusText.postDelayed({ if (!isDestroyed) updatePermissionStatus() }, 4_000L)
        }
        renderWaiting()
        renderQueue()
        renderMuted()
        renderLogs()
        ContextCompat.registerReceiver(
            this,
            queueReceiver,
            IntentFilter(ResponderStore.ACTION_QUEUE_UPDATED),
            ContextCompat.RECEIVER_NOT_EXPORTED
        )
    }

    override fun onPause() {
        try {
            unregisterReceiver(queueReceiver)
        } catch (_: Exception) {
            // não registrado
        }
        super.onPause()
    }

    override fun onDestroy() {
        io.shutdownNow()
        super.onDestroy()
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                ActivityCompat.requestPermissions(
                    this,
                    arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                    1001
                )
            }
        }
    }

    private fun handleAutoShareIntent(intent: Intent?) {
        intent?.getStringExtra(WhatsAppNotificationListener.EXTRA_AUTO_SHARE_VIDEO_ID)?.let { videoId ->
            intent.removeExtra(WhatsAppNotificationListener.EXTRA_AUTO_SHARE_VIDEO_ID)
            ResponderStore.getAudioQueueItem(this, videoId)?.let { shareQueueVideos(it) }
            return
        }
        val shareId = intent?.getStringExtra(WhatsAppNotificationListener.EXTRA_AUTO_SHARE_ID) ?: return
        intent.removeExtra(WhatsAppNotificationListener.EXTRA_AUTO_SHARE_ID)
        val item = ResponderStore.getAudioQueueItem(this, shareId) ?: return
        if (item.localPaths.isNotEmpty()) {
            shareQueueItem(item)
        }
    }

    private fun handleOpenChatIntent(intent: Intent?) {
        val id = intent?.getStringExtra(WhatsAppNotificationListener.EXTRA_OPEN_CHAT_ID) ?: return
        intent.removeExtra(WhatsAppNotificationListener.EXTRA_OPEN_CHAT_ID)
        val client = ResponderStore.getWaiting(this).firstOrNull { it.id == id } ?: return
        openWhatsAppChat(client.sender, client.phoneDigits)
    }

    private fun waitingFor(sinceMs: Long): String {
        val min = ((System.currentTimeMillis() - sinceMs) / 60_000L).coerceAtLeast(0L)
        return when {
            min < 1L -> "agora"
            min < 60L -> "há $min min"
            min < 1_440L -> "há ${min / 60} h ${min % 60} min"
            else -> "há ${min / 1_440} dia(s)"
        }
    }

    /** Números das abas e qual delas está aberta. */
    private fun renderTabs(): Tab {
        val waiting = ResponderStore.getWaiting(this)
        val counts = mapOf(
            Tab.URGENT to waiting.count { it.urgent },
            Tab.NORMAL to waiting.count { !it.urgent },
            Tab.FILES to ResponderStore.getAudioQueue(this).size,
        )
        val current = chosenTab ?: Tab.entries.firstOrNull { (counts[it] ?: 0) > 0 } ?: Tab.URGENT
        val total = counts.values.sum()
        waitingTitleText.text = "Atendimentos ($total)"
        for ((tab, btn) in tabButtons) {
            val n = counts[tab] ?: 0
            val color = when (tab) {
                Tab.URGENT -> red
                Tab.NORMAL -> amber
                Tab.FILES -> green
            }
            val name = when (tab) {
                Tab.URGENT -> "Urgente"
                Tab.NORMAL -> "Normal"
                Tab.FILES -> "Enviar"
            }
            val open = tab == current
            btn.text = "$name ($n)"
            btn.isSelected = open
            btn.setTextColor(if (open) (if (tab == Tab.URGENT) textPrimary else greenDark) else if (n > 0) color else textMuted)
            btn.background = roundedBox(if (open) color else bgColor, if (n > 0 || open) color else borderColor, 10)
        }
        waitingContainer.visibility = if (current == Tab.FILES) View.GONE else View.VISIBLE
        queueContainer.visibility = if (current == Tab.FILES) View.VISIBLE else View.GONE
        clearQueueBtn.visibility = if (current == Tab.FILES && (counts[Tab.FILES] ?: 0) > 0) View.VISIBLE else View.GONE
        return current
    }

    private fun renderWaiting() {
        WaitingBadge.update(this)
        val urgentTab = renderTabs() == Tab.URGENT
        val items = ResponderStore.getWaiting(this).filter { it.urgent == urgentTab }
        waitingContainer.removeAllViews()
        if (items.isEmpty()) {
            waitingContainer.addView(TextView(this).apply {
                text = if (urgentTab) "Nenhum problema de pagamento esperando." else "Ninguém esperando por você aqui."
                textSize = 13f
                setTextColor(textMuted)
                setPadding(0, dp(4), 0, dp(4))
            })
            return
        }
        for (item in items) {
            val box = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                background = roundedBox(bgColor, if (item.urgent) red else amber, 12)
                setPadding(dp(12), dp(10), dp(12), dp(10))
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = dp(8) }
            }
            box.addView(TextView(this).apply {
                text = "${item.customerName.ifBlank { item.sender }} · ${waitingFor(item.sinceMs)}"
                textSize = 14.5f
                typeface = Typeface.DEFAULT_BOLD
                setTextColor(textPrimary)
            })
            box.addView(TextView(this).apply {
                text = item.reason
                textSize = 13f
                setTextColor(amber)
                setPadding(0, dp(3), 0, dp(3))
            })
            val details = buildList {
                if (item.customerName.isNotBlank()) add(item.sender)
                if (item.honoreeName.isNotBlank()) add("música para ${item.honoreeName}")
                if (item.orderCode.isNotBlank()) add(item.orderCode)
            }.joinToString(" · ")
            if (details.isNotEmpty()) {
                box.addView(TextView(this).apply {
                    text = details
                    textSize = 12f
                    setTextColor(textMuted)
                })
            }
            box.addView(TextView(this).apply {
                val more = if (item.newMessages > 0) " (+${item.newMessages} depois)" else ""
                text = "“${item.lastMessage}”$more"
                textSize = 12.5f
                setTextColor(textPrimary)
                setPadding(0, dp(3), 0, 0)
            })
            box.addView(rowButtons(
                actionButton("Abrir conversa", green, greenDark) {
                    openWhatsAppChat(item.sender, item.phoneDigits)
                },
                actionButton("Resolvido", cardColor, textPrimary, bordered = true) {
                    resolveWaiting(item)
                }
            ))
            if (item.orderCode.isNotBlank()) {
                box.addView(spacer(6))
                box.addView(LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    addView(smallButton("Abrir pedido no painel") {
                        copyToClipboard("Pedido", item.orderCode)
                        toast("Copiado: ${item.orderCode}")
                        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(AppConfig.ATENDIMENTO_URL)))
                    })
                })
            }
            waitingContainer.addView(box)
        }
    }

    /** Resolvido: a atendente volta a responder este cliente e o cartão sai da lista. */
    private fun resolveWaiting(item: WaitingClient) {
        toast("Devolvendo para a atendente...")
        val url = AppConfig.load(this).webhookUrl
        io.execute {
            val ok = WebhookClient.returnToBot(url, item.sender, delivered = false).ok
            if (ok) removeWaitingCard(item.id)
            runOnUiThread {
                renderWaiting()
                toast(if (ok) "Pronto! A atendente voltou a responder." else "Sem conexão agora. Toque em Resolvido de novo.")
            }
        }
    }

    private fun removeWaitingCard(id: String) {
        ResponderStore.removeWaiting(this, id)
        (getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager)
            ?.cancel(WhatsAppNotificationListener.waitingNotificationId(id))
    }

    /**
     * Feito: os arquivos foram mandados. A atendente anota (para não mandar de novo) e volta a
     * responder. Antes, se o cliente escrevia enquanto esperava, a conversa ficava travada.
     */
    private fun finishDelivery(item: AudioQueueItem) {
        toast("Avisando a atendente...")
        val url = AppConfig.load(this).webhookUrl
        io.execute {
            val result = WebhookClient.returnToBot(url, item.sender, delivered = true, orderCode = item.orderCode)
            val waitingId = ResponderStore.waitingId(item.sender)
            val waiting = ResponderStore.getWaiting(this).firstOrNull { it.id == waitingId }
            if (result.ok) {
                ResponderStore.markAudioDone(this, item.id)
                if (!result.stillOpen) removeWaitingCard(waitingId)
            }
            runOnUiThread {
                renderWaiting()
                renderQueue()
                val message = when {
                    !result.ok -> "Sem conexão agora. Toque em Feito de novo."
                    result.stillOpen -> "Entrega anotada. Ele ainda espera você por outro assunto."
                    waiting != null -> "Conversa liberada. Enquanto esperava, ele escreveu: “${waiting.lastMessage.take(90)}”"
                    else -> "Pronto! A atendente voltou a responder."
                }
                Toast.makeText(this, message, Toast.LENGTH_LONG).show()
            }
        }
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

    private fun shareQueueItem(item: AudioQueueItem) {
        val preferBusiness = onlyBusinessCheck.isChecked
        val existingFiles = item.localPaths.map { File(it) }.filter { it.exists() && it.length() > 0L }
        if (existingFiles.isNotEmpty()) {
            try {
                AudioShareHelper.shareMultipleMp3ToWhatsApp(this, existingFiles, item.phoneDigits, preferBusiness, item.sender)
            } catch (e: Exception) {
                toast("Erro ao abrir WhatsApp: ${e.message}")
            }
            return
        }
        if (item.trackUrls.isEmpty()) {
            toast("Sem link de MP3 salvo — abra o atendimento.")
            return
        }
        toast("Baixando novamente...")
        io.execute {
            try {
                val downloaded = item.trackUrls.mapIndexed { idx, url ->
                    AudioShareHelper.downloadMp3(this, url, "${item.orderCode.ifBlank { "nsmusic" }}_v${idx + 1}")
                }
                ResponderStore.updateAudioQueueItem(this, item.id, "pronto", downloaded.map { it.absolutePath })
                runOnUiThread {
                    renderQueue()
                    try {
                        AudioShareHelper.shareMultipleMp3ToWhatsApp(this, downloaded, item.phoneDigits, preferBusiness, item.sender)
                    } catch (e: Exception) {
                        toast("Erro ao abrir WhatsApp: ${e.message}")
                    }
                }
            } catch (e: Exception) {
                runOnUiThread { toast("Falha ao baixar: ${e.message}") }
            }
        }
    }

    private fun shareQueueVideos(item: AudioQueueItem) {
        val preferBusiness = onlyBusinessCheck.isChecked
        val send = { files: List<File> ->
            try {
                AudioShareHelper.shareMultipleMp3ToWhatsApp(
                    this, files, item.phoneDigits, preferBusiness, item.sender, mimeType = "video/mp4"
                )
            } catch (e: Exception) {
                toast("Erro ao abrir WhatsApp: ${e.message}")
            }
        }
        val existing = item.videoPaths.map { File(it) }.filter { it.exists() && it.length() > 0L }
        if (existing.isNotEmpty() && existing.size == item.videoUrls.size) {
            send(existing)
            return
        }
        toast("Baixando ${item.videoUrls.size} vídeo(s)...")
        ResponderStore.updateQueueVideos(this, item.id, "baixando")
        renderQueue()
        io.execute {
            try {
                val files = item.videoUrls.mapIndexed { idx, url ->
                    AudioShareHelper.downloadVideo(this, url, "Video_${idx + 1}_${item.honoreeName}")
                }
                ResponderStore.updateQueueVideos(this, item.id, "pronto", files.map { it.absolutePath })
                runOnUiThread {
                    renderQueue()
                    send(files)
                }
            } catch (e: Exception) {
                ResponderStore.updateQueueVideos(this, item.id, "erro")
                runOnUiThread {
                    renderQueue()
                    toast("Falha ao baixar o vídeo: ${e.message}")
                }
            }
        }
    }

    private fun updatePermissionStatus() {
        val granted = isNotificationListenerEnabled()
        val connected = WhatsAppNotificationListener.connected
        val noUrl = AppConfig.load(this).webhookUrl.isBlank()
        val lastSeen = WhatsAppNotificationListener.lastSeenAt(this)
        listenerStatusText.text = buildString {
            append(
                when {
                    !granted -> "Acesso às notificações: PENDENTE (toque abaixo para ativar)"
                    !connected -> "Leitor de mensagens: DESLIGADO pelo Android. Toque abaixo, desligue e ligue o NS Responder."
                    noUrl -> "Falta a URL do Webhook: ninguém está sendo respondido."
                    else -> "Leitor de mensagens: LIGADO"
                }
            )
            if (lastSeen > 0L) {
                append("\nÚltimo aviso do WhatsApp: ")
                append(SimpleDateFormat("dd/MM HH:mm", Locale("pt", "BR")).format(Date(lastSeen)))
            }
        }
        listenerStatusText.setTextColor(if (granted && connected && !noUrl) green else red)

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
        renderTabs()
        queueContainer.removeAllViews()
        val items = ResponderStore.getAudioQueue(this)
        if (items.isEmpty()) {
            queueContainer.addView(TextView(this).apply {
                text = "Nenhum arquivo para enviar agora."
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
                append(item.honoreeName.ifBlank { item.sender })
                if (item.orderCode.isNotEmpty()) append(" · ${item.orderCode}")
                append(" (${item.time})")
            }
            box.addView(TextView(this).apply {
                text = title
                textSize = 14f
                typeface = Typeface.DEFAULT_BOLD
                setTextColor(textPrimary)
            })

            val onlyVideo = item.trackUrls.isEmpty() && item.localPaths.isEmpty() && item.videoUrls.isNotEmpty()
            val statusLabel = if (onlyVideo) "Pediu o vídeo." else when (item.status) {
                "baixando" -> "Baixando ${item.trackUrls.size} faixa(s) automaticamente..."
                "pronto" -> "${item.localPaths.size} faixa(s) pronta(s) no celular!"
                "erro" -> item.note.ifBlank { "Erro ao baixar MP3." }
                else -> item.note
            }
            val statusColor = if (onlyVideo) textMuted else when (item.status) {
                "pronto" -> green
                "baixando" -> amber
                "erro" -> red
                else -> textMuted
            }
            box.addView(TextView(this).apply {
                text = statusLabel
                textSize = 12.5f
                setTextColor(statusColor)
                setPadding(0, dp(3), 0, dp(8))
            })

            if (item.trackUrls.isNotEmpty() || item.localPaths.isNotEmpty()) {
                val btnText = when (item.status) {
                    "pronto" -> "Enviar ${maxOf(item.localPaths.size, item.trackUrls.size)} MP3(s) no WhatsApp"
                    "baixando" -> "Baixando..."
                    else -> "Baixar e enviar MP3(s)"
                }
                val sendBtn = actionButton(btnText, green, greenDark) {
                    shareQueueItem(item)
                }.apply {
                    isEnabled = item.status != "baixando"
                    alpha = if (isEnabled) 1f else 0.65f
                }
                box.addView(sendBtn, LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ))
            }

            if (item.videoUrls.isNotEmpty()) {
                val n = item.videoUrls.size
                val label = when (item.videoStatus) {
                    "pronto" -> "Enviar $n vídeo(s) no WhatsApp"
                    // Tocável mesmo baixando: se o Android matou o app no meio, é por aqui que recomeça.
                    "baixando" -> "Baixando $n vídeo(s)..."
                    else -> "Baixar e enviar $n vídeo(s)"
                }
                box.addView(spacer(6))
                box.addView(actionButton(label, green, greenDark) {
                    shareQueueVideos(item)
                }.apply { alpha = if (item.videoStatus == "baixando") 0.65f else 1f }, LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ))
            }

            box.addView(rowButtons(
                actionButton("Abrir atendimento", cardColor, textPrimary, bordered = true) {
                    val toCopy = item.orderCode.ifEmpty { item.phoneDigits.ifEmpty { item.sender } }
                    copyToClipboard("Pedido", toCopy)
                    toast("Copiado: $toCopy")
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(AppConfig.ATENDIMENTO_URL)))
                },
                actionButton("Feito", cardColor, textPrimary, bordered = true) {
                    finishDelivery(item)
                }
            ))
            box.addView(spacer(6))
            box.addView(LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                addView(smallButton("Abrir chat") {
                    openWhatsAppChat(item.sender, item.phoneDigits)
                })
                addView(spacerH(6))
                addView(smallButton("Silenciar (24h)") {
                    quickMute(item.phoneDigits.ifBlank { item.sender }, 24)
                })
            })
            queueContainer.addView(box)
        }
    }

    private fun addMutedFromInput(durationHours: Int) {
        val raw = muteInput.text.toString().trim()
        if (raw.isEmpty()) {
            toast("Digite o número ou nome do contato.")
            return
        }
        ResponderStore.addMutedContact(this, raw, durationHours)
        muteInput.setText("")
        renderMuted()
        renderLogs()
        toast(if (durationHours > 0) "Bot pausado por ${durationHours}h para $raw" else "Bot silenciado para $raw")
    }

    private fun quickMute(raw: String, durationHours: Int) {
        if (ResponderStore.addMutedContact(this, raw, durationHours)) {
            renderMuted()
            renderLogs()
            toast(if (durationHours > 0) "Silenciado por ${durationHours}h: $raw" else "Silenciado: $raw")
        }
    }

    private fun renderMuted() {
        val items = ResponderStore.getMutedContacts(this)
        mutedTitleText.text = "Silenciados (${items.size})"
        mutedContainer.removeAllViews()
        if (items.isEmpty()) {
            mutedContainer.addView(TextView(this).apply {
                text = "Nenhum contato silenciado."
                textSize = 13f
                setTextColor(textMuted)
                setPadding(0, dp(2), 0, dp(2))
            })
            return
        }
        val fmt = SimpleDateFormat("dd/MM HH:mm", Locale("pt", "BR"))
        for (item in items) {
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                background = roundedBox(bgColor, borderColor, 10)
                setPadding(dp(10), dp(8), dp(10), dp(8))
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = dp(6) }
            }
            val info = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            }
            info.addView(TextView(this).apply {
                text = item.label
                textSize = 13f
                typeface = Typeface.DEFAULT_BOLD
                setTextColor(textPrimary)
            })
            info.addView(TextView(this).apply {
                text = if (item.expiresAtMs > 0L) "Até ${fmt.format(Date(item.expiresAtMs))}" else "Permanente"
                textSize = 11.5f
                setTextColor(if (item.expiresAtMs > 0L) amber else red)
            })
            row.addView(info)
            row.addView(spacerH(8))
            row.addView(smallButton("Reativar") {
                ResponderStore.removeMutedContact(this, item.id)
                renderMuted()
                renderLogs()
                toast("Bot reativado para ${item.label}")
            })
            mutedContainer.addView(row)
        }
    }

    private fun openWhatsAppChat(sender: String, phoneDigits: String = "") {
        val preferBusiness = onlyBusinessCheck.isChecked
        val digits = phoneDigits.filter { it.isDigit() }.ifBlank { ResponderStore.extractPhoneDigits(sender) }
        val targetPkg = pickInstalledWhatsApp(preferBusiness)

        if (digits.length in 10..15) {
            val brDigits = if (digits.length in 10..11) "55$digits" else digits
            val uri = Uri.parse("https://api.whatsapp.com/send?phone=$brDigits")
            val intent = Intent(Intent.ACTION_VIEW, uri).apply {
                if (targetPkg != null) setPackage(targetPkg)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            try {
                startActivity(intent)
                return
            } catch (_: Exception) {
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    return
                } catch (_: Exception) {
                    // segue para fallback abaixo
                }
            }
        }

        val chatIntent = WhatsAppNotificationListener.getChatIntent(sender)
        if (chatIntent != null) {
            try {
                chatIntent.send()
                return
            } catch (_: Exception) {
                // PendingIntent expirado
            }
        }

        copyToClipboard("Contato", sender)
        toast("Copiado: $sender — cole na busca do WhatsApp")
        if (targetPkg != null) {
            packageManager.getLaunchIntentForPackage(targetPkg)?.let {
                it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                startActivity(it)
            }
        }
    }

    private fun pickInstalledWhatsApp(preferBusiness: Boolean): String? {
        val order = if (preferBusiness) {
            listOf(AppConfig.PKG_WHATSAPP_BUSINESS, AppConfig.PKG_WHATSAPP_PERSONAL)
        } else {
            listOf(AppConfig.PKG_WHATSAPP_PERSONAL, AppConfig.PKG_WHATSAPP_BUSINESS)
        }
        for (pkg in order) {
            try {
                packageManager.getPackageInfo(pkg, PackageManager.GET_ACTIVITIES)
                return pkg
            } catch (_: Exception) {
                // não instalado
            }
        }
        return null
    }

    private fun renderLogs() {
        logsContainer.removeAllViews()
        val threads = ResponderStore.getConversations(this)
        if (threads.isEmpty()) {
            logsContainer.addView(TextView(this).apply {
                text = "Nenhuma conversa registrada ainda."
                textSize = 13f
                setTextColor(textMuted)
                setPadding(0, dp(4), 0, dp(4))
            })
            return
        }
        val mutedList = ResponderStore.getMutedContacts(this)
        for (thread in threads) {
            val isMuted = ResponderStore.isSenderMuted(this, thread.phoneDigits.ifBlank { thread.sender })
            val expanded = expandedThreads.contains(thread.key)

            val cardBox = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                background = roundedBox(bgColor, if (expanded) green else borderColor, 12)
                setPadding(dp(12), dp(10), dp(12), dp(10))
                isClickable = true
                isFocusable = true
                setOnClickListener {
                    if (expanded) expandedThreads.remove(thread.key) else expandedThreads.add(thread.key)
                    renderLogs()
                }
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = dp(8) }
            }

            // Linha principal (1 cartão por contato)
            val topRow = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            val titleText = buildString {
                append(thread.sender)
                if (isMuted) append(" · SILENCIADO")
            }
            topRow.addView(TextView(this).apply {
                text = titleText
                textSize = 13.5f
                typeface = Typeface.DEFAULT_BOLD
                setTextColor(if (isMuted) amber else if (thread.lastOk) green else red)
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            })
            topRow.addView(TextView(this).apply {
                text = "${thread.lastTime} · ${thread.messages.size} ${if (expanded) "▲" else "▼"}"
                textSize = 11.5f
                setTextColor(textMuted)
            })
            cardBox.addView(topRow)

            if (!expanded) {
                cardBox.addView(TextView(this).apply {
                    text = thread.lastIncoming
                    textSize = 12.5f
                    maxLines = 1
                    setTextColor(textPrimary)
                    setPadding(0, dp(3), 0, 0)
                })
                cardBox.addView(TextView(this).apply {
                    text = thread.lastReply
                    textSize = 12f
                    maxLines = 1
                    setTextColor(textMuted)
                    setPadding(0, dp(1), 0, 0)
                })
            } else {
                // Histórico completo da conversa (ordem cronológica)
                val historyBox = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    setPadding(0, dp(8), 0, dp(6))
                }
                for (msg in thread.messages) {
                    historyBox.addView(TextView(this).apply {
                        text = "${msg.time} · Cliente: ${msg.incoming}"
                        textSize = 12f
                        setTextColor(textPrimary)
                        setPadding(0, dp(3), 0, dp(1))
                    })
                    historyBox.addView(TextView(this).apply {
                        text = "Bot: ${msg.reply}"
                        textSize = 12f
                        setTextColor(if (msg.ok) textMuted else red)
                        setPadding(dp(8), 0, 0, dp(4))
                    })
                }
                cardBox.addView(historyBox)

                // Ações só quando a conversa está aberta (tela limpa!)
                val actions = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    setPadding(0, dp(4), 0, 0)
                }
                actions.addView(smallButton("Abrir chat") {
                    openWhatsAppChat(thread.sender, thread.phoneDigits)
                })
                actions.addView(spacerH(6))
                if (isMuted) {
                    val matchId = mutedList.firstOrNull { m ->
                        val tail = thread.phoneDigits.filter { it.isDigit() }.takeLast(8)
                        (tail.length == 8 && m.digits == tail) || m.lowerName == thread.sender.trim().lowercase(Locale.ROOT)
                    }?.id
                    actions.addView(smallButton("Reativar bot") {
                        if (matchId != null) {
                            ResponderStore.removeMutedContact(this, matchId)
                            renderMuted()
                            renderLogs()
                            toast("Bot reativado para ${thread.sender}")
                        }
                    })
                } else {
                    actions.addView(smallButton("Silenciar 24h") {
                        quickMute(thread.phoneDigits.ifBlank { thread.sender }, 24)
                    })
                    actions.addView(spacerH(6))
                    actions.addView(smallButton("Sempre") {
                        quickMute(thread.phoneDigits.ifBlank { thread.sender }, 0)
                    })
                }
                cardBox.addView(actions)
            }
            logsContainer.addView(cardBox)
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
