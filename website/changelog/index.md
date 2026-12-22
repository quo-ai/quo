# What’s new in Quo

Last updated 22 December 2026. Also on [GitHub](https://github.com/quo-ai/quo/blob/master/CHANGELOG.md).

Notable changes to Quo. Quo Web and the desktop app ship together under the desktop version (`desktop-v*` tags); the phone app has its own numbers. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

## Quo Desktop 1.9.8

2026-12-22

### Added

- **Move and resize the file panel** — drag its edge to make it wider or narrower, or move it to the left of the chat with the button at its top. The edge between the file list and an open file can be dragged too, and in a wide panel the file opens beside the list. Quo remembers how you left it.
- **Claude's newest models, with nothing to add** — with Claude Agent, the model menu lists the newest Claude models by name, such as Claude Opus 5.6 and Claude Sonnet 5.6, also when your Claude Code is a little older. The list updates by itself. A chat that uses "Opus" moves to the newest Opus; to stay on one version, choose it under Specific versions.
- **Start with Claude Agent from the model menu** — if you have Claude Code, press "Use your Claude Code login" there. No visit to the settings.

### Changed

- **Claude Agent asks less** — to see whether you can use a model, Claude Code sends Anthropic a one-word message. Quo had it try sixteen models, up to once a day, and wrongly said that this sent nothing. Now it tries one per model family at most, and none when your Claude Code is up to date. The older versions are tried only when you open their list.
- **Helpers that read** can use Claude Agent's models without choosing them in a chat first.

### Fixed

- **A lost connection no longer hides Claude models** — it used to count as "you can't use this model" for a day.
- **"Check again"** on the Claude Agent page now really asks again about models you couldn't use before.

## Quo Desktop 1.9.7

2026-12-22

### Added

- **See what helpers do** — for a big job in Code mode, the model gives parts of the work to helpers. Each one now shows what it is doing, with a Stop of its own. Open it to read what it was asked, what it did and what it reported.
- **Helpers that search the web** — with web search on, the model can send a helper to look something up. That helper is told nothing about your project and can't open your files.
- **Helpers that read the git history** (Mac and Linux) — to find when something changed and why. The only commands they can run are ones that read.
- **A model for helpers that read** — Settings → Code mode lets you give them a cheaper model than the chat's. Helpers that change files always use the chat's model.

### Changed

- **Helpers can be asked more** — the model can go back to a helper with a follow-up, and the helper remembers its work.
- **The last step is for the answer** — a reply that reaches the step limit now ends with what was done, what was found and what is left.
- **The approval window says when a helper asked.**

### Fixed

- **A busy provider or a dropped connection no longer ends a long reply** — Quo waits and tries again, up to three times. Before, one failed request lost the reply and the work of every helper in it.
- **A helper's work is never lost** — one that fails, is stopped or reaches the step limit hands back what it did.
- **Notes in a project's subfolders** (AGENTS.md) reach every reply and every helper, not only the first one that opened the folder.

## Quo Desktop 1.9.6

2026-12-21

### Added

- **Claude Opus 5.6 and Sonnet 5.6 in Claude Agent** — Anthropic's newest models, starting at medium effort as Claude Code runs them. With your own Anthropic key they're already in the model list.
- **Gemini Helium** in place of Gemini 4 Hydrogen: Google's successor, at the same price. It's already in every version of Quo.

### Fixed

- **Updating on Linux no longer deletes Quo** — choosing "Restart when they finish" and then "Restart now" could leave no Quo to start, and so could two copies of Quo sharing one download. An update is now installed once, and only while its download is there.
- **When Claude declines a request** made with your own Anthropic key, Quo says so and what it was about, instead of saying the model wrote nothing.
- **Electron 44.13.3**, its newest patch release.

## Quo Desktop 1.9.5

2026-12-16

### Fixed

- **Code mode keeps its folder while you work in other chats** — a reply could lose its folder partway through, and every step after that said "That Code session has ended": when another chat opened the same folder, when you went back to the chat before it finished, when you chose another model while it worked, or when a chat working in the background asked for a folder. A reply now keeps its folder until it finishes, and up to eight chats can work in folders at once. Taking the folder away still stops it at once, and the model is told why.

## Quo Desktop 1.9.4

2026-12-16

### Added

- **Agents can look through your earlier chats** — in Code mode, and in desktop chats that use tools, a model can search your saved chats by words and dates and read one a part at a time when it needs something from them, including earlier parts of the chat you're in that were summarised. Nothing is added to what it reads unless it asks, and each search and read shows in the chat. With a cloud model, your own key or Claude Agent, what it reads goes to that model's provider, as the privacy page says.

### Changed

- **A newer engine for offline models** — llama.cpp b13171 in the desktop app: Vulkan fixes and speed-ups for AMD and Intel graphics, and faster mixture-of-experts models and drafting.
- **Offline models in the browser load faster**, and in browsers without JSPI the model file is no longer copied into memory (wllama 4.1).
- **DeepSeek V4.1 Flash** is DeepSeek's 14 December update, made for work with tools, at less than half the price per message. It's already in every version of Quo.

### Fixed

- **Security fixes** from Chromium and V8 (Electron 44.13), and in the part that checks for updates.
- **Claude Agent** — the fixes in the newest Agent SDK.

## Quo Desktop 1.9.3

2026-12-14

### Added

- **/review** — in Code mode, Quo reviews the changes you haven't committed yet: bugs, security risks and anything unclear, most important first, with the file and line. It changes nothing, and follows the project's REVIEW.md if it has one.
- **/init** — in Code mode, Quo writes the project's AGENTS.md, the notes coding agents read about how to build, test and find their way around it, or makes the one there better. Every change still asks you first.
- **Search the model menu** — once the menu is long, it opens with a search box: type a few letters of a model or its maker.

### Fixed

- **Long chats open at once** — a chat with a long history could take up to a minute to open. It now shows its newest messages straight away and draws earlier ones as you scroll up to them; closed Code mode steps build their diffs and output only when you open them, and code is coloured as it comes into view. A 600-message Code mode chat opens in under half a second instead of seven.

## Quo Desktop 1.9.2

2026-12-12

### Changed

- **Smoother while a reply is written** — the page no longer does more work as a reply grows: only the part still being written is read again, the page is updated at most 20 times a second, only the messages and chats that changed are drawn again, and code is coloured only where it grew. With a long reply on a busy computer, the page stays at 60 frames a second and the reply arrives up to twice as fast.
- **The model gives way to your other programs** — in the desktop app, the model's own process runs below normal priority, so the window and your other programs stay smooth while it works on the processor. On an otherwise idle computer it is as fast as before.
- **Less memory** — chats you aren't looking at are kept without their pictures and documents, which load when you open the chat. Nothing about how your chats are saved changes.

## Quo Desktop 1.9.1

2026-12-12

### Changed

- **GPT-6.3 Astra** — OpenAI's newest model replaces GPT-6.2 Astra in Quo's cloud, at the same price. It's already in every version of Quo.
- **Three cloud models are paused** — Claude Fable 5.2, Qwen4 Max and MiniMax M4 are no longer offered in Quo's cloud, because no provider serves them without keeping messages, and chats with them were refused. They come back when one does. Claude Fable 5.2 is still there through Claude Agent or your own Anthropic key.
- **A clearer privacy page** — it now says that with some cloud models, such as OpenAI's and Google's, messages may be kept for a limited time, only to check for abuse. No provider Quo uses trains on them.
- **Cost estimates** for Grok 4.7 and DeepSeek V4 Pro match today's prices.

### Fixed

- **Claude Agent's conversation files are deleted as promised** when Quo's folder is reached through a link or a short Windows name. Quo looked for them under the other name and left them in place.

## Quo Desktop 1.9.0

2026-12-10

### Added

- **Goals in Code mode** — `/goal the tests pass` keeps Quo working until the goal is met. After each reply Quo checks the goal against what was done and, if it isn't met, sends the model on with what is missing: five replies at most, with the goal shown above the message box. Stop pauses it, and so does a failed reply or opening another chat. Not for offline models or the free model.
- **Quo asks you instead of guessing** — in Code mode a model that needs a decision asks one question and waits. The question shows above the message box with answers to click; you can also write your own or skip it. An answer is only words for the model: it approves nothing.
- **Tool servers on the web** — an entry with a `"url"` in the tool servers file adds a server by its https address. Quo shows the whole address before it first connects, sends requests only there, and still asks before each tool is used. When a server needs a sign-in, it happens in your own browser, and Quo keeps it encrypted like an API key.
- **Diagrams** — a Mermaid diagram in a reply is drawn, with its code one click away. It is drawn in a sealed frame that can reach neither the network nor the rest of Quo.
- **Save a chat as a file** — the save button in the chat list, or `/export`, writes the chat as a Markdown file on your device.
- **Branch a chat** — the branch button under a reply starts a new chat with everything up to that reply, in the same folder, so you can try another direction and keep the first.
- **A notification when a reply is ready** — the desktop app tells you when a reply is done, couldn't be finished or has a question for you while Quo isn't the window in front. Settings → "Tell me when a reply is ready" turns it off.
- **Thinking levels with your own key** — Anthropic and OpenRouter models reached with your own key offer the Thinking levels each model really has.

### Changed

- **Thinking is one line while it runs** — "Thinking", the time so far and the newest line, instead of the whole text filling the screen. A click opens all of it.
- **Stop gives your message back** — stopping before the model wrote anything puts your message, with its files, back in the message box to change and send again.
- **A long command keeps running** — a command you approved that is still running at its time limit carries on in the background instead of being killed. The model gets what it printed so far and can read the rest later or stop it.

### Fixed

- **Replies cut short with your own Anthropic key** — every reply was held to 4,096 tokens (8,192 in Code mode), thinking included, so an answer could end early or come back empty. Quo now reads each model's real window and output limit from Anthropic. A reply that still reaches the limit says so, and Code mode carries on from where it stopped.

## Quo Desktop 1.8.12

2026-12-10

### Added

- **Paste a screenshot** — Ctrl+V in the message box attaches a copied picture or file, like the attach button and drag and drop.
- **Models look at pictures in your project** — in Code mode, Claude Agent and Anthropic models with your own key can open a PNG, JPEG, GIF or WebP in the folder and see it. Other models get its name and size and say they can't see it.

### Fixed

- **Code mode sees what you attach** — images and documents attached to a message never reached the model in Code mode. Documents now go as text to every model, and images go to Claude Agent and models reached with your own key. A message with files also stays in the chat's folder for those models.

## Quo Desktop 1.8.11

2026-12-07

### Added

- **Replies at once for Claude Agent** — Your keys → Claude Agent now sets how many replies Claude Agent writes together (2 to 10, six by default): chats answering at the same time, and each helper in Code mode. More takes more memory and more of your plan.

### Fixed

- **"Claude Code is already answering in several chats"** — Claude Agent ran at most three Claude Code processes, and one Code mode reply with its helpers could need five, so replies failed. Now a reply past the limit waits its turn (and says so), and a reply waiting on its helpers is never closed to make room for them.

## Quo Desktop 1.8.10

2026-12-07

### Added

- **Queued messages** — a message sent while a reply is running waits its turn above the message box (edit it, remove it, or Send now). In Code mode the model reads it as soon as the tools running now finish, inside the same reply; otherwise it goes out when the reply ends. Stop puts queued messages back in the message box.
- **Asks before opening a new site** — when a model wants a page whose address no search returned, you didn't write and no page linked to, Quo shows the whole address and asks: Open once, Allow this site, or Don't open. Allowed sites are listed in Models & storage → Web.
- **Let models open any web address** — an option in Models & storage → Web, off by default and turned on only after a warning, for no questions at all.
- **Search without a key keeps working** — when DuckDuckGo asks for a CAPTCHA, Quo uses Exa's or Parallel's free search instead.

### Changed

- **A chat opens with its folder** — a chat that worked in a folder starts its Code session when you open it, after a restart too, so the folder isn't chosen again. Taking the folder away forgets it.
- **Restarting into an update waits for running work** — the restart prompt appears once nothing is running, and Restart while Quo works offers to wait, restart now, or cancel.
- **The memory meter is counted, not guessed** — from the provider's own count of the last reply plus what came after, with Quo's real instructions and tools, and this reply's work while Code mode runs.

### Fixed

- **When Claude Agent can't answer, Quo says why** — a refusal shows Claude's reason with Choose another model; Claude Code going silent ends the turn after 4 minutes; an empty reply from any model becomes a failure to retry instead of a blank.
- **Carrying on after a stopped reply** — the model is told the reply was stopped and which steps it took, so it goes on instead of starting again; a reply Quo closed during shows as stopped.

## Quo Desktop 1.8.9

2026-12-07

### Fixed

- **Restarting into an update works in Linux sandboxes** — where the AppImage runs without FUSE inside a sandbox with its own process space (bubblewrap, for example), Quo closed instead of restarting into the new version. The launch that waits for Quo now starts the new version itself. The update into this release still closes Quo once there; restarts after it work.
- **The Thinking level is kept** — the level you choose for a model now stays after a restart or a switch to another model; it went back to the default every time.
- **Steps cut short show as stopped** — a step that was running when a reply ended (Stop, an error, closing Quo) no longer shows as running with a clock counting up, and a step's clock counts from when it really started. A Code mode reply is saved as its steps finish, so closing Quo part way keeps the steps done so far.

### Changed

- **The approval level can be kept for a folder** — the window that lets Quo ask less now has "Remember for this folder" (ticked), so later sessions in that folder start at your level. Choosing Ask first forgets it.

## Quo Desktop 1.8.8

2026-12-07

### Changed

- **Long Code mode sessions use the model's whole window** — with your own key or Claude Agent, work was summarised at about 130,000 tokens whatever the model holds (about a tenth of a 1M window). Now the window is filled to about 80% before the work is summarised, measured with the provider's own token counts.
- **Fuller summaries of long sessions** — the summary is written from far more of the work (up to 400,000 characters, shortened step by step only when needed) and may run to 1,000 words; the files the work changed and read are listed under it exactly. The newest steps kept word for word are measured by size, as pi and OpenCode do.
- **Helpers have no limits of their own** — a helper's brief and report can be any length (a brief over 4,000 characters was refused), and helpers stop at your step limit in Settings → Code mode, so "No limit" means none for them too.

### Fixed

- **A request that's too long is tried again** — when a provider says a Code mode request is too long, the work is summarised (or old output cut further) and the request sent once more, instead of ending the reply.
- **The size of a session is checked at every step** — after any step that needed no summary, it wasn't checked again for four steps, so one large read could fill the window first.
- **The message box no longer overlaps in Code mode** — the folder chip could be squeezed until its icon was drawn over the approval chip, and the Claude plan meter could show a long raw name ("seven day overage included"). Every plan limit now has a short name ("Week 20%"), and a full row gives way in order so Send always stays in the box. The branch is in the folder menu.

## Quo Desktop 1.8.7

2026-12-06

### Fixed

- **"No limit" in Code mode means no limit** — after 500 tool calls in one chat, every further call was refused until you started a new chat, whatever the step limit in Settings said. That hidden limit is gone; the step limit is the only one.
- **Long Code mode replies keep going** — near the most messages Quo's cloud models (600) or Claude Agent (4000) take in one request, the work so far is written up, as when a reply grows long, and the oldest earlier messages are left out. If it still can't fit, Quo stops and asks you to say carry on, instead of showing an error.

## Quo Desktop 1.8.6

2026-12-06

### Changed

- **See what the model says and thinks while it works in Code mode** — what it writes between steps now shows in full, in order, instead of hidden inside a closed step; folding older steps no longer hides it. Its thinking shows as one line per step that opens to the rest (Quo's cloud models, your own keys and Claude Agent). The summary Quo writes when a long session gets too big can be opened on its step.
- **No "With your Claude plan" note in the message box** — with Claude Agent chosen, the plan usage meter beside Send already shows it.

## Quo Desktop 1.8.5

2026-12-06

### Fixed

- **Quo starts again in Linux sandboxes and containers** — 1.8.4 didn't start where the AppImage runs without FUSE inside a sandbox with its own process space (bubblewrap, for example). It does again, and keeps 1.8.4's fix for opening Quo a second time.

## Quo Desktop 1.8.4

2026-12-06

### Fixed

- **Linux AppImage without FUSE** — opening Quo a second time no longer breaks the Quo already open. Claude Agent said "Cannot find module", and offline models and parts of the app could fail the same way. Quo now runs from its own copy of its files, which a second launch can't remove.

## Quo Desktop 1.8.3

2026-12-06

### Added

- **Helpers that make a change in Code mode** — for a big job, the model can hand one self-contained part to a helper that edits files and runs commands, then reports what it changed. You approve each of its edits and commands as you do the model's, at the same level. Helpers can't commit, push, search the web or start helpers of their own; they work one at a time, and Undo takes back their changes with the rest of the reply.
- **See what a helper did** — a helper's step in the chat shows what it's doing while it works, and opens to every step it took and its report.

## Quo Desktop 1.8.2

2026-12-06

### Added

- **Several chats at once** — start a new chat, or open another, while one is still answering: it carries on in the background, marked in the sidebar. Stop stops the chat you're in. Your offline model answers one chat at a time, and says so if another is waiting.
- **Helpers working together in Code mode** — when the model asks several helpers to look into the project, they now work at the same time (up to four), so broad questions are answered sooner. Helpers can still only read.

### Improved

- **The model at the top left** — the model you're using is always in view at the top left of the chat, and its menu opens from there. In Code mode the message box has room for its own controls.
- **Settings** — each settings screen is titled like the row that opened it, "When a cloud model can't be used" is under Cloud models, Claude Agent's screen lists its models, the chat's length meter is called "Chat length", and notes are shorter.
- **Layout** — a long message no longer covers the newest reply, the Latest button or notices; Send always stays inside the message box in Code mode; notices about your graphics card show only while an offline model is chosen; fixes for phones, High contrast and Black.

## Quo Desktop 1.8.1

2026-12-05

### Added

- **Version and updates in Settings** — Settings → About shows which version of Quo you have, with a Check for updates button that works whether or not Quo checks at start-up. It shows the download, then a Restart button.
- **No limit on steps in Code mode** — Code settings → Most steps in one reply has No limit: a reply runs until the model is done, or you press Stop. Quo still stops a reply that repeats itself or keeps failing.

### Fixed

- **Claude Agent's Thinking in Code mode** — you can choose how much Claude thinks in Code mode too, from Low to Max. Before, Code mode always used Claude Code's default.

## Quo Desktop 1.8.0

2026-12-05

### Added

- **Qwen4 35B A3B** — Qwen's newest model, in Models & storage for computers with 64 GB of memory. It reads images and thinks when asked, and it's quick for its size: only 3B of its weights work on each word. Qwen4 files from Hugging Face run too.

### Improved

- **llama.cpp 1.1.1** — the engine's newest release. Quo can run 12 more kinds of model from Hugging Face, among them Qwen4.
- **Faster offline models in Quo Web** — the browser engine (wllama 4) wrote up to twice as fast in our test, on the processor. Safari now runs the larger browser models too: Gemma 4 E2B and Phi-4 Mini.
- **Better answers from the smallest offline models** — Quo no longer asks offline models for short answers, which made the smallest ones guess. In our test, Qwen3.5 0.8B got 42 of 50 plain questions right instead of 29; its answers are a little longer.
- **Newer cloud models** — GPT-6.2 Astra and Sol, Claude Fable 5.2, Gemini 4 Carbon and Hydrogen, Qwen4 Max, GLM 5.4, Kimi K3.1 Pro and MiniMax M4, several cheaper than the models they replace. They're already in every version of Quo.

### Changed

- **Cloud models where they're offered** — a model maker's models are offered only in the countries that maker serves. Where GPT-6 Luna isn't offered, Qwen4 35B is the free model.

### Fixed

- **Security** — the app is built on Electron 44.12, with Chromium's latest fixes. The engine takes its settings only from Quo, never from `LLAMA_ARG_*` variables, and never turns on its own tools.

## Quo Desktop 1.7.3

2026-11-28

### Added

- **A Flatpak for Flathub** — the Linux app can now be built entirely from source as a Flatpak (`computer.quo.Quo`), the way Flathub requires. Quo appears on Flathub once Flathub has reviewed it. Inside the Flatpak, Code mode's approved commands, git and tool servers run on your computer as in the other Linux downloads, and Flathub keeps the app up to date.

## Quo Desktop 1.7.2

2026-11-13

### Added

- **Claude Agent** — use Claude in Quo with your own Claude Code sign-in, on your own Claude plan (or API key). Install Claude Code, run `claude auth login`, then open Models & storage → Your keys → Claude Agent. Your messages go from your computer to Anthropic, not through Quo, and Quo never sees your sign-in. It works in chat and in Code mode, where every change still needs your OK in Quo. The chat bar shows how much of your plan's limits is used.

### Improved

- **llama.cpp 1.0** — Quo runs the engine's first 1.0 release. Replies came faster in our tests on the graphics card, its server has security fixes, and Quo can run 3 more kinds of model from Hugging Face.
- **More offline models in Quo Web** — SmolLM3 3B, Ministral 3B and Phi-4 Mini join Qwen3.5, Llama 3.2 and Gemma 4 in the browser, with a newer browser engine.
- **A link can open Quo Web on one model** — each model's page on the website has "Try it in your browser".
- **Images made on your computer** use the newest stable-diffusion.cpp.

### Fixed

- **The first picture on a computer** — it sometimes said "Stopped." although the picture had been made. It shows now.
- **Security** — the app is built on Electron 44.11, with Chromium's latest fixes.

## Quo Desktop 1.7.1

2026-11-08

### Improved

- **A newer engine** — llama.cpp's first numbered stable release (v0.9.0). Replies came faster in our tests on the graphics card, Gemma 4 E2B reads long messages faster, and Quo can run 8 more kinds of model from Hugging Face, among them Mistral Large 4, LFM3 and DeepSeek 4.1.
- **A picture to make** — a new chat always suggests one picture among its ideas. Click it to make the picture: in an offline chat it's made on this computer once an image model is downloaded.
- **Images made on your computer** use the newest stable-diffusion.cpp.

### Fixed

- **Stable Diffusion 2 files** — adding one as your own image model now says plainly that Quo can't run it, instead of treating it as Stable Diffusion 1.5.
- **Security** — the app is built on Electron 44.10, with Chromium's latest fixes.

## Quo Desktop 1.7.0

2026-11-03

### Added

- **Images made on your computer** — download an image model in Models & storage (Z-Image Turbo, or FLUX.2 klein, which can also change a picture) and offline chats make pictures on this computer: nothing is sent, not even the description. Ask for a change right after a picture ("remove the apple") and Quo makes it. You can also add an image model file of your own: SDXL, Stable Diffusion 1.5, or a Z-Image or FLUX.2 klein fine-tune.
- **Images** — every picture you've made, across chats, in the sidebar. Click one to see it full size, zoom in and move around.
- **Tool servers (MCP)** — give models more tools, such as your calendar, GitHub or a database. Add servers to Quo's tool servers file (the same form other apps use) in Models & storage → Code; turning one on shows exactly what it runs, and Quo asks before each of its tools is used.
- **Documents in a folder** — Quo reads PDF, Word, PowerPoint, Excel and OpenDocument files in a folder you open, so you can ask about a folder of documents. They are read in a sealed-off part of the app.
- **A local server for other apps** — let editors, scripts and tools on this computer use Quo's offline model through the OpenAI-style API. Off until you turn it on in Models & storage.
- **Fewer questions in Code mode, if you choose** — for one session, let Quo ask only about risky steps, or about nothing but pushes.

### Improved

- **Code mode finds things out** — it checks the project and the computer with its tools instead of saying it can't, and with the free model it takes up to 20 steps a reply instead of 8.
- **Pictures in offline chats** — they're made on this computer once an image model is downloaded; otherwise Quo asks before making one in the cloud. Each picture offers the other place to make it.

### Fixed

- **The next message after a picture** — the offline model loads again and answers. The same goes after the faster NVIDIA engine is installed, or after an unused model was let go.
- **Quo's approval window** — released builds showed the system's plain dialog for every approval instead of Quo's own window. It's back.
- **The Plan button** no longer runs over the note beside it.
- **Linux one-line install** — the menu entry matches the app, and quo:// links open in it.

## Quo Desktop 1.6.0

2026-11-03

### Added

- **A new look** — Quo Web and the desktop app have a calmer design with solid surfaces and Atkinson Hyperlegible type, made to be easy to read. Choose Light, Dark or Black, and Quo follows your system's high-contrast setting and e-ink screens. Every reply shows where it ran: on your device or in the cloud.
- **Edit a message, or go back** — change one of your earlier messages and the chat goes on from there, or go back to an earlier reply (with a few seconds to undo). Quo Sync keeps the change on your other devices.
- **Make images** — ask a cloud model for a picture, or type `/image` with any model. A few are free every day; after that they use credits, and each image shows what it cost. Images stay on your device.
- **Files and photos for every model** — documents and photos now go with your message to cloud models and to models you use with your own key too. With an offline model they still never leave your device.
- **Quo Pro, credit packs and Quo Sync** — on sale in Quo Web and the desktop app, under Plan & credits. New accounts get 25 free credits to try.
- **Invite friends** — a friend who signs up with your link gets 25 extra credits, and you get 50 when they first buy.
- **Open a model from Hugging Face in Quo** — links that start with `quo://models/huggingface/` open that model in Models & storage, ready to download.

### Changed

- **Quo's new address** — Quo Web is at app.quo.computer and the website at quo.computer. The desktop app now uses them; the old address keeps working for a while.
- **Updates on a Mac** — the Mac app can't install updates by itself yet (it isn't signed by Apple), so instead of downloading them it now tells you once when a new version is out, with a button to download it.

## Quo Desktop 1.5.0

2026-10-21

### Added

- **Any model from Hugging Face** — the desktop app can search Hugging Face and run almost any GGUF model (about 160 kinds: Llama, Qwen, Gemma, Mistral, DeepSeek, GLM, Phi, Granite and more). It says before downloading if a model won't work, and suggests a size that fits your computer.
- **A faster engine for NVIDIA graphics cards** — Models & storage offers llama.cpp's CUDA engine where it helps: long messages are read about 40% faster and replies written about 10% faster. It's downloaded only if you ask, from llama.cpp's own releases, and checked before use; if it ever fails to start, Quo goes back to the engine it came with.
- **Linux on ARM** — Quo now has ARM builds for Linux.
- **Qwen3.8 27B** replaces Qwen3.5 27B in the desktop app: the newer model, with the same speed-up for writing several words at once. If you have the old one, Models & storage offers to remove it.
- **Gemma 4 models** — Gemma 4 E2B in the browser (Chrome, Edge and Firefox; best with a graphics card), and Gemma 4 12B and 26B A4B in the desktop app. Google's models write well in 140+ languages, read images in the desktop app, and can think when you turn it on.
- **Dark mode and themes** — follows your system, or choose Light or Dark in Settings → Appearance. Dark is true black by default (clean on OLED screens), or Midnight, the indigo night with frosted glass. The accent is Indigo or Mono (greys, no glow). In the desktop app the window and the approval window follow the same choice.

### Fixed

- **No engine from a CDN** — in Safari and older browsers, the offline model's engine came from a public CDN (jsDelivr). Quo now ships that version itself and loads it only where it's needed.

### Improved

- **Faster writing in the desktop app** — Qwen and Gemma models draft several words at a time and check each one, so replies are the same, only quicker: rewriting a file with a small change went from about 100 to 570 words a second in our test. Gemma 4 models come with a small drafter file for this.
- **Longer memory on smaller computers** — when memory is short, the desktop app stores the model's working memory in 8 bits, which fits about twice as much conversation for about 3% of speed.
- **Much faster follow-ups with offline models** — the model now reuses what it already read of the chat instead of reading it all again: the prompt no longer changes every minute (it has the date, not the time), and long chats and Code sessions drop old parts in steps. In a test in the browser, a follow-up in a 2,300-token chat took 2 seconds instead of 114.
- **Clearer replies** — every model is asked to write plainly: the answer first, short sentences, no filler, and the same style in the code and text it writes.
- **Code colours** — code in replies and in the desktop file panel is coloured by language (about 50, with the grammars VS Code uses), in calm colours that follow your theme and accent. Code blocks are light in Light mode, like GitHub.
- **Maths** — formulas are drawn properly, inline and on their own line, however the model writes them; prices like $5 stay as text.
- **Easier tables and text** — numbers line up and right-align, headings and paragraphs wrap without a lone last word.
- **Small details** — the background glow fades out through a fine dither (Light and Midnight), changing the look dissolves the new one in, terminal output matches the dark style, and text selection, the text cursor and scrollbars take the accent.
- **Easier to read** — small grey text and green labels pass contrast checks in both themes; sheets stay readable where the browser can't blur.

## Quo Desktop 1.4.0

2026-10-20

### Added

- **Push and pull requests** — Code mode can push the branch you're on and give you a link to open a pull request on GitHub. You approve every push; it never force-pushes. Turn it off in Models & storage → Code.
- **Searches and sources** — each search shows as a step while it runs, and the pages a reply used appear as sources under it.
- **The model decides when to search** — no Web switch. Quo's cloud models, the free one included, search through OpenRouter when a question needs it (3 searches a day on the free model). Settings → Web says whether models may search at all.
- **Code mode starts itself** — the model asks for a project folder when a request needs one (you approve it), and can run a dev server in the background, hand a broad question to a read-only helper, keep a checklist, and summarise long sessions.
- **Thinking levels** — Off, Quick, Auto or Deep, showing only the levels each model has. Auto leaves it to the model.
- **Approvals in Quo's own window**, a file panel with clickable file links in replies, and opening what Quo built in your browser.
- **Memory meter and summaries** — see how full the model's memory is and summarise earlier messages to keep going. Type `/` for commands and `@` to point at a project file.
- **Connection awareness** — an Offline pill, and a choice to move to your offline model when a cloud model can't be reached.

### Improved

- **Faster offline Qwen3.5** in the desktop app (editions with a prediction head: about twice as fast on code edits). Models that don't fit memory start with a smaller window instead of failing, and an idle model unloads after 30 minutes.
- **Model settings follow each maker's advice** (sampling, window, reply length). Qwen3.5 0.8B and 2B left the desktop app as too small; their files can be deleted in Models & storage.
- **Commits** match the project's message style, a failing git hook comes back for the model to fix, signed commits work, and commands that throw work away carry a warning.
- **Quo's co-author line** names the `quo-code` account, so GitHub shows "quo-code" with Quo's picture instead of "quo-ai[bot]".

### Fixed

- macOS: Code mode refuses system folders reached through links (`/etc` is `/private/etc`).
- Linux: the taskbar shows Quo's icon instead of a generic one.

## Quo Desktop 1.3.0

2026-10-18

The first releases of Quo Web and the desktop app.

### Added

- **Quo Web** — offline models in the browser (WebGPU in Chrome and Edge), saved chats, thinking, resumable downloads, installable as an app.
- **Quo for desktop** — macOS, Windows and Linux. Models run in llama.cpp on the graphics card: hundreds of words a second, bigger models (up to Qwen3.5 27B), photos, and models you already have in LM Studio or Ollama.
- **Code mode** — a coding agent for a project folder: it reads, edits, runs tests and commits, and you approve every change, command and commit. Works with cloud models, your own key or an offline model.
- **Your own API keys** — OpenRouter, Anthropic, OpenAI, Google, xAI, DeepSeek, Mistral, Groq, or your own server (Ollama, LM Studio). Messages go straight to the provider.
- **Web search** in Code mode and with your own keys or offline models: Brave, Tavily, Exa, SearXNG or DuckDuckGo.
- **Cloud models** — a free model, and frontier models (Claude, GPT, Gemini and more) that unlock with credits.
- **Photos, documents, voice and read aloud**, all processed on your computer.
- **Memories** — things Quo should know about you, read by offline models only.
- **Quo Sync** — end-to-end encrypted sync of chats and memories across web, desktop and Android, with sign out of all devices and account deletion.
- **Open source** — Apache 2.0, with a contributing guide, code of conduct and security policy.

## Quo Phone 1.5.0

2026-10-04

### Added

- **Gemma 4** — new model with image understanding
- **Memories** — Quo remembers facts you ask it to, like your name
- **Light and dark mode** — refreshed look

### Improved

- **Answers** — smarter, more accurate and more on topic
- **Speed** — faster replies; thinking mode no longer takes so long
- **Smaller download** — the starter model installs in the background (Play Asset Delivery fast-follow)

### Fixed

- A crash when using thinking mode, plus many stability fixes

## Quo Phone 1.4.0

2026-07-07

### Added

- **Bundled starter model (instant start)** — Qwen3.5 0.8B ships with the app via Play Asset Delivery and is materialized on first launch, eliminating the first-run download wall. Builds without the pack fall back to the download flow automatically
- **Rolling context compression** — Older messages fold into an on-device LLM-written summary once history approaches the context limit, so long conversations keep their early content instead of silently forgetting it
- **Enhanced Recall (premium)** — Optional 84MB embedding model indexes conversations on-device; when a question relates to summarized-away messages, the most relevant originals are retrieved verbatim into the prompt
- **Read Aloud / offline voice output (premium)** — Optional ~535MB OuteTTS + WavTokenizer voice reads any answer aloud, fully offline, from the message long-press menu
- **Voice input trial** — Free users get 3 metered voice transcriptions before the paywall instead of a hard feature wall
- **New models** — Gemma 3 4B (vision), Gemma 3 1B, Phi-4 Mini (3.8B reasoning), Llama 3.2 3B
- **Speed Boost (experimental)** — Draft-model speculative decoding: the 0.8B starter drafts for Qwen 2B/4B when enabled in Settings → Intelligence
- **Storage management** — Download/delete controls for the optional voice and recall models in Settings
- **Suggested questions** — Empty state now shows 4 random questions from a 1,100+ knowledge bank instead of workflow template buttons

### Fixed

- **Responses cutting off mid-sentence** — Generation now auto-continues (up to 3 extra passes) when the token cap is hit, so detailed multi-step answers run to completion
- **Free vision contradiction** — Users on non-vision models are pointed to the free Ministral vision model instead of being shown a paywall for a capability the free tier includes
- **Conversation storage scalability** — Conversations now store one-per-key with an index (plus one-time migration), avoiding Android CursorWindow limits that could make large histories unreadable
- **Partial answers no longer discarded** — If generation errors after streaming began, the already-streamed content is kept instead of thrown away

### Improved

- **Smooth streaming with live formatting** — Replies render through the full markdown + LaTeX pipeline while streaming, with typewriter pacing and automatic repair of in-progress markdown (bold/code/fences/math no longer flash as raw markers)
- **Background memory usage** — Optional TTS and recall AI contexts are released when the app goes to background and reload lazily
- **Dependencies** — llama.rn 0.12.5, whisper.rn 0.5.5, lucide 1.x, expo-audio replaces deprecated expo-av, IAP 14.7.20; removed 15 unused dependencies
- **Engineering** — Jest test suite introduced (95+ unit tests), all model download URLs verified, deduplicated generation pipeline shared between send and resend

## Quo Phone 1.3.2

2026-07-06

### Added

- New and refined model options, including premium models
- Voice input auto-detects the language with multilingual models

### Improved

- Vision model downloads and model management

### Fixed

- Layout issues, bugs and performance problems

## Quo Phone 1.3.0

2026-03-30

### Fixed

- **Native Crash (SIGSEGV): endCompletion() race condition** — Added `isCompleting` mutex to prevent `stopCompletion()` from being called when no completion is active, fixing use-after-free crashes in `librnllama` on dotprod and v8 devices
- **Native Crash (SIGSEGV): JSI binding lambda** — `unloadModel()` now waits for any in-flight completion to finish before releasing the native context, preventing the JSI lambda from accessing freed memory
- **ANR: Model loading blocks UI thread** — Deferred `initLlama()` to `InteractionManager.runAfterInteractions` with a 100ms yield so the heavy native memory-mapping no longer competes with input dispatching during app startup
- **ANR: Download completion blocks main thread** — Moved `moveAsync()` file I/O in the download `.done()` callback off the native main thread via `setTimeout(0)`, fixing "RNBackgroundDownloaderModuleImpl.onSuccessfulDownload — Input dispatching timed out"
- **ANR: Streaming bridge contention** — Increased token streaming throttle from 50ms to 100ms to halve the number of React Native bridge crossings and reduce setState pressure on the UI thread
- **ANR: Mali GPU shader compilation** — The `InteractionManager` deferral also prevents `glLinkProgram` from contending with input dispatching on Mali GPU devices during model init
- **Math/LaTeX rendering overhaul** — Completely rewrote math rendering to convert LaTeX to Unicode inline within text, fixing broken paragraph flow. Supports Greek letters, super/subscripts (Unicode), fractions, roots, operators, relations, set theory, calculus, logic, arrows, accents, delimiters, trig functions, and environments. Display math renders as code blocks; inline math as code spans

### Added

- **File attachments** — Attach text files, PDFs, code, CSV, JSON, XML, and more to messages. The app extracts text content and sends it to the model so you can ask questions about documents, analyse finances, review code, etc. Supported via the new 📎 button in the input bar

### Improved

- **Chat scroll during streaming** — Scrolling up to read earlier content no longer fights auto-scroll. A floating ↓ button appears to jump back to the latest output. Auto-scroll resumes when you scroll back to the bottom or when generation finishes
- **Model tags updated** — Qwen3.5 models now carry the "Recommended" badge; legacy Qwen3 models are marked "Outdated" with descriptions pointing to their newer replacements

---

## Quo Phone 1.2.9

2026-03-04

### Added

- **Background Generation**: Model responses now continue generating when the app goes to background, with a persistent notification so Android keeps the process alive
- **Generation Notifications**: Get notified when your AI response finishes while the app is in background, with a preview of the response
- **Expanded Question Database**: Added 585+ diverse, timeless knowledge questions across 30 categories (science, history, philosophy, technology, cultures, etc.) for better conversation starters
- **Copy Responses**: Users can now copy model responses to clipboard (already implemented)

### Improved

- **Model Knowledge Confidence**: Updated system prompts to answer factual questions confidently instead of hedging or deflecting on common knowledge
- **Android Compatibility**: Fixed deprecated API warnings for Android 15+ by removing explicit statusBarColor setting
- **Large Screen Support**: Enabled all orientations and removed portrait lock to better support tablets and foldable devices
- **Model Management**: Improved custom model deletion to properly unload and remove files without affecting other models
- **Prompt Quality**: Removed weak/trivial questions and upgraded all prompts to be more specific and engaging

### Fixed

- **Background Generation Bug**: Previously, tapping home button during generation would stop the response and discard progress. Now generation continues in background
- **Model Deletion Bug**: Fixed issue where deleting a model could unload unrelated active models
- **System Prompt Issues**: Fixed model tendency to deflect on basic science questions by clarifying when to use "I don't know"
- **Notification Cleanup**: Fixed edge cases where ongoing generation notifications could persist after completion

### Technical

- Added persistent notification channel "Generation In Progress" for Android
- Added proper notification dismissal across all generation lifecycle events (stop, error, completion, return to app)
- Enhanced AppState handling to track background/foreground transitions correctly
- Improved error handling for model context invalidation scenarios

---

## Quo Phone 1.2.8

- Initial release with core AI chat functionality
- On-device model inference
- Vision/image analysis capabilities
- Memory system for user preferences
- Multi-language support

---
Every release of Quo for desktop, web and phone, with what changed.
This page: https://quo.computer/changelog/
