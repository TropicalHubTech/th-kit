// The stage of a screen film, for any HTML composition: panes with a camera of their own over the recorded windows, and the pointer
// drawn on top from where it really was. Every function is pure over time, so a frame is the same whoever asks for it and in any order.
//
//   Stage.camera(keys)            keys: [{ t, ms, ease, pane: {x, y, width, height, radius}, view: {x, y, scale} }]
//   Stage.pointer(window, t)      { x, y, isDown } in the CSS pixels of the recorded page
//   Stage.place(elements, state)  writes a pane, and the screen inside it
//   Stage.toFrame(state, point)   a point of the page, in the pixels of the film
(() => {
  const EASES = {
    // Leaves slowly and arrives slowly: a camera.
    move: (t) => (t < 0.5 ? 8 * t ** 4 : 1 - (-2 * t + 2) ** 4 / 2),
    // Leaves at once and takes its time to land: an answer to a gesture.
    arrive: (t) => (t >= 1 ? 1 : 1 - 2 ** (-10 * t)),
    leave: (t) => t ** 3,
  };
  const mix = (from, to, share) => from + (to - from) * share;
  const mixAll = (from, to, share) =>
    Object.fromEntries(Object.keys(from).map((key) => [key, mix(from[key], to[key], share)]));

  /** Each key starts at `t` from wherever the last one left it. The zoom is mixed by ratio, or a push in would seem to speed up. */
  function camera(keys) {
    return (t) => {
      let state = { pane: keys[0].pane, view: keys[0].view };
      for (const key of keys.slice(1)) {
        if (t <= key.t) break;
        const share = EASES[key.ease ?? "move"](Math.min(1, ((t - key.t) * 1000) / key.ms));
        const [before, after] = [state.view, key.view ?? state.view];
        const scale = before.scale * (after.scale / before.scale) ** share;
        const pane = mixAll(state.pane, key.pane ?? state.pane, share);
        // The place that is still between the two framings, so the target does not drift while the zoom changes.
        const pull = before.scale === after.scale ? share : (1 / before.scale - 1 / scale) / (1 / before.scale - 1 / after.scale);
        state = {
          pane,
          view: { x: mix(before.x, after.x, pull), y: mix(before.y, after.y, pull), scale },
        };
      }
      return state;
    };
  }

  /** `samples` has one [x, y, isDown, shape] for each frame of the take. */
  function pointer({ samples, fps }, t) {
    const place = Math.max(0, Math.min(samples.length - 1, t * fps));
    const index = Math.floor(place + 1e-6);
    const [now, next] = [samples[index], samples[Math.min(index + 1, samples.length - 1)]];
    const share = place - index;
    return { x: mix(now[0], next[0], share), y: mix(now[1], next[1], share), isDown: now[2] === 1 };
  }

  const toFrame = ({ pane, view }, { x, y }) => ({
    x: pane.x + (x - view.x) * view.scale,
    y: pane.y + (y - view.y) * view.scale,
  });

  function place({ pane: paneElement, screen }, { pane, view }) {
    Object.assign(paneElement.style, {
      transform: `translate(${pane.x}px, ${pane.y}px)`,
      width: `${pane.width}px`,
      height: `${pane.height}px`,
      borderRadius: `${pane.radius}px`,
    });
    screen.style.transform = `scale(${view.scale}) translate(${-view.x}px, ${-view.y}px)`;
  }

  /** The pointer gives a little under the button, as a finger does. `size` is its height in the film. */
  function placePointer(element, state, point, { since = 1 } = {}) {
    const { x, y } = toFrame(state, point);
    const press = point.isDown ? 1 - 0.14 * Math.min(1, since / 0.06) : 0.86 + 0.14 * Math.min(1, since / 0.14);
    element.style.transform = `translate(${x}px, ${y}px) scale(${press})`;
  }

  /** Seconds since the button last changed, for the give of the pointer. */
  function sincePress({ samples, fps }, t) {
    const now = Math.max(0, Math.min(samples.length - 1, Math.floor(t * fps + 1e-6)));
    let index = now;
    while (index > 0 && samples[index - 1][2] === samples[now][2]) index -= 1;
    return index === 0 ? 1 : (now - index) / fps;
  }

  window.Stage = { EASES, camera, pointer, place, placePointer, sincePress, toFrame, mix };
})();
