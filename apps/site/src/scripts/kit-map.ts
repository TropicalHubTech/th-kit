// Focus on a package lights its whole chain; the sap pauses while the map is off screen.
for (const map of document.querySelectorAll<HTMLElement>("[data-kit-map]")) {
  const lit = map.querySelectorAll<Element>("[data-lit-by]");

  const focus = (slug: string | undefined) => {
    if (!slug) {
      delete map.dataset["focus"];
      for (const element of lit) element.classList.remove("is-lit");
      return;
    }
    map.dataset["focus"] = slug;
    for (const element of lit)
      element.classList.toggle(
        "is-lit",
        (element.getAttribute("data-lit-by") ?? "").split(" ").includes(slug),
      );
  };

  const slugOf = (target: EventTarget | null) =>
    (target as Element | null)?.closest<HTMLElement>("[data-slug]")?.dataset["slug"];

  map.addEventListener("pointerover", (event) => focus(slugOf(event.target)));
  map.addEventListener("pointerleave", () => focus(undefined));
  map.addEventListener("focusin", (event) => focus(slugOf(event.target)));
  map.addEventListener("focusout", (event) => {
    if (!map.contains(event.relatedTarget as Node | null)) focus(undefined);
  });

  new IntersectionObserver(([entry]) => {
    if (entry?.isIntersecting) delete map.dataset["offscreen"];
    else map.dataset["offscreen"] = "";
  }).observe(map);
}
