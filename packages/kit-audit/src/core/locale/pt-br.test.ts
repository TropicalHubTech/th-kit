import { describe, expect, it } from "bun:test";
import { ptBR } from "./pt-br.ts";

describe("ptBR", () => {
  it("agrees singular and plural", () => {
    expect(ptBR.droppedEvents(1)).toContain("1 evento ");
    expect(ptBR.droppedEvents(3)).toContain("3 eventos ");
    expect(ptBR.serverReturn(1, "d", 0)).toContain("1 linha ou campo");
    expect(ptBR.bulkUpdate(2, "d", 3)).toContain("2 linhas ou campos: d (+3 mudanças)");
    expect(ptBR.linesRemoved(1, "removed", "x", "")).toBe("linha removida: x");
    expect(ptBR.linesRemoved(2, "deleted", "x", "")).toBe("linhas excluídas: x");
  });
});
