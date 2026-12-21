// GET /api/share/<ID> → { code }
// 短いURL（view?s=<ID>）を開いたとき、共有ページ（assets/view.js）が保存したシートのコードを取りに来る。
// 保存したシートは変わらないので、ブラウザには長く保存してよい（同じ人がもう一度開いたときに D1 を読まない）

import { ensureSchema, json, SHORT_ID_RE } from "../../_shared.js";

export async function onRequestGet({ params, env }) {
  const id = String(params.id || "");
  if (!SHORT_ID_RE.test(id)) return json({ error: "not found" }, 404);
  if (!env.DB) return json({ error: "not configured" }, 503);
  try {
    await ensureSchema(env.DB);
    const row = await env.DB.prepare("SELECT code FROM shares WHERE id = ?").bind(id).first();
    if (!row) return json({ error: "not found" }, 404);
    return json({ code: row.code }, 200, { "Cache-Control": "public, max-age=31536000, immutable" });
  } catch (e) {
    console.error(e);
    return json({ error: "unavailable" }, 503);
  }
}
