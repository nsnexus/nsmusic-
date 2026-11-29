# Pix alternativo Caixa / Caixa Tem

Opção independente do Pix dinâmico e do cartão, para os seis pacotes principais em /criar e /entrega.
Desativada por padrão. Não usar em homologação. Antes de habilitar:
1. Aplicar supabase/migrations/20261129_caixa_pix.sql.
2. Garantir escopo pix.read nas credenciais Efí e chave CNPJ da mesma conta.
3. Publicar relay Fly.io workers/efi-proxy-fly (allowlist GET /v2/pix/E2E); se usar o Worker antigo, publicar sua atualização também.
4. Testar Pix alternativo com referência no app Caixa, consultar E2E, verificar liberação do SKU correto, repetição e comprovante sem referência. Testar chave direta: precisa de confirmação manual no extrato e reconsulta da Efí.
5. Ativar em Admin > Como o PIX está saindo. Desativar depois que o problema da Caixa for resolvido.

A imagem/PDF é somente uma fonte do E2E. O servidor consulta a Efí, valida valor, horário, devoluções e referência. O código estático leva referência exclusiva de 25 caracteres. Chave direta sem referência não libera sozinha. Transferência com outra referência não pode ser vinculada. O banco reserva E2E e pedido de forma atômica antes de registrar SKU e aplicar aprovação. Comprovantes pendentes ficam em tabela privada (RLS; download só admin) e são removidos na aprovação. Revisar e apagar os arquivos de casos encerrados manualmente conforme política de retenção. Limite de 12 envios/20 s entre tentativas por pedido/pacote. A verificação manual exige que o administrador confira o extrato e que a consulta Efí confirme o recebimento; falhas de API exigem atendimento, não liberação automática. A opção não altera cobranças existentes; cliente deve pagar somente uma vez. O QR estático não tem vencimento técnico: a validação rejeita recebimentos anteriores à criação da tentativa e futuros. Desativar impede novos pagamentos pela alternativa, mas mantém o envio de comprovantes de tentativas já abertas.
