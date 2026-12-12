const express = require('express');
const router = express.Router();
const { authMiddleware } = require('../security/authMiddleware');
const { analyzeLiveFrame } = require('../services/visionStreamEngine');

/**
 * POST /api/vision/analyze-frame
 */
router.post('/analyze-frame', authMiddleware, async (req, res) => {
  try {
    const {
      imageBase64,
      mimeType = 'image/jpeg',
      source = 'screen',
      userNote = '',
      question = '',
      recentObservations = [],
      customApiKey = ''
    } = req.body || {};

    const result = await analyzeLiveFrame({
      username: req.username,
      imageBase64,
      mimeType,
      source,
      userNote,
      question,
      recentObservations,
      customApiKey: customApiKey || process.env.GEMINI_API_KEY || ''
    });

    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
