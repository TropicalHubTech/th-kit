# E-mail: a mesma cara do app, desde o primeiro

Todo e-mail que o sistema manda (código de acesso, convite, aviso, resumo, recibo) é uma tela do app que chega fora dele. A pessoa julga o produto por ele, muitas vezes antes de abrir o app, e um e-mail genérico parece golpe ou sistema abandonado. Por isso o e-mail nasce com o design system do app e muito bem-acabado, em qualquer fase do projeto. Ser MVP, teste ou homologação não é desculpa para mandar o modelo padrão.

## O que todo e-mail tem

- **A marca do app, em imagem:** o logo é um PNG em endereço público e absoluto (do próprio app), com texto alternativo e tamanho declarado. Nunca a marca escrita em texto cinza, nunca SVG (os clientes de e-mail bloqueiam).
- **As cores, a tipografia e o tom do app:** o cabeçalho ou a moldura usa a cor da marca, o título usa a fonte de título do app com uma pilha de reserva segura, e o botão principal tem a mesma forma e a mesma cor do botão principal da tela. Degradê sempre com uma cor sólida de reserva por baixo, porque o Outlook não desenha degradê.
- **O corpo legível:** o texto longo fica num fundo calmo, com contraste AA. A cor forte fica na moldura e no botão, não atrás do parágrafo.
- **Uma ação clara:** no máximo um botão principal. O link também aparece escrito, para quem não consegue clicar.
- **Texto do app:** curto e humano, com os nomes da tela, sem nome interno. Diz o que aconteceu, o que fazer e quanto tempo vale (código, convite), e o que fazer se a pessoa não pediu.

## Como se faz

- **Uma base de e-mail compartilhada,** com o tema declarado uma vez por app (logo, cores, fontes, raio, botão, rodapé). Cada e-mail é só uma declaração de blocos sobre ela. Se a base não aceitar algo de que a marca precisa, a lacuna se corrige na base, nunca com um HTML à parte só daquele e-mail.
- **As regras do meio:** estilo inline, layout em tabela, largura máxima de 600 px, imagens com `alt`, sem fonte web obrigatória (fonte web só como bônus), `color-scheme` declarado e conferido no modo escuro do Gmail e do Apple Mail, para nada ficar ilegível nem invertido de forma feia.
- **Remetente e endereço das imagens por ambiente:** o remetente é de um domínio verificado no provedor de envio, e as imagens vêm do endereço público do ambiente que mandou. O endereço público das imagens fica fora de qualquer barreira de acesso do ambiente.

## Antes de entregar

Renderize cada e-mail e capture em 600 px e em 375 px, no tema claro e no escuro. Revise as capturas como uma tela (alinhamento, ritmo, contraste, hierarquia) e itere até estar bonito. Depois mande um de verdade para uma caixa real e confira que chegou na caixa de entrada, e não no spam, com as imagens carregadas.
