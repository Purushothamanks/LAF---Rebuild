const express = require('express');
const router = express.Router();
const { authMiddleware } = require('../security/authMiddleware');
const { getCapabilities, runInSandbox, runVerifiedCodeLoop } = require('../services/sandboxEngine');

/**
 * GET /api/sandbox/capabilities
 */
router.get('/capabilities', authMiddleware, (req, res) => {
  res.json({
    success: true,
    capabilities: getCapabilities()
  });
});

/**
 * POST /api/sandbox/run
 */
router.post('/run', authMiddleware, async (req, res) => {
  try {
    const { language = 'javascript', code = '', timeoutMs = 8000 } = req.body || {};
    const result = await runInSandbox({ language, code, timeoutMs });
    res.json({
      success: true,
      result
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/sandbox/verify-fix
 */
router.post('/verify-fix', authMiddleware, async (req, res) => {
  try {
    const { language = 'javascript', code = '', customApiKey = '', maxAttempts = 2 } = req.body || {};
    const verified = await runVerifiedCodeLoop({
      language,
      code,
      customApiKey: customApiKey || process.env.GEMINI_API_KEY || '',
      maxAttempts: Math.min(3, Math.max(1, Number(maxAttempts) || 2))
    });
    res.json({
      success: true,
      ...verified
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
