# Position Check 2.1.0 · File setup

The extension works immediately for local checks and AI drafts. Automatic file updates are optional. The welcome page opens once. You can return through **Extensions → Position Check → Manage files**.

## Choose a destination

- **Cloud mode** — Use **Sync portfolio to a cloud folder** in the extension. Choose one new Position-Check.json in a private folder already mirrored by Google Drive for desktop, OneDrive or another sync client. The extension cannot determine if a folder is synced or shared. Verify the destination yourself. The drive app controls uploading, sharing, version history and offline copies.
- **Local mode** — This is the default. To allow a local client to read a file, use **Manage files** and choose a new local file in a private, unsynced folder. Avoid Desktop or Documents if your operating system backs them up. Skip this step to keep local mode file-free.

The extension targets one file per mode. Never select an existing file in a Save dialog. The browser may truncate it before the extension can examine it. Always use separate destinations. Selecting a new destination enables its mode and attempts the first write. The browser may require permission again later.

**Private data** — The JSON is unencrypted and includes tickers, quantities, CFD directions and observation time. No balances or account identifiers. The checkbox in the draft UI only affects manual drafts. Once you link a file, updates can come from whichever account is signed in to the single Invest Home tab in this profile. Use a dedicated profile. Switch off and disconnect files before changing accounts.

## Windows setup for Brave and other browsers without a file picker

1. Extract [Position-Check-Windows-2.1.0.zip](https://github.com/ErayGulerler/position-check/releases/download/v2.1.0/Position-Check-Windows-2.1.0.zip) into a private local folder. Keep the **extension** folder and **Position-Check-Setup.exe** together. Load the extension folder as described in the [installation guide](README.md#start-here). Do not run setup inside the compressed archive.
2. Open **Position-Check-Setup.exe**. Verify that the displayed ID matches **Check extension ID** in the browser setup page. If you already loaded the standalone 2.1.0 ZIP, choose **Other folder** and select the folder you loaded. If the app is alone in its folder, it offers manual ID entry.
3. Review the private folder and click **Set up local file**. The app registers one browser helper for your Windows user. The default destination is `%LOCALAPPDATA%\PositionCheck\Snapshots\Position-Check.json`. The app creates no holdings file during installation. It will refuse an occupied destination.
4. In the browser, choose **Connect local file via helper** and review the optional native app permission. Check the last observation time. No extension data is added to a chat during setup.
5. For optional cloud use, reopen setup and choose **Add cloud folder**. Select a separate private folder mirrored by your desktop drive client. Confirm it, then use **Sync portfolio to a cloud folder** and connect the cloud file in the extension. This pauses the local file. Switching off resumes a linked local file.

Use Windows with .NET Framework 4.8, a fixed NTFS drive and private directories without links, junctions or cloud placeholders. The unsigned installer needs no administrator privileges. If it is blocked, do not bypass protections. Local checks, drafts and supported browsers with a built-in picker remain available.

## Connect a desktop AI client

**Windows helper users** can choose **Copy desktop MCP config** in the app. Add the `position-check` server entry to a trusted desktop client with compatible JSON configuration, preserving any other entries. Alternatively, use the copied command and its single argument `--mcp` with a client supporting stdio. The copied text includes a local program path. It contains no portfolio information.

**Browser file picker users** can use the optional [local-mcp.cjs](local-mcp.cjs) from source with Node.js 20+. Give a compatible client the command `node` and two absolute path arguments, the reader script first and the chosen file second. The browser does not need Node to write the file.

The bundled Windows reader always reads the **local** destination. If cloud sync is on, the last local snapshot stops advancing even if it still appears recent. Use a separate connection to your drive for the cloud file. The extension does not configure or install a ChatGPT plugin. A desktop server is unavailable to ChatGPT web or mobile directly. For a cloud snapshot, connect the corresponding supported drive in your AI client and ask it to open the specific file. Verify that it can read the contents and check the timestamp. A sync folder does not automatically connect any AI account.

The only MCP tool is **get_portfolio**. It takes no arguments and returns the last saved rows, observation time and age. Every successful call gives the AI client the quantities too. A snapshot older than 20 minutes is marked stale. Treat it as historical. Switching modes does not change the path in an MCP client or revoke access to earlier copies.

## Check the connection

1. Open exactly one [Invest Home](https://invest.revolut.com/home) in this browser profile. Confirm the English USD account view and sign in yourself if necessary. Open Position Check, click **Check now** and confirm the row counts.
2. After linking, verify that the expected file and time appear in your chosen folder. For cloud mode, check the desktop drive app separately for a successful upload. Recheck after approximately 15 minutes.
3. Ask the client to report the observation time, age and row counts only. Stop if another account, a stale timestamp or an unexpected file appears.
4. Turn the switch off. The cloud file should stop receiving new updates. If previously linked, local file updates resume. **Disconnect** forgets a particular file. It does not erase the file, cloud versions or any AI history.

If the tab locks, the profile has multiple Home tabs, the file has been edited elsewhere, or write access expires, the last good file can remain on disk. Check the warning, resolve the issue and try again. A new copy in a fresh private folder may be required.

## Existing installations

A working 2.0 setup can stay in place. Do not load a duplicate or remove an old helper just to test the preview. The app refuses to overwrite a registration it cannot verify. To replace a helper, disconnect files in the old extension, revoke any AI connection, and follow that release's removal instructions. For the [2.0 PowerShell helper](https://github.com/ErayGulerler/position-check/blob/v2.0.0/SETUP.md), use its documented unregister option. Test the new version with a new, empty folder.

To remove the graphical helper, disconnect both files in the extension, then open the original installer and choose **Unregister helper**. It removes this user's browser registration only. Remove the MCP server from all clients separately. Remove the extension in your browser. The installed program and configuration remain under `%LOCALAPPDATA%\PositionCheck\FileHelper`. Keep or remove your old program folder, snapshots, cloud versions and AI history separately as appropriate.
