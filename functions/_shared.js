// 共有URL（短いURL）の保存先：Cloudflare D1（Pages の設定で、D1 データベースを変数名「DB」で結び付ける）
// テーブルは初めて使うときに自動で作る（手でSQLを流さなくてよい）。
//   shares：id（英数字8文字）・code（シートのコード。assets/share.js の形式）・code_hash（同じシートは同じIDを返すため）・
//           created_at（作った日時・ミリ秒）・ip_hash（作った人の接続元のハッシュ。作りすぎを止めるためだけに使う）
// このファイルはルートにならない（onRequest を書いていない）。api/share.js・api/share/[id].js から使う
// ※ functions/ はリポジトリ直下に置く。公開フォルダ（promote/）の中に置くと Cloudflare Pages に読み込まれず、短いURLが作れない

import { decodeSheet, LIMITS, SHORT_ID_RE } from "../promote/assets/share.js";

export { SHORT_ID_RE };

// 作りすぎを止める：同じ接続元から 10分間に 30件まで（同じシートを作り直すのは数えない）
export const RATE = { windowMs: 10 * 60 * 1000, max: 30 };

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS shares (
     id TEXT PRIMARY KEY,
     code TEXT NOT NULL,
     code_hash TEXT NOT NULL UNIQUE,
     created_at INTEGER NOT NULL,
     ip_hash TEXT NOT NULL
   )`,
  "CREATE INDEX IF NOT EXISTS shares_ip_time ON shares (ip_hash, created_at)",
];
let ready = null; // テーブルを作ったか（Worker が立ち上がるごとに1回だけ確かめる）
export function ensureSchema(db) {
  ready ??= db.batch(SCHEMA.map((s) => db.prepare(s))).catch((e) => { ready = null; throw e; });
  return ready;
}

export const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
});

export async function sha256(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
export function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  // 248 = 62*4：これ以上の値は捨てて引き直す（偏りを出さない）
  let s = "";
  while (s.length < 8) {
    for (const b of bytes) if (b < 248 && s.length < 8) s += ALPHABET[b % 62];
    crypto.getRandomValues(bytes);
  }
  return s;
}

// 送られたコードが正しい形か（壊れたもの・大きすぎるものは保存しない）
export function validCode(code) {
  if (typeof code !== "string" || !code || code.length > LIMITS.code || !/^[bc][A-Za-z0-9_-]*$/.test(code)) return false;
  try { decodeSheet(code); return true; } catch { return false; }
}
