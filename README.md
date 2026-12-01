# WAMarketer Pro

A complete WhatsApp Marketing Desktop Software built with Electron.js, React, Node.js, and SQLite.

## Features

- **Free to send** — Uses your own phone via QR code; no per-message charge (the Meta API pages are switched off in `src/frontend/features.js`)
- **Multi-Device Support** — Connect multiple WhatsApp accounts via QR code
- **Bulk Messaging** — Send messages to thousands of contacts with smart delays
- **Campaign Management** — Create, schedule, pause, resume, and cancel campaigns
- **Auto Reply** — Keyword-based automatic replies (exact / contains matching)
- **Welcome Messages** — Auto-greet new contacts on first message
- **Contact Management** — Import/export CSV, group tags, subscription management
- **Templates** — Reusable message templates with variables ({name}, {city}, etc.)
- **Group Grabber** — Extract WhatsApp group member phone numbers
- **Number Filter** — Check which numbers have WhatsApp
- **Media Library** — Upload and manage images, videos, PDFs
- **Reports & Analytics** — Per-campaign delivery stats, 14-day charts, CSV export
- **Received Messages** — Inbox with direct reply capability
- **Scheduler** — Schedule campaigns for future date/time
- **Unsubscribers** — Auto-skip contacts who replied STOP
- **Real-time Updates** — Live progress via SSE (Server-Sent Events)
- **Fully Offline** — No cloud dependency, all data stored locally in SQLite

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Desktop | Electron.js |
| Frontend | React 18 + Tailwind CSS + Recharts |
| Backend | Node.js + Express |
| WhatsApp | @whiskeysockets/baileys |
| Database | SQLite (better-sqlite3) |
| Scheduler | node-cron |
| Charts | Recharts |

---

## Prerequisites

- **Node.js** v18 or higher — https://nodejs.org/
- **npm** v8+
- Windows 10 or 11 (64-bit)

---

## Web Version (Docker)

Runs the backend and the web UI together in one local container.

1. Start Docker Desktop
2. `npm run web` (same as `docker compose up -d --build`)
3. Open http://localhost:6010 and sign up with an email and password

Every account is independent: there is no admin, and each user has a private database, uploads and
WhatsApp devices. To reset a forgotten password:
`docker exec wamarketer-pro node --experimental-sqlite src/backend/reset-password.js you@example.com`

Stop with `npm run web:stop`, view logs with `npm run web:logs`. Data (database, uploads, WhatsApp
sessions) lives in the `wamarketer_data` Docker volume and survives restarts and rebuilds.
`docker compose down -v` deletes it.

By default only this computer can open the app. Optional `.env` settings: `WEB_PORT` (default 6010) and
`BIND_ADDRESS=0.0.0.0` to allow your LAN (anyone on it can then sign up).

For development with hot reload and no Electron: `npm run dev:web`, then open http://localhost:5173.

---

## Setup Instructions

### 1. Clone / Extract the project

```bash
cd WAMarketer
```

### 2. Install dependencies

```bash
npm install
```

> **Note:** `better-sqlite3` is a native module that will be compiled automatically during `npm install`. You may need **Visual Studio Build Tools** and **Python** installed. Run this first if needed:
> ```bash
> npm install -g windows-build-tools
> ```
> Or install [Visual Studio Community](https://visualstudio.microsoft.com/) with the "Desktop development with C++" workload.

### 3. Run in Development Mode

```bash
npm run dev
```

This starts three processes concurrently:
1. **Backend** (Express API on port 3001)
2. **Frontend** (Vite dev server on port 5173)
3. **Electron** (loads after frontend is ready)

### 4. Build for Production (Windows .exe)

```bash
npm run build
```

The installer will be output to `dist-electron/`.

---

## First Run

1. App opens and connects to the local SQLite database (auto-created as `database.db`)
2. Go to **Devices** → click **Add Device**
3. A QR code appears — scan it with WhatsApp on your phone:
   - Open WhatsApp → Tap ⋮ → Linked Devices → Link a Device
4. Once connected, you can start sending messages!

---

## Folder Structure

```
WAMarketer/
├── src/
│   ├── main/
│   │   ├── main.js         ← Electron main process
│   │   └── preload.js      ← Context bridge
│   ├── backend/
│   │   ├── server.js       ← Express API (port 3001)
│   │   ├── database.js     ← SQLite setup
│   │   ├── whatsapp.js     ← Baileys WA connection
│   │   ├── scheduler.js    ← Campaign runner + node-cron
│   │   └── routes/
│   │       ├── devices.js
│   │       ├── contacts.js
│   │       ├── templates.js
│   │       ├── campaigns.js
│   │       ├── messages.js
│   │       ├── autoreply.js
│   │       └── reports.js
│   └── frontend/
│       ├── App.jsx
│       ├── index.jsx
│       ├── index.css
│       ├── pages/          ← 16 page components
│       └── components/     ← Sidebar, Topbar, StatCard
├── uploads/                ← Media files (auto-created)
├── sessions/               ← WhatsApp session data (auto-created)
├── database.db             ← SQLite database (auto-created)
├── package.json
├── vite.config.js
└── tailwind.config.js
```

---

## CSV Import Format

Contacts CSV must have this header row:

```csv
name,phone_number,email,group_tag,city,custom
John Doe,919876543210,john@example.com,leads,Pune,VIP
Jane Smith,919876543211,,customers,,
```

Phone numbers should include country code (no + prefix), e.g. `919876543210` for India.

---

## Message Variables

Use these placeholders in templates and messages:

| Variable | Replaced with |
|----------|--------------|
| `{name}` | Contact's name |
| `{phone}` | Contact's phone number |
| `{email}` | Contact's email |
| `{group}` | Contact's group tag |
| `{city}` | City (if in contact data) |
| `{custom}` | Custom field |

---

## Sending Delay

Messages go out at a random pace with regular breaks, a daily limit and optional sending hours:
- Default: **8–25 seconds** apart, a 3–8 minute break about every 25 messages, 50 a day per phone
- Configurable in **Settings** page

---

## Auto-Unsubscribe

If a contact replies **STOP** (case-insensitive), they are automatically marked as unsubscribed and will be skipped in all future campaigns.

---

## API Endpoints

The backend runs on `http://localhost:3001`. Key endpoints:

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/devices` | List all devices |
| POST | `/api/devices` | Add new device |
| GET | `/api/sse` | Real-time event stream |
| GET | `/api/dashboard` | Dashboard stats |
| GET | `/api/contacts` | List contacts |
| POST | `/api/contacts/import` | Import CSV |
| GET | `/api/templates` | List templates |
| POST | `/api/campaigns` | Create campaign |
| POST | `/api/campaigns/:id/start` | Start campaign |
| POST | `/api/messages/send` | Send single message |
| GET | `/api/reports/summary` | Analytics |
| GET | `/api/backup` | Download DB backup |

---

## Troubleshooting

### "Module not found: better-sqlite3"
Run: `npm install --build-from-source`

### QR Code not showing
- Check that the device was added (Devices page)
- Wait 5–10 seconds after adding — QR appears via SSE
- Click Reconnect if needed

### Messages not sending
- Ensure the device shows "Online" status
- Check that phone has internet connectivity
- WhatsApp Web session may have expired — reconnect device

### Port 3001 already in use
Change the port: set `BACKEND_PORT=3002` environment variable or edit `src/backend/server.js`

---

## License

For personal and commercial use. Not affiliated with WhatsApp or Meta.

> **Disclaimer:** Use responsibly and in compliance with WhatsApp's Terms of Service. Excessive bulk messaging can lead to account bans.

## Copy to Supabase (optional)

The Docker version can copy an account's data to the `whatsapp_*` tables in Supabase. The local
database stays the main one, so sending keeps working when Supabase is unreachable; changes are
queued and copied later. Logins, WhatsApp sessions and media files are never copied.

Put this in `.env` (never commit it) and run `npm run web`:

```
SUPABASE_DB_URL=postgresql://whatsapp_app.<project>:<password>@<pooler-host>:5432/postgres
SUPABASE_PROJECTS=account@email.com=project-key
```

Accounts not listed in `SUPABASE_PROJECTS` are not copied. The status is shown in Settings.
`reply_type` and `next_action` in `whatsapp_messages` belong to RevenueOS and are never written.

## Server settings (`.env`)

| Setting | What it does |
|---|---|
| `SIGNUP_EMAILS` | Comma-separated emails that may create an account. Not set: anyone can |
| `REVENUEOS_KEY` | Secret for the RevenueOS API, at least 32 characters (`openssl rand -hex 32`) |
| `SUPABASE_PROJECTS` | `account@email.com=project-key`; also tells the API which account a `client_reference` is |

## RevenueOS API

Base path `/api/v1/integrations/revenueos`, header `X-RevenueOS-Key`. `client_reference` goes in the
body, or in the query for GET.

| Call | What it does |
|---|---|
| `POST /launch` | Creates a draft. The same `reference` never creates a second one |
| `GET /campaigns/:reference` | Status and counts |
| `GET /campaigns/:reference/samples` | First 5 finished messages |
| `POST /campaigns/:reference/approve` | Approves the draft |
| `POST /campaigns/:reference/start` | Starts sending (approved drafts only) |
| `POST /campaigns/:reference/cancel` | Stops it |
| `GET /devices` | Linked phones and whether they are connected |

A campaign's `schedule` can make the account's sending settings stricter, never looser.
