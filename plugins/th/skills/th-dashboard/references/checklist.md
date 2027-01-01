# Conferência

## Casos a capturar

Todos se abrem pela simulação (`references/simulating.md`), pelo endereço da combinação.

Dado: um registro e um mês; três meses; doze meses; ano sem custo ou sem a medida principal; ano futuro; valor negativo; estouro acima de 200%; lucro quase igual à receita; cem registros; nome longo; valores de milhões.

Atenção: nenhum item, um, cinco, mais de cinco.

Estados: carregando, recusado, atualizando, filtro com zero linhas, busca sem resultado, pessoa que não vê dinheiro.

Tela: 1440, 1280, 1024, 768, 390 e 320 px, claro e escuro, movimento reduzido, zoom de 200%.

## Medir, não achar

- **Alinhamento:** blocos da mesma linha têm topo e base iguais (diferença de 0 px); todas as superfícies compartilham as verticais da página.
- **Buraco:** nenhum bloco tem mais de um terço da altura sem conteúdo.
- **Destaque:** o corpo do valor principal é pelo menos o dobro do rótulo e maior que qualquer outro número da página.
- **Filtro:** ligar e desligar cada um, com zero linhas, não move o controle clicado nem a rolagem.
- **Tempo real:** dado novo troca zero elementos do que não mudou.
- **Paleta:** `check-palette.ts` sem falha nos dois temas.
- **Conta:** o número de cima é a soma da tabela, e a dica bate com a célula.

## Olhar

Diminua a captura a 25%: o que se vê primeiro é a resposta? Os blocos formam uma grade ou ilhas? Cubra os títulos: dá para dizer a que cada bloco pertence? Ponha ao lado de um produto que a pessoa admira: qual parece inacabado, e por quê?

## Defeitos que reprovam

- Ponto solto num eixo vazio; rótulos de série um sobre o outro.
- Quatro números iguais em tamanho, soltos entre duas linhas.
- Coluna lateral vazia ao lado de um gráfico cheio.
- Controles que somem, ou página que encurta, ao filtrar.
- A mesma ressalva repetida em cada cartão.
- Total que repete a única linha.
- Vermelho em algo que não pede ação; verde em custo que subiu.
- Frase de abertura genérica, que serviria com qualquer dado.
- Só a versão com o ano cheio foi capturada.
- Painel sem simulação das combinações em dev e homologação, ou com ela alcançável em produção.

A entrega traz a matriz `caso | capturado | veredito` e o resultado de cada medição.
