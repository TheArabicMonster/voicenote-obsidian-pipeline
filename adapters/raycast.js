'use strict';

const http = require('http');
const crypto = require('crypto');
const ChannelAdapter = require('./base');

/**
 * HTTP entry point for the Raycast channel.
 *
 * Unlike WhatsApp/Telegram, Raycast is a one-shot client running on the user's
 * macOS machine: it POSTs a note to this server and gets an immediate 202
 * (fire-and-forget). There is no back-and-forth, so the category-approval flow
 * (OUI/NON) does not apply — notes with a suggested new category are filed
 * straight to the inbox by the pipeline (see index.js runAIPipeline).
 *
 * Authentication is a shared bearer token compared in constant time.
 */
class RaycastAdapter extends ChannelAdapter {
  /**
   * @param {{ host?: string, port?: number, token: string }} config
   */
  constructor(config) {
    super();
    this.host = config.host || '127.0.0.1';
    this.port = config.port || 8787;
    this.token = config.token;
    this.server = null;
  }

  /**
   * Constant-time comparison of the request's bearer token against the
   * configured one. `crypto.timingSafeEqual` throws on length mismatch, so a
   * length check guards it (and a mismatched length is a failed auth anyway).
   * @param {string|undefined} authHeader - Value of the Authorization header
   * @returns {boolean}
   */
  isAuthorized(authHeader) {
    if (!this.token || typeof authHeader !== 'string') return false;
    const prefix = 'Bearer ';
    if (!authHeader.startsWith(prefix)) return false;
    const provided = Buffer.from(authHeader.slice(prefix.length));
    const expected = Buffer.from(this.token);
    if (provided.length !== expected.length) return false;
    return crypto.timingSafeEqual(provided, expected);
  }

  /**
   * Read and JSON-parse the request body (capped to guard against abuse).
   * @param {http.IncomingMessage} req
   * @returns {Promise<object>}
   */
  _readJsonBody(req) {
    return new Promise((resolve, reject) => {
      let raw = '';
      let tooLarge = false;
      req.on('data', (chunk) => {
        raw += chunk;
        if (raw.length > 1_000_000) {
          tooLarge = true;
          req.destroy();
        }
      });
      req.on('end', () => {
        if (tooLarge) return reject(new Error('payload too large'));
        try {
          resolve(raw ? JSON.parse(raw) : {});
        } catch (err) {
          reject(err);
        }
      });
      req.on('error', reject);
    });
  }

  /**
   * Start the HTTP server and route incoming requests.
   * @returns {Promise<void>}
   */
  async connect() {
    this.server = http.createServer((req, res) => this._handleRequest(req, res));

    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(this.port, this.host, () => {
        this.server.removeListener('error', reject);
        console.log(`[Raycast] HTTP en écoute sur ${this.host}:${this.port}`);
        resolve();
      });
    });
  }

  /**
   * @param {http.IncomingMessage} req
   * @param {http.ServerResponse} res
   */
  async _handleRequest(req, res) {
    const url = (req.url || '').split('?')[0];

    // Health check — no auth (useful to test the tunnel / Caddy)
    if (req.method === 'GET' && url === '/health') {
      return this._json(res, 200, { ok: true });
    }

    if (url !== '/note') {
      return this._json(res, 404, { error: 'not found' });
    }
    if (req.method !== 'POST') {
      return this._json(res, 405, { error: 'method not allowed' });
    }

    if (!this.isAuthorized(req.headers['authorization'])) {
      return this._json(res, 401, { error: 'unauthorized' });
    }

    let body;
    try {
      body = await this._readJsonBody(req);
    } catch {
      return this._json(res, 400, { error: 'invalid JSON body' });
    }

    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text) {
      return this._json(res, 400, { error: 'field "text" is required' });
    }

    /** @type {import('./base').NormalizedMessage} */
    const normalized = {
      channelId: 'raycast',
      from: crypto.randomUUID(),
      type: 'text',
      text,
      interactive: false,
      audioPath: null,
      reply: async () => {},
      replyVoice: async () => {},
    };

    // Fire-and-forget: acknowledge immediately, let the pipeline run async.
    this.emit('message', normalized, null);
    return this._json(res, 202, { status: 'queued' });
  }

  /**
   * @param {http.ServerResponse} res
   * @param {number} status
   * @param {object} payload
   */
  _json(res, status, payload) {
    const body = JSON.stringify(payload);
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(body);
  }

  /**
   * Pipeline replies (acks / results) have nowhere to go — the HTTP response was
   * already sent (202). Log them server-side to keep the ChannelAdapter contract
   * without breaking runAIPipeline.
   * @param {string} to
   * @param {string} text
   * @returns {Promise<void>}
   */
  async send(to, text) {
    console.log(`[Raycast] (${to}) ${text}`);
  }

  /**
   * Audio is not supported for this MVP (text only).
   * @returns {Promise<never>}
   */
  async downloadAudio() {
    throw new Error('Raycast: audio non supporté');
  }

  /**
   * Stop the HTTP server (called by the shutdown handler in index.js).
   * @returns {Promise<void>}
   */
  async disconnect() {
    if (!this.server) return;
    await new Promise((resolve) => this.server.close(() => resolve()));
    console.log('[Raycast] HTTP arrêté');
  }
}

module.exports = RaycastAdapter;
