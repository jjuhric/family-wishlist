# Family Wish Lists

A Christmas wish-list site for four people, here for the 2026 holiday season only.

- **Site:** https://jjuhric.github.io/family-wishlist/ (GitHub Pages, from `docs/`)
- **API:** https://family-wishlist-api.jjuhric.workers.dev (Cloudflare Worker, from `worker/`)
  - D1 database `family-wishlist` holds the lists. KV namespace `IMAGES` holds pasted pictures.
  - Secrets: `ANTHROPIC_API_KEY` (Claude for the Ask chat) and `SESSION_SECRET`.

## How it works

- Each person taps their name and enters a 4-number PIN. Whoever logs in first under a name makes that PIN up. Jeff can reset any PIN from the menu.
- **Guest** (the button under the four names): anyone else types their name, no PIN. Guests only see the four lists and tap **I'll get this**; they have no list of their own and no Ask. Their gifts show as "Name (guest)" to everyone except the person getting the gift. To sign every guest out, raise `GUEST_VERSION` in `worker/wrangler.toml` and deploy.
- Add items by pasting a link, pasting or picking a picture (the store is required), or typing it in.
- On someone else's list, tap **I'll get this**. The owner never sees it, but everyone else does, so nobody buys the same gift twice.
- **Ask** is a chat with Claude (Opus 5.5, web search). It finds products, shows cards with **Add to List**, and can sort or tidy your own list. Each person gets 40 messages a day (`DAILY_CHAT_LIMIT` in `worker/wrangler.toml`).

## Run locally

```sh
cd worker
npm install
npm run db:local            # create local tables
# put SESSION_SECRET=<random> (and optionally ANTHROPIC_API_KEY=...) in worker/.dev.vars
npx wrangler dev --port 8787
# in another terminal, from docs/:
npx http-server -p 8080 -c-1
```

## Update the live site

- Page changes: push to `main`, and GitHub Pages rebuilds.
- API changes: `cd worker && npx wrangler deploy`.

## Take it all down (January)

1. `cd worker && npx wrangler delete` removes the Worker.
2. `npx wrangler d1 delete family-wishlist` and `npx wrangler kv namespace delete --binding IMAGES` remove the data.
3. Delete the API key named `family-wishlist` in the Anthropic Console (console.anthropic.com → API keys).
4. `gh repo delete jjuhric/family-wishlist` removes the repo and the site.
