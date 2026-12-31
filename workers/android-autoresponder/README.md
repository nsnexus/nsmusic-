# NS Responder (Android — Próprio)

App Android **100% próprio** (Kotlin, APIs oficiais do Android) para substituir o app pago/com anúncios de AutoResponder no celular de atendimento da NS Music:

- **Auto-resposta de texto** via `NotificationListenerService` + `RemoteInput` (zero root, zero Evolution, zero custo por mensagem).
- **Compatível direto com o webhook atual:** `https://nsmusic.ia.br/api/whatsapp/autoresponder/SEU_SEGREDO` (mesmo formato `{ replies: [{ message }] }`).
- **Apenas WhatsApp Business por padrão** (não responde seu WhatsApp pessoal).
- **Ignora grupos e notificações duplicadas.**
- **Fila de músicas pendentes (v1.1 — download automático):** quando o pedido está pago e pronto e o cliente pede as músicas, o servidor devolve `audioJob`, o app **baixa todas as faixas MP3 automaticamente em segundo plano**, dispara uma notificação *"Música pronta p/ enviar"* e exibe o botão **Enviar X MP3(s) no WhatsApp** (já abre o WhatsApp Business direto na conversa do cliente com os arquivos anexados).
- **Contatos silenciados (v1.2):** pause o bot para contatos específicos por **24h** ou **permanente** (por número ou nome, ou direto com 1 toque na Fila/Atividade) — bloqueia localmente antes mesmo de chamar o servidor.
- **Atendimento paralelo e abrir conversa (v1.3):** timeout ampliado para `35s` com retry em `502`/`503`/`504`/rede, até `4` clientes atendidos em paralelo (um lento não trava os outros) e toque em qualquer item da **Atividade recente** ou botão **Abrir chat** para ir direto à conversa no WhatsApp Business.
- **Conversas organizadas por contato e silenciados recolhido (v1.4):** mostra **1 cartão por número/contato** (toque para expandir o histórico completo + ações `Abrir chat` / `Silenciar 24h` / `Sempre` / `Reativar bot`) e deixa a seção **Silenciados (X)** recolhida por padrão.
- **Abas de prioridade (v1.12):** `Urgente` (pagou e não liberou, comprovante, dificuldade para pagar, reembolso), `Normal` (ajuste que não chegou e o resto) e `Enviar` (músicas, playback e vídeos). O servidor manda `prioridade` em `atendimento` (`src/lib/prioridadeAtendimento.js`).
- **Feito anota a entrega (v1.12):** `acao: "devolver"` com `entregue: true` e o `pedido`; a atendente volta a responder e não manda os mesmos arquivos de novo.
- **Envio rápido de MP3 manual:** também aceita colar qualquer link `.mp3` e tocar em **Baixar e enviar MP3**.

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
