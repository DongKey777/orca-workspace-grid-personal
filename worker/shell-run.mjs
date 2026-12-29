// Keep only the identities from a full, authorized projection. Neither a shell
// event nor this window can issue access to an image, file or older page.
const limit = 100;
const maxSteps = 32;
const maxBytes = 240 * 1024;

export function shellWindow(frame, { entries, view, renew }) {
  if (
    !view ||
    !renew ||
    !frame.latestTurn?.itemId ||
    !view.activeTurn ||
    !view.ownerToken ||
    !view.scope ||
    !entries.length ||
    entries.length > limit
  )
    return;
  const last = entries.at(-1);
  if (
    last.kind !== "tool" ||
    last.name !== "shell" ||
    last.state !== "running" ||
    last.turn !== view.activeTurn ||
    last.shortened ||
    last.agentKey ||
    last.settled ||
    last.itemId !== frame.items.at(-1)?.itemId ||
    !Number.isSafeInteger(last.revision)
  )
    return;
  const ids = new Set();
  let sequence = -1;
  for (const row of entries) {
    if (
      row.kind === "subagent" ||
      row.agentKey ||
      row.pending ||
      !row.itemId ||
      ids.has(row.itemId) ||
      !Number.isSafeInteger(row.sequence) ||
      row.sequence <= sequence
    )
      return;
    ids.add(row.itemId);
    sequence = row.sequence;
  }
  // A missing source row, a shortened ID or two projected siblings cannot
  // safely identify which entry aged out. Leave those to the history reader.
  const source = new Map(frame.items.map((item) => [item.itemId, item.sequence]));
  if (entries.some((row) => source.get(row.itemId) !== row.sequence)) return;
  return {
    ...view,
    turnItemId: frame.latestTurn.itemId,
    sequence,
    revision: last.revision,
    ids: [...ids],
  };
}

// A publication can span the final output of one command, its completion,
// and the start/output of the next one. Never bridge an unclassified change.
export function mergeRun(pending, step, suffix) {
  if (!pending) return step;
  const run = pending.run;
  if (run && suffix?.role === "tool-output") {
    const last = run.rows.at(-1);
    if (
      run.to !== suffix.from ||
      last.itemId !== suffix.itemId ||
      last.revision !== suffix.fromRevision ||
      !last.output ||
      last.output.length !== suffix.offset ||
      suffix.offset + suffix.text.length > 12000
    )
      return;
    const updated = { ...last, output: last.output + suffix.text, revision: suffix.revision };
    return { ...run, to: suffix.to, rows: run.rows.with(-1, updated) };
  }
  if (!step) return;
  if (run) {
    const last = run.rows.at(-1);
    if (
      run.to !== step.from ||
      run.turnItemId !== step.turnItemId ||
      last.itemId !== step.rows[0].itemId ||
      last.revision !== step.revision ||
      run.rows.length + step.rows.length - 2 > maxSteps
    )
      return;
    return { ...run, to: step.to, rows: run.rows.slice(0, -1).concat(step.rows) };
  }
  const prior = pending.patch;
  if (
    prior?.role === "tool-output" &&
    prior.to === step.from &&
    prior.itemId === step.rows[0].itemId &&
    prior.revision === step.revision
  )
    return { ...step, from: prior.from, revision: prior.fromRevision };
}

// Pure preparation. The visible lease and the current fence are checked by
// the publisher, which accepts or rejects the whole transition in one turn.
export function projectRun(id, proof, step, frame) {
  const view = proof?.window;
  if (
    !view ||
    view.turnItemId !== step.turnItemId ||
    view.revision !== step.revision ||
    view.ids.at(-1) !== step.rows[0].itemId ||
    view.sequence !== step.rows[0].sequence ||
    step.from !== proof.revision
  )
    return;
  const ids = new Set(view.ids);
  const rows = [];
  for (const [i, row] of step.rows.entries()) {
    if (i && ids.has(row.itemId)) return;
    ids.add(row.itemId);
    // The transcript caches the serialized projection. Use the same field
    // order as the ordinary history response, even when a full read follows.
    rows.push({
      kind: row.kind,
      revision: row.revision,
      itemId: row.itemId,
      sequence: row.sequence,
      turn: view.activeTurn,
      name: row.name,
      state: row.state,
      ...(row.detail ? { detail: row.detail } : {}),
      ...(row.output ? { output: row.output } : {}),
    });
  }
  const count = view.ids.length;
  const drop = Math.max(0, count + rows.length - 1 - limit);
  // The raw journal can trim more than one row, including invisible records.
  if (!frame.items.some((item) => item.itemId === view.ids[drop])) return;
  const run = {
    id,
    ownerToken: view.ownerToken,
    scope: view.scope,
    activeTurn: view.activeTurn,
    from: step.from,
    to: step.to,
    first: view.ids[0],
    count,
    drop,
    revision: step.revision,
    rows,
  };
  const bytes = Buffer.byteLength(JSON.stringify(run));
  if (bytes >= maxBytes || bytes > proof.room) return;
  return { run, bytes };
}

export function advanceRun(proof, { run, bytes }) {
  const view = proof.window;
  for (let i = 0; i < run.drop; i++) proof.rows.delete(view.ids[i]);
  proof.rows.delete(view.ids.at(-1));
  view.ids = view.ids.slice(run.drop, -1).concat(run.rows.map((row) => row.itemId));
  const last = run.rows.at(-1);
  view.sequence = last.sequence;
  view.revision = last.revision;
  if (last.output) {
    proof.rows.set(last.itemId, {
      role: "tool-output",
      revision: last.revision,
      offset: last.output.length,
    });
  }
  proof.revision = run.to;
  proof.room -= bytes;
}
