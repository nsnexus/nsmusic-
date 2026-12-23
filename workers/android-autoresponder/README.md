# NS Responder (Android — Próprio)

App Android **100% próprio** (Kotlin, APIs oficiais do Android) para substituir o app pago/com anúncios de AutoResponder no celular de atendimento da NS Music:

- **Auto-resposta de texto** via `NotificationListenerService` + `RemoteInput` (zero root, zero Evolution, zero custo por mensagem).
- **Compatível direto com o webhook atual:** `https://nsmusic.ia.br/api/whatsapp/autoresponder/SEU_SEGREDO` (mesmo formato `{ replies: [{ message }] }`).
- **Apenas WhatsApp Business por padrão** (não responde seu WhatsApp pessoal).
- **Ignora grupos e notificações duplicadas.**
- **Fila de músicas pendentes:** quando o bot avisa *"Já vou te mandar suas músicas"*, o contato entra numa fila local com botão **Abrir atendimento** (já copia o código/telefone e abre `/admin/atendimento`).
- **Envio rápido de MP3 (1 toque):** cole qualquer link `.mp3` e toque em **Baixar e enviar MP3** — o app baixa para o cache e já abre no WhatsApp Business pronto para enviar.

> **Limitação técnica do Android:** a notificação do WhatsApp (`RemoteInput`) aceita apenas texto. Por isso este app automatiza 100% do texto e deixa o envio do MP3 em 1 toque, estável e sem risco de quebrar quando o WhatsApp atualiza.

## Como gerar o APK (sem precisar instalar Android Studio)

1. No GitHub, abra a aba **Actions**.
2. Selecione o workflow **Build NS Responder APK**.
3. Clique em **Run workflow** (ou faça um push alterando `workers/android-autoresponder/**`).
4. Ao terminar (~2 min), baixe o artifact **`ns-responder-debug-apk`** e instale o `app-debug.apk` no celular Android.

## Como configurar no celular

1. Abra o **NS Responder**.
2. Toque em **Acesso às notificações** e ative **NS Responder (WhatsApp)**.
3. Toque em **Bateria sem restrição** e marque **Não otimizar** (evita o Android fechar o serviço).
4. Cole a **URL do Webhook** (`https://nsmusic.ia.br/api/whatsapp/autoresponder/SEU_SEGREDO`).
5. Toque em **Salvar** e depois em **Testar conexão** — deve aparecer `OK: Conexão com o servidor da NS Music funcionando!`.
6. Ative a chave **Auto-resposta ligada**.

## Segurança

- Nenhum segredo fica gravado no código-fonte ou no APK.
- A URL do webhook fica salva somente no `SharedPreferences` privado (`allowBackup="false"`) do próprio aparelho.
