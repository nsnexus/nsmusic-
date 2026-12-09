# 🧾 Emissor automático de NFS-e — NS Music

Emite a **Nota Fiscal de Serviço eletrônica (Padrão Nacional, nfse.gov.br)** de cada venda paga, sozinho, rodando na VPS.

## Como funciona

1. Todo pagamento aprovado já é gravado na tabela `payments` do Supabase (o site faz isso hoje).
2. Assim que a música é liberada, a página de entrega mostra o pop-up **"Quer CPF na nota fiscal?"**. O cliente digita o CPF ou deixa em branco e toca **OK**.
3. A cada 30 s este emissor:
   - cria uma nota pendente para cada pagamento novo (só os feitos **depois** que você ligou a emissão no painel);
   - emite **na hora** quem já respondeu ao pop-up; quem não respondeu recebe a nota sem CPF depois do tempo configurado (padrão **60 min**);
   - monta a DPS, assina com o **certificado A1** e envia à **Sefin Nacional**;
   - grava a chave de acesso, o número e o XML da nota. Erro de regra fica marcado no painel; erro passageiro é tentado de novo sozinho.
4. Você acompanha tudo em **nsmusic.ia.br/admin/notas**.

Sem CPF, a nota sai como consumidor não identificado. Com CPF, sai no nome e CPF do cliente.
Compra estornada antes da emissão não gera nota (fica parada na fila; marque "Sem nota").
O emissor **nunca** mexe no fluxo de pagamento: ele só lê `payments`.

## Antes de começar (com o contador)

Defina e anote:

| Campo | Exemplo | Observação |
|---|---|---|
| CNPJ | 12345678000195 | o mesmo do certificado |
| Código de tributação nacional (cTribNac) | 130201 | 6 dígitos — item da lista de serviços do seu CNAE |
| Código IBGE do município | 1505536 | Parauapebas-PA |
| Inscrição municipal | — | só se a prefeitura exigir |
| % aproximado de tributos | 6,00 | opcional (Lei 12.741) |

Regime já configurado: **Simples Nacional, ME/EPP, tributos apurados pelo Simples** (opSimpNac 3, regApTribSN 1). ISS não retido, alíquota vinda da parametrização do município no Sistema Nacional.

## Instalação na VPS (uma vez)

### 1. Banco: aplicar a migração

No Supabase da VPS (SQL Editor do Studio, ou `psql`), rode o conteúdo de:

```
supabase/migrations/20261207_notas_fiscais.sql
```

### 2. Código e certificado

```bash
ssh root@81.17.98.66
cd /opt && git clone https://github.com/nsnexus/nsmusic-.git   # se ainda não tiver
cd /opt/nsmusic-/workers/nfse-emissor
git pull

mkdir -p certificado
# envie o .pfx do seu computador (rode isto no PowerShell do Windows, não na VPS):
#   scp C:\caminho\do\certificado.pfx root@81.17.98.66:/opt/nsmusic-/workers/nfse-emissor/certificado/certificado.pfx
chown 1000:1000 certificado/certificado.pfx && chmod 400 certificado/certificado.pfx

cp .env.example .env && chmod 600 .env
nano .env   # preencha SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY e NFSE_CERT_SENHA; deixe NFSE_AMBIENTE=homologacao
```

O certificado e o `.env` **nunca** vão para o GitHub (estão no `.gitignore`).

### 3. Subir

```bash
docker compose up -d --build
docker compose logs -f   # deve mostrar: Emissor iniciado. Ambiente: HOMOLOGACAO. Certificado: ...
```

### 4. Conferir e testar em homologação (sem valor fiscal)

1. No painel **/admin/notas**, preencha os dados fiscais e salve (não ligue a emissão ainda).
2. Na VPS:

```bash
docker compose run --rm nfse-emissor node src/cli.js diagnostico
docker compose run --rm nfse-emissor node src/cli.js teste-homologacao --cpf SEU_CPF --nome "Seu Nome"
# mostra a DPS sem enviar. Se estiver certo:
docker compose run --rm nfse-emissor node src/cli.js teste-homologacao --cpf SEU_CPF --nome "Seu Nome" --confirmo
```

Resultado esperado: `EMITIDA em homologação. Chave de acesso: ...`. Se vier `REJEITADA`, o código e a descrição da Receita dizem o que ajustar (normalmente o código de tributação).

### 5. Produção

1. No `.env`, troque para `NFSE_AMBIENTE=producao` e rode `docker compose up -d`.
2. No painel **/admin/notas**, clique em **Ligar emissão**. A partir desse momento, toda venda paga gera nota.
3. Acompanhe as primeiras no painel e confira uma no [Emissor Nacional](https://www.nfse.gov.br/EmissorNacional).

Para pausar: botão **Desligar** no painel (o emissor continua vivo, só não emite).

## O dia a dia

- **Painel → Notas fiscais**: emissor vivo/parado, fila, erros, XML de cada nota.
- **Erro**: corrija o que a mensagem pede (dados fiscais) e clique **Tentar de novo**.
- **Venda que não deve ter nota** (teste, cortesia): **Sem nota**.
- **Cancelar/ver PDF (DANFSe)**: pelo Emissor Nacional, com o certificado.
- **Certificado vencendo**: o painel avisa 30 dias antes. Troque o arquivo em `certificado/` e rode `docker compose restart`.

## Desenvolvimento

```bash
npm install
npm test        # 18 testes offline: DPS no XSD oficial v1.01, assinatura, idempotência, erros
```

`test/schemas` traz os XSDs oficiais v1.01; `test/validar_xsd.py` (Python + lxml) valida um XML neles.
Dependências: só `xml-crypto` (assinatura XMLDSig) e `node-forge` (leitura do .pfx), bibliotecas amplamente usadas.
