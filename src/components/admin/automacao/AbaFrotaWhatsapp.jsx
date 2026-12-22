'use client';

import { useState, useEffect, useCallback } from 'react';
import { chamarAdmin, estilos } from './apiAutomacao';
import { ApiOficialCard, AlertaBanidos, SaudeDoChip } from './FrotaSaude';
import AutoResponderCard from './AutoResponderCard';

const ROTA = '/api/admin/whatsapp-frota';

const ESTADOS = {
  open: { texto: 'Conectado', cor: '#4ade80' },
  connecting: { texto: 'Aguardando QR code', cor: '#fbbf24' },
  close: { texto: 'Desconectado', cor: '#f87171' },
  inexistente: { texto: 'Não conectado', cor: '#fbbf24' },
  erro: { texto: 'Sem resposta da Evolution', cor: '#f87171' },
};

function Chip({ chip, ocupado, onSalvar, onConectar, onRemover }) {
  const [limite, setLimite] = useState(String(chip.limiteDia));
  const estado = chip.problema?.tipo === 'banido'
    ? { texto: 'Banido', cor: '#ef4444' }
    : (ESTADOS[chip.estado] || { texto: chip.estado, cor: '#fbbf24' });
  const cheio = chip.enviadosHoje >= chip.limiteHoje;

  return (
    <div style={{ ...estilos.cartao, display: 'grid', gap: '10px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
        <strong style={{ fontSize: '15px' }}>{chip.apelido}</strong>
        <span style={{ fontSize: '12px', fontWeight: 800, color: estado.cor }}>● {estado.texto}</span>
      </div>
      <div style={{ ...estilos.mudo, display: 'flex', gap: '14px', flexWrap: 'wrap' }}>
        <span>Número: {chip.numero ? `+${chip.numero}` : '—'}</span>
        <span style={{ color: cheio ? '#f87171' : '#94a3b8' }}>Hoje: {chip.enviadosHoje} de {chip.limiteHoje} envios</span>
      </div>

      <SaudeDoChip chip={chip} />

      <label style={{ display: 'flex', gap: '8px', alignItems: 'center', fontSize: '14px', cursor: 'pointer' }}>
        <input type="checkbox" checked={chip.ligado} disabled={ocupado} onChange={(e) => onSalvar(chip.id, { ligado: e.target.checked })} style={{ width: '18px', height: '18px', accentColor: '#22c55e' }} />
        Ligado (recebe clientes)
      </label>
      <label style={{ display: 'flex', gap: '8px', alignItems: 'center', fontSize: '14px', cursor: 'pointer' }}>
        <input type="checkbox" checked={chip.aquecendo} disabled={ocupado} onChange={(e) => onSalvar(chip.id, { aquecendo: e.target.checked })} style={{ width: '18px', height: '18px', accentColor: '#f59e0b' }} />
        Aquecendo (no máximo 20 envios por dia)
      </label>

      <div style={{ display: 'flex', gap: '8px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <div>
          <label htmlFor={`limite-${chip.id}`} style={estilos.rotulo}>Limite por dia (fora do aquecimento)</label>
          <input id={`limite-${chip.id}`} type="number" min={1} max={5000} value={limite} onChange={(e) => setLimite(e.target.value)} style={{ ...estilos.campo, width: '120px' }} />
        </div>
        <button type="button" style={estilos.botao} disabled={ocupado || limite === String(chip.limiteDia)} onClick={() => onSalvar(chip.id, { limiteDia: Number(limite) })}>Salvar limite</button>
      </div>

      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        <button type="button" style={estilos.botaoPrimario} disabled={ocupado} onClick={() => onConectar(chip.id)}>
          {chip.estado === 'open' ? 'Atualizar conexão' : 'Conectar (QR code)'}
        </button>
        <button type="button" style={{ ...estilos.botao, color: '#f87171' }} disabled={ocupado} onClick={() => onRemover(chip.id, chip.apelido)}>Remover chip</button>
      </div>
    </div>
  );
}

export default function AbaFrotaWhatsapp() {
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [qr, setQr] = useState({ chipId: '', imagem: '' });
  const [apelido, setApelido] = useState('');
  const [confirmarRemocao, setConfirmarRemocao] = useState('');

  const carregar = useCallback(async () => {
    const r = await chamarAdmin(ROTA);
    if (r.ok) { setDados(r.data); setErro(''); } else setErro(r.error);
  }, []);

  useEffect(() => { carregar(); }, [carregar]);

  // Enquanto o QR está na tela, confere a cada 5s se o chip conectou (no máximo 2 minutos).
  useEffect(() => {
    if (!qr.imagem) return undefined;
    let tentativas = 0;
    const timer = setInterval(() => {
      tentativas += 1;
      if (tentativas > 24) { clearInterval(timer); return; }
      carregar();
    }, 5000);
    return () => clearInterval(timer);
  }, [qr.imagem, carregar]);

  useEffect(() => {
    const chip = dados?.chips?.find((c) => c.id === qr.chipId);
    if (chip?.estado === 'open') setQr({ chipId: '', imagem: '' });
  }, [dados, qr.chipId]);

  const enviar = async (body, mensagemOk = '') => {
    setOcupado(true); setErro(''); setAviso('');
    const r = await chamarAdmin(ROTA, { method: 'POST', body });
    setOcupado(false);
    if (r.data?.chips) setDados(r.data);
    if (!r.ok) { setErro(r.error); return null; }
    if (r.data.qr) setQr({ chipId: r.data.qrChipId, imagem: r.data.qr });
    if (r.data.webhookOk === false) setAviso('O chip foi preparado, mas a Evolution recusou o endereço de aviso de mensagens.');
    else if (mensagemOk) setAviso(mensagemOk);
    return r.data;
  };

  const adicionar = async () => {
    const r = await enviar({ action: 'adicionar', apelido }, 'Chip criado. Escaneie o QR code com o WhatsApp do chip novo.');
    if (r) setApelido('');
  };

  if (!dados && !erro) return <p style={estilos.mudo}>Carregando...</p>;
  if (!dados) return <div style={estilos.erro}>{erro}</div>;

  const conectados = dados.chips.filter((c) => c.ligado && c.estado === 'open').length;
  const src = qr.imagem ? (qr.imagem.startsWith('data:') ? qr.imagem : `data:image/png;base64,${qr.imagem}`) : '';
  const chipDoQr = dados.chips.find((c) => c.id === qr.chipId);

  return (
    <div style={{ display: 'grid', gap: '14px', maxWidth: '760px' }}>
      <div style={estilos.cartao}>
        <h2 style={{ margin: '0 0 6px', fontSize: '16px' }}>Frota de chips (WhatsApp não oficial)</h2>
        <p style={{ ...estilos.mudo, margin: '0 0 10px' }}>
          Com a API oficial desligada, os avisos de música pronta e de pagamento aprovado saem por estes chips. Cada cliente fica sempre no mesmo chip; cliente novo vai para o chip que menos mandou hoje. Se o chip dele cair, vai pelo próximo. A saúde de cada chip é uma estimativa (entregas, respostas, falhas e quedas da semana): chip fraco, desligue e deixe os outros trabalharem.
        </p>
        <div style={conectados > 0 ? estilos.sucesso : estilos.aviso}>
          {conectados > 0
            ? `${conectados} chip(s) ligado(s) e conectado(s).`
            : 'Nenhum chip conectado.'}
        </div>
      </div>

      <ApiOficialCard
        apiOficial={dados.apiOficial}
        ocupado={ocupado}
        onSalvar={(v) => enviar({ action: 'api_oficial', ...v }, v.ativa ? 'API oficial ligada: ela manda a prévia e o pagamento.' : 'API oficial desligada: os chips mandam a prévia e o pagamento.')}
      />

      <AutoResponderCard url={dados.autoResponderUrl} />

      <AlertaBanidos chips={dados.chips} />

      {src && (
        <div style={estilos.cartao}>
          <h2 style={{ margin: '0 0 6px', fontSize: '16px' }}>Conectar {chipDoQr?.apelido || 'chip'}</h2>
          <p style={{ ...estilos.mudo, margin: '0 0 10px' }}>No celular do chip: WhatsApp → três pontinhos → <strong style={{ color: '#f8fafc' }}>Dispositivos conectados</strong> → Conectar dispositivo.</p>
          <div style={{ background: '#fff', padding: '12px', borderRadius: '12px', width: 'fit-content' }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src} alt={`QR code para conectar ${chipDoQr?.apelido || 'o chip'}`} width={260} height={260} />
          </div>
        </div>
      )}

      {aviso && <div style={estilos.aviso}>{aviso}</div>}
      {erro && <div style={estilos.erro}>{erro}</div>}

      {dados.chips.map((chip) => (
        <Chip
          key={chip.id}
          chip={chip}
          ocupado={ocupado}
          onSalvar={(id, campos) => enviar({ action: 'salvar', id, ...campos })}
          onConectar={(id) => enviar({ action: 'conectar', id })}
          onRemover={(id) => setConfirmarRemocao(id)}
        />
      ))}

      {confirmarRemocao && (
        <div style={{ ...estilos.aviso, display: 'grid', gap: '8px' }}>
          <span>Remover este chip? Ele é desconectado da Evolution e os clientes dele passam para os outros chips.</span>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button type="button" style={{ ...estilos.botao, color: '#f87171' }} disabled={ocupado} onClick={async () => { await enviar({ action: 'remover', id: confirmarRemocao }, 'Chip removido.'); setConfirmarRemocao(''); }}>Sim, remover</button>
            <button type="button" style={estilos.botao} onClick={() => setConfirmarRemocao('')}>Cancelar</button>
          </div>
        </div>
      )}

      {dados.chips.length < dados.maxChips && (
        <div style={estilos.cartao}>
          <h2 style={{ margin: '0 0 10px', fontSize: '16px' }}>Adicionar chip</h2>
          <label htmlFor="apelido-chip" style={estilos.rotulo}>Nome para identificar (ex.: Chip 1 — Vivo)</label>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <input id="apelido-chip" value={apelido} onChange={(e) => setApelido(e.target.value)} maxLength={40} style={{ ...estilos.campo, flex: '1 1 220px' }} />
            <button type="button" style={estilos.botaoPrimario} disabled={ocupado} onClick={adicionar}>{ocupado ? 'Aguarde...' : 'Adicionar e conectar'}</button>
          </div>
          <p style={{ ...estilos.mudo, margin: '10px 0 0' }}>Chip novo entra sem limite. Se quiser poupar um chip, marque “Aquecendo” (até 20 envios por dia) ou baixe o limite por dia.</p>
        </div>
      )}
    </div>
  );
}
