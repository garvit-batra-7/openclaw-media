// Asks Openclaw once a second for a command while a video page is open, and carries it out.
(() => {
  const isNetflix = location.hostname === "www.netflix.com";
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = (el) => el.getClientRects().length > 0;

  const mainVideo = () =>
    [...document.querySelectorAll("video")]
      .filter(visible)
      .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];

  function askNetflix(request) {
    let answer = { ok: false };
    const take = (e) => (answer = JSON.parse(e.detail));
    document.addEventListener("openclaw-netflix-answer", take, { once: true });
    document.dispatchEvent(new CustomEvent("openclaw-netflix", { detail: JSON.stringify(request) }));
    document.removeEventListener("openclaw-netflix-answer", take);
    return answer;
  }

  function state() {
    const v = mainVideo();
    const player = isNetflix && v ? askNetflix({}) : null;
    const duration = player?.ok ? player.duration : v?.duration;
    const live = /\/live\/watch/.test(location.pathname) || duration === Infinity;
    return {
      tab: 0,
      url: location.origin + location.pathname,
      title: document.title,
      playing: !!v && !v.paused && !v.ended && v.readyState > 2,
      visible: document.visibilityState === "visible",
      busy: /"resume":true/.test(sessionStorage.getItem("openclaw-play") ?? ""), // still on the way to the episode
      position: (player?.ok ? player.position : v?.currentTime) ?? 0,
      duration: Number.isFinite(duration) ? duration : null,
      live,
    };
  }

  async function seek({ action, seconds }) {
    const v = mainVideo();
    if (!v) return { ok: false, error: "There is no video on the page." };
    const now = state();
    if (now.live && action === "seek_to") return { ok: false, error: "A live stream has no fixed times. Use rewind or forward." };
    let target = action === "seek_by" ? now.position + seconds : seconds;
    if (isNetflix) {
      target = Math.min(Math.max(target, 0), Math.max(0, (now.duration ?? Infinity) - 5));
      if (!askNetflix({ seconds: target }).ok) return { ok: false, error: "Netflix's player did not accept the jump." };
    } else {
      const r = v.seekable;
      if (r.length) target = Math.min(Math.max(target, r.start(0)), Math.max(r.start(0), r.end(r.length - 1) - (now.live ? 5 : 1)));
      const ended = v.ended;
      v.currentTime = Math.max(0, target);
      if (ended) v.play().catch(() => {});
    }
    await sleep(1500);
    const after = state();
    if (Math.abs(after.position - target) > 15) return { ok: false, error: "The video did not move to that time.", state: after };
    return { ok: true, state: after };
  }

  function skip() {
    const button = [...document.querySelectorAll("button, [role=button]")].find(
      (b) => visible(b) && /^skip (intro|recap|credits|opening)/i.test((b.innerText || b.ariaLabel || "").trim()),
    );
    if (!button) return { ok: false, error: "There is no skip button on the screen right now." };
    button.click();
    return { ok: true };
  }

  // The full episode list, as Netflix's own site loads it for the signed-in profile.
  async function netflixEpisode({ season, episode, offset }) {
    const id = location.pathname.match(/\/watch\/(\d+)/)?.[1];
    if (!isNetflix || !id) return { ok: false, error: "No Netflix show is open." };
    const r = await fetch(`/nq/website/memberapi/release/metadata?movieid=${id}`, { credentials: "same-origin" });
    const video = r.ok ? (await r.json()).video : null;
    const all = (video?.seasons ?? []).flatMap((s) =>
      s.episodes.map((e) => ({ season: s.seq, episode: e.seq, id: String(e.episodeId ?? e.id), title: e.title })),
    );
    if (!all.length) return { ok: false, error: "Netflix did not give an episode list." };
    let hit;
    if (offset) {
      const here = all.findIndex((e) => e.id === id || e.id === String(video.currentEpisode));
      hit = here < 0 ? undefined : all[here + offset];
    } else {
      hit = all.find((e) => (season === undefined || e.season === season) && (episode === undefined || e.episode === episode));
    }
    if (!hit) return { ok: false, error: "That episode was not found." };
    return { ok: true, label: `${video.title}, season ${hit.season} episode ${hit.episode}: ${hit.title}`, go: `/watch/${hit.id}` };
  }

  function open(url) {
    const u = new URL(url);
    return u.origin === location.origin && /\/watch$|^\/watch\/\d+$|^\/in\/shows\/[^/]+\/\d+$/.test(u.pathname)
      ? { ok: true, go: u.pathname + u.search + u.hash }
      : { ok: false, error: "That link is not on this site." };
  }

  async function perform(c) {
    if (c.action === "seek_by" || c.action === "seek_to") return seek(c);
    if (c.action === "skip") return skip();
    if (c.action === "netflix_episode") return netflixEpisode(c);
    if (c.action === "open") return open(c.url);
    if (c.action === "release") return { ok: true, go: "/browse" };
    return { ok: false, error: "Unknown command." };
  }

  async function loop() {
    for (;;) {
      await sleep(1000);
      if (!mainVideo() && !/\/watch(\/|$)/.test(location.pathname)) continue;
      try {
        const command = await chrome.runtime.sendMessage({ state: state() });
        if (!command?.action) continue;
        const { go, ...reply } = await perform(command).catch((e) => ({ ok: false, error: String(e?.message ?? e) }));
        await chrome.runtime.sendMessage({ reply: { ...reply, id: command.id } });
        if (!go) continue;
        if (command.action !== "release") await chrome.runtime.sendMessage({ focus: true });
        const samePage = new URL(go, location.origin).pathname === location.pathname;
        location.assign(go);
        if (samePage) location.reload(); // A change of only the #part does not load the page again.
        await sleep(5000);
      } catch {
        if (!chrome.runtime?.id) return; // The extension was reloaded; this copy is finished.
      }
    }
  }
  loop();
})();
