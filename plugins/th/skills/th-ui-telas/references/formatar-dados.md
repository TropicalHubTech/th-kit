Leia ao mostrar qualquer valor na tela, no e-mail ou na exportação (número, dinheiro, porcentagem, contagem, horas, duração, data, tempo relativo, lista, plural, tamanho de arquivo) e ao criar ou mudar o módulo de formatação. As palavras ao redor do valor: `textos-de-tela.md`.

# Formatar dados: um módulo, `Intl`, pt-BR e fuso de São Paulo

O banco guarda o valor exato; a tela mostra a forma mais curta que continua verdadeira naquele lugar. Quando cada tela formata do seu jeito, a mesma coisa aparece de três formas, o plural erra, a data muda de dia perto da meia-noite e a coluna não alinha.

## Um módulo só

- **Todo valor mostrado passa por um módulo de formatação** (um arquivo por app, perto de `lib/`), que cria os formatadores do `Intl` uma vez e os reutiliza. Telas, o primitivo `Time`, tabelas, avisos, e-mails e relatórios chamam esse módulo.
- **Proibido formatar à mão:** `toFixed`, `"R$ " + valor`, `valor + "%"`, `toLocaleString()` sem argumentos, `slice` em data ISO, mês escrito em lista, `n > 1 ? "s" : ""`, divisão por 1024 solta no componente.
- **Sempre com o locale explícito `pt-BR`** (e o fuso explícito). Construtor sem locale usa o do servidor na primeira pintura e o do navegador depois, e o texto troca de forma ao hidratar. Servidor e navegador chamam o mesmo módulo.
- **Criar o formatador custa muito mais do que usá-lo.** `toLocaleString(locale, opções)` cria um a cada chamada: o módulo guarda um por combinação de opções, nunca dentro de laço ou de renderização de linha.
- **O valor de máquina anda junto com o humano:** o primitivo `Time` leva o instante ISO em `datetime` e a data completa em `title`; número copiável leva o valor cru. Para estilizar partes (símbolo da moeda apagado, unidade menor), use `formatToParts`, nunca corte o texto formatado na vírgula.
- **Ordenar, somar e comparar usam o valor cru, nunca o texto.** Nome com número ordena com `Intl.Collator("pt-BR", { numeric: true })`. Busca e colagem normalizam acento, separadores e aspas antes de comparar.

## Os tipos

Saídas conferidas em `pt-BR` (confira de novo no motor que o app roda).

| Tipo | Como mostra | API |
|---|---|---|
| Contagem | 12.345; inteiro nunca tem decimal. Ano, CEP, número de pedido e identificador não agrupam: `useGrouping: false` | `NumberFormat` |
| Número compacto | 48,2 mil, 1,2 mi, 123 mil: no máximo 3 dígitos significativos e 1 decimal. Nunca "K" nem "M" escritos à mão, e 999.950 vira "1 mi", não "1000 mil" | `notation: "compact"`, `roundingPriority: "lessPrecision"`, `maximumSignificantDigits: 3`, `maximumFractionDigits: 1` |
| Dinheiro | R$ 1.234,50; moeda vem do dado, não do locale; dólar fora de contexto único sai como US$ | `style: "currency"` |
| Porcentagem | 12,3%; entra razão (0,123), no máximo 1 casa em destaque e a quantidade fixa de casas na coluna; abaixo de 0,1% diz "<0,1%", nunca "0%"; progresso arredonda para baixo (`roundingMode: "floor"`) | `style: "percent"` |
| Variação | +8,2%, sinal em todo valor menos o zero, nunca "-0%"; cor e seta somam ao sinal, nunca o substituem | `signDisplay: "exceptZero"` |
| Unidade | 88 km/h, 4,4 MB; o `Intl` conhece as unidades | `style: "unit"` |
| Data | 20 de dez., 20 de dezembro de 2026; veja a seção de datas | `DateTimeFormat` |
| Intervalo | 14 – 20 de dez. de 2026: escreve o que se repete uma vez | `formatRange` (datas e números) |
| Relativo | agora, há 2 horas, ontem, amanhã | `RelativeTimeFormat`, `numeric: "auto"` |
| Lista | Ana, Bia e Caio (sem vírgula antes do "e"); "ou" para alternativa | `ListFormat` |
| Plural | uma forma por categoria; o número dentro da frase sai pelo mesmo locale | `PluralRules` |
| Duração | duas maiores unidades (2 h e 5 min), ou relógio (1:24) em mídia e cronômetro | `DurationFormat` (ver nota) |
| Ordem de nomes | arquivo 9 antes de arquivo 10 | `Collator` com `numeric: true` |

`Intl.DurationFormat` existe nos motores atuais; onde faltar, o módulo junta as unidades pelo `style: "unit"`, e a regra das duas maiores unidades continua.

## Por superfície

O mesmo valor se escreve diferente conforme o lugar. Decida por superfície, não por componente.

| Superfície | Precisão |
|---|---|
| Tile, etiqueta, eixo de gráfico | Compacto, valor exato em `title` ou dica |
| Célula de tabela | Valor completo com casas fixas na coluna; moeda ou unidade no cabeçalho quando todas as linhas repetem |
| Detalhe, dica, confirmação | Exato, com a moeda escrita quando duas poderiam se encontrar |
| Frase, aviso, e-mail | Palavras quando leem melhor (um valor aproximado dito por extenso, "há 2 horas") |
| Campo de edição | Valor editável cru; máscara de `formularios-e-dialogos.md` |
| API, URL, JSON, banco | Forma de máquina: ponto decimal, sem agrupamento, sem símbolo, ISO 8601, inteiros nas unidades do domínio |
| Planilha | Decida e teste: célula numérica de verdade, ou CSV com a vírgula e o separador que o Excel pt-BR espera, em UTF-8 com marca de ordem. Exportação para planilha não segue a forma de máquina da API |

## Dinheiro, taxa e porcentagem guardados como inteiro

- **O valor guardado é inteiro na unidade do domínio** (centavos, décimos de milésimo, centésimos de ponto percentual). Divide-se por potência de dez só na hora de mostrar; o resultado dividido nunca volta para somar, comparar ou gravar.
- **Casas pela moeda e pela superfície:** reais com 2 casas; taxa guardada com 4 casas mostra as 4 onde a conta é conferida e menos em tile. Acima do que um `number` guarda sem erro, passe string decimal ou `BigInt` ao `Intl`, nunca `parseFloat`.
- **Nunca mais precisão do que o dado tem.** Pesquisa de 48 pessoas não mostra 22,917%.
- **Negativo:** o `Intl` pt-BR escreve o sinal na frente (-R$ 1.234,50), e o formato contábil com parênteses não existe nesse locale; se o produto quiser parênteses, é decisão de interface, em um lugar só. Nunca prefixe "-" a um texto já formatado. Sinal de menos tipográfico: `textos-de-tela.md`.
- **Várias moedas na mesma tela:** mostre o código ou o símbolo longo; nunca some valores de moedas diferentes sem converter e dizer que converteu.

## Horas: minutos e centésimos de hora

Horas são guardadas como **minutos inteiros** ou como **centésimos de hora inteiros**, nunca como hora decimal de ponto flutuante.

- **Três formas, e cada coluna usa uma só, dita no cabeçalho:**
  - horas e minutos (`8:30`) em folha de horas e totais, em algarismos tabulares, com os minutos sempre em duas casas;
  - hora decimal (`8,50 h`) em orçamento, contrato e custo, sempre com 2 casas, com a unidade no cabeçalho ou como sufixo com espaço sem quebra;
  - duas maiores unidades em frase (`2 h 5 min`).
  Nunca `8,5` e `8:30` na mesma tabela, nem meia-hora como 8,3.
- **Total passa de 24 horas sem virar dia:** `130:15`, nunca "5 d 10 h", porque hora de trabalho não é dia de calendário.
- **Zero é zero (`0:00`, `0,00 h`); o que ainda não existe é traço.**
- **A conversão entre minutos e centésimos é regra de negócio,** com a regra de arredondamento do documento de cálculo, feita em aritmética inteira no pacote de domínio. O formatador recebe o inteiro já convertido e só apresenta, nunca arredonda por conta própria.
- **Saldo e diferença** levam sinal em todo valor diferente de zero, e a cor acompanha o sinal sem substituí-lo.
- **Entrada de horas:** o campo aceita as formas digitadas pelas pessoas (vírgula decimal, dois-pontos, "h" entre horas e minutos), normaliza ao sair e mostra a leitura feita; a máscara é a de `formularios-e-dialogos.md`.

## Datas e fuso

- **Dois tipos, guardados diferente.** *Dia* (vencimento, aniversário, competência) é texto `AAAA-MM-DD`, sem hora e sem fuso, comparado como texto. *Instante* (lançamento, mensagem, log) é ISO em UTC, mostrado no fuso da empresa (`America/Sao_Paulo`) ou da pessoa.
- **Nunca `new Date("2026-12-24")`** para dia: vira meia-noite em UTC e aparece como véspera no Brasil. Para mostrar um dia, formate com `timeZone: "UTC"` a partir de `T00:00:00Z`, ou use o texto direto.
- **"Hoje" é o dia em São Paulo,** tirado do formatador do fuso, nunca de `toISOString()` (depois das 21h daria amanhã). Todo relógio da página lê a mesma função `agora`, injetável em teste.
- **Dias se somam pelo calendário, não por 86.400.000 ms;** mês soma por calendário e, em dia que não existe no mês novo, cai no último dia. Não assuma deslocamento fixo de -03:00 no código: use o nome do fuso, porque a regra de horário pode mudar.
- **Primeiro dia da semana:** o calendário civil do Brasil começa no domingo, e muito app de trabalho começa na segunda. O app decide uma vez e usa o mesmo em todo seletor, agenda, relatório e agrupamento.
- **O mês é escrito por extenso na frase** (dia, "de", mês, e o ano só quando não é o corrente). Data numérica `dd/mm/aaaa` é permitida em coluna de tabela e em campo digitado, porque no Brasil o dia vem primeiro e não há leitura ambígua; nunca `mm/dd`. Dia da semana quando ajuda a planejar; hora só quando importa, em 24 horas (`14:32`), sem forçar `hour12`.
- **Composição de "quando aconteceu":** rótulo do dia (hoje, ontem ou a data), conectivo e a hora; o ano entra quando não é o corrente. O texto sai de um helper só.
- **Relativo tem limiares:** "agora" até uns 45 segundos, minutos até uns 45 minutos, horas até uns 22 horas, dias do calendário na semana (contados no fuso de quem vê, não em blocos de 24 horas), depois a data. Todo relativo leva a data e a hora exatas no `<time datetime>` e no `title`.
- **Rótulo relativo se mantém verdadeiro sozinho:** um temporizador para a página toda, que atualiza cada rótulo só quando ele mudaria, pausa com a aba escondida e não anima a troca. Em tela ao vivo, o evento do servidor traz o instante, e a tela recalcula o texto.
- **Intervalo de dias inclui as duas pontas** na contagem ("19 dias" entre 21/12 e 8/1). A API que quer fim exclusivo recebe `fim + 1 dia`, convertido na borda e nunca na tela.
- **Hora de outra pessoa diz o fuso** quando quem lê pode estar em outro (reunião, prazo, lançamento). Na empresa toda no mesmo fuso, ele fica implícito e escrito uma vez nas configurações.

## Contagem, plural e lista

- **Plural vem de `Intl.PluralRules("pt-BR")`, não de "s".** Em pt-BR o zero conta como "um" (0 e 1,5 dão `one`), então **o zero tem sempre mensagem própria** (a de vazio). Números redondos de milhão e acima dão `many`, que exige "de" antes do substantivo; teste 0, 1, 2 e 1.000.000 em toda contagem que pode chegar lá.
- **Uma mensagem por forma, com o número dentro** formatado pelo mesmo locale. Particípio, adjetivo e artigo da frase mudam junto, e vão na mesma mensagem.
- **Lista para em duas pessoas.** O `ListFormat` junta com vírgula e "e"; depois de duas, mostre as duas e a contagem do resto como mensagem de plural; nunca "e mais 1": quando sobraria uma, mostre o nome.
- **Cortar nome no meio, texto no fim.** Nome de arquivo, caminho, URL, e-mail e identificador mantêm começo e fim e a extensão inteira, cortados em limite de palavra, medidos com a fonte do elemento; nome de pessoa, título e frase cortam no fim com `text-overflow: ellipsis`. O valor inteiro continua para leitor de tela e cópia, e a dica mostra só quando houve corte.

## Tamanho de arquivo

- **Uma base para o app todo, a mesma do limite de envio.** O que é recusado nunca pode parecer permitido: se o limite é 10 MB contados em 1.024, o tamanho mostrado conta em 1.024; se o limite é decimal, em 1.000. Escolha uma vez e escreva no módulo.
- **Rótulos KB, MB, GB, com 3 dígitos significativos e no máximo 1 decimal;** abaixo da primeira unidade, "bytes" por extenso com o singular correto. A unidade vai colada ao número por espaço sem quebra.

## Ausente, zero e tabela

- **Ausente é um traço só, o mesmo em todo o app,** com nome acessível ("sem valor"), em tom calmo. Nunca 0, `NaN`, `null`, `undefined`, "N/A" nem célula vazia. Zero real é "0", "R$ 0,00", "0%". `valor ?? 0` antes de formatar troca "não sei" por "nada".
- **Coluna numérica:** alinhada à direita (inclusive o cabeçalho), `tabular-nums`, mesma quantidade de casas em toda a coluna, a unidade no cabeçalho. Texto e data alinham à esquerda. Sinal, moeda e unidade ficam do lado fixo ou em coluna própria; senão a vírgula desalinha.

## Como conferir

- **Procura no código:** `toFixed(`, `toLocaleString(` sem locale, `"R$ "` concatenado, `* 100` seguido de "%", `new Date(` com texto só de data, `toISOString().slice(0, 10)`, `% 24`, `/ 1024` fora do módulo. Cada achado vai para o módulo ou é justificado.
- **Valores de borda em toda função:** nulo, zero, negativo pequeno, 999.950, 1.000.000, valor acima de 2^53, hora 23:59 e 00:01 em São Paulo, domingo e segunda no limite da semana. Ausente mostra traço, zero mostra zero, nada diz "-0%", `NaN` ou "1000 mil".
- **Tela com o servidor em outro idioma:** carregue a página renderizada no servidor com o navegador em inglês: sem aviso de hidratação e sem texto que muda depois de carregar.
- **Tabelas:** cada coluna numérica com a vírgula numa vertical só; reduza a largura e confira o corte no meio nos nomes de arquivo.
- **Cópia e exportação:** cole um valor da tabela na planilha e abra uma exportação no Excel e no Sheets em pt-BR; os números chegam como números.
- **Testes só de regra, no módulo de domínio:** o dia de hoje às 23h30 em São Paulo, dia de texto sem deslocar, a conversão entre minutos e centésimos, o total de horas acima de 24, o plural de 0, 1 e 1.000.000. Nunca teste que compara o texto de um formato com o texto esperado em todas as telas.
