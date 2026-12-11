const express = require('express');
const router = express.Router();
const { authMiddleware } = require('../security/authMiddleware');
const {
  getProactiveInsights,
  dismissProactiveInsight,
  runAnticipatoryCheck
} = require('../services/anticipatoryEngine');

/**
 * GET /api/proactive/insights
 */
router.get('/insights', authMiddleware, (req, res) => {
  const insights = getProactiveInsights(req.username).filter((i) => !i.dismissed);
  res.json({ success: true, insights });
});

/**
 * POST /api/proactive/scan
 */
router.post('/scan', authMiddleware, async (req, res) => {
  try {
    const { recentPrompt = '', customApiKey = '' } = req.body || {};
    const created = await runAnticipatoryCheck({
      username: req.username,
      recentPrompt,
      customApiKey: customApiKey || process.env.GEMINI_API_KEY || '',
      includeWorkspace: true
    });
    const insights = getProactiveInsights(req.username).filter((i) => !i.dismissed);
    res.json({ success: true, newlyCreated: created.length, insights });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/proactive/dismiss
 */
router.post('/dismiss', authMiddleware, (req, res) => {
  const { insightId } = req.body || {};
  const ok = dismissProactiveInsight(req.username, insightId);
  const insights = getProactiveInsights(req.username).filter((i) => !i.dismissed);
  res.json({ success: ok, insights });
});

module.exports = router;
