'use client';

import { useState } from 'react';
import Reveal from './Reveal';

// Quiz "Quem lembra dessa história?". O editor oferece 4 campos de resposta e os dois últimos são
// opcionais — antes, os vazios apareciam como botões em branco. Agora só entram as opções
// preenchidas, mantendo o índice original (é ele que `correta` aponta).
export default function QuizLembrancas({ quiz }) {
  const [respostas, setRespostas] = useState({});

  const perguntas = (Array.isArray(quiz) ? quiz : [])
    .map((q) => ({
      pergunta: String(q?.pergunta || '').trim(),
      correta: Number(q?.correta ?? 0),
      opcoes: (Array.isArray(q?.opcoes) ? q.opcoes : [])
        .map((texto, indice) => ({ texto: String(texto || '').trim(), indice }))
        .filter((o) => o.texto),
    }))
    .filter((q) => q.pergunta && q.opcoes.length >= 2);

  if (!perguntas.length) return null;

  const respondidas = Object.keys(respostas).length;
  const acertos = perguntas.reduce((n, q, qi) => n + (respostas[qi] === q.correta ? 1 : 0), 0);
  const terminou = respondidas === perguntas.length;

  return (
    <section className="rt-secao">
      <Reveal>
        <p className="rt-eyebrow">Brincadeira</p>
        <h2 className="rt-titulo-secao">Quem lembra dessa história?</h2>
        <p className="rt-sub">Toque na resposta certa.</p>
      </Reveal>

      <div style={{ display: 'grid', gap: '14px' }}>
        {perguntas.map((q, qi) => {
          const escolhida = respostas[qi];
          const respondida = escolhida !== undefined;
          return (
            <Reveal key={`${q.pergunta}-${qi}`} className="rt-vidro rt-quiz-card">
              <p className="rt-quiz-num">Pergunta {qi + 1} de {perguntas.length}</p>
              <p className="rt-quiz-pergunta">{q.pergunta}</p>
              <div style={{ display: 'grid', gap: '8px' }}>
                {q.opcoes.map((o) => {
                  const certa = o.indice === q.correta;
                  let estado = '';
                  if (respondida && certa) estado = ' rt-quiz-certa';
                  else if (respondida && escolhida === o.indice) estado = ' rt-quiz-errada';
                  else if (respondida) estado = ' rt-quiz-apagada';
                  return (
                    <button
                      key={o.indice}
                      type="button"
                      className={`rt-quiz-opcao${estado}`}
                      onClick={() => !respondida && setRespostas((r) => ({ ...r, [qi]: o.indice }))}
                      disabled={respondida}
                    >
                      <span>{o.texto}</span>
                      {respondida && certa && <span aria-label="resposta certa">✓</span>}
                      {respondida && !certa && escolhida === o.indice && <span aria-label="resposta errada">✕</span>}
                    </button>
                  );
                })}
              </div>
            </Reveal>
          );
        })}
      </div>

      {terminou && (
        <div className="rt-quiz-placar" role="status">
          <span className="rt-quiz-placar-num">{acertos}/{perguntas.length}</span>
          <span>
            {acertos === perguntas.length
              ? 'Acertou tudo! Ninguém conhece essa história melhor 💜'
              : acertos === 0
                ? 'Ih… vai ter que reviver tudo de novo 😅'
                : 'Quase lá! Algumas lembranças merecem ser revividas 💜'}
          </span>
        </div>
      )}
    </section>
  );
}
