import { describe, expect, it } from "bun:test";
import { createTextRedactor, isValidCnpj, isValidCpf } from "./redact.ts";

const redact = createTextRedactor();

describe("check digits", () => {
  it("accepts real documents and rejects wrong ones and repeated digits", () => {
    expect(isValidCpf("529.982.247-25")).toBe(true);
    expect(isValidCpf("52998224725")).toBe(true);
    expect(isValidCpf("52998224726")).toBe(false);
    expect(isValidCpf("111.111.111-11")).toBe(false);
    expect(isValidCpf("123")).toBe(false);
    expect(isValidCnpj("11.222.333/0001-81")).toBe(true);
    expect(isValidCnpj("11222333000182")).toBe(false);
    expect(isValidCnpj("00000000000000")).toBe(false);
    expect(isValidCnpj("1")).toBe(false);
  });
});

describe("createTextRedactor", () => {
  it("hides e-mails", () => {
    expect(redact("contato jane.doe+x@mail.example.com.br ok")).toBe("contato [e-mail] ok");
  });

  it("hides an e-mail with accents whole, and one escaped by an address", () => {
    expect(redact("de joão.é@exámple.com")).toBe("de [e-mail]");
    expect(redact("GET https://x.test/u/ana%40example.com falhou")).toBe(
      "GET https://x.test/u/[e-mail] falhou",
    );
  });

  it("hides a valid CPF with or without punctuation, and a punctuated one even if invalid", () => {
    expect(redact("cpf 529.982.247-25")).toBe("cpf [cpf]");
    expect(redact("cpf 52998224725 fim")).toBe("cpf [cpf] fim");
    expect(redact("cpf 123.456.789-00")).toBe("cpf [cpf]");
  });

  it("leaves alone digit runs that are not a document (order numbers, codes)", () => {
    expect(redact("order 12345678901 line 3")).toBe("order 12345678901 line 3");
    expect(redact("item 1234567890123456")).toBe("item 1234567890123456");
  });

  it("hides a valid CNPJ before it could be mistaken for a CPF", () => {
    expect(redact("empresa 11.222.333/0001-81")).toBe("empresa [cnpj]");
    expect(redact("empresa 11222333000181")).toBe("empresa [cnpj]");
    expect(redact("empresa 11222333000182")).toBe("empresa 11222333000182");
  });

  it("hides phones written the usual ways but not bare digit runs", () => {
    expect(redact("tel (11) 98765-4321")).toBe("tel [telefone]");
    expect(redact("tel +55 11 98765-4321")).toBe("tel [telefone]");
    expect(redact("tel 11 987654321")).toBe("tel [telefone]");
    expect(redact("tel 3333-4444")).toBe("tel [telefone]");
    expect(redact("quantidade 12 1234 5678 un")).toBe("quantidade 12 1234 5678 un");
    expect(redact("total 4200")).toBe("total 4200");
  });

  it("replaces every occurrence of a custom rule written without the g flag", () => {
    const redact = createTextRedactor({
      custom: [{ pattern: /ORD-\d+/, replacement: "ORD-#" }],
    });
    expect(redact("ORD-1 e ORD-2")).toBe("ORD-# e ORD-#");
    expect(redact("ORD-3 e ORD-4")).toBe("ORD-# e ORD-#");
  });

  it("can turn kinds off, rename placeholders and add custom rules", () => {
    const custom = createTextRedactor({
      email: false,
      placeholders: { phone: "***" },
      custom: [{ pattern: /ORD-\d+/g, replacement: "ORD-#" }],
    });
    expect(custom("a@b.co (11) 98765-4321 ORD-77")).toBe("a@b.co *** ORD-#");
  });

  it("keeps ordinary text untouched", () => {
    expect(redact('clicou em "Salvar" linha 3 (cód 100234)')).toBe(
      'clicou em "Salvar" linha 3 (cód 100234)',
    );
  });
});

describe("createTextRedactor options and edges", () => {
  const cpf = "529.982.247-25";
  const cnpj = "11.222.333/0001-81";
  const sample = `a@b.co ${cpf} ${cnpj} (11) 91234-5678`;

  it("replaces each kind of data with its default placeholder", () => {
    expect(redact(sample)).toBe("[e-mail] [cpf] [cnpj] [telefone]");
  });

  it("turns each rule off on its own", () => {
    expect(createTextRedactor({ email: false })(sample)).toContain("a@b.co");
    expect(createTextRedactor({ cpf: false })(sample)).toContain(cpf);
    expect(createTextRedactor({ cnpj: false })(sample)).toContain(cnpj);
    expect(createTextRedactor({ phone: false })(sample)).toContain("(11) 91234-5678");
    const only = createTextRedactor({
      email: false,
      cpf: false,
      cnpj: false,
      phone: false,
    });
    expect(only(sample)).toBe(sample);
  });

  it("uses the placeholders it is given", () => {
    const custom = createTextRedactor({
      placeholders: { email: "<e>", cpf: "<c>", cnpj: "<n>", phone: "<p>" },
    });
    expect(custom(sample)).toBe("<e> <c> <n> <p>");
  });

  it("applies custom rules after the built-in ones, with or without the g flag", () => {
    const custom = createTextRedactor({
      custom: [
        { pattern: /secret/, replacement: "X" },
        { pattern: /token-\d+/g, replacement: "T" },
      ],
    });
    expect(custom("secret secret token-1 token-22")).toBe("X X T T");
  });

  it("hides a punctuated CPF even with wrong check digits, but not a bare one", () => {
    expect(redact("123.456.789-00")).toBe("[cpf]");
    expect(redact("12345678900")).toBe("12345678900");
    // Some punctuation, but not the full mask: it is not taken for a CPF.
    expect(redact("123.456.78900")).toBe("123.456.78900");
    expect(redact("123456.789-00")).toBe("123456.789-00");
  });

  it("does not take 11 repeated digits for a CPF", () => {
    expect(isValidCpf("11111111111")).toBe(false);
    expect(isValidCpf("00000000000")).toBe(false);
    expect(isValidCnpj("11111111111111")).toBe(false);
  });

  it("needs both check digits to be right", () => {
    // Only the first or only the second digit wrong.
    expect(isValidCpf("52998224735")).toBe(false);
    expect(isValidCpf("52998224726")).toBe(false);
    expect(isValidCnpj("11222333000191")).toBe(false);
    expect(isValidCnpj("11222333000182")).toBe(false);
    expect(isValidCnpj("11222333000181")).toBe(true);
  });
});
