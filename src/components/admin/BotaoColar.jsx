'use client';

import { useEffect, useRef, useState } from 'react';
import { selecionarCampo } from '@/lib/copiarTexto';

// "Colar" da letra e das tags: troca o texto inteiro do campo pelo que está copiado, sem precisar
// selecionar tudo antes (pedido do dono 22/12/2026). Por alguns segundos vira "Desfazer".
export default function BotaoColar({ campoId, rotulo, valor, onMudar, style }) {
  const [anterior, setAnterior] = useState(null);
  const [aviso, setAviso] = useState('');
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  const depois = (fn, ms) => { clearTimeout(timer.current); timer.current = setTimeout(fn, ms); };

  const colar = async () => {
    setAviso('');
    let texto = '';
    try {
      texto = await navigator.clipboard.readText();
    } catch (err) {
      // Navegador sem permissão (ou que não deixa ler): deixa tudo selecionado para colar por cima.
      selecionarCampo(document.getElementById(campoId));
      setAviso('O navegador não deixou colar. Já selecionei tudo: segure no texto e toque em Colar.');
      depois(() => setAviso(''), 8000);
      return;
    }
    if (!texto.trim()) {
      setAviso('Não tem nenhum texto copiado.');
      depois(() => setAviso(''), 5000);
      return;
    }
    setAnterior(valor);
    onMudar(texto);
    depois(() => setAnterior(null), 10000);
  };

  const desfazer = () => {
    clearTimeout(timer.current);
    onMudar(anterior);
    setAnterior(null);
  };

  const podeDesfazer = anterior !== null;
  return (
    <>
      <button type="button" onClick={podeDesfazer ? desfazer : colar} aria-label={podeDesfazer ? `Desfazer a colagem em ${rotulo}` : `Colar em ${rotulo}, no lugar do texto atual`} style={style}>
        {podeDesfazer ? 'Desfazer' : 'Colar'}
      </button>
      {aviso && <span role="alert" style={{ flexBasis: '100%', fontSize: '0.8rem', fontWeight: 600, color: '#b45309' }}>{aviso}</span>}
    </>
  );
}
