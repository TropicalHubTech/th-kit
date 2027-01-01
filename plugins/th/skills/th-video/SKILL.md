---
name: th-video
description: Regra da Tropical Hub para vídeo, nos dois sentidos. CRIAR vídeo de apresentação, lançamento, demonstração ou tutorial de software (roteiro, gravação da tela de verdade com cursor e zoom, motion, música, revisão quadro a quadro, entrega). VER e OUVIR vídeo que chega (mp4, gravação de tela, WhatsApp, anexo de ticket), com quadros e transcrição. Use sempre que pedirem para fazer, gerar, editar ou melhorar um vídeo, animação em vídeo ou GIF de produto, e sempre que pedirem para ver, assistir, ouvir ou analisar um.
---

# Vídeo (índice)

Leia a referência antes de agir; não decida de memória.

| Vai fazer... | Leia antes |
|---|---|
| Ver, assistir, escutar ou analisar um vídeo recebido | `references/watching-and-listening.md` |
| Criar vídeo: roteiro, especificação, ritmo, texto na tela, música, paradas para o veredito, revisão | `references/creating.md` |
| Vídeo da Tropical Hub: como ele se parece, o que conta e como fala | `references/tropical-look.md` |
| Escolher o estilo: vídeos de lançamento de Notion, Linear, Cursor, Stripe e outros, com o que cada um ensina | `references/reference-launches.md` |
| Inventar cliente, projeto, tarefas, arquivos e conversas do vídeo; o que a Tropical Hub faz | `references/everyday-examples.md` |
| Gravar a tela do produto e montar o arquivo final (ferramentas, comandos, pegadinhas) | `references/recording-and-editing.md` |
| Montar sem placa de vídeo, como em uma sessão na nuvem | `references/recording-and-editing.md`, "Montar em canvas", e `scripts/canvas-film/` |
| Música tropical sob medida; conferir trancos e buracos no som | `scripts/tropical-track.py`, `scripts/smooth.py` |
| Cópia leve e página para ver no celular | `scripts/light-copy.sh`, `scripts/player/index.html` |
| Cores, fontes, logo e folha | skill `th-2027` |

Serve a qualquer produto. O que é de um só (endereços, seletores, roteiro, dados) fica na pasta do vídeo, nunca aqui.

## Inegociáveis ao criar

1. **Tela de verdade.** O que se apresenta como o produto é o produto rodando. Botão, número ou resultado inventado não entra; recorte e zoom entram. Janela de outro programa pode ser desenhada, e quem recebe o vídeo é avisado.
2. **Dado inventado.** Cliente, pessoa, e-mail, chave, valor e endereço reais nunca aparecem, nem de passagem. Pessoa real só aparece sabendo disso. E o exemplo inventado é do trabalho de quem assiste (`references/everyday-examples.md`).
3. **Velocidade honesta.** O que o vídeo promete como rápido ou ao vivo aparece na velocidade real. Espera longa se corta com um corte visível. Número de desempenho só se medido na versão gravada.
4. **Lançamento de SaaS premium, moderno e minimalista**, salvo pedido diferente: o app de verdade na tela em quase todo o vídeo, reconhecível e legível, tema claro com luz e sombra discretas, letra grande sem serifa, uma ideia por cena, e tudo se movendo leve, sem corte seco nem tranco. Nunca cor chapada com pessoas desenhadas. Vídeo da Tropical Hub segue `references/tropical-look.md`; a base está em `references/creating.md`, seção 3.
5. **Uma coisa para lembrar.** Antes de qualquer cena, escreva a frase que a pessoa deve levar. Cena que não serve a ela sai. E **nenhum recurso aparece sem o porquê**: a cena mostra o problema, o gesto e o que mudou, para alguém que nunca viu o produto (as perguntas em `references/creating.md`, seção 2). O que quem assiste já tinha na ferramenta antiga, regra interna, cargo e permissão ficam fora.
6. **`VIDEO.md` no projeto** guarda o que foi pedido, o roteiro, o que não pode aparecer e o que falta decidir. Pedido novo entra nele antes de entrar no vídeo.
7. **Duas paradas antes de terminar.** Mostre primeiro o estilo (abertura, encerramento e música) e depois o vídeo inteiro em rascunho, cada parada em um MP4 único que se assiste do começo ao fim, e espere o veredito em cada uma. Acabamento e render final só depois. Vale também com carta branca, salvo quando a pessoa autoriza ir direto ao final. Como fazer: `references/creating.md`, seção 9.
8. **Quem fez não é quem aprova.** Um revisor com contexto limpo julga pelos quadros, e a pessoa ouve a música: medir volume não é ouvir.
9. **Direito de uso.** Música, fonte, imagem e ferramenta com licença que cubra uma empresa, lida na página de origem e guardada junto do projeto.
10. **O movimento passa pelo `designer`**, com esta skill e a `th-ui-screens` no briefing, que diz em quais paradas ele entrega e para.
