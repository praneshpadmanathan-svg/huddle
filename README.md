> **Prototype — unverified.** This snapshot has not been validated on Windows or with real AI providers. Improvements are in progress.

# Huddle

Give one task to all your AIs. They split it up, work at the same time, tell each other what matters, and hand you one finished result.

![The Huddle dashboard, with a box for each AI showing its usage](docs/dashboard.png)

Connect as many AIs as you like. Huddle runs on your computer and uses the apps and logins you already have, so there are no extra API keys to set up.

## Use your own plans

Huddle runs in a terminal and you use it in your browser. It works with the plans you already have, with no API keys.

**Windows:** download [Start-Huddle.cmd](https://huddle-zeta-nine.vercel.app/Start-Huddle.cmd) and open it. It installs Node.js and Git if they are missing.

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

## Or use the website

[huddle-zeta-nine.vercel.app](https://huddle-zeta-nine.vercel.app) needs nothing installed, but it can't use your plans. It takes pay-as-you-go credit or OpenRouter's free models. Sign in with [OpenRouter](https://openrouter.ai) for all of them, or add your own keys. It can't run commands or test the code it writes.

Keys are saved only in your browser. Claude, Gemini and OpenRouter are called straight from the page. ChatGPT and Grok keys pass through `api/relay.js` on the site's server, which doesn't store or log them. To host your own copy, import this repo in Vercel.

## How many AIs work on it

- **Auto:** one AI looks at the task and decides. Small jobs get one helper. Bigger ones get more, and more can be added after it checks the work. You set the most it may use.
- **Just one:** the AI you pick does the whole thing.
- **My team:** you choose the AIs, the model for each, and how many of each. Everyone gets a part.

If one AI hits its usage limit, another takes over its part.

## Usage

Each AI has its own box showing its tokens. Click the bottom of a box to see this task, today and the last 7 days, and to change its model. This counts work done through Huddle, not your other chats.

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
- Copies stay in `~/.huddle/runs`. Delete them whenever you like.
- Your task and project files go to the AI companies you connect, just as when you use their apps directly.

## In the terminal

```
huddle run "add a dark mode" --mode team --ai claude:opus:2,codex
huddle check
huddle usage
huddle --help
```

## How it works

1. A lead AI reads the project and splits the task.
2. Each helper gets its own copy and starts. A shared board passes notes between them while they work.
3. As each one finishes, its work is combined with the rest. If two changed the same lines, an AI sorts it out.
4. The lead checks the result, and adds helpers if something is missing.

The code has no dependencies. Each AI is one entry in `src/providers.js`, and what they are told is in `src/prompts.js`. Run the tests with `npm test`.

The browser version is in `web/` and `api/`, and shares its interface with the computer version in `public/`. `node web/build.js` puts it together in `dist/`. The about page is in `site/`.

The interface uses ideas from [Promptium](https://github.com/praneshpadmanathan-svg/promptium-claude-skill). The font is Onest (SIL Open Font License). Logo files come from [Lobe Icons](https://github.com/lobehub/lobe-icons). The logos are trademarks of their owners. Huddle is not made by or linked to any of the AI companies. MIT license.
