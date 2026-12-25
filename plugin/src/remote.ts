// Sends one command to the Netflix/Hotstar tab through the Brave extension.
// The extension asks 127.0.0.1:18797 for work once a second. This server exists only while a command is waiting,
// listens on this computer only, and accepts requests only from a browser extension.
import { createServer, type ServerResponse } from "node:http";
import { braveMediaTitle } from "./desktop.js";

export const PORT = 18797;
const CHOOSE_MS = 1_500;

export type PlayerState = {
  tab: number; url: string; title: string; playing: boolean; visible: boolean; busy: boolean;
  position: number; duration: number | null; live: boolean;
};
export type Command =
  | { action: "status" | "skip" }
  | { action: "seek_by" | "seek_to"; seconds: number }
  | { action: "open"; url: string }
  | { action: "netflix_episode"; season?: number; episode?: number; offset?: number };
export type Reply = { ok: boolean; error?: string; label?: string; state?: PlayerState };

export class NoPlayer extends Error {}

let queue: Promise<unknown> = Promise.resolve();

/** Commands run one at a time, because they share the port. */
export function sendToPlayer(command: Command, signal?: AbortSignal, accept?: (s: PlayerState) => boolean, waitMs?: number): Promise<Reply> {
  const result = queue.then(async () => exchange(command, signal, accept, waitMs, await braveMediaTitle()));
  queue = result.catch(() => undefined);
  return result;
}

// With several paused videos, the one Brave played last is the one the user means.
const rank = (s: PlayerState, last: string) => (s.playing ? 4 : 0) + (s.visible ? 2 : 0) + (last && s.title === last ? 1 : 0);

function exchange(command: Command, signal?: AbortSignal, accept: (s: PlayerState) => boolean = () => true, waitMs = 5_000, last = ""): Promise<Reply> {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const waiting = new Map<number, { state: PlayerState; res: ServerResponse }>();
    const id = `${Date.now()}-${Math.random()}`;
    let chosen = false;
    let settled = false;
    const send = (res: ServerResponse, body: unknown) => {
      if (!res.writableEnded) res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
    };
    const finish = (act: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(none);
      clearTimeout(late);
      signal?.removeEventListener("abort", onAbort);
      for (const w of waiting.values()) send(w.res, {});
      server.close(() => act());
      server.closeAllConnections();
    };
    const onAbort = () => finish(() => reject(signal?.reason));
    const choose = () => {
      const best = [...waiting.values()].sort((a, b) => rank(b.state, last) - rank(a.state, last))[0];
      if (!best || settled) return;
      chosen = true;
      waiting.delete(best.state.tab);
      if (command.action === "status") {
        send(best.res, {});
        return setTimeout(() => finish(() => resolve({ ok: true, state: best.state })), 50);
      }
      send(best.res, { id, ...command });
      // Netflix refuses to play while another tab has its player open (error M7020), so the other tabs leave theirs.
      const release = command.action === "open" && best.state.url.startsWith("https://www.netflix.com/");
      for (const w of waiting.values()) {
        send(w.res, release && w.state.url.startsWith("https://www.netflix.com/watch/") ? { id: "release", action: "release" } : {});
      }
      waiting.clear();
    };
    const server = createServer((req, res) => {
      const local = req.headers.host === `127.0.0.1:${PORT}`;
      if (req.method !== "POST" || !local || !/^chrome-extension:\/\//.test(req.headers.origin ?? "")) {
        res.writeHead(403).end();
        return;
      }
      let text = "";
      req.on("data", (d) => {
        text += d;
        if (text.length > 20_000) req.destroy();
      });
      req.on("end", () => {
        let body: { reply?: Reply & { id?: string }; state?: PlayerState };
        try {
          body = JSON.parse(text);
        } catch {
          res.writeHead(400).end();
          return;
        }
        if (body.reply) {
          const reply = body.reply;
          send(res, {});
          if (reply.id === id) setTimeout(() => finish(() => resolve(reply)), 50);
          return;
        }
        if (chosen || !body.state || !accept(body.state)) return send(res, {});
        if (waiting.size === 0) setTimeout(choose, CHOOSE_MS);
        const old = waiting.get(body.state.tab);
        if (old) send(old.res, {});
        waiting.set(body.state.tab, { state: body.state, res });
      });
    });
    const none = setTimeout(() => {
      if (!chosen) finish(() => reject(new NoPlayer("No Netflix or Hotstar tab answered.")));
    }, waitMs);
    const late = setTimeout(() => finish(() => reject(new Error("The video tab did not answer in time."))), 25_000);
    server.once("error", (err) => finish(() => reject(err)));
    signal?.addEventListener("abort", onAbort, { once: true });
    server.listen(PORT, "127.0.0.1");
  });
}

/** "10 min", "1h 5m", "90 sec", "1:02:30" or "12:30" in seconds. A bare number is refused because its unit is unclear. */
export function parseTime(text: string): number {
  const t = text.trim().toLowerCase();
  if (/^\d{1,2}(:\d{2}){1,2}$/.test(t)) return t.split(":").reduce((sum, part) => sum * 60 + +part, 0);
  const unit: Record<string, number> = { h: 3600, m: 60, s: 1 };
  const re = /(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)(?![a-z])/g;
  let total = 0;
  let found = false;
  const rest = t.replace(re, (_, n: string, u: string) => {
    total += +n * unit[u[0]];
    found = true;
    return "";
  });
  if (!found || /[a-z0-9]/.test(rest.replace(/\band\b/g, ""))) {
    throw new Error(`Could not read the time "${text}". Use a form such as "10 min", "30 sec" or "1:05:00".`);
  }
  return Math.round(total);
}

export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const mm = Math.floor(s / 60) % 60;
  const hh = Math.floor(s / 3600);
  return `${hh ? `${hh}:${String(mm).padStart(2, "0")}` : mm}:${String(s % 60).padStart(2, "0")}`;
}
