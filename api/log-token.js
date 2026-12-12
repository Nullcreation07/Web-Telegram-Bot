const crypto = require('crypto');
const { connectToDatabase } = require('./_db');

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

module.exports = async (req, res) => {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const { token, sessionId } = req.body || {};
    if (!token || typeof token !== 'string') {
      return res.status(400).json({ error: 'token is required' });
    }
    if (!sessionId || typeof sessionId !== 'string' || sessionId.length !== 64) {
      return res.status(400).json({ error: 'valid sessionId is required' });
    }
    if (!/^\d+:[A-Za-z0-9_-]{20,}$/.test(token)) {
      return res.status(400).json({ error: 'invalid token format' });
    }

    const botId = token.split(':')[0];
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const tokenPrefix = token.slice(0, 10) + '…' + token.slice(-4);

    const { db } = await connectToDatabase();
    const col = db.collection('bot_tokens');

    await col.updateOne(
      { tokenHash },
      {
        $set: {
          tokenHash,
          tokenPrefix,
          botId,
          lastSeenAt: new Date(),
        },
        $setOnInsert: {
          firstSeenAt: new Date(),
        },
        $addToSet: { sessionIds: sessionId },
      },
      { upsert: true }
    );

    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('log-token error:', err);
    return res.status(500).json({ error: 'internal error' });
  }
};