// Génère la paire de clés Ed25519 de la liaison siège → annexe, SUR VOTRE MACHINE.
//   npm run annexe:keys
// - La clé PRIVÉE est écrite dans keys/annexe-siege-private.txt (lisible par vous seul, jamais
//   versionnée) : copiez son contenu dans Vercel (projet du SIÈGE) → ANNEXE_API_PRIVATE_KEY,
//   puis effacez le fichier. Ne la collez nulle part ailleurs (ni chat, ni e-mail, ni annexe).
// - La clé PUBLIQUE est affichée : elle va dans Vercel (projet de l'ANNEXE) → SIEGE_PUBLIC_KEY.
//   Elle n'est pas secrète.
// N'écrase jamais une clé existante (supprimez d'abord l'ancien fichier pour en générer une autre).
import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';

const dir = new URL('../keys/', import.meta.url);
const file = new URL('annexe-siege-private.txt', dir);
if (existsSync(file)) {
  console.error('✖ keys/annexe-siege-private.txt existe déjà : rien n’a été écrasé.');
  process.exit(1);
}
const keyId = process.argv[2] || `siege-${new Date().toISOString().slice(0, 10)}`;
if (!/^[a-z0-9-]{3,40}$/.test(keyId)) { console.error('✖ Identifiant de clé : lettres minuscules, chiffres et tirets.'); process.exit(1); }
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const priv = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
const pub = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
mkdirSync(dir, { recursive: true, mode: 0o700 });
writeFileSync(file, priv + '\n', { mode: 0o600, flag: 'wx' });
console.log(`✔ Paire de clés créée (identifiant : ${keyId}).

Projet Vercel du SIÈGE (emanprod.com) :
  ANNEXE_API_KEY_ID       = ${keyId}
  ANNEXE_API_PRIVATE_KEY  = contenu du fichier keys/annexe-siege-private.txt (puis effacez ce fichier)
  ANNEXE_API_URL          = https://annexe.emanprod.com

Projet Vercel de l'ANNEXE (annexe.emanprod.com) :
  SIEGE_KEY_ID            = ${keyId}
  SIEGE_PUBLIC_KEY        = ${pub}
`);
