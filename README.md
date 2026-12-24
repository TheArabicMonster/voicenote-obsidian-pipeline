# VoiceNote → Obsidian Pipeline

**🇫🇷 Français** · [🇬🇧 English](README.en.md)

Capture des notes vocales et des messages texte depuis **WhatsApp**, **Telegram** ou **Raycast** (macOS), les transcrit localement avec [faster-whisper](https://github.com/SYSTRAN/faster-whisper), les reformule avec **Groq AI** (GPT-OSS 120B), et archive le résultat sous forme de note Markdown dans ta **vault Obsidian** — catégorisée automatiquement.

```
WhatsApp / Telegram / Raycast (cmd+space)
       ↓
 Channel Adapter
       ↓
 VoiceQueue (FIFO)     ← vocal uniquement
       ↓
  faster-whisper        ← transcription locale, CPU
       ↓
   Groq GPT-OSS         ← reformulation + catégorisation
       ↓
 Vault Obsidian (.md)   ← frontmatter YAML + corps
```

---

## Prérequis

| Dépendance | Version |
|---|---|
| Node.js | ≥ 20 |
| Python | ≥ 3.10 |
| ffmpeg | récent |
| Clé API Groq | [console.groq.com](https://console.groq.com) (offre gratuite) |

**WhatsApp** : nécessite un numéro secondaire dédié (risque pour le compte personnel — eSIM ou téléphone d'appoint recommandé).
**Telegram** : crée un bot via [@BotFather](https://t.me/BotFather), récupère ton user ID via [@userinfobot](https://t.me/userinfobot).

---

## Installation

```bash
git clone https://github.com/TheArabicMonster/voicenote-obsidian-pipeline.git
cd voicenote-obsidian-pipeline

# Dépendances Node
npm install

# Dépendances Python (faster-whisper)
pip install -r requirements.txt

# Assistant de configuration interactif
npm run setup
# ou : node bin/setup.js
```

L'assistant te guide en 5 étapes :

1. Sélection des canaux (WhatsApp, Telegram et/ou Raycast)
2. Identifiants des canaux (numéro, token du bot ou port HTTP Raycast)
3. Chemin de la vault Obsidian + catégories initiales
4. Modèle et langue Whisper + clé API Groq
5. Récapitulatif et confirmation

Il écrit `config.yaml`, `.env`, crée l'arborescence de la vault, et initialise `categories.json`.

---

## Utilisation

```bash
# Démarrer tous les canaux configurés
npm start

# WhatsApp uniquement
npm run start:wa
# ou : node index.js --wa

# Telegram uniquement
npm run start:tg
# ou : node index.js --tg

# Vérifier l'état de la configuration
npm run status

# Suivre les logs
npm run logs

# Lister les catégories actives
node bin/cli.js categories
```

### CLI (après `npm install -g .`)

```bash
voicenote setup       # Assistant de première configuration
voicenote start       # Démarrer le pipeline
voicenote start --wa  # WhatsApp uniquement
voicenote start --tg  # Telegram uniquement
voicenote status      # Afficher la config actuelle
voicenote categories  # Lister les catégories de la vault
voicenote logs        # Suivre le fichier de log
```

---

## Fonctionnement

### Flux d'un message vocal

1. L'utilisateur envoie une note vocale → le bot répond par un accusé de réception immédiat
2. Job mis en file dans la **VoiceQueue FIFO** (un seul process Whisper à la fois, sûr pour le CPU)
3. Audio enregistré en `.ogg` → converti en WAV mono 16 kHz via `ffmpeg`
4. `transcribe.py` exécute `faster-whisper` localement → retourne `{"text":"...", "language":"fr", "duration":12.3}`
5. Transcription envoyée à l'**API Groq** (GPT-OSS 120B) avec la liste des catégories actives injectée dans le prompt système
6. L'IA retourne un JSON structuré : titre, contenu reformulé, catégorie, tags, priorité, raisonnement
7. Note écrite dans la vault sous `<slug>.md` avec frontmatter YAML, et l'`index.md` récapitulatif est mis à jour
8. Fichiers audio temporaires supprimés

### Flux d'un message texte

Identique aux étapes 5–8 ci-dessus, en contournant la file (pas de transcription nécessaire).

### Proposition de nouvelle catégorie

Quand l'IA détermine qu'aucune catégorie existante ne convient, elle met `"nouvelle_categorie": true` dans sa réponse. Le bot alors :

1. Envoie une demande de confirmation à l'utilisateur (OUI / NON)
2. Sauvegarde la proposition dans `pending.json` (persistance résistante aux crashs)
3. Si **OUI** : crée le dossier de catégorie, écrit la note, met à jour `categories.json`
4. Si **NON** : archive la note dans le dossier inbox (`idée-voicenote`) avec `categorie_suggeree` dans le frontmatter
5. Les propositions expirent après 10 minutes (configurable) → classées automatiquement dans l'inbox
6. Les propositions multiples se vident en ordre FIFO : chaque OUI/NON fait apparaître l'élément suivant

---

## Structure des fichiers

```
voicenote-obsidian-pipeline/
├── index.js                   # Orchestrateur principal — point d'entrée
├── config.yaml                # Généré par l'assistant de setup
├── .env                       # Secrets (tokens, clés API)
├── pending.json               # Stockage des propositions en attente (crash-safe)
│
├── adapters/
│   ├── base.js                # ChannelAdapter abstrait (EventEmitter)
│   ├── telegram.js            # Telegram via node-telegram-bot-api (polling)
│   ├── whatsapp.js            # WhatsApp via whatsapp-web.js (LocalAuth + QR)
│   └── raycast.js             # Raycast — serveur HTTP local (bearer token)
│
├── pipeline/
│   ├── queue.js               # VoiceQueue FIFO singleton
│   ├── transcriber.js         # Wrapper ffmpeg + Python faster-whisper
│   ├── processor.js           # Client API Groq + constructeur de prompt
│   ├── categories.js          # CRUD de categories.json
│   ├── vaultWriter.js         # Écriture des notes Markdown (frontmatter YAML + index)
│   └── pending.js             # Propositions en attente : add/remove/recover/timeout
│
├── transcriber/
│   └── transcribe.py          # Script CLI faster-whisper
│
├── config/
│   └── loader.js              # Chargeur config.yaml + .env avec validation
│
├── bin/
│   ├── cli.js                 # CLI commander (start/setup/status/categories/logs)
│   └── setup.js               # Assistant interactif en 5 étapes (inquirer v9 ESM)
│
├── raycast/
│   └── add-note.sh            # Script Command Raycast (cmd+space → Add VoiceNote)
└── tmp/audio/                 # Fichiers audio transitoires (purgés au démarrage)
```

---

## Référence de configuration

### `config.yaml`

```yaml
channels:
  whatsapp:
    enabled: true
    allowedNumber: "+41791234567"   # Seul ce numéro peut envoyer des messages
    sessionPath: ".wwebjs_auth"     # Dossier de persistance de session WhatsApp
  telegram:
    enabled: false
    allowedUserId: "123456789"      # Seul cet user ID Telegram est accepté
  raycast:
    enabled: false
    host: "127.0.0.1"              # Écoute locale uniquement (exposé via tunnel SSH)
    port: 8787

vault:
  path: "/home/ubuntu/obsidian-vault"
  categoriesFile: "categories.json"
  inboxFolder: "idée-voicenote"     # Dossier racine des notes et catégories
  inboxTag: "a-classer"

whisper:
  model: medium                     # tiny | base | small | medium | large-v3
  language: fr                      # Code langue ISO 639-1

pipeline:
  categoryApprovalTimeoutMin: 10    # Minutes avant expiration d'une proposition
  audioTmpPath: "./tmp/audio"
```

> Le dossier inbox peut aussi être surchargé via la variable d'environnement `VAULT_INBOX_FOLDER`.

### `.env`

```env
WA_ENABLED=true
WA_ALLOWED_NUMBER=+41791234567
TG_ENABLED=false
TG_BOT_TOKEN=<token-botfather>
TG_ALLOWED_USER_ID=123456789
RAYCAST_ENABLED=false
RAYCAST_PORT=8787
RAYCAST_TOKEN=<généré par voicenote setup>
VAULT_PATH=/home/ubuntu/obsidian-vault
CATEGORIES_FILE=/home/ubuntu/obsidian-vault/categories.json
PENDING_FILE=/home/ubuntu/voicenote-obsidian-pipeline/pending.json
GROQ_API_KEY=gsk_...
WHISPER_MODEL=medium
WHISPER_LANGUAGE=fr
CATEGORY_APPROVAL_TIMEOUT_MIN=10
```

---

## Organisation de la vault

Toutes les notes et catégories vivent sous le dossier inbox (`idée-voicenote` par défaut) :

```
idée-voicenote/
├── index.md            # Index récapitulatif auto-généré (tableau par catégorie)
├── Sans titre.md       # Fichier agrégé des idées non classées (inbox)
├── Projets/
│   └── Tech/
│       └── refactoriser-l-authentification-jwt.md
└── ...
```

- Les notes catégorisées sont écrites sous `<catégorie>/<slug>.md` (le slug est dérivé du titre).
- Les idées non classées sont **ajoutées** au fichier agrégé unique `Sans titre.md` au lieu de créer un fichier par note.
- Un `index.md` récapitulatif est régénéré à chaque écriture (priorité, tags, liens par catégorie).

### Format d'une note catégorisée

```markdown
---
date: 2025-09-15T14:32:00
source: telegram-vocal
categorie: Projets/Tech
tags: [web, backend]
priorite: haute
priorite_num: 3
statut: nouveau
raisonnement_ia: "L'idée porte sur une architecture API, proche des projets tech existants."
---

# Refactoriser l'authentification JWT

Migrer vers des tokens à courte durée de vie avec rotation automatique.

---
*Transcription originale :* "euh je voulais noter qu'il faudrait revoir le système de tokens JWT..."
```

Les notes classées dans l'inbox reçoivent `statut: a-classer`, le tag `a-classer`, et `categorie_suggeree` si l'IA a proposé une nouvelle catégorie.
Les tags multi-mots renvoyés par l'IA sont normalisés avec des tirets (ex. `interface web` → `interface-web`) pour la compatibilité Obsidian.

`priorite_num` reprend `priorite` sous forme de poids triable (`haute` = 3, `normale` = 2, `basse` = 1) : un tri sur `priorite` seule serait alphabétique, donc faux (basse < haute < normale).

### Tri et filtrage des idées

Le dossier d'inbox contient un fichier Obsidian Bases, `Idées.base`, qui expose les notes comme une base de données triable et filtrable (colonnes cliquables, filtres, vues sauvegardées). Il est créé automatiquement s'il est absent et **n'est jamais écrasé** : les vues modifiées depuis Obsidian sont conservées. Pour repartir du modèle livré, supprimer le fichier et relancer le pipeline.

`index.md` est régénéré à chaque note : compteurs, base embarquée, un aperçu des 5 dernières idées, puis une liste à cocher complète par catégorie (avec sommaire ancré) listant **toutes** les idées — utile même sans le plugin Bases (mobile, sync CouchDB chiffrée, etc.).

### Supprimer une idée depuis l'index

Chaque idée listée dans la section "Toutes les idées par catégorie" est une case à cocher Obsidian native. Cocher une case dans `index.md` (puis synchroniser) marque l'idée pour suppression : le pipeline la détecte au prochain passage du watcher (`pipeline/indexWatcher.js`, toutes les `indexWatchIntervalSec` secondes — 30s par défaut), déplace le fichier `.md` correspondant dans `.voicenote-trash/` (à la racine de la vault, hors de l'index — suppression douce et récupérable), puis régénère `index.md`. Les cases sont toujours régénérées décochées : une idée supprimée disparaît simplement de la liste.

Cycle de vie d'une idée via la propriété `statut` :

| Statut | Sens |
|---|---|
| `a-classer` | Déposée dans l'inbox, catégorie à confirmer |
| `nouveau` | Classée, pas encore traitée |
| `en-cours` | En cours de réalisation |
| `fait` | Terminée |
| `abandonne` | Écartée |

Seuls `a-classer` et `nouveau` sont posés par le pipeline ; la suite se change à la main depuis Obsidian.

---

## Photos

Les photos envoyées sur WhatsApp ou Telegram sont enregistrées dans `Fichiers/` (dans le dossier d'inbox), décrites par un modèle de vision, puis classées comme les autres notes (`source: <canal>-photo`). Les vidéos ne sont pas encore prises en charge.

Modèles utilisés, modifiables dans `.env` : `GROQ_MODEL` (tri, `openai/gpt-oss-120b` par défaut) et `GROQ_VISION_MODEL` (images, `qwen/qwen3.8-27b` par défaut).

---

## Liens vidéo

Un lien Instagram, TikTok ou YouTube envoyé en message texte est analysé : description et audio récupérés avec yt-dlp, transcription locale (Whisper `small`, langue détectée), puis extraction des points clés, thèmes, outils cités et liens. Le texte affiché à l'écran est lu par un OCR local (RapidOCR) sur des images extraites de la vidéo. Si la plateforme refuse la vidéo, seules la légende et la miniature publiques sont utilisées. Limite : 20 minutes par vidéo.

YouTube bloque souvent les serveurs. Placer alors des cookies au format Netscape dans `cookies.txt` (ignoré par git, `chmod 600`), de préférence d'un compte secondaire.

---

## Modèles Whisper

| Modèle | Taille | Vitesse | Qualité |
|---|---|---|---|
| tiny | 75 Mo | la plus rapide | basique |
| base | 145 Mo | rapide | correcte |
| small | 465 Mo | modérée | correcte |
| **medium** | 1,5 Go | modérée | **recommandé** |
| large-v3 | 3 Go | lent | meilleure |

Le modèle est téléchargé à la première utilisation puis mis en cache par faster-whisper.

---

## Raycast (macOS)

Capture une note depuis le launcher Raycast (`cmd+space`) en moins d'une seconde — sans ouvrir WhatsApp ni Telegram.

```
cmd+space → "Add VoiceNote" → ta note → Enter
       ↓  tunnel SSH (transparent)
   Pipeline VPS  →  Groq  →  Vault Obsidian ✅
```

> Le canal Raycast ne supporte que le texte (pas l'audio). Les nouvelles catégories suggérées par l'IA vont directement en inbox sans demande de confirmation (canal non-interactif).

### 1 — Côté VPS : activer le canal

Lance l'assistant de configuration et coche **Raycast (macOS)** :

```bash
npm run setup
```

L'assistant génère un token aléatoire et l'écrit dans `.env` (`RAYCAST_TOKEN`). Puis redémarre le pipeline :

```bash
pm2 restart voicenote-obsidian --update-env
```

Vérifie que le serveur HTTP écoute :

```bash
pm2 logs voicenote-obsidian --lines 5
# → [Raycast] HTTP en écoute sur 127.0.0.1:8787
```

### 2 — Côté Mac : tunnel SSH permanent

Crée une clé SSH dédiée (sans passphrase, évite les popups du trousseau) :

```bash
ssh-keygen -t ed25519 -f ~/.ssh/voicenote_tunnel -N "" -C "voicenote-raycast-tunnel"
ssh-copy-id -i ~/.ssh/voicenote_tunnel.pub ubuntu@<ip-du-vps>
```

Crée le LaunchAgent pour que le tunnel se relance automatiquement au démarrage :

```bash
cat > ~/Library/LaunchAgents/com.voicenote.tunnel.plist << 'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.voicenote.tunnel</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/ssh</string>
    <string>-N</string>
    <string>-i</string><string>/Users/<ton-user>/.ssh/voicenote_tunnel</string>
    <string>-o</string><string>IdentitiesOnly=yes</string>
    <string>-o</string><string>StrictHostKeyChecking=no</string>
    <string>-o</string><string>ServerAliveInterval=30</string>
    <string>-o</string><string>ExitOnForwardFailure=yes</string>
    <string>-L</string><string>8787:127.0.0.1:8787</string>
    <string>ubuntu@<ip-du-vps></string>
  </array>
  <key>KeepAlive</key><true/>
  <key>RunAtLoad</key><true/>
</dict>
</plist>
EOF

launchctl load ~/Library/LaunchAgents/com.voicenote.tunnel.plist
```

Crée le fichier d'environnement local (non versionné) avec le token généré par `voicenote setup` :

```bash
echo 'export VOICENOTE_TOKEN="<ton-token>"' > ~/.voicenote_env
echo 'export VOICENOTE_URL="http://127.0.0.1:8787"' >> ~/.voicenote_env
```

Vérifie que le tunnel fonctionne :

```bash
curl http://127.0.0.1:8787/health
# → {"ok":true}
```

### 3 — Côté Mac : importer le Script Command dans Raycast

1. Ouvre Raycast (`cmd+space`)
2. Settings → Extensions → Script Commands → **Add Directories…**
3. Sélectionne le dossier `raycast/` du repo

`cmd+space` → "Add VoiceNote" → tape ta note → Enter → `✅ Note capturée`

---

## Déploiement en production (VPS)

```bash
# Lancer avec pm2
pm2 start index.js --name voicenote
pm2 save
pm2 startup

# Voir les logs
pm2 logs voicenote
```

WhatsApp nécessite un scan de QR code unique au premier démarrage. Ensuite la session persiste dans `.wwebjs_auth/`.

---

## Licence

MIT
