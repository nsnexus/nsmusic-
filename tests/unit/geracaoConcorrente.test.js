import { describe, it, expect } from 'vitest';
import { buildOrderAudioHistory, appendAudioHistory, segmentoDoArquivo } from '@/lib/audioHistory';
import { tarefasSubstituidasAoIniciar } from '@/lib/suno';
import { mapSupabaseOrderToFirestore, mapOrderUpdatesToSupabase, mapFirestoreOrderToSupabase } from '@/lib/supabaseSync';

// Caso real NS-MXDSWQXX-1443-2026 (07/12/2026): o painel mostrava uma "Versão 3" com o mesmo áudio
// da Versão 2 logo depois de pedir uma geração nova — a música nova ainda nem tinha chegado.
const R2 = 'https://pub-x.r2.dev/audios/ORD1';
const T_SERTANEJO = '9f0eae347e385fbf70145afe82f58fe0';
const T_FUNK = 'e435b19bfa62349c20cebbc24b4fe3d7';
const T_PENDENTE = '407ad96fec8e4acb60bc59d3bf00bb23';

const historicoSalvo = [
  { id: T_FUNK, version: 2, taskId: T_FUNK, createdAt: '2026-12-07T23:23:49.631Z', source: 'generation', tags: 'brazilian funk',
    audioUrl: 'https://cdn.raw.com/r/d8a33f78-da24-483e-9e35-21031fc58b85.mp3',
    audioFiles: ['https://cdn.raw.com/r/d8a33f78-da24-483e-9e35-21031fc58b85.mp3', 'https://cdn.raw.com/r/e4cbe243-388d-4ce6-a878-222843567e78.mp3'] },
  { id: T_SERTANEJO, version: 1, taskId: T_SERTANEJO, createdAt: '2026-12-07T22:03:22.112Z', source: 'generation', tags: 'sertanejo',
    audioUrl: 'https://cdn.raw.com/r/e3b60b61-c8bb-4bee-9180-f8f4b8da568d.mp3',
    audioFiles: ['https://cdn.raw.com/r/e3b60b61-c8bb-4bee-9180-f8f4b8da568d.mp3'] },
];

function pedidoDoCaso(extra = {}) {
  return {
    id: 'ORD1',
    sunoTaskId: T_PENDENTE,
    sunoPrompt: 'Brazilian funk pancadão',
    productionStatus: 'AUDIO_GERADO',
    gerandoNovaVersao: true,
    audioArchivedAt: '2026-12-07T23:23:55.453Z',
    audioFiles: [`${R2}/${T_FUNK}-v1.mp3`, `${R2}/${T_FUNK}-v2.mp3`],
    audioHistory: historicoSalvo,
    ...extra,
  };
}

describe('histórico de versões — sem versão fantasma', () => {
  it('reconhece a cópia arquivada como a mesma versão da tarefa (não cria "Versão 3")', () => {
    const h = buildOrderAudioHistory(pedidoDoCaso(), []);
    expect(h).toHaveLength(2);
    const ativa = h.find((v) => v.active);
    expect(ativa.taskId).toBe(T_FUNK);
    expect(ativa.audioFiles).toEqual([`${R2}/${T_FUNK}-v1.mp3`, `${R2}/${T_FUNK}-v2.mp3`]);
    expect(h.some((v) => v.taskId === T_PENDENTE)).toBe(false);
  });

  it('também reconhece arquivo nomeado pelo id da faixa', () => {
    const h = buildOrderAudioHistory(pedidoDoCaso({
      audioFiles: [`${R2}/d8a33f78-da24-483e-9e35-21031fc58b85-v1.mp3`],
    }), []);
    expect(h).toHaveLength(2);
    expect(h.find((v) => v.active).taskId).toBe(T_FUNK);
  });

  it('áudio desconhecido durante uma geração não leva o rótulo nem as tags da tarefa pendente', () => {
    const h = buildOrderAudioHistory(pedidoDoCaso({ audioFiles: ['https://outro.cdn/x.mp3'] }), []);
    const atual = h.find((v) => v.source === 'order_current');
    expect(atual.taskId).toBeNull();
    expect(atual.tags).toBe('');
    expect(h.filter((v) => v.active)).toHaveLength(1);
  });

  it('fora de geração, mantém o comportamento antigo (rótulo pela tarefa do pedido)', () => {
    const h = buildOrderAudioHistory({ audioUrl: 'https://cdn.example.com/a.mp3', sunoTaskId: 'task_1', sunoPrompt: 'Pop' }, []);
    expect(h[0].taskId).toBe('task_1');
    expect(h[0].tags).toBe('Pop');
  });

  it('callback repetido com o mesmo áudio não vira versão nova', () => {
    const base = buildOrderAudioHistory(pedidoDoCaso({ gerandoNovaVersao: false, sunoTaskId: T_FUNK }), []);
    const tracks = [
      { audio_url: `${R2}/${T_FUNK}-v1.mp3` },
      { audio_url: `${R2}/${T_FUNK}-v2.mp3` },
    ];
    const depois = appendAudioHistory({ ...pedidoDoCaso({ gerandoNovaVersao: false, sunoTaskId: T_FUNK }) }, tracks, T_FUNK, 'suno');
    expect(depois).toHaveLength(base.length);
    expect(depois.filter((v) => v.active)).toHaveLength(1);
  });

  it('segmentoDoArquivo lê o nome do arquivo arquivado', () => {
    expect(segmentoDoArquivo(`${R2}/${T_FUNK}-v2.mp3?x=1`)).toBe(T_FUNK);
    expect(segmentoDoArquivo('https://cdn.raw.com/r/abc.mp3')).toBeNull();
  });
});

describe('tarefas substituídas ao iniciar uma geração', () => {
  it('marca a tarefa que ainda estava gerando', () => {
    const r = tarefasSubstituidasAoIniciar({ productionStatus: 'GERANDO_AUDIO', sunoTaskId: 'a', audioHistory: [] }, 'b');
    expect(r).toEqual(['a']);
  });

  it('vale também quando a leitura mascara o status (pedido que já tem música)', () => {
    const r = tarefasSubstituidasAoIniciar({ productionStatus: 'AUDIO_GERADO', gerandoNovaVersao: true, sunoTaskId: 'a' }, 'b');
    expect(r).toEqual(['a']);
  });

  it('não marca a tarefa anterior que já entregou música', () => {
    const r = tarefasSubstituidasAoIniciar({ productionStatus: 'GERANDO_AUDIO', sunoTaskId: T_FUNK, audioHistory: historicoSalvo }, T_PENDENTE);
    expect(r).toBeNull();
  });

  it('não marca nada quando não havia geração em andamento', () => {
    expect(tarefasSubstituidasAoIniciar({ productionStatus: 'AUDIO_GERADO', sunoTaskId: 'a' }, 'b')).toBeNull();
    expect(tarefasSubstituidasAoIniciar({ productionStatus: 'GERANDO_AUDIO', sunoTaskId: 'b' }, 'b')).toBeNull();
  });
});

describe('gerandoNovaVersao — calculado na leitura, nunca gravado', () => {
  it('a leitura sinaliza a regeração que o status mascarado esconde', () => {
    const o = mapSupabaseOrderToFirestore({ id: 'x', production_status: 'GERANDO_AUDIO', audio_url: 'https://a/b.mp3' });
    expect(o.productionStatus).toBe('AUDIO_GERADO');
    expect(o.gerandoNovaVersao).toBe(true);
    const pronto = mapSupabaseOrderToFirestore({ id: 'x', production_status: 'AUDIO_GERADO', audio_url: 'https://a/b.mp3' });
    expect(pronto.gerandoNovaVersao).toBe(false);
  });

  it('não vai para o banco nem pelo extras', () => {
    const upd = mapOrderUpdatesToSupabase({ gerandoNovaVersao: true, lyrics: 'x' });
    expect(JSON.stringify(upd)).not.toContain('gerandoNovaVersao');
    const full = mapFirestoreOrderToSupabase('x', { gerandoNovaVersao: true, customerName: 'A' });
    expect(JSON.stringify(full)).not.toContain('gerandoNovaVersao');
  });
});
