# Google Drive & Sheets (optional, per person)

Convenience only. Client files the firm must keep belong on the **in-house server**, not in Google.

## What people get (Settings → Google Drive & Sheets)

Each person may connect **their own** Google account (a team member's work Gmail). Then:

- **Google Sheets** button next to Export CSV: jobs list, contacts (all matching the search/tag), monthly report,
  Workspace time report, attendance, a member's tasks and timesheet. It creates a new sheet in their Drive and opens it.
  Values are written as plain text (`RAW`), so nothing in a cell runs as a formula. Edits in the sheet don't change
  the CRM.
- On a job: **My Drive folder** (opens `DF CRM / <Client> / <Order – Service>`, created if needed) and
  **Upload to my Drive** (files up to 25 MB).
- Everything goes in a **DF CRM** folder in their own Drive. If they delete it, it's made again next time.

People who don't connect see no Google buttons.

## Access and safety

- Scope **`drive.file`** only: the CRM can create and open its own files. It can't see their other Drive files or
  their Gmail. Google treats this scope as non-sensitive, so no Google security review is needed.
- Tokens are stored encrypted with `ENCRYPTION_KEY` (`google_connections`, migration 098). Signed-in users can't read
  the token columns; owners and Team Leaders see who connected (address and status only).
- Disconnect revokes the access in Google and deletes the tokens. Files already in Drive stay there.
- If someone removes the access in their Google account, the connection shows **Stopped** until they connect again.

## One-time setup (owner or Team Leader, once for the whole CRM)

Not per PC and not per staff Gmail: the CRM has **one** Google key. Staff only click **Connect Google**.

1. https://console.cloud.google.com, signed in with the firm's Google account → create a project "DF CRM".
2. **APIs & Services → Library**: enable **Google Drive API** and **Google Sheets API**.
3. **Google Auth Platform**: app name "Deccan Filings CRM", support email, audience **External**.
   Data access: add scope `.../auth/drive.file` (plus `openid`, `email`). Then **Publish app** (In production):
   in "Testing" mode Google signs people out every 7 days.
4. **Clients → Create client → Web application**. Authorised redirect URI:
   `https://crm.deccanfilings.com/api/google/callback`
5. In the CRM, as owner or Team Leader: **Settings → Google Drive & Sheets → Google setup**: paste the Client ID and Client secret,
   Save. The secret is stored encrypted (`google_app_settings.client_secret_enc`) and never shown again, to anyone. (The table's read policy is owner-only; the API lets Team Leaders in after its own role check, 9 Dec 2026.)

Fallback: `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` in the environment are used when nothing is saved in Settings.
Changing the key later means everyone connects Google again (their old sign-in belonged to the old key).

Optional: `GOOGLE_REDIRECT_BASE` if the CRM moves to another address (default `APP_URL`).
