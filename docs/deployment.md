# Run TeamUp on Cloudflare

The Worker receives Telegram updates at `/telegram`. A scheduled handler closes polls and sends reminders once a minute. D1 stores the meeting, votes, RSVPs and pending notifications.

## Set up a separate bot

1. Install Node.js 22.19 or newer, then run `npm ci` and `npm run check` from the project root.
2. Create a bot with `/newbot` in [@BotFather](https://t.me/BotFather). Enable group membership if you want to use `/team`. Leave group privacy mode enabled.
3. Run `npm run setup`. Paste the token at the hidden prompt. The script checks the bot username and writes a new webhook secret to `.dev.vars`. Keep this file restricted to the three variables the script generates.
4. For a local test, run `npm run bot`, send `/start` to your bot and create an event with `/new`. Stop polling with Ctrl+C before deployment. Local test data stays on your computer.

## Deploy

Choose a Cloudflare account with Workers and D1 enabled. Confirm the account email, select a workers.dev subdomain and check the [Workers](https://developers.cloudflare.com/workers/platform/limits/) and [D1](https://developers.cloudflare.com/d1/platform/limits/) quotas.

```sh
npx wrangler login
npm run deploy
```

The setup and deployment prompts are in Russian. Check the selected account and bot before typing `да` to confirm deployment.

On the first deployment, the script creates a D1 database for the bot and writes its ID to `wrangler.local.json`. It applies the SQL migrations, deploys the Worker, checks the database, registers the webhook and syncs the command menu. Keep the local configuration for later deployments. If the bot already has an unfamiliar webhook, stop and verify ownership.

## Verify

| Command | What it checks |
| --- | --- |
| `npm run ready` | The deployed Worker can reach the expected bot and webhook. |
| `npm run commands:check` | The Telegram menu matches the translations in the repository. |
| `npm run test:load` | A local simulation of 50 guests, including duplicate updates. |

Send `/start` and create an invitation in a private chat. Test the link with a second account you control. Use `/language` to check the other locales.

To customize the bot, edit [profile.ts](../src/i18n/profile.ts) and the files in [assets](../assets). Run `npm run profile -- --apply --avatar` to publish the name, descriptions and avatar to your own bot. Omit `--avatar` for subsequent text changes. The welcome image is bundled with the Worker and changes on deployment.
