# Podar testes que não guardam comportamento

Pode todo teste que não guarda comportamento.

## 1. Descubra de que cada teste depende

Mantenha um teste só se ele depende do comportamento pretendido: muda só quando esse comportamento muda e falha só quando ele regride.

Se outro teste já guarda o mesmo comportamento, pode a cópia.

Pode testes que dependem de:

**O passado:** guarda código que não existe mais, então não tem motivo próprio para mudar.

Por exemplo:

- A feature saiu e o teste afirma que ela não está. Código removido não muda, então o teste não pega regressão.
- Um módulo mudou de lugar e o teste afirma que ele sumiu do caminho antigo.

**Nada:** nenhuma mudança no código consegue fazê-lo falhar.

Por exemplo:

- Testa o navegador: um `<button>` renderiza, ou um clique dispara. O navegador já é testado.
- Zomba da unidade sob teste e afirma o que o mock devolve.
- Afirma o que o sistema de tipos já garante.

**A implementação:** muda sempre que o código muda, mesmo quando o comportamento não mudou.

Por exemplo:

- O valor esperado sai da mesma lógica do código, então um resultado errado ainda passa.
- Afirma estado privado, ordem interna de chamadas ou qual helper rodou.

## 2. Pode

- Apague todo teste que não está ancorado no comportamento pretendido.
- Se ele também cobre comportamento de que algo depende, reescreva contra esse comportamento.
- Apague código de produção que só existia para os testes removidos.

## Como fica pronto

- Cada teste que ficou está ancorado no comportamento pretendido.
- Cada um falharia numa regressão, e só numa regressão.
- Nenhum teste afirma código que não existe mais.
- Nenhum par de testes guarda o mesmo comportamento.
- Nenhum código de produção existe só para teste.

## Exemplo

```diff
--- a/pricing.test.ts
+++ b/pricing.test.ts
@@ rewritten: the expected value repeated the code's logic @@
 test("applies the discount", () => {
-  const price = 100;
-  expect(applyDiscount(price, 0.2)).toBe(price - price * 0.2);
+  expect(applyDiscount(100, 0.2)).toBe(80);
 });
--- a/cart.test.ts
+++ b/cart.test.ts
@@ rewritten against what callers see: it asserted private state @@
 test("adds an item to the cart", () => {
   const cart = new Cart();
   cart.add(book);
-  expect(cart._items.length).toBe(1);
+  expect(cart.total()).toBe(book.price);
 });
@@ deleted: checkout.test.ts already guards the same total @@
-test("total includes tax", () => {
-  expect(cartTotal([book], { tax: 0.1 })).toBe(11);
-});
--- a/export.test.ts
+++ b/export.test.ts
@@ deleted: it guards code that no longer exists @@
-test("legacy exporter is gone", () => {
-  expect(existsSync("src/export/legacy.ts")).toBe(false);
-});
--- a/session.test.ts
+++ b/session.test.ts
@@ deleted, with the production code that only existed for it @@
-test("clears the cache", () => {
-  _resetCacheForTests();
-  expect(_getCacheSize()).toBe(0);
-});
--- a/session.ts
+++ b/session.ts
@@ @@
-export function _resetCacheForTests() { cache.clear(); }
-export function _getCacheSize() { return cache.size; }
```

## Regras locais

- Esta referência complementa `references/qualidade-de-teste.md` (julga e recomenda) e `references/tdd.md` (decide e escreve); não as substitui. Teste pouco claro: julgue primeiro pela auditoria de qualidade.
- Liste antes de apagar: arquivo, categoria (passado, nada, implementação, duplicata) e o motivo em uma linha. Apague só depois da lista. Em execução autônoma, apague os casos claros e reporte o resto como "mantido, dúvida".
- Rode a suíte afetada antes e depois de cada lote. Teste que já estava vermelho não se poda para esconder a falha: corrija o código ou reporte.
- Nunca enfraqueça um teste vermelho cujo contrato é válido. Apagar código de produção que só existia para o teste removido exige mostrar a busca de chamadores (ninguém mais usa).
- Mantenha as regras de teste do projeto (nomes em inglês, sem teste novo para mudança só visual).
