Leia ao escrever, revisar ou traduzir qualquer palavra que a pessoa lê na tela (botão, rótulo, erro, tela vazia, confirmação, aviso, e-mail do sistema) e ao decidir caixa alta e baixa, aspas, traços e espaços. Formato de número, dinheiro e data: `formatar-dados.md`.

# Textos de tela: palavras, caixa e tipografia em pt-BR

Texto de tela costuma ser escrito por último, por quem escreveu o código, com as palavras do código. A pessoa lê "Erro", "Inválido", "Enviar", "Sim" e não sabe o que acontece. Toda frase da tela diz o que acontece, na palavra de quem usa, antes de a pessoa precisar perguntar.

## Onde mora o texto

- **Um módulo de mensagens por app** guarda todo texto de tela. Componente chama a mensagem pela chave; nunca escreve frase no JSX misturada com variável.
- **O servidor devolve código, a tela escolhe o texto.** Erro de API traz código e campo (ver `formularios-e-dialogos.md`); o texto que a pessoa lê nunca é `error.message`, nome de exceção, status HTTP nem texto cru do servidor.
- **Cada mensagem é uma frase inteira com marcadores** (nome, número, data), nunca pedaços concatenados: a ordem das palavras e a concordância mudam com o dado. Contagem que muda a frase (um ou vários) usa o plural de `formatar-dados.md`, e a concordância vale para todas as palavras da frase (substantivo, adjetivo, particípio), nunca "(s)" nem "(a)".
- **Glossário do projeto** (o `docs/glossary.md`, quando existir): cada conceito tem um nome só, o mesmo em tela, e-mail, ajuda e documentação. Nome novo de termo do negócio entra lá antes de entrar na tela.

## O que cada texto contém

| Momento | O texto contém | Tamanho de referência |
|---|---|---|
| Botão, link, item de menu, aba | O verbo e o objeto. Link diz o destino. Cancelar, Fechar, Voltar e Avançar dispensam objeto | 1 a 4 palavras, até uns 28 caracteres |
| Erro de campo | O que falta ou o formato esperado, com a saída; nunca a palavra "inválido" nem o nome do campo repetido | 1 frase |
| Erro de ação | O que não aconteceu (e com o quê), o motivo quando ajuda, o que fazer agora. O código fica numa segunda linha discreta, para o suporte | até 2 frases, uns 160 caracteres |
| Vazio de verdade | Do que é a tela, por que vale ter o primeiro item e a ação que o cria, dentro da própria tela vazia | título até 6 palavras, 1 a 2 frases |
| Busca ou filtro sem resultado | O que não casou, entre aspas, e a saída (limpar o filtro) | título e 1 frase |
| Confirmação destrutiva | Título que nomeia a ação e o objeto, corpo que diz o que vai junto e para quem, se dá ou não para desfazer; botão repete o verbo do título | título até 10 palavras |
| Ação desfazível | Nada de diálogo: faz, e um aviso com Desfazer por 5 a 8 segundos | aviso até 10 palavras |
| Aviso de conclusão | O objeto primeiro, depois o verbo no passado e, se couber, onde | 1 frase curta |
| Espera | O que está acontecendo e quanto já foi, com número real; sem número, só o que está acontecendo | 1 linha |
| Placeholder | Um exemplo realista do formato, nunca instrução nem repetição do rótulo | 1 linha |

Os tamanhos são referência: pt-BR ocupa 20 a 30% mais que o inglês, então o botão e a coluna têm de aguentar o texto maior sem cortar. Frase com mais de uns 20 palavras vira duas.

## Estilo

- **O botão é o que acontece ao clicar.** Verbo no infinitivo (Salvar, Criar tarefa, Convidar pessoas), nunca no imperativo, e o mesmo modo em todo o app. Proibidos como rótulo sozinho: OK, Sim, Não, Enviar, Confirmar, Prosseguir, Aceitar, Clique aqui, Saiba mais sem destino. Em diálogo, o botão que confirma repete o verbo do título: pergunta e resposta se leem como uma frase.
- **Nunca "Tem certeza?".** Ela pede dúvida e não informa nada. Faça a pergunta real, diga o que se perde e se volta. Só confirma o que é destrutivo e definitivo; o resto desfaz. Confirmação para o que a pessoa faz vinte vezes por dia vira ruído que ela aprende a pular.
- **Erro diz o que houve e a saída, sem culpar.** Proibidos: "Algo deu errado", "Erro", "Erro inesperado" sozinhos, "Inválido", "Ops", piada, ponto de exclamação, código ou `error.message` como mensagem, e verbos que põem a falta na pessoa (você esqueceu, você deve, ilegal, errado). Diga o que é preciso. Quando a falha não é do campo (rede, sessão, serviço fora do ar), diga o que a pessoa pode fazer agora.
- **Vazio aponta para a frente.** Proibidos: "Nenhum dado", "Nada aqui", painel em branco. A ação e a peça desenhada estão em `acabamento-visual.md`.
- **Aviso diz o que foi feito a quê.** Proibidos: "Sucesso!", "Pronto", "Operação concluída", "Salvo com sucesso": a pessoa fica conferindo se funcionou. Pode acrescentar Desfazer quando dá para desfazer. Texto de aviso que some sozinho nunca é a única fonte de uma informação necessária.
- **Verbos com sentido próprio, em todo o app:** excluir é definitivo; remover tira de um contêiner que continua existindo; arquivar esconde e dá para voltar; cancelar desiste do que está em andamento; fechar sai de uma janela sem mexer em dado. Entrar e Sair para a conta, nunca "logar" nem "login" como verbo. "E-mail" com hífen, em todo lugar.
- **Voz:** "você" para a pessoa, "a gente" e "nós" pouco e só para o produto. Chame quem usa de "pessoa" ou pelo papel, nunca de "usuário" em tela. Sem flexão de gênero que a tela não conhece: nada de "bem-vindo(a)", "o(a)"; reescreva a frase de modo neutro.
- **Comece pelo que importa.** Os primeiros dois a três termos da linha carregam o sentido, porque quem varre lista ou menu lê o começo. Corte aberturas de enchimento (por favor, note que, infelizmente, é possível). "Por favor" não existe em controle; num fluxo, no máximo um, quando se pede um favor de verdade.
- **Verbo que não depende do aparelho:** selecionar, escolher ou o nome do objeto; "clicar" e "tocar" só quando a instrução existe em um aparelho só.
- **Números são algarismos** ("3 convites pendentes"). "Um" fica por extenso quando é artigo ou parte de expressão fixa. Sempre que a frase muda com a quantidade, é uma mensagem com plural (`formatar-dados.md`). Ordinal usa o indicador que concorda com o gênero (1º, 2ª), nunca grau nem letra sobrescrita.
- **Máximo de um ponto de exclamação por tela, só em sucesso.** Nunca em erro, aviso de risco ou destrutivo.
- **Tom muda com o momento, a voz não.** Sucesso, breve e caloroso; rotina, neutro; espera, honesto sobre andamento e tempo; erro, calmo e específico, com "desculpe" só quando a falha é nossa; destrutivo, sério e exato, nomeando o objeto; primeiro uso, animador, uma ideia por tela.
- **Palavra de fora do idioma** só quando é o nome que o time e o cliente já usam (Backup, PDF, link); o resto em português.
- **Termo interno nunca aparece:** nome de tabela, de campo, de papel técnico, de serviço e identificador não são texto de tela.
- **Literal, sem slogan.** Título e descrição dizem o que a coisa é ou faz. Proibidos na interface do produto: frase de efeito, título engraçadinho e a construção que nega uma coisa só para afirmar outra.
- **Número de vitrine só com fonte.** Quantidade de clientes, ganho em porcentagem, nota e depoimento são dados reais que alguém do projeto confirmou; sem isso, mostre o próprio produto. Nunca invente um para preencher o layout.
- **Dados vizinhos se separam pelo layout, não por caractere.** Nada de juntar informações com ponto no meio, barra vertical ou traço: use espaço, coluna ou linha própria. O separador das migalhas e os sinais que fazem parte de um formato (data, intervalo, caminho) continuam.
- **Fonte monoespaçada só para texto de máquina** (código, comando, identificador), nunca em rótulo, data, opção de menu ou número de destaque.
- **Texto legal, de marca e de contrato** tem redação própria: sinalize, não reescreva.

## Caixa alta e baixa

Uma convenção só, para todo texto de interface: **só a primeira palavra em maiúscula** (caixa de frase), em botão, título, cabeçalho, aba, menu, rótulo, coluna, placeholder, opção e dica.

- **Mantêm a própria caixa:** nome próprio de pessoa, empresa, produto e funcionalidade tratada como nome; siglas (PDF, CPF, CNPJ, CEP, ID, API); nome de marca com caixa própria. O projeto lista os nomes de produto no glossário para ninguém baixar a caixa por engano.
- **Em pt-BR ficam em minúscula,** mesmo no meio de rótulo: dias da semana, meses, nomes de idioma e gentílicos. Só maiúscula no começo da frase ou do rótulo.
- **Pontuação segue a caixa:** botão, aba, título, rótulo e coluna sem ponto final; frase inteira (aviso, erro, descrição, corpo de vazio) com ponto.
- **Maiúscula em bloco só quando a marca do projeto a usa,** e só em meta pequena (etiqueta). Sobretítulo em cima de cada título é enfeite: sai. Quando existe, é feita por CSS (`text-transform: uppercase`, com espaçamento entre letras), com o texto escrito em caixa de frase e `lang="pt-BR"` na página para os acentos se manterem. Nunca `capitalize` (põe maiúscula em toda palavra, até "de" e "da"), nunca texto digitado em caixa alta.
- **Acento é obrigatório** em toda tela, inclusive em placeholder, aria-label e e-mail. Texto sem acento é defeito.
- **Frase inteira em lugar de rótulo** segue a mesma caixa de frase. Conteúdo que a pessoa digitou, texto legal, identificador e log não se alteram.

## Tipografia em pt-BR

Digite o caractere certo direto no módulo de mensagens (UTF-8), uma vez. Não conte com normalizador em tempo de execução, e nunca reescreva o que a pessoa digita.

| Marca | Caractere | Regra |
|---|---|---|
| Aspas | “ ” | Par primário. Aspas dentro de aspas, ‘ ’. Nunca " reto nem « » |
| Apóstrofo | ’ (U+2019) | Sempre o curvo, e o mesmo sinal que fecha a aspa simples. Raro em pt-BR (d’água) |
| Intervalo de números, horas e dias | 10–20, 9:00–17:30, seg.–sex. | Meia-risca (U+2013), sem espaços. Com "de" e "a" por extenso, sem traço |
| Sinal de menos | −12 | U+2212 só em número para ler (tile, frase, título), que tem a largura do sinal de mais. Em célula de tabela e em tudo o que alguém copia para planilha, fica o hífen que o `Intl` entrega |
| Reticências | … | Um caractere. Em texto de andamento e em corte; nunca três pontos |
| Multiplicação | × | Entre números e depois de fator (2×, 1920×1080), nunca a letra x |
| Espaço sem quebra | U+00A0 | Entre o número e a unidade (10 kg, 8 h, 15 min), entre R$ e o valor, entre "nº" e o número, e entre mês abreviado e dia quando a linha poderia terminar entre eles. Uma linha nunca termina entre um número e o que ele mede |
| Ordinais | º ª (U+00BA, U+00AA) | 1º, 2ª, nº 5. Nunca grau (°) nem sobrescrito |
| Grau, minuto, segundo | °, ′, ″ | Para temperatura, ângulo e coordenada; ′ e ″ também para pés e polegadas |
| Porcentagem | 12,3% | Sem espaço, como o `Intl` pt-BR entrega |
| Dinheiro | R$ 10 | Com espaço sem quebra, como o `Intl` entrega |
| Setas e símbolos | → ± | Os caracteres de verdade, nunca "->" nem "+/-" |

**Qual regra vale onde.** Mensagem que uma pessoa copia e manda a cliente, parceiro ou colega (`th-mensagem-cliente`) não leva travessão nem Markdown. O texto do próprio produto (tela, aviso, e-mail do sistema, ajuda) segue esta tabela, que usa a meia-risca de intervalo, o sinal de menos e a marca de célula vazia por serem caracteres próprios, e não traço de frase. O travessão de pausa dentro de frase também fica fora do texto de tela, por estilo: use vírgula, dois-pontos ou ponto.

**Cuidado com o `Intl` em pt-BR:** moeda e contagem compacta já saem com espaço sem quebra, mas unidade (4,4 MB) sai com espaço comum. O módulo de formatação troca por U+00A0 ou o elemento ganha `white-space: nowrap`.

**CSS global, uma vez:**
- título, legenda e diálogo com `text-wrap: balance`; parágrafo e item de lista com `text-wrap: pretty`; texto que está sendo digitado ou contado com `text-wrap: wrap`, porque o balanceamento refaz as linhas a cada mudança;
- `hyphens: manual` em título, botão, rótulo, link, cabeçalho de tabela; `hyphens: auto` só em texto corrido numa coluna estreita, com `lang="pt-BR"` e limites (palavras de 6 letras ou mais). Texto justificado sem hifenização cria rios: deixe alinhado à esquerda;
- URL, hash, e-mail e token em conteúdo de usuário com `overflow-wrap: anywhere`;
- `font-variant-numeric: tabular-nums` em tabela, total, relógio, contador e progresso; proporcional num número isolado de destaque e em texto corrido, nunca no `body`;
- `font-synthesis: none` e carregue todo peso e estilo usado, porque negrito e itálico inventados pelo navegador ficam feios;
- sobrescrito e subscrito com `line-height: 0`.

**Código e dado ficam como estão:** código, comando, identificador, data ISO, telefone, CEP e valor em CSV não recebem aspas curvas nem menos tipográfico. Busca e colagem normalizam aspas, apóstrofos, meia-risca, menos e acento antes de comparar, para "d’água" e "d'água" acharem o mesmo.

## Como conferir

- **Procura mecânica no módulo de mensagens e nos e-mails:** aspas retas, `...`, ` - ` e `--` em texto, `(s)` e `(a)`, "R$" colado no número, "Erro", "Inválido", "Ops", "Sucesso", "OK", "Tem certeza". Cada achado é corrigido ou justificado em uma linha.
- **Leia cada tela inteira em voz alta:** cada botão completa "eu quero…"; cada erro responde "o que houve?" e "o que faço?".
- **Dispare cada erro que der** (campo errado, sem rede, sessão vencida, recusa do servidor): nenhum mostra código, `error.message` ou frase genérica quando o campo é conhecido.
- **Esvazie os dados e filtre até não sobrar nada:** os dois estados têm texto e saída próprios.
- **Teste de folga:** estique todo texto em 35% (ou rode com palavras longas): nenhum botão corta e nenhum rótulo quebra embaixo do campo.
- **Termos:** busque o glossário em tela, e-mail e ajuda; o mesmo conceito com dois nomes é defeito.
- **Capturas:** títulos sem última linha de uma palavra só, colunas numéricas com a vírgula alinhada, nenhuma linha terminada entre número e unidade, nenhuma barra de rolagem horizontal por texto longo.
- **Diga o que não conferiu:** texto que vem do servidor, e-mail em cliente real, leitor de tela.
- **Teste automático só de regra:** a função que escolhe o texto pelo código de erro e a que decide a concordância. Nunca teste que compara a frase pronta.
