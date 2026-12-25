// Runs in Netflix's own page. Netflix stops with an error if the video is moved directly, so its player is asked instead.
document.addEventListener("openclaw-netflix", (event) => {
  let answer;
  try {
    const { seconds } = JSON.parse(event.detail);
    const api = netflix.appContext.state.playerApp.getAPI().videoPlayer;
    const ids = api.getAllPlayerSessionIds();
    const player = api.getVideoPlayerBySessionId(ids.find((i) => i.startsWith("watch")) ?? ids[0]);
    if (seconds !== undefined) player.seek(Math.round(seconds * 1000));
    answer = { ok: true, position: player.getCurrentTime() / 1000, duration: player.getDuration() / 1000 };
  } catch {
    answer = { ok: false };
  }
  document.dispatchEvent(new CustomEvent("openclaw-netflix-answer", { detail: JSON.stringify(answer) }));
});
