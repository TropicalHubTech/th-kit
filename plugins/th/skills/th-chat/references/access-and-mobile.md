# Acessibilidade, teclado e celular

Leia ao montar a transcrição, o anúncio do que chega e a versão de toque. Base: `th-ui-screens/references/states-and-keyboard.md` e `responsive.md`.

## 1. Leitor de tela

- A transcrição é `role="log"` com nome, e **`aria-live="off"`**: o `log` anuncia por padrão, e texto que cresce dentro dele é lido aos pedaços, várias vezes.
- **Um anúncio à parte,** `role="status"` fora da transcrição, criado junto com a tela: diz que começou a responder, a etapa quando muda (nunca cada passo em sequência rápida), e, ao terminar, a resposta por blocos ou frases prontas. Resposta muito longa anuncia que está pronta e o começo.
- **Proposta, pergunta do agente e erro** são anunciados ao surgir, sem roubar o foco.
- Cada mensagem é um `article` com título oculto dizendo quem fala, para navegar por título. Passos recolhidos são botões com `aria-expanded`; o indicador girando é decorativo.
- Botões de ícone têm nome; a marca de fonte diz o título da fonte; o anexo diz nome e estado.

## 2. Foco

- Enviar mantém o foco no composer. Nada que chega (resposta, cartão, sugestão) move o foco.
- Decidir uma proposta leva o foco à linha de estado do mesmo cartão. Remover da fila ou tirar uma ficha leva à seguinte, senão ao composer.
- Refazer, pedir de novo, salvar ou cancelar uma edição tiram da tela o botão que tinha o foco: ele vai para o composer. No toque, fica onde está, para não levantar o teclado.
- O voltar do navegador abre a conversa que estava na tela. Conversa que a pessoa abre é um passo do histórico; endereço que só acompanha a tela, não.
- Abrir o painel foca o composer; fechar devolve ao gatilho.
- A transcrição é alcançável por teclado e rola com as setas e Page Up.

## 3. Mapa de teclado

| Onde | Teclas |
|---|---|
| Composer | as de `composer.md` |
| Fora de campo | as convenções de `states-and-keyboard.md` (`/` busca conversa, `?` mostra os atalhos) |
| App | um atalho declarado para abrir o painel e um para conversa nova, sem tomar os do navegador |
| Lista de conversas | setas, Enter abre, menu da linha pelo teclado |
| Transcrição | Tab alcança ações, fichas e cartões na ordem da leitura |

## 4. Celular

- **Tela inteira,** com cabeçalho de uma linha (voltar, título, menu) e a lista de conversas como tela própria. O botão voltar do aparelho fecha na ordem: folha aberta, conversa, chat.
- **Teclado na tela:** o composer fica em cima dele e a última mensagem continua visível (`dvh`, `visualViewport`, `interactive-widget`: `responsive.md`). Só a transcrição rola; a página atrás, não (`overscroll-behavior: contain`).
- **Área segura** embaixo do composer. Campo com 16 px, senão o iOS amplia a tela.
- Alvos de 44 px; Enter quebra linha; anexar oferece câmera, fotos e arquivos pelo seletor do sistema.
- Toque longo na mensagem abre as ações numa folha, e não impede selecionar texto pelo menu "selecionar".
- Tabela e código rolam dentro da própria caixa; a página nunca rola de lado.
- Sair do app não interrompe o turno; ao voltar, a tela retoma de onde o servidor está.
