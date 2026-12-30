import { releaseChannelName as channel, releaseEvent, validChannel } from "./release-config.mjs";

const timeout = 20_000;

function decode(value) {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function releaseRevision(data) {
  const revision = data?.revision;
  if (typeof revision !== "string" || Object.keys(data).length !== 1) return;
  const match = /^(?:refresh|withdraw)-([1-9][0-9]{0,15})$/.exec(revision);
  if (match && Number.isSafeInteger(Number(match[1]))) return revision;
}

export function subscribeReleases({ key, cluster, onChange, onState }, dependencies = {}) {
  const {
    WebSocket = globalThis.WebSocket,
    setTimeout = globalThis.setTimeout,
    clearTimeout = globalThis.clearTimeout,
    random = Math.random,
  } = dependencies;
  if (!validChannel({ key, cluster }) || typeof WebSocket !== "function") {
    onState(false);
    return () => {};
  }
  const url = `wss://ws-${cluster}.pusher.com/app/${key}?protocol=7&client=personal-grid&version=1.0.0`;
  let socket, timer;
  let backoff = 2_000;

  function replaceTimer(ms, run) {
    clearTimeout(timer);
    const id = setTimeout(() => {
      if (timer === id) run();
    }, ms);
    timer = id;
    timer?.unref?.();
  }

  function dispose() {
    clearTimeout(timer);
    timer = undefined;
    const peer = socket;
    socket = undefined;
    peer?.close();
  }

  function retry(code) {
    dispose();
    // Protocol 7 rejects reconnecting unchanged on app, configuration and quota errors.
    if (!(Number.isInteger(code) && code >= 4000 && code < 4100)) {
      const immediate = Number.isInteger(code) && code >= 4200 && code < 4300 && backoff === 2_000;
      const delay = immediate ? 0 : backoff;
      backoff = Math.min(5 * 60_000, backoff * 2);
      replaceTimer(delay + Math.floor(random() * delay), connect);
    }
    onState(false);
  }

  function connect() {
    try {
      socket = new WebSocket(url);
    } catch {
      return retry();
    }
    const peer = socket;
    let phase = "connecting";
    let idle = 120_000;

    function send(event, data = {}) {
      try {
        peer.send(JSON.stringify({ event, data }));
      } catch {
        retry();
      }
    }

    function ping() {
      replaceTimer(timeout, retry);
      send("pusher:ping");
    }

    replaceTimer(timeout, retry);
    peer.onerror = () => {
      if (peer === socket) retry();
    };
    peer.onclose = ({ code }) => {
      if (peer === socket) retry(code);
    };
    peer.onmessage = ({ data: raw }) => {
      if (peer !== socket || typeof raw !== "string" || raw.length > 4096) return;
      const message = decode(raw);
      if (typeof message?.event !== "string") return;
      const { event } = message;
      const data = decode(message.data);
      if (
        event === "pusher:error" ||
        event === "pusher:subscription_error" ||
        event === "pusher_internal:subscription_error"
      )
        return retry(data?.code);
      if (event === "pusher:connection_established" && phase === "connecting") {
        const seconds = data?.activity_timeout;
        if (!Number.isFinite(seconds) || seconds < 1) return retry();
        idle = Math.min(idle, seconds * 1000);
        phase = "subscribing";
        return send("pusher:subscribe", { channel });
      }
      if (event === "pusher:ping" || event === "pusher:pong") {
        if (phase === "subscribed") replaceTimer(idle, ping);
        if (event === "pusher:ping") send("pusher:pong");
        return;
      }
      if (message.channel !== channel) return;
      if (event === "pusher_internal:subscription_succeeded" && phase === "subscribing") {
        phase = "subscribed";
        backoff = 2_000;
        replaceTimer(idle, ping);
        return onState(true);
      }
      if (event !== releaseEvent || phase !== "subscribed") return;
      const revision = releaseRevision(data);
      if (revision) {
        replaceTimer(idle, ping);
        onChange(revision);
      }
    };
  }

  connect();
  return dispose;
}
