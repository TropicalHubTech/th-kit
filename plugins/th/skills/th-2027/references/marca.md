# Marca

Resumo do guia oficial da marca. Substitui os sistemas anteriores: Proxima Nova, Montserrat com Open Sans, rosa sozinho como cor da marca e folha em contorno.

## Como aplicar
Não seguir o guia à risca. O rebrand troca a PELE (fontes, cores, gradiente da folha, logo, folha, botões), não a estrutura de peças e layouts já aprovados. O preto #080808 é usado como fundo escuro, além do verde #10312B. Exceção no site: o sprocket do HubSpot aparece no circuito da home e na página "O que é HubSpot".

## Conceito
- Assinatura: **Conectar. Evoluir. Impactar.** Palavra-chave: Conexão (pessoas, processos, dados, IA).
- Cultura: "Future-Driven com borogodó". Tagline de apoio: "Proudly made in Brasil, com S".
- Credenciais: HubSpot Elite Solutions Partner. 7 vezes premiada no Impact Awards, 6 delas em excelência técnica.
- Tom: brasileiro, humano, "tecnologia feita por gente", "RevOps e IA como direção, não como produto". Menos hype, mais operação.

## Cores (4 oficiais)
| Nome | Hex | Uso |
|---|---|---|
| Verde Profundo | #10312B | âncora: wordmark, títulos, blocos escuros, corpo de texto |
| Creme Editorial | #FDF5EB | respiro e fundo principal (apoio: Areia #E6DCCF; branco #FFFFFF) |
| Magenta Tropical | #E40694 | destaque primário, microtexto, bullets, acentos pequenos |
| Laranja Energia | #FF4800 | calor, gradiente, convergência HubSpot |

Gradiente da folha (mestre), 5 paradas:
`linear-gradient(90deg, #FF4800 0%, #FD353F 25%, #F8235F 50%, #F0127A 75%, #E40694 100%)`
- Na folha, o gradiente corre na diagonal da nervura, da base (laranja, embaixo à esquerda) para a ponta (magenta, em cima à direita).
- Texto em gradiente: só em títulos grandes ou palavras de destaque (até 6–8 palavras). Use `background-clip:text; display:inline-block; width:max-content`. Nunca abaixo de 16px (aí vira verde ou magenta sólido). Nunca no wordmark nem no "th". Corpo e legendas nunca em gradiente.

Contraste: verde↔creme 12,99:1 (AA). Magenta e laranja no creme ou no verde só servem para texto grande.

## Tipografia (Google Fonts)
- **Libre Baskerville 400**: títulos, display, manifestos. Itálico só para ênfase ou linha de apoio. Nunca em botão, label ou wordmark.
  Escala web (1440px): H1/Display 108px, altura de linha 0,98, tracking −0,03em · H2 52px/1,15/−0,01em · H3 32px/1,20 · H4 22px/1,25.
- **Albert Sans**: corpo (18px/1,60), lead (19px/1,55), navegação e UI (15px, peso 500), CTAs (16px, peso 600), legendas 13px e labels (11px, peso 600, tracking 0,12em, caixa alta). A tagline do lockup usa peso 650 com gradiente.
- Proxima Nova é do sistema antigo. Não usar mais.

## Logo
- Lockup 2027: o wordmark "tropical hub" original (verde #10312B no claro, creme #FDF5EB no escuro) mais a nova folha "Eixo de crescimento". A folha é uma massa sólida em gradiente laranja→magenta, cortada por um veio central reto que sai como haste embaixo à esquerda.
- Arquivos em `assets/brand/`: `logo-2027-verde.png` (fundo claro), `logo-2027-creme.png` (fundo escuro), `folha-2027.png` (folha com veio verde), e as máscaras `folha-corpo.png` e `folha-veio.png`, que servem para recolorir a folha por unidade ou mudar a cor do veio.
- Respiro em volta = altura da folha. Largura mínima: 120px sozinho, 240px com tagline.
- Proibido: distorcer, recolorir fora da paleta, gradiente no wordmark, sombra ou efeito, girar ou inclinar, fundo de baixo contraste, rearranjar o lockup, recriar com fonte digitável.

## Unidades (só o gradiente da folha muda; wordmark e "th" ficam em verde ou creme)
| Unidade | Nome do tom | Gradiente (0 / 50 / 100%) |
|---|---|---|
| th revops | Azul Receita | #4A4FF0 / #2C7BE5 / #14A6E8 |
| th solutions | Laranja Solutions | #E83812 / #FF5428 / #FF7048 |
| th studio | Violeta Estúdio | #6A3CF0 / #8A55EE / #B266EE |
| th training | Turquesa Saber | #0A7F99 / #11A0AE / #1DB9AE |

## CTA (botão)
- Retângulo com cantos arredondados, NUNCA pílula. Raio 12px (10px no pequeno).
- Tamanhos: pequeno 40px de altura, 14px, padding 0 18px (navegação) · médio 52px, 16px, padding 0 28px (padrão) · grande 60px, 18px, padding 0 32px (hero).
- Preenchido: gradiente da folha da esquerda para a direita, texto #FFFFFF (nunca creme ou magenta), Albert Sans 600, caixa de frase ("Falar com a gente"). Hover 8% mais escuro, foco com anel de 2px, desabilitado com 40% de opacidade.
- Vazado (secundário): borda de 2px no gradiente e miolo transparente ("Conhecer o método"). Só um botão preenchido por vista.
- Nunca colocar o CTA sobre a estampa ou sobre o logo.

## Estamparia "Floresta digital"
- Estampa do MIV 2023, nas cores originais, sem recolorir. Arquivos em `assets/brand/floresta-*.png` e `floresta-faixa.jpg`.
- Só como detalhe (10–20% da peça): faixa, testeira ou painel com cantos arredondados. Nunca atrás do logo nem como fundo de texto.
- Grafismo de apoio: a folha de sinapses (`assets/brand/folha-sinapses.png`), uma rede de nós sobre a folha.

## HubSpot
- Use o selo oficial do tier sem alterar ("Certified HubSpot Solutions Partner", com S maiúsculo). O selo fica menor que a marca Tropical Hub.
- NÃO usar o sprocket do HubSpot na identidade Tropical Hub e não combinar as marcas.
- Não usar "Hub" ou "HubSpot" no nome de serviços ou produtos, nem "for HubSpot" como nome de serviço.
- Anúncios pagos só com aprovação prévia da HubSpot.

## Layout digital
- Alternar respiro creme e branco, contraste em verde profundo, folha em gradiente e grafismo de sinapses. A floresta só como detalhe discreto.
- Site (página 24 do guia): header no creme (logo à esquerda; menu Método, Sobre, Conteúdo; CTA pequeno). Hero num painel verde com cantos arredondados: "Conectar. Evoluir. Impactar." em Baskerville com gradiente, os 3 verbos com H4 e texto, e embaixo uma linha de apoio em itálico com os CTAs "Falar com a gente" (preenchido) e "Conhecer o método" (vazado).
