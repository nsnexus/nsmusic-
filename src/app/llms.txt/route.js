// /llms.txt — resumo do site para assistentes de IA. Conteúdo em src/lib/llmsTxt.js.
import { montarLlmsTxt } from '@/lib/llmsTxt';

export const runtime = 'edge';

export function GET() {
  return new Response(montarLlmsTxt(), {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
