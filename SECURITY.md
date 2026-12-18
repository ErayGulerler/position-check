# Security and privacy

Position Check is an experimental browser extension for people who choose to share part of an investing portfolio with an AI service. No extension can guarantee complete safety on a financial site. For the lowest exposure, try the offline HTML file with fictional data.

## Data flow

1. A top-frame script in the isolated extension world checks the exact URL https://invest.revolut.com/home before reading displayed account labels and tables. It validates quantities and totals. Between checks it keeps status, timer state and the last automatic check time. It does not cache a list of positions.
2. The extension popup in an AI tab locates one Home tab in the current window and requests a summary. The reader checks the exact sender ID and extension URL for the popup and the file worker. The AI page receives no holdings during that check.
3. **Add to draft** requests a fresh reading. The popup validates the result and builds plain text from bounded ticker strings, CFD direction and, if selected, quantity. It checks the destination, active tab, top-level document and empty editor. Only the second injection has the draft text. No sending or form submission is automated.
4. **Show tickers and quantities** on Home exposes a separate detailed view in the popup for up to 15 seconds. It checks the page again while open and clears on change, loss of focus or timeout. **Copy for any AI** is a separate clipboard action. Clearing the view does not erase the clipboard.

## Optional snapshot files

The default configuration writes no portfolio file. Choosing a local file or enabling cloud sync allows automatic writes of tickers, quantities, CFD directions and observation time in plain text. The worker stores file handles or destination identifiers, a file digest and status metadata in extension IndexedDB. It validates one exact Home tab, checks positions twice before writing and refuses mismatched destinations and unexpected file changes. These checks reduce risk but cannot eliminate every race. A write already being committed may finish after you switch off.

Your desktop drive client controls access, network transfer, retention and uploads. The extension cannot verify that a folder is private, local or synced. Never use a shared folder or switch accounts while file updates are active. Someone with access to the browser profile or filesystem could see or change data. Disabling sync leaves linked file references and previous copies. Disconnect a file to forget its link. A reader with direct access to an existing file can still read it.

The optional MCP reader opens one configured snapshot each time a trusted client calls it. It rejects unexpected schema fields, invalid paths and timestamps in the future. Data over 20 minutes old is flagged as historical. The reader does not authenticate data or contact Revolut. AI clients that receive holdings may retain or sync them. Only authorize clients you trust.

## Windows setup

The graphical program is an unsigned developer preview. Do not disable OS protection to run it. Before automatic pairing, it checks the packaged extension files against SHA-256 digests embedded at build time and derives the Chromium unpacked ID from the selected folder. Verify this against the ID in Manage files. These checks do not authenticate the publisher. A local attacker who can change the bundle, the browser profile or installed files may bypass them.

The installer copies the program and two configuration files into a private per-user application data folder and registers one native messaging host. It never prompts for administrator access. The program accepts native messages with the configured extension origin and only fixed targets. A process running as the same Windows user can access those files or supply a forged command line. The protocol is a browser allowlist, not protection against local malware.

The optional desktop reader uses the same program in `--mcp` mode. It is a read-only stdio tool for the configured local file only. It has no endpoint or network listener. Unregistering the writer, changing modes or disconnecting an extension file cannot revoke an AI client's ability to read an existing snapshot. Remove the AI client configuration separately. Clipboard history may retain the program path after you copy the configuration.

## Access and boundaries

| Access | Purpose and limit |
| --- | --- |
| invest.revolut.com | Access to this origin allows finding the Home tab. The static reader matches the exact Home path. Browser site permissions are broader than this path. |
| activeTab | Invoking the toolbar grants temporary access on the selected tab. No permanent AI site permissions are requested. |
| scripting | Allows a document-bound check and text insertion on supported AI pages. The extension uses this only on explicit request. |
| alarms | Wakes the file worker roughly every 15 minutes when a file is linked and active. |
| nativeMessaging (optional) | Requested only during explicit helper setup when needed. This permission allows broader native app communication. The code names only com.positioncheck.file. |

The optional Windows app in the bundle registers a native messaging host under the current user, restricted to one extension ID. Review its source and installation summary. The helper uses fixed destinations and accepts no paths from the extension. It opens no network listener. Use a private, locally mirrored NTFS directory with a single writer. Removing a registry entry does not delete program files or snapshots. See [setup](SETUP.md).

The browser cannot enforce a read-only DOM permission. A modified extension could misuse this access. Inspect the files and keep unpacked code in a location others cannot edit. The packaged code has a background file worker but no remote script, externally connectable page, cookies API, downloads API, analytics or network client. Its popup policy blocks external connections. A content script can still interact with a site. Never give this extension credentials, account access tokens or orders.

The AI site and its other integrations can read and store inserted text immediately, even before you choose Send. Only use trusted, private destinations. Browser history, clipboard managers, other extensions, crash reports, other local users or screen recording may expose information. A compromised page could provide misleading data. Layout, lock and completeness checks are heuristics. Neither the model nor this tool verifies investment decisions.

## Release verification and removal

Compare the archive SHA-256 against the digest shown beside its GitHub release asset and inspect the source before installation. Source scans have limited coverage and do not certify a release. The offline uploader only parses files locally and copies on request. Never publish real fixtures, page captures, account details, paths, credentials or logs.

Disable or remove Position Check from the extensions page and close affected tabs. Remove the extracted folder if no longer needed. Revisit Developer mode if you enabled it just for this project. Previously shared drafts, earlier exports and clipboard entries must be handled separately.

## Reporting

Describe reproducible issues with fictional examples only. Use GitHub private vulnerability reporting if available. Do not post personal data, exploit details or account screenshots in public issues.
