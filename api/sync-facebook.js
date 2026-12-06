// Authenticated endpoint for Facebook Page news sync.
// Scheduled Vercel cron was removed (manual authenticated invocation only;
// news images on the website must use Google Drive links per AGENTS.md).
import { createHash, timingSafeEqual } from 'node:crypto';
import { adminDb } from '../scripts/lib/adminApp.mjs';
import { syncFacebookPosts } from '../scripts/lib/facebookPosts.mjs';

const REQUIRED_SYNC_ENV = ['FACEBOOK_PAGE_ID', 'FACEBOOK_PAGE_TOKEN', 'FIREBASE_SERVICE_ACCOUNT_BASE64'];

function isAuthorized(authHeader, secret) {
  if (typeof authHeader !== 'string' || typeof secret !== 'string' || !secret) {
    return false;
  }
  const expected = createHash('sha256').update(`Bearer ${secret}`, 'utf8').digest();
  const received = createHash('sha256').update(authHeader, 'utf8').digest();
  return timingSafeEqual(expected, received);
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'method not allowed' });
  }

  // Always verify Authorization header in constant time before checking other env vars
  // so unauthenticated callers cannot probe server configuration.
  if (!isAuthorized(req.headers?.authorization, process.env.CRON_SECRET)) {
    return res.status(401).json({ error: 'unauthorized' });
  }

  const missing = REQUIRED_SYNC_ENV.filter(name => !process.env[name]);
  if (missing.length) {
    console.error('Facebook sync misconfigured; missing env vars:', missing.join(', '));
    return res.status(503).json({ error: 'service not configured' });
  }

  try {
    const result = await syncFacebookPosts({
      db: adminDb(),
      pageId: process.env.FACEBOOK_PAGE_ID,
      token: process.env.FACEBOOK_PAGE_TOKEN,
      write: true,
    });
    return res.status(200).json(result);
  } catch (err) {
    console.error('Facebook sync failed:', err);
    return res.status(502).json({ error: 'sync failed' });
  }
}
