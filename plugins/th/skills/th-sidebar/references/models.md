# Sidebar models: choose before designing

The sidebar model is the product owner's decision, and it sets the face of the whole app. Before designing a new sidebar, or changing the model of an existing one, the agent shows the models that make sense for that product and the person chooses. After the choice, the geometry, token, and verification rules of `SKILL.md` apply.

## How to show the models

1. **Pick 4 to 6 models** from the catalog below that fit the product. Five is normal; more than six tires people and nobody compares. Discard what does not serve (a drawer in an admin panel, a double rail in an app with a single area).
2. **Publish a Claude artifact** (`claude-artifacts` server, calling `guide` with design intent first) with each model actually drawn:
   - the app's own tokens, colors, fonts, and logo;
   - the real items of the product's navigation, with no filler text;
   - a piece of the content, to see the sidebar in use.
   Each model has a name, one line saying when it serves and what it costs (space, complexity, what changes on phones). Mark the one you recommend and say why. Allow switching between light and dark, and between wide and narrow, if the app has both.
3. **Send the link and wait for the choice.** Do not start the sidebar from a "provisional" model. If the person has already said which one they want, skip the artifact and go ahead.

## Catalog

| Model | What it looks like | When it serves |
|---|---|---|
| Classic fixed | Column attached to the left, top to bottom, separated from the content by a thin line | Dense tool, admin panel, when horizontal space is precious |
| Wraparound (frame) | The sidebar color fills the whole screen and the content sits in a card with rounded corners, with a thin margin of the sidebar color on the top, right, and bottom: the sidebar seems to wrap around the app | Daily-use app that wants the feel of a finished, calm product |
| Floating | The sidebar itself is a rounded card loose over the background, with a margin around it; the content stays flat | Product with lots of breathing room and little navigation |
| Icon rail | Icons only, with the label on hover; opens to full width when the person wants | People who spend the day in one area and want a wide screen |
| Double rail | A rail of workspaces or areas and, beside it, the navigation panel of the chosen area | Several workspaces, or areas with a lot of their own navigation |
| Drawer | Closed by default; opens over the content and closes on selection | Full-screen app (editor, map, board), and every app on phones |
| Top bar with contextual sidebar | The main navigation sits in a bar at the top, and the sidebar appears only inside an area, with what belongs to that area | Few areas at the top, each with a lot inside |

## Wraparound recipe

- **Background:** the whole page has the sidebar color. The sidebar has no border or shadow of its own: the outline is the background itself.
- **Content card:** margin of 6 to 10 px on the top, right, and bottom (a single token, the same on all three sides); on the left, it touches the sidebar. The radius is the app's card radius token. No shadow, or a one-pixel one; the contrast between the sidebar background and the card already separates them.
- **Scrolling inside the card:** the page does not scroll, the card does. The scrollbar stays inside it and respects the radius, and the page header stays inside the card.
- **Layers on top** (side panel, dialog, drawer): they cover the whole screen, or fit into the card with the same radius. They are never half inside and half outside.
- **Collapsing to a rail:** the card grows to the left in the same movement as the sidebar, without jumping, and the margin stays the same.
- **Phone:** the frame disappears, the card fills the screen with no margin or radius, and the sidebar becomes a drawer.
- **Measure:** the margin equal on all three sides, the radius equal on all four corners, and no gap of another color between the sidebar and the card.
