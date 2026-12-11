const express = require('express');
const router = express.Router();
const { authMiddleware } = require('../security/authMiddleware');
const {
  ACTION_CATALOG,
  getAllowedRoots,
  proposeAction,
  approveAction,
  rejectAction,
  listActions
} = require('../services/agencyEngine');

function adminOnlyMiddleware(req, res, next) {
  const allowed = (process.env.LAF_ADMIN_USER || 'purushothaman')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (!allowed.includes(String(req.username || '').trim().toLowerCase())) {
    return res.status(403).json({ error: 'Workspace Agency is restricted to the platform administrator.' });
  }
  next();
}

router.use(authMiddleware, adminOnlyMiddleware);

/**
 * GET /api/agency/catalog
 */
router.get('/catalog', (req, res) => {
  res.json({
    success: true,
    workspaceRoots: getAllowedRoots(),
    catalog: ACTION_CATALOG
  });
});

/**
 * GET /api/agency/actions
 */
router.get('/actions', async (req, res) => {
  try {
    const actions = await listActions(req.username, 30);
    res.json({ success: true, actions });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/agency/propose
 */
router.post('/propose', async (req, res) => {
  try {
    const { actionType, params = {}, autoRunSafe = true } = req.body || {};
    const action = await proposeAction({
      username: req.username,
      actionType,
      params,
      autoRunSafe
    });
    res.json({ success: true, action });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * POST /api/agency/approve/:id
 */
router.post('/approve/:id', async (req, res) => {
  try {
    const action = await approveAction(req.username, req.params.id);
    res.json({ success: true, action });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * POST /api/agency/reject/:id
 */
router.post('/reject/:id', async (req, res) => {
  try {
    const ok = await rejectAction(req.username, req.params.id);
    res.json({ success: ok });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

module.exports = router;
