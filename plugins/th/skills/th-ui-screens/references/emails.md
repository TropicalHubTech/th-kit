# Email: the same face as the app, from the very first one

Every email the system sends (access code, invitation, notice, summary, receipt) is a screen of the app that arrives outside it. The person judges the product by it, often before opening the app, and a generic email looks like a scam or an abandoned system. So email is born with the app's design system and a very polished finish, at any stage of the project. Being an MVP, a test or staging is no excuse for sending the default template.

## What every email has

- **The app's brand, as an image:** the logo is a PNG at a public, absolute address (from the app itself), with alt text and a declared size. Never the brand written in gray text, never SVG (email clients block it).
- **The app's colors, typography and tone:** the header or frame uses the brand color, the heading uses the app's heading font with a safe fallback stack, and the primary button has the same shape and color as the primary button on screen. A gradient always has a solid fallback color underneath, because Outlook does not draw gradients.
- **A legible body:** long text sits on a calm background, with AA contrast. The strong color stays on the frame and the button, not behind the paragraph.
- **One clear action:** at most one primary button. The link is also written out, for those who cannot click.
- **The app's copy:** short and human, with the names used on screen, no internal names. It says what happened, what to do and how long it is valid (code, invitation), and what to do if the person did not request it.

## How it is done

- **A shared email base,** with the theme declared once per app (logo, colors, fonts, radius, button, footer). Each email is just a declaration of blocks on top of it. If the base does not support something the brand needs, fix the gap in the base, never with a separate HTML for that one email.
- **The rules of the medium:** inline styles, table layout, maximum width of 600 px, images with `alt`, no required web font (web font only as a bonus), `color-scheme` declared and checked in the dark mode of Gmail and Apple Mail, so nothing ends up illegible or inverted in an ugly way.
- **Sender and image address per environment:** the sender is from a domain verified with the sending provider, and images come from the public address of the environment that sent them. The public image address stays outside any access barrier of the environment.

## Before delivering

Render each email and screenshot it at 600 px and at 375 px, in light and dark themes. Review the screenshots like a screen (alignment, rhythm, contrast, hierarchy) and iterate until it looks good. Then send a real one to a real mailbox and check that it arrived in the inbox, not in spam, with the images loaded.
