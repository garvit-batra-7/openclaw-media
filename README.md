# Openclaw Media

An add-on for [OpenClaw](https://docs.openclaw.ai) that plays things on your Linux computer when you ask from your phone,
using a free local AI model. Say "play Ashke by Karan Aujla", "play Special Ops on Hotstar", "next episode", "go back 10 minutes" or paste a link,
and the computer running Openclaw does it.

Supported links: Spotify, YouTube, Netflix, JioHotstar, FanCode, Prime Video, SonyLIV, ZEE5.

## What you need

- Linux with systemd. Built and used on Ubuntu 24.04. It needs an X11 ("Xorg") desktop session.
- Python 3.10 or newer, with `python3-venv`.
- About 4 GB of disk for the free local model. It was used with a 4 GB graphics card and 16 GB of RAM; without a graphics card it is slower.
- The [Brave](https://brave.com/linux/) browser.

## Install

1. Install [Ollama](https://ollama.com/download), then get the model:

   ```bash
   ollama pull qwen3.5:4b
   ```

2. Install [OpenClaw](https://docs.openclaw.ai/install) and set it up, if you have not yet.
   Choose **Ollama**, then **Local only**, then `qwen3.5:4b`:

   ```bash
   openclaw onboard --install-daemon
   ```

3. Download this repository to a folder where it can stay, because it runs from there.

   ```bash
   git clone https://github.com/garvit-batra-7/openclaw-media.git && cd openclaw-media
   ```

4. Install the programs, then run the installer. `./install.py --check` lists what is still missing:

   ```bash
   sudo apt install playerctl xdotool x11-utils pulseaudio-utils
   ```

   ```bash
   ./install.py
   ```

   You also need [Brave](https://brave.com/linux/). Videos always open there.

5. Put your profile names in `brave-extension/profiles.js`, spelled exactly as on the "Who's watching?" screen.
   Leave a name empty to pick it yourself each time.

6. In Brave, open `brave://extensions`, turn on **Developer mode**, choose **Load unpacked** and pick the
   `brave-extension` folder. Do not move the folder afterwards. After editing `profiles.js`, press the
   extension's reload button.

7. Sign in to Netflix, Hotstar and YouTube in Brave yourself. No passwords or PINs are stored here.

8. Restart Openclaw: `openclaw gateway restart`

You can run the installer as often as you like. It keeps your settings, and it stops rather than replace a `media` agent
that you made yourself. To try it beside an Openclaw you already use, set up a separate profile first with
`openclaw --profile test onboard`, then run `./install.py --profile test`.

## Spotify (Premium account)

1. Install the [Spotify app](https://www.spotify.com/download/linux/) and sign in.
2. Install spogo, the program that searches Spotify: `brew install steipete/tap/spogo`
   ([Homebrew](https://brew.sh) runs on Linux too).
3. Create an app in the [Spotify developer dashboard](https://developer.spotify.com/dashboard) with the redirect address
   `http://127.0.0.1:8888/callback`, and copy its Client ID.
4. Sign in once:

   ```bash
   spogo auth oauth login --client-id YOUR_CLIENT_ID
   ```

## Settings

| Setting | Default | Change it with |
| --- | --- | --- |
| Country of the Netflix catalogue | `IN` | `openclaw config set plugins.entries.media-control.config.country US` |

JioHotstar is an Indian service, so its searches only work for India.

## Use it from your phone

Openclaw listens only on the computer itself. The simplest private way in is
[Tailscale Serve](https://docs.openclaw.ai/gateway/tailscale). Do not open the port to the internet.
Then open Openclaw on the phone and pick the **media** agent.

## If something does not work

- **The video opens but not in full screen:** use an X11 session. On the Ubuntu login screen, click the gear and pick "Ubuntu on Xorg".
- **Rewind, next episode or profiles do nothing:** reload the extension in Brave, then reload the video page.
- **YouTube stops being found:** YouTube changed something. Run `.venv/bin/pip install -U yt-dlp`.
- **"... is not installed on this computer":** run `./install.py --check`.

## Known limits

- Titles come from JustWatch's unofficial service, and Netflix's "next episode" uses an internal Netflix list. Either can stop working without notice.
- Prime Video, SonyLIV, ZEE5 and live Hotstar matches open, but playing them has not been confirmed.
- The local model is small. It can misread an unusual request, or say something is done when it is not. Plain requests work best.
- Only Brave is supported.

## Privacy

Netflix, Hotstar and YouTube sign-ins stay in Brave, and spogo keeps the Spotify one. Titles are looked up on JustWatch, Netflix, Hotstar, YouTube and Spotify.

## Update

```bash
git pull && ./install.py && openclaw gateway restart
```

## Remove

```bash
openclaw plugins uninstall media-control && openclaw agents delete media
```

Then remove the extension in Brave and delete this folder.

## Change the code

The built plugin is in `plugin/dist`, so nobody has to build it. After editing `plugin/src`:

```bash
cd plugin && npm install && npm run build
```

Then run `./install.py` again and restart Openclaw.
