> **Prototype — unverified.** This snapshot has not been validated on Windows or with real AI providers. Improvements are in progress.

# Huddle

Give one task to all your AIs. They split it up, work at the same time, tell each other what matters, and hand you one finished result.

![The Huddle dashboard, with a box for each AI showing its usage](docs/dashboard.png)

Connect as many AIs as you like. Huddle runs on your computer and uses the apps and logins you already have, so there are no extra API keys to set up.

## Use it in your browser

Open the website and press **Connect an AI**. You can sign in once with [OpenRouter](https://openrouter.ai), which covers Claude, ChatGPT, Gemini, Grok, DeepSeek and more, or add your own key for each. When it finishes, open the result on the page or download it.

The browser version uses pay-as-you-go credit, or OpenRouter's free models. It can't use your monthly ChatGPT or Claude plan. The computer version below can. It also can't run commands or test the code it writes.

Keys are saved only in your browser. Claude, Gemini and OpenRouter are called straight from the page. ChatGPT and Grok keys pass through `api/relay.js` on the site's server, which doesn't store or log them.

To host your own copy, import this repo in Vercel. There is nothing to set up.

## Use it on your computer

You need [Node.js](https://nodejs.org) 20 or newer and [Git](https://git-scm.com).

```
npx github:praneshpadmanathan-svg/huddle demo
```

The demo uses pretend AIs, so it's free and needs no login. To use it for real, open a terminal in your project folder and run:

```
npx github:praneshpadmanathan-svg/huddle
```

If you downloaded the ZIP instead, unzip it and run `node bin/huddle.js` in that folder.

## Connect your AIs

| AI | Install | Sign in |
|---|---|---|
| Claude | `npm install -g @anthropic-ai/claude-code` | `claude` |
| ChatGPT (Codex) | `npm install -g @openai/codex` | `codex login` |
| Gemini | `npm install -g @google/gemini-cli` | `gemini` |
| Grok | `npm install -g @xai-official/grok` | `grok login` |
| OpenCode, for DeepSeek, Kimi, Qwen, Copilot, OpenRouter, local models and more | `npm install -g opencode-ai` | `opencode auth login` |

Any other AI that runs in a terminal can be added in the dashboard, or like this:

```
huddle add Aider "aider --yes --message-file {prompt_file}"
```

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
