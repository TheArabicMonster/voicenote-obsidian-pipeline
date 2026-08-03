const fs = require('fs');
const path = require('path');

/**
 * Slugify a title without external dependencies.
 * Lowercases, strips diacritics, replaces non-alphanumeric runs with hyphens,
 * trims leading/trailing hyphens, and caps at 60 characters.
 *
 * @param {string} text
 * @returns {string}
 */
function slugify(text) {
    return text
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 60);
}

/**
 * Format a Date as ISO 8601 without milliseconds.
 *
 * @param {Date} date
 * @returns {string}
 */
function formatDateISO(date) {
    const pad = n => String(n).padStart(2, '0');
    return (
        date.getFullYear() +
        '-' + pad(date.getMonth() + 1) +
        '-' + pad(date.getDate()) +
        'T' + pad(date.getHours()) +
        ':' + pad(date.getMinutes()) +
        ':' + pad(date.getSeconds())
    );
}

/**
 * Determine whether the message source is a voice note or plain text based on
 * the source identifier convention: "<channel>-vocal" | "<channel>-texte".
 *
 * @param {string} source  e.g. "telegram-vocal" or "whatsapp-texte"
 * @returns {"vocal"|"texte"}
 */
function sourceType(source) {
    return source && source.endsWith('-vocal') ? 'vocal' : 'texte';
}

/**
 * Normalize a tag so Obsidian can parse it as a single tag token.
 * Trims, strips leading '#', and replaces internal whitespace runs with hyphens
 * (e.g. "interface web" → "interface-web").
 *
 * @param {string} tag
 * @returns {string}
 */
function normalizeTag(tag) {
    return String(tag || '')
        .trim()
        .replace(/^#+/, '')
        .replace(/\s+/g, '-');
}

/**
 * Build the YAML frontmatter block for a note.
 *
 * @param {object} noteData
 * @param {string} categoryPath
 * @param {Date}   date
 * @returns {string}
 */
function buildFrontmatter(noteData, categoryPath, date) {
    const { source, tags = [], priorite = 'normale', raisonnement, categorie_suggeree } = noteData;
    const isInbox = categoryPath === INBOX_FOLDER;

    const effectiveTags = (isInbox ? ['a-classer'] : tags)
        .map(normalizeTag)
        .filter(Boolean);
    const statut = isInbox ? 'a-classer' : 'nouveau';

    const tagsFormatted = '[' + effectiveTags.map(t => t).join(', ') + ']';

    let frontmatter = '---\n';
    frontmatter += `date: ${formatDateISO(date)}\n`;
    frontmatter += `source: ${source || 'unknown'}\n`;
    frontmatter += `categorie: ${categoryPath}\n`;
    frontmatter += `tags: ${tagsFormatted}\n`;
    frontmatter += `priorite: ${priorite}\n`;
    frontmatter += `statut: ${statut}\n`;
    if (raisonnement) {
        frontmatter += `raisonnement_ia: "${raisonnement.replace(/"/g, '\\"')}"\n`;
    }
    if (isInbox && categorie_suggeree) {
        frontmatter += `categorie_suggeree: ${categorie_suggeree}\n`;
    }
    frontmatter += '---';
    return frontmatter;
}

/**
 * Build the Markdown body of a note.
 *
 * @param {object} noteData
 * @returns {string}
 */
function buildBody(noteData, categoryPath) {
    const { titre, contenu, rawText, source } = noteData;
    const type = sourceType(source);
    const isInbox = categoryPath === INBOX_FOLDER;

    const originalLabel = (type === 'vocal' || isInbox)
        ? '*Transcription originale :*'
        : '*Message original :*';

    return `# ${titre}\n\n${contenu}\n\n---\n${originalLabel} "${rawText}"`;
}

const INBOX_FOLDER = process.env.VAULT_INBOX_FOLDER || 'idée-voicenote';
const INBOX_AGGREGATE_FILE = 'Sans titre.md';

/**
 * Append an idea entry to the single aggregate file used for the inbox folder.
 * Format: a level-2 heading with title, date+source line, content, original text.
 */
function appendToAggregateNote(noteData, categoryPath, now) {
    const vaultPath = process.env.VAULT_PATH || '';
    const destDir = path.join(vaultPath, categoryPath);
    fs.mkdirSync(destDir, { recursive: true });

    const filePath = path.join(destDir, INBOX_AGGREGATE_FILE);

    const pad = n => String(n).padStart(2, '0');
    const dateStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;

    const { titre, contenu, rawText, source, priorite = 'normale', tags = [] } = noteData;
    const type = sourceType(source);
    const originalLabel = type === 'vocal' ? '*Transcription :*' : '*Message :*';
    const normalizedTags = tags.map(normalizeTag).filter(Boolean);
    const tagsStr = normalizedTags.length > 0 ? ` · ${normalizedTags.join(', ')}` : '';

    const entry = `\n## ${titre}\n> ${dateStr} · ${source || 'unknown'} · ${priorite}${tagsStr}\n\n${contenu}\n\n${originalLabel} "${rawText}"\n\n---`;

    fs.appendFileSync(filePath, entry, 'utf8');
    console.log(`[vault] Idée ajoutée à : ${filePath}`);

    return filePath;
}

/**
 * Write a Markdown note into the Obsidian vault.
 * Notes going to the inbox folder are appended to a single aggregate file.
 * Category notes use the slugified title as filename (no date prefix).
 *
 * @param {object} noteData
 *   @property {string}   titre               Note title
 *   @property {string}   contenu             AI-reformulated content
 *   @property {string}   rawText             Original transcription / message
 *   @property {string}   source              Channel identifier, e.g. "telegram-vocal"
 *   @property {string[]} [tags]              Array of tag strings
 *   @property {string}   [priorite]          Priority level (default: "normale")
 *   @property {string}   [raisonnement]      AI reasoning for category choice
 *   @property {string}   [categorie_suggeree] Suggested category when filing to _Inbox
 * @param {string} categoryPath  Vault-relative path such as "Projets/Tech" or "idée-voicenote"
 * @returns {string} Absolute path of the written file
 */
function writeNote(noteData, categoryPath) {
    const vaultPath = process.env.VAULT_PATH || '';
    const now = new Date();

    // Inbox folder → append to single aggregate file instead of one file per note
    if (categoryPath === INBOX_FOLDER) {
        return appendToAggregateNote(noteData, categoryPath, now);
    }

    // Build filename: slug.md (no date prefix)
    const slug = slugify(noteData.titre || 'note');
    const filename = `${slug}.md`;

    // Resolve and ensure destination directory exists (under INBOX_FOLDER)
    const destDir = path.join(vaultPath, INBOX_FOLDER, categoryPath);
    fs.mkdirSync(destDir, { recursive: true });

    const filePath = path.join(destDir, filename);

    // Assemble note content
    const frontmatter = buildFrontmatter(noteData, categoryPath, now);
    const body = buildBody(noteData, categoryPath);
    const content = `${frontmatter}\n\n${body}\n`;

    fs.writeFileSync(filePath, content, 'utf8');
    console.log(`[vault] Note écrite : ${filePath}`);

    updateIndex();

    return filePath;
}

// ── Index generation ────────────────────────────────────────────────────────

const PRIO_EMOJI = { haute: '🔴', normale: '🔵', basse: '⚪' };

function listMdFiles(dir) {
    const results = [];
    if (!fs.existsSync(dir)) return results;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
        const fp = path.join(dir, entry.name);
        if (entry.isDirectory()) results.push(...listMdFiles(fp));
        else if (entry.name.endsWith('.md')) results.push(fp);
    }
    return results;
}

function parseFrontmatter(filePath) {
    try {
        const raw = fs.readFileSync(filePath, 'utf8');
        const fmMatch = raw.match(/^---\n([\s\S]*?)\n---/);
        if (!fmMatch) return null;
        const out = {};
        for (const line of fmMatch[1].split('\n')) {
            const m = line.match(/^(\w+):\s*(.+)$/);
            if (!m) continue;
            let val = m[2];
            if (val.startsWith('[') && val.endsWith(']')) {
                val = val.slice(1, -1).split(',').map(s => s.trim()).filter(Boolean);
            }
            out[m[1]] = val;
        }
        return out;
    } catch {
        return null;
    }
}

function readTitle(filePath) {
    try {
        const raw = fs.readFileSync(filePath, 'utf8');
        const m = raw.match(/^# (.+)$/m);
        return m ? m[1] : path.basename(filePath, '.md');
    } catch {
        return path.basename(filePath, '.md');
    }
}

function updateIndex() {
    const vaultPath = process.env.VAULT_PATH || '';
    const inboxDir = path.join(vaultPath, INBOX_FOLDER);
    if (!fs.existsSync(inboxDir)) return;

    const files = listMdFiles(inboxDir)
        .filter(f => {
            const b = path.basename(f);
            return b !== 'index.md' && b !== INBOX_AGGREGATE_FILE;
        });

    const groups = {};
    for (const file of files) {
        const fm = parseFrontmatter(file);
        const relative = path.relative(inboxDir, file);
        const cat = (fm && fm.categorie && fm.categorie !== INBOX_FOLDER) ? fm.categorie : 'Sans catégorie';
        const linkTarget = path.join(INBOX_FOLDER, relative).replace(/\.md$/, '');
        const title = readTitle(file);
        const date = fm && fm.date ? fm.date : '';
        const priorite = fm && fm.priorite ? fm.priorite : 'normale';
        const tags = fm && Array.isArray(fm.tags) ? fm.tags : [];
        if (!groups[cat]) groups[cat] = [];
        groups[cat].push({ linkTarget, title, date, priorite, tags });
    }

    const catNames = Object.keys(groups).sort();
    const total = files.length;

    let md = '# 📊 Index des idées\n\n';
    md += `${total} idées · `;
    md += catNames.map(c => `**${c.split('/').pop()}** (${groups[c].length})`).join(' · ');
    md += '\n';

    for (const catName of catNames) {
        const items = groups[catName].sort((a, b) => b.date.localeCompare(a.date));
        md += `\n---\n\n## 📁 ${catName} (${items.length})\n\n`;
        md += '| P | Idée | Date | Tags |\n';
        md += '|---|------|------|------|\n';
        for (const item of items) {
            const emoji = PRIO_EMOJI[item.priorite] || PRIO_EMOJI.normale;
            const dateStr = item.date ? item.date.slice(0, 10) : '—';
            const tagsStr = item.tags.length ? item.tags.map(t => `#${t}`).join(' ') : '—';
            md += `| ${emoji} | [[${item.linkTarget}\\|${item.title.replace(/\|/g, '/')}]] | ${dateStr} | ${tagsStr} |\n`;
        }
    }

    const indexFile = path.join(inboxDir, 'index.md');
    fs.writeFileSync(indexFile, md, 'utf8');
    console.log(`[vault] Index mis à jour : ${indexFile}`);
}

module.exports = { writeNote, slugify, updateIndex };
