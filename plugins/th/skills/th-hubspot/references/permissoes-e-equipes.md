# Usuários, equipes e permissões: cuidado extra antes de mexer

Mudar quem vê ou edita o quê no CRM parece pequeno e costuma criar o problema vizinho: corrige-se um acesso e quebra-se o de quem trabalha ao lado. É um erro recorrente, e quem sente é o cliente. Esta referência vale para qualquer mudança em usuário, equipe, permissão, proprietário de registro, visão compartilhada ou acesso de uma ferramenta ao CRM (inclusive uma tela customizada que passa a ser usada por mais gente).

## Como o HubSpot decide quem vê (confirmado na documentação oficial)

- Em contatos, empresas, negócios, tickets, tarefas e objetos personalizados, o acesso de visualização, edição e exclusão tem três níveis: todos os registros, os registros da equipe do usuário, ou só os dele. Existe a opção de incluir os registros sem proprietário.
- Quem tem acesso "da equipe" enxerga os registros de **qualquer membro das equipes dele**, não só da equipe principal. Equipe extra dá acesso aos registros dela.
- Equipe pai enxerga tudo que está abaixo; equipe filha não enxerga o da pai (só em contas com esse recurso).
- A propriedade de equipe do registro acompanha a equipe principal do proprietário; trocar o proprietário muda a equipe do registro.
- Apagar uma equipe com registros atribuídos a ela, sem outra equipe, deixa esses registros disponíveis para todos da conta.
- Só Super Admin ou quem tem "adicionar e editar usuários" mexe em equipe e permissão.
- A documentação não diz se a mudança vale na hora para registros que já existem, nem descreve compartilhamento de registro entre usuários de uma mesma carteira. Não afirme nenhum dos dois: confira no portal depois de mudar.

## Antes de mudar qualquer coisa

1. **Descubra o desenho atual e por que ele existe.** Liste usuários, equipes e quem está em cada uma (CLI `hubspot` ou API de usuários) e pergunte o motivo quando não for óbvio. Um cliente pode ter, por exemplo, uma equipe por vendedor para cobrir substituições temporárias e para vendedores que trabalham em dupla. Tirar alguém de uma equipe ou apertar a permissão desfaz esse propósito.
2. **Ao dar acesso a um usuário novo** (ferramenta nova, tela nova, vendedor novo): olhe **todas** as equipes dele, principal e extras, e quem mais está nelas. Ele passa a ver a carteira de todos esses membros. Acesso demais é o erro mais comum; confira se alguém passou a ver o que não devia.
3. **Ao restringir acesso:** procure quem trabalha junto (duplas, substitutos, coordenadores). Apertar para "só os dele" corta o parceiro do mesmo negócio. Liste esses casos vizinhos antes de aplicar.
4. **O desenho de quem enxerga o quê é regra de negócio do cliente.** Mapeie o efeito, apresente as opções com a consequência de cada uma, recomende e peça a decisão (ver "Regra de negócio é do cliente"). Não escolha por ele e não aplique "por enquanto".
5. **Veja o que mais depende disso:** relatórios e visões salvas, automações que usam o proprietário ou a equipe, rotação de registros, notificações, integrações e telas customizadas que leem o CRM.
6. **Registre o estado antes** (usuário, equipe principal e extras, permissões, proprietário dos registros afetados) para conseguir voltar.

## Ao aplicar

- Um usuário ou uma equipe por vez, nunca em lote, e só com ordem explícita de quem conduz a sessão. Dizer antes o que vai mudar e quem será afetado.
- Depois de cada mudança, confirme o efeito nos dois lados: o que o usuário passou a ver e o que **deixou** de ver, inclusive o parceiro de carteira. Peça ao cliente para conferir com um caso real quando não houver como ver pela visão do usuário.
- Se um registro ou lista sumiu para alguém, desfaça a última mudança com o registro de antes; não corrija com uma segunda mudança por cima.

## O que dizer ao cliente

Mensagem sobre acesso descreve o efeito esperado antes de agir: quem passa a ver o quê, quem deixa de ver, quem trabalha em dupla e como fica. Registre a decisão dele na resposta.
