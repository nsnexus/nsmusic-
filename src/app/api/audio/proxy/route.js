import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { isAllowedMediaUrl } from '@/lib/proxyAllowlist';
import { getOrder } from '@/lib/supabaseDb';
import { embedId3v2Tags } from '@/lib/mp3TagWriter';
import { isIosWebView } from '@/lib/userAgent';

export const runtime = 'edge';

// Utilitário para enriquecer o MP3 com metadados oficiais (capa, título, direitos autorais, letra)
async function aplicarTagsId3ParaDownload(audioBytes, orderId, env = {}) {
  if (!audioBytes || audioBytes.byteLength === 0) {
    return audioBytes;
  }

  try {
    let order = null;
    if (orderId) {
      try {
        order = await getOrder(orderId, env);
      } catch (e) {
        console.warn('[Audio Proxy] Falha ao carregar pedido para tags ID3:', e?.message);
      }
    }

    const currentYear = new Date().getFullYear().toString();
    const honoree = order?.honoreeName || order?.title || '';
    const trackTitle = honoree ? `Canção para ${honoree}` : 'Canção Personalizada';

    const tags = {
      title: trackTitle,
      artist: 'NS Music Studio',
      album: 'Homenagem Especial — NS Music',
      copyright: `© ${currentYear} NS Music (nsmusic.com.br). Todos os direitos reservados.`,
      year: currentYear,
      lyrics: order?.lyrics || '',
    };

    // Tenta carregar a imagem de capa (coverUrl)
    const coverUrl = order?.coverUrl;
    if (coverUrl && typeof coverUrl === 'string') {
      try {
        const r2PublicUrl = String(env?.R2_PUBLIC_URL || process.env.R2_PUBLIC_URL || '').replace(/\/+$/, '');
        let imageBytes = null;
        let imageMimeType = 'image/jpeg';

        // 1. Tenta carregar direto do R2 se for do nosso bucket
        if (r2PublicUrl && env?.nsmusic_media && coverUrl.startsWith(`${r2PublicUrl}/`)) {
          const key = coverUrl.slice(r2PublicUrl.length + 1).split('?')[0];
          const obj = await env.nsmusic_media.get(key);
          if (obj) {
            imageBytes = await obj.arrayBuffer();
            imageMimeType = obj.httpMetadata?.contentType || (key.endsWith('.png') ? 'image/png' : 'image/jpeg');
          }
        }

        // 2. Se não veio do R2, tenta buscar via fetch com timeout curto (3.5s)
        if (!imageBytes && (coverUrl.startsWith('http://') || coverUrl.startsWith('https://'))) {
          const imgRes = await fetch(coverUrl, {
            signal: AbortSignal.timeout(3500),
            headers: { 'User-Agent': 'NSMusic-AudioProxy/1.0' }
          });
          if (imgRes.ok) {
            imageBytes = await imgRes.arrayBuffer();
            const ct = imgRes.headers.get('content-type');
            if (ct && (ct.includes('png') || ct.includes('jpeg') || ct.includes('jpg'))) {
              imageMimeType = ct.split(';')[0].trim();
            }
          }
        }

        if (imageBytes && imageBytes.byteLength > 0) {
          tags.imageBytes = new Uint8Array(imageBytes);
          tags.imageMimeType = imageMimeType;
        }
      } catch (imgErr) {
        console.warn('[Audio Proxy] Não foi possível carregar foto de capa para ID3:', imgErr?.message);
      }
    }

    return embedId3v2Tags(audioBytes, tags);
  } catch (err) {
    console.warn('[Audio Proxy] Erro ao aplicar tags ID3 no download:', err?.message);
    return audioBytes;
  }
}

// Resolve o endereço real do áudio a partir do pedido, para que o cliente nunca precise receber a
// URL da CDN para tocar a música. `faixa` é o índice em audioFiles (0 = primeira versão).
async function resolveAudioUrlDoPedido(orderId, faixaRaw, env = {}) {
  try {
    const data = await getOrder(orderId, env);
    if (!data) return '';
    const arquivos = Array.isArray(data.audioFiles) ? data.audioFiles.filter(Boolean) : [];
    const indice = Number.parseInt(faixaRaw, 10);
    let resolved = '';
    if (Number.isFinite(indice) && indice >= 0 && arquivos[indice]) resolved = arquivos[indice];
    else resolved = arquivos[0] || data.audioUrl || '';

    // DEFENSIVE RECOVERY: se o banco tiver sido corrompido com a URL do proxy interno (/api/audio/proxy...),
    // recupera o arquivo autêntico do histórico (Cloudflare R2) ou reconstrói via Suno/Kie audioIds.
    if (resolved && (resolved.startsWith('/api/audio/proxy') || resolved.includes('/api/audio/proxy'))) {
      const history = data.audioHistory || data.extras?.audioHistory || [];
      for (let i = history.length - 1; i >= 0; i--) {
        const hFiles = history[i]?.audioFiles;
        if (Array.isArray(hFiles)) {
          const targetFaixa = (Number.isFinite(indice) && indice >= 0 && hFiles[indice]) ? hFiles[indice] : hFiles[0];
          if (targetFaixa && !targetFaixa.includes('/api/audio/proxy') && targetFaixa.startsWith('http')) {
            resolved = targetFaixa;
            break;
          }
        }
      }
      if ((!resolved || resolved.includes('/api/audio/proxy')) && Array.isArray(data.audioIds) && data.audioIds.length > 0) {
        const audioId = (Number.isFinite(indice) && indice >= 0 && data.audioIds[indice]) ? data.audioIds[indice] : data.audioIds[0];
        if (audioId) resolved = `https://tempfile.aiquickdraw.com/r/${audioId}.mp3`;
      }
    }

    return resolved;
  } catch (err) {
    console.warn('[Audio Proxy] Falha ao resolver áudio do pedido:', err?.message);
    return '';
  }
}

function parseByteRange(rangeHeader, totalLength) {
  if (!rangeHeader || typeof rangeHeader !== 'string' || !rangeHeader.startsWith('bytes=')) {
    return null;
  }
  const parts = rangeHeader.replace(/^bytes=/, '').split('-');
  const rawStart = parts[0]?.trim();
  const rawEnd = parts[1]?.trim();

  let start = rawStart ? parseInt(rawStart, 10) : NaN;
  let end = rawEnd ? parseInt(rawEnd, 10) : NaN;

  if (isNaN(start)) {
    if (isNaN(end)) return null;
    start = Math.max(0, totalLength - end);
    end = totalLength - 1;
  } else if (isNaN(end)) {
    end = totalLength - 1;
  }

  if (start < 0 || start >= totalLength || end < start || end >= totalLength) {
    return { invalid: true };
  }

  return { start, end };
}

export async function GET(req) {
  try {
    let env = {};
    try {
      const ctx = getRequestContext();
      if (ctx?.env) env = ctx.env;
    } catch (e) {}

    const { searchParams } = new URL(req.url);
    let rawUrl = searchParams.get('url');

    // WebView do iPhone (link aberto de dentro do WhatsApp etc.) não consegue baixar anexo e mostra
    // "Site indisponível". Nesse caso ignoramos ?download= e entregamos o áudio inline.
    const downloadSolicitado = isIosWebView(req.headers.get('user-agent')) ? null : searchParams.get('download');

    let effectiveOrderId = searchParams.get('orderId') || '';
    // Arquivo guardado no R2 em audios/<pedido>/…: o dono do áudio é esse pedido. As tags do
    // download (capa, título, letra) seguem ele, mesmo que a página tenha mandado o id de outro
    // pedido (1ª × 2ª canção na mesma página — relato do dono 19/12/2026).
    const pedidoDoArquivo = rawUrl ? (rawUrl.match(/audios\/([^\/?]+)\//)?.[1] || '') : '';
    if (!effectiveOrderId && pedidoDoArquivo) effectiveOrderId = pedidoDoArquivo;
    const pedidoDasTags = pedidoDoArquivo || effectiveOrderId;

    // Forma opaca: ?orderId=X&faixa=0, sem expor o endereço da CDN na barra de endereços nem no
    // DevTools (pedido 21/09/2026, depois de o dono ver a URL original do MP3 no inspetor).
    // O servidor resolve qual arquivo é, a partir do pedido.
    //
    // Honestidade sobre o alcance disto: a página de entrega lê o pedido direto do Firestore no
    // navegador, então `audioUrl` ainda chega ao cliente por aquele caminho. Isto tira a URL do
    // lugar ÓBVIO (o player e a aba Rede), não do documento do pedido. Fechar aquilo exigiria a
    // página parar de ler o pedido cru — mudança bem maior, ainda não feita.
    if (!rawUrl) {
      if (effectiveOrderId) {
        rawUrl = await resolveAudioUrlDoPedido(effectiveOrderId, searchParams.get('faixa'), env);
      }
    }

    if (!rawUrl) {
      return NextResponse.json({ error: 'URL do áudio é obrigatória' }, { status: 400 });
    }

    // ACHADO CRÍTICO 07/09/2026: um Worker Cloudflare não consegue dar fetch() numa URL pública
    // *.r2.dev do PRÓPRIO bucket dele — a borda da Cloudflare devolve "error code: 502" genérico
    // ANTES de chegar no nosso código (não é um erro que o try/catch abaixo consegue pegar). Todo
    // player/download de música já arquivada em R2 quebrava por causa disso — mesmo com a URL na
    // allowlist. A saída é nunca dar fetch() nessa URL: ler o objeto direto do binding
    // (env.nsmusic_media), que não passa pela rede pública nenhuma.
    const r2PublicUrl = String(env?.R2_PUBLIC_URL || process.env.R2_PUBLIC_URL || '').replace(/\/+$/, '');
    if (r2PublicUrl && env?.nsmusic_media && rawUrl.startsWith(`${r2PublicUrl}/`)) {
      const objectKey = rawUrl.slice(r2PublicUrl.length + 1).split('?')[0];
      try {
        const downloadNameR2 = downloadSolicitado;
        const rangeHeader = req.headers.get('range');
        const buildR2Headers = (httpMetadata) => {
          const headers = new Headers();
          headers.set('Content-Type', httpMetadata?.contentType || 'audio/mpeg');
          headers.set('Cache-Control', 'public, max-age=86400, must-revalidate');
          headers.set('Access-Control-Allow-Origin', '*');
          headers.set('Accept-Ranges', 'bytes');
          if (downloadNameR2) {
            const safeNameR2 = downloadNameR2.replace(/[^\w.\- ]/g, '_').slice(0, 120) || 'musica.mp3';
            headers.set('Content-Disposition', `attachment; filename="${safeNameR2}"`);
          }
          return headers;
        };

        // Streaming direto do R2 para Range (HTTP 206) sem carregar o arquivo inteiro na RAM do Worker.
        if (!downloadNameR2 && rangeHeader && typeof env.nsmusic_media.head === 'function') {
          const meta = await env.nsmusic_media.head(objectKey);
          if (meta && Number.isFinite(meta.size)) {
            const range = parseByteRange(rangeHeader, meta.size);
            if (range?.invalid) {
              return new Response(null, {
                status: 416,
                headers: {
                  'Content-Range': `bytes */${meta.size}`,
                  'Accept-Ranges': 'bytes'
                }
              });
            }
            if (range) {
              const reqLength = range.end - range.start + 1;
              const rangedObj = await env.nsmusic_media.get(objectKey, {
                range: { offset: range.start, length: reqLength }
              });
              if (rangedObj?.body) {
                const headers = buildR2Headers(rangedObj.httpMetadata || meta.httpMetadata);
                headers.set('Content-Range', `bytes ${range.start}-${range.end}/${meta.size}`);
                headers.set('Content-Length', String(reqLength));
                return new Response(rangedObj.body, { status: 206, headers });
              }
            }
          }
        }

        const obj = await env.nsmusic_media.get(objectKey);
        if (obj) {
          const headers = buildR2Headers(obj.httpMetadata);

          // Download com tags ID3 (foto de capa do cliente, título, artista, direitos autorais e letra)
          if (downloadNameR2) {
            const rawBuf = await obj.arrayBuffer();
            const taggedBytes = await aplicarTagsId3ParaDownload(rawBuf, pedidoDasTags, env);
            headers.set('Content-Length', String(taggedBytes.byteLength));
            return new Response(taggedBytes, { status: 200, headers });
          }

          // GET inicial sem Range: stream direto de obj.body com 0 MB de buffer.
          if (!rangeHeader && obj.body && Number.isFinite(obj.size)) {
            headers.set('Content-Length', String(obj.size));
            return new Response(obj.body, { status: 200, headers });
          }

          const buffer = await obj.arrayBuffer();
          const range = !downloadNameR2 ? parseByteRange(rangeHeader, buffer.byteLength) : null;

          if (range?.invalid) {
            return new Response(null, {
              status: 416,
              headers: {
                'Content-Range': `bytes */${buffer.byteLength}`,
                'Accept-Ranges': 'bytes'
              }
            });
          }

          if (range) {
            const chunk = buffer.slice(range.start, range.end + 1);
            headers.set('Content-Range', `bytes ${range.start}-${range.end}/${buffer.byteLength}`);
            headers.set('Content-Length', String(chunk.byteLength));
            return new Response(chunk, { status: 206, headers });
          }

          headers.set('Content-Length', String(buffer.byteLength));
          return new Response(buffer, { status: 200, headers });
        }
        console.warn(`[Audio Proxy] Objeto não encontrado no R2 pra key: ${objectKey}`);
      } catch (err) {
        console.warn('[Audio Proxy] Falha ao ler do binding R2, caindo pro fetch tradicional:', err?.message);
      }
      // Se chegou aqui, o binding falhou ou o objeto não existe — segue pro fluxo normal abaixo como
      // último recurso (vai falhar do mesmo jeito no fetch(), mas ao menos devolve o erro JSON usual
      // em vez do 502 cru da borda).
    }

    // Aceita um parâmetro `id` explícito com o UUID do áudio (enviado pelo frontend)
    const explicitId = searchParams.get('id') || '';

    // Extrai o ID do áudio se for um link da Suno ou contiver UUID
    let itemId = explicitId;
    if (!itemId) {
      const matchId = rawUrl.match(/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/i) || rawUrl.match(/\/([a-f0-9]{32})(?:\.mp3|\?|$)/i);
      if (matchId && matchId[1]) {
        itemId = matchId[1];
      }
    }

    // O path do musicfile.kie.ai é o UUID da faixa em base64 (confirmado 28/08/2026:
    // atob('YTYxNjU2NmQ...') === 'a616566d-5033-4c98-9354-87593cdd958b'). Isso permite reconstruir a
    // URL do tempfile.aiquickdraw.com — a MESMA faixa, servida pela outra CDN da Kie.ai — a partir de
    // uma URL do musicfile, sem depender de nada gravado no pedido.
    const uuidFromKieBase64 = (u) => {
      try {
        const path = new URL(u).pathname.replace(/^\/+/, '').replace(/\.[a-z0-9]+$/i, '');
        const decoded = atob(path);
        return /^[a-f0-9-]{36}$/i.test(decoded) ? decoded : '';
      } catch (e) {
        return '';
      }
    };

    const isUnificallyUrl = Boolean(rawUrl && rawUrl.includes('unifically.com'));

    // Lista de URLs candidatas com fallback automático (múltiplas CDNs)
    const candidates = [];
    if (rawUrl) {
      let formattedRaw = String(rawUrl).trim();

      // INCIDENTE 28/08/2026: o musicfile.kie.ai começou a responder 200 com corpo VAZIO (0 bytes)
      // para faixas que minutos antes serviam o MP3 completo — não é expiração de assinatura (que dá
      // 403), é o arquivo sumindo do CDN. O tempfile.aiquickdraw.com continua servindo a mesma faixa
      // íntegra (5 MB, verificado). Por isso o tempfile vai PRIMEIRO na lista de candidatos sempre
      // que der pra derivar o UUID, e o musicfile fica só como reserva.
      const derivedUuid = formattedRaw.includes('musicfile.kie.ai') ? uuidFromKieBase64(formattedRaw) : '';
      if (derivedUuid) {
        candidates.push(`https://tempfile.aiquickdraw.com/r/${derivedUuid}.mp3`);
        candidates.push(`https://file.aiquickdraw.com/r/${derivedUuid}.mp3`);
        candidates.push(`https://audiostream.kie.ai/stream/${derivedUuid}.mp3`);
      }
      if (itemId && !isUnificallyUrl) {
        candidates.push(`https://tempfile.aiquickdraw.com/r/${itemId}.mp3`);
        candidates.push(`https://file.aiquickdraw.com/r/${itemId}.mp3`);
        candidates.push(`https://cdn1.suno.ai/${itemId}.mp3`);
        candidates.push(`https://audiostream.kie.ai/stream/${itemId}.mp3`);
      }

      // musicfile.kie.ai fica atrás de CloudFront com assinatura por path exato — qualquer sufixo
      // extra no path (mesmo só ".mp3") quebra a assinatura e a CDN responde 403 "MissingKey"
      // (confirmado ao vivo em 28/08/2026: a MESMA URL sem sufixo respondeu 200 com Content-Type
      // audio/mp3 já correto). Nunca acrescentar ".mp3" numa URL dessa CDN — nem aqui nem em
      // src/lib/db.js (que também parou de acrescentar). Pedido antigo cuja URL já foi salva com
      // ".mp3" grudado ainda funciona: stripKieMp3Suffix tenta a versão sem sufixo primeiro.
      const stripKieMp3Suffix = (u) => (u.includes('musicfile.kie.ai') && u.endsWith('.mp3')) ? u.slice(0, -4) : u;

      // Se a URL não for um link HTTP absoluto, adiciona os domínios da Kie.ai e Suno (desde que não seja rota interna da API)
      if (!formattedRaw.startsWith('http://') && !formattedRaw.startsWith('https://')) {
        if (!formattedRaw.startsWith('/api/') && !formattedRaw.startsWith('api/')) {
          const cleanPath = formattedRaw.replace(/^\/+/, '').replace(/\.mp3$/, '');
          candidates.push(`https://musicfile.kie.ai/${cleanPath}`);
          candidates.push(`https://cdn1.suno.ai/${cleanPath}`);
          candidates.push(`https://cdn2.suno.ai/${cleanPath}`);
        }
      } else if (isAllowedMediaUrl(formattedRaw)) {
        // SSRF: só repassamos a URL absoluta ao fetch se o domínio estiver na allowlist
        // (ver A-06 no AUDIT_REPORT.md) — caso contrário, ignoramos e seguimos só com os
        // candidatos construídos a partir do itemId extraído abaixo.
        const withoutSuffix = stripKieMp3Suffix(formattedRaw);
        candidates.push(withoutSuffix);
        if (withoutSuffix !== formattedRaw) candidates.push(formattedRaw);
      }
    }

    if (itemId && !isUnificallyUrl) {
      candidates.push(`https://tempfile.aiquickdraw.com/r/${itemId}.mp3`);
      candidates.push(`https://file.aiquickdraw.com/r/${itemId}.mp3`);
      candidates.push(`https://cdn1.suno.ai/${itemId}.mp3`);
      candidates.push(`https://cdn2.suno.ai/${itemId}.mp3`);
      candidates.push(`https://audiostream.kie.ai/stream/${itemId}.mp3`);
      try {
        const b64 = btoa(itemId);
        candidates.push(`https://musicfile.kie.ai/${b64}`);
      } catch (e) {}
      candidates.push(`https://audiopipe.suno.ai/?item_id=${itemId}`);
    }

    let audioResponse = null;
    let audioBuffer = null;
    // Diagnóstico opcional (?debug=1) — nunca aparece na resposta normal. Útil pra ver, de fora,
    // qual candidato falhou e por quê, sem depender do log do Workers.
    const debugMode = searchParams.get('debug') === '1';
    const attempts = [];

    // Acima disso faz streaming em vez de bufferizar (áudio nunca chega perto disso — uma música de
    // alguns minutos em MP3 fica entre 3 e 8 MB; o teto só existe pra não estourar a memória do
    // Worker se algum candidato devolver algo fora do esperado).
    const TAMANHO_MAX_BUFFER = 20 * 1024 * 1024;

    // ORÇAMENTO DE TEMPO — corrige o 502 cru da borda (21/09/2026: "link de download que manda
    // para o WhatsApp do cliente tá dando isso aqui", com Bad Gateway e "Host Error").
    //
    // A lista de candidatos chega a ~8 URLs e cada tentativa tinha timeout de 15s. Quando a URL
    // original expira (musicfile.kie.ai é CloudFront assinado) ou a CDN não responde, o laço
    // percorre tudo em sequência: 8 × 15s passa de dois minutos, muito além do tempo que a
    // plataforma dá para a requisição. O Worker é morto ANTES de conseguir responder, e a borda
    // devolve "error code: 502" em texto cru — nem o nosso JSON de erro chegava ao cliente.
    //
    // Agora o conjunto de tentativas tem teto. Estourado o orçamento, para de tentar e devolve o
    // erro tratado, que é o que permite à tela mostrar recado e botão de suporte.
    const ORCAMENTO_TOTAL_MS = 20000;
    const TIMEOUT_POR_TENTATIVA_MS = 8000;
    const inicio = Date.now();

    // Candidatos repetidos acontecem (a mesma URL pode ser derivada por dois caminhos) e cada
    // repetição custa uma tentativa inteira do orçamento.
    const candidatosUnicos = [...new Set(candidates)];

    for (const targetUrl of candidatosUnicos) {
      const restante = ORCAMENTO_TOTAL_MS - (Date.now() - inicio);
      if (restante <= 500) {
        console.warn(`[Audio Proxy] Orçamento de tempo esgotado após ${candidatosUnicos.indexOf(targetUrl)} tentativas.`);
        if (debugMode) attempts.push({ url: targetUrl, skipped: 'orçamento de tempo esgotado' });
        break;
      }

      try {
        const res = await fetch(targetUrl, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Accept': 'audio/mpeg, audio/*, */*'
          },
          signal: AbortSignal.timeout(Math.min(TIMEOUT_POR_TENTATIVA_MS, restante))
        });

        if (res.ok && res.body) {
          const contentType = res.headers.get('content-type') || '';
          const contentLengthStr = res.headers.get('content-length');
          const contentLength = contentLengthStr ? parseInt(contentLengthStr, 10) : -1;

          if (contentLength === 0) {
            if (debugMode) attempts.push({ url: targetUrl, status: res.status, skipped: 'content-length 0' });
            continue;
          }

          if (contentType.includes('audio') || contentType.includes('octet-stream') || targetUrl.endsWith('.mp3')) {
            // Achado 04/09/2026: o esquema anterior só conferia se o PRIMEIRO chunk não vinha vazio
            // (resolvia o incidente de 28/08, corpo totalmente vazio) — mas nunca verificava se o
            // corpo TERMINAVA de verdade. Se a conexão de origem cortasse no meio (arquivo ainda
            // sendo processado do lado da Kie.ai), o Worker repassava só o pedaço recebido, sem erro
            // nenhum: o <audio> tocava um trecho e parava ("não toca tudo"), e o MESMO arquivo curto
            // enviado como áudio pelo WhatsApp saía mudo (o app tenta recodificar pra Opus e falha
            // num MP3 truncado — como documento, sem recodificar, tocava normal).
            //
            // Agora bufferiza a resposta inteira (arrayBuffer espera o corpo completo — se a conexão
            // cair no meio, REJEITA em vez de devolver parcial) e, quando a origem informou
            // Content-Length, confere que o tamanho batido é exatamente esse. Corpo maior que
            // TAMANHO_MAX_BUFFER (nunca deveria acontecer com áudio de verdade) descarta esse
            // candidato e segue pro próximo da lista, sem tentar bufferizar algo grande demais.
            if (contentLength > TAMANHO_MAX_BUFFER) {
              if (debugMode) attempts.push({ url: targetUrl, status: res.status, skipped: `maior que o teto de buffer (${contentLength} bytes)` });
              continue;
            }

            let buf;
            try {
              buf = await res.arrayBuffer();
            } catch (err) {
              if (debugMode) attempts.push({ url: targetUrl, error: `conexão cortada no meio do download: ${err?.message || 'erro desconhecido'}` });
              continue;
            }

            if (!buf || buf.byteLength === 0) {
              if (debugMode) attempts.push({ url: targetUrl, status: res.status, skipped: 'corpo vazio' });
              continue;
            }

            if (contentLength > 0 && buf.byteLength !== contentLength) {
              console.warn(`[Audio Proxy] Arquivo truncado de ${targetUrl}: recebido ${buf.byteLength} de ${contentLength} bytes esperados.`);
              if (debugMode) attempts.push({ url: targetUrl, status: res.status, skipped: `truncado: ${buf.byteLength}/${contentLength} bytes` });
              continue;
            }

            audioBuffer = buf;
            audioResponse = res;
            if (debugMode) attempts.push({ url: targetUrl, status: res.status, used: true, bytes: buf.byteLength });
            break;
          }

          if (debugMode) attempts.push({ url: targetUrl, status: res.status, skipped: `content-type inesperado: ${contentType}` });
          continue;
        }

        if (debugMode) attempts.push({ url: targetUrl, status: res.status, skipped: 'resposta não-ok ou sem corpo' });
      } catch (err) {
        console.warn(`[Audio Proxy] Falha ao buscar de ${targetUrl}:`, err?.message);
        if (debugMode) attempts.push({ url: targetUrl, error: err?.message || 'erro desconhecido' });
      }
    }

    if (!audioResponse || !audioBuffer) {
      return NextResponse.json(
        debugMode
          ? { error: 'Não foi possível carregar o áudio de nenhuma fonte', attempts }
          : { error: 'Não foi possível carregar o áudio de nenhuma fonte' },
        { status: 502 }
      );
    }

    const headers = new Headers();
    headers.set('Content-Type', audioResponse.headers.get('content-type') || 'audio/mpeg');
    // 1 dia com revalidação, não mais 1 ano "immutable" (incidente 28/08/2026): quando a CDN de
    // origem devolveu 200 com corpo vazio, esse cabeçalho fez o navegador do cliente guardar o
    // arquivo VAZIO por um ano — a prévia continuava quebrada mesmo depois da origem voltar ao
    // normal, e não havia como invalidar remotamente. O ganho de banda de cachear por um ano não
    // compensa o risco de congelar uma resposta ruim no navegador de quem já pagou.
    headers.set('Cache-Control', 'public, max-age=86400, must-revalidate');
    headers.set('Access-Control-Allow-Origin', '*');
    headers.set('Accept-Ranges', 'bytes');

    // ?download=<nome> faz o navegador BAIXAR em vez de tocar. Sem isso, quando o download pelo
    // JavaScript falha por qualquer motivo, o fallback (abrir a URL numa aba) só abre o player — foi
    // o que o cliente viu ao clicar em "Baixar" depois de pagar. Com Content-Disposition o download
    // acontece mesmo por link direto, sem depender de baixar o arquivo inteiro na memória da aba.
    const downloadName = downloadSolicitado;
    if (downloadName) {
      // Só ASCII seguro no filename: acento/emoji em cabeçalho HTTP quebra a resposta inteira.
      const safeName = downloadName.replace(/[^\w.\- ]/g, '_').slice(0, 120) || 'musica.mp3';
      headers.set('Content-Disposition', `attachment; filename="${safeName}"`);

      // Embute tags ID3 (foto de capa, direitos autorais, artista, título) se for download
      if (audioBuffer) {
        audioBuffer = await aplicarTagsId3ParaDownload(audioBuffer, pedidoDasTags, env);
      }
    }

    const rangeHeader = req.headers.get('range');
    const range = !downloadName ? parseByteRange(rangeHeader, audioBuffer.byteLength) : null;

    if (range?.invalid) {
      return new Response(null, {
        status: 416,
        headers: {
          'Content-Range': `bytes */${audioBuffer.byteLength}`,
          'Accept-Ranges': 'bytes'
        }
      });
    }

    if (range) {
      const chunk = audioBuffer.slice(range.start, range.end + 1);
      headers.set('Content-Range', `bytes ${range.start}-${range.end}/${audioBuffer.byteLength}`);
      headers.set('Content-Length', String(chunk.byteLength));
      return new Response(chunk, {
        status: 206,
        headers
      });
    }

    // Do buffer de verdade, não do header da origem — já bufferizamos o corpo inteiro acima, então
    // isso é o tamanho real entregue (mais confiável que confiar de novo num header).
    headers.set('Content-Length', String(audioBuffer.byteLength));

    return new Response(audioBuffer, {
      status: 200,
      headers
    });

  } catch (error) {
    console.error("Erro no Proxy de Áudio:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
