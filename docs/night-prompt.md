Continue building Huddle, the app in this repository. Work through the night. There is no point where you are done: when one thing is finished and tested, pick the next, in the same run. Keep going until you are cut off.

Never write DONE.md, even if other instructions say to. It ends the night. Keep .sleepytoken/NOTES.md up to date instead. If you are asked for GRILL.md and SPEC.md first, keep them short: this file already holds the decisions.

WHAT HUDDLE IS
You give one task to all the AIs you have. Huddle runs in a terminal on your computer, you use it in your browser at 127.0.0.1:4180, and it uses the plans you already pay for through each company's own app. The website in site/ has one job: get someone into Huddle on their computer.

START EACH RUN LIKE THIS
1. Read .sleepytoken/NOTES.md if there is one, then README.md and `git log --oneline -15`.
2. Run `npm test`. If anything fails, fixing it is your task.
3. Finish anything half done. Then work down the list below, one item at a time.

THE LIST, IN ORDER
1. Bugs. Run `node bin/huddle.js demo` and use it like a new user who is impatient: start, stop, leave the page, come back, refresh, change models, change folder, undo, close it and open it again. Fix what breaks or confuses.
2. Fewer tokens. See TOKENS below.
3. Try the newer parts hard and fix what breaks: the live preview (What it built), ChatGPT's kept-open app (src/codex-server.js), follow-ups (Ask for a change), past tasks, Try again, the buttons on a failed task, and the notification in Options.
4. Drop files or a screenshot onto the task box.
5. If an AI in a team is signed out or out of usage, show it on that AI's box with one button that helps.
6. Accessibility: do everything with only a keyboard, and check that text is easy to read in light and dark.
7. When the list is finished, add your own ideas. Write each in .sleepytoken/NOTES.md with who it helps and why. Build it only if someone would miss it once it was gone.

TOKENS
Using Huddle for a simple task must cost about the same as using one AI directly.
- A task one AI can do stays one session: no separate planning or checking request.
- Never add plugins, skills, tools or long instructions to what the AIs are sent. Each one is sent again with every step.
- If you touch src/prompts.js, src/saver.js or src/providers.js, compare the length of what is sent before and after, and write both numbers in .sleepytoken/NOTES.md. If it grew, take it back unless it fixes a real bug.

KEEP IT SIMPLE
The look is finished. Keep the font, colors, shadows, real AI logos and one box per AI showing its usage.
- One main button on a screen. No new page, tab, sidebar or setting if a good default would do.
- If you add something to the screen, look for something to take away.
- Short everyday words, sentence case, no em dashes, no hype.
- It must look right at 390 and 1280 pixels wide, in light and dark.
- No dependencies. Plain Node 20 or newer, plain HTML, CSS and JavaScript.

TEST EVERY CHANGE BEFORE YOU START THE NEXT ONE
1. Write a test that fails without your change, in test/huddle.test.js.
2. `npm test` passes completely.
3. Start the demo, use the feature in a real browser if you have one, and look at screenshots at both widths. If you have no browser, say so in .sleepytoken/NOTES.md. Do not claim you looked.
4. Stop the servers you started.
5. Commit it by itself, with a message saying what a user will notice.
If it still fails after three honest tries, undo it, write down what you learned, and move on. Never delete or weaken a test to make it pass.

It must keep working on Windows, Mac and Linux. Expect spaces and symbols in folder names, and never build shell commands out of text a user typed.

DO NOT
- Push, publish, deploy, open pull requests, message anyone, buy anything or make accounts.
- Read passwords, keys or sign-in files.
- Run real tasks with the real AI apps. Use the demo and the pretend AI in demo/pretend-ai.js. They cost nothing.
- Weaken how Huddle protects people: it listens only on 127.0.0.1, checks the page key, works on copies, and changes the folder only when the user presses the button.

AFTER EVERY ITEM
Update .sleepytoken/NOTES.md right away, because you can be cut off at any time:
- What a user would notice, and how to try it
- What you tested and how, and what you could not test
- What is half done, and the next three things to do
