# Indicadores

## Anatomia

De cima para baixo, no mesmo alinhamento à esquerda:

1. **Rótulo:** o nome que a pessoa usa, 13 a 14 px, cor secundária legível. Sem maiúsculas espaçadas.
2. **Valor:** 28 a 36 px nos comuns, 40 a 56 px no principal, peso forte ou a fonte de título da marca, algarismos de largura igual (`tabular-nums`), entrelinha perto de 1. Proporção de pelo menos 2 para 1 sobre o rótulo; abaixo disso o número não se destaca.
3. **Contexto:** uma linha, 13 px. A comparação, a parte do todo ou a meta. Só uma das três, a que muda a decisão.
4. **Forma pequena, quando ajuda:** sparkline, barra de proporção ou medidor, na largura do cartão.

Unidade e símbolo menores ou mais claros que o algarismo, sem quebrar linha. Todos os cartões da fileira têm as mesmas quatro linhas reservadas: um cartão sem contexto não sobe a base dos outros.

## Quantos

De 3 a 5 na faixa. O sexto indica que há duas perguntas na página. Indicador que é conta simples de outro (lucro e margem) vai junto dele, como contexto, a não ser que as pessoas o acompanhem pelo nome.

## Mostrar a relação

Quando os números formam uma conta, a tela mostra a conta: receita se divide em custo e lucro. Uma barra única com as partes, ou os indicadores na ordem da conta, vale mais que quatro caixas iguais.

## Valor

- Arredonde para decidir: compacto no indicador, exato na dica e na tabela. Mesma precisão em toda a fileira.
- Compacto só a partir da ordem em que o valor exato atrapalha; valor pequeno sai inteiro.
- Negativo com sinal e cor de alerta. Zero de verdade é "0"; desconhecido é "sem registro", nunca zero.
- Porcentagem com no máximo uma casa. Proporção que passa de 100% não é cortada em 100.
- Formatos: `formatting-data.md` de `th-ui-screens`.

## Comparação

- Diz contra o quê, em palavras curtas: mês anterior, mesmo período do ano passado, contratado, meta cadastrada.
- **Só compare iguais:** período em curso contra os mesmos dias do anterior, ou não compare.
- Variação leva sinal, seta e cor; a cor segue o que é bom para aquele indicador, e custo que sobe não é verde. Sem direção boa conhecida, fica neutra.
- Base zero ou inexistente não vira porcentagem: sai a diferença absoluta ou nada.
- Sem histórico, a linha de contexto traz outra verdade (parte do todo, desde quando se mede), nunca uma variação vazia.

## Sparkline

Mostra a forma, não valores: sem eixo, grade nem dica, com o último ponto marcado. Só com cinco pontos ou mais. Com menos, o cartão usa barra de proporção ou nada.

## Medidor de limite

- Barra horizontal com o limite marcado. Passou: a parte excedente aparece em cor de estouro e a escala cresce para caber, com o limite ainda visível.
- Faixas (tranquilo, perto, passou) são regra de negócio: use as do produto e diga onde começam.
- Texto do consumo e do total junto da barra. A barra sozinha não informa.
- Medidor de ponteiro e velocímetro, não: gastam área para um número.
