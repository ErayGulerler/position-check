# Security and privacy

Position Check is an experimental browser extension for people who choose to share part of an investing portfolio with an AI service. No extension can guarantee complete safety on a financial site. For the lowest exposure, try the offline HTML file with fictional data.

## Data flow

1. A top-frame script in the isolated extension world checks the exact URL https://invest.revolut.com/home before reading displayed account labels and tables. It validates quantities and totals. Between checks it keeps status, timer state and the last automatic check time. It does not cache a list of positions.
2. The extension popup in an AI tab locates one Home tab in the current window and requests a summary. The reader accepts only this extension's own popup messages. The AI page receives no holdings during that check.
3. **Add to draft** requests a fresh reading. The popup validates the result and builds plain text from bounded ticker strings, CFD direction and, if selected, quantity. It checks the destination, active tab, top-level document and empty editor. Only the second injection has the draft text. No sending or form submission is automated.
4. **Show tickers and quantities** on Home exposes a separate detailed view in the popup for up to 15 seconds. It checks the page again while open and clears on change, loss of focus or timeout. **Copy for any AI** is a separate clipboard action. Clearing the view does not erase the clipboard.

## Access and boundaries

| Access | Purpose and limit |
| --- | --- |
| invest.revolut.com | Access to this origin allows finding the Home tab. The static reader matches the exact Home path. Browser site permissions are broader than this path. |
| activeTab | Invoking the toolbar grants temporary access on the selected tab. No permanent AI site permissions are requested. |
| scripting | Allows a document-bound check and text insertion on supported AI pages. The extension uses this only on explicit request. |

The browser cannot enforce a read-only DOM permission. A modified extension could misuse this access. Inspect the files and keep unpacked code in a location others cannot edit. The packaged code has no background worker, remote script, external messaging, cookies API, downloads API, analytics, network client or persistent portfolio store. Its popup policy blocks external connections. A content script can still interact with a site. Never give this extension credentials, account access tokens or orders.

The AI site and its other integrations can read and store inserted text immediately, even before you choose Send. Only use trusted, private destinations. Browser history, clipboard managers, other extensions, crash reports, other local users or screen recording may expose information. A compromised page could provide misleading data. Layout, lock and completeness checks are heuristics. Neither the model nor this tool verifies investment decisions.

## Release verification and removal

Compare the archive SHA-256 against the versioned release notes and inspect the source before installation. Source scans have limited coverage and do not certify a release. The offline uploader only parses files locally and copies on request. Never publish real fixtures, page captures, account details, paths, credentials or logs.

Disable or remove Position Check from the extensions page and close affected tabs. Remove the extracted folder if no longer needed. Revisit Developer mode if you enabled it just for this project. Previously shared drafts, earlier exports and clipboard entries must be handled separately.

## Reporting

Describe reproducible issues with fictional examples only. Use GitHub private vulnerability reporting if available. Do not post personal data, exploit details or account screenshots in public issues.
