'use client';

import { useEffect, useState } from 'react';
import { diffDesde, tempoDecorrido, frasePeriodo, formatarDataExtenso } from '@/lib/retrospectivaTempo';

// Contador ao vivo da Retrospectiva. Antes mostrava a mesma informação três vezes (anos/meses/dias,
// relógio "e contando" e caixas DIAS/HORAS/MIN/SEG); agora é uma frase grande, um relógio que
// corre e uma linha de curiosidade.
export default function ContadorJuntos({ dataInicio, label }) {
  const [agora, setAgora] = useState(() => new Date());

  // 1 s, com cleanup obrigatório (ver .claude/rules/frontend.md).
  useEffect(() => {
    if (!dataInicio) return undefined;
    const t = setInterval(() => setAgora(new Date()), 1000);
    return () => clearInterval(t);
  }, [dataInicio]);

  const diff = diffDesde(dataInicio, agora);
  if (!diff) return null;
  const d = tempoDecorrido(dataInicio, agora);
  const pad = (n) => String(n).padStart(2, '0');

  return (
    <div className="rt-vidro rt-contador">
      <p className="rt-eyebrow">
        <span aria-hidden="true">♥</span> {label || 'Juntos há'} <span aria-hidden="true">♥</span>
      </p>
      <p className="rt-contador-frase">{frasePeriodo(diff)}</p>

      <div className="rt-contador-relogio" aria-label={`${d.horas} horas, ${d.minutos} minutos e ${d.segundos} segundos`}>
        {[
          { v: pad(d.horas), l: 'horas' },
          { v: pad(d.minutos), l: 'min' },
          { v: pad(d.segundos), l: 'seg' },
        ].map((cx, i) => (
          <div key={cx.l} style={{ display: 'contents' }}>
            {i > 0 && <span className="rt-contador-sep" aria-hidden="true">:</span>}
            <div className="rt-contador-caixa">
              <span className="rt-contador-num">{cx.v}</span>
              <span className="rt-contador-rot">{cx.l}</span>
            </div>
          </div>
        ))}
      </div>

      <p className="rt-contador-desde">desde {formatarDataExtenso(dataInicio)}</p>
      {d.totalDias > 0 && (
        <p className="rt-contador-curio">
          São <strong>{d.totalDias.toLocaleString('pt-BR')}</strong> {d.totalDias === 1 ? 'dia' : 'dias'} e{' '}
          <strong>{d.minutosTotais.toLocaleString('pt-BR')}</strong> minutos de história ✨
        </p>
      )}
    </div>
  );
}
