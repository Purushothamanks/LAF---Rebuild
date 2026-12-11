const express = require('express');
const router = express.Router();
const { authMiddleware } = require('../security/authMiddleware');
const {
  getFullGraph,
  upsertKnowledgeBatch,
  deleteGraphNode,
  clearUserGraph
} = require('../services/knowledgeGraph');

/**
 * GET /api/memory/graph
 */
router.get('/', authMiddleware, async (req, res) => {
  try {
    const graph = await getFullGraph(req.username, { includeSuperseded: true });
    res.json({ success: true, ...graph });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/memory/graph/node
 */
router.post('/node', authMiddleware, async (req, res) => {
  try {
    const { kind = 'tech', label, summary, confidence = 0.9, edges = [] } = req.body || {};
    if (!label || !String(label).trim()) {
      return res.status(400).json({ error: 'Node label is required.' });
    }
    const result = await upsertKnowledgeBatch(req.username, {
      nodes: [{ kind, label: String(label).trim(), summary: summary || label, confidence }],
      edges: Array.isArray(edges) ? edges : []
    });
    const graph = await getFullGraph(req.username, { includeSuperseded: true });
    res.json({ success: true, ...result, ...graph });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * DELETE /api/memory/graph/node/:id
 */
router.delete('/node/:id', authMiddleware, async (req, res) => {
  try {
    await deleteGraphNode(req.username, req.params.id);
    const graph = await getFullGraph(req.username, { includeSuperseded: true });
    res.json({ success: true, ...graph });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * DELETE /api/memory/graph
 */
router.delete('/', authMiddleware, async (req, res) => {
  try {
    await clearUserGraph(req.username);
    res.json({ success: true, nodes: [], edges: [], events: [] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
