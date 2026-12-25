# Modelo HTML de e-mail transacional

Use o esqueleto abaixo e troque cores, logo e textos pelos do design system do cliente. Os textos que aparecem para o usuário final vêm do conteúdo que o e-mail precisa ter, nunca de uma frase copiada de outro projeto: título curto que nomeia o código, uma linha dizendo para que serve, o código em destaque, a validade e que só vale uma vez, o aviso de não compartilhar, o que fazer se a pessoa não pediu, e a nota de e-mail automático.

```html
<!--
  templateType: email
  isAvailableForNewContent: true
  label: <Produto> - <Nome do e-mail>
-->
<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title><título curto></title>
{{ standard_header_includes }}
</head>
<body style="margin:0;padding:0;background:<fundo>;font-family:'Segoe UI',Helvetica,Arial,sans-serif;color:<texto>">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:<fundo>"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="width:100%;max-width:560px;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid <borda>">
<tr><td style="background:<cor da marca>;padding:28px 36px;border-bottom:4px solid <cor de destaque>"><img src="<URL pública do logo PNG>" alt="<nome da marca>" width="170" style="display:block;border:0;height:auto"></td></tr>
<tr><td style="padding:40px 36px 12px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">
<tr><td style="font-size:24px;line-height:32px;font-weight:700;color:<cor da marca>;padding-bottom:14px"><título></td></tr>
<tr><td style="font-size:16px;line-height:26px;padding-bottom:24px"><para que serve o código></td></tr>
<tr><td align="center" style="padding:8px 0 28px"><div style="display:inline-block;background:<fundo>;border:1px solid <borda>;border-radius:8px;padding:18px 28px;font-family:'Courier New',monospace;font-size:36px;letter-spacing:10px;font-weight:700;color:<cor da marca>">{{ custom.code }}</div></td></tr>
<tr><td style="font-size:14px;line-height:22px;padding:16px 0 28px;border-top:1px solid <borda>">...{{ custom.expires_in_minutes }}...</td></tr>
</table></td></tr>
<tr><td style="background:<fundo>;padding:20px 36px;font-size:12px;line-height:18px">{{ site_settings.company_name }}<br>{{ site_settings.company_street_address_1 }}, {{ site_settings.company_city }}, {{ site_settings.company_state }}<br><a href="{{ unsubscribe_link_all }}">...</a></td></tr>
</table></td></tr></table>
{{ standard_footer_includes }}
</body>
</html>
```

Regras de visual:

- Largura 560 px, tabelas de apresentação, CSS em linha, sem fonte da marca se não houver como servi-la em e-mail (use pilha de sistema).
- Logo em PNG sobre o fundo da marca (versão branca sobre fundo escuro) ou versão colorida sobre fundo claro; `alt` com o nome da marca.
- Contraste mínimo 4,5:1 no texto. Cor de destaque clara só em faixas e bordas, não em texto pequeno.
- O código em fonte monoespaçada grande, com espaçamento entre os dígitos.
- Teste de render: abrir a pré-visualização do e-mail no HubSpot e uma caixa real do próprio usuário, no celular e no computador.
