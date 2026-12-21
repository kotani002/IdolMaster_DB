// 共有ページ（view.html）：共有されたシートを表示し、曲を Apple Music の試聴（約30秒）で聴けるようにする。
// シートは短いURL（view?s=ID。サーバーに保存したもの）か、長いURL（view#コード）から読む。プレゼン内容も出す
// 試聴の曲は data/previews.json（楽曲ID → Apple Music の trackId。scripts/fetch_previews_itunes.py で作成）。
// 試聴URLは変わることがあるので保存せず、開いたときに iTunes の lookup API でまとめて1回だけ問い合わせる。
// 試聴の再生・ジャケット・サブスクのリンクなどの部品は common.js（履修ガチャと共通）

import { decodeSheet, codeFromHash, fetchShortCode, ALL_BRAND } from "./share.js?v=af17f431";
import {
  $, h, getJSON, toast, inkFor, isLight, own, ownStr, ownList, trackIdOf, jacketOf, singerNote, singerOf, cdNote, jacketEl,
  lookupTracks, musicLinks, linkEls, audio, startPreview, stopPreview,
} from "./common.js?v=2ef35c5b";
import { LINKS } from "./config.js?v=fca5d0a0";

const DEFAULT_NAME = "名無しP";

// ---------------------------------------------------------------- data
const DB = { brands: [], themes: [], jackets: {}, jacketAlts: {}, previews: {}, songs: {}, idols: {}, songTags: {}, cds: {} };
const ALL_COLOR = "#57525f";
const UNKNOWN_BRAND = { id: "", name: "", short: "", color: ALL_COLOR, ink: "#fff" };
const brand = (id) => (id === ALL_BRAND.id ? ALL_BRAND : DB.brands.find((b) => b.id === id) || UNKNOWN_BRAND);
const altsOf = (songId, b) => (songId == null ? [] : ownList(DB.jacketAlts, `${b}:${songId}`).length
  ? ownList(DB.jacketAlts, `${b}:${songId}`) : ownList(DB.jacketAlts, String(songId)));
const songOf = (it) => (it.songId == null ? null : ownList(DB.songs, it.brand).find((s) => String(s.id) === String(it.songId)) || null);
const themeText = (t) => (!t ? "" : t.text != null ? t.text : ownStr(DB.themes, t.index));

// 歌って欲しいアイドル（共有用の形）→ 表示する名前と色
function resolveMember(m) {
  const b = brand(m.brand);
  const list = ownList(DB.idols, m.brand);
  if (m.kind === "idol") {
    const idol = list.find((i) => String(i.id) === String(m.id));
    return idol ? { name: idol.name, color: idol.color || b.color } : null; // データから消えたアイドルは出さない
  }
  if (m.kind === "all") return b.short ? { name: `${b.short}全員`, color: b.color } : null;
  if (m.kind === "unit") return { name: m.name, color: list.find((i) => i.group === m.name && i.group_color)?.group_color || b.color };
  return { name: m.name, color: m.color || b.color };
}

// ---------------------------------------------------------------- 試聴（シートの曲を順に）
const player = { cards: [], cur: -1, chain: false, total: 0 };
// 「▶ 4曲続けて試聴する」：数はシートに登録した曲数（試聴の無い曲は飛ばして流す）
const playAllLabel = () => `▶ ${player.total}曲続けて試聴する`;

function setPlaying(i) {
  player.cards.forEach((c, k) => {
    c.el.classList.toggle("playing", k === i && !audio.paused);
    c.btn.setAttribute("aria-label", k === i && !audio.paused ? `「${c.title}」の試聴を止める` : `「${c.title}」を試聴する`);
    if (k !== i) c.bar.style.width = "0%";
  });
  $("#v-playall").textContent = player.chain && !audio.paused ? "■ 試聴を止める" : playAllLabel();
}

async function play(i, chain = false) {
  const c = player.cards[i];
  if (!c?.preview) return;
  // 再生中の曲の ▶ をもう一度押したら止める。
  // 「続けて試聴する」（chain）のときは止めず、フェードアウトしてから先頭から流し直す
  // （1曲目の再生中に押すと、1曲目を止めるだけで何も流れなかったため）
  if (!chain && player.cur === i && !audio.paused) { player.chain = false; await stopPreview(); setPlaying(i); return; }
  player.cur = i; player.chain = chain;
  try {
    await startPreview(c.preview);
    setPlaying(i);
  } catch (e) {
    console.error(e);
    toast("試聴を再生できませんでした");
    setPlaying(-1);
  }
  if (chain) c.el.scrollIntoView({ behavior: "smooth", block: "center" });
}
const nextPlayable = (from) => player.cards.findIndex((c, k) => k > from && c.preview);

audio.addEventListener("timeupdate", () => {
  const c = player.cards[player.cur];
  if (c && audio.duration) c.bar.style.width = `${(audio.currentTime / audio.duration) * 100}%`;
});
audio.addEventListener("pause", () => setPlaying(player.cur));
audio.addEventListener("ended", () => {
  const n = player.chain ? nextPlayable(player.cur) : -1;
  if (n >= 0) play(n, true);
  else { player.chain = false; setPlaying(-1); }
});

// ---------------------------------------------------------------- 表示
function cardEl(it, idx, f, track) {
  const s = songOf(it);
  const title = it.title || s?.title || (it.songId != null ? "（曲が見つかりません）" : "（曲名未入力）");
  const alts = altsOf(it.songId, it.brand);
  const jk = (it.alt >= 0 && alts[it.alt]?.jacket) || (it.songId != null ? jacketOf(DB.jackets, it.songId, it.brand) : "");
  const note = it.songId != null ? singerNote(s, brand(it.brand).name, singerOf(DB.songTags, it.brand, it.songId)) : "";
  const cd = it.alt >= 0 && alts[it.alt] ? "" : cdNote(DB.cds, it.brand, it.songId);
  const members = it.members.map(resolveMember).filter(Boolean);

  const btn = h("button", { type: "button", class: "v-play", "aria-label": `「${title}」を試聴する` },
    h("span", { class: "v-play-icon", "aria-hidden": "true" }));
  const bar = h("span", { class: "v-progress-bar" });
  const links = h("div", { class: "v-links" },
    track?.preview ? null : h("span", { class: "v-nopreview" }, "試聴はありません"),
    linkEls(musicLinks(title, track), LINKS.view));

  const el = h("article", { class: "card v-card" + (track?.preview ? " has-preview" : "") },
    h("div", { class: "card-theme" },
      h("span", { class: "card-no" }, String(idx + 1)),
      h("span", { class: "v-theme" }, themeText(it.theme) || "オススメ曲")),
    // 並び：ジャケット｜曲名・歌唱者 → プレゼン内容 → リンク・歌って欲しいアイドル。
    // スマホではジャケットを小さく左に置き、プレゼン内容を横幅いっぱいで上の方に出す（style.css の .v-body）
    h("div", { class: "card-body v-body" },
      // ジャケットの下に「歌：…」「収録CD：…」
      h("div", { class: "jk-col v-jk-col" },
        h("div", { class: "v-jacket-wrap" },
          jacketEl(jk, it.pos),
          track?.preview ? btn : null),
        note ? h("div", { class: "jk-singer" }, note) : null,
        cd ? h("div", { class: "jk-singer jk-cd" }, cd) : null),
      h("div", { class: "v-head-block" },
        h("div", { class: "v-title-row" },
          // 全ブランドのシートでは、曲ごとにブランドを出す
          f.id === ALL_BRAND.id && it.brand && it.brand !== ALL_BRAND.id
            ? h("span", { class: "v-song-brand", style: { background: brand(it.brand).color, color: brand(it.brand).ink } }, brand(it.brand).name) : null,
          h("h2", { class: "v-title" }, title)),
        track?.preview ? h("div", { class: "v-progress", "aria-hidden": "true" }, bar) : null),
      it.pitch ? h("p", { class: "v-pitch" }, it.pitch) : null,
      h("div", { class: "v-rest" },
        links,
        members.length ? h("div", { class: "members" },
          h("div", { class: "members-label" }, "歌って欲しいアイドル"),
          h("div", { class: "tags" }, members.map((m) =>
            h("span", { class: "tag v-tag" + (isLight(m.color) ? " light" : ""), style: { "--tag-bg": m.color, "--tag-ink": inkFor(m.color) } }, m.name)))) : null),
    ),
  );
  const i = player.cards.length;
  player.cards.push({ el, btn, bar, title, preview: track?.preview || "" });
  btn.addEventListener("click", () => play(i));
  return el;
}

// シートを聴き終えた人の次の行き先：このブランドの他の曲（履修ガチャ）・自分もおすすめを作る
function showNext(f) {
  const box = $("#v-next");
  const one = f.id && f.id !== ALL_BRAND.id; // 1つのブランドのシート
  const toGacha = one ? `gacha?brand=${encodeURIComponent(f.id)}` : "gacha";
  box.replaceChildren(
    h("h2", { class: "v-next-title" }, one ? `${f.name}の曲をもっと聴く` : "アイマスの曲をもっと聴く"),
    h("p", { class: "muted small" }, "履修ガチャで1曲ずつ引いて、その場でお試し視聴できます。"),
    h("div", { class: "v-next-actions" },
      h("a", { class: "btn primary", href: toGacha }, one ? `🎲 ${f.short}の曲をガチャで聴く` : "🎲 履修ガチャで聴く"),
      h("a", { class: "btn", href: "sheet" }, "📣 自分もおすすめを作る")),
  );
  box.hidden = false;
}

function showError(msg) {
  $("#v-name").textContent = "シートを開けませんでした";
  $("#v-brand").hidden = true;
  $(".v-head .brand-line").hidden = true;
  $("#v-items").replaceChildren(h("div", { class: "card v-empty" },
    h("p", {}, msg),
    h("p", {}, h("a", { class: "btn primary", href: "sheet" }, "プレゼンシートを作る"))));
}

async function init() {
  // 短いURL（?s=ID）なら、保存したシートを取りに行く
  const sid = new URLSearchParams(location.search).get("s");
  let code = null;
  if (sid) {
    try { code = await fetchShortCode(sid); } catch (e) { console.error(e); }
    if (!code) { showError("シートが見つかりませんでした。共有されたURLを最後までコピーできているか確認してください。"); return; }
  } else code = codeFromHash();
  if (!code) { showError("URLにシートの内容が入っていません。共有されたURLを最後までコピーできているか確認してください。"); return; }
  let sheet;
  try { sheet = decodeSheet(code); }
  catch (e) {
    console.error(e);
    showError("URLが途中で切れているか、壊れているようです。共有されたURLを最後までコピーできているか確認してください。");
    return;
  }
  let tags;
  [DB.brands, DB.themes, DB.jackets, DB.jacketAlts, DB.previews, tags, DB.cds] = await Promise.all([
    getJSON("data/brands.json"),
    getJSON("data/themes.json", []),
    getJSON("data/jackets.json", {}),
    getJSON("data/jacket_alts.json", {}),
    // 試聴データは毎回新しいか確かめる（変わっていなければ「変更なし」が返るだけなので軽い）。
    // data は「古いものを表示しつつ裏で更新」の設定（_headers）なので、そのままだと試聴データを足した直後に
    // 一度開いたことのある人には、新しく足した曲の試聴が出なかった
    getJSON("data/previews.json", {}, { cache: "no-cache" }),
    getJSON("data/song_tags.json", {}), // 管理者が決めた歌唱者の表示（singer）
    getJSON("data/jacket_cds.json", {}), // ジャケットの下の「収録CD：…」
  ]);
  DB.songTags = tags?.songs || {};
  // 曲名・歌唱者は曲のブランドの曲一覧から、アイドルの色はアイドル一覧から補う
  const known = new Set(DB.brands.map((b) => b.id));
  const songBrands = [...new Set(sheet.items.map((it) => it.brand))].filter((b) => known.has(b));
  const idolBrands = [...new Set(sheet.items.flatMap((it) => it.members.map((m) => m.brand)))].filter((b) => known.has(b));
  await Promise.all([
    ...songBrands.map(async (b) => { DB.songs[b] = await getJSON(`data/songs/${b}.json`, []); }),
    ...idolBrands.map(async (b) => { DB.idols[b] = await getJSON(`data/idols/${b}.json`, []); }),
  ]);

  const f = brand(sheet.from);
  const root = document.documentElement.style;
  root.setProperty("--from", f.color); root.setProperty("--from-ink", f.ink);
  root.setProperty("--to", f.color); root.setProperty("--to-ink", f.ink);
  const name = sheet.name || DEFAULT_NAME;
  document.title = `${name}の${f.name}のおすすめ曲｜アイマス楽曲プレゼンシート`;
  $("#v-name").textContent = name;
  const pill = $("#v-brand");
  pill.textContent = f.name;
  pill.style.background = f.color; pill.style.color = f.ink;

  // 試聴：曲ID → trackId → 試聴URL
  const tid = (it) => trackIdOf(DB.previews, it.brand, it.songId);
  const tracks = await lookupTracks([...new Set(sheet.items.map(tid).filter(Boolean))]);
  $("#v-items").replaceChildren(...sheet.items.map((it, i) => cardEl(it, i, f, tracks.get(tid(it)))));
  showNext(f);

  const playable = player.cards.filter((c) => c.preview).length;
  player.total = sheet.items.length;
  $("#v-playall").textContent = playAllLabel();
  $("#v-playall").hidden = playable < 2;
  $("#v-note").textContent = playable
    ? `${sheet.items.length}曲中${playable}曲を試聴できます（Apple Music・約30秒）`
    : sheet.items.length ? "試聴できる曲はありません" : "曲が入っていません";
  $("#v-playall").onclick = async () => {
    if (player.chain && !audio.paused) { player.chain = false; await stopPreview(); setPlaying(-1); return; }
    const first = nextPlayable(-1);
    if (first >= 0) play(first, true);
  };
}

init()
  .catch((e) => { console.error(e); showError("データの読み込みに失敗しました。ページを再読み込みしてください。"); })
  .finally(() => document.documentElement.classList.remove("booting"));
window.addEventListener("hashchange", () => location.reload());
