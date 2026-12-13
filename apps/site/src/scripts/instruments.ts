// An instrument plays only while it is on screen. Without this script every instrument simply plays.
const instruments = document.querySelectorAll<HTMLElement>("[data-instrument]");
if (instruments.length > 0) {
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const instrument = entry.target as HTMLElement;
      if (entry.isIntersecting) delete instrument.dataset["paused"];
      else instrument.dataset["paused"] = "";
    }
  });
  for (const instrument of instruments) observer.observe(instrument);
}
