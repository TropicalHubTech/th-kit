# Website and pieces: components

CSS and HTML for website, landing page, post, and deck. For apps, read `references/app.md`: sizes, contrast, and the button change there. `examples/starter.html` shows everything together.

## Tokens

```css
:root{
  --void:#080808;--charcoal:#111010;--graphite:#262325;--iron:#353134;
  --cream:#FDF5EB;--ash:#cfc8c0;--pebble:#8f8984;
  --mag:#E40694;--orange:#FF4800;--hs:#FF7A59;            /* --hs = HubSpot orange */
  --grad:linear-gradient(90deg,#FF4800 0%,#FD353F 25%,#F8235F 50%,#F0127A 75%,#E40694 100%);
  --master:linear-gradient(45deg,#FF4800,#FD353F,#F8235F,#F0127A,#E40694);   /* parent leaf */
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
Light side (contact, about, FAQ, privacy): `body.ct` with cream background and `#10312B` text. Dark side: `#080808` (home, services, landing pages, falando, o-que-e-hubspot) or green `#10312B` (cases).

Fonts via Google Fonts, the same link on every page:
```html
<link href="https://fonts.googleapis.com/css2?family=Albert+Sans:wght@300;400;500;600;700;800&family=Libre+Baskerville:ital,wght@0,400;0,700;1,400&display=swap" rel="stylesheet">
```

## Button (CTA)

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
- Top right button on every page: "Bora conectar →".
- Buttons on business unit cards: "Conhecer a th …" (Meet th …) with ↗. On the service pages the card buttons are short: `.card .cbtn{align-self:flex-start;justify-content:flex-start;gap:18px;padding:0 22px}`.
- On the service pages/landing pages, "Falar com um especialista" (Talk to a specialist) stays.

## Official leaf (with vein)

```css
.lf{position:relative;display:inline-block;aspect-ratio:543/600;height:1em;flex:none}
.lf::before,.lf::after{content:"";position:absolute;inset:0;mask-size:contain;mask-repeat:no-repeat;mask-position:center}
.lf::before{background:var(--lg,var(--master));mask-image:url(assets/brand/leaf-body.png)}
.lf::after{background:var(--vein,var(--cream));mask-image:url(assets/brand/leaf-vein.png)}
body.ct .lf{--vein:#080808}                         /* light background: black vein */
.nav.g .tn-u .lf{--vein:var(--cream,#FDF5EB)}       /* dark menu: light vein */
```
```html
<span class="lf" style="--lg:var(--rev)" aria-hidden="true"></span>
```
**Pitfall:** a leaf made only with the body mask lets the background show through where the vein is (on a dark background the vein turns black). Fix: the element gets `background:none;mask:none`, `::before` draws the body, and `::after` draws the vein in cream. Always check leaves in menus, card corners, and icons.

## Business unit logo

Official lettering (`assets/units/th-*.png`, used as a mask in the text color) + leaf in the unit's gradient.
```html
<span class="ulogo" role="img" aria-label="th revops" style="--u:url(assets/units/th-revops.png);--v1:#4A4FF0;--v3:#14A6E8">
  <span class="ulogo-t" style="aspect-ratio:492/122"></span>
  <span class="lf" style="--lg:linear-gradient(45deg,#4A4FF0,#2C7BE5,#14A6E8)"></span>
</span>
```
```css
.ulogo{--uh:26px;display:inline-flex;align-items:flex-start;gap:calc(var(--uh)*.2);height:var(--uh);color:var(--cream)}
.ulogo .ulogo-t{display:block;height:100%;background:currentColor;-webkit-mask:var(--u) left top/contain no-repeat;mask:var(--u) left top/contain no-repeat}
.ulogo .lf{font-size:calc(var(--uh)*.86);margin-top:calc(var(--uh)*-.04)}
```
Proportions: revops 492/122, solutions 603/122, studio 451/122, training 532/122.

**Dash before the logo** (every label with a business unit logo; not on the `h4.ulk` cards):
```css
.label:has(>.ulogo){display:flex;align-items:center;gap:14px}
.label:has(>.ulogo)::before{content:"";display:block;flex:none;width:40px;height:2px;border-radius:2px;background:linear-gradient(90deg,var(--v1),var(--v3))}
```
On the product cards ("O que podemos fazer por você" (What we can do for you) on the home page, "outras frentes" (other areas) on the service pages) the name is `h4.ulk` with the lettering as a mask, with no dash.

## Universal menu

The same on every page: logo on the left · center **Serviços ▾ · Sobre · Conteúdo ▾ · Contato** (Services, About, Content, Contact) · right "Bora conectar →". Hidden at ≤900px (full-screen mobile menu on the home page and service pages).
- **Serviços:** the 4 business units stacked vertically, each with the unit's leaf, name, and subtitle, ↗.
- **Conteúdo:** Blog (Em breve (Coming soon), green leaf `#0B6B4B,#14946A,#2DBE85`) · FAQ (magenta leaf `#B0057A,#E40694,#FF3FAE`) · Falando HubSpotês (Speaking HubSpot; dark purple leaf `#2E0854,#4B0F86,#6618A8`). Orange was vetoed there.

## Universal footer

4 columns: **Serviços** (4 business units) · **Sobre nós** (About us: Manifesto, Clientes, Cases, Como trabalhamos) · **Conteúdo** (FAQ, Blog em breve, Falando HubSpotês) · **Parceiro HubSpot** (HubSpot Partner: Sobre a HubSpot, Parceira Elite, Nossa história com a HubSpot) + social networks (Instagram, LinkedIn, YouTube) + cropped logo + legal line. On the service pages, the unit's large CTA sits above the footer.
