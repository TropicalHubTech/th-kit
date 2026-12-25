---
name: th-preview-homolog
description: Preview que nasce com o pull request para a branch homolog. Use ao abrir, atualizar ou mergear um PR para homolog, ao testar uma mudança antes do merge, ou ao notar que o repositório não publica preview nesse PR.
---

# Preview do PR de homologação

Pull request cuja base é `homolog` publica um preview daquele commit. O preview usa serviço e dado de homologação, nunca de produção. O endereço fica no próprio PR (comentário do workflow ou check), troca a cada push e some quando o PR é fechado ou mergeado.

## Testar nesse endereço

Antes do merge, percorra no preview o fluxo que a mudança altera, como quem vai validar, e mais um caminho que não é o feliz (vazio, erro, repetir, valor no limite). O commit publicado tem de ser o commit sob teste. Preview de commit anterior não vale.

Localhost e o host compartilhado da homologação não provam o PR. O host compartilhado ainda roda o último merge.

Se a tela do preview chama a API compartilhada, mudança que só existe no PR da API não aparece nessa tela. Prove o lado que o preview cobre e diga qual lado ficou de fora. Quando o fluxo só faz sentido com os dois lados, o preview da tela aponta para o preview da API, ou a API já está na homologação.

## Repositório sem preview

Se não há workflow que publique preview em pull request para `homolog`, crie na mesma entrega: build daquele commit, comentário no PR com o endereço, atualização a cada push, remoção ao fechar ou mergear, serviços de homologação e nunca de produção. Sem isso, não declare o fluxo testado no ambiente de integração.

## Merge

Checks obrigatórios verdes e o preview do commit atual exercitado: merge em `homolog` pelas regras de Git já vigentes (merge commit ou rebase, nunca squash, nunca `--admin`, nunca produção).
