---
name: th-simulador
description: Regra da Tropical Hub para testar o que é difícil de fazer acontecer (aviso de versão nova e a animação dela, conexão que cai, servidor fora do ar, acesso retirado, aviso que chega, primeiro uso, tela vazia, prazo que vence, erro raro) sem deploy, sem mexer no banco e sem esperar - um Simulador dentro do próprio app, que só existe em localhost, teste e homologação e dispara o componente de verdade com um clique. Use ao criar ou mudar qualquer coisa que só aparece em situação rara, ao entregar animação ou aviso para alguém testar, ao preparar um ambiente de teste ou homologação, e quando perguntarem "como eu testo isso?".
---

# Simulador: provocar com um clique o que é difícil de acontecer

Se para ver uma tela, um aviso ou uma animação a pessoa precisa de um deploy, de derrubar a rede, de mexer no banco ou de esperar um prazo, ela não testa, e o defeito chega a quem usa. Todo app nosso com interface tem um Simulador: uma tela que lista essas situações e provoca cada uma na hora.

## Quando uma simulação nasce

- **No mesmo commit da funcionalidade,** sempre que a situação não aparece com poucos cliques no uso normal. A pergunta antes de entregar: a pessoa que vai conferir consegue ver isso agora, sozinha, quantas vezes quiser? Se não, falta a simulação.
- **Casos comuns:** versão nova e a chegada dela; conexão perdida e de volta; servidor recusando ou lento; permissão retirada com a tela aberta; sessão vencida; aviso ou mensagem de outra pessoa chegando; boas-vindas, primeiros passos e o que só se anima na primeira vez; tela vazia, lista enorme e texto longo; prazo vencendo, virada de dia ou de mês; pagamento, integração ou envio que falha; páginas de erro.
- **Não entra** o que se faz em poucos cliques com dado de teste: para isso, prepare o registro.
- App existente sem Simulador: crie-o quando a primeira situação dessas aparecer, só com ela.

## Como funciona

- **O que aparece é o de verdade.** A simulação finge só a origem do acontecimento (a resposta que diz que há versão nova, a queda da conexão, o evento que chega) e deixa o resto seguir o caminho real: o mesmo componente, a mesma animação, o mesmo botão com o mesmo efeito. Cópia desenhada para o teste não prova nada.
- **O gancho é pequeno:** um ponto de entrada no lugar em que o recurso já recebe o acontecimento. Se for preciso espalhar condições de teste pelo componente, o recurso está misturando origem e aparência: separe.
- **Registro declarativo:** cada simulação é um item com identificador, grupo, nome, o que a pessoa vai ver, como termina e a função que dispara. Situação nova é um item novo, sem mexer na tela.
- **Dá para repetir** quantas vezes quiser, sem limpar navegador nem banco. O que dura tem tempo máximo, mostra que está ativo e tem como parar.
- **Dispara de onde a pessoa está:** além da tela, pela busca ou pelos atalhos do app, porque aviso e animação aparecem por cima de uma tela em uso.
- **Relógio e dado de outra pessoa:** o que depende de data recebe o "agora" de um lugar só, que a simulação adianta; o que depende de registro usa dado inventado, criado pelo caminho normal do app.

## Só fora da produção

- **Quem decide é o servidor,** pelo lugar em que o app roda, com uma regra só. Lugar desconhecido conta como produção. Nunca por parâmetro no endereço, cargo da pessoa ou chave guardada no navegador.
- Em produção a tela responde que não existe, não aparece em menu, busca nem ajuda, e a função de disparo não faz nada.
- **Não grava nem atinge ninguém:** vale só na aba de quem clicou. Se a situação só existe gravando, ela cria registro de teste identificado, no ambiente de teste, e sabe apagá-lo.
- Um teste automático protege esta regra: em produção e em lugar desconhecido, nunca.

## O que a simulação não prova

Ela mostra a aparência e o comportamento da tela. Não prova que o acontecimento verdadeiro chega: isso se confere uma vez no caminho real quando ele nasce ou muda (um deploy no ambiente de teste, uma queda de rede de verdade, duas contas). Diga a quem vai testar o que foi visto de cada jeito.

## Ao entregar para alguém testar

Diga onde fica o Simulador, o nome da simulação e o que deve aparecer. Nunca peça à pessoa que rode comando, mude o banco ou espere um deploy para ver uma tela.

## Pronto quando

- A pessoa provoca a situação sozinha, no localhost e no ambiente de teste, e consegue repetir.
- Quem fez assistiu pelo Simulador ao resultado inteiro, em claro e escuro e com movimento reduzido.
- Em produção nada disso existe, com o teste que protege a regra passando.
- As instruções do projeto dizem onde fica o registro.
