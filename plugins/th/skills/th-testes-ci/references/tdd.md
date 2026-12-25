# Desenvolvimento guiado por teste

Trabalhe em ciclos curtos vermelho → verde → refatorar: escreva um comportamento como teste, veja falhar, implemente e só então arrume o código mexido. Leia o glossário e os ADRs do projeto, se existirem, qualquer que seja o nome do arquivo, para o teste usar os termos do domínio.

## Decida se o teste se justifica

Escreva teste só quando a mudança cria ou altera uma regra em que usuários ou chamadores vão confiar daqui para frente. Teste existe para pegar regressão realista dessa regra; cobertura sozinha não é motivo. Se a mudança não cria essa regra, diga em uma linha e implemente sem o ciclo.

O teste descreve o que o sistema faz. Não escreva teste que afirma ausência de feature, rota, opção ou padrão. Rejeição ou padrão prometidos são comportamento: teste o resultado (o endpoint devolve 401 sem credencial, ou a ação destrutiva começa desligada). Ao remover comportamento, apague os testes que o cobriam, ache quem ainda chama e rode o que sobrou; a suíte restante só cobre o que já testava, então confira os chamadores que ficaram.

Não escreva teste enquanto esboça design, tela ou ideia. Escreva quando o comportamento estiver combinado e você for construí-lo.

## Escolha o teste

Antes de escrever, nomeie o requisito que define o resultado esperado, as condições iniciais e a falha realista que o teste deve pegar.

- Teste pela interface dona do comportamento (API pública ou módulo interno). Prefira interfaces que já existem e a convenção de teste ao lado do código.
- Use colaboradores reais quando o comportamento deles faz parte do que o teste afirma. Substitua dependência só para controlar tempo, aleatoriedade ou falha, ou quando ela está fora da afirmação. A seção "Evidência" diz o que conta como prova e quando um dublê serve.
- Cubra caminho crítico e lógica complexa. Não cubra todo caso de borda.
- Não exponha estado privado nem crie método, wrapper ou configuração públicos só para facilitar o teste. Se a própria interface está em questão, trate o desenho dela como tarefa própria.

## Ciclo

Feature e correção seguem o mesmo ciclo. No bug, o primeiro teste reproduz a falha relatada pela interface mais estreita que é dona do comportamento, na convenção de teste ao lado desse código.

1. Escolha o menor comportamento observável.
2. Escreva um teste focado nele.
3. Rode antes de mudar código de produção e confirme que falha porque o comportamento falta. Se falhar por erro de setup ou do teste, conserte o teste primeiro. Se passar, veja se o comportamento já existe; se existir, reporte em vez de mudar produção; se o teste não enxergou o comportamento, conserte o teste.
4. Faça a mudança mais simples, com qualidade de produção, que o faça passar. Não antecipe o próximo teste.
5. Rode e confirme que passa.
6. Refatore o código mexido se a posse ou a coesão piorou, e rode de novo.
7. Escolha o próximo comportamento com o que aprendeu. Não escreva todos os testes antes.

Bug intermitente: o teste de regressão é determinístico e você diz o que ele trava. Se o bug for de uma classe maior, corrija o caso relatado primeiro e só então olhe os irmãos.

## Mantenha a expectativa honesta

Mude o resultado esperado só quando o requisito mudou, o teste estava errado contra o requisito, ou uma mudança de interface mantém o mesmo comportamento protegido. Diga por quê. A saída nova da implementação nunca é motivo para mudar a expectativa.

Estes movimentos deixam o vermelho verde sem corrigir o comportamento. Não use:

- atualizar asserção, snapshot ou fixture para casar com a saída nova
- semear no setup um estado que o fluxo real não garante (flag, backfill, dado inicializado)
- zombar da lógica ou da integração que o teste diz conferir
- aceitar erro como sucesso, ou testar só a rejeição educada quando o requisito é o caminho que funciona
- pular o teste, marcar como falha esperada ou tirá-lo da execução
- calcular o valor esperado com a mesma lógica do código de produção

Se um teste vermelho válido precisa de decisão de domínio, de pré-requisito que falta ou de trabalho fora do escopo, deixe o teste vermelho, mantenha o que já foi feito e reporte o bloqueio e que o trabalho não terminou. Pedido só de reproduzir o bug termina com o teste vermelho e não autoriza corrigir produção.

## Quando um teste que falha é impraticável

Não monte infra grande de teste, E2E lento ou mock elaborado só para cumprir o ciclo. Antes de implementar, explique o limite e escolha outra conferência que mostre o comportamento faltando e depois presente (script, comando, fluxo no navegador, log). Se nada puder rodar, reporte a lacuna.

Teste escrito depois da implementação ainda protege regressão, mas não é evidência de teste primeiro. Se você rodou contra o código antigo para mostrar que falharia, diga que foi isso.

## Validação

Em cada ciclo, rode o teste focado e os vizinhos da mudança. Rode conferência mais larga quando um contrato compartilhado ou uma regra do repositório pedir, e as conferências obrigatórias do repositório uma vez no fim. Confirme que os testes em que você se apoia de fato rodaram. Comando que passou porque os pulou não prova nada.

## Resposta final

- o teste ou a conferência que falhou antes da mudança, e como falhou, ou a frase do motivo de não haver teste
- a execução que passou depois, ou o teste que continua falhando e o bloqueio
- as outras conferências, com resultado
- se não deu para provar a falha anterior, por quê, e qual conferência entrou no lugar

## Evidência

Um teste prova só o que observa. Escolha a observação e os dublês pelo contrato em teste.

### Evidência dos contratos comuns

| Contrato | Evidência útil | Substituto insuficiente |
| --- | --- | --- |
| Usuário criado pode ser lido de volta | Criar e ler pela interface suportada | Uma linha no banco, sem exercer a leitura |
| Uma escrita persiste o registro exigido | Inspecionar o banco de teste real pela identidade do registro novo | Um método de banco simulado foi chamado |
| Trabalho que falha desfaz de forma atômica | Observar o estado do banco depois do rollback | Um helper de rollback foi invocado |
| Envio duplicado dispara um só pedido de pagamento | Observar os pedidos na fronteira de pagamento | Um helper privado de deduplicação rodou N vezes |
| Política interna garante invariante de domínio | Exercer a interface dessa política com um caso que viola a invariante | Afirmar campos privados ou a sequência de helpers |
| Registros existentes seguem válidos depois de uma atualização | Rodar a operação em dado existente representativo e observar o resultado | Inicializar o estado novo no setup quando a atualização não garante isso |
| Uma capacidade implantada está disponível | Exercer a configuração escolhida e o resultado exigido | Só verificar que configuração ausente gera erro educado |

### Bancos

Use banco de teste real quando a afirmação é persistência, consulta, restrição de esquema ou transação. Se a promessa é estado commitado que outro consumidor vê, observe depois do commit por uma conexão independente ou pelo caminho real do consumidor. Um dublê de banco ainda testa o chamador (recuperar de uma falha de armazenamento relatada), mas não prova o caminho real de armazenamento.

### Dublês

Stub, fake ou mock serve quando:

- controla tempo, aleatoriedade, latência ou uma falha difícil de reproduzir
- substitui dependência fora da afirmação, para exercer a lógica do chamador
- registra uma interação que é o comportamento prometido (o payload enviado, ou a ausência de efeito duplicado)

O dublê tem de se comportar como a dependência real onde isso importa, inclusive falha e assincronia. Resposta que a dependência real não produz engana.

Afirme chamada, contagem ou ordem só quando o contrato promete essa interação. Afirmar que um helper privado rodou N vezes congela a estrutura sem provar o resultado.

Use as interfaces e os pontos de injeção que já existem. Uma costura interna serve quando expõe um contrato de verdade aos testes sem expor detalhe de implementação a quem chama a aplicação.

### O que um dublê não prova

Teste com dublê prova o comportamento sob aquele modelo da dependência. Não prova integração real, serialização, semântica de banco nem serviço remoto. Se o requisito depende disso, acrescente um teste focado de integração ou de contrato. Não acrescente uma suíte larga por padrão.
