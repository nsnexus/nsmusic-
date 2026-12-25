'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Play, Pause, Share2, Download, MessageCircle, Link2, FileText, ExternalLink, ChevronDown, Video, Gift, Info, Eye } from 'lucide-react';
import { copiarTexto } from '@/lib/copiarTexto';
import { urlDaFaixa, compartilharFaixa, faixaJaBaixada, compartilharFaixas, faixasJaBaixadas, mensagemDeAgradecimento } from '@/lib/atendimentoCliente';

const cores = {
  card: '#111c33', borda: '#1e2a47', texto: '#f1f5f9', fraco: '#94a3b8',
  verde: '#22c55e', ambar: '#f59e0b', vermelho: '#ef4444', azul: '#38bdf8', roxo: '#a78bfa',
};

const chip = (cor) => ({
  display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '3px 9px', borderRadius: '999px',
  fontSize: '0.72rem', fontWeight: 800, color: cor, background: `${cor}1f`, border: `1px solid ${cor}55`,
});

const botao = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px', minHeight: '42px',
  padding: '0 12px', borderRadius: '10px', border: `1px solid ${cores.borda}`, background: '#0b1324',
  color: cores.texto, fontWeight: 700, fontSize: '0.85rem', cursor: 'pointer', textDecoration: 'none', fontFamily: 'inherit',
};

function dataCurta(iso) {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function corDoStatus(codigo) {
  return { pronta: cores.verde, gerando: cores.azul, falha: cores.vermelho }[codigo] || cores.fraco;
}

function LinhaFaixa({ faixa, tocando, onTocar, avisar }) {
  const [estado, setEstado] = useState('');
  const chaveFaixa = `${faixa.orderId}:${faixa.faixa}`;
  const ativa = tocando === chaveFaixa;

  const compartilhar = async () => {
    setEstado('baixando');
    try {
      const r = await compartilharFaixa(faixa);
      if (r === 'toque_de_novo') { setEstado('pronto'); avisar('MP3 pronto — toque em Enviar de novo.'); return; }
      if (r === 'sem_suporte') { avisar('Este navegador não compartilha arquivos. Use Baixar.'); }
      setEstado('');
    } catch (err) {
      setEstado('');
      avisar('Não consegui baixar o MP3. Tente de novo.');
    }
  };

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 0', borderTop: `1px solid ${cores.borda}` }}>
      <button type="button" aria-label={ativa ? `Pausar ${faixa.rotulo}` : `Ouvir ${faixa.rotulo}`} onClick={() => onTocar(chaveFaixa, urlDaFaixa(faixa))}
        style={{ ...botao, width: '42px', padding: 0, borderRadius: '999px', background: ativa ? cores.verde : '#0b1324', color: ativa ? '#04130a' : cores.texto }}>
        {ativa ? <Pause size={18} /> : <Play size={18} />}
      </button>
      <span style={{ flex: 1, fontWeight: 700, fontSize: '0.9rem' }}>{faixa.rotulo}</span>
      <button type="button" onClick={compartilhar} disabled={estado === 'baixando'} style={{ ...botao, opacity: estado === 'baixando' ? 0.6 : 1, borderColor: estado === 'pronto' ? cores.verde : cores.borda }}>
        <Share2 size={16} /> {estado === 'baixando' ? 'Baixando…' : (estado === 'pronto' || faixaJaBaixada(faixa) ? 'Enviar' : 'Compartilhar')}
      </button>
      <a href={urlDaFaixa(faixa, { baixar: true })} download={faixa.nomeArquivo} aria-label={`Baixar ${faixa.rotulo}`} style={{ ...botao, width: '42px', padding: 0 }}>
        <Download size={16} />
      </a>
    </div>
  );
}

// Um toque baixa todas as faixas e abre o compartilhar do Android com os MP3 juntos: escolhe o
// WhatsApp e o cliente. O número do cliente vai para a área de transferência no mesmo toque, para
// colar na busca de contatos do WhatsApp. (Pedido do dono 18/12/2026.)
function CompartilharTodas({ faixas, rotulo, telefone, avisar }) {
  const [estado, setEstado] = useState('');
  if (faixas.length < 2) return null;

  const compartilhar = async () => {
    const digitos = String(telefone || '').replace(/\D/g, '');
    const paraBusca = digitos.startsWith('55') && digitos.length >= 12 ? digitos.slice(2) : digitos;
    if (paraBusca) copiarTexto(paraBusca).catch(() => {});
    setEstado('baixando');
    try {
      const r = await compartilharFaixas(faixas);
      if (r === 'toque_de_novo') { setEstado('pronto'); avisar('Músicas prontas — toque de novo para enviar.'); return; }
      setEstado('');
      if (r === 'sem_suporte') avisar('Este navegador não compartilha arquivos. Use Baixar em cada faixa.');
    } catch (err) {
      setEstado('');
      avisar('Não consegui baixar as músicas. Tente de novo.');
    }
  };

  const pronto = estado === 'pronto' || faixasJaBaixadas(faixas);
  return (
    <button type="button" onClick={compartilhar} disabled={estado === 'baixando'}
      style={{ ...botao, width: '100%', minHeight: '48px', marginTop: '8px', fontSize: '0.95rem', background: pronto ? cores.verde : '#0b1324', color: pronto ? '#04130a' : cores.texto, borderColor: cores.verde, opacity: estado === 'baixando' ? 0.7 : 1 }}>
      <Share2 size={18} />
      {estado === 'baixando' ? `Baixando ${faixas.length} músicas…` : pronto ? `Enviar as ${faixas.length} ${rotulo}` : `Compartilhar as ${faixas.length} ${rotulo}`}
    </button>
  );
}

const QUEM = { bot: '🤖 Bot (ajuste pago no chat)', painel: '🧑 Você (painel)', cliente: '🌐 Cliente (site)' };
const PROVEDOR = { kie: 'Kie', salpx: 'Salpx', unifically: 'Unifically', suno_local: 'Robô PC' };

// Quem pediu a versão que está no pedido e os últimos pedidos de versão nova (05/12/2026: saber se
// a 2ª versão foi feita pelo bot ou pelo dono).
// Botão ⓘ de um ajuste pago no chat: o que o cliente pediu (06/12/2026). Ritmo e o texto do pedido
// de letra já vêm na busca; para ajustes de letra antigos, pergunta ao servidor, que procura o que o
// cliente escreveu no chat antes de pagar.
function InfoDoAjuste({ pedido, ajuste, chamarApi }) {
  const [estado, setEstado] = useState({ carregando: false, dados: null, erro: '' });
  const local = ajuste.tipo === 'ritmo' || ajuste.tipo === 'voz' || ajuste.instrucao;

  React.useEffect(() => {
    if (local || !chamarApi) return undefined;
    let vivo = true;
    setEstado({ carregando: true, dados: null, erro: '' });
    const qs = new URLSearchParams({ orderId: pedido.id, ...(ajuste.txid ? { txid: ajuste.txid } : {}) });
    chamarApi(`/api/admin/atendimento/ajuste?${qs}`)
      .then((d) => { if (vivo) setEstado({ carregando: false, dados: d, erro: '' }); })
      .catch((err) => { if (vivo) setEstado({ carregando: false, dados: null, erro: err?.message || 'Não consegui carregar.' }); });
    return () => { vivo = false; };
  }, [local, chamarApi, pedido.id, ajuste.txid]);

  const caixa = { margin: '4px 0 8px', padding: '8px 10px', borderRadius: '10px', background: '#111c33', border: `1px solid ${cores.borda}`, color: cores.texto, whiteSpace: 'pre-wrap' };
  const rotulo = { fontWeight: 800, color: cores.azul, display: 'block' };

  if (ajuste.tipo === 'ritmo') {
    return (
      <div style={caixa}>
        <span style={rotulo}>Ritmo que o cliente pediu</span>
        {ajuste.estilo || '—'}{ajuste.clima ? `\nClima: ${ajuste.clima}` : ''}
      </div>
    );
  }
  if (ajuste.tipo === 'voz') {
    return (
      <div style={caixa}>
        <span style={rotulo}>Voz que o cliente pediu</span>
        {ajuste.voz || '—'}{ajuste.instrucao ? `\nLetra: ${ajuste.instrucao}` : ''}
      </div>
    );
  }
  if (ajuste.instrucao) {
    return (
      <div style={caixa}>
        <span style={rotulo}>O que o cliente pediu na letra</span>
        {ajuste.instrucao}
      </div>
    );
  }
  if (estado.carregando) return <div style={{ ...caixa, color: cores.fraco }}>Procurando o pedido na conversa…</div>;
  if (estado.erro) return <div style={{ ...caixa, color: cores.vermelho }}>{estado.erro}</div>;
  const conversa = estado.dados?.instrucao ? [{ texto: estado.dados.instrucao }] : (estado.dados?.conversa || []);
  if (!conversa.length) {
    return <div style={{ ...caixa, color: cores.fraco }}>Não achei o pedido escrito. Veja em &quot;Abrir conversa&quot;.</div>;
  }
  return (
    <div style={caixa}>
      <span style={rotulo}>O que o cliente escreveu no chat antes de pagar</span>
      {conversa.map((m, i) => (
        <div key={i} style={{ marginTop: i ? '6px' : '2px' }}>
          {m.em ? <span style={{ color: cores.fraco }}>{dataCurta(m.em)} · </span> : null}{m.texto}
        </div>
      ))}
    </div>
  );
}

function Versoes({ versoes, pedido, chamarApi }) {
  const [info, setInfo] = useState(-1);
  if (!versoes) return null;
  const { atual, pedidos } = versoes;
  return (
    <div style={{ marginTop: '10px', padding: '10px 12px', borderRadius: '12px', background: '#0b1324', border: `1px solid ${cores.borda}`, fontSize: '0.8rem', lineHeight: 1.6 }}>
      <div style={{ fontWeight: 800, color: cores.texto, marginBottom: '2px' }}>
        {atual.gerando ? 'Versão sendo gravada agora' : 'Versão atual'}
      </div>
      <div style={{ color: atual.gerando ? cores.ambar : '#bbf7d0' }}>
        {QUEM[atual.por] || atual.por} · {atual.tipo}{atual.em ? ` · ${dataCurta(atual.em)}` : ''}{atual.provedor ? ` · ${PROVEDOR[atual.provedor] || atual.provedor}` : ''}
      </div>
      {pedidos.length > 0 && (
        <>
          <div style={{ fontWeight: 800, color: cores.texto, margin: '8px 0 2px' }}>Pedidos de versão nova</div>
          {pedidos.map((v, i) => (
            <React.Fragment key={`${v.taskId || ''}-${i}`}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: v.ok ? cores.fraco : cores.vermelho }}>
                <span style={{ flex: 1 }}>
                  {dataCurta(v.em)} · {QUEM[v.por] || v.por} · {v.tipo}{v.ok ? '' : ` · falhou${v.motivo ? ` (${v.motivo})` : ''}`}
                </span>
                {v.por === 'bot' && (
                  <button type="button" onClick={() => setInfo(info === i ? -1 : i)} aria-expanded={info === i}
                    aria-label={`O que o cliente pediu no ajuste de ${v.tipo}`}
                    style={{ ...botao, minHeight: '34px', padding: '0 10px', fontSize: '0.78rem', color: info === i ? '#04130a' : cores.azul, background: info === i ? cores.azul : '#0b1324', borderColor: `${cores.azul}66` }}>
                    <Info size={15} /> O que pediu
                  </button>
                )}
              </div>
              {info === i && <InfoDoAjuste pedido={pedido} ajuste={v} chamarApi={chamarApi} />}
            </React.Fragment>
          ))}
        </>
      )}
    </div>
  );
}

// O que mostra que o cliente recebeu: útil para responder pedido de devolução (MED) da Efí.
function ProvasDeEntrega({ entrega, pago }) {
  if (!entrega || !pago) return null;
  const linhas = [
    ['Pagou', entrega.pagoEm],
    ['Ouviu a prévia', entrega.ouviuPreviaEm],
    ['Abriu a página da música', entrega.abriuEntregaEm],
    ['Aviso de pagamento no WhatsApp', entrega.avisoPagamentoEm],
    ['Aviso de música pronta no WhatsApp', entrega.avisoMusicaEm],
  ];
  return (
    <div style={{ marginTop: '10px', padding: '10px 12px', borderRadius: '12px', background: '#0b1324', border: `1px solid ${cores.borda}`, fontSize: '0.8rem', lineHeight: 1.6 }}>
      <div style={{ fontWeight: 800, color: cores.texto, marginBottom: '2px' }}>Entrega</div>
      {linhas.map(([rotulo, quando]) => (
        <div key={rotulo} style={{ color: quando ? '#bbf7d0' : cores.fraco }}>
          {quando ? '✓' : '—'} {rotulo}{quando ? `: ${dataCurta(quando)}` : ''}
        </div>
      ))}
    </div>
  );
}

export default function CartaoPedido({ pedido, aberto, onAbrir, tocando, onTocar, avisar, chamarApi }) {
  const faixas = [...pedido.faixas, ...pedido.bonus];

  const copiar = async (texto, ok) => {
    avisar((await copiarTexto(texto)) ? ok : 'Não consegui copiar.');
  };

  return (
    <article style={{ background: cores.card, border: `1px solid ${aberto ? '#334155' : cores.borda}`, borderRadius: '16px', overflow: 'hidden' }}>
      <button type="button" onClick={onAbrir} aria-expanded={aberto}
        style={{ all: 'unset', boxSizing: 'border-box', display: 'block', width: '100%', padding: '14px', cursor: 'pointer' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 800, fontSize: '1.02rem', color: cores.texto, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {pedido.homenageado ? `Para ${pedido.homenageado}` : 'Sem homenageado'}
            </div>
            <div style={{ fontSize: '0.83rem', color: cores.fraco, marginTop: '2px' }}>
              {[pedido.cliente, pedido.telefone].filter(Boolean).join(' · ') || 'Cliente sem nome'}
            </div>
            <div style={{ fontSize: '0.75rem', color: cores.fraco, marginTop: '2px' }}>
              {pedido.numero} · {dataCurta(pedido.criadoEm)}
            </div>
          </div>
          <ChevronDown size={20} color={cores.fraco} style={{ transform: aberto ? 'rotate(180deg)' : 'none', transition: 'transform .2s', flexShrink: 0 }} />
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '10px' }}>
          <span style={chip(pedido.pago ? cores.verde : cores.ambar)}>{pedido.pago ? 'Pago' : 'Não pago'}</span>
          <span style={chip(corDoStatus(pedido.status.codigo))}>{pedido.status.texto}{faixas.length ? ` · ${faixas.length}` : ''}</span>
          {pedido.bonus.length > 0 && <span style={chip(cores.roxo)}><Gift size={12} /> Bônus</span>}
          {pedido.ehBonus && <span style={chip(cores.roxo)}>É bônus</span>}
          {pedido.video.acesso && <span style={chip(cores.azul)}><Video size={12} /> Vídeo</span>}
          {pedido.ajuste?.gravando && <span style={chip(pedido.ajuste.atrasado ? cores.vermelho : cores.ambar)}>Ajuste gravando</span>}
        </div>
      </button>

      {aberto && (
        <div style={{ padding: '0 14px 14px' }}>
          {pedido.status.codigo === 'falha' && pedido.motivoFalha && (
            <p style={{ fontSize: '0.8rem', color: cores.vermelho, margin: '10px 0 0' }}>
              Por que falhou: {pedido.motivoFalha}
            </p>
          )}

          {pedido.ajuste && (
            <p style={{ fontSize: '0.8rem', color: pedido.ajuste.gravando ? cores.ambar : cores.fraco, margin: '10px 0 0' }}>
              Ajuste de {pedido.ajuste.tipo || 'música'} pago em {dataCurta(pedido.ajuste.pagoEm)} — {
                !pedido.ajuste.ok ? 'falhou, gere à mão no pedido completo.'
                  : pedido.ajuste.gravando ? (pedido.ajuste.atrasado ? 'nova versão atrasada! As faixas abaixo ainda são as antigas.' : 'nova versão ainda gravando; as faixas abaixo são as antigas.')
                    : 'nova versão já está abaixo.'
              }
            </p>
          )}

          <Versoes versoes={pedido.versoes} pedido={pedido} chamarApi={chamarApi} />
          <ProvasDeEntrega entrega={pedido.entrega} pago={pedido.pago} />

          <div style={{ marginTop: '10px' }}>
            {faixas.length === 0 && <p style={{ color: cores.fraco, fontSize: '0.85rem', margin: '8px 0' }}>Nenhuma faixa gerada ainda.</p>}
            {faixas.map((f) => (
              <LinhaFaixa key={`${f.orderId}:${f.faixa}`} faixa={f} tocando={tocando} onTocar={onTocar} avisar={avisar} />
            ))}
            {/* Principal + bônus num envio só (pedido do dono 24/12/2026). */}
            {pedido.faixas.length > 0 && pedido.bonus.length > 0 && (
              <CompartilharTodas faixas={[...pedido.faixas, ...pedido.bonus]} rotulo="músicas de uma vez" telefone={pedido.whatsapp || pedido.telefone} avisar={avisar} />
            )}
            <CompartilharTodas faixas={pedido.faixas} rotulo="músicas" telefone={pedido.whatsapp || pedido.telefone} avisar={avisar} />
            <CompartilharTodas faixas={pedido.bonus} rotulo="músicas bônus" telefone={pedido.whatsapp || pedido.telefone} avisar={avisar} />
            {pedido.faixas.length >= 2 && (pedido.whatsapp || pedido.telefone) && (
              <p style={{ fontSize: '0.74rem', color: cores.fraco, margin: '6px 0 0' }}>
                O número do cliente já vai copiado: no WhatsApp, cole na busca de contatos.
              </p>
            )}
            {/* O WhatsApp joga fora o texto quando recebe vários arquivos de uma vez (testado pelo dono
                19/12/2026). Por isso o agradecimento vai por aqui: abre a conversa do cliente com a
                mensagem já escrita, é só tocar em enviar. */}
            {pedido.whatsapp && faixas.length > 0 && (
              <a href={`https://wa.me/${pedido.whatsapp}?text=${encodeURIComponent(mensagemDeAgradecimento({ cliente: pedido.cliente, homenageado: pedido.homenageado }))}`}
                target="_blank" rel="noopener noreferrer"
                style={{ ...botao, width: '100%', minHeight: '46px', marginTop: '8px', borderColor: cores.verde, color: cores.verde }}>
                <MessageCircle size={18} /> Mandar o agradecimento (Instagram)
              </a>
            )}
          </div>

          {pedido.video.url && (
            <a href={pedido.video.url} target="_blank" rel="noopener noreferrer" style={{ ...botao, width: '100%', marginTop: '8px' }}>
              <Video size={16} /> Abrir vídeo
            </a>
          )}

          <a href={`/entrega?orderId=${encodeURIComponent(pedido.id)}&visao=equipe`} target="_blank" rel="noopener noreferrer"
            style={{ ...botao, width: '100%', marginTop: '10px', borderColor: `${cores.azul}88`, color: cores.azul }}>
            <Eye size={16} /> Abrir a página do cliente (vídeo, downloads)
          </a>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginTop: '10px' }}>
            {pedido.whatsapp ? (
              <a href={`https://wa.me/${pedido.whatsapp}`} target="_blank" rel="noopener noreferrer" style={botao}>
                <MessageCircle size={16} /> Abrir conversa
              </a>
            ) : <span style={{ ...botao, opacity: 0.5 }}><MessageCircle size={16} /> Sem celular</span>}
            <button type="button" style={botao} onClick={() => copiar(`${window.location.origin}/entrega?orderId=${encodeURIComponent(pedido.id)}`, 'Link da entrega copiado.')}>
              <Link2 size={16} /> Link da entrega
            </button>
            <button type="button" style={{ ...botao, opacity: pedido.letra ? 1 : 0.5 }} disabled={!pedido.letra} onClick={() => copiar(pedido.letra, 'Letra copiada.')}>
              <FileText size={16} /> Copiar letra
            </button>
            <Link href={`/admin/pedidos/${encodeURIComponent(pedido.id)}`} target="_blank" rel="noopener noreferrer" style={botao}>
              <ExternalLink size={16} /> Pedido completo
            </Link>
          </div>
        </div>
      )}
    </article>
  );
}
