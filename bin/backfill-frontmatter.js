#!/usr/bin/env node
/**
 * One-off backfill aligning notes written before the frontmatter normalisation
 * with what the pipeline emits today:
 *   - adds `priorite_num` (sortable weight) after `priorite`
 *   - rewrites tags containing spaces into single hyphenated tokens
 *
 * Idempotent: re-running it leaves already-normalised notes untouched.
 * Pass --dry-run to preview the changes without writing.
 *
 * Usage: node bin/backfill-frontmatter.js [--dry-run]
 */

const fs = require('fs');
const path = require('path');
require('dotenv').config();

const { normalizeTag, resolvePriorite } = require('../pipeline/vaultWriter');

const DRY_RUN = process.argv.includes('--dry-run');
const INBOX_FOLDER = process.env.VAULT_INBOX_FOLDER || 'idée-voicenote';
const SKIPPED_BASENAMES = new Set(['index.md', 'Sans titre.md', 'CLAUDE.md']);

function listMdFiles(dir) {
    const results = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fp = path.join(dir, entry.name);
        if (entry.isDirectory()) results.push(...listMdFiles(fp));
        else if (entry.name.endsWith('.md')) results.push(fp);
    }
    return results;
}

/**
 * Apply both normalisations to a raw note. Returns the new content, or null
 * when the note is already normalised or has no frontmatter to work with.
 */
function normalizeNote(raw) {
    const fmMatch = raw.match(/^---\n([\s\S]*?)\n---/);
    if (!fmMatch) return null;

    let block = fmMatch[1];
    let changed = false;

    // tags: [a b, c] → tags: [a-b, c]
    block = block.replace(/^tags:\s*\[(.*)\]$/m, (line, inner) => {
        const tags = inner.split(',').map(t => normalizeTag(t)).filter(Boolean);
        const rebuilt = `tags: [${tags.join(', ')}]`;
        if (rebuilt !== line) changed = true;
        return rebuilt;
    });

    // priorite: haute → priorite: haute \n priorite_num: 3
    if (!/^priorite_num:/m.test(block)) {
        block = block.replace(/^priorite:\s*(.+)$/m, (line, value) => {
            changed = true;
            return `${line}\npriorite_num: ${resolvePriorite(value.trim()).num}`;
        });
    }

    return changed ? raw.replace(fmMatch[1], block) : null;
}

function main() {
    const vaultPath = process.env.VAULT_PATH;
    if (!vaultPath) {
        console.error('VAULT_PATH manquant (.env)');
        process.exit(1);
    }

    const inboxDir = path.join(vaultPath, INBOX_FOLDER);
    if (!fs.existsSync(inboxDir)) {
        console.error(`Dossier introuvable : ${inboxDir}`);
        process.exit(1);
    }

    const files = listMdFiles(inboxDir)
        .filter(f => !SKIPPED_BASENAMES.has(path.basename(f)));

    let updated = 0;
    const noFrontmatter = [];

    for (const file of files) {
        const raw = fs.readFileSync(file, 'utf8');
        const rel = path.relative(inboxDir, file);

        if (!raw.trim()) {
            noFrontmatter.push(`${rel} (fichier vide)`);
            continue;
        }

        const next = normalizeNote(raw);
        if (next === null) {
            if (!/^---\n/.test(raw)) noFrontmatter.push(rel);
            continue;
        }

        if (!DRY_RUN) fs.writeFileSync(file, next, 'utf8');
        console.log(`${DRY_RUN ? '[dry-run] ' : ''}normalisé : ${rel}`);
        updated += 1;
    }

    console.log(`\n${updated}/${files.length} note(s) ${DRY_RUN ? 'à normaliser' : 'normalisée(s)'}`);
    if (noFrontmatter.length) {
        console.log(`\n⚠️  ${noFrontmatter.length} note(s) sans frontmatter exploitable :`);
        for (const f of noFrontmatter) console.log(`   - ${f}`);
    }
}

main();
