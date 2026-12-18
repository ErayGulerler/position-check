# Position Check

**Bring your Revolut Invest positions into a ChatGPT, Claude or Gemini draft.** Keep your broker tab open, choose the chat and click once to fill an empty prompt. Position sizes are optional. No API key, account on a new service or portfolio screenshot is required.

[Download the extension ZIP](https://github.com/ErayGulerler/position-check/releases/download/v1.2.0/Position-Check-1.2.0.zip) · [Release notes](https://github.com/ErayGulerler/position-check/releases/tag/v1.2.0) · [Security and privacy](SECURITY.md)

**Developer preview · 1.2.0** · Designed for desktop Chrome, Edge and Brave. Unofficial. No store listing, independent audit or end-to-end certification. The release includes the source. Inspect it before allowing access to a financial site.

## Set up once

1. Download the ZIP. Extract it into a private folder you trust and keep the folder in place.
2. Open `chrome://extensions`, `edge://extensions` or `brave://extensions`. Enable **Developer mode**, choose **Load unpacked** and select the extracted folder containing `manifest.json`. Remove older builds before testing.
3. Open or reload [Revolut Invest Home](https://invest.revolut.com/home). Sign in yourself. Use the English USD **All accounts** view. Keep all position sections visible.

## Ask a question

1. Open a blank [ChatGPT](https://chatgpt.com/), [Claude](https://claude.ai/new) or [Gemini](https://gemini.google.com/app) conversation in the same window as **one** Invest Home tab.
2. Open Position Check from the toolbar or press **Alt+Shift+P** if the shortcut is available. Compare the row counts with the account you intend to use.
3. Leave **Include quantities** off for tickers and CFD directions only. Choose **Add to draft** when you trust the destination. Edit the question and send it yourself.

**The AI site can receive and store draft text as soon as it is inserted.** Check the account, conversation and any sharing settings first. A local check never pushes changes to an existing chat. Repeat Add to draft in an empty composer for an updated snapshot.

### What gets shared

A short prompt asks about sector overlap and tells the model to keep CFDs separate. Here is a fictional example of the accompanying data with quantities off.

```json
{"brokerage":[{"ticker":"DEMO-A"}],"cfds":[{"ticker":"DEMO-B:CFD","direction":"Buy"}]}
```

Quantities are decimal strings when enabled. No balances, cash, account IDs, position values, company names, prices, cost basis or returns are included. A ticker list cannot establish portfolio weights or risk. The extension cannot place orders.

## Local checks and limits

- The extension reads the current page on load and about every 15 minutes while open. It reads again before preparing a draft. It never refreshes quotes, logs in, keeps a session alive or supplies a transaction history. Browser throttling or sleep can delay checks.
- With both accounts visible, it compares brokerage plus CFD account value against All accounts to within one cent. It also checks brokerage holdings plus cash with a rounding allowance. It counts visible position rows only. CFD exposure is separate from account value.
- The four-table layout needs positions in both sections. A two-table brokerage-only layout is accepted when the CFD label is absent and the brokerage reconciles on its own. Empty, collapsed or unfamiliar layouts may be rejected. Rendered totals cannot prove all CFD rows loaded. Check filters, pagination, account selection and data freshness yourself.
- The AI sites change frequently. Only standard chat URLs and recognized empty editors are supported. Query strings, fragments, custom assistants and some localized editors are intentionally unsupported. If insertion is uncertain, check the draft before trying again.
- **Other AI tools or unsupported layouts on the AI side** — Open Position Check on Invest Home. Use **Show tickers and quantities**, review the JSON and choose **Copy for any AI**. This option includes quantities and observation time. Copying can leave data in clipboard history.
- **Pause & clear** stops checking that page. Resume manually, or reload to start a new page session. Close all Invest tabs or disable the extension to stop checks everywhere.

## Try it without brokerage access

Download [Position-Check.html](https://github.com/ErayGulerler/position-check/releases/download/v1.2.0/Position-Check.html), open it locally and click **Try example**. It also accepts a UTF-8 holdings CSV with Ticker and Quantity columns. This separate tool can prepare data for manual copy without extension permissions. It never reads a broker tab.

To see how failed checks clear results, open `demo.html` from the source tree. Its fictional examples include a missing holding, a locked session and updated prices. Neither offline demo is a live account.

## Test and review

No package installation is required. Run these commands with Node.js 20 or newer from the project root.

```sh
node test.cjs
node connect.test.cjs
node offline.test.cjs
node verify.cjs
```

The tests cover synthetic page reads, a simulated popup, composer guards, invalid CSVs, privacy controls and source checks. They do not authenticate with a broker or send messages to AI services. For manual testing, use a test account and a private empty chat. Watch the automatic check time advance after 15 minutes. Test preservation of an existing draft before using any personal holdings.

The extension package contains only manifest.json, icon.png, check.js, read.js, popup.html, popup.css, connect.js and popup.js. The optional snapshot.cjs development utility prints a detailed report from standard input. Use synthetic data with it.

Position Check is independent of Revolut, OpenAI, Anthropic, Google, Microsoft and Brave.
