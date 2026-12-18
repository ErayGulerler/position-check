# Position Check

**Read your Revolut Invest positions locally. Share only the fields you choose.** Check one open Invest Home tab, prepare a draft in ChatGPT, Claude or Gemini, or opt in to a file that refreshes about every 15 minutes. A fresh install keeps checks in memory. It creates no holdings file and makes no cloud connection.

[Windows bundle](https://github.com/ErayGulerler/position-check/releases/download/v2.1.0/Position-Check-Windows-2.1.0.zip) · [Extension only](https://github.com/ErayGulerler/position-check/releases/download/v2.1.0/Position-Check-2.1.0.zip) · [Setup](SETUP.md) · [Security](SECURITY.md)

**Developer preview 2.1.0** · Unofficial, for desktop Chromium 142+ browsers. The Windows program is unsigned. No independent audit or store listing. Review the release before using financial data. If Windows blocks the app, keep its protections in place and use the extension alone.

## Start here

1. **Download once.** On Windows, extract the Windows bundle into a permanent private folder. It includes the extension and the optional setup app. Other platforms can use the extension-only ZIP.
2. **Load the extension.** Open `brave://extensions`, `chrome://extensions` or `edge://extensions`. Review the contents before enabling **Developer mode**. Choose **Load unpacked** and select the folder containing `manifest.json`. In the Windows bundle this is the **extension** subfolder.
3. **Follow the welcome page.** Open or reload one [Invest Home](https://invest.revolut.com/home) tab. Use the English USD All accounts view. Check counts from the Extensions menu. You can use local checks and drafts immediately.

For automatic snapshots, choose **Set up file updates**. Use the browser's file picker if offered. If the browser needs a helper, open **Position-Check-Setup.exe** beside the extension folder, check the detected ID and choose **Set up local file**. Back in the browser, choose **Connect local file via helper** and review the permission. No terminal commands, administrator access or Node installation are required for this Windows flow.

Already using the 2.0 helper? Keep it if it works. Opening a second copy from a different folder changes the browser ID. The new installer will leave a previous registration alone. See [upgrading safely](SETUP.md#existing-installations).

## One switch for cloud sync

**Sync portfolio to a cloud folder** starts off. Turn it on and choose a new Position-Check.json in a private folder already mirrored by your desktop drive app. Use a fresh folder and never overwrite an existing file in the save dialog. If your browser lacks the picker, first use **Add cloud folder** in the [Windows setup app](SETUP.md). Without a compatible file connection, local checks and drafts still work.

| Mode | What happens |
| --- | --- |
| Local, default | No automatic file writes. Link an unsynced file separately in Manage files only if wanted for a desktop AI client. |
| Cloud | Updates one chosen file on setup and about every 15 minutes while exactly one unlocked Invest Home tab is readable. Your desktop drive app handles cloud delivery. |
| Switched off | Stops future cloud writes. An already linked local destination resumes. Old cloud files and previous versions remain. |

**The file includes tickers, quantities, CFD directions and observation time.** No balances, login credentials or trade history. The popup tracks writes to the selected file. Check the drive app separately for upload status. Verify the account before enabling and disconnect before switching accounts.

[Setup and troubleshooting](SETUP.md) includes the optional read-only desktop MCP tool, **get_portfolio**. For a cloud file, authorize your preferred AI client to read the specific file through its own supported drive integration. The extension cannot attach a service to an AI account. Always ask for the observation time. A last saved snapshot can be stale.

## Ask a question with the toolbar

1. Open a blank [ChatGPT](https://chatgpt.com/), [Claude](https://claude.ai/new) or [Gemini](https://gemini.google.com/app) conversation in the same window as **one** Invest Home tab.
2. Open Position Check from the Extensions menu. Pin it for faster access. Compare the row counts with the account you intend to use.
3. Leave **Include quantities** off for tickers and CFD directions only. Choose **Add to draft** when you trust the destination. Edit the question and send it yourself.

**The AI site can receive and store draft text as soon as it is inserted.** Check the account, conversation and any sharing settings first. A local check never pushes changes to an existing chat. Repeat Add to draft in an empty composer for an updated snapshot.

### What a manual draft includes

A short prompt asks about sector overlap and tells the model to keep CFDs separate. Here is a fictional example of the accompanying data with quantities off.

```json
{"brokerage":[{"ticker":"DEMO-A"}],"cfds":[{"ticker":"DEMO-B:CFD","direction":"Buy"}]}
```

Draft quantities are decimal strings when enabled. Saved files always include quantities. No balances, cash, account IDs, position values, company names, prices, cost basis or returns are included. A ticker list cannot establish portfolio weights or risk. The extension cannot place orders.

## Local checks and limits

- The extension reads the current page on load and about every 15 minutes while open. It reads again before preparing a draft. It never refreshes quotes, logs in, keeps a session alive or supplies a transaction history. Browser throttling or sleep can delay checks.
- With both accounts visible, it compares brokerage plus CFD account value against All accounts to within one cent. It also checks brokerage holdings plus cash with a rounding allowance. It counts visible position rows only. CFD exposure is separate from account value.
- The four-table layout needs positions in both sections. A two-table brokerage-only layout is accepted when the CFD label is absent and the brokerage reconciles on its own. Empty, collapsed or unfamiliar layouts may be rejected. Rendered totals cannot prove all CFD rows loaded. Check filters, pagination, account selection and data freshness yourself.
- The AI sites change frequently. Only standard chat URLs and recognized empty editors are supported. Query strings, fragments, custom assistants and some localized editors are intentionally unsupported. If insertion is uncertain, check the draft before trying again.
- **Other AI tools or unsupported layouts on the AI side** — Open Position Check on Invest Home. Use **Show tickers and quantities**, review the JSON and choose **Copy for any AI**. This option includes quantities and observation time. Copying can leave data in clipboard history.
- **Pause & clear** stops checking that page. Resume manually, or reload to start a new page session. Close all Invest tabs or disable the extension to stop checks everywhere.

## Try it without brokerage access

Download [Position-Check.html](https://github.com/ErayGulerler/position-check/releases/download/v2.1.0/Position-Check.html), open it locally and click **Try example**. It also accepts a UTF-8 holdings CSV with Ticker and Quantity columns. This separate tool can prepare data for manual copy without extension permissions. It never reads a broker tab.

To see how failed checks clear results, open `demo.html` from the source tree. Its fictional examples include a missing holding, a locked session and updated prices. Neither offline demo is a live account.

## Test and review

No package installation is required. Run these commands with Node.js 20 or newer from the project root.

```sh
node test.cjs
node connect.test.cjs
node offline.test.cjs
node mode.test.cjs
node setup.test.cjs
node welcome.test.cjs
node sync.test.cjs
node file-host.test.cjs
node local-mcp.test.cjs
node windows-setup.test.cjs
node native-host.test.cjs
node local-reader.test.cjs
node verify.cjs
```

The tests cover synthetic page reads, a simulated popup, composer guards, invalid CSVs, privacy controls and source checks. They do not authenticate with a broker or send messages to AI services. For manual testing, use a test account and a private empty chat. Watch the automatic check time advance after 15 minutes. Test preservation of an existing draft before using any personal holdings.

The extension package contains the manifest, icon, popup, setup page, content scripts and sync worker. The Windows ZIP adds an optional graphical installer that includes the writer and a local-only MCP reader. Its Windows tests use synthetic files and an in-memory registry. Build both ZIPs on Windows with Python 3.9+ and .NET Framework 4.8 using `python build-windows.py ../dist` into a fresh output directory. The script compiles from source and verifies the archive contents. The older optional Node reader remains available in source for other systems. The optional snapshot.cjs development utility prints a detailed report from standard input. Use synthetic data with it.

Position Check is independent of Revolut, OpenAI, Anthropic, Google, Microsoft and Brave.
