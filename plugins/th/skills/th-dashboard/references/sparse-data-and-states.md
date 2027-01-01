# Pouco dado e estados

Um painel desenhado com o ano cheio quebra no primeiro mês de uso, que é quando se decide se ele presta.

## Pouco dado

- **Um mês:** os indicadores ganham o destaque; no lugar da linha do tempo entra a composição do mês. Nada de ponto solto num eixo de doze meses.
- **Um registro:** sem linha de total que repete a única linha. Some a busca só se a lista nunca teve mais registros; filtro ligado não conta como lista pequena.
- **Séries que se sobrepõem** (lucro quase igual à receita): os rótulos se afastam e a forma muda para uma que separe as duas, como a coluna dividida.
- **Uma série muito menor que as outras:** ela é escrita em número. Eixo quebrado ou logarítmico, não.
- **Começou no meio do período:** o texto diz desde quando se mede, uma vez, junto do que ele afeta. A mesma ressalva em vários cartões vira ruído.

## Zero, vazio e desconhecido

Três coisas diferentes, três aparências: zero medido é marca na base; nada a medir é traço; ainda não registrado é espaço marcado com o motivo na dica. A linha para no último ponto conhecido e nunca desce a zero por falta de dado. Buraco no meio interrompe a linha.

## Período em curso

- Marcado no gráfico e no texto. Receita do mês inteiro com custo até hoje dá lucro alto demais: diga isso ao lado do lucro, ou compare até a mesma data.
- Projeção só com método que o cliente aprovou, tracejada e com nome.
- Indicador que resume o ano diz até quando conta.

## Estados do bloco

| Estado | O que aparece |
|---|---|
| Carregando | Esqueleto com a forma e a altura finais, na mesma grade |
| Atualizando | O dado anterior continua; só depois de um tempo perceptível, um sinal discreto |
| Recusado ou falhou | No bloco, com o motivo e tentar de novo; os outros blocos seguem |
| Velho | O último dado com a hora dele; nunca troque dado bom por vazio |
| Vazio de verdade | O motivo e o que fazer para haver dado |
| Vazio pelo filtro | Ver `filters-and-interaction.md` |
| Sem permissão para parte | A página se monta só com o que a pessoa vê, sem cadeado nem buraco |

Todos os estados ocupam a mesma caixa: trocar de um para outro não desloca o vizinho.
