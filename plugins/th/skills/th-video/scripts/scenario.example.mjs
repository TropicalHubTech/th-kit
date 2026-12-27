// A scene for `record.mjs`. Copy it and change the addresses and the selectors: everything about the app lives here.
//
// Rules that keep a take honest and repeatable:
//   - `signIn` leaves the data as the scene needs it, so every take starts the same;
//   - wait for what the screen shows (`see`), never for a guess of how long it takes;
//   - put gestures on the beat with `film.until(seconds)`: at 120 BPM a beat is 0.5 s.

// export const laterSeconds = 3 * 86_400; // The story happens on another day: the page lives that much later, as the server has to.

/** Each window is a browser of its own, with its own account, on the same clock. */
export const windows = {
  first: {
    url: "http://localhost:3000/board",
    viewport: { width: 1280, height: 720 },
    // Where the hand rests before the scene, in the pixels of the page. Outside it, the pointer comes in from there.
    pointer: { x: 600, y: 780 },
    signIn: async (context) => {
      await context.request.post("http://localhost:3000/api/sign-in", { data: { email: "ana@example.com" } });
    },
    /** Still in real time: everything is loaded and at rest when this ends. */
    ready: async (page) => {
      await page.getByRole("heading").first().waitFor();
      await page.waitForTimeout(1_000);
    },
  },
  second: { url: "http://localhost:3000/board", viewport: { width: 1280, height: 720 } },
};

export async function run(film) {
  const [first, second] = [film.hand("first"), film.hand("second")];
  await film.together(
    async () => {
      await first.click("#new-item");
      await first.type("Something new");
      await film.until(2);
      await first.key("Enter");
    },
    async () => {
      // Runs in the page, with one argument. The instant goes to the timeline as `seen`.
      await second.see("arrived", (text) => document.body.textContent.includes(text), "Something new");
      // A box for the camera to aim at, measured now.
      await second.frame("new item", (page) => page.getByText("Something new"));
      await second.drag("#item-1", "#done-column", { ms: 900 });
      await film.wait(500);
    },
  );
}
