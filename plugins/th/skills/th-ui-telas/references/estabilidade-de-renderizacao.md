# Estabilidade de renderização: nada pisca

Interface que pisca, "dá flick" ou perde o hover quando alguma coisa atualiza ao fundo parece quebrada, mesmo com o visual certo. A causa quase sempre é a mesma: o bloco é **recriado** a cada atualização de estado, e o elemento novo recomeça animação, perde hover, foco e rolagem. Estas regras valem para qualquer interface (web, Electron, terminal gráfico).

## Regras

1. **Nunca recrie o que já está na tela por causa de uma atualização de estado.** Proibido refazer a lista inteira (`replaceChildren`, `innerHTML`, trocar o nó pai) para refletir uma mudança pequena. Reconcilie por chave estável: reaproveite o elemento existente e atualize só o texto, os atributos e as classes que mudaram; crie só o que é novo e remova só o que saiu. A chave é o id do registro: nunca o índice (o nó reaproveitado só troca o texto), nunca um valor novo a cada render e nunca `id-índice`, e o elemento da lista não leva chave de ordenação ou filtro, ou é trocado inteiro. Seleção e estado de interação ficam guardados por chave, nunca no nó.
2. **Animação de entrada só quando o item chega de verdade.** A animação é do evento "apareceu", nunca do render. Guarde o que já foi mostrado (chave, classe ou flag) e não anime de novo no redesenho do mesmo item. Animar a cada render é a causa mais comum de pisca.
3. **O que se revela no hover ou no foco aparece sem transição de entrada** (já na opacidade final) e só some com transição curta. Nunca dependa de o navegador recalcular `:hover` depois de uma reconstrução.
4. **Rótulo calculado nunca cai em "padrão" por falta de dado momentânea.** Se a informação ainda não chegou ou veio parcial, mantenha o último valor conhecido (ou o valor salvo da sessão) até chegar um valor novo e válido. Um chip que alterna entre o valor certo e um valor padrão é um bug, mesmo que dure um quadro.
5. **Relógios e contadores vivos usam um único timer por tela** que troca só o texto dos nós afetados; nunca re-renderizam o bloco pai.
6. **Atualização frequente (stream, tick, evento a cada poucos centésimos) é coalescida e comparada:** agrupe no próximo quadro (`requestAnimationFrame`) e compare uma assinatura do que será exibido com a anterior; se for igual, não toque no DOM.
7. **Preserve estado de interação em toda atualização:** foco, posição de rolagem, seleção de texto, popover ou menu aberto, item arrastado, valor digitado. O que chega acima do que a pessoa está lendo não empurra a linha dela: corrija a rolagem ou mostre a contagem de novos (`movimento-e-transicoes.md`). Controle que o usuário acabou de mudar mostra o novo valor **na hora** (atualização otimista) e só reverte se o salvamento falhar; nunca redesenha com o valor antigo esperando a confirmação.
8. **Estado de carregamento e de erro não trocam o layout do conteúdo** (reserve o espaço; transição curta de opacidade, sem salto).
9. **Dado do servidor passa por cache de consulta (TanStack Query).** Mantenha a chave estável por recurso, troque só o dado alterado (compartilhamento estrutural) e use o último valor conhecido como `placeholder` durante a revalidação, para a tela não voltar a "carregando" ao atualizar. Um evento de tempo real invalida ou atualiza a chave afetada; nunca refaz a lista inteira.

## Como provar antes de entregar

- Meça: com um observador de mutações (MutationObserver) na área alterada, em ociosidade e com uma atualização frequente simulada (ex.: a cada 500 ms), o número de elementos **substituídos** por segundo tem de ser zero para tudo o que não mudou.
- Com o mouse parado sobre um controle de hover e depois movendo-o para fora do controle, capture quadros (ou meça a opacidade/posição) e confirme que não há quadro escurecido nem deslocado.
- Feche e reabra o item aberto (popover, menu) durante as atualizações: ele não pode fechar nem perder o foco.
- Meça o salto de layout com um `PerformanceObserver` de `layout-shift` durante as atualizações: a soma é zero.
- Repita em tema claro e escuro e com movimento reduzido.

## Para quem briefa (designer, executor, subagente)

O briefing de qualquer tarefa que escreva ou altere interface repete estas regras e exige a medição acima no resumo. Um componente novo que atualiza com frequência nasce já com reconciliação por chave, não como correção posterior.
