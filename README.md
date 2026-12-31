> **Prototype — unverified.** This snapshot has not been validated on Windows or with real AI providers. Improvements are in progress.

# Huddle

Give one task to all your AIs. One gets started, brings in the others when the job is big enough, and you get one finished result.

![The Huddle dashboard, with a box for each AI showing its usage](docs/dashboard.png)

Connect as many AIs as you like. Huddle runs on your computer and uses the apps and logins you already have, so there are no extra API keys to set up.

## Use your own plans

Huddle runs in a terminal and you use it in your browser. It works with the plans you already have, with no API keys.

**Windows:** get the file from [huddle-zeta-nine.vercel.app](https://huddle-zeta-nine.vercel.app) and open it. It installs Node.js and Git if they are missing. You do this once. After that, use the Huddle icon on your desktop, or **Open Huddle** on the website.

If something goes wrong, `~/.huddle/huddle.log` says what happened. It never includes your tasks or keys.

Huddle updates itself. When a new version is ready, an **Update** button appears at the top.

**Any computer** with [Node.js](https://nodejs.org) 20 or newer and [Git](https://git-scm.com): open a terminal in your project folder and run

```
npx --yes github:praneshpadmanathan-svg/huddle
```

Your browser opens. Press **Connect an AI**, then **Set up** next to each one. Huddle installs that company's own app and opens its sign-in page.

| AI | App it uses | Plan |
|---|---|---|
| Claude | Claude Code | A paid Claude plan |
| ChatGPT | Codex | Any ChatGPT plan |
| Gemini | Antigravity CLI | A Google account, free or paid |
| Grok | Grok Build | A Grok or X plan. Free has a small limit |
| OpenCode, for DeepSeek, Kimi, Qwen, Copilot, local models and more | OpenCode | Your own keys or logins |

Any other AI that runs in a terminal can be added in the same window, or like this:

```
huddle add Aider "aider --yes --message-file {prompt_file}"
```

To see it work first, add `demo` to the end of the command. The demo uses pretend AIs and needs no login.

When it builds a page, you can use it right there under **What it built**, or open it full size. Pictures show up there too. When a task is finished, type into **Ask for a change** to keep building on it. You don't have to put it in your folder first. The clock button opens your past tasks, where you can still use or undo a result.

Leaving is fine. Your task, models and last result are still there when you come back, even after closing Huddle. While its window is open, work keeps going with the page closed.

## Tokens

Every step an AI takes sends its whole setup again: tools, plugins, skills and instructions. That is where most tokens go, so Huddle starts each AI with only what the job needs, and with short rules for careful work. This token saver is built in and set up for every AI automatically. It never changes the AI's own settings.

In Auto, a task that one AI can do is one ordinary session with that AI. Nothing plans or checks on top of it. My team adds one planning step. A last check of everything is off unless you turn on **Double-check the result** in Options.

ChatGPT's app takes several seconds to open, so Huddle opens it once and keeps it ready. That uses no tokens.

Turn the token saver off in Options, or with `--no-saver`, to use your own plugins and settings instead.

## How many AIs work on it

- **Auto:** one AI starts on the task. If it is really several big jobs, it hands out parts instead. You set the most helpers it may use.
- **Just one:** the AI you pick does the whole thing.
- **My team:** you choose the AIs, the model for each, and how many of each. Everyone gets a part.

If one AI hits its usage limit, another takes over its part.

## Usage

Each AI has its own box showing its new tokens and a menu for its model. Text it re-reads from its cache costs far less and is left out of that number. This counts work done through Huddle, not your other chats.

| | Tokens | Cost at API prices | How much of your plan is used |
|---|---|---|---|
| Claude | Yes | Yes | When Claude Code reports it |
| ChatGPT | Yes | No | Yes |
| Gemini | Yes | No | No |
| Grok | Yes | Sometimes | No |
| OpenCode | Yes | Yes | No |
| Ones you add | No | No | No |

Several AIs use several times the tokens. A helper that is stopped partway may not report what it used.

## What happens to your files

- Helpers work on copies. Your folder changes only when you press **Put it in my folder**, and you can undo it.
- If you edit a file while they work, Huddle won't overwrite it.
- Files your `.gitignore` skips are not copied. Neither are `node_modules`, `.env` files, `.pem` or `.key` files.
- By default the AIs edit files. Codex can also run commands inside its own sandbox. Letting the others run commands is a separate choice, because they then do it without asking you.
- Copies stay in `~/.huddle/runs`. Huddle keeps the last 30 tasks and removes older ones. You can delete them sooner.
- Your task and project files go to the AI companies you connect, just as when you use their apps directly.

## In the terminal

```
huddle run "add a dark mode" --mode team --ai claude:opus:2,codex
huddle check
huddle usage
huddle --help
```

## How it works

1. In Auto, one AI does the task, or replies with a split if it is too big for one. In My team, an AI splits it between the ones you chose.
2. Each helper gets its own copy and starts. A shared board passes notes between them while they work.
3. As each one finishes, its work is combined with the rest. If two changed the same lines, an AI sorts it out.
4. If you turned on Double-check the result, one of them looks over everything at the end and adds a helper if something is missing.

The code has no dependencies. Each AI is one entry in `src/providers.js`, and what they are told is in `src/prompts.js`. Run the tests with `npm test`.

The website is in `site/`, and `node web/build.js` puts it together in `dist/`. Huddle keeps a copy of itself in `~/.huddle/app`, puts an icon on your desktop (Windows and Mac), and on Windows adds a `huddle://` link so the website can open it. `huddle unlink` removes them.

The interface uses ideas from [Promptium](https://github.com/praneshpadmanathan-svg/promptium-claude-skill). The font is Onest (SIL Open Font License). Logo files come from [Lobe Icons](https://github.com/lobehub/lobe-icons). The logos are trademarks of their owners. Huddle is not made by or linked to any of the AI companies. MIT license.
