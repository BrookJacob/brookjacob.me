/**
 * Firebase Cloud Functions for Hygraph Webhook Relay & Image BlurHash Generation
 * 
 * Provides HTTP endpoints with robust logging and Cloud Secret Manager integration:
 * 1. `hygraphDeployWebhook`: Relays Hygraph publish events to GitHub Actions workflow dispatch.
 * 2. `hygraphBlurhashWebhook`: Downloads print image assets, computes BlurHash strings,
 *    prevents infinite recursion loops, and updates Hygraph Asset records.
 */

const { onRequest, onCall, HttpsError } = require('firebase-functions/v2/https');
const { defineSecret } = require('firebase-functions/params');
const logger = require('firebase-functions/logger');
const sharp = require('sharp');
const { encode } = require('blurhash');
const { getApps, initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
const { getAppCheck } = require('firebase-admin/app-check');

// Initialize Firebase Admin SDK if not already initialized
if (getApps().length === 0) {
  initializeApp();
}
const db = getFirestore();

const { Resend } = require('resend');
const {
  MAX_MEDIA_BYTES,
  verifyOwnerIdentity,
  isOriginAllowed,
  createPickerSession,
  getPickerSession,
  listPickerMediaItems,
  deletePickerSession,
  fetchGoogleMediaBytes,
  exportMediaToGooglePhotos,
} = require('./googlePhotos');

// Define Cloud Secret Manager secret references
const githubPatSecret = defineSecret('GITHUB_PAT');
const hygraphTokenSecret = defineSecret('HYGRAPH_PAT_TOKEN');
const resendApiKeySecret = defineSecret('RESEND_API_KEY');
const resendFromEmailSecret = defineSecret('RESEND_FROM_EMAIL');
const googlePhotosOwnerEmailSecret = defineSecret('GOOGLE_PHOTOS_OWNER_EMAIL');

// Dedicated least-privilege runtime service accounts per function group
const HYGRAPH_SYNC_SA = 'fn-hygraph-sync@brookjacob-6aa1b.iam.gserviceaccount.com';
const SITE_PUBLIC_SA = 'fn-site-public@brookjacob-6aa1b.iam.gserviceaccount.com';
const GOOGLE_PHOTOS_SA = 'fn-google-photos@brookjacob-6aa1b.iam.gserviceaccount.com';

const GITHUB_REPO = process.env.GITHUB_REPO || 'BrookJacob/brookjacob.me';
const HYGRAPH_ENDPOINT = process.env.HYGRAPH_ENDPOINT || 'https://us-west-2.cdn.hygraph.com/content/cmleb20kj014707w90z5k39wb/master';

/**
 * Hygraph Deploy Webhook Relay Function
 */
exports.hygraphDeployWebhook = onRequest(
  { secrets: [githubPatSecret], serviceAccount: HYGRAPH_SYNC_SA },
  async (req, res) => {
  if (req.method !== 'POST') {
    logger.warn('Deploy Webhook received non-POST request:', req.method);
    res.status(405).send('Method Not Allowed');
    return;
  }

  try {
    const payload = req.body || {};
    logger.info('--- HYGRAPH DEPLOY WEBHOOK TRIGGERED ---');
    logger.info('Operation:', payload.operation, 'Stage:', payload.stage, 'Entity ID:', payload.data?.id);

    const githubPat = (githubPatSecret.value() || process.env.GITHUB_PAT || '').trim();
    const githubRepo = (process.env.GITHUB_REPO || GITHUB_REPO).trim();

    if (!githubPat) {
      logger.error('CRITICAL: Missing GITHUB_PAT environment secret.');
      res.status(500).json({ error: 'Missing GITHUB_PAT configuration secret' });
      return;
    }

    logger.info(`Authenticating with PAT (Prefix: ${githubPat.substring(0, 8)}..., Length: ${githubPat.length}, Repo: ${githubRepo})`);

    // Repository Dispatch Endpoint (matches deploy.yml repository_dispatch trigger)
    const githubRepoDispatchUrl = `https://api.github.com/repos/${githubRepo}/dispatches`;
    const githubWorkflowDispatchUrl = `https://api.github.com/repos/${githubRepo}/actions/workflows/deploy.yml/dispatches`;

    logger.info('Dispatching repository_dispatch event to GitHub API:', githubRepoDispatchUrl);

    // Primary Dispatch: Repository Dispatch with event_type hygraph_publish
    let response = await fetch(githubRepoDispatchUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${githubPat}`,
        'Accept': 'application/vnd.github+json',
        'User-Agent': 'Firebase-Hygraph-Relay',
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        event_type: 'hygraph_publish',
        client_payload: { ref: 'main' },
      }),
    });

    // Fallback 1: Try repository_dispatch with token scheme if Bearer returns 401
    if (response.status === 401) {
      logger.warn('Bearer auth returned 401 on repository_dispatch, trying token scheme...');
      response = await fetch(githubRepoDispatchUrl, {
        method: 'POST',
        headers: {
          'Authorization': `token ${githubPat}`,
          'Accept': 'application/vnd.github+json',
          'User-Agent': 'Firebase-Hygraph-Relay',
          'X-GitHub-Api-Version': '2022-11-28',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          event_type: 'hygraph_publish',
          client_payload: { ref: 'main' },
        }),
      });
    }

    // Fallback 2: Try workflow_dispatch endpoint if repository_dispatch fails
    if (!response.ok && response.status !== 204) {
      logger.warn('Repository dispatch returned status', response.status, 'Attempting workflow_dispatch fallback...');
      response = await fetch(githubWorkflowDispatchUrl, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${githubPat}`,
          'Accept': 'application/vnd.github+json',
          'User-Agent': 'Firebase-Hygraph-Relay',
          'X-GitHub-Api-Version': '2022-11-28',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ref: 'main' }),
      });
    }

    if (response.ok || response.status === 204) {
      logger.info('SUCCESS: Triggered GitHub Actions deploy.yml workflow.');
      res.status(200).json({ success: true, message: 'GitHub deployment triggered successfully' });
    } else {
      const errorText = await response.text();
      logger.error('ERROR from GitHub API:', {
        status: response.status,
        statusText: response.statusText,
        acceptedScopes: response.headers.get('x-accepted-oauth-scopes'),
        oauthScopes: response.headers.get('x-oauth-scopes'),
        requestId: response.headers.get('x-github-request-id'),
        errorBody: errorText,
      });
      res.status(response.status).json({ error: 'GitHub API error', status: response.status, details: errorText });
    }
  } catch (error) {
    logger.error('Unhandled Exception in hygraphDeployWebhook:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * Fetches asset details (url, blurhash) directly from Hygraph if not present in webhook payload.
 * 
 * @param {string} assetId - Asset ID in Hygraph.
 * @param {string} [token] - Hygraph PAT Auth Token.
 * @returns {Promise<{ url: string, blurhash: string | null } | null>}
 */
async function fetchHygraphAssetDetails(assetId, token) {
  const query = `
    query GetAsset($id: ID!) {
      asset(where: { id: $id }) {
        id
        url
        blurhash
      }
    }
  `;

  try {
    const headers = { 'Content-Type': 'application/json' };
    const authToken = token || process.env.HYGRAPH_PAT_TOKEN || '';
    if (authToken) {
      headers['Authorization'] = `Bearer ${authToken}`;
    }

    const res = await fetch(HYGRAPH_ENDPOINT, {
      method: 'POST',
      headers,
      body: JSON.stringify({ query, variables: { id: assetId } }),
    });

    const json = await res.json();
    if (json.data?.asset) {
      return json.data.asset;
    }
    logger.warn('Could not find Asset in Hygraph for ID:', assetId, json);
  } catch (err) {
    logger.error('Error fetching Asset details from Hygraph:', err);
  }
  return null;
}

/**
 * Encodes image buffer into a compact BlurHash string using Sharp.
 * 
 * @param {Buffer} buffer - Image file buffer.
 * @returns {Promise<string>} BlurHash string.
 */
async function generateBlurhash(buffer) {
  const { data, info } = await sharp(buffer)
    .raw()
    .ensureAlpha()
    .resize(32, 32, { fit: 'inside' })
    .toBuffer({ resolveWithObject: true });

  return encode(new Uint8ClampedArray(data), info.width, info.height, 4, 4);
}

/**
 * Updates Hygraph Asset with computed BlurHash string via GraphQL Mutation API.
 * 
 * @param {string} assetId - Hygraph Asset ID.
 * @param {string} blurhash - Generated BlurHash string.
 * @param {string} [token] - Hygraph PAT Auth Token.
 */
async function updateHygraphAssetBlurhash(assetId, blurhash, token) {
  const mutation = `
    mutation UpdateAssetBlurhash($id: ID!, $blurhash: String!) {
      updateAsset(where: { id: $id }, data: { blurhash: $blurhash }) {
        id
        blurhash
      }
      publishAsset(where: { id: $id }, to: PUBLISHED) {
        id
      }
    }
  `;

  const headers = { 'Content-Type': 'application/json' };
  const authToken = token || process.env.HYGRAPH_PAT_TOKEN || '';
  if (authToken) {
    headers['Authorization'] = `Bearer ${authToken}`;
  }

  const res = await fetch(HYGRAPH_ENDPOINT, {
    method: 'POST',
    headers,
    body: JSON.stringify({ query: mutation, variables: { id: assetId, blurhash } }),
  });

  const json = await res.json();
  if (json.errors) {
    logger.error('Hygraph updateAsset GraphQL mutation errors:', JSON.stringify(json.errors, null, 2));
  } else {
    logger.info('SUCCESS: Saved and published BlurHash to Hygraph Asset:', assetId, blurhash);
  }
}

/**
 * Hygraph BlurHash Generator Webhook Function with Secret Manager Integration & Recursion Guard
 */
exports.hygraphBlurhashWebhook = onRequest(
  { secrets: [hygraphTokenSecret], serviceAccount: HYGRAPH_SYNC_SA },
  async (req, res) => {
  if (req.method !== 'POST') {
    logger.warn('Blurhash Webhook received non-POST request:', req.method);
    res.status(405).send('Method Not Allowed');
    return;
  }

  try {
    const payload = req.body || {};
    const hygraphToken = hygraphTokenSecret.value() || process.env.HYGRAPH_PAT_TOKEN || '';

    logger.info('--- HYGRAPH BLURHASH WEBHOOK TRIGGERED ---');
    logger.info('Payload Summary:', {
      operation: payload.operation,
      stage: payload.stage,
      model: payload.data?.__typename || 'Unknown',
      entityId: payload.data?.id,
    });

    const data = payload.data || {};
    let assetId = null;
    let imageUrl = null;
    let existingBlurhash = null;

    // 1. Direct ID extraction if payload represents an Asset model directly
    if (data.id) {
      if (data.url || data.__typename === 'Asset' || payload.model === 'Asset') {
        assetId = data.id;
        imageUrl = data.url || null;
        existingBlurhash = data.blurhash;
      }
    }

    // 2. Check nested mainImage / coverImage / image relation fields (Print or Article models)
    const imgField = data.mainImage || data.coverImage || data.image;
    if (imgField) {
      if (typeof imgField === 'object' && !Array.isArray(imgField)) {
        assetId = assetId || imgField.id;
        imageUrl = imageUrl || imgField.url;
        if (existingBlurhash === undefined) existingBlurhash = imgField.blurhash;
      } else if (typeof imgField === 'string') {
        assetId = assetId || imgField;
      }
    }

    // 3. Fallback: If payload.data.id exists and assetId isn't resolved yet, set candidate assetId = data.id
    if (!assetId && data.id) {
      assetId = data.id;
    }

    // 4. Resolve missing image URL or BlurHash state directly from Hygraph GraphQL API
    if (assetId && (!imageUrl || existingBlurhash === undefined)) {
      logger.info('Resolving Asset details directly from Hygraph API for Asset ID:', assetId);
      const fetchedAsset = await fetchHygraphAssetDetails(assetId, hygraphToken);
      if (fetchedAsset) {
        imageUrl = imageUrl || fetchedAsset.url;
        existingBlurhash = fetchedAsset.blurhash;
      }
    }

    if (!assetId || !imageUrl) {
      logger.info('SKIPPED: Payload structure contains no valid image asset URL.', {
        hasData: !!payload.data,
        assetId,
        imageUrl,
        model: payload.model || data.__typename || 'Unknown',
        rawKeys: Object.keys(data),
      });
      res.status(200).json({
        skipped: true,
        reason: 'No valid image URL or Asset ID found in payload structure',
        receivedKeys: Object.keys(data),
      });
      return;
    }

    // RECURSION GUARD: Skip if asset already has a valid BlurHash string
    if (existingBlurhash && existingBlurhash.length > 5) {
      logger.info('SKIPPING: Asset already contains BlurHash. Loop prevention active.', assetId, existingBlurhash);
      res.status(200).json({
        skipped: true,
        reason: 'Blurhash already exists on asset',
        assetId,
        blurhash: existingBlurhash,
      });
      return;
    }

    logger.info('Processing image download for BlurHash generation:', { assetId, imageUrl });

    // Download image stream
    const imageRes = await fetch(imageUrl);
    if (!imageRes.ok) {
      logger.error('ERROR downloading image from CDN:', imageRes.status, imageUrl);
      throw new Error(`Failed to download image: HTTP ${imageRes.status}`);
    }

    const arrayBuffer = await imageRes.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    // Compute BlurHash
    logger.info('Computing BlurHash string via Sharp...');
    const blurhashString = await generateBlurhash(buffer);
    logger.info('BlurHash computed successfully:', blurhashString);

    // Save back to Hygraph CMS
    await updateHygraphAssetBlurhash(assetId, blurhashString, hygraphToken);

    res.status(200).json({
      success: true,
      assetId,
      blurhash: blurhashString,
    });
  } catch (error) {
    logger.error('Unhandled Exception in hygraphBlurhashWebhook:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * Allowed origin rules for CORS protection matching brookjacob.studio and its subdomains.
 */
const ALLOWED_ORIGINS = [
  'https://brookjacob.studio',
  'https://brookjacob.me',
  /https:\/\/.*\.brookjacob\.studio$/,
  /https:\/\/.*\.brookjacob\.me$/,
  /http:\/\/localhost:\d+$/,
];

/**
 * Escapes HTML special characters for safe interpolation inside email templates.
 */
function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * 1. submitContactForm Cloud Function
 * 
 * Callable function for multi-subdomain contact message submissions.
 * Validates, sanitizes payload, enforces App Check security, and writes to `contact_messages`.
 */
exports.submitContactForm = onCall(
  {
    secrets: [resendApiKeySecret, resendFromEmailSecret],
    cors: ALLOWED_ORIGINS,
    serviceAccount: SITE_PUBLIC_SA,
  },
  async (request) => {
  // 1. Security Check: Enforce App Check verification
  if (!request.app) {
    logger.warn('submitContactForm rejected: Missing App Check context');
    throw new HttpsError('failed-precondition', 'App Check verification required.');
  }

  const { senderName, senderEmail, message, sourceSubdomain, printName, printUrl } = request.data || {};

  // 2. Input Validation & Sanitization
  if (!senderName || typeof senderName !== 'string' || senderName.trim().length === 0) {
    throw new HttpsError('invalid-argument', 'Sender name is required.');
  }
  if (!senderEmail || typeof senderEmail !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(senderEmail.trim())) {
    throw new HttpsError('invalid-argument', 'A valid email address is required.');
  }
  if (!message || typeof message !== 'string' || message.trim().length === 0) {
    throw new HttpsError('invalid-argument', 'Message content is required.');
  }

  const cleanName = senderName.trim().slice(0, 150);
  const cleanEmail = senderEmail.trim().toLowerCase().slice(0, 254);
  const cleanMessage = message.trim().slice(0, 5000);
  const cleanSubdomain = (sourceSubdomain && typeof sourceSubdomain === 'string')
    ? sourceSubdomain.trim().toLowerCase().slice(0, 50)
    : 'main';
  const cleanPrintName = (printName && typeof printName === 'string' && printName.trim().length > 0)
    ? printName.trim().slice(0, 200)
    : null;
  const rawPrintUrl = (printUrl && typeof printUrl === 'string') ? printUrl.trim().slice(0, 500) : '';
  const cleanPrintUrl = /^https?:\/\/\S+$/i.test(rawPrintUrl) ? rawPrintUrl : null;

  try {
    // 3. Write to Firestore contact_messages collection
    const docData = {
      sourceSubdomain: cleanSubdomain,
      senderName: cleanName,
      senderEmail: cleanEmail,
      message: cleanMessage,
      createdAt: FieldValue.serverTimestamp(),
      status: 'unread',
    };
    if (cleanPrintName) docData.printName = cleanPrintName;
    if (cleanPrintUrl) docData.printUrl = cleanPrintUrl;

    const docRef = await db.collection('contact_messages').add(docData);

    logger.info(`Contact message created successfully: ${docRef.id} from ${cleanSubdomain} (${cleanEmail})`);

    // 4. Send Dual Email Notifications via Resend API (if RESEND_API_KEY secret is configured)
    const resendApiKey = (resendApiKeySecret.value() || process.env.RESEND_API_KEY || '').trim();
    if (resendApiKey) {
      try {
        const resend = new Resend(resendApiKey);
        const adminEmail = process.env.NOTIFICATION_EMAIL || 'brookjacob@gmail.com';
        const rawFromSecret = (resendFromEmailSecret.value() || process.env.RESEND_FROM_EMAIL || 'onboarding@resend.dev').trim();
        const unquoted = rawFromSecret.replace(/^["']+|["']+$|\r|\n/g, '').trim();

        let cleanFromAddress = 'onboarding@resend.dev';
        const emailMatch = unquoted.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
        if (emailMatch) {
          cleanFromAddress = emailMatch[0];
        } else if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(unquoted)) {
          cleanFromAddress = `notifications@${unquoted}`;
        }

        const adminFromHeader = `Studio Alerts <${cleanFromAddress}>`;
        const senderFromHeader = `Jacob Brook <${cleanFromAddress}>`;

        // Resolve canonical domain and domain-specific copy based on cleanSubdomain
        let domainUrl = 'https://brookjacob.studio';
        let fullSubdomainHost = 'brookjacob.studio';
        let studioSubtitle = 'Printmaking Studio & Web Practice';
        let senderBodyCopy = 'Whether you reached out regarding print edition purchases, custom reduction linocuts, or software engineering projects, I look forward to connecting with you.';
        let footerTitle = 'Jacob Brook Studio';
        let footerText = 'Relief Printmaking & Software Practice';

        if (cleanSubdomain === 'print' || cleanSubdomain === 'printmaker') {
          domainUrl = 'https://printmaker.brookjacob.studio';
          fullSubdomainHost = 'printmaker.brookjacob.studio';
          studioSubtitle = 'Relief Printmaking Studio';
          senderBodyCopy = 'Whether you reached out regarding print edition purchases, custom reduction linocuts, or edition availability, I look forward to connecting with you.';
          footerTitle = 'Jacob Brook Printmaking Studio';
          footerText = 'Relief Printmaking Practice';
        } else if (cleanSubdomain === 'dev' || cleanSubdomain === 'developer') {
          domainUrl = 'https://developer.brookjacob.studio';
          fullSubdomainHost = 'developer.brookjacob.studio';
          studioSubtitle = 'Web Developer Practice';
          senderBodyCopy = 'Whether you reached out regarding full-stack web applications, technical consulting, or software engineering projects, I look forward to connecting with you.';
          footerTitle = 'Jacob Brook Software Practice';
          footerText = 'Software Engineering & Web Systems';
        }

        logger.info(`Resend headers resolved: Admin="${adminFromHeader}", Sender="${senderFromHeader}" (Domain: ${fullSubdomainHost})`);

        const safeName = escapeHtml(cleanName);
        const safeEmail = escapeHtml(cleanEmail);
        const safeMessage = escapeHtml(cleanMessage);
        const safePrintName = cleanPrintName ? escapeHtml(cleanPrintName) : null;
        const safePrintUrl = cleanPrintUrl ? escapeHtml(cleanPrintUrl) : null;

        const adminPrintMetaRows = [
          safePrintName
            ? `<tr><td class="meta-label">Print Name:</td><td><strong>${safePrintName}</strong></td></tr>`
            : '',
          safePrintUrl
            ? `<tr><td class="meta-label">Print Link:</td><td><a href="${safePrintUrl}" style="color: #c85a32; text-decoration: none; word-break: break-all;">${safePrintUrl}</a></td></tr>`
            : '',
        ].join('');

        const senderPrintSection = (safePrintName || safePrintUrl)
          ? `
                    <div style="background: #ffffff; border: 1px solid #e5e2da; padding: 16px 20px; border-radius: 8px; margin: 20px 0; font-family: -apple-system, BlinkMacSystemFont, sans-serif; font-size: 14px; line-height: 1.5;">
                      <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 1px; color: #6b6965; font-weight: 600; margin-bottom: 6px;">Referenced Print</div>
                      ${safePrintName ? `<div style="font-weight: 700; color: #1c1b1a; margin-bottom: 4px;">${safePrintName}</div>` : ''}
                      ${safePrintUrl ? `<div><a href="${safePrintUrl}" style="color: #c85a32; text-decoration: none; word-break: break-all;">${safePrintUrl}</a></div>` : ''}
                    </div>
          `
          : '';

        // A. Dispatch Admin Notification Email to brookjacob@gmail.com
        const adminReplySubject = cleanPrintName
          ? `Re: Print Inquiry — ${cleanPrintName}`
          : `Re: Inquiry from ${fullSubdomainHost}`;

        const adminRes = await resend.emails.send({
          from: adminFromHeader,
          to: adminEmail,
          replyTo: cleanEmail,
          subject: cleanPrintName
            ? `[${fullSubdomainHost.toUpperCase()}] Print Inquiry: ${cleanPrintName} — from ${cleanName}`
            : `[${fullSubdomainHost.toUpperCase()}] Contact Inquiry from ${cleanName}`,
          html: `
            <!DOCTYPE html>
            <html>
              <head>
                <meta charset="utf-8" />
                <style>
                  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f4f3ef; color: #1c1b1a; margin: 0; padding: 24px; }
                  .container { max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 12px; border: 1px solid #e5e2da; overflow: hidden; box-shadow: 0 4px 12px rgba(0,0,0,0.04); }
                  .header { background: #141413; color: #e6e4dd; padding: 24px 32px; text-align: left; }
                  .badge { display: inline-block; background: #c85a32; color: #ffffff; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 1.5px; padding: 4px 10px; border-radius: 4px; margin-bottom: 8px; }
                  .content { padding: 32px; }
                  .meta-table { width: 100%; border-collapse: collapse; margin-bottom: 24px; font-size: 14px; }
                  .meta-table td { padding: 8px 0; border-bottom: 1px solid #f0eee8; }
                  .meta-label { color: #6b6965; font-weight: 600; width: 140px; }
                  .message-box { background: #fbf9f5; border: 1px solid #e5e2da; border-left: 4px solid #c85a32; padding: 20px; border-radius: 6px; font-size: 15px; line-height: 1.6; color: #1c1b1a; white-space: pre-wrap; margin-top: 16px; }
                  .action-btn { display: inline-block; background: #c85a32; color: #ffffff !important; text-decoration: none; padding: 12px 24px; border-radius: 6px; font-size: 13px; font-weight: 600; text-transform: uppercase; letter-spacing: 1px; margin-top: 24px; }
                  .footer { padding: 20px 32px; background: #fbf9f5; border-top: 1px solid #e5e2da; font-size: 12px; color: #6b6965; text-align: center; }
                </style>
              </head>
              <body>
                <div class="container">
                  <div class="header">
                    <span class="badge">${fullSubdomainHost}</span>
                    <h2 style="margin: 4px 0 0 0; font-size: 20px; font-weight: 700;">${safePrintName ? `New Print Inquiry — ${safePrintName}` : 'New Contact Form Submission'}</h2>
                  </div>
                  <div class="content">
                    <table class="meta-table">
                      <tr>
                        <td class="meta-label">Sender Name:</td>
                        <td><strong>${safeName}</strong></td>
                      </tr>
                      <tr>
                        <td class="meta-label">Sender Email:</td>
                        <td><a href="mailto:${safeEmail}" style="color: #c85a32; text-decoration: none;">${safeEmail}</a></td>
                      </tr>
                      ${adminPrintMetaRows}
                      <tr>
                        <td class="meta-label">Subdomain Origin:</td>
                        <td><code>${fullSubdomainHost}</code></td>
                      </tr>
                      <tr>
                        <td class="meta-label">Submission ID:</td>
                        <td><code style="font-size: 12px;">${docRef.id}</code></td>
                      </tr>
                    </table>

                    <div style="font-weight: 600; color: #6b6965; font-size: 13px; text-transform: uppercase; letter-spacing: 1px;">Message Content:</div>
                    <div class="message-box">${safeMessage}</div>

                    <div style="text-align: center;">
                      <a href="mailto:${safeEmail}?subject=${encodeURIComponent(adminReplySubject)}" class="action-btn">Reply to ${safeName} &rarr;</a>
                    </div>
                  </div>
                  <div class="footer">
                    Jacob Brook Studio & Software Practice • Autonomous Firestore System
                  </div>
                </div>
              </body>
            </html>
          `,
        });

        if (adminRes.error) {
          logger.error('Resend error sending admin notification:', JSON.stringify(adminRes.error));
        } else {
          logger.info(`Resend admin notification sent successfully: ${adminRes.data?.id}`);
        }

        // B. Dispatch Professional Receipt / Verification Email to Sender (cleanEmail)
        const senderRes = await resend.emails.send({
          from: senderFromHeader,
          to: cleanEmail,
          replyTo: adminEmail,
          subject: `Message Received — ${studioSubtitle}`,
          html: `
            <!DOCTYPE html>
            <html>
              <head>
                <meta charset="utf-8" />
                <style>
                  body { font-family: Georgia, 'Times New Roman', serif; background-color: #f4f3ef; color: #1c1b1a; margin: 0; padding: 24px; }
                  .container { max-width: 580px; margin: 0 auto; background: #fbf9f5; border-radius: 12px; border: 1px solid #e5e2da; overflow: hidden; box-shadow: 0 4px 12px rgba(0,0,0,0.03); }
                  .header { padding: 36px 36px 20px 36px; border-bottom: 1px solid #e5e2da; text-align: center; }
                  .studio-title { font-size: 18px; font-weight: 700; text-transform: uppercase; letter-spacing: 2px; color: #1c1b1a; margin: 0; }
                  .studio-subtitle { font-family: -apple-system, BlinkMacSystemFont, sans-serif; font-size: 11px; text-transform: uppercase; letter-spacing: 1.5px; color: #c85a32; margin-top: 6px; font-weight: 600; }
                  .content { padding: 36px; font-size: 16px; line-height: 1.7; color: #1c1b1a; }
                  .message-preview { background: #ffffff; border: 1px solid #e5e2da; padding: 20px; border-radius: 8px; font-size: 14px; color: #6b6965; margin: 24px 0; font-family: -apple-system, BlinkMacSystemFont, sans-serif; white-space: pre-wrap; line-height: 1.6; }
                  .signature { margin-top: 32px; pt: 20px; border-top: 1px solid #e5e2da; }
                  .footer { padding: 24px 36px; background: #141413; color: #9e9c96; font-family: -apple-system, BlinkMacSystemFont, sans-serif; font-size: 12px; text-align: center; line-height: 1.6; }
                  .footer a { color: #e07a5f; text-decoration: none; }
                </style>
              </head>
              <body>
                <div class="container">
                  <div class="header">
                    <h1 class="studio-title">Jacob Brook</h1>
                    <div class="studio-subtitle">${studioSubtitle}</div>
                  </div>
                  <div class="content">
                    <p style="margin-top: 0;">Hi ${safeName},</p>
                    <p>
                      Thank you for reaching out through <strong>${fullSubdomainHost}</strong>.
                      I have received your message and will review it shortly.
                    </p>
                    <p>
                      I aim to respond to all inquiries within <strong>1 to 2 business days</strong>.
                    </p>
                    <p>
                      ${senderBodyCopy}
                    </p>
                    ${senderPrintSection}
                    <div style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; font-size: 12px; text-transform: uppercase; letter-spacing: 1px; color: #6b6965; margin-top: 28px; font-weight: 600;">
                      Summary of Your Submitted Message:
                    </div>
                    <div class="message-preview">${safeMessage}</div>

                    <div class="signature">
                      <p style="margin: 0; font-weight: 700;">Warm regards,</p>
                      <p style="margin: 4px 0 0 0; color: #6b6965; font-size: 14px;">Jacob Brook</p>
                    </div>
                  </div>
                  <div class="footer">
                    <p style="margin: 0;"><strong>${footerTitle}</strong> • ${footerText}</p>
                    <p style="margin: 6px 0 0 0;">
                      <a href="${domainUrl}">${fullSubdomainHost}</a>
                    </p>
                  </div>
                </div>
              </body>
            </html>
          `,
        });

        if (senderRes.error) {
          logger.error('Resend error sending sender confirmation receipt:', JSON.stringify(senderRes.error));
        } else {
          logger.info(`Resend sender receipt email sent successfully: ${senderRes.data?.id}`);
        }
      } catch (resendError) {
        logger.error('Error dispatching emails via Resend:', resendError);
        // Message is still safely persisted in Firestore; request succeeds
      }
    } else {
      logger.info('Resend email notifications skipped (RESEND_API_KEY secret not set).');
    }

    return {
      success: true,
      messageId: docRef.id,
    };
  } catch (error) {
    logger.error('Error in submitContactForm Cloud Function:', error);
    throw new HttpsError('internal', 'Unable to submit contact message. Please try again later.');
  }
});

/**
 * 2. castVote Cloud Function
 * 
 * Callable function for anonymous print voting & demand-gauge system.
 * Enforces App Check and Anonymous Auth, checks for duplicate votes via transaction,
 * and atomically increments vote count for 'want_print' votes.
 */
exports.castVote = onCall(
  { cors: ALLOWED_ORIGINS, serviceAccount: SITE_PUBLIC_SA },
  async (request) => {
  // 1. Security Check: Enforce App Check
  if (!request.app) {
    logger.warn('castVote rejected: Missing App Check context');
    throw new HttpsError('failed-precondition', 'App Check verification required.');
  }

  // 2. Security Check: Enforce Auth (Anonymous Auth UID required)
  if (!request.auth || !request.auth.uid) {
    logger.warn('castVote rejected: Unauthenticated call');
    throw new HttpsError('unauthenticated', 'User must be authenticated anonymously to vote.');
  }

  const uid = request.auth.uid;
  const { hygraphId, voteType, votingGroup } = request.data || {};

  // 3. Payload Validation
  if (!hygraphId || typeof hygraphId !== 'string' || hygraphId.trim().length === 0) {
    throw new HttpsError('invalid-argument', 'Target hygraphId is required.');
  }

  if (voteType !== 'want_print' && voteType !== 'pass') {
    throw new HttpsError('invalid-argument', "voteType must be 'want_print' or 'pass'.");
  }

  const cleanHygraphId = hygraphId.trim();

  try {
    // 4. Run Firestore Transaction
    await db.runTransaction(async (transaction) => {
      const voteRef = db.collection('potential_prints').doc(cleanHygraphId).collection('votes').doc(uid);
      const voteDoc = await transaction.get(voteRef);

      // Check if user has already voted
      if (voteDoc.exists) {
        logger.warn(`Duplicate vote attempt by UID ${uid} on print ${cleanHygraphId}`);
        throw new HttpsError('already-exists', 'You have already submitted a vote for this artwork.');
      }

      const printRef = db.collection('potential_prints').doc(cleanHygraphId);
      const printDoc = await transaction.get(printRef);

      // Initialize parent potential_prints document if not created yet
      if (!printDoc.exists) {
        transaction.set(printRef, {
          voteCount: voteType === 'want_print' ? 1 : 0,
          createdAt: FieldValue.serverTimestamp(),
          votingGroup: votingGroup && typeof votingGroup === 'string' ? votingGroup.trim() : null,
        });
      } else if (voteType === 'want_print') {
        transaction.update(printRef, {
          voteCount: FieldValue.increment(1),
        });
      }

      // Record individual vote in subcollection
      transaction.set(voteRef, {
        voteType,
        votedAt: FieldValue.serverTimestamp(),
        votingGroup: votingGroup && typeof votingGroup === 'string' ? votingGroup.trim() : null,
      });
    });

    logger.info(`Vote cast successfully: UID ${uid} voted '${voteType}' on ${cleanHygraphId}`);

    return {
      success: true,
      hygraphId: cleanHygraphId,
      voteType,
    };
  } catch (error) {
    if (error instanceof HttpsError) {
      throw error;
    }
    logger.error('Error in castVote Cloud Function transaction:', error);
    throw new HttpsError('internal', 'Unable to cast vote. Please try again later.');
  }
});

/**
 * Shared CORS + Firebase ID Token + App Check + Owner Email verifier for HTTP onRequest endpoints.
 */
async function authenticateOwnerHttpRequest(req, res, ownerEmail) {
  const origin = req.headers.origin;
  if (origin && isOriginAllowed(origin, ALLOWED_ORIGINS)) {
    res.set('Access-Control-Allow-Origin', origin);
    res.set('Vary', 'Origin');
  }
  res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.set(
    'Access-Control-Allow-Headers',
    'Authorization, Content-Type, X-Firebase-AppCheck, X-Photos-Access-Token, X-File-Name, X-Description, X-Album-Title'
  );
  res.set('Access-Control-Max-Age', '3600');

  if (req.method === 'OPTIONS') {
    res.status(204).send('');
    return null;
  }

  if (origin && !isOriginAllowed(origin, ALLOWED_ORIGINS)) {
    res.status(403).json({ error: 'Origin not allowed.' });
    return null;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return null;
  }

  // 1. Verify App Check token
  const appCheckToken = req.header('X-Firebase-AppCheck') || '';
  let appCheckPresent = false;
  if (appCheckToken) {
    try {
      await getAppCheck().verifyToken(appCheckToken);
      appCheckPresent = true;
    } catch (err) {
      logger.warn('Google Photos HTTP request rejected: Invalid App Check token', err?.message);
    }
  }

  // 2. Verify Firebase Auth ID token
  const authHeader = req.header('Authorization') || '';
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  let decodedAuthToken = null;
  if (idToken) {
    try {
      decodedAuthToken = await getAuth().verifyIdToken(idToken);
    } catch (err) {
      logger.warn('Google Photos HTTP request rejected: Invalid Firebase ID token', err?.message);
    }
  }

  // 3. Enforce owner identity
  const check = verifyOwnerIdentity({
    authToken: decodedAuthToken,
    appCheckPresent,
    ownerEmail,
  });
  if (!check.ok) {
    res.status(check.status).json({ error: check.message, code: check.code });
    return null;
  }

  return check;
}

/**
 * 3. googlePhotosPicker Cloud Function (Callable)
 *
 * Owner-only JSON bridge for Google Photos Picker API session management:
 *   - verifyOwner
 *   - createSession
 *   - getSession
 *   - listItems
 *   - deleteSession
 */
exports.googlePhotosPicker = onCall(
  {
    secrets: [googlePhotosOwnerEmailSecret],
    cors: ALLOWED_ORIGINS,
    serviceAccount: GOOGLE_PHOTOS_SA,
  },
  async (request) => {
    const ownerEmail = (googlePhotosOwnerEmailSecret.value() || process.env.GOOGLE_PHOTOS_OWNER_EMAIL || '').trim();
    const check = verifyOwnerIdentity({
      authToken: request.auth?.token || null,
      appCheckPresent: Boolean(request.app),
      ownerEmail,
    });

    if (!check.ok) {
      logger.warn('googlePhotosPicker rejected:', { code: check.code, reason: check.message });
      throw new HttpsError(check.code, check.message);
    }

    const { action, googleAccessToken, sessionId, maxItemCount, pageSize, pageToken } =
      request.data || {};

    if (action === 'verifyOwner') {
      return { verified: true, email: check.email };
    }

    try {
      switch (action) {
        case 'createSession':
          return await createPickerSession(googleAccessToken, maxItemCount);
        case 'getSession':
          return await getPickerSession(googleAccessToken, sessionId);
        case 'listItems':
          return await listPickerMediaItems(googleAccessToken, sessionId, pageSize, pageToken);
        case 'deleteSession':
          return await deletePickerSession(googleAccessToken, sessionId);
        default:
          throw new HttpsError('invalid-argument', `Unsupported picker action: ${String(action)}`);
      }
    } catch (error) {
      if (error instanceof HttpsError) throw error;
      logger.error(`googlePhotosPicker (${action}) failed:`, error?.message);
      const status = error?.httpStatus;
      if (status === 401 || status === 403) {
        throw new HttpsError('unauthenticated', error.message || 'Google Photos authorization expired.');
      }
      if (status === 400 || status === 404) {
        throw new HttpsError('invalid-argument', error.message || 'Invalid Picker request.');
      }
      throw new HttpsError('internal', error?.message || 'Google Photos Picker request failed.');
    }
  }
);

/**
 * 4. googlePhotosFetchMedia Cloud Function (HTTP Binary Proxy)
 *
 * Owner-only binary proxy that fetches a picked Google Photos media item's bytes
 * from an allowlisted *.googleusercontent.com baseUrl and streams raw image bytes back
 * to avoid browser CORS blocks and JSON base64 bloat.
 */
exports.googlePhotosFetchMedia = onRequest(
  {
    secrets: [googlePhotosOwnerEmailSecret],
    serviceAccount: GOOGLE_PHOTOS_SA,
    memory: '512MiB',
    timeoutSeconds: 60,
  },
  async (req, res) => {
    const ownerEmail = (googlePhotosOwnerEmailSecret.value() || process.env.GOOGLE_PHOTOS_OWNER_EMAIL || '').trim();
    const owner = await authenticateOwnerHttpRequest(req, res, ownerEmail);
    if (!owner) return;

    try {
      const { baseUrl, sizeSuffix, googleAccessToken: bodyToken } = req.body || {};
      const googleAccessToken =
        (typeof bodyToken === 'string' && bodyToken) ||
        req.header('X-Photos-Access-Token') ||
        '';

      const { buffer, contentType } = await fetchGoogleMediaBytes(
        googleAccessToken,
        baseUrl,
        sizeSuffix || '=w4096-h4096'
      );

      res.set('Content-Type', contentType);
      res.set('Cache-Control', 'no-store');
      res.status(200).send(buffer);
    } catch (error) {
      logger.error('googlePhotosFetchMedia failed:', error?.message);
      const status = error?.httpStatus || 400;
      res.status(status >= 400 && status < 600 ? status : 500).json({
        error: error?.message || 'Failed to download Google Photos media.',
      });
    }
  }
);

/**
 * 5. googlePhotosExportMedia Cloud Function (HTTP Binary Upload)
 *
 * Owner-only endpoint that uploads raw PNG/JPEG studio exports to Google Photos
 * using photoslibrary.appendonly and organizes them into an app-created album.
 */
exports.googlePhotosExportMedia = onRequest(
  {
    secrets: [googlePhotosOwnerEmailSecret],
    serviceAccount: GOOGLE_PHOTOS_SA,
    memory: '512MiB',
    timeoutSeconds: 60,
  },
  async (req, res) => {
    const ownerEmail = (googlePhotosOwnerEmailSecret.value() || process.env.GOOGLE_PHOTOS_OWNER_EMAIL || '').trim();
    const owner = await authenticateOwnerHttpRequest(req, res, ownerEmail);
    if (!owner) return;

    try {
      const googleAccessToken = req.header('X-Photos-Access-Token') || '';
      const mimeType = (req.header('Content-Type') || 'image/png').split(';')[0].trim();
      const fileName = decodeURIComponent(req.header('X-File-Name') || 'studio-export.png');
      const description = decodeURIComponent(req.header('X-Description') || '');
      const albumTitle = decodeURIComponent(req.header('X-Album-Title') || '');

      const buffer = Buffer.isBuffer(req.rawBody)
        ? req.rawBody
        : Buffer.isBuffer(req.body)
          ? req.body
          : Buffer.alloc(0);

      if (buffer.byteLength === 0) {
        res.status(400).json({ error: 'No image bytes received.' });
        return;
      }
      if (buffer.byteLength > MAX_MEDIA_BYTES) {
        res.status(413).json({ error: 'Image exceeds the 25 MB upload limit.' });
        return;
      }

      const result = await exportMediaToGooglePhotos(db, googleAccessToken, {
        buffer,
        mimeType,
        fileName,
        description,
        albumTitle,
      });

      logger.info('googlePhotosExportMedia succeeded:', {
        owner: owner.email,
        albumTitle: result.albumTitle,
        fileName: result.fileName,
        bytes: buffer.byteLength,
      });

      res.status(200).json({
        success: true,
        ...result,
      });
    } catch (error) {
      logger.error('googlePhotosExportMedia failed:', error?.message);
      const status = error?.httpStatus || 500;
      res.status(status >= 400 && status < 600 ? status : 500).json({
        error: error?.message || 'Failed to export image to Google Photos.',
      });
    }
  }
);

