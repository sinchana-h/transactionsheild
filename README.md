# LedgerLock

In-memory MVCC transaction engine that prevents write-skew anomalies, with a visual demo and stress test.
Pure HTML, CSS and JavaScript. No build step, no dependencies.

## Files
- `engine.js`: the transaction engine (Read Committed, Snapshot Isolation, Serializable)
- `app.js`, `index.html`, `style.css`: demo UI

## Run locally
Open `index.html` in a browser, or run `npx serve .`

## Deploy on Vercel
1. Push these files to the root of your GitHub repo.
2. Vercel > Add New Project > import the repo.
3. Framework Preset: **Other**. Leave Build Command and Output Directory empty. Click Deploy.
