# Position Check 2.0.0 · File setup

The extension works in local mode without installing any helper. The two optional programs have different jobs. The Windows helper writes a snapshot when a browser has no supported file picker. The desktop MCP reader reads a snapshot for a compatible AI client. Neither is required for toolbar drafts.

## Choose a destination

- **Cloud mode** — Use **Sync portfolio to a cloud folder** in the extension. Choose one new Position-Check.json in a private folder already mirrored by Google Drive for desktop, OneDrive or another sync client. The extension cannot determine if a folder is synced or shared. Verify the destination yourself. The drive app controls uploading, sharing, version history and offline copies.
- **Local mode** — This is the default. To allow a local client to read a file, use **Manage files** and choose a new local file in a private, unsynced folder. Avoid Desktop or Documents if your operating system backs them up. Skip this step to keep local mode file-free.

The extension targets one file per mode. Never select an existing file in a Save dialog. The browser may truncate it before the extension can examine it. Always use separate destinations. Selecting a new destination enables its mode and attempts the first write. The browser may require permission again later.

**Private data** — The JSON is unencrypted and includes tickers, quantities, CFD directions and observation time. No balances or account identifiers. The checkbox in the draft UI only affects manual drafts. Once you link a file, updates can come from whichever account is signed in to the single Invest Home tab in this profile. Use a dedicated profile. Switch off and disconnect files before changing accounts.

## Windows fallback for browsers without the picker

Only use this route if File settings offers the helper and you trust its code. It uses Windows native messaging, a per-user registry entry and Node.js 20 or newer. It does not open a port. Use a locally mirrored NTFS folder. Avoid mounted virtual drives and network shares.

1. Unpack the main extension, load it in your browser and open Position Check. Turn on **Sync portfolio to a cloud folder** for cloud use or choose **Manage files** for a local file.
2. Keep the setup page open. Copy the extension ID shown there. Download the separate Position-Check-Helper-Windows.zip from the [release](https://github.com/ErayGulerler/position-check/releases/tag/v2.0.0). Extract the archive and inspect Setup-File-Helper.ps1 and file-host.cjs.
3. In a normal Windows PowerShell window opened in the extracted folder, run `.\Setup-File-Helper.ps1`. Supply the ID, choose private destinations and confirm the displayed settings. No administrator account is required. If your device blocks unsigned scripts, use a browser with the built-in picker or stay in local mode. Do not lower security settings.
4. Return to File settings. Click **Connect cloud file via helper** or its local equivalent. Review the browser's optional native app permission. Check that the selected mode and last write time are correct.

The helper is bound to the installed extension ID. Moving or reinstalling the unpacked extension may change the ID. Keep the extension and helper directories private. To stop using the helper, disconnect all linked files in **Manage files**, then run `.\Setup-File-Helper.ps1 -Unregister` from the extracted helper folder. Existing snapshots and any previous cloud versions remain. Remove unneeded copies separately.

## Read from a desktop AI client

Download the optional Position-Check-MCP.zip and extract it. It requires Node.js 20+ and a client that supports local stdio MCP servers. Give the client a command of `node` and two absolute paths as arguments. The first is the reader and the second is the single file you linked. A typical Windows client configuration looks like this.

```json
{
  "mcpServers": {
    "position-check": {
      "command": "node",
      "args": ["C:\\Tools\\PositionCheck\\local-mcp.cjs", "D:\\Private\\Position-Check.json"]
    }
  }
}
```

Replace both sample paths. The MCP client configuration format varies. The extension does not configure or install a ChatGPT plugin. A desktop server is unavailable to ChatGPT web or mobile directly. For a cloud snapshot, connect the corresponding supported drive in your AI client and ask it to open the specific file. Verify that it can read the contents and check the timestamp. A sync folder does not automatically connect any AI account.

The only MCP tool is **get_portfolio**. It takes no arguments and returns the last saved rows, observation time and age. Every successful call gives the AI client the quantities too. A snapshot older than 20 minutes is marked stale. Treat it as historical. Switching modes does not change the path in an MCP client or revoke access to earlier copies.

## Check the connection

1. Open exactly one [Invest Home](https://invest.revolut.com/home) in this browser profile. Confirm the English USD account view and sign in yourself if necessary. Open Position Check, click **Check now** and confirm the row counts.
2. After linking, verify that the expected file and time appear in your chosen folder. For cloud mode, check the desktop drive app separately for a successful upload. Recheck after approximately 15 minutes.
3. Ask the client to report the observation time, age and row counts only. Stop if another account, a stale timestamp or an unexpected file appears.
4. Turn the switch off. The cloud file should stop receiving new updates. If previously linked, local file updates resume. **Disconnect** forgets a particular file. It does not erase the file, cloud versions or any AI history.

If the tab locks, the profile has multiple Home tabs, the file has been edited elsewhere, or write access expires, the last good file can remain on disk. Check the warning, resolve the issue and try again. A new copy in a fresh private folder may be required.
