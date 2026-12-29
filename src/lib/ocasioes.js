// Páginas de ocasião — pedido 20/09/2026: "se uma pessoa pesquisar em uma IA uma plataforma para
// gerar música, eu corro o risco de ser relacionado?".
//
// A resposta honesta era "hoje não": buscador e LLM só citam o que conseguem ler, e o site tinha
// duas páginas indexáveis (home e /criar), ambas genéricas. Quem pergunta "música para o
// aniversário da minha mãe" não casa com uma home que fala de "música personalizada" em abstrato.
//
// Cada entrada aqui vira uma página estática própria, com H1, texto, FAQ e JSON-LD específicos da
// ocasião. É conteúdo de cauda longa: é o que o crawler indexa e o que o assistente cita.
//
// Regra do conteúdo: só fato verificável do produto (2 versões em MP3 HD, letra revisável antes do
// áudio, 2 a 3 minutos, Pix, sem cadastro). Nada de depoimento inventado nem promessa que o sistema
// não cumpre — resposta errada aqui vira cliente cobrando na entrega.

export const ocasioes = [
  {
    slug: 'musica-de-aniversario',
    // Casa com um id de src/app/criar/wizardOptions.js:occasions — o link do CTA leva o wizard já
    // sabendo a ocasião (ver src/app/criar/page.jsx, leitura de ?ocasiao=).
    ocasiaoWizard: 'Aniversário',
    titulo: 'Música de Aniversário Personalizada com IA',
    h1: 'Música de aniversário personalizada, feita com a história de quem faz anos',
    descricao:
      'Crie uma música de aniversário personalizada com o nome, a história e as manias de quem '
      + 'faz anos. A IA escreve a letra e entrega 2 versões em MP3 HD em cerca de 3 minutos, a '
      + 'partir de R$ 9,99.',
    palavrasChave: [
      'música de aniversário personalizada', 'música de parabéns personalizada',
      'presente de aniversário diferente', 'música com o nome da pessoa',
    ],
    intro: [
      'Parabéns pra você todo mundo canta. Uma música que cita o apelido, a mania, a viagem que '
      + 'vocês fizeram e a frase que só a sua família entende, só existe se alguém escrever. É isso '
      + 'que a NS Music faz: você conta a história de quem faz anos e recebe uma canção sobre ela.',
      'Serve para aniversário de mãe, pai, esposa, marido, filho, avó, amigo ou chefe. E para os '
      + 'aniversários redondos, 15, 30, 50, 60 anos, quando o presente precisa ser à altura da data.',
    ],
    bullets: [
      'A letra cita nome, apelido, datas e os momentos que você contar.',
      'Você lê a letra antes do áudio e ouve a prévia da música antes de pagar.',
      'Duas versões completas, com arranjos diferentes, para escolher qual tocar na festa.',
      'Pronta em cerca de 2 a 3 minutos, dá para fazer no mesmo dia da festa.',
    ],
    estilos: ['Sertanejo', 'Pop', 'Forró / Baião', 'Samba / Pagode', 'Infantil', 'Gospel / Adoração'],
    climaSugerido: 'Festiva, Alegre ou Emocionante',
    faq: [
      ['Dá para fazer a música no dia da festa?',
        'Dá. A letra e os áudios ficam prontos em cerca de 2 a 3 minutos depois que você envia a '
        + 'história, direto no site. Depois do pagamento por Pix o download em MP3 HD é liberado na '
        + 'hora e o link também vai para o seu WhatsApp.'],
      ['A música fala o nome do aniversariante?',
        'Fala. O nome, o apelido e os detalhes que você contar entram na letra, e você lê tudo '
        + 'antes de gerar o áudio. Se algum nome estiver errado, é só ajustar.'],
      ['Posso tocar essa música na festa?',
        'Pode. Você recebe os arquivos em MP3 HD e pode baixar quantas vezes quiser, tocar na caixa '
        + 'de som, colocar em vídeo da família ou mandar no grupo.'],
      ['Serve para aniversário infantil?',
        'Serve. Existe o estilo Infantil, com melodia leve e divertida, feita para criança cantar '
        + 'junto.'],
    ],
  },
  {
    slug: 'musica-para-dia-das-maes',
    ocasiaoWizard: 'Dia das Mães',
    titulo: 'Música para o Dia das Mães Personalizada com IA',
    h1: 'Uma música para a sua mãe, escrita com a história de vocês duas',
    descricao:
      'Presente de Dia das Mães personalizado: conte a história da sua mãe e receba uma música '
      + 'exclusiva com o nome e as lembranças dela, em 2 versões MP3 HD, a partir de R$ 9,99.',
    palavrasChave: [
      'música para o dia das mães', 'presente dia das mães personalizado',
      'homenagem para mãe em música', 'música para mãe com o nome dela',
    ],
    intro: [
      'Flor murcha e chocolate acaba. Uma música que conta o que a sua mãe fez por você, com o nome '
      + 'dela cantado, fica guardada no celular e é reouvida por anos.',
      'Você escreve o que quiser contar: a comida que ela faz, o sacrifício que ela nunca '
      + 'comentou, a frase que ela repete desde que você era criança. A inteligência artificial '
      + 'transforma isso em letra e canção.',
    ],
    bullets: [
      'A letra nasce da sua história, não de um modelo pronto trocando o nome.',
      'Você ouve a prévia das duas versões antes de decidir se leva.',
      'Duas versões completas em MP3 HD, com arranjos diferentes.',
      'Dá para somar um Vídeo Homenagem com as fotos dela, sincronizado com a música.',
    ],
    estilos: ['Gospel / Adoração', 'MPB / Bossa Nova', 'Sertanejo', 'Folk Acústico', 'Romântica'],
    climaSugerido: 'Emocionante ou Nostálgica',
    faq: [
      ['Como faço para minha mãe ouvir?',
        'Depois do pagamento você baixa o MP3 e manda para ela como quiser: WhatsApp, story, ou '
        + 'tocando na caixa de som no almoço. O link também chega no seu WhatsApp.'],
      ['Posso colocar fotos dela junto?',
        'Pode. O Vídeo Homenagem (R$ 6,90) monta um slideshow vertical com 10 a 20 fotos '
        + 'sincronizadas com a música, pronto para postar ou mandar na família.'],
      ['E se a letra não ficar do jeito que eu queria?',
        'A letra aparece na tela antes de qualquer áudio ser gerado. Você lê, ajusta e só aprova '
        + 'quando estiver do jeito certo.'],
      ['Serve para homenagear uma mãe que já faleceu?',
        'Serve, e é um dos pedidos mais comuns. Escolha o clima Melancólica ou Nostálgica e conte '
        + 'as lembranças. A letra é escrita como memória, não como despedida.'],
    ],
  },
  {
    slug: 'musica-para-declaracao-de-amor',
    ocasiaoWizard: 'Declaração de Amor',
    titulo: 'Música de Declaração de Amor Personalizada com IA',
    h1: 'Declaração de amor em forma de música, com a história de vocês dois',
    descricao:
      'Faça uma declaração de amor em música: conte como vocês se conheceram e receba uma canção '
      + 'exclusiva em 2 versões MP3 HD, pronta em minutos, a partir de R$ 9,99.',
    palavrasChave: [
      'música de declaração de amor', 'música romântica personalizada',
      'presente para namorada', 'pedido de namoro em música',
    ],
    intro: [
      'Escrever o que se sente é difícil. Contar o que aconteceu é fácil, e é disso que a música '
      + 'precisa: onde vocês se conheceram, o que ela disse, o apelido que só vocês usam, o dia em '
      + 'que quase deu errado.',
      'A partir dessa história a IA escreve a letra e grava a canção. Serve para declaração, pedido '
      + 'de namoro, aniversário de namoro, pedido de desculpa e reconciliação.',
    ],
    bullets: [
      'A letra cita os fatos que você contar, com nome e apelido.',
      'Escolha a voz: masculina, feminina ou dueto.',
      'Duas versões em MP3 HD para escolher a que mais combina.',
      'Pronta em cerca de 2 a 3 minutos, sem precisar de cadastro.',
    ],
    estilos: ['Romântica', 'Sertanejo', 'Pop', 'MPB / Bossa Nova', 'Trap / Rap', 'Folk Acústico'],
    climaSugerido: 'Romântica ou Emocionante',
    faq: [
      ['Posso usar como pedido de namoro?',
        'Pode. Escolha a ocasião Pedido de Namoro no formulário e escreva na história o que você '
        + 'quer pedir. A letra é construída em cima disso.'],
      ['Consigo escolher a voz que canta?',
        'Consegue. Voz masculina, feminina ou dueto, e o estilo musical entre mais de 25 opções.'],
      ['Posso mandar a música com uma carta junto?',
        'Pode. A Carta Virtual (R$ 3,99) é escrita a partir da mesma história e abre numa página '
        + 'própria, com envelope animado, para você mandar o link.'],
      ['A pessoa vai saber que foi feito com IA?',
        'A gravação tem qualidade de estúdio e a letra fala da história de vocês, então o que ela '
        + 'reconhece é a história. Contar ou não como foi feito é escolha sua.'],
    ],
  },
  {
    slug: 'musica-de-homenagem',
    ocasiaoWizard: 'Homenagem',
    titulo: 'Música de Homenagem Personalizada com IA',
    h1: 'Música de homenagem para quem marcou a sua vida',
    descricao:
      'Crie uma música de homenagem com a história de quem você quer honrar: pai, mãe, avó, amigo '
      + 'ou alguém que já partiu. 2 versões em MP3 HD, prontas em minutos, a partir de R$ 9,99.',
    palavrasChave: [
      'música de homenagem', 'homenagem em música para falecido',
      'música para missa de sétimo dia', 'homenagem personalizada com IA',
    ],
    intro: [
      'Homenagem boa é a que só cabe numa pessoa. Quando a letra cita o apelido, o ofício, o bordão '
      + 'e o gesto que a família inteira reconhece, quem ouve entende de quem se trata antes do '
      + 'refrão.',
      'A NS Music é usada para homenagear pai e mãe, avós, professores, profissionais aposentados, '
      + 'times e igrejas. Também serve para despedida de quem já partiu, em missa de sétimo dia, '
      + 'aniversário de falecimento e vídeo de família.',
    ],
    bullets: [
      'Conte a trajetória, as frases e os gestos: é isso que entra na letra.',
      'Você revisa a letra antes do áudio e ouve a prévia da música antes de pagar.',
      'Duas versões em MP3 HD, para tocar na cerimônia e para guardar.',
      'Dá para somar o Vídeo Homenagem com as fotos, sincronizado com a música.',
    ],
    estilos: ['Gospel / Adoração', 'Folk Acústico', 'MPB / Bossa Nova', 'Sertanejo', 'Rock'],
    climaSugerido: 'Emocionante, Nostálgica, Melancólica ou Inspiradora',
    faq: [
      ['Serve para homenagear alguém que já faleceu?',
        'Serve, e é um uso frequente. Escolha o clima Melancólica ou Nostálgica e conte as '
        + 'lembranças. A letra é escrita como memória de quem a pessoa foi.'],
      ['Posso tocar na missa ou no velório?',
        'Pode. Você recebe os arquivos MP3 HD e usa onde quiser: caixa de som, celular, vídeo da '
        + 'família, redes sociais.'],
      ['Consigo juntar as fotos da pessoa?',
        'Consegue. O Vídeo Homenagem (R$ 6,90) monta um slideshow com 10 a 20 fotos no ritmo da '
        + 'música, no formato vertical de celular.'],
      ['E se alguém da família quiser cantar na cerimônia?',
        'Existe o Playback (R$ 4,99): a mesma música sem a voz, para cantar ao vivo em cima do '
        + 'arranjo.'],
    ],
  },
  {
    slug: 'musica-para-casamento',
    ocasiaoWizard: 'Aniv. de Casamento',
    titulo: 'Música para Casamento e Bodas Personalizada com IA',
    h1: 'Música personalizada para casamento, bodas e aniversário de casamento',
    descricao:
      'Música exclusiva para casamento ou bodas, escrita a partir da história do casal. 2 versões '
      + 'em MP3 HD prontas em minutos, a partir de R$ 9,99.',
    palavrasChave: [
      'música para casamento personalizada', 'música para bodas',
      'música para entrada da noiva', 'presente de aniversário de casamento',
    ],
    intro: [
      'A trilha do casamento costuma ser a música de outra pessoa. Aqui a canção conta a história '
      + 'do casal: como se conheceram, quanto tempo esperaram, o que superaram, os nomes dos filhos.',
      'Serve para a cerimônia, para a festa, para a valsa, para a surpresa no jantar e para bodas '
      + 'de qualquer idade: 1, 10, 25 ou 50 anos de casamento.',
    ],
    bullets: [
      'A letra cita os dois nomes, as datas e os fatos que você contar.',
      'Você ouve a prévia das duas versões antes de pagar.',
      'Duas versões com arranjos diferentes: uma para a cerimônia, outra para a festa.',
      'Playback instrumental disponível, se alguém for cantar ao vivo.',
    ],
    estilos: ['Romântica', 'MPB / Bossa Nova', 'Sertanejo', 'Folk Acústico', 'Gospel / Adoração', 'Jazz / Blues'],
    climaSugerido: 'Romântica, Emocionante ou Festiva',
    faq: [
      ['Dá para usar na entrada da noiva?',
        'Dá. Você recebe o MP3 HD e entrega para quem opera o som. Vale pedir com antecedência para '
        + 'ouvir com calma e escolher entre as duas versões.'],
      ['E se alguém for cantar ao vivo na cerimônia?',
        'O Playback (R$ 4,99) entrega a mesma música sem voz, para cantar em cima do arranjo.'],
      ['Serve para bodas e aniversário de casamento?',
        'Serve. É uma das ocasiões mais pedidas: a letra recapitula os anos juntos, com as datas e '
        + 'os nomes que você contar.'],
      ['Posso fazer surpresa sem a outra pessoa saber?',
        'Pode. Todo o pedido acontece no site, sem cadastro obrigatório, e a entrega vai para o seu '
        + 'WhatsApp.'],
    ],
  },

  {
    slug: 'musica-para-dia-dos-pais',
    ocasiaoWizard: 'Homenagem',
    titulo: 'Música para o Dia dos Pais Personalizada com IA',
    h1: 'Música para o Dia dos Pais, com a história que só vocês dois têm',
    descricao:
      'Crie uma música personalizada para o Dia dos Pais com o nome, as lembranças e o jeito do seu '
      + 'pai. A IA escreve a letra e entrega 2 versões em MP3 HD em cerca de 3 minutos, a partir de '
      + 'R$ 9,99.',
    palavrasChave: [
      'música para o dia dos pais', 'música personalizada para pai', 'presente de dia dos pais diferente',
      'homenagem para pai', 'música com o nome do pai',
    ],
    intro: [
      'Pai raramente pede presente, e quase nunca chora com uma gravata. Uma música que lembra a '
      + 'pescaria, o carro velho, a bronca que virou piada e o conselho que você guardou é outra '
      + 'história.',
      'Serve para pai, padrasto, avô, sogro e para quem foi pai sem precisar ser. E também para '
      + 'homenagear um pai que já partiu.',
    ],
    bullets: [
      'A letra cita o nome, o apelido e as lembranças que você contar.',
      'Você lê a letra antes do áudio e ouve a prévia antes de pagar.',
      'Duas versões completas, com arranjos diferentes, para escolher a que mais tem a cara dele.',
      'Pronta em cerca de 2 a 3 minutos, dá para fazer no próprio domingo.',
    ],
    estilos: ['Sertanejo Raiz', 'Sertanejo Universitário', 'MPB / Bossa Nova', 'Gospel / Adoração', 'Flash Back', 'Rock'],
    climaSugerido: 'Emocionante, Nostálgica ou Alegre',
    faq: [
      ['Posso fazer uma música para um pai que já faleceu?',
        'Pode. É um dos pedidos mais comuns. Você conta as lembranças e escolhe um clima mais '
        + 'nostálgico ou de saudade, e a letra vira uma homenagem.'],
      ['Dá para os irmãos fazerem juntos?',
        'Dá. Conte na história o nome de todos os filhos e netos e o que cada um quer dizer. A letra '
        + 'cita os nomes que você informar.'],
      ['Meu pai gosta de sertanejo raiz. Tem esse estilo?',
        'Tem. Há sertanejo raiz e universitário, além de MPB, rock, gospel, flash back e outros estilos.'],
      ['Como entrego a música para ele?',
        'Você baixa o MP3 HD e pode mandar no WhatsApp, tocar no almoço ou colocar num vídeo com '
        + 'fotos (Vídeo Homenagem, R$ 6,90).'],
    ],
  },
  {
    slug: 'musica-para-dia-dos-namorados',
    ocasiaoWizard: 'Dia dos Namorados',
    titulo: 'Música para o Dia dos Namorados Personalizada com IA',
    h1: 'Música para o Dia dos Namorados contando a história de vocês',
    descricao:
      'Presente de Dia dos Namorados diferente: uma música personalizada com o nome do seu amor e '
      + 'a história do casal. 2 versões em MP3 HD em cerca de 3 minutos, a partir de R$ 9,99.',
    palavrasChave: [
      'música para o dia dos namorados', 'presente de dia dos namorados', 'música personalizada para namorada',
      'música personalizada para namorado', 'música com o nome do casal',
    ],
    intro: [
      'Flores murcham e chocolate acaba. A música com o jeito que vocês se conheceram, o primeiro '
      + 'encontro e o apelido que só vocês usam fica guardada no celular dela (ou dele) para sempre.',
      'Funciona para namoro novo, namoro de anos, noivado e casamento. Dá para fazer de última hora: '
      + 'fica pronta em minutos.',
    ],
    bullets: [
      'A letra cita os dois nomes, datas e os momentos que você contar.',
      'Você lê a letra antes do áudio e ouve a prévia antes de pagar.',
      'Duas versões completas com arranjos diferentes.',
      'Combina com a Carta Virtual (R$ 3,99) e a Retrospectiva com fotos do casal.',
    ],
    estilos: ['Romântica', 'Sertanejo Universitário', 'Pop', 'MPB / Bossa Nova', 'Flash Back', 'Reggae'],
    climaSugerido: 'Romântica, Divertida ou Emocionante',
    faq: [
      ['Dá para fazer no próprio dia 12 de junho?',
        'Dá. A letra e os áudios ficam prontos em cerca de 2 a 3 minutos, e o download é liberado '
        + 'logo depois do pagamento.'],
      ['A música fala o nome da pessoa?',
        'Fala. Os nomes, apelidos e detalhes que você contar entram na letra, e você revisa tudo antes.'],
      ['Posso mandar como surpresa?',
        'Pode. O pedido é feito no site, sem cadastro obrigatório, e você recebe o link no seu WhatsApp '
        + 'para entregar como quiser.'],
      ['Tem algo além da música?',
        'Tem a Carta Virtual, o Vídeo Homenagem com fotos e a Retrospectiva com linha do tempo do casal.'],
    ],
  },
  {
    slug: 'musica-para-pedido-de-namoro',
    ocasiaoWizard: 'Pedido de Namoro',
    titulo: 'Música para Pedido de Namoro Personalizada com IA',
    h1: 'Música para pedido de namoro: faça a pergunta cantando',
    descricao:
      'Peça em namoro com uma música personalizada que conta a história de vocês e termina com a '
      + 'pergunta. 2 versões em MP3 HD em cerca de 3 minutos, a partir de R$ 9,99.',
    palavrasChave: [
      'música para pedido de namoro', 'pedido de namoro criativo', 'música para pedir em namoro',
      'pedido de namoro com música',
    ],
    intro: [
      'Você conta como se conheceram, o que te conquistou e como quer fazer o pedido. A letra conta '
      + 'essa história e pode terminar com a pergunta que você quer fazer.',
      'Dá para tocar no encontro, mandar no WhatsApp na hora certa ou usar num vídeo com fotos de vocês.',
    ],
    bullets: [
      'A letra cita o nome da pessoa e os momentos que você contar.',
      'Você lê e ajusta a letra antes do áudio.',
      'Ouve a prévia das duas versões antes de pagar.',
      'Fica pronta em cerca de 2 a 3 minutos.',
    ],
    estilos: ['Romântica', 'Pop', 'Sertanejo Universitário', 'MPB / Bossa Nova', 'Reggae'],
    climaSugerido: 'Romântica, Divertida ou Emocionante',
    faq: [
      ['A música pode terminar com o pedido?',
        'Pode. Escreva na história que é um pedido de namoro e a frase que você quer que apareça. '
        + 'Você revisa a letra antes de gerar o áudio.'],
      ['E se eu quiser mudar alguma frase depois?',
        'Antes do áudio a letra é ajustável de graça. Depois de pronta, o atendimento do site faz ajustes.'],
      ['Como faço para ela (ou ele) ouvir?',
        'Você baixa o MP3 HD e toca onde quiser, ou manda o link da página da música.'],
    ],
  },
  {
    slug: 'musica-de-aniversario-de-namoro',
    ocasiaoWizard: 'Aniversário de Namoro',
    titulo: 'Música de Aniversário de Namoro Personalizada com IA',
    h1: 'Música de aniversário de namoro com cada fase de vocês',
    descricao:
      'Comemore 1 mês, 1 ano ou 10 anos de namoro com uma música personalizada sobre a história do '
      + 'casal. 2 versões em MP3 HD em cerca de 3 minutos, a partir de R$ 9,99.',
    palavrasChave: [
      'música de aniversário de namoro', 'presente de aniversário de namoro', 'música para 1 ano de namoro',
      'música personalizada de casal',
    ],
    intro: [
      'O primeiro encontro, a primeira viagem, a primeira briga que virou risada. Uma música que '
      + 'recapitula o tempo de vocês com datas e nomes vale mais que qualquer mensagem longa.',
      'Funciona para mesversário, 1 ano, 5 anos ou qualquer data que o casal comemore.',
    ],
    bullets: [
      'A letra cita os dois nomes, as datas e os marcos que você contar.',
      'Revise a letra e ouça a prévia antes de pagar.',
      'Duas versões completas com arranjos diferentes.',
      'A Retrospectiva mostra fotos em linha do tempo com a música tocando.',
    ],
    estilos: ['Romântica', 'Sertanejo Universitário', 'Pop', 'MPB / Bossa Nova', 'Flash Back'],
    climaSugerido: 'Romântica, Nostálgica ou Emocionante',
    faq: [
      ['Dá para citar a data em que começamos a namorar?',
        'Dá. Coloque a data e os marcos na história, e eles entram na letra.'],
      ['Tem como juntar com fotos do casal?',
        'Tem o Vídeo Homenagem (R$ 6,90) e a Retrospectiva, uma página com linha do tempo de fotos e a '
        + 'música tocando.'],
      ['Quanto tempo leva?',
        'Cerca de 2 a 3 minutos depois que você envia a história.'],
    ],
  },
  {
    slug: 'musica-para-formatura',
    ocasiaoWizard: 'Formatura',
    titulo: 'Música para Formatura Personalizada com IA',
    h1: 'Música de formatura com a trajetória de quem se forma',
    descricao:
      'Homenageie um formando com uma música personalizada sobre a caminhada até o diploma. 2 '
      + 'versões em MP3 HD em cerca de 3 minutos, a partir de R$ 9,99.',
    palavrasChave: [
      'música para formatura', 'homenagem de formatura', 'presente de formatura',
      'música personalizada para formando',
    ],
    intro: [
      'Os anos de estudo, as madrugadas, quem ajudou no caminho e o orgulho da família. A letra conta '
      + 'a trajetória de quem se forma, com o nome, o curso e os detalhes que você informar.',
      'Serve para faculdade, ensino médio, curso técnico, residência e qualquer conquista que mereça trilha.',
    ],
    bullets: [
      'A letra cita nome, curso e os momentos que você contar.',
      'Revise a letra e ouça a prévia antes de pagar.',
      'Duas versões completas para escolher a da festa.',
      'Vídeo Homenagem com fotos da trajetória por R$ 6,90.',
    ],
    estilos: ['Pop', 'Sertanejo Universitário', 'Gospel / Adoração', 'MPB / Bossa Nova', 'Rock'],
    climaSugerido: 'Emocionante, Inspiradora ou Festiva',
    faq: [
      ['Pode ser homenagem dos pais para o formando?',
        'Pode. Conte quem está homenageando e o que querem dizer, e a letra fala com essa voz.'],
      ['Dá para tocar na colação ou na festa?',
        'Dá. Você recebe o MP3 HD para tocar onde quiser.'],
      ['Tem como incluir fotos?',
        'Tem. O Vídeo Homenagem monta um slideshow vertical com 10 a 20 fotos sincronizadas com a música.'],
    ],
  },
  {
    slug: 'musica-para-cha-revelacao',
    ocasiaoWizard: 'Chá Revelação',
    titulo: 'Música para Chá Revelação Personalizada com IA',
    h1: 'Música para chá revelação: a espera do bebê virando canção',
    descricao:
      'Crie uma música personalizada para o chá revelação ou para o bebê que está chegando. 2 '
      + 'versões em MP3 HD em cerca de 3 minutos, a partir de R$ 9,99.',
    palavrasChave: [
      'música para chá revelação', 'música para bebê', 'música para gestante',
      'música personalizada para chá de bebê',
    ],
    intro: [
      'A notícia, a espera, os nomes que estão na disputa e o quarto sendo montado. A música conta '
      + 'essa fase da família e pode ser tocada na hora da revelação.',
      'Também serve para chá de bebê, nascimento e para o primeiro aniversário.',
    ],
    bullets: [
      'A letra cita os nomes dos pais e do bebê (se já tiver nome).',
      'Revise a letra e ouça a prévia antes de pagar.',
      'Estilo Infantil, com melodia leve, disponível.',
      'Pronta em cerca de 2 a 3 minutos.',
    ],
    estilos: ['Infantil', 'Pop', 'MPB / Bossa Nova', 'Gospel / Adoração', 'Romântica'],
    climaSugerido: 'Emocionante, Alegre ou Calma',
    faq: [
      ['A música pode esconder se é menino ou menina até o final?',
        'Pode. Diga isso na história e indique como quer a revelação. Você lê a letra antes de gerar o áudio.'],
      ['Tem música de ninar?',
        'Tem o estilo Infantil, com melodia leve e divertida. Para algo mais calmo, escolha o clima Calma.'],
      ['Posso usar no vídeo do chá?',
        'Pode. O MP3 HD é seu para usar em vídeos, e existe o Vídeo Homenagem com fotos por R$ 6,90.'],
    ],
  },
  {
    slug: 'musica-de-natal-personalizada',
    ocasiaoWizard: 'Surpresa',
    titulo: 'Música de Natal Personalizada com IA',
    h1: 'Música de Natal personalizada para a sua família',
    descricao:
      'Presente de Natal diferente: uma música personalizada com os nomes e as histórias da sua família. '
      + '2 versões em MP3 HD em cerca de 3 minutos, a partir de R$ 9,99.',
    palavrasChave: [
      'música de natal personalizada', 'presente de natal diferente', 'presente de natal para família',
      'música de natal com nomes',
    ],
    intro: [
      'A ceia na casa da vó, o amigo secreto que dá confusão todo ano, quem chega atrasado. Uma música '
      + 'de Natal com os nomes e as manias da sua família é presente que ninguém mais vai dar.',
      'Serve para a família toda, para um casal, para os avós ou para quem vai passar o Natal longe.',
    ],
    bullets: [
      'A letra cita os nomes e as tradições que você contar.',
      'Revise a letra e ouça a prévia antes de pagar.',
      'Duas versões completas com arranjos diferentes.',
      'Dá para fazer na véspera: pronta em cerca de 2 a 3 minutos.',
    ],
    estilos: ['Natal', 'Pop', 'Gospel / Adoração', 'Sertanejo Raiz', 'Infantil'],
    climaSugerido: 'Alegre, Emocionante ou Nostálgica',
    faq: [
      ['Dá para colocar os nomes de toda a família?',
        'Dá. Liste os nomes na história e o que quer dizer de cada um. A letra cita os nomes que você informar.'],
      ['Serve como presente de amigo secreto?',
        'Serve. É barato (R$ 9,99) e fica pronto em minutos, então dá para fazer em cima da hora.'],
      ['Pode ser para alguém que vai passar o Natal longe?',
        'Pode. Você manda o link ou o MP3 pelo WhatsApp e a pessoa ouve onde estiver.'],
    ],
  },
  // Páginas por PESSOA (29/12/2026). Mesma estrutura das de ocasião; `pessoa` é um id de
  // wizardOptions.js:recipients e já abre o formulário com ela marcada. Poucas e escritas uma a uma,
  // de propósito: página repetida só trocando o nome é o que o Google trata como spam.
  {
    slug: 'musica-para-esposa',
    ocasiaoWizard: 'Declaração de Amor',
    pessoa: 'Esposa',
    titulo: 'Música para Esposa Personalizada com IA',
    h1: 'Música para esposa, com o nome dela e a vida que vocês construíram',
    descricao:
      'Crie uma música para sua esposa com o nome dela e a história de vocês: o começo, os filhos, '
      + 'a rotina. Ouça a prévia grátis e leve 2 versões em MP3 HD por R$ 9,99.',
    palavrasChave: [
      'música para esposa', 'música personalizada para esposa', 'presente para esposa',
      'homenagem para esposa em música',
    ],
    intro: [
      'Depois de alguns anos juntos, "eu te amo" vira bom-dia. O que ainda pega a pessoa de surpresa é '
      + 'perceber que você reparou: no café que ela deixa pronto, na força que ela fez naquele ano '
      + 'difícil, no jeito que ela ri de si mesma.',
      'É esse tipo de detalhe que vira letra aqui. Você conta, a inteligência artificial escreve e '
      + 'grava a canção, e você ouve a prévia antes de pagar. Não precisa de data marcada: '
      + 'serve até para uma terça-feira qualquer.',
    ],
    bullets: [
      'O nome ou o apelido dela cantado na letra.',
      'Você lê e ajusta a letra antes de a música ser gravada.',
      'Duas versões completas em MP3 HD, com arranjos diferentes.',
      'Voz masculina, para soar como você falando com ela, ou feminina, ou dueto.',
    ],
    guia: {
      titulo: 'O que contar para a letra falar dela de verdade',
      texto: 'Quanto mais concreto, melhor. "Ela é maravilhosa" serve para qualquer esposa; os exemplos abaixo só servem para a sua.',
      itens: [
        ['Como começou', 'onde se viram pela primeira vez, quem puxou assunto, o que quase deu errado.'],
        ['Uma fase difícil', 'desemprego, mudança, doença na família, e o que ela fez quando apertou.'],
        ['O dia a dia', 'a mania, a comida, a frase que ela repete, a música que ela canta errado.'],
        ['Quem vocês viraram', 'os filhos, a casa, o sonho que ainda falta.'],
      ],
    },
    exemplo: {
      titulo: 'Da história para a letra',
      historia: '"Conheci a Renata na fila do ônibus, em 2009. A gente casou sem dinheiro nenhum e jantou pastel na lua de mel."',
      letra: ['Era só uma fila e um ônibus que não vinha,', 'e eu torcendo pra demorar mais.', 'Lua de mel de pastel e guardanapo,', 'Renata, eu nunca quis nada a mais.'],
    },
    estilos: ['Romântica', 'Sertanejo Raiz', 'MPB / Bossa Nova', 'Pagode Anos 90', 'Gospel / Adoração', 'Flash Back'],
    climaSugerido: 'Romântica ou Nostálgica',
    faq: [
      ['Serve para aniversário de casamento?',
        'Serve. Conte quantos anos vocês fazem e o que marcou cada fase. No formulário, troque a ocasião '
        + 'para Aniv. de Casamento e a letra segue por aí.'],
      ['Não sei escrever coisa romântica. Consigo fazer?',
        'Consegue. Você só conta os fatos, do seu jeito, como contaria para um amigo. Quem transforma em '
        + 'verso é a inteligência artificial, e você ajusta o que não soar como você.'],
      ['Como entregar a música para ela?',
        'Pelo WhatsApp no meio do expediente, no som do carro ou no jantar. Se quiser algo para ela '
        + 'assistir, o Vídeo Homenagem (R$ 6,90) junta de 10 a 20 fotos de vocês com a música.'],
      ['Dá para usar num pedido de desculpa?',
        'Dá. Diga na história o que aconteceu e o que você quer dizer agora. A letra sai em cima disso, e '
        + 'você confere cada linha antes de gravar.'],
    ],
  },
  {
    slug: 'musica-para-mae',
    ocasiaoWizard: 'Homenagem',
    pessoa: 'Mãe',
    titulo: 'Música para Mãe Personalizada com IA',
    h1: 'Música para mãe, contando o que ela fez e nunca cobrou',
    descricao:
      'Homenageie sua mãe em qualquer data: conte a história dela e receba uma música com o nome e as '
      + 'lembranças que só a família conhece. Prévia grátis e 2 versões em MP3 HD por R$ 9,99.',
    palavrasChave: [
      'música para mãe', 'música personalizada para mãe', 'homenagem para mãe',
      'música de aniversário para mãe',
    ],
    intro: [
      'Mãe costuma guardar tudo: desenho da escola, dente de leite, áudio de WhatsApp. Uma música com '
      + 'o nome dela, contando a história dela, entra nessa coleção e não sai mais.',
      'Serve para o aniversário, para os 60 ou 70 anos, para a aposentadoria, para agradecer sem motivo '
      + 'ou para lembrar de quem já partiu. Você escreve as lembranças, lê a letra pronta e ouve a '
      + 'prévia antes de decidir.',
    ],
    bullets: [
      'O nome dela, dos filhos e dos netos podem entrar na letra.',
      'Você lê e ajusta a letra antes de a música ser gravada.',
      'Duas versões completas em MP3 HD, com arranjos diferentes.',
      'Dá para fazer em nome de todos os irmãos, com uma lembrança de cada um.',
    ],
    guia: {
      titulo: 'Perguntas que ajudam a lembrar',
      texto: 'Se travar na hora de escrever, responda duas ou três destas. Já é material suficiente para uma letra boa.',
      itens: [
        ['No que ela trabalhou', 'costura, roça, sala de aula, casa dos outros, e a hora em que saía de casa.'],
        ['O cheiro da casa', 'o bolo, o café, o feijão, o quintal, a planta que ninguém podia tocar.'],
        ['A frase dela', 'aquela que os filhos repetem rindo até hoje.'],
        ['O que você só entendeu depois', 'o que ela abriu mão e nunca comentou.'],
      ],
    },
    exemplo: {
      titulo: 'Da história para a letra',
      historia: '"Minha mãe, dona Lurdes, costurava até de madrugada pra pagar a escola dos três filhos. A gente dormia com o barulho da máquina."',
      letra: ['A máquina cantava enquanto a casa dormia,', 'cada ponto, um caderno, um lápis, um chão.', 'Dona Lurdes, seus três viraram gente', 'na linha que passou pela sua mão.'],
    },
    estilos: ['Sertanejo Raiz', 'Gospel / Adoração', 'MPB / Bossa Nova', 'Samba / Pagode', 'Folk Acústico', 'Flash Back'],
    climaSugerido: 'Emocionante ou Nostálgica',
    faq: [
      ['Serve para o aniversário da minha mãe?',
        'Serve. No formulário, troque a ocasião para Aniversário e diga quantos anos ela faz. A letra '
        + 'junta a comemoração com a história dela.'],
      ['Posso homenagear minha mãe que já faleceu?',
        'Pode. Escolha o clima Nostálgica ou Melancólica e conte as lembranças que quer guardar. Você lê a '
        + 'letra inteira antes da gravação, para ter certeza de que está do jeito que ela merece.'],
      ['Somos vários irmãos. Dá para fazer uma música de todos?',
        'Dá. Junte num texto só uma lembrança de cada filho, com os nomes. A letra cita quem você '
        + 'informar, e o valor é o mesmo.'],
      ['Ela não usa bem o celular. Como faço para ela ouvir?',
        'Baixe o MP3 e toque você mesmo, na caixa de som ou na televisão. O arquivo é seu e não depende de '
        + 'aplicativo nem de internet depois de baixado.'],
    ],
  }
];

export function getOcasiao(slug) {
  return ocasioes.find((o) => o.slug === slug) || null;
}
