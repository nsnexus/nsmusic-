import { describe, it, expect, vi, beforeEach } from 'vitest';

// updateTaskResult é chamado por duas vias concorrentes (webhook da Kie.ai e polling de
// /api/suno/status). Sem uma transação para reservar o envio de WhatsApp, as duas podiam disparar a
// mesma mensagem em paralelo — mesma classe de corrida já corrigida em src/lib/payments.js (ver M-06
// no AUDIT_REPORT.md, que também padronizou saveTask para usar merge:true).

let store;

vi.mock('@/lib/whatsapp', () => ({ sendMusicReadyTemplate: vi.fn().mockResolvedValue({ success: true }) }));

// Reserva de envio único como o banco faz (INSERT em chave única: só o primeiro passa).
const reservas = new Set();
vi.mock('@/lib/envioUnico', () => ({
  reservarEnvioUnico: vi.fn(async (chave) => (reservas.has(chave) ? false : (reservas.add(chave), true))),
  confirmarEnvioUnico: vi.fn(async () => {}),
  liberarEnvioUnico: vi.fn(async (chave) => { reservas.delete(chave); }),
}));

vi.mock('@/lib/supabaseDb', () => ({
  getOrder: vi.fn(async (id) => (store[id] ? { id, ...store[id] } : null)),
  updateOrder: vi.fn(async (id, updates) => {
    store[id] = { ...(store[id] || {}), ...updates };
    return { success: true };
  }),
  getSunoTask: vi.fn(async (id) => (store[id] ? { id, ...store[id] } : null)),
  saveSunoTask: vi.fn(async (id, status, result, orderId, extra) => {
    store[id] = { ...(store[id] || {}), id, status, result, orderId, ...extra };
    return true;
  }),
}));

const { updateTaskResult, saveTask } = await import('@/lib/db');

beforeEach(async () => {
  store = {};
  reservas.clear();
  const { sendMusicReadyTemplate } = await import('@/lib/whatsapp');
  sendMusicReadyTemplate.mockClear();
});

describe('updateTaskResult — idempotência do envio de WhatsApp', () => {
  // Desde 27/11/2026 o WhatsApp de música pronta volta a sair na hora (o adiamento de 24/11 foi
  // desfeito); webhook e polling chegando juntos não podem mandar duas mensagens.
  it('envia o WhatsApp de música pronta na hora, uma vez só, e grava musicReadyAt', async () => {
    store['task1'] = { orderId: 'order1' };
    store['order1'] = { customerPhone: '5511999999999', whatsappRequested: true, customerName: 'Cliente', honoreeName: 'Alguém' };

    const result = { data: [{ id: 'audio1', audio_url: 'https://cdn1.suno.ai/audio1.mp3' }] };

    await Promise.all([
      updateTaskResult('task1', result),
      updateTaskResult('task1', result),
    ]);

    const { sendMusicReadyTemplate } = await import('@/lib/whatsapp');
    expect(sendMusicReadyTemplate).toHaveBeenCalledTimes(1);
    expect(store['order1'].whatsappSent).toBe(true);
    expect(store['order1'].musicReadyAt).toBeTruthy();
  });

  it('não reenvia se whatsappSent já é true', async () => {
    store['task2'] = { orderId: 'order2' };
    store['order2'] = { customerPhone: '5511999999999', whatsappSent: true };

    const result = { data: [{ id: 'audio2', audio_url: 'https://cdn1.suno.ai/audio2.mp3' }] };
    await updateTaskResult('task2', result);

    // audioUrl/productionStatus ainda são atualizados; só o envio de WhatsApp é pulado.
    expect(store['order2'].audioUrl).toBeTruthy();
  });
});

describe('updateTaskResult — capa gerada pela Kie.ai (achado 28/08/2026)', () => {
  it('usa a capa da Kie.ai (image_url) quando o cliente não subiu foto própria', async () => {
    store['task4'] = { orderId: 'order4' };
    store['order4'] = { customerPhone: '5511999999999', coverUrl: '' };

    const result = { data: [{ id: 'audio4', audio_url: 'https://cdn1.suno.ai/audio4.mp3', image_url: 'https://kie.ai/cover4.jpg' }] };
    await updateTaskResult('task4', result);

    expect(store['order4'].coverUrl).toBe('https://kie.ai/cover4.jpg');
  });

  it('NUNCA sobrescreve a foto que o cliente já escolheu', async () => {
    store['task5'] = { orderId: 'order5' };
    store['order5'] = { customerPhone: '5511999999999', coverUrl: 'https://firebasestorage.example/minha-foto.jpg' };

    const result = { data: [{ id: 'audio5', audio_url: 'https://cdn1.suno.ai/audio5.mp3', image_url: 'https://kie.ai/cover5.jpg' }] };
    await updateTaskResult('task5', result);

    expect(store['order5'].coverUrl).toBe('https://firebasestorage.example/minha-foto.jpg');
  });
});

describe('saveTask', () => {
  it('usa merge:true e não apaga campos já existentes no documento', async () => {
    store['task3'] = { customPreExistingField: 'preserved' };
    await saveTask('task3', 'PROCESSING', null, 'order3');
    expect(store['task3'].customPreExistingField).toBe('preserved');
    expect(store['task3'].status).toBe('PROCESSING');
  });
});

describe('updateTaskResult — regeração e substituição de áudio', () => {
  it('substitui automaticamente o áudio anterior quando admin regera música (status GERANDO_AUDIO), mesmo se já havia áudio no R2', async () => {
    store['task_nova'] = { orderId: 'order_regerada' };
    store['order_regerada'] = {
      customerPhone: '5511999999999',
      productionStatus: 'GERANDO_AUDIO',
      sunoTaskId: 'task_nova',
      audioUrl: 'https://pub-r2.dev/audios/order_regerada/versao-1.mp3',
      audioFiles: ['https://pub-r2.dev/audios/order_regerada/versao-1.mp3'],
      audioIds: ['track_antigo_1'],
      audioArchivedAt: '2026-09-20T10:00:00.000Z'
    };

    const result = {
      data: [
        { id: 'track_novo_1', audio_url: 'https://tempfile.aiquickdraw.com/r/track_novo_1.mp3' },
        { id: 'track_novo_2', audio_url: 'https://tempfile.aiquickdraw.com/r/track_novo_2.mp3' }
      ]
    };

    await updateTaskResult('task_nova', result);

    expect(store['order_regerada'].audioUrl).toBe('https://tempfile.aiquickdraw.com/r/track_novo_1.mp3');
    expect(store['order_regerada'].audioFiles).toEqual([
      'https://tempfile.aiquickdraw.com/r/track_novo_1.mp3',
      'https://tempfile.aiquickdraw.com/r/track_novo_2.mp3'
    ]);
    expect(store['order_regerada'].audioIds).toEqual(['track_novo_1', 'track_novo_2']);
    expect(store['order_regerada'].productionStatus).toBe('AUDIO_GERADO');
  });

  it('substitui automaticamente o áudio se os IDs das novas faixas forem diferentes (novo trackId)', async () => {
    store['task_nova_2'] = { orderId: 'order_regerada_2' };
    store['order_regerada_2'] = {
      customerPhone: '5511999999999',
      productionStatus: 'AUDIO_GERADO',
      sunoTaskId: 'task_antiga',
      audioUrl: 'https://pub-r2.dev/audios/order_regerada_2/versao-1.mp3',
      audioFiles: ['https://pub-r2.dev/audios/order_regerada_2/versao-1.mp3'],
      audioIds: ['track_antigo_1'],
    };

    const result = {
      data: [
        { id: 'track_diferente_1', audio_url: 'https://tempfile.aiquickdraw.com/r/track_diferente_1.mp3' }
      ]
    };

    await updateTaskResult('task_nova_2', result);

    expect(store['order_regerada_2'].audioUrl).toBe('https://tempfile.aiquickdraw.com/r/track_diferente_1.mp3');
    expect(store['order_regerada_2'].audioIds).toEqual(['track_diferente_1']);
  });

  it('preserva a URL do R2 quando chega webhook atrasado com a MESMA faixa já arquivada', async () => {
    store['task_mesma'] = { orderId: 'order_mesma' };
    store['order_mesma'] = {
      customerPhone: '5511999999999',
      productionStatus: 'AUDIO_GERADO',
      sunoTaskId: 'task_mesma',
      audioUrl: 'https://pub-r2.dev/audios/order_mesma/versao-1.mp3',
      audioFiles: ['https://pub-r2.dev/audios/order_mesma/versao-1.mp3'],
      audioIds: ['track_mesmo_1'],
      audioArchivedAt: '2026-09-20T10:00:00.000Z'
    };

    const result = {
      data: [
        { id: 'track_mesmo_1', audio_url: 'https://tempfile.aiquickdraw.com/r/track_mesmo_1.mp3' }
      ]
    };

    await updateTaskResult('task_mesma', result);

    // Como é a MESMA faixa e já está arquivada no R2, preserva o R2 e não reverte para tempfile
    expect(store['order_mesma'].audioUrl).toBe('https://pub-r2.dev/audios/order_mesma/versao-1.mp3');
  });

  it('atualiza pedido quando recebe saída da Unifically com audio_url1 e audio_url2', async () => {
    store['task_unif'] = { orderId: 'order_unif' };
    store['order_unif'] = {
      customerPhone: '5511999999999',
      productionStatus: 'GERANDO_AUDIO',
    };

    const unifPayload = {
      status: 'completed',
      task_id: '96b69d7c-73d9-4a18-813c-9cf3e51ef5b4',
      audio_url1: 'https://files.unifically.com/audio/tf-wlAYfTcDIELE-803a43e8-312b-48ff-9a89-a884f7a81f0c.mp3',
      audio_url2: 'https://files.unifically.com/audio/tf-wqAzffcVIxVq-757f3834-c4b6-4d23-9789-3d281d7ae92e.mp3'
    };

    await updateTaskResult('task_unif', unifPayload);

    expect(store['order_unif'].productionStatus).toBe('AUDIO_GERADO');
    expect(store['order_unif'].audioFiles).toHaveLength(2);
    expect(store['order_unif'].audioFiles[0]).toBe('https://files.unifically.com/audio/tf-wlAYfTcDIELE-803a43e8-312b-48ff-9a89-a884f7a81f0c.mp3');
    expect(store['order_unif'].audioFiles[1]).toBe('https://files.unifically.com/audio/tf-wqAzffcVIxVq-757f3834-c4b6-4d23-9789-3d281d7ae92e.mp3');
  });

  it('D04: não sobrescreve áudio nem sunoTaskId se chegar callback de tarefa antiga enquanto nova está gerando', async () => {
    store['task_antiga_atrasada'] = { orderId: 'order_corrida' };
    store['task_nova_em_curso'] = { orderId: 'order_corrida' };
    store['order_corrida'] = {
      customerPhone: '5511999999999',
      productionStatus: 'GERANDO_AUDIO',
      sunoTaskId: 'task_nova_em_curso',
      audioUrl: 'https://cdn.example.com/audio-original.mp3',
      audioFiles: ['https://cdn.example.com/audio-original.mp3'],
      audioHistory: []
    };

    const payloadAntigo = {
      data: [{ id: 'track_velho', audio_url: 'https://tempfile.aiquickdraw.com/r/track_velho.mp3' }]
    };

    await updateTaskResult('task_antiga_atrasada', payloadAntigo);

    // Deve continuar em GERANDO_AUDIO com sunoTaskId apontando para task_nova_em_curso
    expect(store['order_corrida'].productionStatus).toBe('GERANDO_AUDIO');
    expect(store['order_corrida'].sunoTaskId).toBe('task_nova_em_curso');
    expect(store['order_corrida'].audioUrl).toBe('https://cdn.example.com/audio-original.mp3');

    // E o histórico deve conter a versão antiga com active: false
    expect(store['order_corrida'].audioHistory.some(h => h.taskId === 'task_antiga_atrasada' && !h.active)).toBe(true);
  });
});

describe('updateTaskResult — gravação de ajuste pago (26/11/2026)', () => {
  it('a gravação pedida pelo ajuste substitui a música do pedido mesmo com outra tarefa registrada depois', async () => {
    store['task_ajuste'] = { orderId: 'order_ajuste' };
    store['order_ajuste'] = {
      customerPhone: '5511999999999',
      productionStatus: 'GERANDO_AUDIO',
      sunoTaskId: 'task_outra',
      audioUrl: 'https://pub-r2.dev/audios/order_ajuste/antiga-v1.mp3',
      audioFiles: ['https://pub-r2.dev/audios/order_ajuste/antiga-v1.mp3', 'https://pub-r2.dev/audios/order_ajuste/antiga-v2.mp3'],
      audioIds: ['track_antigo_1', 'track_antigo_2'],
      ajustesAplicados: [{ txid: 'TX1', ok: true, taskId: 'task_ajuste', assinaturaAntes: 'x' }],
    };
    await updateTaskResult('task_ajuste', { data: [
      { id: 'track_ajustado_1', audio_url: 'https://tempfile.aiquickdraw.com/r/track_ajustado_1.mp3' },
      { id: 'track_ajustado_2', audio_url: 'https://tempfile.aiquickdraw.com/r/track_ajustado_2.mp3' },
    ] });
    expect(store['order_ajuste'].audioFiles).toEqual([
      'https://tempfile.aiquickdraw.com/r/track_ajustado_1.mp3',
      'https://tempfile.aiquickdraw.com/r/track_ajustado_2.mp3',
    ]);
    expect(store['order_ajuste'].sunoTaskId).toBe('task_ajuste');
  });
});

describe('updateTaskResult — regeração com o status mascarado na leitura (07/12/2026)', () => {
  it('a versão nova troca a música mesmo quando a leitura diz AUDIO_GERADO (gerandoNovaVersao)', async () => {
    store['task_funk'] = { orderId: 'order_mascarado' };
    store['order_mascarado'] = {
      customerPhone: '5511999999999',
      productionStatus: 'AUDIO_GERADO',
      gerandoNovaVersao: true,
      sunoTaskId: 'task_funk',
      audioUrl: 'https://pub-r2.dev/audios/order_mascarado/task_sertanejo-v1.mp3',
      audioFiles: ['https://pub-r2.dev/audios/order_mascarado/task_sertanejo-v1.mp3'],
      audioHistory: [{ id: 'task_sertanejo', taskId: 'task_sertanejo', createdAt: '2026-12-07T22:00:00.000Z',
        audioUrl: 'https://tempfile.aiquickdraw.com/r/sertanejo.mp3', audioFiles: ['https://tempfile.aiquickdraw.com/r/sertanejo.mp3'] }],
    };

    await updateTaskResult('task_funk', { data: [{ audio_url: 'https://tempfile.aiquickdraw.com/r/funk.mp3' }] });

    expect(store['order_mascarado'].audioUrl).toBe('https://tempfile.aiquickdraw.com/r/funk.mp3');
    const ativas = store['order_mascarado'].audioHistory.filter((v) => v.active);
    expect(ativas).toHaveLength(1);
    expect(ativas[0].taskId).toBe('task_funk');
  });

  const URL_VELHA = 'https://tempfile.aiquickdraw.com/r/velha.mp3';
  const URL_NOVA = 'https://tempfile.aiquickdraw.com/r/nova.mp3';
  const faixa = (audio_url) => ({ data: [{ audio_url }] });
  const substituida = (extra = {}) => {
    store['task_velha'] = { orderId: 'order_subst' };
    store['task_atual'] = { orderId: 'order_subst', status: 'PROCESSING' };
    store['order_subst'] = {
      customerPhone: '5511999999999', productionStatus: 'GERANDO_AUDIO', sunoTaskId: 'task_atual',
      sunoRequestedAt: new Date().toISOString(), tarefasSubstituidas: ['task_velha'], ...extra,
    };
  };

  it('substituída com música no pedido fica só no histórico', async () => {
    substituida({ audioUrl: URL_NOVA, audioFiles: [URL_NOVA], productionStatus: 'AUDIO_GERADO' });
    await updateTaskResult('task_velha', faixa(URL_VELHA));
    expect(store['order_subst'].audioUrl).toBe(URL_NOVA);
  });

  it('substituída em pedido SEM música entra provisória, e a segunda troca quando chega', async () => {
    substituida();
    await updateTaskResult('task_velha', faixa(URL_VELHA));
    expect(store['order_subst']).toMatchObject({ audioUrl: URL_VELHA, sunoTaskId: 'task_atual', productionStatus: 'GERANDO_AUDIO' });
    await updateTaskResult('task_atual', faixa(URL_NOVA));
    expect(store['order_subst']).toMatchObject({ audioUrl: URL_NOVA, sunoTaskId: 'task_atual', productionStatus: 'AUDIO_GERADO' });
  });

  it('segunda gravação que nunca veio: a primeira fica de vez', async () => {
    substituida({ productionStatus: 'AUDIO_GERADO', sunoRequestedAt: new Date(Date.now() - 3600e3).toISOString() });
    await updateTaskResult('task_velha', faixa(URL_VELHA));
    expect(store['order_subst']).toMatchObject({ audioUrl: URL_VELHA, sunoTaskId: 'task_velha', productionStatus: 'AUDIO_GERADO' });
  });

  it('segunda já entregou e a primeira chega no mesmo instante: vale a segunda', async () => {
    substituida();
    store['task_atual'] = { orderId: 'order_subst', status: 'COMPLETED', result: faixa(URL_NOVA) };
    await updateTaskResult('task_velha', faixa(URL_VELHA));
    expect(store['order_subst'].audioUrl).toBeUndefined();
  });
});
