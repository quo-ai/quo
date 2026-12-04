import { handleAccountDelete, handleMe } from './account.js';
import { handleAuthStart, handleAuthVerify, handleSignOut, handleSignOutEverywhere } from './auth.js';
import { handleBillingConfig, handleCheckout, handleDevComplete, handlePortal, handleStripeWebhook } from './billing.js';
import { handleReferral } from './referrals.js';
import { handleChat } from './chat.js';
import { handleImage } from './images.js';
import { publicCatalog } from './cloudModels.js';
import { countryOf } from './regions.js';
import { errorResponse, HttpError, json } from './http.js';
import { handleCronSyncCleanup } from './syncRetention.js';
import { handleSyncPull, handleSyncPush, handleSyncReset, handleSyncSetup, handleSyncStatus } from './sync.js';

/**
 * The whole API behind one entry point: `handleApi(request, path)` with
 * `path` relative to /api. Web-standard Request → Response, so it runs on
 * the dev server today and on any serverless host later.
 */

type Handler = (request: Request) => Response | Promise<Response>;

const ROUTES: Record<string, Handler> = {
  // Private: the list depends on the visitor's country (server/regions.ts), so no shared cache may keep one copy.
  'GET models': request => json(publicCatalog(countryOf(request)), 200, { 'cache-control': 'private, max-age=300' }),
  'GET me': handleMe,
  'POST account/delete': handleAccountDelete,
  'POST auth/start': handleAuthStart,
  'POST auth/verify': handleAuthVerify,
  'POST auth/signout': handleSignOut,
  'POST auth/signout-all': handleSignOutEverywhere,
  'POST chat': handleChat,
  'POST image': handleImage,
  'GET billing/config': handleBillingConfig,
  'POST billing/checkout': handleCheckout,
  'GET billing/dev-complete': handleDevComplete,
  'POST billing/portal': handlePortal,
  'POST stripe/webhook': handleStripeWebhook,
  'GET referral': handleReferral,
  'GET cron/sync-cleanup': handleCronSyncCleanup,
  'GET sync/status': handleSyncStatus,
  'POST sync/setup': handleSyncSetup,
  'GET sync/pull': handleSyncPull,
  'POST sync/push': handleSyncPush,
  'POST sync/reset': handleSyncReset,
};

export async function handleApi(request: Request, path: string): Promise<Response> {
  const route = ROUTES[`${request.method} ${path.replace(/^\/+|\/+$/g, '')}`];
  try {
    if (!route) throw new HttpError(404, 'not_found', 'Not found.');
    // State-changing requests must come from this site (CSRF guard; the
    // Stripe webhook is server-to-server and signed instead).
    if (request.method !== 'GET' && request.method !== 'HEAD' && path !== 'stripe/webhook') {
      const site = request.headers.get('sec-fetch-site');
      if (site && site !== 'same-origin' && site !== 'none') throw new HttpError(403, 'forbidden', 'Cross-site request blocked.');
    }
    return await route(request);
  } catch (error) {
    return errorResponse(error);
  }
}
