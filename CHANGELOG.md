# CHANGELOG - LAF ("Look At Future")

## [1.3.0] - 2026-12-11

### Added
- **True Native Multimodal Symbiosis (#1)**: Added `LiveSymbiosisPanel.jsx` (`getDisplayMedia` / `getUserMedia` with offscreen canvas luma pixel-diff debouncing) and backend `server/services/visionStreamEngine.js` + `POST /api/vision/analyze-frame`. Updated `firebase.json` `Permissions-Policy` to enable `camera=(self), microphone=(self), display-capture=(self)`.
- **Deep Contextual Sandbox Integration (#2)**: Added dual-driver ephemeral backend execution (`server/services/sandboxEngine.js`, `server/routes/sandbox.js`) supporting Docker when installed and an isolated temp-directory Node.js / Python runner fallback with stripped `env`, static dangerous-import guards, 8s timeouts, and AI self-healing (`runVerifiedCodeLoop`). Integrated **Backend Run** and **Verify & Fix** controls into `AgentSandbox.jsx`.
- **Advanced Anticipatory Reasoning (#3)**: Added `server/services/anticipatoryEngine.js`, `server/routes/proactive.js`, non-blocking post-chat hooks in `server/routes/chat.js`, WebSocket push notifications (`/ws/live` in `server/index.js`), and the **Insights** drawer in `ChatView.jsx`.
- **Cross-Domain Synthesis Engine (#4)**: Added 4-stage polymath pipeline (`server/services/synthesisEngine.js`) toggleable via **Synthesis** in `ChatView.jsx`.
- **Emotional Intelligence & Nuance Calibration (#5)**: Added `src/utils/workflowTelemetry.js` and `server/services/nuanceEngine.js` classifying workflow pacing (`urgent_debug`, `stressed`, `exploratory_flow`, `deep_design`) with manual override (`Auto | Urgent | Deep | Creative`).
- **Legacy Memory — Encrypted Temporal Knowledge Graph (#6)**: Added `server/services/sqliteAdapter.js` (Node built-in `node:sqlite` with `sqlite3` fallback), `server/services/knowledgeGraph.js`, `server/routes/memoryGraph.js`, and the **Legacy Knowledge Graph** tab in `MemoryVault.jsx` with AES-256-GCM encryption and `valid_from` / `valid_to` temporal superseding.
- **Self-Correction & Red-Teaming Shadow Auditor (#7)**: Added `server/services/redTeamAuditor.js` checking static XSS/SQLi/CORS patterns, optional sandbox execution, and adversarial patch passes, surfaced with verification badges in `ChatView.jsx`.
- **Bounded Workspace Agency (#8)**: Added root-jailed tiered action engine (`server/services/agencyEngine.js`, `server/routes/agency.js`, `AgencyPanel.jsx`) with autonomous Tier 1–2 checks and mandatory HITL approval queue + encrypted SQLite audit logs for Tier 3 operations.
- **Automated Test Suite**: Added `server/tests/coreModules.test.js` and `server/tests/apiSmoke.test.js` (`npm test` / `node --test`).

## [1.0.0] - 2026-08-02

### Added
- **Product Branding**: Established identity LAF ("Look At the Future") with official logo `https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcRgPneYG2HNT8jsgsviQT-3j0Mj4tN_xUqwl9a9KYP9YE5Bu8TVGPXSLDI&s=10`.
- **Fast Reasoning AI Engine**: Multi-provider fallback router (Llama 3.2 / Qwen 2.5 / Gemini 1.5 Flash) with smart conciseness formatting (concise by default, detailed on demand).
- **Passwordless Username Authentication**: Instant session initialization and DB mounting via username string.
- **Isolated User Database**: Per-user AES-256 encrypted storage (`./data/users/user_{hash}.json`) with historical context recall ("What did we talk about last week?").
- **Multimodal Creation Studio**:
  - Image generator (FLUX.1-HD / SDXL).
  - Text-To-Speech audio synthesizer.
  - AI video motion generator.
- **World Trends Auto-Updater**: Real-time news scraper updating breaking world intelligence every 15 minutes.
- **Cyberpunk Glassmorphic UI**: High-end futuristic visual styling, dark theme, responsive navigation for desktop and mobile.
- **Security Shield**: Threat detection, prompt injection defense, rate limiting, and HTTP security headers.
- **AWS SSH Deployment & Docker Engine**: Automated containerized deployment pipeline.
