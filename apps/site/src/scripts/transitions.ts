// The package name travels between the catalogue and the package header during cross-document view
// transitions. Only the element that was clicked carries the shared name, so it is unique on each page.
const NAME = "package-name";
let clicked: HTMLElement | null = null;

const packageSlug = (url: string | null | undefined) => url?.match(/\/packages\/([^/]+)\/?$/)?.[1];

document.addEventListener(
  "click",
  (event) => {
    const link = (event.target as Element | null)?.closest<HTMLAnchorElement>(
      "a[data-package-link]",
    );
    clicked = link?.querySelector<HTMLElement>("[data-package-name]") ?? null;
  },
  true,
);

window.addEventListener("pageswap", (event) => {
  if (!event.viewTransition || !clicked) return;
  const target = event.activation?.entry.url;
  if (!packageSlug(target)) return;
  // The header of a package page already owns the name; the clicked element takes it over for the snapshot.
  for (const element of document.querySelectorAll<HTMLElement>(".package-hero__name"))
    element.style.viewTransitionName = "none";
  clicked.style.viewTransitionName = NAME;
});

window.addEventListener("pagereveal", (event) => {
  if (!event.viewTransition) return;
  const from = packageSlug(navigation.activation?.from?.url);
  if (!from || document.querySelector(".package-hero__name")) return;
  // Back on a page that lists packages: the row of the package we came from receives the name.
  const name = document
    .querySelector<HTMLAnchorElement>(`a[data-package-link][href$="/packages/${from}/"]`)
    ?.querySelector<HTMLElement>("[data-package-name]");
  if (!name) return;
  name.style.viewTransitionName = NAME;
  void event.viewTransition.finished.then(() => {
    name.style.viewTransitionName = "";
  });
});
