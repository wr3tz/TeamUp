**English**  ·  [Українська](README.uk.md)  ·  [Русский](README.ru.md)  ·  [**Open TeamUp ↗**](https://t.me/Teammup_bot)

[![TeamUp](assets/welcome.jpg)](https://t.me/Teammup_bot)

# TeamUp

Plan a meetup in Telegram. Friends vote on times, then confirm attendance. Share an invitation link or add the bot to a group.

`TypeScript` · `Cloudflare Workers` · `D1` · [MIT](LICENSE)

## Three-on-three on Saturday

A court costs **₴1,200** and there are six spots. You suggest three times in Kyiv and share the poll in a chat.

![Fri 19:00 — 4 · Sat 18:00 — 7 · Sun 12:00 — 5](assets/poll-en.svg)

Saturday at 18:00 wins. Seven people can make it. If six confirm, each owes **₴200**. A seventh confirmation goes on the waitlist and takes the next free spot.

## Try it with friends

1. Send `/new` and type your own title. Pick a date or suggest 2–8 times. Set a voting deadline if you need an answer early.
2. Share the invite link or organise the meetup in a group with `/team`. Friends can select multiple times. The earliest future option wins a tie.
3. Check `/events` for the result, RSVPs and cost per person. Turn on `/notify` for reminders. Use `/language` to switch languages.

## Run locally

Use Node.js 22.19 or later. The test suite runs against a temporary D1 database with a fake Telegram client. It needs no account or bot token.

```sh
git clone https://github.com/wr3tz/TeamUp.git
cd TeamUp
npm ci
npm run check
```

To try a bot of your own, create one with `/newbot` in [@BotFather](https://t.me/BotFather). Use a separate bot with no webhook. The setup prompt hides the token and saves it in `.dev.vars`.

```sh
npm run setup
npm run bot
```

Open your bot in Telegram and send `/start`. Stop polling with Ctrl+C.

[Deployment · Cloudflare Workers](docs/deployment.md) · [Privacy](docs/privacy.md)

## Code map

- [src/index.ts](src/index.ts) — Telegram updates and scheduled work
- [src/bot.ts](src/bot.ts) — Conversation flow
- [src/store.ts](src/store.ts) · [src/jobs.ts](src/jobs.ts) — Polls, RSVPs and delivery queue
- [src/i18n](src/i18n) — Message translations

## Tests

`npm run test:load` simulates 50 guests and 200 updates, including 50 retries. With ten spots, the expected result is ten confirmed players and 40 on the waitlist.
