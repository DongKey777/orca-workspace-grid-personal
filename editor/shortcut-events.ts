const COMMIT_WINDOW_MS = 100;

/**
 * On macOS a shortcut can arrive as key code 229, followed by the committed syllable.
 * Moving focus before compositionend would insert that syllable into the next chat.
 */
export function onShortcut<T extends object>(
  find: (event: KeyboardEvent) => T | undefined,
  run: (found: T) => void,
) {
  let pending: AbortController | undefined;
  let finish: (() => void) | undefined;
  let finished: { code: string; timeStamp: number } | undefined;

  function wait(event: KeyboardEvent, found: T) {
    const target = event.target as Element & { editContext?: EventTarget };
    const field = target.editContext ?? target;
    const focus = document.activeElement;
    const life = new AbortController();
    pending = life;
    const options = { once: true, signal: life.signal };
    const cancel = () => life.abort();
    setTimeout(cancel, COMMIT_WINDOW_MS);
    window.addEventListener("pointerdown", cancel, { ...options, capture: true });
    window.addEventListener("blur", cancel, options);
    // Chromium also sends a final compositionupdate in the same task as compositionend.
    field.addEventListener("compositionupdate", () => {
      setTimeout(() => {
        if (!finish) cancel();
      });
    }, options);
    field.addEventListener("compositionend", () => {
      const commit = () => {
        if (finish !== commit) return;
        finish = undefined;
        if (life.signal.aborted || document.activeElement !== focus) return;
        cancel();
        finished = { code: event.code, timeStamp: event.timeStamp };
        run(found);
      };
      finish = commit;
      setTimeout(commit);
    }, options);
  }

  document.addEventListener("keydown", (event) => {
    if (!event.isTrusted) return;
    finish?.();
    pending?.abort();
    pending = undefined;
    const again = finished?.code === event.code && finished.timeStamp === event.timeStamp;
    finished = undefined;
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
