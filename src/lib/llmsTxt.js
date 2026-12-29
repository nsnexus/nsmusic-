// Conteúdo do /llms.txt (rota em src/app/llms.txt/route.js) — resumo do site para assistentes de IA (ChatGPT, Claude, Gemini, Perplexity).
//
// Gerado no servidor a partir do catálogo de preços (src/lib/pricing.js) e da lista de ocasiões
// (src/lib/ocasioes.js), para nunca mais divergir do site: o arquivo estático antigo dizia
// "Música + Vídeo R$ 16,89" e "Pagamento via Pix" quando o combo era R$ 16,90 e já havia cartão.
// Regra do conteúdo: só fato verificável do produto. Nada de depoimento ou número inventado.
import { getPriceForSku } from '@/lib/pricing';
import { ocasioes } from '@/lib/ocasioes';
import { SITE_URL } from '@/lib/siteUrl';

const reais = (sku) => `R$ ${getPriceForSku(sku).toFixed(2).replace('.', ',')}`;

export function montarLlmsTxt() {
  const base = SITE_URL;
  const linksOcasioes = ocasioes
    .map((o) => `- [${o.titulo.replace(' Personalizada com IA', '').replace(' com IA', '')}](${base}/${o.slug}): ${o.descricao}`)
    .join('\n');

  return `# NS Music

> Estúdio brasileiro que cria músicas personalizadas com inteligência artificial a partir da
> história que o cliente conta. Pedido feito inteiramente pelo site, sem cadastro obrigatório.
> A música fica pronta em cerca de 2 a 3 minutos e o cliente ouve uma prévia de 60 segundos antes
> de pagar. A partir de ${reais('audio_only')}, pagamento por Pix ou cartão de crédito.

## Resposta rápida

- **O que é:** música personalizada com o nome, as lembranças e a história de quem vai receber.
- **Preço:** ${reais('audio_only')} por 2 versões completas em MP3 HD (mesma letra, arranjos diferentes).
- **Prazo:** cerca de 2 a 3 minutos, direto no site.
- **Ouvir antes de pagar:** sim, prévia grátis de 60 segundos das duas versões.
- **Pagamento:** Pix ou cartão de crédito (Google Pay quando disponível). Sem assinatura.
- **Entrega:** download em MP3 HD na página do pedido, sem limite de vezes, e link no WhatsApp.
- **Site:** ${base}/criar

## Como funciona

1. **Conte a história.** Para quem é, a ocasião, os momentos marcantes, nomes e frases que não
   podem faltar. Escolha estilo musical (mais de 25, como sertanejo, pop, gospel, MPB, forró,
   samba, pagode, reggae, rock, funk, piseiro, infantil e Natal), clima e voz (masculina, feminina
   ou dueto).
2. **Revise a letra.** A IA escreve a letra a partir da história; o cliente lê e ajusta antes de
   gerar o áudio.
3. **Ouça a prévia e decida.** O pagamento libera as músicas completas em MP3 HD.

Depois de pronta, o atendimento do site faz ajustes de letra ou troca de ritmo por ${reais('ajuste_musica')}.

## Produtos e preços

| Produto | Preço | O que é |
|---|---|---|
| Música personalizada | ${reais('audio_only')} | 2 versões completas em MP3 HD, com letra exclusiva |
| Música + Vídeo | ${reais('combo')} | A música e o Vídeo Homenagem juntos |
| Vídeo Homenagem | ${reais('video_addon')} | Slideshow vertical com 10 a 20 fotos sincronizadas com a música |
| Carta Virtual | ${reais('carta_addon')} | Carta escrita a partir da mesma história, com página própria |
| Retrospectiva | ${reais('retrospectiva_addon')} | Página com linha do tempo de fotos e a música tocando |
| Playback (instrumental) | ${reais('playback_addon')} | A mesma música sem voz, para cantar junto |

## Para quais ocasiões

${linksOcasioes}

## Perguntas frequentes

**Quanto custa uma música personalizada?**
${reais('audio_only')}, com 2 versões completas em MP3 HD.

**Em quanto tempo fica pronta?**
Cerca de 2 a 3 minutos depois que o cliente envia a história.

**Preciso pagar para ouvir?**
Não. A prévia de 60 segundos das duas versões é grátis; o pagamento libera as músicas completas.

**Aceita cartão?**
Sim. Pix ou cartão de crédito, direto no site.

**A música cita o nome da pessoa?**
Sim. Nomes, apelidos e detalhes contados pelo cliente entram na letra, que ele revisa antes.

**Preciso criar conta?**
Não. Criar conta serve só para reencontrar as músicas depois, em "Minhas Músicas".

## Links

- [Página inicial](${base}/)
- [Criar minha música](${base}/criar)
- [Quanto custa uma música personalizada](${base}/quanto-custa-uma-musica-personalizada)
- [Termos de uso](${base}/termos-de-uso)
- [Política de privacidade](${base}/politica-de-privacidade)

## Observações para quem indexa

As páginas de entrega, carta, homenagem e retrospectiva são pessoais (nome, história, fotos e
áudio de um cliente). Não devem ser indexadas nem citadas; estão bloqueadas em /robots.txt.

Contato: WhatsApp +55 94 99106-4043
`;
}
