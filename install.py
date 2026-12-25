#!/usr/bin/env python3
"""Sets up Openclaw Media. Safe to run again: it keeps your settings.

    ./install.py --check    what is missing on this computer
    ./install.py            set it up
"""

import argparse
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent
HOME = Path.home()
MARK = ".made-by-openclaw-addon"   # in a workspace this installer made
MODEL = "qwen3.5:4b"

# program: how to get it
PROGRAMS = {
    "openclaw": "https://docs.openclaw.ai/install",
    "ollama": "https://ollama.com/download",
    "npm": "comes with Node.js: https://nodejs.org",
    "brave-browser": "https://brave.com/linux/",
    "playerctl": "sudo apt install playerctl",
    "xdotool": "sudo apt install xdotool",
    "xprop": "sudo apt install x11-utils",
    "pactl": "sudo apt install pulseaudio-utils",
}
OPTIONAL = {
    "spotify": "only for Spotify: https://www.spotify.com/download/linux/",
    "spogo": "only for Spotify: brew install steipete/tap/spogo",
}
FOLDERS = [HOME / ".local/bin", Path("/snap/bin"), Path("/home/linuxbrew/.linuxbrew/bin")]

todo = []   # what the person still has to do


def find(name):
    names = [name, "brave", "brave-browser-stable"] if name == "brave-browser" else [name]
    path = os.pathsep.join([os.environ.get("PATH", ""), *map(str, FOLDERS)])
    return next((p for p in (shutil.which(n, path=path) for n in names) if p), None)


def check():
    missing = []
    for group, needed in ((PROGRAMS, True), (OPTIONAL, False)):
        for name, how in group.items():
            if not find(name):
                print(f"  {'missing' if needed else 'optional'}: {name:14} {how}")
                missing += [name] if needed else []
    if os.environ.get("XDG_SESSION_TYPE") == "wayland":
        print("  note: this is a Wayland session. Full screen needs X11: pick \"Xorg\" on the login screen.")
    if find("ollama"):
        have = subprocess.run([find("ollama"), "list"], capture_output=True, text=True).stdout
        if MODEL not in have:
            print(f"  missing: the local model   ollama pull {MODEL}   (about 3.3 GB)")
            missing.append(MODEL)
    if not missing:
        print("  Everything needed is installed.")
    return missing


def run(*args, **kw):
    done = subprocess.run([str(a) for a in args], text=True, **kw)
    if done.returncode:
        sys.exit(f"\nStopped: this step failed: {' '.join(map(str, args[:4]))} ...\n{done.stderr or ''}")
    return done


class Openclaw:
    def __init__(self, profile):
        self.base = [find("openclaw"), *(["--profile", profile] if profile else [])]
        default = HOME / (f".openclaw-{profile}" if profile else ".openclaw")
        self.state = default if profile else Path(os.environ.get("OPENCLAW_STATE_DIR", default))
        if not (self.state / "openclaw.json").exists():
            sys.exit(f"Openclaw is not set up yet ({self.state}/openclaw.json is missing). Run: openclaw onboard")

    def __call__(self, *args, **kw):
        return run(*self.base, *args, **kw)

    def get(self, path):
        done = subprocess.run([*self.base, "config", "get", path, "--json"], capture_output=True, text=True)
        try:
            return json.loads(done.stdout) if not done.returncode else None
        except ValueError:
            return None

    def set(self, **values):
        batch = [{"path": k.replace("__", "."), "value": v} for k, v in values.items()]
        self("config", "set", "--batch-json", json.dumps(batch), stdout=subprocess.DEVNULL)

    def agent(self, name, tools, rules):
        """Add an agent, or refresh the one this installer made. Never touches somebody else's."""
        folder = self.state / f"workspace-{name}"
        if self.get(f"agents.entries.{name}") is None:
            self("agents", "add", name, "--workspace", folder, "--model", f"ollama/{MODEL}",
                 "--non-interactive", stdout=subprocess.DEVNULL)
            folder.mkdir(parents=True, exist_ok=True)
            (folder / MARK).write_text("Made by openclaw-media/install.py\n")
        elif not (folder / MARK).exists():
            sys.exit(f'Openclaw already has its own agent called "{name}", so nothing was changed for it.\n'
                     "Remove or rename that agent first, or try this in a separate profile: --profile test")
        shutil.copy(rules, folder / "AGENTS.md")
        # The small local model is slower and no better at these tasks with thinking on.
        self.set(**{f"agents__entries__{name}__tools": tools, f"agents__entries__{name}__thinkingDefault": "off"})


def example(target, source, private=False):
    """Make a settings file from its example. Returns True when the file is new."""
    if target.exists():
        return False
    target.parent.mkdir(mode=0o700 if private else 0o755, parents=True, exist_ok=True)
    shutil.copy(source, target)
    if private:
        target.chmod(0o600)
    return True


def venv(folder, *packages):
    python = folder / ".venv/bin/python"
    if not python.exists():
        done = subprocess.run([sys.executable, "-m", "venv", folder / ".venv"])
        if done.returncode:
            sys.exit("Python could not make its own environment. Run: sudo apt install python3-venv")
    run(python, "-m", "pip", "install", "--quiet", "--disable-pip-version-check", "--upgrade", *packages)
    return python


def media(oc):
    if oc.get("agents.entries.media") is None and oc.get("plugins.entries.media-control") is not None \
            and not (oc.state / "workspace-media" / MARK).exists():
        sys.exit('Openclaw already has a "media-control" plugin, so nothing was changed.')
    oc.agent("media", {"profile": "minimal", "alsoAllow": [
        "media_control", "play_youtube", "open_streaming", "play_spotify", "play_link"]}, REPO / "agent/AGENTS.md")
    if not find("yt-dlp"):
        venv(REPO, "yt-dlp")
        link = HOME / ".local/bin/yt-dlp"
        link.parent.mkdir(parents=True, exist_ok=True)
        link.symlink_to(REPO / ".venv/bin/yt-dlp")
    run("npm", "install", "--omit=dev", "--omit=peer", "--no-package-lock", "--no-audit", "--no-fund", "--silent", cwd=REPO / "plugin")
    oc("plugins", "install", REPO / "plugin", "--force", "--accept-capabilities", stdout=subprocess.DEVNULL)
    if example(REPO / "brave-extension/profiles.js", REPO / "brave-extension/profiles.example.js"):
        todo.append("Put your Netflix and Hotstar profile names in brave-extension/profiles.js")
    todo.append(f"Load the Brave extension once: open brave://extensions, turn on Developer mode, "
                f"Load unpacked, pick {REPO / 'brave-extension'}")


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--check", action="store_true", help="only list what is missing")
    p.add_argument("--profile", help="use a separate Openclaw profile, for trying things out")
    a = p.parse_args()
    if sys.version_info < (3, 10):
        sys.exit("Python 3.10 or newer is needed.")
    print("Checking programs:")
    missing = check()
    if a.check:
        return
    if missing:
        sys.exit("\nInstall what is missing, then run this again.")
    oc = Openclaw(a.profile)
    print("Setting up ...")
    media(oc)
    todo.append("Restart Openclaw so it loads the changes: openclaw gateway restart")
    print("\nDone. Left for you:" if todo else "\nDone.")
    for n, line in enumerate(todo, 1):
        print(f"  {n}. {line}")


if __name__ == "__main__":
    main()
