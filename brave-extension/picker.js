// Acts only in a tab that Openclaw opened (link ends in #openclaw), for two minutes, and clicks at most once.
(() => {
  const KEY = "openclaw-play";
  const LIFETIME_MS = 120_000;
  const mark = location.hash.match(/^#openclaw(-resume(?:=(\d+))?)?$/);
  if (mark) {
    const resume = !!mark[1];
    const first = mark[2];
    sessionStorage.setItem(KEY, JSON.stringify({ url: location.origin + location.pathname, at: Date.now(), picked: 0, resume, first }));
    history.replaceState(history.state, "", location.pathname + location.search);
  }
  const load = () => {
    const s = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    return s && Date.now() - s.at < LIFETIME_MS ? s : null;
  };
  if (!load()) return sessionStorage.removeItem(KEY);

  const service = location.hostname.includes("netflix") ? "netflix" : "hotstar";
  const norm = (t) => (t ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  const wanted = norm(globalThis.OPENCLAW_PROFILES?.[service]);

  const visible = (el) => el.getClientRects().length > 0;
  const gateOpen = () => /who.{0,3}s watching/i.test(document.body?.innerText ?? "");
  const pinPrompt = () =>
    /\bpin\b/i.test(document.body?.innerText ?? "") && [...document.querySelectorAll("input")].some(visible);
  const findProfile = () => {
    const hits = [...document.querySelectorAll("a, button, [role=button], [role=link], span, p, div, img[alt]")].filter(
      (el) => visible(el) && norm(el.tagName === "IMG" ? el.alt : el.textContent) === wanted,
    );
    const el = hits.at(-1); // the innermost match
    return el && (el.closest("a, button, [role=button], [role=link]") ?? el);
  };

  // The main button on a show page ("Watch Now", "Resume", ...) opens the episode the profile is on.
  // It is the only link that wraps a button; episode rows and trailers do not count.
  const resumeLink = () =>
    [...document.querySelectorAll('a[href*="/watch"]')].find(
      (a) => visible(a) && a.querySelector("button") && a.pathname.startsWith(location.pathname + "/"),
    );

  const timer = setInterval(() => {
    const state = load();
    if (!state) {
      clearInterval(timer);
      return sessionStorage.removeItem(KEY);
    }
    if (!state.picked) {
      const profile = wanted && gateOpen() && findProfile();
      if (!profile) {
        const link = state.resume && !gateOpen() && location.origin + location.pathname === state.url && resumeLink();
        if (!link) return;
        clearInterval(timer);
        sessionStorage.removeItem(KEY);
        // For a show the profile has not started, Hotstar offers the latest season. Start at the beginning instead.
        const unstarted = state.first && /latest season/i.test(link.innerText);
        return location.assign(unstarted ? `/in/${state.first}/watch` : link.href);
      }
      state.picked = Date.now();
      sessionStorage.setItem(KEY, JSON.stringify(state));
      profile.click();
      return;
    }
    // A locked profile: leave the PIN to the person and do not navigate away while they type it.
    if (pinPrompt()) return;
    // Some profile screens lead to the home page. Go back to the requested video once.
    if (Date.now() - state.picked > 5_000 && !gateOpen()) {
      if (state.resume) {
        state.picked = 0; // Profile done; now continue from the show page.
        sessionStorage.setItem(KEY, JSON.stringify(state));
        if (location.origin + location.pathname !== state.url) location.assign(state.url);
        return;
      }
      clearInterval(timer);
      sessionStorage.removeItem(KEY);
      if (!/\/watch(\/|$)/.test(location.pathname)) location.assign(state.url);
    }
  }, 500);
})();
