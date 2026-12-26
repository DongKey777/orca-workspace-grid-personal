// The end of a syllable follows its key at once. A person's next move takes longer than this, in ms.
const SOON = 100;

/**
 * Listens for shortcuts. `find` says what a key does here and now, `run` does it.
 *
 * On macOS a key pressed in the middle of a syllable goes to the input method first. The page hears
 * of it as part of the composition, then gets the finished syllable, and after a ⌘⌥ key nothing
 * more. Acting on the key at once would drop the syllable into the next field, so the action waits
 * for the syllable. If none comes, the input method used the key.
 */
export function onShortcut<T extends object>(
  find: (event: KeyboardEvent) => T | undefined,
  run: (found: T) => void,
) {
  let forget = () => {};
  let finish: (() => void) | undefined;
  let finished: number | undefined;
  function wait(event: KeyboardEvent, found: T) {
    const life = new AbortController();
    forget = () => life.abort();
    setTimeout(forget, SOON);
    // The code editor keeps its composition out of the document.
    const field = (event.target as { editContext?: EventTarget }).editContext ?? document;
    field.addEventListener(
      "compositionend",
      () => {
        finish = () => {
          finish = undefined;
          finished = event.timeStamp;
          run(found);
        };
        // The syllable is in its field once this event is over.
        setTimeout(() => finish?.());
      },
      { once: true, signal: life.signal },
    );
  }
  document.addEventListener("keydown", (event) => {
    if (!event.isTrusted) return;
    forget();
    finish?.();
    // Some keys come again after the syllable. It is the same press, so it has the same time.
    const again = event.timeStamp === finished;
    const found = again ? undefined : find(event);
    if (found && (event.isComposing || event.keyCode === 229)) {
      if (!event.repeat) wait(event, found);
    } else if (again || found) {
      event.preventDefault();
      event.stopPropagation();
      if (found) run(found);
    }
  });
}
