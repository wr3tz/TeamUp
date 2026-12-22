**English**  ·  [Українська](README.uk.md)  ·  [Русский](README.ru.md)  ·  [**Open TeamUp ↗**](https://t.me/Teammup_bot)

[![TeamUp](assets/welcome.jpg)](https://t.me/Teammup_bot)

# TeamUp · Plan a meetup in Telegram

I built TeamUp because arranging a game with friends meant calling everyone twice. Now I send one link. Friends mark every time they can make it, then confirm once the group has a date.

[**Open TeamUp →**](https://t.me/Teammup_bot)　 · 　`TypeScript` `Cloudflare Workers` `D1` `Telegram Bot API`

## A game of three-on-three

A court costs **₴1,200** and there are six spots. You suggest three times in Kyiv and share the poll in a chat.

![Fri 19:00 — 4 · Sat 18:00 — 7 · Sun 12:00 — 5](assets/poll-en.svg)

Saturday at 18:00 wins. Seven people can make it. If six confirm, each owes **₴200**. A seventh confirmation goes on the waitlist and takes the next free spot.

## Try it with friends

1. Send `/new` and type your own title. Pick a date or suggest 2–8 times. Set a voting deadline if you need an answer early.
2. Share the invite link or organise the meetup in a group with `/team`. Friends can select multiple times. The earliest future option wins a tie.
3. Check `/events` for the result, RSVPs and cost per person. Turn on `/notify` for reminders. Use `/language` to switch languages.

## Under the hood

- **Telegram webhooks** deliver updates to a TypeScript Worker. A scheduled job closes polls and processes reminders every minute.
- **Cloudflare D1** stores votes separately from RSVPs. Duplicate updates are ignored. A schedule change invalidates pending reminders for the old date.
- **Time and money** use UTC and integer kopiykas. The bot displays local time and calculates each share down to the last kopiyka. It never takes payments.

## What I tested

In an isolated D1 run, 50 simulated guests produced 200 updates including 50 retries. Ten places went to confirmed players, 40 to the waitlist. This exercise used a simulated Telegram transport.

---

[**Try the bot ↗**](https://t.me/Teammup_bot)  ·  [@wr3tz](https://github.com/wr3tz)

Public project overview · Source repository is private
