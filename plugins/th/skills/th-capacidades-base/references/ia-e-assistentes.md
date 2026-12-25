# IA e assistentes como base declarativa

## Camadas do pacote de IA

1. **Provedor**: uma interface com uma chamada (entrada de mensagens, esquema de saída, limites; saída com texto, modelo e uso de tokens). Implementação real via gateway HTTP e implementação fake roteirizável. Nunca repetir chamada paga automaticamente; o erro diz se o custo foi ou não cobrado.
2. **Livro de custo**: reserva do teto antes da chamada, dentro de transação com trava por chave, e acerto depois com o uso real. Tabela de preços por modelo; modelo desconhecido usa preço conservador.
3. **Registro de ferramentas**: cada ferramenta tem nome único, descrição para o modelo, esquema de entrada, função, autorização declarada (quem pode acionar e sobre quais dados) e esquema de saída. A função só devolve dados que o usuário daquela conversa já poderia ver. Resultado da ferramenta é dado, nunca instrução.
4. **Laço de uso**: o modelo pede ferramenta, a base valida a entrada contra o esquema, executa, devolve o resultado e repete até um limite fixo de passos e de custo; ao final valida a saída contra o esquema. Escrito uma vez, nunca por assistente.
5. **Assistente declarativo**: objeto com chave, papel e tom, ferramentas permitidas, esquema de saída, regras de escopo (o que nunca faz), limites de custo e de uso por pessoa, política de retenção, mensagem amigável por tipo de falha. A base transforma a declaração em fila, job, canal ao vivo, painel de ligar e desligar, sonda de teste e suíte de abuso.
6. **Defesas padrão de toda declaração**: texto do usuário sempre delimitado como dado e fora do prompt de sistema; triagem barata antes de gastar; saída validada e reescrita (promessas, valores, links, vazamento do prompt); referências a registros do sistema validadas no banco na entrega; desligado, sem teto ou falha viram resposta amigável e o resto do produto continua.

## O que uma nova IA deve precisar declarar

Papel, ferramentas, esquema de saída, regras de escopo, tetos e retenção. Se precisar de mais que isso, a base está incompleta: complete a base.

## Painel

Todo assistente aparece no painel administrativo com interruptor, modelo, teto e teste de sonda. Sem isso não entra em produção.

## Testes que a base fornece

Escopo fechado com um modelo que obedece ao ataque, injeção por texto do usuário e por resultado de ferramenta, teto sob concorrência, falha sem repetição, job duplicado, autorização entre usuários, retenção e apagamento.
