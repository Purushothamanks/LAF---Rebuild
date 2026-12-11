# LAF Architecture & Security Specification

## 1. Overview
LAF ("Look At Future") is designed as a secure, fast, human-minded reasoning AI platform equipped with multimodal capabilities (Image, Audio, Video), live global intelligence feeds, and isolated per-user databases with end-to-end encryption (E2EE).

---

## 2. Fast Reasoning Engine Architecture
- **Primary Model Routing**: Auto-routes queries to high-performance LLM backends (Gemini 1.5 Flash / Pollinations Fast Reasoning Engine / Groq).
- **Conciseness Controller**:
  - **Short Mode (Default)**: Returns direct, concise answers in 2-4 sentences.
  - **Detailed Mode**: Detects user intent ("explain in detail", "elaborate") or UI toggle to expand into comprehensive step-by-step documentation.
- **Memory Integration**: Automatically scans the user's isolated database for historical conversation context when queries mention past discussions.

---

## 3. Database Isolation & Security Model
- **Passwordless Authentication**: Users enter a unique username, generating a signed HMAC token.
- **Database Partitioning**: Each username is hashed into a unique key, provisioning an isolated database file under `./data/users/user_{hash}.json`.
- **End-to-End Encryption**:
  - All chat payloads are encrypted using AES-256-GCM prior to persistence.
  - Encryption keys are derived per user using PBKDF2 with 10,000 iterations.
- **Threat Shield**:
  - Express Rate Limiting (300 requests / 15 minutes).
  - Input/Output sanitization filtering XSS, script injection, and prompt attacks.
  - Helmet HTTP Security Headers.

---

## 4. Multimodal Generation Engine
- **Image Generation**: Powered by FLUX.1-HD and SDXL Turbo endpoints with customizable resolutions and aspect ratios.
- **Audio Generation**: Text-to-Speech synthesis supporting natural voice profiles and MP3 audio downloads.
- **Video Motion Engine**: Text-to-video rendering pipeline delivering animated motion video previews.

---

## 5. Live World Trends Engine
- **Auto-Update Scheduler**: Scrapes and aggregates breaking news every 15 minutes across AI & Technology, Global Business, and Future Science categories.

---

## 6. Legacy Memory — Encrypted Temporal Knowledge Graph
- **Cross-Platform SQLite Adapter** (`server/services/sqliteAdapter.js`): Uses Node's built-in `node:sqlite` (`DatabaseSync`) on Node 22.5+/24 with `sqlite3` fallback.
- **Encrypted Graph Vault** (`./data/users/graph_{hash}.db`): Stores `kg_nodes`, `kg_edges`, and `kg_events` encrypted per user with AES-256-GCM, preserving superseded decisions via `valid_from` / `valid_to` intervals.

---

## 7. Cognitive Pipelines (Nuance, Synthesis, Red-Team & Anticipatory)
- **Nuance Calibration** (`server/services/nuanceEngine.js` + `src/utils/workflowTelemetry.js`): Maps observable pacing/error signals and manual overrides into dynamic system directives.
- **Cross-Domain Synthesis** (`server/services/synthesisEngine.js`): Executes First-Principles → Orthogonal Domain Mapping → Feasibility Audit → Blueprint Synthesis.
- **Red-Team Shadow Auditor** (`server/services/redTeamAuditor.js`): Audits high-stakes outputs for XSS/SQLi/auth/logic issues and optionally runs sandbox smoke verification before final delivery.
- **Anticipatory Reasoning** (`server/services/anticipatoryEngine.js`): Runs post-chat and workspace scans asynchronously and pushes alerts over `/ws/live`.

---

## 8. Ephemeral Sandbox & Bounded Workspace Agency
- **Dual-Driver Sandbox** (`server/services/sandboxEngine.js`): Uses Docker (`--network=none --memory=256m --cpus=0.5`) when present, or an isolated temp-dir subprocess runner with stripped env, static import blocking, and 8s timeout.
- **Bounded Agency** (`server/services/agencyEngine.js`): Enforces `LAF_AGENCY_WORKSPACE` root jail, blocks `.env` / `*.pem` / `data/users/`, executes Tier 1–2 allowlisted checks, and queues Tier 3 mutations behind mandatory Human-in-the-Loop (HITL) approval.

---

## 9. Live Multimodal Symbiosis
- **Debounced Vision Stream** (`src/components/LiveSymbiosisPanel.jsx` + `server/routes/vision.js`): Captures screen/camera frames with canvas pixel-diff gating (>4% delta) and rate-limited Gemini vision analysis.
