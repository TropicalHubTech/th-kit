Leia ao criar ou mudar um editor de texto com formatação (comentário, descrição, nota, ajuda): menu de barra, atalhos de Markdown, colagem, menção, barra de seleção, teclado e desfazer. Seleção com o mouse que passa da borda: seção "Editor de texto" de `formularios-e-dialogos.md`; salvar rascunho: `rascunhos.md`.

# Editor de texto: comportamento que parece de produto, não de demonstração

Um `contenteditable` com uma barra colada em cima falha em detalhes: a barra aparece onde o mouse soltou e não onde está a seleção; clicar em Negrito tira a seleção e nada acontece; o menu de comandos desliza a cada letra; "##" fica escrito no texto; a colagem traz a formatação de outro programa. Cada flutuante nasce do texto (o caractere que abriu, a seleção, a primeira linha do bloco), nada monta duas vezes nem mexe na seleção, e cada conversão sai do que havia para o que há.

## O formato é um só

- **O conteúdo vive num esquema único, compartilhado pela API e pela tela:** tipos de bloco, marcas, nós de menção e limites estão declarados uma vez, e o editor (extensões do Tiptap ou equivalente), a validação da API, o componente de leitura e a exportação derivam dele. Bloco ou marca nova nasce no esquema e na extensão, e um teste prova que os dois aceitam o mesmo.
- **Nunca HTML guardado nem desenhado.** O que se grava é o documento do esquema; o HTML do editor é só apresentação. Ler um documento que a API não aceitaria é defeito.
- **O editor é dono do documento.** Não se re-renderiza a área editável a partir do estado a cada tecla; o estado externo recebe o documento por evento (com atraso curto) e o editor só é reiniciado quando muda o registro aberto. Atualização de outra pessoa nunca apaga o que está sendo digitado nem tira o cursor do lugar.
- **O texto de tela do editor** (rótulos dos comandos, dicas, nomes de bloco, avisos) vem do módulo de mensagens (`textos-de-tela.md`).

## Menus que abrem a partir do texto

- **Ancoram no caractere que os abriu** (a barra ou a arroba), medido do retângulo do próprio intervalo de seleção, nunca na posição do mouse nem do elemento em volta da seleção (o parágrafo inteiro). Em bloco vazio, onde o retângulo vem zerado, o editor usa a borda do último caractere ou o retângulo do nó.
- **O menu fica onde abriu.** O x é o do gatilho, e não segue o cursor enquanto a pessoa digita a busca. Decide abaixo ou acima uma vez, pela folga do contêiner que rola (não da janela), e mantém o lado enquanto a lista encolhe. No máximo 8 linhas visíveis, com a seguinte cortada para indicar rolagem; a linha ativa entra na vista sem animação.
- **Abre só onde faz sentido:** no começo de um bloco ou depois de um espaço, nunca no meio de uma palavra, de uma URL ou dentro de bloco de código. Fecha com Esc (deixando o texto digitado como texto), ao sair do gatilho, com uma busca de três caracteres sem resultado ou ao mover o cursor para fora.
- **O foco nunca sai do texto.** O menu é uma lista que o editor aponta; o mouse sobre o menu não rouba a linha ativa de quem usa o teclado (a linha muda só quando o ponteiro de fato se mexe), e o clique no menu não tira o cursor do editor.

## Ordem da busca (menu de comandos e de menções)

- Um trecho contíguo ganha de um espalhado; começo do texto ou de palavra ganha de meio de palavra; uma ou duas letras precisam abrir uma palavra; palavras-chave e apelidos (nome em inglês, atalho de Markdown) ficam logo abaixo do título e não destacam nada; empate mantém a ordem declarada, ou a recência.
- **Compara sem acento e sem diferença de caixa** (normalização que separa a letra do acento), de modo que digitar sem acento acha a palavra com acento. O destaque das letras casadas é uma tinta leve, nunca negrito que muda a largura.
- Sem resultado ainda, a lista diz isso e não some.
- Cada comando tem rótulo em português, ícone do conjunto do app, dica de atalho de Markdown quando existe e grupo. Comando que a pessoa não pode usar (permissão) não aparece.

## Atalhos de Markdown

- **Blocos** convertem quando o espaço (ou o fecho) é digitado no começo do bloco: títulos, lista, lista numerada, lista de tarefas, citação, bloco de código e linha divisória. Nunca ao colar e nunca dentro de código.
- **Marcas** (negrito, itálico, código, tachado) aplicam quando o caractere de fecho é digitado, com um caractere que não é espaço logo dentro das marcas.
- **A conversão vai embora com o marcador:** o texto digitado some, o bloco muda de tipo e o cursor mantém a posição. **Um Backspace logo depois devolve os caracteres literais**, para quem queria escrever os caracteres não brigar com o editor.
- O que o esquema não tem não vira atalho. Atalho de teclado padrão (Ctrl ou Cmd B, I, K, Z, Shift Z) funciona e aparece na dica dos botões.

## Colagem

- **Tudo passa pelo esquema.** O HTML colado é lido por regras de análise e só sobra o que o esquema tem (blocos, marcas, links, menções válidas); estilo, classe, cor, fonte, tamanho, script, atributo de evento, imagem embutida e o resto são descartados. Texto vindo de editor de documentos de terceiros chega com marcas falsas (um envoltório de negrito de peso normal em volta de tudo, parágrafos vazios, espaços sem quebra repetidos, quebras de linha sobrando): normalize antes de aceitar.
- **Colar só o texto** (Ctrl ou Cmd + Shift + V) existe e ignora toda formatação. Texto puro com linhas em branco vira parágrafos; uma quebra simples vira quebra de linha.
- **Endereço sozinho colado sobre um trecho selecionado vira link desse trecho.** Colado sem seleção, entra como link na hora, usável. Se o editor resolve o endereço em um cartão e a resposta chega logo, o cartão substitui o endereço; se chega depois de a pessoa ter continuado a digitar, fica link, porque cartão que aparece tarde empurra o texto. Backspace logo depois devolve o endereço.
- **Arquivo e imagem colados ou soltos** vão pelo envio de arquivos do projeto (a base de upload, uma declaração por tipo), com a regra do tipo e a permissão conferidas, nunca embutidos no documento.
- **Limite:** colagem maior que o limite do campo é cortada com aviso por campo, não aceita pela metade em silêncio.

## Menção

- **A menção é um átomo que lê como o nome:** o cursor nunca entra nela, Backspace apaga inteira, e depois dela entra um espaço normal. Guarda o **id** da pessoa, nunca o nome: quem muda de nome aparece com o nome novo, e quem é desativado continua legível.
- **A lista só traz quem pode ver aquele item,** com as pessoas recentes primeiro enquanto a busca está vazia; depois, prefixo do primeiro nome, prefixo do sobrenome e letras em ordem. Mencionar alguém que não vê o item não é uma opção, e o aviso para a pessoa mencionada respeita a mesma regra.
- Menção em item privado só enxerga quem participa dele.
- Link para o perfil quando existir, e o chip tem texto legível; avatar e ícone são decorativos.

## Barra da seleção

- **Uma barra só, montada uma vez,** que aparece quando o mouse sobe (nunca durante o arrasto) ou quando uma seleção por teclado fica parada uns 300 ms. Fica 8 px acima da primeira linha, centrada na caixa da seleção e presa 8 px dentro do contêiner; vai para baixo se em cima não cabe. Enquanto a seleção muda, ela desliza para o novo centro por `translate`; não é desmontada nem apaga e reaparece a cada mudança de seleção. Some ao colapsar a seleção, no Esc e ao digitar.
- **Os botões nunca tomam a seleção:** o `mousedown` na barra é cancelado (ou o comando devolve o foco ao editor), o botão de marca tem `aria-pressed` lido da seleção (tudo em negrito, pressionado) e mostra o estado na hora, antes do documento confirmar.
- **Teclado:** `role="toolbar"`, uma parada de tabulação, setas entre os botões, Alt+F10 leva o foco para a barra e Esc devolve ao texto com a seleção intacta. Todo comando da barra também existe por atalho.
- **Link:** abre um campo ao lado da barra, com validação do endereço e o botão de remover; sem diálogo que roube o foco do texto.

## Desfazer e refazer

- **Uma ação é um passo.** Conversão de bloco, menção inserida, link colado, cartão de endereço, colagem e formatação de uma seleção desfazem de uma vez; digitação contínua se agrupa por pausa (uns 500 ms) e a troca de tipo de ação (digitar, apagar, formatar) fecha o grupo.
- **Desfazer devolve a seleção** onde ela estava, e o atalho funciona também com o foco na barra.
- **Atualização de outra pessoa não entra na pilha de quem desfaz,** para Ctrl Z nunca desfazer o que outra pessoa escreveu.
- **Reiniciar o editor** (trocar de registro) limpa a pilha: desfazer nunca traz o conteúdo do registro anterior.

## Placeholder, blocos e acessibilidade

- **Só o bloco vazio que tem o cursor mostra dica,** e ela diz o tipo do bloco; um documento vazio mostra uma dica na primeira linha mesmo sem foco. Desenhada por pseudo-elemento, sem capturar clique e com o cursor antes dela; `aria-placeholder` informa o leitor de tela.
- **Papéis:** a área editável é `role="textbox"` com `aria-multiline` e `aria-label`; o menu é uma lista (`role="listbox"` com rótulo e `role="option"` nas linhas, `aria-selected`); enquanto está aberto, o editor aponta o menu (`aria-controls`) e a linha ativa (`aria-activedescendant`), e o foco não sai do texto.
- **Anúncios em uma região educada, uma vez:** a quantidade de comandos ao abrir o menu, o bloco depois de uma conversão, a pessoa mencionada. Nunca por tecla da busca.
- **Alça de arrastar bloco,** se existir: uma só, na primeira linha do bloco sob o ponteiro, com nome acessível e equivalente por teclado.

## Movimento

- Menu e barra aparecem com um esmaecer curto (120 a 200 ms) e um deslocamento de poucos pixels; a troca de linha ativa e a conversão de bloco são breves. Nada pisca nem remonta. Com movimento reduzido, tudo muda no lugar, sem deslizar, e os anúncios continuam. Valem as regras de `movimento-e-transicoes.md` e `estabilidade-de-renderizacao.md`.

## Como conferir

- **Teclado:** digite a barra e a busca inteira sem soltar o teclado; Esc, setas, Enter e Tab; abra a barra da seleção por teclado; mude de bloco por atalho de Markdown e desfaça com um Backspace.
- **Seleção:** selecione com arrasto lento, rápido e por teclado; a barra aparece uma vez e acompanha. Clique em Negrito: a seleção permanece e a marca aplica.
- **Colagem:** cole de um editor de documentos, de uma página web, de uma planilha e de texto puro; nada de estilo, cor ou fonte entra e nenhuma marca falsa envolve o texto todo.
- **Menção e permissão:** com duas contas, uma que vê o item e outra que não; a que não vê não é oferecida.
- **Desfazer:** uma sequência de digitação, conversão, menção e colagem desfaz em passos coerentes.
- **Teste automático só de regra:** o esquema aceita e recusa o que deve (a mesma suíte para tela e API), a ordem da busca e a regra de colagem. Nunca teste que compara a posição de pixels de um menu.
