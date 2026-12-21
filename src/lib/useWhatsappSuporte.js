'use client';

// Hook que entrega o número de WhatsApp do suporte para as páginas do cliente.
//
// Começa no padrão e troca quando a leitura do Firestore volta: assim o botão nunca fica sem link
// enquanto carrega. Ver src/lib/configSite.js para o porquê disso existir.

import { useEffect, useState } from 'react';
import { lerConfigSite, normalizarNumeroWhatsapp, WHATSAPP_SUPORTE_PADRAO } from './configSite';

export function useWhatsappSuporte() {
  const [numero, setNumero] = useState(WHATSAPP_SUPORTE_PADRAO);

  useEffect(() => {
    let ativo = true;
    lerConfigSite().then((cfg) => {
      const valido = normalizarNumeroWhatsapp(cfg?.whatsappSuporte);
      if (ativo && valido) setNumero(valido);
    });
    return () => { ativo = false; };
  }, []);

  return numero;
}

// Monta o link completo já com a mensagem pronta. Centraliza o encodeURIComponent, que estava
// repetido em todos os 10 pontos que montavam esse link à mão.
//
// Desde 21/12/2026 passa por /whatsapp, que escolhe um dos números de atendimento conectados (eles
// vão rodando) e cai no número do painel se não houver nenhum. `numero` fica na assinatura porque
// todos os botões já o passam.
// Desde 21/12/2026 (decisão do dono) /whatsapp leva primeiro ao chat de suporte do site; só com
// `direto: true` (o próprio chat, quando o cliente pede atendente) vai para o WhatsApp.
export function linkWhatsapp(numero, mensagem, { direto = false } = {}) {
  void numero;
  const partes = [];
  if (mensagem) partes.push(`t=${encodeURIComponent(mensagem)}`);
  if (direto) partes.push('direto=1');
  return partes.length ? `/whatsapp?${partes.join('&')}` : '/whatsapp';
}
