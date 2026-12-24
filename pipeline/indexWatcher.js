'use strict';

const fs = require('fs');
const path = require('path');
const { updateIndex } = require('./vaultWriter');

const TRASH_DIR = '.voicenote-trash';
const CHECKED_LINE = /^- \[x\].*?\[\[([^\]|]+)\|/gim;

/**
 * Return the absolute path to the auto-generated index.md inside the inbox folder.
 *
 * @returns {string}
 */
function getIndexFile() {
    const vaultPath = process.env.VAULT_PATH || '';
    const inboxFolder = process.env.VAULT_INBOX_FOLDER || 'idée-voicenote';
    return path.join(vaultPath, inboxFolder, 'index.md');
}

/**
 * Move a note file to the trash folder, preserving its vault-relative path
 * so the trash mirrors the original category layout.
 *
 * @param {string} id  Vault-relative path (no extension), e.g. "idée-voicenote/Projets/Tech/refactoriser-jwt"
 * @returns {boolean}  Whether a file was actually moved.
 */
function trashNote(id) {
    const vaultPath = process.env.VAULT_PATH || '';
    const src = path.join(vaultPath, `${id}.md`);
    if (!fs.existsSync(src)) return false;

    const dest = path.join(vaultPath, TRASH_DIR, `${id}.md`);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.renameSync(src, dest);
    console.log(`[index-watcher] Idée déplacée en corbeille : ${src} → ${dest}`);
    return true;
}

/**
 * Read index.md, find every checked idea, move its note to the trash, and
 * regenerate the index when at least one note was removed.
 *
 * Checkboxes are always regenerated unchecked by updateIndex(), so a checked
 * box only ever represents a single pending delete instruction — no state to
 * reconcile between runs.
 */
function processIndexFile() {
    const indexFile = getIndexFile();
    if (!fs.existsSync(indexFile)) return;

    const content = fs.readFileSync(indexFile, 'utf8');
    const ids = [...content.matchAll(CHECKED_LINE)].map(m => m[1]);
    if (ids.length === 0) return;

    let moved = 0;
    for (const id of ids) {
        if (trashNote(id)) moved++;
    }

    if (moved > 0) updateIndex();
}

/**
 * Start a periodic watcher that detects idea checkboxes ticked from Obsidian
 * and moves the corresponding notes to the trash.
 *
 * @returns {NodeJS.Timeout}  The interval handle (call clearInterval() to stop).
 */
function startIndexWatcher() {
    const intervalSec = Number(process.env.INDEX_WATCH_INTERVAL_SEC) || 30;
    return setInterval(processIndexFile, intervalSec * 1000);
}

module.exports = { startIndexWatcher, processIndexFile };
