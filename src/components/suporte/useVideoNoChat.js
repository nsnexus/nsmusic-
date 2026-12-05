'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { primeAudioContext } from '@/lib/audioContext';
import { isInAppBrowser } from '@/lib/inAppBrowser';
import { separarFotos, gerarVideoNoChat, FOTOS_MINIMO, FOTOS_MAXIMO } from '@/lib/videoNoChat';

// Vídeo da homenagem feito dentro do chat (05/12/2026). O servidor só libera o modo (acaoVideoNoChat
// devolve `video` com as músicas do pedido); as fotos ficam aqui, no aparelho, até o cliente tocar em
// "Gerar meu vídeo". Aí o vídeo é montado nesta aba (src/lib/videoNoChat.js) com o aviso GerandoVideo
// por cima, e /api/video/upload confere no servidor se o vídeo está liberado antes de salvar.

const OPCAO_CANCELAR = { id: 'video_cancelar', label: 'Cancelar o vídeo' };

export function useVideoNoChat({ adicionar, mostrarRespostas, historico }) {
  const [sessao, setSessao] = useState(null);
  const [gerando, setGerando] = useState(null);
  const sessaoRef = useRef(null);
  const fotos = useRef([]);
  const previas = useRef([]);
  const ocupado = useRef(false);

  // Prévias das fotos (blob:) são soltas quando o chat fecha.
  useEffect(() => {
    const lista = previas;
    return () => {
      for (const u of lista.current) { try { URL.revokeObjectURL(u); } catch (_) { /* já solta */ } }
    };
  }, []);

  const encerrar = useCallback(() => {
    sessaoRef.current = null;
    fotos.current = [];
    // As prévias continuam na conversa (bolha das fotos); só são soltas quando o chat fecha.
    setSessao(null);
  }, []);

  const opcoesGerar = (s) => {
    const faixas = s?.faixas || [];
    const gerar = faixas.length > 1
      ? faixas.map((_, i) => ({ id: `video_gerar:${i}`, label: `Gerar com a versão ${i + 1} da música` }))
      : [{ id: 'video_gerar:0', label: 'Gerar meu vídeo' }];
    return [...gerar, OPCAO_CANCELAR];
  };

  /** O servidor liberou o vídeo pelo chat para este pedido. */
  const iniciar = useCallback((video) => {
    if (!video?.orderId || !Array.isArray(video.faixas) || !video.faixas.length) return;
    fotos.current = [];
    const s = { ...video, minimo: video.minimo || FOTOS_MINIMO, maximo: video.maximo || FOTOS_MAXIMO };
    sessaoRef.current = s;
    setSessao(s);
    historico.marcar('video_chat');
    if (isInAppBrowser()) {
      mostrarRespostas([{ tipo: 'texto', texto: 'Dica: o vídeo sai melhor no Chrome ou no Safari. Se esta conversa abriu dentro do WhatsApp ou do Instagram e travar, toque nos três pontinhos e em *Abrir no navegador*.' }]);
    }
  }, [historico, mostrarRespostas]);

  /** Fotos que o cliente anexou enquanto o modo vídeo está ligado. */
  const receberFotos = useCallback((arquivos) => {
    const s = sessaoRef.current;
    if (!s || ocupado.current) return;
    const { aceitas, sobraram, ignoradas } = separarFotos(arquivos, fotos.current.length, s.maximo);
    if (aceitas.length) {
      const urls = aceitas.map((f) => URL.createObjectURL(f));
      previas.current.push(...urls);
      fotos.current = [...fotos.current, ...aceitas];
      adicionar([{ tipo: 'fotos', urls }], 'eu');
    }
    const total = fotos.current.length;
    const avisos = [];
    if (ignoradas) avisos.push('Pro vídeo eu só consigo usar fotos (JPG ou PNG), então deixei o resto de fora.');
    if (sobraram) avisos.push(`O vídeo leva no máximo ${s.maximo} fotos, então ${sobraram === 1 ? '1 ficou' : `${sobraram} ficaram`} de fora.`);
    let resposta;
    if (total < s.minimo) {
      const faltam = s.minimo - total;
      resposta = { tipo: 'texto', texto: `${total ? `Recebi ${total === 1 ? '1 foto' : `${total} fotos`}. ` : ''}Manda mais ${faltam === 1 ? '1 foto' : `${faltam} fotos`} pelo menos pra eu montar o vídeo. 📸`, opcoes: [OPCAO_CANCELAR] };
    } else if (total >= s.maximo) {
      resposta = { tipo: 'texto', texto: `Pronto, ${total} fotos! Já dá pra gerar.`, opcoes: opcoesGerar(s) };
    } else {
      resposta = { tipo: 'texto', texto: `Recebi ${total} fotos! 😍 Se quiser, manda mais (até ${s.maximo}). Quando terminar, é só gerar:`, opcoes: opcoesGerar(s) };
    }
    mostrarRespostas([...avisos.map((t) => ({ tipo: 'texto', texto: t })), resposta]);
  }, [adicionar, mostrarRespostas]);

  const gerar = useCallback(async (indice) => {
    const s = sessaoRef.current;
    if (!s || ocupado.current) return;
    if (fotos.current.length < s.minimo) {
      mostrarRespostas([{ tipo: 'texto', texto: `Preciso de pelo menos ${s.minimo} fotos. Manda mais umas aqui. 📸`, opcoes: [OPCAO_CANCELAR] }]);
      return;
    }
    ocupado.current = true;
    setGerando({ percent: 1, etapa: 'fotos', atual: 0, total: fotos.current.length });
    try {
      const audioUrl = s.faixas[indice] || s.faixas[0];
      const { videoUrl, fotosPerdidas } = await gerarVideoNoChat({
        orderId: s.orderId, arquivos: fotos.current, audioUrl,
        aoProgresso: (p) => setGerando((g) => ({ ...(g || {}), ...p })),
      });
      setGerando(null);
      historico.marcar('video_pronto');
      const nomeArquivo = `Video-${String(s.nome || 'homenagem').normalize('NFD').replace(/[^\w -]/g, '').trim().replace(/\s+/g, '-') || 'homenagem'}.${/\.webm(\?|$)/i.test(videoUrl) ? 'webm' : 'mp4'}`;
      encerrar();
      await mostrarRespostas([
        { tipo: 'texto', texto: `Seu vídeo ficou pronto! 🎬💚${fotosPerdidas ? ` (${fotosPerdidas === 1 ? '1 foto não subiu' : `${fotosPerdidas} fotos não subiram`} pela internet e ficou de fora.)` : ''}` },
        { tipo: 'video', url: videoUrl, titulo: s.nome ? `Vídeo para ${s.nome}` : 'Vídeo da homenagem' },
        { tipo: 'arquivo', url: videoUrl, nome: nomeArquivo, extensao: nomeArquivo.split('.').pop() },
        { tipo: 'link', url: `/entrega?orderId=${encodeURIComponent(s.orderId)}`, titulo: 'Ver na página do meu pedido' },
        { tipo: 'texto', texto: 'Ele também fica salvo na página do seu pedido. Ficou do jeito que você queria?', opcoes: [{ id: 'gostei', label: 'Ficou lindo!' }, { id: 'video_chat', label: 'Quero refazer com outras fotos' }, { id: 'humano', label: 'Falar com atendente' }] },
      ]);
    } catch (err) {
      setGerando(null);
      const motivo = String(err?.message || '').slice(0, 200);
      await mostrarRespostas([{
        tipo: 'texto',
        texto: `Não consegui terminar o vídeo. 😕${motivo ? ` ${motivo}` : ''}\n\nSuas fotos continuam aqui: dá pra tentar de novo sem mandar tudo outra vez.`,
        opcoes: [{ id: `video_gerar:${indice}`, label: 'Tentar de novo' }, { id: 'humano', label: 'Falar com atendente' }, OPCAO_CANCELAR],
      }]);
    } finally {
      ocupado.current = false;
    }
  }, [encerrar, historico, mostrarRespostas]);

  /** Botões do modo vídeo. Devolve true quando a opção era dele. */
  const responderOpcao = useCallback((opcao) => {
    const id = String(opcao?.id || '');
    if (id.startsWith('video_gerar:')) {
      // Destrava o áudio agora, no toque, antes de qualquer espera: depois do envio das fotos o
      // navegador já não deixaria — era a causa dos vídeos mudos (src/lib/audioContext.js).
      primeAudioContext();
      if (!sessaoRef.current) {
        mostrarRespostas([{ tipo: 'texto', texto: 'Esse vídeo já foi feito ou cancelado. Quer fazer outro?', opcoes: [{ id: 'video_chat', label: 'Fazer meu vídeo por aqui' }, { id: 'menu', label: 'Voltar ao menu' }] }]);
        return true;
      }
      gerar(Number(id.split(':')[1]) || 0);
      return true;
    }
    if (id === 'video_cancelar') {
      encerrar();
      mostrarRespostas([{ tipo: 'texto', texto: 'Tudo bem, cancelei o vídeo. Se quiser fazer depois, é só me chamar.', opcoes: [{ id: 'menu', label: 'Voltar ao menu' }] }]);
      return true;
    }
    return false;
  }, [encerrar, gerar, mostrarRespostas]);

  return { ativa: Boolean(sessao), gerando, iniciar, receberFotos, responderOpcao, encerrar };
}
