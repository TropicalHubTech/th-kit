# Simular combinações

Ninguém julga um painel com o dado que calhou de existir. Em desenvolvimento, teste e homologação, a própria tela deixa escolher como o dado está e mostra o painel de verdade naquela condição. Em produção isso não existe. Base e regras do Simulador do app: `th-simulador`.

## O que se combina

Eixos independentes, um valor de cada, todos ao alcance de um clique:

| Eixo | Valores mínimos |
|---|---|
| Tempo com dado | nenhum, 1 mês, 3, 6, 12; começo no meio do período |
| Quantidade de registros | 0, 1, poucos, 100 ou mais |
| Situação | tudo tranquilo, um perto do limite, vários estourados, estouro extremo |
| Resultado | folgado, apertado, negativo, sem a medida (custo não cadastrado) |
| Período | passado, em curso, futuro |
| Tamanho | valores pequenos, milhões, nomes longos |
| Quem vê | cada papel que muda o que a página mostra |
| Resposta | normal, demorada, recusada, chegando ao vivo |

Os eixos saem do que o painel mostra: acrescente os do assunto, tire o que não existe nele. Combinação impossível fica desabilitada, com o motivo.

- **Cenários prontos** com nome para os casos que mais quebram: primeiro mês de uso, ano saudável, ano ruim, casa cheia, sem dinheiro à vista, nada ainda. Partir de um e mexer num eixo é o uso comum.
- Voltar ao dado real está sempre a um clique.

## Como se constrói

- **Finja só a origem:** a resposta da API, no formato do contrato, montada por uma função pura a partir da combinação. Cálculo, componentes, filtros, gráfico e estados são os de verdade; painel de mentira ao lado do real não prova nada.
- A função respeita as contas do negócio: total é a soma das linhas, lucro é receita menos custo. Mesma combinação, mesmo dado, sempre; sem sorteio solto, para a captura se repetir.
- O papel simulado só tira o que a pessoa vê, nunca dá o que ela não pode ver.
- **Nada se grava** e nada sai do navegador. Vale só naquela aba. Ação que mudaria dado real fica desabilitada enquanto se simula, e arquivo exportado leva no nome que é simulado.
- **Sempre se sabe que é simulação:** uma faixa discreta e fixa diz que os números são inventados, com o cenário e a saída.
- A combinação vai no endereço, para mandar o link do caso a outra pessoa e para o script de captura abrir cada um. Endereço de simulação aberto em produção mostra o dado real.
- O servidor diz em que lugar está; a tela nunca decide pelo nome do domínio. O pacote de produção não carrega os cenários.

## Uso

- O controle abre a partir da própria página do painel e também do Simulador do app. É um painel pequeno que não cobre o que se está avaliando: os números mudam com ele aberto.
- Quem desenha começa por aqui, e quem revisa percorre os cenários antes de aprovar. Defeito achado em uso real vira cenário no mesmo trabalho.
- Eixo novo no painel (medida, papel, estado) ganha o valor dele na simulação no mesmo trabalho.
