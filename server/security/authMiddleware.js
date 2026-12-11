const { verifyUserToken } = require('./encryption');

/**
 * Shared Bearer token verification middleware for all protected LAF API routes.
 */
function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.replace('Bearer ', '').trim();
  const username = verifyUserToken(token);

  if (!username) {
    return res.status(401).json({ error: 'Unauthorized user session. Please enter your username.' });
  }

  req.username = username;
  next();
}

module.exports = { authMiddleware };
