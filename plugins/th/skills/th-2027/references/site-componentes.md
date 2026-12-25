# Site e peças: componentes

CSS e HTML para site, landing page, post e deck. Para app, leia `references/app.md`: lá mudam os tamanhos, os contrastes e o botão. `examples/starter.html` mostra tudo junto.

## Tokens

```css
:root{
  --void:#080808;--charcoal:#111010;--graphite:#262325;--iron:#353134;
  --creme:#FDF5EB;--ash:#cfc8c0;--pebble:#8f8984;
  --mag:#E40694;--lar:#FF4800;--hs:#FF7A59;            /* --hs = laranja HubSpot */
  --grad:linear-gradient(90deg,#FF4800 0%,#FD353F 25%,#F8235F 50%,#F0127A 75%,#E40694 100%);
  --mestre:linear-gradient(45deg,#FF4800,#FD353F,#F8235F,#F0127A,#E40694);   /* folha mãe */
  --rev:linear-gradient(45deg,#4A4FF0,#2C7BE5,#14A6E8);
  --sol:linear-gradient(45deg,#E83812,#FF5428,#FF7048);
  --stu:linear-gradient(45deg,#6A3CF0,#8A55EE,#B266EE);
  --tra:linear-gradient(45deg,#0A7F99,#11A0AE,#1DB9AE);
  --serif:"Libre Baskerville",Georgia,serif;
  --sans:"Albert Sans","Helvetica Neue",Arial,sans-serif;
  --ease:cubic-bezier(.2,.7,.2,1);
}
.label{font-size:11px;font-weight:600;letter-spacing:.14em;text-transform:uppercase}
.it{font-family:var(--serif);font-style:italic;font-weight:400;letter-spacing:-.01em}
.gr{background-image:var(--grad);-webkit-background-clip:text;background-clip:text;color:transparent}
```
Lado claro (contato, sobre, FAQ, privacidade): `body.ct` com fundo creme e texto `#10312B`. Lado escuro: `#080808` (home, serviços, LPs, falando, o-que-e-hubspot) ou verde `#10312B` (cases).

Fontes via Google Fonts, o mesmo link em todas as páginas:
```html
<link href="https://fonts.googleapis.com/css2?family=Albert+Sans:wght@300;400;500;600;700;800&family=Libre+Baskerville:ital,wght@0,400;0,700;1,400&display=swap" rel="stylesheet">
```

## Botão (CTA)

```css
.btn{font-family:var(--sans);font-weight:600;font-size:16px;height:52px;padding:0 26px;border-radius:12px;
  display:inline-flex;align-items:center;justify-content:center;gap:10px;text-decoration:none;white-space:nowrap;
  color:#fff;background:var(--grad);border:0;cursor:pointer;transition:filter .2s,transform .2s}
.btn:hover{filter:brightness(.92)}
.btn.sm{height:40px;font-size:14px;padding:0 18px;border-radius:10px}
.btn .arr{transition:transform .25s}.btn:hover .arr{transform:translateX(4px)}
```
```html
<a class="btn sm" href="/consultoria-hubspot">Bora conectar <span class="arr" aria-hidden="true">→</span></a>
```
- Botão do topo direito em todas as páginas: "Bora conectar →".
- Botões de cards de unidade: "Conhecer a th …" com ↗. Nas páginas de serviço os botões dos cards são curtos: `.card .cbtn{align-self:flex-start;justify-content:flex-start;gap:18px;padding:0 22px}`.
- Nas páginas de serviço/LPs mantém-se "Falar com um especialista".

## Folha oficial (com veio)

```css
.lf{position:relative;display:inline-block;aspect-ratio:543/600;height:1em;flex:none}
.lf::before,.lf::after{content:"";position:absolute;inset:0;mask-size:contain;mask-repeat:no-repeat;mask-position:center}
.lf::before{background:var(--lg,var(--mestre));mask-image:url(assets/brand/folha-corpo.png)}
.lf::after{background:var(--veio,var(--creme));mask-image:url(assets/brand/folha-veio.png)}
body.ct .lf{--veio:#080808}                         /* fundo claro: veio preto */
.nav.g .tn-u .lf{--veio:var(--creme,#FDF5EB)}       /* menu escuro: veio claro */
```
```html
<span class="lf" style="--lg:var(--rev)" aria-hidden="true"></span>
```
**Armadilha:** uma folha feita só com a máscara do corpo deixa o fundo aparecer no lugar do veio (em fundo escuro o veio fica preto). Correção: o elemento fica com `background:none;mask:none`, o `::before` desenha o corpo e o `::after` desenha o veio em creme. Sempre conferir folhas de menu, cantinhos de card e ícones.

## Logo das unidades

Lettering oficial (`assets/unidades/th-*.png`, usado como máscara na cor do texto) + folha no gradiente da unidade.
```html
<span class="ulogo" role="img" aria-label="th revops" style="--u:url(assets/unidades/th-revops.png);--v1:#4A4FF0;--v3:#14A6E8">
  <span class="ulogo-t" style="aspect-ratio:492/122"></span>
  <span class="lf" style="--lg:linear-gradient(45deg,#4A4FF0,#2C7BE5,#14A6E8)"></span>
</span>
```
```css
.ulogo{--uh:26px;display:inline-flex;align-items:flex-start;gap:calc(var(--uh)*.2);height:var(--uh);color:var(--creme)}
.ulogo .ulogo-t{display:block;height:100%;background:currentColor;-webkit-mask:var(--u) left top/contain no-repeat;mask:var(--u) left top/contain no-repeat}
.ulogo .lf{font-size:calc(var(--uh)*.86);margin-top:calc(var(--uh)*-.04)}
```
Proporções: revops 492/122, solutions 603/122, studio 451/122, training 532/122.

**Traço antes do logo** (toda etiqueta com logo de unidade; não nos cards `h4.ulk`):
```css
.label:has(>.ulogo){display:flex;align-items:center;gap:14px}
.label:has(>.ulogo)::before{content:"";display:block;flex:none;width:40px;height:2px;border-radius:2px;background:linear-gradient(90deg,var(--v1),var(--v3))}
```
Nos cards de produto ("O que podemos fazer por você" na home, "outras frentes" nas páginas de serviço) o nome é `h4.ulk` com o lettering como máscara, sem traço.

## Menu universal

Igual em todas as páginas: logo à esquerda · centro **Serviços ▾ · Sobre · Conteúdo ▾ · Contato** · direita "Bora conectar →". Some em ≤900px (menu mobile em tela cheia na home e nas páginas de serviço).
- **Serviços:** as 4 unidades na vertical, cada uma com folha da unidade, nome e subtítulo, ↗.
- **Conteúdo:** Blog (Em breve, folha verde `#0B6B4B,#14946A,#2DBE85`) · FAQ (folha magenta `#B0057A,#E40694,#FF3FAE`) · Falando HubSpotês (folha roxo escuro `#2E0854,#4B0F86,#6618A8`). Laranja foi vetado ali.

## Rodapé universal

4 colunas: **Serviços** (4 unidades) · **Sobre nós** (Manifesto, Clientes, Cases, Como trabalhamos) · **Conteúdo** (FAQ, Blog em breve, Falando HubSpotês) · **Parceiro HubSpot** (Sobre a HubSpot, Parceira Elite, Nossa história com a HubSpot) + redes (Instagram, LinkedIn, YouTube) + logo recortado + linha legal. Nas páginas de serviço, o CTA grande da unidade fica acima do rodapé.
