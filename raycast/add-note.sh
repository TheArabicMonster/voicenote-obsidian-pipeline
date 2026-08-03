#!/bin/bash

# Raycast Script Command — capture une note vers le pipeline VoiceNote → Obsidian.
#
# @raycast.schemaVersion 1
# @raycast.title Add VoiceNote
# @raycast.mode compact
# @raycast.icon 🎙️
# @raycast.packageName VoiceNote
# @raycast.argument1 { "type": "text", "placeholder": "Ta note" }
#
# @raycast.description Envoie une note texte au pipeline (Groq → catégorisation → Obsidian).
# @raycast.author TheArabicMonster
#
# Configuration : renseigne VOICENOTE_URL et VOICENOTE_TOKEN ci-dessous
# (ou exporte-les dans ton environnement). Le token est celui généré par
# `voicenote setup` (RAYCAST_TOKEN dans le .env du VPS).

VOICENOTE_URL="${VOICENOTE_URL:-http://127.0.0.1:8787}"
VOICENOTE_TOKEN="${VOICENOTE_TOKEN:?Erreur : exporte VOICENOTE_TOKEN dans ton environnement (voir .env du VPS)}"

NOTE="$1"

# Échappement JSON via jq (gère guillemets, accents, retours ligne).
# Fallback minimal si jq n'est pas installé (échappe " et \ uniquement).
if command -v jq >/dev/null 2>&1; then
  PAYLOAD="$(jq -nc --arg t "$NOTE" '{text:$t}')"
else
  ESCAPED="${NOTE//\\/\\\\}"
  ESCAPED="${ESCAPED//\"/\\\"}"
  PAYLOAD="{\"text\":\"${ESCAPED}\"}"
fi

if curl -sf -X POST "$VOICENOTE_URL/note" \
  -H "Authorization: Bearer $VOICENOTE_TOKEN" \
  -H "Content-Type: application/json" \
  --data "$PAYLOAD" >/dev/null; then
  echo "✅ Note capturée"
else
  echo "❌ Échec d'envoi (vérifie URL / token / tunnel)"
  exit 1
fi
