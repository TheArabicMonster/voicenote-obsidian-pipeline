# Rapport de correction de bug — Filtrage des messages WhatsApp

**Date** : 5 mai 2026  
**Fichier modifié** : `adapters/whatsapp.js`  
**Symptôme** : Les messages envoyés depuis le téléphone à d'autres contacts étaient traités par le bot
comme s'il s'agissait d'auto-messages destinés au pipeline.

---

## Contexte

Le bot et l'utilisateur partagent le même numéro WhatsApp. Pour communiquer avec le bot,
l'utilisateur s'envoie des messages à lui-même (« Notes to self »). Le filtre doit donc :

- **Accepter** les messages envoyés par l'utilisateur à lui-même (auto-chat)
- **Rejeter** les messages envoyés par l'utilisateur à d'autres contacts ou groupes
- **Rejeter** les messages reçus d'autres personnes

---

## Diagnostic

### Premier état (avant toute correction)

```js
// adapters/whatsapp.js - version originale
if (msg.fromMe) {
    const toNumber = msg.to.replace(/@c\.us$/, '');
    if ((msg.to.endsWith('@c.us') && toNumber !== allowed) || msg.to.includes('@g.us')) {
        return; // rejeté
    }
}
```

Le filtre était conditionné par `msg.fromMe`. Or, quand l'utilisateur envoie un message
depuis son téléphone (pas depuis WhatsApp Web), `msg.fromMe` peut valoir `false` ou
`undefined` — le message n'a pas été créé par le client Web mais synchronisé depuis
l'appareil mobile. La condition `if (msg.fromMe)` était donc sautée, et le message
tombait dans `isAuthorized()` qui validait `msg.from` = numéro autorisé → message traité.

**Correction 1** : suppression de la garde `if (msg.fromMe)`. Le filtre destinataire
s'exécute pour tous les messages.

### Deuxième état (correction insuffisante)

```js
// après correction 1
const toNumber = msg.to.replace(/@c\.us$/, '');
if ((msg.to.endsWith('@c.us') && toNumber !== allowed) || msg.to.includes('@g.us')) {
    return; // rejeté
}
```

Ce filtre ne vérifie que deux formats :
- `@c.us` — numéros de téléphone internationaux
- `@g.us` — groupes

**Problème** : WhatsApp utilise de plus en plus le format `@lid` (Local ID) pour les
identifiants de conversation, y compris pour les contacts individuels. Un message
envoyé à un autre contact avait donc `msg.to` au format `@lid` (ex: `39990574735580@lid`),
qui n'est ni `@c.us` ni `@g.us` → le filtre ne le voyait pas → message traité.

### Troisième état (tentative d'auto-détection)

Une auto-détection des LIDs du self-chat a été implémentée via un `Set`. Mais au
redémarrage, le premier message reçu était souvent destiné à un autre contact, et
son LID était enregistré comme self-chat, rendant le filtre inopérant. Impossible
de distinguer un LID self-chat d'un LID externe au premier message.

### Analyse approfondie — le marqueur `_out`

Des logs enrichis (`id._serialized`) ont révélé une différence exploitable :

| Contexte | `id._serialized` |
|----------|-------------------|
| Auto-message (self-chat) | `true_36468667998353@lid_3A29A6B7A7D80DC5EF24_out` |
| Message à un autre contact | `true_39990574735580@lid_3AF1FF73F9EF4238CB07` |

Le protocole WhatsApp ajoute le suffixe `_out` aux messages dans le self-chat
(« Notes to self »). Les messages vers d'autres conversations n'ont pas ce suffixe.
Ce marqueur est fiable, indépendant de `fromMe`, et ne nécessite aucun état persistant.

---

## Solution finale

Le filtre combine trois vérifications, exécutées pour tout message provenant
du compte autorisé :

| Vérification | Format | Rôle |
|-------------|--------|------|
| `msg.to.includes('@g.us')` | Groupe | Rejette les messages vers les groupes |
| `msg.to.endsWith('@c.us') && toNumber !== allowed` | Numéro international | Rejette les messages vers d'autres contacts `@c.us` |
| `msg.to.endsWith('@lid') && !id._serialized.endsWith('_out')` | LID | Rejette les LID sans le marqueur self-chat `_out` |

La vérification d'autorisation (`isFromSelf`) compare `msg.from` au `allowedNumber`
et rejette tout message ne provenant pas du compte configuré.

```js
const fromNumber = msg.from.replace(/@c\.us$/, '');
const allowed = this.allowedNumber.replace(/^\+/, '').replace(/\s/g, '');
const isFromSelf = fromNumber === allowed && msg.from.endsWith('@c.us');

if (isFromSelf) {
    if (msg.to.includes('@g.us')) { return; }
    if (msg.to.endsWith('@c.us') && msg.to.replace(/@c\.us$/, '') !== allowed) { return; }
    if (msg.to.endsWith('@lid')) {
        const isSelfChat = msg.id && msg.id._serialized && msg.id._serialized.endsWith('_out');
        if (!isSelfChat) { return; }
    }
} else {
    return;
}
```

---

## Résultat du test

| Message | Destinataire | `id._serialized` | Résultat |
|---------|-------------|-------------------|----------|
| "Test self" | Soi-même | `..._out` | Accepté — traité par le pipeline |
| "Test other" | Autre contact | `...CB07` (pas de `_out`) | Rejeté — `lid externe, pas du self-chat` |

---

## Impact

- **Aucun changement d'API** — le reste du pipeline (`index.js`, modules `pipeline/*`) est inchangé
- **Aucune configuration supplémentaire** — le marqueur `_out` est natif au protocole WhatsApp
- **Aucun état persistant** — pas de Set, pas de détection au premier message, pas de risque de faux positif après redémarrage
- **Rétrocompatible** — les auto-messages continuent de fonctionner normalement
