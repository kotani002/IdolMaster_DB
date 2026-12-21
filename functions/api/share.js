// POST /api/share  { code } → { id }
// シートのコード（assets/share.js の形式）を D1 に保存して、短いURL用の ID（英数字8文字）を返す。
// - 同じシートをもう一度送ったときは、前と同じ ID を返す（書き込みを増やさない）
// - よそのサイトからは使わせない（Origin がこのサイトのときだけ受け付ける）
// - 同じ接続元から短い時間に作りすぎたら断る（429）。断られたら、画面は長いURLを使う
// - D1 が結び付いていない・無料枠を超えたなどで保存できなければ 503（画面は長いURLを使う）

import { ensureSchema, json, sha256, newId, validCode, RATE } from "../_shared.js";

export async function onRequestPost({ request, env }) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return json({ error: "forbidden" }, 403);
  if (!env.DB) return json({ error: "not configured" }, 503);

  const text = await request.text();
  if (text.length > 20000) return json({ error: "too large" }, 413);
  let code;
  try { ({ code } = JSON.parse(text)); } catch { return json({ error: "bad request" }, 400); }
  if (!validCode(code)) return json({ error: "bad code" }, 400);

  try {
    const db = env.DB;
    await ensureSchema(db);
    const codeHash = await sha256(code);
    const found = await db.prepare("SELECT id FROM shares WHERE code_hash = ?").bind(codeHash).first();
    if (found) return json({ id: found.id });

    const ipHash = (await sha256(`imas-presen:${request.headers.get("CF-Connecting-IP") || "unknown"}`)).slice(0, 32);
    const now = Date.now();
    const { n } = await db.prepare("SELECT COUNT(*) AS n FROM shares WHERE ip_hash = ? AND created_at > ?")
      .bind(ipHash, now - RATE.windowMs).first();
    if (n >= RATE.max) return json({ error: "too many requests" }, 429, { "Retry-After": "600" });

    for (let tries = 0; tries < 3; tries++) {
      const id = newId();
      try {
        await db.prepare("INSERT INTO shares (id, code, code_hash, created_at, ip_hash) VALUES (?, ?, ?, ?, ?)")
          .bind(id, code, codeHash, now, ipHash).run();
        return json({ id }, 201);
      } catch (e) {
        // 同じシートが同時に保存された（code_hash が重複）→ そちらの ID を返す。ID の重複なら作り直す
        const again = await db.prepare("SELECT id FROM shares WHERE code_hash = ?").bind(codeHash).first();
        if (again) return json({ id: again.id });
        if (!/UNIQUE|PRIMARY/i.test(String(e?.message))) throw e;
      }
    }
    return json({ error: "could not create id" }, 503);
  } catch (e) {
    console.error(e);
    return json({ error: "unavailable" }, 503);
  }
}
