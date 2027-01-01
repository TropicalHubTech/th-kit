# Transactional email HTML template

Use the skeleton below and replace colors, logo, and text with those from the client's design system. The text the end user sees comes from the content the email needs to carry, never from a sentence copied from another project, and is written in Brazilian Portuguese with correct accents: a short title that names the code, one line saying what it is for, the code highlighted, how long it is valid and that it works only once, the warning not to share it, what to do if the person did not request it, and the automated email note.

```html
<!--
  templateType: email
  isAvailableForNewContent: true
  label: <Product> - <Email name>
-->
<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title><short title></title>
{{ standard_header_includes }}
</head>
<body style="margin:0;padding:0;background:<background>;font-family:'Segoe UI',Helvetica,Arial,sans-serif;color:<text color>">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:<background>"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="width:100%;max-width:560px;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid <border>">
<tr><td style="background:<brand color>;padding:28px 36px;border-bottom:4px solid <accent color>"><img src="<public URL of the PNG logo>" alt="<brand name>" width="170" style="display:block;border:0;height:auto"></td></tr>
<tr><td style="padding:40px 36px 12px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">
<tr><td style="font-size:24px;line-height:32px;font-weight:700;color:<brand color>;padding-bottom:14px"><title></td></tr>
<tr><td style="font-size:16px;line-height:26px;padding-bottom:24px"><what the code is for></td></tr>
<tr><td align="center" style="padding:8px 0 28px"><div style="display:inline-block;background:<background>;border:1px solid <border>;border-radius:8px;padding:18px 28px;font-family:'Courier New',monospace;font-size:36px;letter-spacing:10px;font-weight:700;color:<brand color>">{{ custom.code }}</div></td></tr>
<tr><td style="font-size:14px;line-height:22px;padding:16px 0 28px;border-top:1px solid <border>">...{{ custom.expires_in_minutes }}...</td></tr>
</table></td></tr>
<tr><td style="background:<background>;padding:20px 36px;font-size:12px;line-height:18px">{{ site_settings.company_name }}<br>{{ site_settings.company_street_address_1 }}, {{ site_settings.company_city }}, {{ site_settings.company_state }}<br><a href="{{ unsubscribe_link_all }}">...</a></td></tr>
</table></td></tr></table>
{{ standard_footer_includes }}
</body>
</html>
```

Visual rules:

- Width 560 px, presentation tables, inline CSS, no brand font if there is no way to serve it in email (use a system stack).
- PNG logo over the brand background (white version on a dark background) or a color version on a light background; `alt` with the brand name.
- Minimum 4.5:1 contrast on text. A light accent color only on bands and borders, not on small text.
- The code in a large monospaced font, with spacing between the digits.
- Render test: open the email preview in HubSpot and a real inbox of the user's own, on phone and computer.
