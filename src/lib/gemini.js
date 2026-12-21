import { GoogleGenerativeAI } from '@google/generative-ai';

// Modelo da COMPOSIÇÃO DA LETRA (o produto em si — site e agente do WhatsApp usam este caminho).
// Atualizado para gpt-6-luna (família GPT-6 da OpenAI lançada em setembro/2026).
const LYRICS_MODEL = process.env.OPENAI_LYRICS_MODEL || 'gpt-6-luna';

/**
 * Executes a prompt using OpenAI (ChatGPT) as PRIMARY engine, 
 * with automatic failover to Gemini and fallback models.
 * 
 * @param {string} prompt The text prompt to send to AI
 * @returns {Promise<string>} The generated text
 */
export async function runGeminiWithFailover(prompt, env = {}) {
  let lastError = null;

  // 1. PRIMÁRIO: Tenta a API da OpenAI primeiro se configurada
  // Chave do Edge (getRequestContext().env) primeiro: no webhook dos chips o process.env pode vir vazio.
  const openAiKey = env?.OPENAI_API_KEY || process.env.OPENAI_API_KEY;
  if (openAiKey && openAiKey.trim().length > 0) {
    const maxOpenAiAttempts = 3;
    for (let attempt = 1; attempt <= maxOpenAiAttempts; attempt++) {
      try {
        console.log(`Iniciando composição via OpenAI (${LYRICS_MODEL}), tentativa ${attempt}/${maxOpenAiAttempts}...`);
        const openAiRes = await fetch("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${openAiKey.trim()}`
          },
          body: JSON.stringify({
            model: LYRICS_MODEL,
            messages: [
              {
                role: "system",
                content: "Você é um compositor e letrista profissional premiado de música brasileira. REGRA ABSOLUTA E CRÍTICA DE FORMATO: Sua resposta deve conter EXCLUSIVAMENTE o texto da letra da música. É ESTRITAMENTE PROIBIDO incluir qualquer tipo de conversa, saudação, observação, nota de rodapé ou mensagem de cortesia (como 'As alterações foram feitas...', 'Espero que goste', 'Ajustei o refrão', etc.). Retorne APENAS a letra."
              },
              { role: "user", content: prompt }
            ],
            // gpt-5 e gpt-6 não aceitam temperature customizada (400)
            ...((LYRICS_MODEL.startsWith('gpt-5') || LYRICS_MODEL.startsWith('gpt-6')) ? {} : { temperature: 0.7 })
          }),
          signal: AbortSignal.timeout(30000)
        });

        if (openAiRes.ok) {
          const data = await openAiRes.json();
          const lyrics = data.choices[0]?.message?.content?.trim();
          if (lyrics) {
            console.log("Sucesso na geração utilizando OpenAI ChatGPT!");
            return sanitizeLyrics(lyrics);
          }
          lastError = new Error('OpenAI respondeu sem conteúdo utilizável.');
          break; // resposta ok mas vazia não é transitório — não adianta repetir
        }

        const errText = await openAiRes.text().catch(() => '');
        lastError = new Error(`OpenAI error ${openAiRes.status}: ${errText}`);
        // Só erros transitórios (5xx, 429 rate limit) valem retry; 4xx definitivo (ex: 401, 400)
        // não muda tentando de novo.
        if (openAiRes.status < 500 && openAiRes.status !== 429) {
          console.warn("Aviso: OpenAI retornou erro definitivo, sem retry:", lastError.message);
          break;
        }
        console.warn(`Aviso: OpenAI retornou erro transitório (tentativa ${attempt}/${maxOpenAiAttempts}):`, lastError.message);
      } catch (openAiErr) {
        // Timeout (AbortError) ou falha de rede (TypeError) são transitórios — vale tentar de novo.
        lastError = openAiErr;
        console.warn(`Aviso: Exceção ao conectar à OpenAI (tentativa ${attempt}/${maxOpenAiAttempts}):`, openAiErr.message || openAiErr);
      }

      if (attempt < maxOpenAiAttempts) {
        await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
      }
    }
  }

  // 2. SECUNDÁRIO (FALLBACK): Tenta o Google Gemini com rotação de chaves e modelos válidos
  const keysString = env?.GEMINI_API_KEYS || process.env.GEMINI_API_KEYS || env?.GEMINI_API_KEY || process.env.GEMINI_API_KEY || '';
  const keys = keysString.split(',').map(k => k.trim()).filter(Boolean);

  if (keys.length > 0) {
    const validModels = ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-flash-latest'];

    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      for (const modelName of validModels) {
        try {
          const genAI = new GoogleGenerativeAI(key);
          const model = genAI.getGenerativeModel({ 
            model: modelName,
            systemInstruction: "REGRA ABSOLUTA: Retorne APENAS E EXCLUSIVAMENTE o texto da letra da música. NUNCA adicione mensagens de cortesia, explicações, notas ou cumprimentos de revisão (ex: 'As alterações foram feitas...', 'Espero que goste')."
          });
          // O SDK do Gemini não expõe um timeout nativo (nem aceita AbortSignal aqui) — sem isso,
          // uma chamada lenta travava a função inteira até o Edge Runtime matar a requisição sozinho,
          // sem sequer chegar a tentar o próximo modelo/chave de fallback abaixo. Promise.race impõe
          // um limite de tempo por tentativa para que o loop sempre continue.
          const timeoutPromise = new Promise((_, reject) =>
            setTimeout(() => reject(new Error(`Timeout ao chamar Gemini (${modelName})`)), 20000)
          );
          const result = await Promise.race([model.generateContent(prompt), timeoutPromise]);
          const response = await result.response;
          const text = response.text();
          
          if (text) {
            console.log(`Sucesso na geração utilizando a chave Gemini index ${i} e modelo ${modelName}`);
            return sanitizeLyrics(text);
          }
        } catch (err) {
          console.warn(`Aviso: Falha na chave Gemini index ${i} (modelo ${modelName}):`, err.message || err);
          lastError = err;
        }
      }
    }
  }

  throw new Error(`Falha nos serviços de composição. Último erro: ${lastError ? lastError.message : 'Verifique suas chaves de API da OpenAI ou Gemini'}`);
}

/**
 * Executa um prompt pedindo resposta em JSON estruturado — usado pelo agente conversacional do
 * WhatsApp (src/lib/whatsappAgent.js) pra extrair dados da conversa + gerar a resposta em persona
 * na mesma chamada. Mesmo padrão de failover do runGeminiWithFailover (OpenAI primário, Gemini com
 * rotação de chaves como fallback), mas sem o systemInstruction/sanitizeLyrics específicos de letra.
 *
 * @param {string} systemPrompt Instruções fixas (persona, formato do JSON esperado)
 * @param {string} userPrompt Contexto variável (histórico, campos já conhecidos, mensagem atual)
 * @param {object} env Variáveis de ambiente do Edge Runtime (getRequestContext().env)
 * @returns {Promise<object>} Objeto já parseado do JSON retornado pela IA
 */
export async function runJsonCompletion(systemPrompt, userPrompt, env = {}) {
  let lastError = null;

  const openAiKey = (env.OPENAI_API_KEY || process.env.OPENAI_API_KEY || '').trim();
  if (openAiKey) {
    try {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${openAiKey}`,
        },
        body: JSON.stringify({
          // gpt-5.6-luna só nesta função — é a conversa AO VIVO com o cliente no WhatsApp, onde o
          // tom decide a venda. Comparado em teste real (03/09/2026, mesma conversa simulada nos
          // três): gpt-4o-mini saía de call center ("Que fofo!", "Ótima escolha!"), empilhava 3
          // perguntas por mensagem e nunca fechava; gpt-4o melhorou mas ainda escorregava no
          // elogio genérico; luna citou o detalhe concreto do cliente ("criou vocês cinco vendendo
          // picolé na praia") e fechou sozinha — e ainda custa uma fração do 4o.
          //
          // Atualizado para gpt-6-luna
          model: process.env.OPENAI_AGENT_MODEL || 'gpt-6-luna',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          response_format: { type: 'json_object' },
        }),
        signal: AbortSignal.timeout(20000),
      });

      if (res.ok) {
        const data = await res.json();
        const text = data.choices?.[0]?.message?.content;
        if (text) return JSON.parse(text);
        lastError = new Error('OpenAI respondeu sem conteúdo utilizável.');
      } else {
        const errText = await res.text().catch(() => '');
        lastError = new Error(`OpenAI error ${res.status}: ${errText}`);
      }
    } catch (err) {
      lastError = err;
      console.warn('[gemini] Falha OpenAI (JSON):', err.message || err);
    }
  }

  const keysString = env.GEMINI_API_KEYS || process.env.GEMINI_API_KEYS || env.GEMINI_API_KEY || process.env.GEMINI_API_KEY || '';
  const keys = keysString.split(',').map((k) => k.trim()).filter(Boolean);
  const validModels = ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-flash-latest'];

  for (const key of keys) {
    for (const modelName of validModels) {
      try {
        const genAI = new GoogleGenerativeAI(key);
        const model = genAI.getGenerativeModel({
          model: modelName,
          systemInstruction: systemPrompt,
          generationConfig: { responseMimeType: 'application/json' },
        });
        const timeoutPromise = new Promise((_, reject) =>
          setTimeout(() => reject(new Error(`Timeout ao chamar Gemini (${modelName})`)), 15000)
        );
        const result = await Promise.race([model.generateContent(userPrompt), timeoutPromise]);
        const text = result.response.text();
        if (text) return JSON.parse(text);
      } catch (err) {
        lastError = err;
        console.warn(`[gemini] Falha Gemini JSON (modelo ${modelName}):`, err.message || err);
      }
    }
  }

  throw new Error(`Falha ao gerar resposta JSON. Último erro: ${lastError ? lastError.message : 'nenhum provedor de IA configurado'}`);
}

/**
 * Executa um prompt pedindo texto puro (sem formatação rígida de letra de música ou JSON) —
 * ideal para sugestões de histórias, cartas ou descrições personalizadas.
 *
 * @param {string} systemPrompt Instruções de persona e formato
 * @param {string} userPrompt Dados da homenagem e diretrizes
 * @param {object} env Variáveis de ambiente opcionais
 * @returns {Promise<string>} O texto gerado
 */
export async function runTextCompletion(systemPrompt, userPrompt, env = {}) {
  let lastError = null;

  const openAiKey = (env.OPENAI_API_KEY || process.env.OPENAI_API_KEY || '').trim();
  if (openAiKey) {
    try {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${openAiKey}`,
        },
        body: JSON.stringify({
          model: process.env.OPENAI_AGENT_MODEL || 'gpt-6-luna',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          ...((process.env.OPENAI_AGENT_MODEL || 'gpt-6-luna').startsWith('gpt-5') || (process.env.OPENAI_AGENT_MODEL || 'gpt-6-luna').startsWith('gpt-6') ? {} : { temperature: 0.7 })
        }),
        signal: AbortSignal.timeout(20000),
      });

      if (res.ok) {
        const data = await res.json();
        const text = data.choices?.[0]?.message?.content?.trim();
        if (text) {
          return text.replace(/^["'“”]+|["'“”]+$/g, '').trim();
        }
        lastError = new Error('OpenAI respondeu sem conteúdo utilizável.');
      } else {
        const errText = await res.text().catch(() => '');
        lastError = new Error(`OpenAI error ${res.status}: ${errText}`);
      }
    } catch (err) {
      lastError = err;
      console.warn('[gemini] Falha OpenAI (Texto):', err.message || err);
    }
  }

  const keysString = env.GEMINI_API_KEYS || process.env.GEMINI_API_KEYS || env.GEMINI_API_KEY || process.env.GEMINI_API_KEY || '';
  const keys = keysString.split(',').map((k) => k.trim()).filter(Boolean);
  const validModels = ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-flash-latest'];

  for (const key of keys) {
    for (const modelName of validModels) {
      try {
        const genAI = new GoogleGenerativeAI(key);
        const model = genAI.getGenerativeModel({
          model: modelName,
          systemInstruction: systemPrompt,
        });
        const timeoutPromise = new Promise((_, reject) =>
          setTimeout(() => reject(new Error(`Timeout ao chamar Gemini (${modelName})`)), 15000)
        );
        const result = await Promise.race([model.generateContent(userPrompt), timeoutPromise]);
        const text = result.response.text()?.trim();
        if (text) {
          return text.replace(/^["'“”]+|["'“”]+$/g, '').trim();
        }
      } catch (err) {
        lastError = err;
        console.warn(`[gemini] Falha Gemini Texto (modelo ${modelName}):`, err.message || err);
      }
    }
  }

  throw new Error(`Falha ao gerar texto. Último erro: ${lastError ? lastError.message : 'nenhum provedor de IA configurado'}`);
}

function sanitizeLyrics(rawLyrics) {
  if (!rawLyrics) return '';
  let cleaned = rawLyrics.trim();

  // Remove aspas triplas ou blocos markdown de código (ex: ```, """)
  cleaned = cleaned.replace(/^```[a-z]*/gmi, '').replace(/```$/gmi, '').replace(/^"""/gmi, '').replace(/"""$/gmi, '').trim();

  // Encontra a primeira ocorrência de seção em colchetes
  const firstSectionIndex = cleaned.search(/\[(Verso|Intro|Pré-Refrão|Pre-Refrao|Refrão|Refrao|Ponte|Outro|Final)/i);
  if (firstSectionIndex > 0) {
    cleaned = cleaned.substring(firstSectionIndex).trim();
  }

  // Remove qualquer nota explicativa no final (ex: "Essa versão...", "Nota:", "As alterações...")
  const lastSectionRegex = /(\[Refrão Final\]|\[Refrao Final\]|\[Refrão\]|\[Refrao\]|\[Outro\]|\[Final\])/i;
  const matches = [...cleaned.matchAll(new RegExp(lastSectionRegex, 'gi'))];
  if (matches.length > 0) {
    const lastMatch = matches[matches.length - 1];
    const lastIndex = lastMatch.index;
    const afterLast = cleaned.substring(lastIndex);
    const noteMatch = afterLast.match(/\n\n+(Essa versão|Nota:|Observação:|Espero que|Aqui está|As alterações|Ajustes|Qualquer|Espero ter|Comentário|Solicitação|Versão|Tudo pronto|Segue|Espero|Qualquer dúvida|Atenciosamente)/i);
    if (noteMatch) {
      cleaned = cleaned.substring(0, lastIndex + noteMatch.index).trim();
    }
  }

  // Remove qualquer linha ou parágrafo que comece ou contenha termos conversacionais típicos de IA
  cleaned = cleaned.replace(/\n\n*(As alterações|Ajustes? realizado|Espero que|Nota:|Observação:|Qualquer dúvida|Tudo pronto|Segue a letra|Esta versão).*$/gsi, '').trim();

  return cleaned;
}
