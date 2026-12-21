// プレゼンシート（app.js）・共有ページ（view.js）・履修ガチャ（gacha.js）で使う部品
//   要素の作成・データの読み込み・色・ジャケット表示・「歌：…」・Apple Music の試聴（フェード付き）・サブスクへのリンク
// （文言・ボタン・フェードの秒数などの設定は config.js。変えたら python scripts/update_versions.py）
import { FADE_IN_SEC, FADE_OUT_SEC, END_FADE_SEC } from "./config.js?v=fca5d0a0";

export const NOW_PRINTING = "assets/now_printing.png?v=0169369a";
const ITUNES_LOOKUP = "https://itunes.apple.com/lookup";
const PROXY = (u) => `https://wsrv.nl/?url=${encodeURIComponent(u)}&w=600&h=600&fit=inside&output=jpg&q=88`;

export const $ = (sel, root = document) => root.querySelector(sel);
export const h = (tag, attrs = {}, ...children) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style" && typeof v === "object") {
      for (const [p, val] of Object.entries(v)) p.startsWith("--") ? el.style.setProperty(p, val) : (el.style[p] = val);
    } else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    // 文字以外の値（hidden: true など）は、属性ではなくプロパティとして入れる
    else if (k in el && typeof v !== "string") el[k] = v;
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c);
  return el;
};

export async function getJSON(path, fallback, init) {
  try {
    const r = await fetch(path, init);
    if (!r.ok) throw new Error(`${path}: ${r.status}`);
    return await r.json();
  } catch (e) {
    if (fallback !== undefined) return fallback;
    throw e;
  }
}

export function toast(msg, ms = 2600) {
  const t = $("#toast");
  if (!t) return;
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove("show"), ms);
}

// ---------------------------------------------------------------- 色
export function hexToRgb(hex) {
  let x = (hex || "").replace("#", "");
  if (x.length === 3) x = x.split("").map((c) => c + c).join("");
  const n = parseInt(x, 16);
  if (Number.isNaN(n) || x.length !== 6) return null;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function luminance(hex) {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;
  const [r, g, b] = rgb.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
// 背景色の上に載せる文字の色（明るい色には濃い文字、暗い色には白）
export const inkFor = (hex) => (!hexToRgb(hex) ? "#fff" : luminance(hex) > 0.45 ? "#2a2730" : "#ffffff");
// 白に近いイメージカラー（及川雫 #ffffff・桑山千雪など）は白地に溶けるので、タグに縁取りを付ける
export const isLight = (hex) => luminance(hex) > 0.75;

// ---------------------------------------------------------------- データを安全に引く
// URL の中身などは誰でも作れるので、データを引くときは「本当にある項目」だけを見る
// （"constructor" や "__proto__" のような名前で、JavaScript の組み込みのものを引かせない）
export const own = (obj, key) => (obj && Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined);
export const ownStr = (obj, key) => { const v = own(obj, key); return typeof v === "string" ? v : ""; };
export const ownList = (obj, key) => { const v = own(obj, key); return Array.isArray(v) ? v : []; };

// 試聴の trackId（越境曲はブランドごとに別の盤なので「ブランド:曲ID」を先に見る。scripts/fetch_previews_itunes.py）
export function trackIdOf(previews, brandId, songId) {
  if (songId == null) return null;
  const t = own(previews, `${brandId}:${songId}`) ?? own(previews, String(songId));
  return Number.isInteger(t) ? t : null;
}
// ジャケット（越境曲は「ブランド:曲ID」を先に見る）
export const jacketOf = (jackets, songId, brandId) => ownStr(jackets, `${brandId}:${songId}`) || ownStr(jackets, String(songId));

// ---------------------------------------------------------------- 「歌：…」
// app.js の singerNote と同じ考え方。全体曲はブランド名＋全体、ユニットがあればユニット名
export const NOT_UNIT = new Set(["越境曲", "全体曲", "スターリットシーズン", "スタマス", "ディアリースターズ", "XENOGLOSSIA", "ゼノグラシア"]);
export const dropShodai = (n) => n.replace(/\s*[（(]初代[)）]\s*/g, "");
// custom：管理者がガチャの編集画面（gacha?edit=1）で曲ごとに決めた歌唱者の表示（song_tags.json の singer）。あればそれを出す
// ジャケットの下には「歌：…」と出す（ユーザー判断：見出しは「歌：」）
export const SINGER_MAX = 60;
export const singerOf = (songTags, b, id) => {
  const v = songTags && (own(songTags, `${b}:${id}`) || own(songTags, String(id)));
  return typeof v?.singer === "string" ? v.singer.trim().slice(0, SINGER_MAX) : "";
};
export function singerNote(s, brandName, custom = "") {
  if (custom) return `歌：${custom}`;
  if (!s) return "";
  const units = (s.units || []).filter((u) => !NOT_UNIT.has(u));
  // グループごとの全体曲（876プロの vα-liv・ディアリースターズ）は「歌：vα-liv全体」
  if ((s.units || []).includes("全体曲")) return `歌：${units.length ? units.join("、") : brandName}全体`;
  const names = [...new Set((s.singers || []).map(dropShodai))];
  const list = units.length ? units : names;
  return list.length ? `歌：${list.join("、")}` : "";
}

// 「収録CD：「Tulip」」。ジャケットが別の曲の名前の CD になっている曲だけ（data/jacket_cds.json。「ブランド:曲ID」→ CD名。ユーザー判断）
export const cdNote = (cds, b, id) => {
  const cd = id == null ? "" : ownStr(cds, `${b}:${id}`);
  return cd ? `収録CD：「${cd}」` : "";
};

// ---------------------------------------------------------------- ジャケット（app.js の imgUrl・jacketPos を簡略化したもの）
const HOTLINK_HOSTS = new Set(["shinycolors.lantis.jp"]);
function imgUrl(u) {
  try {
    const x = new URL(u);
    if (HOTLINK_HOSTS.has(x.host) && !x.searchParams.has("nr")) { x.searchParams.set("nr", "2"); return x.href; }
  } catch {}
  return u;
}
export function jacketEl(url, pos = "auto", extraClass = "") {
  const box = h("div", { class: `jacket v-jacket ${extraClass}`.trim() });
  const img = h("img", { class: "jk-img", alt: "", decoding: "async" });
  img.referrerPolicy = "no-referrer";
  img.onload = () => {
    const r = img.naturalWidth / (img.naturalHeight || 1);
    // 参照元付きで読まれて差し替え画像（200×200）が返ったら、画像変換サービス経由で読み直す
    if (HOTLINK_HOSTS.has(new URL(img.src, location.href).host) && img.naturalWidth === 200 && img.naturalHeight === 200) {
      img.src = PROXY(url); return;
    }
    if (pos !== "auto") img.style.objectPosition = `${pos} center`;
    else if (r < 0.95) img.style.objectFit = "contain";
    else if (r >= 1.6) img.style.objectPosition = /^https?:\/\/columbia\.jp\//.test(url) ? "right center" : "left center";
  };
  img.onerror = () => { img.onerror = null; img.src = NOW_PRINTING; };
  img.src = url ? imgUrl(url) : NOW_PRINTING;
  box.append(img);
  return box;
}

// ---------------------------------------------------------------- Apple Music の試聴の情報
// 試聴URLは変わることがあるので保存せず、表示するときに iTunes の lookup API でまとめて問い合わせる
// trackId → { preview, url, artist }
export async function lookupTracks(ids) {
  const out = new Map();
  if (!ids.length) return out;
  for (let k = 0; k < ids.length; k += 150) {
    const q = new URLSearchParams({ id: ids.slice(k, k + 150).join(","), country: "JP", entity: "song" });
    try {
      const r = await fetch(`${ITUNES_LOOKUP}?${q}`);
      const d = await r.json();
      for (const t of d.results || []) {
        if (t.wrapperType === "track" && t.trackId) {
          // 念のため、Apple のアドレス（https）以外は使わない
          const okUrl = (u, re) => (typeof u === "string" && re.test(u) ? u : "");
          out.set(t.trackId, {
            preview: okUrl(t.previewUrl, /^https:\/\/[a-z0-9.-]+\.(apple|itunes\.apple|mzstatic)\.com\//i),
            url: okUrl(t.trackViewUrl, /^https:\/\/(music|itunes)\.apple\.com\//i),
            artist: typeof t.artistName === "string" ? t.artistName : "",
          });
        }
      }
    } catch (e) { console.error(e); }
  }
  return out;
}

// ---------------------------------------------------------------- サブスクへのリンク
// Apple Music は曲のページ（無ければ検索）、ほかは「曲名＋アーティスト名」の検索ページ。
// どのページにどれを出すかは config.js の LINKS。サービスを足すときはここに1行足し、style.css に .v-link.名前 の色を足す
export function musicLinks(title, track) {
  const artist = track?.artist ? track.artist.split(/[,、&]/)[0].replace(/\s*[（(]CV.*$/, "").trim() : "";
  const term = encodeURIComponent(artist ? `${title} ${artist}` : title);
  return [
    { cls: "apple", label: track?.url ? "Apple Musicで聴く" : "Apple Musicで探す",
      href: track?.url || `https://music.apple.com/jp/search?term=${encodeURIComponent(title)}` },
    { cls: "spotify", label: "Spotifyで探す", href: `https://open.spotify.com/search/${term}` },
    { cls: "ytmusic", label: "YouTube Musicで探す", href: `https://music.youtube.com/search?q=${term}` },
    // サブスクを使っていない人向け（共有ページ）。公式のMV・ライブ映像・音源も YouTube の検索で見つかる
    { cls: "youtube", label: "YouTubeで探す", href: `https://www.youtube.com/results?search_query=${term}` },
    { cls: "amazon", label: "Amazon Musicで探す", href: `https://music.amazon.co.jp/search/${term}` },
  ];
}
export const linkEls = (links, only) => links.filter((l) => !only || only.includes(l.cls)).map((l) =>
  h("a", { class: `v-link ${l.cls}`, target: "_blank", rel: "noopener noreferrer", href: l.href }, l.label));

// ---------------------------------------------------------------- 試聴の再生（フェード付き）
export const audio = new Audio();
audio.preload = "none";
// 試聴の音源（audio-ssl.itunes.apple.com）は CORS 許可あり。Web Audio で音量を変えるため crossOrigin を付ける
audio.crossOrigin = "anonymous";

// ---- 音量のフェード（いきなり大きな音で鳴って驚かせないように）
// iPhone の Safari は audio.volume を変えられないので、Web Audio の GainNode で音量を動かす。
// Web Audio が使えないブラウザは audio.volume を少しずつ変える
// （フェードの秒数は config.js）
const MAX_GAIN = 0.85;     // 試聴は音圧が高い曲が多いので、少し控えめにする
const fader = { ctx: null, gain: null, timer: 0 };
function setupFader() {
  if (fader.ctx || fader.ctx === false) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    const gain = ctx.createGain();
    gain.gain.value = 0;
    ctx.createMediaElementSource(audio).connect(gain).connect(ctx.destination);
    Object.assign(fader, { ctx, gain });
  } catch (e) {
    console.warn("Web Audio unavailable, fallback to audio.volume", e);
    fader.ctx = false;
  }
}
// 今の音量から to まで sec 秒で変える。終わったら resolve
function fadeTo(to, sec) {
  clearInterval(fader.timer);
  if (fader.gain) {
    const g = fader.gain.gain, now = fader.ctx.currentTime;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(to, now + sec);
    return new Promise((r) => setTimeout(r, sec * 1000));
  }
  return new Promise((r) => {
    const from = audio.volume, t0 = performance.now();
    fader.timer = setInterval(() => {
      const k = Math.min(1, (performance.now() - t0) / (sec * 1000));
      audio.volume = from + (to - from) * k;
      if (k >= 1) { clearInterval(fader.timer); r(); }
    }, 30);
  });
}
function muteNow() {
  clearInterval(fader.timer);
  if (fader.gain) {
    const g = fader.gain.gain;
    g.cancelScheduledValues(fader.ctx.currentTime);
    g.setValueAtTime(0, fader.ctx.currentTime);
  } else audio.volume = 0;
}

// 試聴の終わりが近づいたらフェードアウトする（曲ごとに1回）
let endFading = false;
audio.addEventListener("timeupdate", () => {
  const left = audio.duration - audio.currentTime;
  if (endFading || audio.paused || !Number.isFinite(left) || audio.duration < END_FADE_SEC * 3 || left > END_FADE_SEC) return;
  endFading = true;
  fadeTo(0, Math.max(0.1, left - 0.1));
});

let stopping = null;
// 試聴を始める（別の曲が鳴っていたら短くフェードアウトしてから切り替え、0 からフェードイン）。
// ボタンを押した処理の中で呼ぶこと（ブラウザは操作の中でしか音を出させないため。最初の await より前に準備する）
export async function startPreview(url) {
  setupFader();
  if (fader.ctx && fader.ctx.state === "suspended") fader.ctx.resume().catch(() => {});
  stopping = null;
  if (!audio.paused) await fadeTo(0, FADE_OUT_SEC);
  muteNow();
  endFading = false;
  if (audio.src !== url) audio.src = url;
  audio.currentTime = 0;
  await audio.play();
  fadeTo(MAX_GAIN, FADE_IN_SEC);
}
// フェードアウトしてから止める
export async function stopPreview() {
  if (audio.paused) return;
  const token = (stopping = {});
  await fadeTo(0, FADE_OUT_SEC);
  if (stopping === token) audio.pause();
}
