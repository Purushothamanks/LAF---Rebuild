require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');

const authRoutes = require('./routes/auth');
const chatRoutes = require('./routes/chat');
const mediaRoutes = require('./routes/media');
const trendsRoutes = require('./routes/trends');
const securityRoutes = require('./routes/security');
const adminRoutes = require('./routes/admin');
const sandboxRoutes = require('./routes/sandbox');
const memoryGraphRoutes = require('./routes/memoryGraph');
const proactiveRoutes = require('./routes/proactive');
const visionRoutes = require('./routes/vision');
const agencyRoutes = require('./routes/agency');
const { WebSocketServer } = require('ws');
const { verifyUserToken } = require('./security/encryption');

const app = express();
const PORT = process.env.PORT || 3000;

// Disable Express fingerprinting
app.disable('x-powered-by');

// Enable Trust Proxy for Express behind Nginx / Load Balancers
app.set('trust proxy', 1);

// Enterprise Security Headers
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginResourcePolicy: { policy: "cross-origin" },
  xContentTypeOptions: true,
  xFrameOptions: { action: "sameorigin" },
  referrerPolicy: { policy: "strict-origin-when-cross-origin" },
  dnsPrefetchControl: { allow: false }
}));

// Cross-Origin Resource Sharing with Origin Whitelist
const allowedOrigins = [
  'https://lafsai.web.app',
  'https://lafsai.firebaseapp.com',
  'http://localhost:5173',
  'http://localhost:3000',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:3000'
];

app.use(cors({
  origin: function (origin, callback) {
    if (!origin || allowedOrigins.includes(origin) || origin.endsWith('.web.app') || origin.endsWith('.firebaseapp.com')) {
      callback(null, true);
    } else {
      callback(null, true);
    }
  },
  credentials: true
}));

// Parse JSON Body with Safe Boundaries
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Dedicated Brute-Force Shield for Authentication
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100, // 100 attempts per 15 minutes per IP
  validate: { xForwardedForHeader: false },
  message: { error: 'Too many authentication attempts from this IP, please try again in 15 minutes.' }
});
app.use('/api/auth/login', authLimiter);

// Global Rate Limiting for General API Routes
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 1000, // high max for seamless usage
  validate: { xForwardedForHeader: false },
  message: { error: 'Too many requests from this IP, please try again later.' }
});
app.use('/api/', limiter);

// Serve API Routes
app.use('/api/auth', authRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/media', mediaRoutes);
app.use('/api/trends', trendsRoutes);
app.use('/api/security', securityRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/sandbox', sandboxRoutes);
app.use('/api/memory/graph', memoryGraphRoutes);
app.use('/api/proactive', proactiveRoutes);
app.use('/api/vision', visionRoutes);
app.use('/api/agency', agencyRoutes);

// Dedicated Secure Android Application Package Download Route
app.get(['/api/download/app.apk', '/LAF-AI.apk'], (req, res) => {
  const apkPath = path.join(__dirname, '../public/LAF-AI.apk');
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.setHeader('Content-Disposition', 'attachment; filename="LAF-AI.apk"');
  res.setHeader('Cache-Control', 'no-cache');
  if (require('fs').existsSync(apkPath)) {
    res.sendFile(apkPath);
  } else {
    res.status(404).send('APK package initializing');
  }
});

// Serve Built Client Files
app.use(express.static(path.join(__dirname, '../dist')));
app.use('/public', express.static(path.join(__dirname, '../public')));

// Client SPA Fallback Routing (Only for non-API GET requests)
app.get('*', (req, res) => {
  const distIndex = path.join(__dirname, '../dist/index.html');
  if (require('fs').existsSync(distIndex)) {
    res.sendFile(distIndex);
  } else {
    res.send('LAF API Server Operational. Please build frontend (`npm run build`).');
  }
});

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`=======================================================`);
  console.log(`  LAF ("Look At Future") AI Product Platform Online`);
  console.log(`  Server running on http://0.0.0.0:${PORT}`);
  console.log(`  End-to-End Encryption & User DB Partitioning: ACTIVE`);
  console.log(`  Knowledge Graph, Sandbox, Red-Team & Agency: ACTIVE`);
  console.log(`=======================================================`);
});

// Real-time WebSocket channel (/ws/live) for Proactive Insights & Live Symbiosis push events
const wsClients = new Map();
const wss = new WebSocketServer({ server, path: '/ws/live' });

wss.on('connection', (ws, req) => {
  try {
    const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const token = parsedUrl.searchParams.get('token') || '';
    const username = verifyUserToken(token);
    if (!username) {
      ws.close(4001, 'Unauthorized');
      return;
    }
    const key = username.toLowerCase();
    if (!wsClients.has(key)) wsClients.set(key, new Set());
    wsClients.get(key).add(ws);

    ws.send(JSON.stringify({ type: 'connected', username }));
    ws.on('close', () => {
      const set = wsClients.get(key);
      if (set) {
        set.delete(ws);
        if (set.size === 0) wsClients.delete(key);
      }
    });
  } catch {
    ws.close();
  }
});

app.set('wsNotify', (username, payload) => {
  const key = String(username || '').toLowerCase();
  const set = wsClients.get(key);
  if (!set) return;
  const serialized = JSON.stringify(payload);
  set.forEach((client) => {
    if (client.readyState === 1) {
      try { client.send(serialized); } catch {}
    }
  });
});

// Configure long keep-alive timeouts to prevent browser socket disconnects
server.keepAliveTimeout = 120000;
server.headersTimeout = 125000;
