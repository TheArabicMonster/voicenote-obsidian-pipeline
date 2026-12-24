'use strict';

const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const ChannelAdapter = require('./base');

const debug = process.env.DEBUG ? (...args) => console.log('[WhatsApp][DEBUG]', ...args) : () => {};

// Débuts exacts des messages envoyés par le bot (voir index.js). Un emoji seul ne suffit pas :
// une note de l'utilisateur peut commencer par « 💡 » ou « ✅ ».
const BOT_REPLY = /^(✍️ Message reçu —|🎙️ Message vocal reçu —|📷 Photo reçue —|✅ Note archivée dans |✅ Catégorie \*|📥 Note (classée|placée) en |💡 L'IA suggère |⚠️ Transcription vide —|⚠️ IA indisponible —|❌ Erreur traitement vocal|❌ Photo non enregistrée|🔗 Lien reçu —|❌ Lien non traité|Proposition suivante :)/u;

class WhatsAppAdapter extends ChannelAdapter {
  /**
   * @param {{ allowedNumber: string, sessionPath?: string, tmpPath?: string }} config
   */
  constructor(config) {
    super();
    this.ownReplies = new Set(); // réponses du bot, à ne pas retraiter en « message à soi-même »
    // config: { allowedNumber, sessionPath, tmpPath }
    this.allowedNumber = config.allowedNumber;
    this.tmpPath = config.tmpPath || path.join(__dirname, '..', 'tmp', 'audio');
    debug('Constructor — allowedNumber=%s tmpPath=%s sessionPath=%s', config.allowedNumber, this.tmpPath, config.sessionPath || '.wwebjs_auth');
    this.client = new Client({
      authStrategy: new LocalAuth({ dataPath: config.sessionPath || '.wwebjs_auth' }),
      puppeteer: {
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
      },
    });
  }

  /**
   * Initialises the WhatsApp client, displays the QR code for pairing,
   * and resolves once the session is ready.
   * @returns {Promise<void>}
   */
  async connect() {
    debug('connect() — démarrage de l\'initialisation du client');
    return new Promise((resolve, reject) => {
      this.client.on('qr', (qr) => {
        debug('Événement qr reçu — longueur=%d', qr.length);
        console.log('\n[WhatsApp] Scanne ce QR code avec ton téléphone secondaire :');
        qrcode.generate(qr, { small: true });
      });

      this.client.on('ready', () => {
        debug('Événement ready — session authentifiée');
        console.log('[WhatsApp] Connecté');
        resolve();
      });

      this.client.on('auth_failure', (msg) => {
        debug('Événement auth_failure — msg=%s', msg);
        console.error('[WhatsApp] Échec d\'authentification:', msg);
        reject(new Error('WhatsApp auth failure: ' + msg));
      });

      this.client.on('disconnected', (reason) => {
        debug('Événement disconnected — reason=%s', reason);
        console.warn('[WhatsApp] Déconnecté:', reason);
        this.emit('disconnected', reason);
      });

      this.client.on('message_create', (msg) => {
        debug(
          'Événement message_create — from=%s to=%s type=%s isStatus=%s hasMedia=%s fromMe=%s id.remote=%s id._serialized=%s',
          msg.from, msg.to, msg.type, msg.isStatus, msg.hasMedia, msg.fromMe,
          msg.id && msg.id.remote, msg.id && msg.id._serialized
        );
        this._onMessage(msg);
      });

      this.client.on('message', (msg) => {
        debug(
          'Événement message (incoming only) — from=%s to=%s type=%s fromMe=%s id.remote=%s author=%s',
          msg.from, msg.to, msg.type, msg.fromMe,
          msg.id && msg.id.remote, msg.author
        );
      });

      this.client.initialize().catch(reject);
    });
  }

  /**
   * Returns true when the incoming message originates from the configured
   * allowed phone number. Handles the optional @c.us suffix and leading '+'.
   * @param {Object} msg - Raw whatsapp-web.js message object
   * @returns {boolean}
   */
  isAuthorized(msg) {
    // Normalize: strip @c.us suffix for comparison if present
    const from = msg.from.replace(/@c\.us$/, '');
    const allowed = this.allowedNumber.replace(/^\+/, '').replace(/\s/g, '');
    const result = from === allowed;
    debug('isAuthorized — from=%s allowed=%s → %s', from, allowed, result);
    return result;
  }

  /**
   * Processes a raw whatsapp-web.js message: authorisation check, type
   * detection, NormalizedMessage construction, and event emission.
   * @param {Object} msg - Raw whatsapp-web.js message object
   */
  async _onMessage(msg) {
    debug('_onMessage — entrée from=%s type=%s hasMedia=%s fromMe=%s body="%s"',
      msg.from, msg.type, msg.hasMedia, msg.fromMe,
      msg.body ? msg.body.slice(0, 80) : '(vide)'
    );

    // ── Authorization + recipient filter ──────────────────────────────────────
    // Check if the message comes from our own account (the allowed number).
    // Then filter by recipient: only accept self-chat, reject groups and others.
    // Self-chat messages are identified by id._serialized ending with "_out"
    // (a protocol-level marker for "notes to self"). Other outgoing @lid messages
    // lack this suffix, so we can reliably distinguish them.
    const fromNumber = msg.from.replace(/@c\.us$/, '');
    const allowed = this.allowedNumber.replace(/^\+/, '').replace(/\s/g, '');
    const isFromSelf = fromNumber === allowed && msg.from.endsWith('@c.us');

    if (isFromSelf) {
      // Reject group messages
      if (msg.to.includes('@g.us')) {
        debug('_onMessage — message ignoré (groupe) to=%s', msg.to);
        return;
      }

      // Reject messages to @c.us contacts other than ourselves
      if (msg.to.endsWith('@c.us') && msg.to.replace(/@c\.us$/, '') !== allowed) {
        debug('_onMessage — message ignoré (envoyé à un autre contact @c.us) to=%s', msg.to);
        return;
      }

      // For @lid recipients: only accept if id._serialized ends with "_out" (self-chat marker)
      if (msg.to.endsWith('@lid')) {
        if (!(await this._isOwnChat(msg.to, allowed))) {
          debug('_onMessage — message ignoré (lid externe, pas du self-chat) to=%s', msg.to);
          return;
        }
      }
    } else {
      console.log('[WhatsApp] message ignoré — non autorisé from=%s allowedNumber=%s', msg.from, this.allowedNumber);
      debug('_onMessage — message ignoré (non autorisé) from=%s', msg.from);
      return;
    }

    // Ignore status messages and group messages
    if (msg.isStatus || msg.from.includes('@g.us')) {
      console.log('[WhatsApp] message ignoré — isStatus=%s isGroup=%s', msg.isStatus, msg.from.includes('@g.us'));
      debug('_onMessage — message ignoré (status=%s group=%s) from=%s', msg.isStatus, msg.from.includes('@g.us'), msg.from);
      return;
    }

    // Réponses du bot : elles arrivent aussi dans la conversation avec soi-même
    if (msg.fromMe && (this.ownReplies.delete(msg.body) || BOT_REPLY.test(msg.body || ''))) return;

    const isPhoto = msg.type === 'image';
    const isVoice = msg.type === 'ptt' || msg.type === 'audio';
    const isText  = msg.type === 'chat';

    debug('_onMessage — classification: isVoice=%s isText=%s type=%s', isVoice, isText, msg.type);

    if (!isVoice && !isText && !isPhoto) {
      debug('_onMessage — type non supporté: %s (types supportés: ptt, audio, chat)', msg.type);
      return;
    }

    if (isVoice) {
      debug('_onMessage — message vocal: duration=%ss hasMedia=%s mimetype=%s',
        msg.duration || '?', msg.hasMedia, msg._data && msg._data.mimetype || '?'
      );
    }

    if (isText) {
      debug('_onMessage — message texte: longueur=%d contenu="%s"',
        (msg.body || '').length,
        (msg.body || '').slice(0, 120)
      );
    }

    debug('_onMessage — message accepté type=%s from=%s timestamp=%s',
      isVoice ? 'voice' : 'text', msg.from, msg.timestamp
    );

    /** @type {import('./base').NormalizedMessage} */
    const normalized = {
      channelId: 'whatsapp',
      from:      msg.from,
      type:      isPhoto ? 'photo' : isVoice ? 'voice' : 'text',
      text:      isText || isPhoto ? (msg.body || '').trim() || null : null,
      audioPath: null,
      reply:      (text) => msg.reply(text),
      replyVoice: (text) => msg.reply(text),
    };

    debug('_onMessage — normalized construit: channelId=%s from=%s type=%s text="%s"',
      normalized.channelId, normalized.from, normalized.type,
      normalized.text !== null ? normalized.text.slice(0, 80) : '(null — voice)'
    );
    debug('_onMessage — émission événement "message"');
    this.emit('message', normalized, msg);
    debug('_onMessage — émission terminée, listeners notifiés');
  }

  /**
   * Downloads the audio payload of a raw whatsapp-web.js voice/audio message
   * to a local temp file and returns its path.
   * @param {Object} rawMsg - Raw whatsapp-web.js message object
   * @returns {Promise<string>} Local path to the downloaded audio file
   */
  async downloadAudio(rawMsg) {
    debug('downloadAudio — début téléchargement pour from=%s type=%s', rawMsg.from, rawMsg.type);
    if (!fs.existsSync(this.tmpPath)) {
      debug('downloadAudio — création du répertoire tmp: %s', this.tmpPath);
      fs.mkdirSync(this.tmpPath, { recursive: true });
    }

    const media = await rawMsg.downloadMedia();
    debug('downloadAudio — media reçu mimetype=%s dataLength=%d', media && media.mimetype, media && media.data ? media.data.length : 0);
    if (!media || !media.data) {
      throw new Error('[WhatsApp] downloadAudio: media data empty');
    }

    const ext = 'ogg';
    const filename = `audio-${uuidv4()}.${ext}`;
    const filePath = path.join(this.tmpPath, filename);

    fs.writeFileSync(filePath, Buffer.from(media.data, 'base64'));
    debug('downloadAudio — fichier écrit: %s', filePath);
    console.log(`[WhatsApp] Audio téléchargé: ${filename}`);

    return filePath;
  }

  /**
   * True when a @lid recipient is our own account (« message à soi-même »).
   * Any doubt means false: messages sent to other people must never be captured.
   */
  async _isOwnChat(lid, allowed) {
    try {
      const [ids] = await this.client.getContactLidAndPhone([lid]);
      if (ids && ids.pn) return ids.pn.replace(/@c\.us$/, '') === allowed;
    } catch (err) {
      debug('_isOwnChat — getContactLidAndPhone: %s', err.message);
    }
    try {
      return (await this.client.getContactById(lid)).isMe === true;
    } catch (err) {
      console.warn('[WhatsApp] Impossible de vérifier le destinataire:', err.message);
      return false;
    }
  }

  /**
   * Downloads the image of a raw whatsapp-web.js message.
   * @returns {Promise<{buffer: Buffer, mime: string}>}
   */
  async downloadPhoto(rawMsg) {
    const media = await rawMsg.downloadMedia();
    if (!media || !media.data) throw new Error('[WhatsApp] downloadPhoto: media data empty');
    return { buffer: Buffer.from(media.data, 'base64'), mime: media.mimetype || 'image/jpeg' };
  }

  /**
   * Sends a plain-text message to a WhatsApp contact or group.
   * @param {string} to - WhatsApp ID (e.g. "33612345678@c.us")
   * @param {string} text
   * @returns {Promise<void>}
   */
  async send(to, text) {
    debug('send — to=%s text="%s"', to, text);
    this.ownReplies.add(text);
    await this.client.sendMessage(to, text);
    debug('send — message envoyé avec succès');
  }
}

module.exports = WhatsAppAdapter;
