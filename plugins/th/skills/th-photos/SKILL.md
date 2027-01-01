---
name: th-photos
description: Regra da Tropical Hub para toda foto ou logo que entra num app ser tratada sozinha antes de ser usada - a pessoa manda a imagem como tem, em qualquer formato e proporção, e o app entrega pronta. Logo perde as sobras, fica centralizada e tem o fundo completado com a cor dela, sem ser cortada, distorcida nem redesenhada; foto de pessoa é endireitada e enquadrada no rosto. O tratamento pronto vem do pacote @tropicalhub/kit-upload (entradas /pictures, no servidor, e /pictures/client, no navegador); a skill diz como usar, guardar o original e refazer as fotos antigas. Use ao criar ou mudar qualquer envio, troca ou exibição de foto de perfil, avatar, logo de cliente ou empresa, capa ou imagem mandada por pessoa, ao importar imagem de outro sistema, e quando disserem que a foto ou a logo está feia, cortada, torta, esticada, borrada, pequena, descentralizada ou com tarja.
---

# Foto tratada antes de usar

Quem usa o app não edita imagem. Manda o print, o arquivo do site ou a foto do celular, e o resultado tem de parecer feito por alguém. Então nenhuma foto é gravada nem mostrada crua: o app trata primeiro, sem perguntar nada.

## O que o resultado precisa ter

**Logo de cliente ou empresa**
- Inteira e com as proporções originais: nunca cortada, esticada, recolorida nem redesenhada por IA.
- Sem sobra em volta, centralizada, num quadrado, com respiro parecido em todas, para que uma lista de logos pareça um conjunto.
- Fundo completado com a cor que a logo já tem. Logo sem fundo recebe a cor em que se lê, e uma logo branca não some no branco.
- Igual no tema claro e no escuro: o fundo faz parte da imagem.

**Foto de pessoa**
- Em pé, com o rosto no meio, cabelo e ombros com espaço, sem as tarjas pretas de um print.
- Nada no rosto é retocado. O rosto só é localizado para enquadrar, nunca reconhecido nem guardado como dado.

**As duas**
- Nítida em tela de alta densidade (o dobro do maior lugar em que aparece) e leve.
- Sem o que a câmera escreveu no arquivo: lugar, aparelho e hora.

Outra imagem mandada por pessoa (capa, produto, anexo com miniatura) segue o mesmo princípio: endireitar, tirar os dados da câmera, limitar o tamanho e enquadrar para o lugar em que aparece. Documento, print de defeito e anexo que alguém vai ler ficam como vieram.

## Como fazer

1. **Instale o tratamento, não copie nem reescreva.** `bun add @tropicalhub/kit-upload sharp@^0.35.6` (1.1.0 ou mais novo). Os casos difíceis (logo aparada rente, vazada, em degradê, print com margem) já estão resolvidos e testados lá. O exemplo completo está em "Photos and logos", no `AGENTS.md` do pacote. O `sharp` só é carregado por quem importa `/pictures`.
2. **Trate no servidor, no caminho único que grava.** De `@tropicalhub/kit-upload/pictures`, `treatPicture(bytes, treatLogo)` ou `treatPicture(bytes, treatPortrait)` devolve o tratado e o original. Toda entrada passa por ali: tela, importação, integração e carga inicial. Arquivo que não abre vira `UnreadableImageError`, e a resposta diz isso no campo da foto. Funciona com o envio do próprio kit (em `onComplete`) e com qualquer outro: só precisa dos bytes.
3. **No navegador, só leia.** `readPicture(file, { maxBytes })`, de `@tropicalhub/kit-upload/pictures/client`, aceita qualquer formato que o navegador abre, redesenha o que o servidor não abre (SVG, HEIC, AVIF) e reduz o que é grande demais. A API confere de novo pelos bytes: tipo, tamanho e quantidade de pixels.
4. **Guarde o original** ao lado do tratado, com a revisão do tratamento e a hora. Sem ele, um tratamento melhor não tem de onde partir.
5. **Refaça as que já existem.** `treatStored` trata as gravadas antes desta regra ou por uma revisão anterior, uma por vez, no worker, ao iniciar. A que falha fica como está e é avisada. Versão nova do pacote com tratamento melhor traz outra `TREATMENT_REVISION`, e elas são refeitas sozinhas.
6. **Troque o endereço da imagem a cada mudança** (versão na URL), senão o navegador continua mostrando a antiga.

## Na tela

- Um botão de escolher o arquivo, e mais nada: sem recorte manual, sem pedir imagem quadrada, proporção, formato ou limite de tamanho. O texto de ajuda diz que pode mandar como estiver.
- Enquanto trata, a imagem escolhida aparece com o sinal de espera; depois dá lugar à pronta, sem piscar.
- A pessoa vê o resultado pronto e pode trocar ou remover. Se falhar, a anterior volta.
- Imagem pequena demais é aceita, com aviso de que pode ficar sem nitidez.
- O lugar que mostra a foto tem lado fixo e não recorta de novo a logo. Logo em quadrado de cantos arredondados; pessoa em círculo.

## Conferência

Olhe o resultado, não só o teste. Monte uma folha com antes e depois e confira, no claro e no escuro, no menor e no maior tamanho em que aparece:

- **Logo:** print com margem; palavra larga; logo alta; branca sem fundo; escura sem fundo; aparada rente; ícone de cantos arredondados, com e sem fundo branco; letra vazada; degradê; arquivo minúsculo; JPG muito comprimido.
- **Pessoa:** foto deitada do celular; rosto pequeno num canto; corpo inteiro; parede lisa atrás; print com tarjas; foto sem rosto nenhum.
- **Arquivo:** corrompido, com extensão trocada, enorme, animado.
- **Servidor:** muitas ao mesmo tempo. Abra uma por vez em cada processo: cada imagem ocupa centenas de megabytes no pior caso.

Achou um caso que sai ruim: corrija no TH Kit, em `packages/kit-upload/src/pictures`, com um teste do caso e `TREATMENT_REVISION` mais um, para todos os apps ganharem ao atualizar.

App que ainda tem a cópia antiga (`packages/images`): instale o pacote, troque os imports, apague a cópia e o `read-photo.ts`. `readPicture` devolve um arquivo, e não mais o texto em base64.
