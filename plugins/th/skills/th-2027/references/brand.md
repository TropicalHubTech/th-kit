# Brand

Summary of the official brand guide. It replaces the previous systems: Proxima Nova, Montserrat with Open Sans, pink alone as the brand color, and the outlined leaf.

## How to apply
Do not follow the guide to the letter. The rebrand changes the SKIN (fonts, colors, leaf gradient, logo, leaf, buttons), not the structure of pieces and layouts already approved. Black #080808 is used as a dark background, besides the green #10312B. Exception on the website: the HubSpot sprocket appears in the home circuit and on the "O que é HubSpot" (What is HubSpot) page.

## Concept
- Signature: **Conectar. Evoluir. Impactar.** (Connect. Evolve. Impact.) Keyword: Conexão (connection: people, processes, data, AI).
- Culture: "Future-Driven com borogodó" (future-driven with charm). Supporting tagline: "Proudly made in Brasil, com S".
- Credentials: HubSpot Elite Solutions Partner. Awarded 7 times at the Impact Awards, 6 of them for technical excellence.
- Tone: Brazilian, human, "tecnologia feita por gente" (technology made by people), "RevOps e IA como direção, não como produto" (RevOps and AI as direction, not as product). Less hype, more operation.

## Colors (4 official)
| Name | Hex | Use |
|---|---|---|
| Verde Profundo (deep green) | #10312B | anchor: wordmark, titles, dark blocks, body text |
| Creme Editorial (editorial cream) | #FDF5EB | breathing room and main background (support: Areia (sand) #E6DCCF; white #FFFFFF) |
| Magenta Tropical | #E40694 | primary accent, microcopy, bullets, small accents |
| Laranja Energia (energy orange) | #FF4800 | warmth, gradient, HubSpot convergence |

Leaf gradient (master), 5 stops:
`linear-gradient(90deg, #FF4800 0%, #FD353F 25%, #F8235F 50%, #F0127A 75%, #E40694 100%)`
- On the leaf, the gradient runs along the diagonal of the midrib, from the base (orange, bottom left) to the tip (magenta, top right).
- Gradient text: only on large titles or highlight words (up to 6–8 words). Use `background-clip:text; display:inline-block; width:max-content`. Never below 16px (there it becomes solid green or magenta). Never on the wordmark or on the "th". Body and captions never in gradient.

Contrast: green↔cream 12.99:1 (AA). Magenta and orange on cream or green only work for large text.

## Typography (Google Fonts)
- **Libre Baskerville 400**: titles, display, manifestos. Italic only for emphasis or a supporting line. Never on a button, label, or wordmark.
  Web scale (1440px): H1/Display 108px, line height 0.98, tracking −0.03em · H2 52px/1.15/−0.01em · H3 32px/1.20 · H4 22px/1.25.
- **Albert Sans**: body (18px/1.60), lead (19px/1.55), navigation and UI (15px, weight 500), CTAs (16px, weight 600), captions 13px and labels (11px, weight 600, tracking 0.12em, uppercase). The lockup tagline uses weight 650 with gradient.
- Proxima Nova belongs to the old system. Do not use it anymore.

## Logo
- 2027 lockup: the original "tropical hub" wordmark (green #10312B on light, cream #FDF5EB on dark) plus the new "Eixo de crescimento" (growth axis) leaf. The leaf is a solid mass in an orange→magenta gradient, cut by a straight central vein that exits as a stem at the bottom left.
- Files in `assets/brand/`: `logo-2027-green.png` (light background), `logo-2027-cream.png` (dark background), `leaf-2027.png` (leaf with green vein), and the masks `leaf-body.png` and `leaf-vein.png`, which serve to recolor the leaf per business unit or change the vein color.
- Clear space around = height of the leaf. Minimum width: 120px alone, 240px with tagline.
- Forbidden: distorting, recoloring outside the palette, gradient on the wordmark, shadow or effect, rotating or tilting, low-contrast background, rearranging the lockup, recreating with a typed font.

## Business units (only the leaf gradient changes; wordmark and "th" stay green or cream)
| Unit | Tone name | Gradient (0 / 50 / 100%) |
|---|---|---|
| th revops | Azul Receita (revenue blue) | #4A4FF0 / #2C7BE5 / #14A6E8 |
| th solutions | Laranja Solutions (Solutions orange) | #E83812 / #FF5428 / #FF7048 |
| th studio | Violeta Estúdio (studio violet) | #6A3CF0 / #8A55EE / #B266EE |
| th training | Turquesa Saber (knowledge turquoise) | #0A7F99 / #11A0AE / #1DB9AE |

## CTA (button)
- Rectangle with rounded corners, NEVER a pill. Radius 12px (10px on the small one).
- Sizes: small 40px tall, 14px, padding 0 18px (navigation) · medium 52px, 16px, padding 0 28px (default) · large 60px, 18px, padding 0 32px (hero).
- Filled: leaf gradient from left to right, text #FFFFFF (never cream or magenta), Albert Sans 600, sentence case ("Falar com a gente"). Hover 8% darker, focus with a 2px ring, disabled at 40% opacity.
- Outlined (secondary): 2px border in the gradient and transparent center ("Conhecer o método"). Only one filled button per view.
- Never place the CTA over the pattern or over the logo.

## "Floresta digital" (digital forest) pattern
- Pattern from the 2023 visual identity manual (MIV), in the original colors, without recoloring. Files in `assets/brand/forest-*.png` and `forest-strip.jpg`.
- Only as a detail (10–20% of the piece): band, header strip, or panel with rounded corners. Never behind the logo or as a text background.
- Supporting graphic: the synapse leaf (`assets/brand/leaf-synapses.png`), a network of nodes over the leaf.

## HubSpot
- Use the official tier badge unaltered ("Certified HubSpot Solutions Partner", with a capital S). The badge is smaller than the Tropical Hub brand.
- Do NOT use the HubSpot sprocket in the Tropical Hub identity and do not combine the brands.
- Do not use "Hub" or "HubSpot" in the name of services or products, nor "for HubSpot" as a service name.
- Paid ads only with HubSpot's prior approval.

## Digital layout
- Alternate cream and white breathing room, contrast in deep green, leaf in gradient, and synapse graphics. The forest only as a discreet detail.
- Website (page 24 of the guide): header on cream (logo on the left; menu Método, Sobre, Conteúdo; small CTA). Hero in a green panel with rounded corners: "Conectar. Evoluir. Impactar." in Baskerville with gradient, the 3 verbs with H4 and text, and below, a supporting line in italic with the CTAs "Falar com a gente" (filled) and "Conhecer o método" (outlined).
