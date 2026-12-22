# What TeamUp stores

Each deployment has its own D1 database. The migrations in this repository define the schema. The test suite creates its own fixtures.

| Data | Purpose |
| --- | --- |
| Telegram user and chat IDs, display name, language, time zone and notification settings | Identify guests, render messages and deliver reminders. |
| Group membership and organizer ID | Check who can create a meetup or answer an invitation. |
| Meeting details, times, votes and RSVPs | Choose a time, manage the waitlist and calculate each guest’s share. |
| Drafts, update IDs and delivery jobs | Resume a conversation, ignore duplicate updates and schedule notifications. |

Group members can read the group card. Anyone holding a personal invitation link can open the corresponding meetup. Opening it makes the guest visible to the organizer. Replacing the link stops new visits through the old one. It does not revoke access already granted.

Use `/mute` to stop reminders and `/privacy` to review the data policy or delete a profile. Deleting an organizer’s profile also removes their meetings and the associated responses. Previously sent Telegram messages may remain in chats.

The scheduled cleanup expires inactive drafts after one day and removes completed or cancelled meetings in batches once their scheduled date is more than 30 days old. Backup retention depends on the operator’s [D1 plan](https://developers.cloudflare.com/d1/platform/limits/).

## Before sharing a bug report

Use invented names and a fresh test meeting. Keep tokens, webhook secrets, local configuration, database exports, private invitation links and chat logs out of screenshots and public reports. If a bot token becomes public, revoke it in BotFather, run setup with its replacement and redeploy to synchronize the webhook secret.
