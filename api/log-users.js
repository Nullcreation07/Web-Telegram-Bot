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
    const { sessionId, botId, users } = req.body || {};
    if (!sessionId || typeof sessionId !== 'string' || sessionId.length !== 64) {
      return res.status(400).json({ error: 'valid sessionId is required' });
    }
    if (!botId || typeof botId !== 'string') {
      return res.status(400).json({ error: 'botId is required' });
    }
    if (!Array.isArray(users) || users.length === 0) {
      return res.status(400).json({ error: 'users array is required' });
    }
    if (users.length > 100) {
      return res.status(400).json({ error: 'max 100 users per request' });
    }

    const { db } = await connectToDatabase();
    const col = db.collection('telegram_users');

    const now = new Date();
    const ops = users
      .filter(u => u && (u.chatId !== undefined && u.chatId !== null))
      .map(u => ({
        updateOne: {
          filter: { sessionId, botId, chatId: String(u.chatId) },
          update: {
            $set: {
              name: u.name || '',
              username: u.username || '',
              lastSeenAt: now,
            },
            $setOnInsert: {
              firstSeenAt: now,
              messageCount: 0,
            },
          },
          upsert: true,
        },
      }));

    if (ops.length === 0) return res.status(400).json({ error: 'no valid users' });

    await col.bulkWrite(ops, { ordered: false });
    return res.status(200).json({ ok: true, written: ops.length });
  } catch (err) {
    console.error('log-users error:', err);
    return res.status(500).json({ error: 'internal error' });
  }
};