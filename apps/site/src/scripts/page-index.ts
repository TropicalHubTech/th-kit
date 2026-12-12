// Marks the section being read in the page index.
const index = document.querySelector<HTMLElement>("[data-page-index]");
if (index) {
  const links = new Map(
    [...index.querySelectorAll<HTMLAnchorElement>("[data-section]")].map((link) => [
      link.dataset["section"]!,
      link,
    ]),
  );
  const visible = new Set<string>();
  const mark = () => {
    const current = [...links.keys()].find((id) => visible.has(id));
    for (const [id, link] of links)
      if (id === current) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
  };
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries)
        if (entry.isIntersecting) visible.add(entry.target.id);
        else visible.delete(entry.target.id);
      mark();
    },
    { rootMargin: "-20% 0px -60% 0px" },
  );
  for (const id of links.keys()) {
    const section = document.getElementById(id);
    if (section) observer.observe(section);
  }
}
