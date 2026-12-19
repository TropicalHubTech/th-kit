/** The block `th-audit init` writes into the project's AGENTS.md or CLAUDE.md. */
export const INIT_BEGIN = "<!-- th-audit:begin -->";
export const INIT_END = "<!-- th-audit:end -->";
export const POLICY_BEGIN = "<!-- th-audit:policy:begin -->";
export const POLICY_END = "<!-- th-audit:policy:end -->";

const CLI = "`npx -p @tropicalhub/kit-audit th-audit`";

/** The fixed block: inviolable rules and the usage steps. Regenerated on every `init`. */
export function renderInitBlock(cliVersion: string): string {
  return [
    INIT_BEGIN,
    "## Auditoria com th-audit (`@tropicalhub/kit-audit`)",
    "",
    `Bloco gerado por \`th-audit init\` (CLI ${cliVersion}); rode de novo para atualizar. Não edite entre os marcadores: as decisões do projeto ficam na seção "Política do projeto", mais abaixo.`,
    "",
    "A th-audit é uma biblioteca TypeScript agnóstica que registra o que as pessoas fazem em uma tela e o que o servidor responde (sessões, linhas do tempo, destino HubSpot, arquivo ou OpenTelemetry).",
    "",
    "Regras que não podem ser violadas:",
    "",
    "1. Nunca registrar senha, token, valor de corpo de requisição nem query: só método, caminho sem query, nomes dos campos e status.",
    "2. A auditoria nunca lança erro nem atrapalha a tela ou o servidor, e nunca se audita (`ignoreUrl` para a rota de auditoria).",
    "3. Reabrir a tela abre outra sessão e nunca apaga a anterior; nada some em silêncio.",
    "4. Nunca imprimir nem gravar o token do HubSpot; a CLI só lê.",
    "",
    'Padrões da lib (o projeto pode decidir diferente, na "Política do projeto"): dado pessoal em texto livre aparece só como "preenchido" ou "vazio", e o `userId` é declarado pela tela e não é verificado, portanto não prova identidade. Sem decisão registrada, siga o padrão e pergunte antes de mudar.',
    "",
    "Roteiro de uso:",
    "",
    `1. O binário \`th-audit\` mora em \`@tropicalhub/kit-audit\`: sem instalar, use ${CLI} \`<comando>\`; com o pacote instalado, \`bunx th-audit <comando>\` (ou \`npx th-audit <comando>\`).`,
    "2. O guia para IA fica em `node_modules/@tropicalhub/kit-audit/AGENTS.md`. `th-audit guide --list` lista os guias por área e `th-audit guide <área>` (ex.: `browser`, `hubspot`) mostra o da versão instalada.",
    '3. Leia o guia da área antes de usar ou alterar a integração; copie o "uso mínimo" e ajuste.',
    "4. Depois de mudar, confira com `createConsoleTransport()` (imprime em vez de enviar) e, no destino HubSpot, com `th-audit read <objectId> --errors`.",
    INIT_END,
  ].join("\n");
}

/** The project policy section: created once, never overwritten by `init`. */
export function renderPolicyBlock(): string {
  return [
    POLICY_BEGIN,
    "## Política do projeto (decidida pelo projeto)",
    "",
    "Esta seção é do projeto: o `th-audit init` a cria uma vez e nunca a sobrescreve. Quem integra a lib segue o que estiver decidido aqui e pergunta quando estiver em branco.",
    "",
    "### Tratamento de dado pessoal",
    "",
    'Padrão da lib: texto livre só aparece como "preenchido" ou "vazio" (redator ligado). O projeto pode optar por `sanitizeText: false` e gravar texto livre em claro. Risco: dado pessoal passa a ser gravado no destino (LGPD), com base legal, retenção e acesso sob responsabilidade do projeto.',
    "",
    "- [ ] Manter o padrão da lib (só preenchido/vazio)",
    "- [ ] Gravar texto livre em claro (`sanitizeText: false`)",
    "",
    "Decisão do projeto: ____",
    "",
    "### Origem do userId",
    "",
    "Padrão da lib: o `userId` é declarado pela tela e não é verificado; não prova identidade. O projeto pode derivar o `userId` de uma sessão verificada no servidor.",
    "",
    "- [ ] Manter o padrão (declarado pela tela, não verificado)",
    "- [ ] Derivar de sessão verificada no servidor",
    "",
    "Decisão do projeto: ____",
    POLICY_END,
  ].join("\n");
}

export type InitAction = "created" | "updated" | "appended" | "unchanged";

export type PolicyAction = "created" | "kept";

/**
 * The file text with the fixed block inserted or replaced, and the policy
 * section added only when it does not exist yet (an existing one is kept
 * byte for byte, like everything outside the markers).
 */
export function applyInitBlock(
  current: string | undefined,
  block: string,
  policy: string,
): { text: string; action: InitAction; policyAction: PolicyAction } | { error: string } {
  if (current === undefined || current.trim() === "") {
    return {
      text: `${block}\n\n${policy}\n`,
      action: "created",
      policyAction: "created",
    };
  }
  const markers = [INIT_BEGIN, INIT_END, POLICY_BEGIN, POLICY_END].map((marker) =>
    current.indexOf(marker),
  ) as [number, number, number, number];
  const [begin, end, policyBegin, policyEnd] = markers;
  if (begin >= 0 || end >= 0) {
    if (begin < 0 || end < begin) {
      return {
        error: `Marcadores de th-audit incompletos ou fora de ordem; corrija ${INIT_BEGIN} e ${INIT_END} à mão.`,
      };
    }
  }
  if (policyBegin >= 0 || policyEnd >= 0) {
    if (policyBegin < 0 || policyEnd < policyBegin) {
      return {
        error: `Marcadores da política incompletos ou fora de ordem; corrija ${POLICY_BEGIN} e ${POLICY_END} à mão.`,
      };
    }
  }
  const hasPolicy = policyBegin >= 0;
  let text: string;
  let action: InitAction;
  if (begin >= 0) {
    text = current.slice(0, begin) + block + current.slice(end + INIT_END.length);
    action = text === current ? "unchanged" : "updated";
    if (!hasPolicy) {
      const cut = begin + block.length;
      text = `${text.slice(0, cut)}\n\n${policy}${text.slice(cut)}`;
      action = "updated";
    }
  } else {
    text = `${current.trimEnd()}\n\n${block}${hasPolicy ? "" : `\n\n${policy}`}\n`;
    action = "appended";
  }
  return { text, action, policyAction: hasPolicy ? "kept" : "created" };
}
