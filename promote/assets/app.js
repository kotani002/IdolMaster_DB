// アイマス楽曲プレゼンシート
// データ: data/*.json（scripts/fetch_data.py で ふじわらはじめAPI から生成）

// ファイルを変えたら、commit の前に python scripts/update_versions.py を実行する（import の ?v= を自動で付け直す）

// 共有URL（シートの中身を URL に入れる）。曲数・人数・文字数の上限（LIMITS）も share.js にある
import { packState, shareUrl, encodeSheet, createShortUrl, ALL_BRAND, LIMITS } from "./share.js?v=af17f431";
// 共有ページ・履修ガチャと同じ部品
import {
  $, h, getJSON, toast, hexToRgb, inkFor, isLight, NOT_UNIT, dropShodai, NOW_PRINTING, singerNote as singerNoteBase, cdNote,
} from "./common.js?v=2ef35c5b";
// 文言・1枚の曲数などの設定
import { HASHTAG, DEFAULT_NAME, SONGS_PER_IMAGE, IMAGE_SCALE, IMAGE_QUALITY, LISTEN_LEAD, LISTEN_BAND } from "./config.js?v=fca5d0a0";

const STORE_KEY = "imas-presen-v2"; // v2: 初期状態を「曲なし」に変更したので、以前の下書きは引き継がない
// CORS 非対応の画像は出力時だけプロキシ経由で読む（600px に縮小して軽くする）
// 大きな元画像の初回取得は失敗することがあるので、別ホスト名で再挑戦する
const PROXY_OPTS = "w=600&h=600&fit=inside&output=jpg&q=88";
const IMG_PROXIES = [
  (u) => `https://wsrv.nl/?url=${encodeURIComponent(u)}&${PROXY_OPTS}`,
  (u) => `https://images.weserv.nl/?url=${encodeURIComponent(u)}&${PROXY_OPTS}`,
];

const uid = () => Math.random().toString(36).slice(2, 10);

// ---------------------------------------------------------------- data

const DB = { brands: [], themes: [], jackets: {}, jacketAlts: {}, meta: {}, events: [], units: {}, songs: {}, idols: {}, aliases: new Map(), singers: new Map(), cds: {} };

// 楽曲のジャケット。越境曲はブランドごとに別の盤があるので「ブランド:曲ID」を先に見る
function jacketOf(songId, brandId) {
  return DB.jackets[`${brandId}:${songId}`] || DB.jackets[String(songId)];
}
// 選べる公式ジャケット（2ユニットの合同曲など、盤ごとにジャケットが違う曲）。[{ jacket, label, cd }]
// 他ブランドの曲として足した曲（876プロの The world is all one!! など）は「ブランド:曲ID」を先に見る
function altsOf(songId, brandId) {
  if (songId == null) return [];
  return DB.jacketAlts[`${brandId}:${songId}`] || DB.jacketAlts[String(songId)] || [];
}

// データの読み込み（getJSON）は、保存のしかたを _headers（data は5分間そのまま使い、以降は裏で更新）に任せる。
// （以前は no-cache で毎回問い合わせていたが、開くのが遅くなるのでやめた）

// ブランドの曲とアイドルは同時に取りに行く（順番に待たない）。起動時は、保存してあるブランドの分を
// ブランド一覧などと同時に先に取りに行っておく（init の prefetchBrand）
const brandFetches = {};
function prefetchBrand(id) {
  return (brandFetches[id] ??= Promise.all([
    getJSON(`data/songs/${id}.json`).catch(() => null), // 楽曲データの無いブランドは null
    getJSON(`data/idols/${id}.json`).catch(() => []),
  ]));
}
async function ensureBrand(id) {
  if (DB.songs[id] && DB.idols[id]) return;
  const [songs, idols] = await prefetchBrand(id);
  if (!songs && isPickable(brand(id))) { delete brandFetches[id]; return; } // 読めなかったら、次に必要になったとき取り直す
  if (!DB.songs[id]) DB.songs[id] = isPickable(brand(id)) ? songs : [];
  if (!DB.idols[id]) DB.idols[id] = idols;
}

// 画像作成の部品（html2canvas）。ページを開いたときには読まず、画面が出たあと空いた時間か、「画像を作成」を押したときに読む
const HTML2CANVAS_URL = "https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js";
let html2canvasLoad = null;
function loadHtml2canvas() {
  if (typeof html2canvas === "function") return Promise.resolve();
  return (html2canvasLoad ??= new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = HTML2CANVAS_URL; s.async = true;
    s.onload = () => (typeof html2canvas === "function" ? res() : rej(new Error("html2canvas")));
    s.onerror = () => { html2canvasLoad = null; s.remove(); rej(new Error("html2canvas")); }; // 次に押したとき読み直す
    document.head.append(s);
  }));
}

// データを取りに行く間は、起動時と同じ「読み込み中…」を出す（<html class="booting">）。
// すぐ終わる（取得済み・キャッシュ）ときにちらつかないよう、少し待ってから出す。起動中に呼ばれたら外さない
async function withLoading(task) {
  const root = document.documentElement;
  const wasBooting = root.classList.contains("booting");
  const timer = setTimeout(() => root.classList.add("booting"), 120);
  try {
    return await task();
  } finally {
    clearTimeout(timer);
    if (!wasBooting) root.classList.remove("booting");
  }
}
const brand = (id) => (id === ALL_BRAND.id ? ALL_BRAND : DB.brands.find((b) => b.id === id) || DB.brands[0]);
// 「全ブランド」のシートか（曲はどのブランドからでも選べる。カードごとの曲のブランドは it.brand）
const isAll = () => state.from === ALL_BRAND.id;
// おすすめするブランドの曲・アイドルを読む。全ブランドのときは、カードに入っている曲のブランドだけ読み（「歌：…」の表示用）、
// 残りは曲を探すとき（「新しい曲を追加する」・曲名の入力）に loadPool で読む（初回の読み込み量を減らすため：ユーザー判断）
const ensureFrom = () => {
  if (!isAll()) return ensureBrand(state.from);
  const used = new Set(state.items.filter((it) => it.songId).map((it) => it.brand));
  return Promise.all(pickableBrands().filter((b) => used.has(b.id)).map((b) => ensureBrand(b.id)));
};
// 曲の検索に使うブランド・その曲を全部読んだか・読む
const poolIds = () => (isAll() ? pickableBrands().map((b) => b.id) : [state.from]);
const poolReady = () => poolIds().every((b) => DB.songs[b]);
const loadPool = () => Promise.all(poolIds().map(ensureBrand));
// 検索に使う曲の一覧と、曲 → その曲のブランド。全ブランドのときは、ブランドの並び順に全部をつなげる
// （ブランドを越えた曲は複数のブランドの一覧にあるので、同じ曲IDは最初のブランドの1曲だけにする）
const songBrandMap = new WeakMap();
function poolSongs() {
  const ids = poolIds();
  const seen = new Set(), out = [];
  for (const b of ids) for (const s of DB.songs[b] || []) {
    if (!songBrandMap.has(s)) songBrandMap.set(s, b);
    if (isAll() && seen.has(String(s.id))) continue;
    seen.add(String(s.id)); out.push(s);
  }
  return out;
}
const poolBrand = (s) => songBrandMap.get(s) || state.from;
// おすすめするブランドとして選べるブランド。selectable:false は歌唱メンバーの候補にだけ出す（楽曲データがないブランド）
const isPickable = (b) => b.selectable !== false;
const pickableBrands = () => DB.brands.filter(isPickable);

// ---------------------------------------------------------------- state

function newItem(theme = "") {
  return { id: uid(), theme, songId: null, title: "", url: "", jacket: "", jacketAuto: false, pitch: "", members: [] };
}
function defaultState() {
  // ブランドを選ぶ前は「全ブランド」（ユーザー判断）
  return { name: "", from: ALL_BRAND.id, items: [] }; // 最初は曲なし（「＋新しい曲を追加する」が一番上に来る）
}

let state;
function loadState() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
    if (s && Array.isArray(s.items)) return s;
  } catch {}
  return null;
}
let saveTimer = 0;
function saveNow() {
  clearTimeout(saveTimer);
  if (!state) return;
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
  catch { toast("ブラウザへの保存に失敗しました（ブラウザの保存容量が足りない可能性があります）"); }
}
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 250);
}
// 音楽アプリなどに切り替えた瞬間（タブが裏に回る・ページが破棄される直前）に、待たずに保存する。
// スマホのブラウザは裏に回ったタブを予告なく破棄することがあるため。
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") saveNow(); });
window.addEventListener("pagehide", saveNow);
// ブラウザの容量不足による自動削除を避けるよう依頼する（対応ブラウザのみ）
try { navigator.storage?.persist?.(); } catch {}

// ---------------------------------------------------------------- utils


// カナ・ひらがな・全角半角・大小文字の違いを吸収して検索する
function norm(s) {
  return (s || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/[\s・☆★♪!！?？、。,.\-ー〜~'’"”()（）「」『』]/g, "");
}

// 曲の略称：「ブランド:曲ID」（または曲IDだけ）→ 略称（norm したもの）の一覧
async function loadAliases() {
  try {
    const [tags, cds] = await Promise.all([
      getJSON("data/song_tags.json"),
      getJSON("data/jacket_cds.json", {}), // ジャケットの下の「収録CD：…」
    ]);
    DB.cds = cds;
    for (const [k, v] of Object.entries(tags?.songs || {})) {
      const list = Array.isArray(v?.aliases) ? v.aliases.filter((a) => typeof a === "string" && a.trim()) : [];
      if (list.length) DB.aliases.set(k, list.map((a) => [a.trim(), norm(a)]));
      // 管理者が決めた歌唱者の表示（ジャケットの下の「歌：…」）
      if (typeof v?.singer === "string" && v.singer.trim()) DB.singers.set(k, v.singer.trim().slice(0, 60));
    }
    // 読み込む前に描いたカードの「歌：…」「収録CD：…」を付け直す
    for (const el of document.querySelectorAll(".card[data-id] .jacket")) el._drawSinger?.();
  } catch {}
}
const aliasesOf = (b, s) => DB.aliases.get(`${b}:${s.id}`) || DB.aliases.get(String(s.id)) || [];
// 読みが近い曲を探すための形（norm に加えて小さい「っ」も無視する。「はっぴー」→「はぴ」）
const loose = (s) => norm(s).replace(/っ/g, "");
// q の文字が t の中に順番どおりに入っているか（「はぴらき」は「はぴらきじぇとましん」に入っている）
function inOrder(q, t) {
  let i = 0;
  for (const c of t) if (c === q[i] && ++i === q.length) return true;
  return false;
}
// 読みが近い曲は、多くなりすぎないようにこの数まで
const LOOSE_MAX = 10;

// 白と混ぜた淡色（html2canvas 用に color-mix を使わず計算）
function tint(hex, ratio) {
  const rgb = hexToRgb(hex) || [200, 200, 200];
  const m = rgb.map((v) => Math.round(v * ratio + 255 * (1 - ratio)));
  return `rgb(${m.join(",")})`;
}

function applyBrandColors() {
  // （以前は「から／へ」の2ブランドだった名残で --to も使っているので、同じ色を入れる）
  const f = brand(state.from);
  const root = document.documentElement.style;
  root.setProperty("--from", f.color);
  root.setProperty("--from-ink", f.ink);
  root.setProperty("--to", f.color);
  root.setProperty("--to-ink", f.ink);
}

// 曲のブランド（選曲時に記録。未記録の古いデータはおすすめするブランド）
const songBrand = (it) => it.brand || state.from;

function memberColor(m) {
  return m.color || brand(m.brand || state.from).color;
}

function autosize(ta) {
  ta.style.height = "";
  if (!ta.value) return; // 空のときは min-height に任せる（placeholder の折り返しで伸びるのを防ぐ）
  ta.style.height = "auto";
  ta.style.height = ta.scrollHeight + 2 + "px";
}

// ---------------------------------------------------------------- header

function renderHead() {
  const nameIn = $("#in-name");
  const syncFilled = () => nameIn.closest(".field-name").classList.toggle("filled", !!nameIn.value.trim());
  nameIn.value = state.name;
  syncFilled();
  nameIn.oninput = () => { state.name = nameIn.value; syncFilled(); save(); };

  const s = $("#sel-from");
  s.replaceChildren(...pickableBrands().map((b) => h("option", { value: b.id }, b.name)),
    h("option", { value: ALL_BRAND.id }, "全ブランド"));
  s.value = state.from;
  s.onchange = () => changeBrands(s.value);
}

// おすすめするブランドが変わると、別ブランドの曲が入ったカードは矛盾するので確認してリセットする。
// 選んだお題もブランドに合わせて選び直すものなので、すべてのカードで消す
async function changeBrands(nextFrom) {
  // 全ブランドにするときは、どの曲もそのまま使える
  const stale = nextFrom === ALL_BRAND.id ? [] : state.items.filter((it) => it.title.trim() && songBrand(it) !== nextFrom);
  const themed = state.items.filter((it) => it.theme.trim());
  if (stale.length) {
    const names = [...new Set(stale.map((it) => brand(songBrand(it)).name))].join("・");
    const ok = confirm(
      `${names}の曲が${stale.length}曲入っています。\n` +
      `おすすめするブランドを${brand(nextFrom).name}に変えると、これらのカードの曲名・ジャケット・プレゼン内容・歌って欲しいアイドルと、すべてのカードのお題がリセットされます。\n変更しますか？`);
    if (!ok) {
      $("#sel-from").value = state.from;
      return;
    }
    for (const it of stale) {
      Object.assign(it, { title: "", songId: null, url: "", jacket: "", jacketAuto: false, brand: nextFrom, pitch: "", members: [] });
    }
  } else if (themed.length) {
    if (!confirm(`おすすめするブランドを${brand(nextFrom).name}に変えると、選んだお題がリセットされます。\n変更しますか？`)) {
      $("#sel-from").value = state.from;
      return;
    }
  }
  for (const it of state.items) it.theme = "";
  state.from = nextFrom;
  await onBrandChange();
}

async function onBrandChange() {
  await withLoading(ensureFrom);
  $("#sel-from").value = state.from;
  applyBrandColors();
  renderItems();
  save();
}

// ---------------------------------------------------------------- cards

function renderItems() {
  const box = $("#items");
  box.replaceChildren(...state.items.map((it, i) => cardEl(it, i)));
  box.querySelectorAll(".pitch, .theme-input").forEach(autosize);
  // 曲は MAX_SONGS 曲まで（ユーザー判断）。上限に達したら「新しい曲を追加する」を押せなくする
  const full = state.items.length >= MAX_SONGS;
  $("#btn-add").disabled = full;
  $("#btn-add .add-label").textContent = full ? `曲は${MAX_SONGS}曲までです` : "新しい曲を追加する";
}

function cardEl(it, idx) {
  const n = state.items.length;
  const card = h("article", { class: "card", "data-id": it.id });

  // --- お題（○○な曲）
  // 1行入力だとスマホで長いお題が途中で切れるので、折り返せる textarea（改行は入れさせない）にする
  const themeIn = h("textarea", {
    class: "theme-input", rows: "1", maxlength: "40",
    placeholder: "○○な曲（自由に入力できます）", "aria-label": "お題（自由に入力できます）",
    oninput: () => {
      if (/[\r\n]/.test(themeIn.value)) themeIn.value = themeIn.value.replace(/[\r\n]+/g, " ");
      it.theme = themeIn.value; autosize(themeIn); syncChips(); save();
    },
    onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); themeIn.blur(); } },
  });
  themeIn.value = it.theme;
  // 鉛筆アイコン：お題は選ぶだけでなく自由に書き込めることを知らせる
  const themeBox = h("label", { class: "theme-box", title: "お題は自由に入力できます" },
    themeIn, h("span", { class: "theme-edit", "aria-hidden": "true" }, "✎"));
  const chips = h("div", { class: "theme-chips" },
    DB.themes.map((t) => h("button", {
      type: "button", class: "chip", "data-t": t,
      onclick: () => { it.theme = t; themeIn.value = t; autosize(themeIn); syncChips(); save(); card.classList.remove("show-themes"); },
    }, t)));
  function syncChips() {
    chips.querySelectorAll(".chip").forEach((c) => c.classList.toggle("on", c.dataset.t === it.theme));
  }
  syncChips();

  const move = (d) => {
    const j = idx + d;
    if (j < 0 || j >= n) return;
    [state.items[idx], state.items[j]] = [state.items[j], state.items[idx]];
    renderItems(); save();
  };
  const head = h("div", { class: "card-theme" },
    h("span", { class: "card-no" }, String(idx + 1)),
    themeBox,
    h("button", { type: "button", class: "tool theme-pick", title: "お題の候補から選ぶ", onclick: () => card.classList.toggle("show-themes") }, "お題を選ぶ ▾"),
    h("button", { type: "button", class: "tool", title: "上へ", disabled: idx === 0, onclick: () => move(-1) }, "↑"),
    h("button", { type: "button", class: "tool", title: "下へ", disabled: idx === n - 1, onclick: () => move(1) }, "↓"),
    h("button", {
      type: "button", class: "tool danger", title: "この曲を削除",
      onclick: () => {
        const filled = it.title || it.pitch || it.members.length;
        if (filled && !confirm("この曲を削除しますか？")) return;
        state.items.splice(idx, 1);
        renderItems(); save();
      },
    }, "×"),
  );

  // --- ジャケット
  // 自分で画像を設定する機能は無い（不適切な画像を登録・書き出しできないように）。
  // 公式ジャケットが複数ある曲（F＠NTASTIC COMBINATION など）だけ、押すと公式の中から選べる（paintJacket で切り替え）。
  // スマホ（指で操作する画面）はスクロール中に誤ってジャケットに触れやすいので、2回タップで開く。
  // 1回目は「もう一度タップでジャケットを選ぶ」を出して待つ（少し経つと戻る）。マウス・キーボードは1回で開く
  const jacket = h("button", {
    type: "button", class: "jacket", "aria-label": "ジャケット画像",
    onclick: (e) => {
      if (!altsOf(it.songId, it.brand || state.from).length) return;
      const touch = matchMedia("(pointer: coarse)").matches && e.detail !== 0; // detail 0 はキーボード操作
      if (!touch || jacket.classList.contains("armed")) {
        jacket.classList.remove("armed"); clearTimeout(jacket._armT);
        openJacket(it);
        return;
      }
      jacket.classList.add("armed");
      clearTimeout(jacket._armT);
      jacket._armT = setTimeout(() => jacket.classList.remove("armed"), 1500);
    },
  }, h("span", {}));
  // ジャケットは公式のもの（jackets.json と、盤ごとに違う曲の jacket_alts.json）だけ。
  // 以前の版で自分で設定した画像（URL・端末の画像）が保存に残っていたら外し、公式のジャケットに戻す。
  // データ追加前に選んだ曲・URLが更新された曲も、jackets.json の最新の内容で補完する（公式の別の盤を選んだ曲はそのまま）
  {
    const b = it.brand || state.from;
    const jk = it.songId ? jacketOf(it.songId, b) || "" : "";
    const alts = it.songId ? altsOf(it.songId, b).map((a) => a.jacket) : [];
    const keepAlt = it.jacketAlt && alts.includes(it.jacket);
    if (!keepAlt && it.jacket !== jk) {
      Object.assign(it, { jacket: jk, jacketAuto: !!jk, jacketAlt: false, jkPos: "auto" });
      save();
    }
    if (!alts.length && it.jkPos && it.jkPos !== "auto") { it.jkPos = "auto"; save(); } // 位置も選べる曲だけ
  }
  paintJacket(jacket, it);

  // --- 曲名（検索 + 自由入力）
  const songIn = h("input", {
    // スマホ（幅の狭い画面）では長い案内が見切れるので短くする
    class: "song-input", type: "text", value: it.title,
    placeholder: matchMedia("(max-width: 640px)").matches
      ? "曲名・ユニット・アイドルで検索"
      : `${brand(state.from).short}の曲名・ユニット名・アイドル名で検索`,
    autocomplete: "off", autocapitalize: "off", autocorrect: "off", spellcheck: "false",
    "aria-label": "曲名", role: "combobox", "aria-expanded": "false",
  });
  const list = h("ul", { class: "suggest", hidden: true, role: "listbox" });
  const icon = h("span", { class: "song-icon", "aria-hidden": "true" });
  icon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/></svg>';
  const songField = h("div", { class: "song-field" }, h("span", { class: "song-box" }, songIn, icon), list);
  // 曲名が入ったら枠を控えめにする（未入力の間はブランドカラーの破線で目立たせる）
  const syncSongField = () => songField.classList.toggle("filled", !!it.title.trim());
  syncSongField();

  let results = [], active = -1;
  let hitNote = new Map(); // ユニット名・歌唱者名で見つかった曲 → 候補に出す「ユニット：名前」「歌：名前」
  // スマホの日本語入力は変換中の文字が確定されずに残るため、候補をタップした時に
  // 「候補の曲名 + 入力途中の文字」になってしまう。先に入力欄を外して変換を確定させてから曲名で上書きし、
  // 直後に遅れて届く入力イベントも無視する。
  let pickedAt = 0;
  const pick = (s) => {
    if (document.activeElement === songIn) songIn.blur();
    pickedAt = performance.now();
    it.title = s.title; it.songId = s.id; it.url = s.url; it.brand = poolBrand(s);
    // 楽曲の公式ジャケットにする（無ければ NOW PRINTING）
    const jk = jacketOf(s.id, it.brand) || "";
    Object.assign(it, { jacket: jk, jacketAuto: !!jk, jacketAlt: false, jkPos: "auto" });
    paintJacket(jacket, it);
    songIn.value = s.title;
    close(); syncSongField(); save();
  };
  const close = () => { list.hidden = true; songIn.setAttribute("aria-expanded", "false"); active = -1; };
  const draw = () => {
    list.replaceChildren(...(results.length
      ? results.map((s, i) => h("li", {
          role: "option", class: i === active ? "active" : "",
          // 押した瞬間に選ぶとスマホで候補をスクロールできない（触れた曲が選ばれる）ので、タップ（click）で選ぶ。
          // pointerdown は入力欄からフォーカスが外れて候補が閉じないように止めるだけ
          onpointerdown: (e) => e.preventDefault(),
          onclick: () => pick(s),
        }, isAll() ? h("span", { class: "sg-brand", style: { background: brand(poolBrand(s)).color, color: brand(poolBrand(s)).ink } }, brand(poolBrand(s)).short) : null,
        s.title, hitNote.has(s) ? h("small", {}, hitNote.get(s))
          : s.kana && norm(s.kana) !== norm(s.title) ? h("small", {}, s.kana) : null))
      : [h("li", { class: "empty" }, "見つかりません（このまま自由入力もできます）")]));
    list.hidden = false;
    songIn.setAttribute("aria-expanded", "true");
  };
  // 候補の代わりに文を出す（読み込み中など）
  const drawNote = (text) => {
    results = []; active = -1;
    list.replaceChildren(h("li", { class: "empty" }, text));
    list.hidden = false;
    songIn.setAttribute("aria-expanded", "true");
  };
  let waiting = false; // 曲のデータを待っているか（1文字ごとに待ちを増やさない）
  const searchWhenReady = async () => {
    drawNote("曲を読み込み中…");
    if (waiting) return;
    waiting = true;
    await loadPool().catch((e) => console.error(e));
    waiting = false;
    if (document.activeElement !== songIn || it.songId) return; // もう別の所を触っている・曲を選んだ
    if (poolReady()) search();
    else if (songIn.value.trim()) drawNote("曲を読み込めませんでした。通信を確かめて、もう一度入力してください");
  };
  const search = () => {
    const q = norm(songIn.value);
    if (!q) { results = []; close(); return; }
    if (!poolReady()) { searchWhenReady(); return; }
    // 全ブランドのシートは全ブランドの曲から（同じ曲が複数のブランドにあるときは先のブランドの1曲だけ）
    const songs = poolSongs();
    const starts = [], contains = [], byUnit = [], byUnitPart = [], bySinger = [], bySingerPart = [];
    hitNote = new Map();
    // 名前の一部で探すのは2文字から。ただし漢字は1文字でも探す（「翼」→伊吹翼、「凛」→渋谷凛）。
    // かな・英字の1文字（「あ」「a」）はほとんどの人に当たってしまうので探さない
    const partOk = q.length >= 2 || /[\u3400-\u9fff\uf900-\ufaff々]/.test(q);
    // ユニット名（よみでも可）：完全一致はそのユニットの曲を全部、部分一致でも出す（例：「すとれい」→ストレイライト）
    const unitMatch = (u) => {
      const a = norm(u), k = norm(DB.units[u]);
      if (a === q || k === q) return 2;
      return partOk && (a.includes(q) || (k && k.includes(q))) ? 1 : 0;
    };
    for (const s of songs) {
      const a = norm(s.title), k = norm(s.kana);
      if (a.startsWith(q) || k.startsWith(q)) { starts.push(s); continue; }
      if (a.includes(q) || k.includes(q)) { contains.push(s); continue; }
      let best = 0, unit = "";
      for (const u of s.units || []) { const m = unitMatch(u); if (m > best) { best = m; unit = u; } }
      if (best) { (best === 2 ? byUnit : byUnitPart).push(s); hitNote.set(s, `ユニット：${unit}`); continue; }
      // 歌唱者名・よみで探す（「春日 未来」のような空白の有無は区別しない）。
      // フルネーム（またはよみ）と一致した人の曲を先に、名前・よみの一部（「千早」「ちはや」「如月」「翼」など）で当たった人の曲をその後に出す。
      // 旧キャストで登録された曲（「姫野かのん（初代）」）も、今の名前で探して出す
      let hit = 0;
      for (const raw of s.singers || []) {
        const name = dropShodai(raw), a2 = norm(name), k2 = norm(idolKana(name));
        if (a2 === q || k2 === q) { hit = 2; break; }
        if (partOk && (a2.includes(q) || (k2 && k2.includes(q)))) hit = 1;
      }
      if (hit) { (hit === 2 ? bySinger : bySingerPart).push(s); hitNote.set(s, singerNote(s, poolBrand(s))); }
    }
    // アイドル名で見つかった曲は、歌う人数が少ない順（その人が中心の曲を上に）：
    // ソロ曲 → 少人数のユニット曲 → 大人数の曲 → 全体曲 → ブランドを越えた曲（ユーザー判断）。同じ人数ならデータの順
    const crowd = (s) => {
      const u = s.units || [];
      if (u.includes("越境曲")) return 2000;
      if (u.includes("全体曲")) return 1000;
      return new Set((s.singers || []).map(dropShodai)).size;
    };
    const fewFirst = (list) => list.sort((x, y) => crowd(x) - crowd(y)); // sort は安定ソート
    results = starts.concat(contains).slice(0, 30).concat(byUnit, byUnitPart, fewFirst(bySinger), fewFirst(bySingerPart));
    // 略称（管理者が付けた一覧）：完全一致の曲を先に、略称の頭が一致する曲をその後に
    const found = new Set(results);
    const byAlias = [], byAliasPart = [];
    for (const s of songs) {
      if (found.has(s)) continue;
      const hit = aliasesOf(poolBrand(s), s).find(([, a]) => a === q) || (partOk && aliasesOf(poolBrand(s), s).find(([, a]) => a.startsWith(q)));
      if (hit) { (hit[1] === q ? byAlias : byAliasPart).push(s); hitNote.set(s, `略称：${hit[0]}`); }
    }
    results = results.concat(byAlias, byAliasPart);
    // 読みが近い曲（略称の一覧に無い略称のため）：3文字以上で、1文字目が同じで、入力した文字が読み（または曲名）に順番どおり入っている曲。
    // 例：「はぴらき」→ ハッピー☆ラッキー☆ジェットマシーン。候補が増えすぎないよう一番下に LOOSE_MAX 曲まで
    const lq = loose(songIn.value);
    if (lq.length >= 3) {
      for (const s of byAlias.concat(byAliasPart)) found.add(s);
      let n = 0;
      for (const s of songs) {
        if (n >= LOOSE_MAX) break;
        if (found.has(s)) continue;
        const near = [loose(s.kana), loose(s.title)].some((t) => t && t[0] === lq[0] && inOrder(lq, t));
        if (near) { results.push(s); hitNote.set(s, "読みが近い"); n++; }
      }
    }
    active = results.length ? 0 : -1;
    draw();
  };
  songIn.addEventListener("input", () => {
    if (performance.now() - pickedAt < 400) { songIn.value = it.title; return; } // 選曲直後の確定による入力は無視
    it.title = songIn.value; it.songId = null; it.url = ""; it.brand = state.from;
    Object.assign(it, { jacket: "", jacketAuto: false, jacketAlt: false, jkPos: "auto" }); // 一覧に無い曲名はジャケット無し
    paintJacket(jacket, it, true);
    syncSongField();
    save(); search();
  });
  songIn.addEventListener("focus", () => {
    if (!poolReady()) loadPool().catch(() => {}); // 入力している間に読んでおく
    if (songIn.value && !it.songId) search();
  });
  songIn.addEventListener("blur", () => { close(); if (!it.jacket) paintJacket(jacket, it); });
  songIn.addEventListener("keydown", (e) => {
    if (list.hidden || !results.length) return;
    if (e.key === "ArrowDown") { active = (active + 1) % results.length; draw(); e.preventDefault(); }
    else if (e.key === "ArrowUp") { active = (active - 1 + results.length) % results.length; draw(); e.preventDefault(); }
    else if (e.key === "Enter" && active >= 0) { pick(results[active]); e.preventDefault(); }
    else if (e.key === "Escape") close();
  });

  // --- プレゼン内容
  // 1曲につき PITCH_MAX 文字まで（ユーザー判断）。残りの文字数を下に出す
  const pitch = h("textarea", {
    class: "pitch", placeholder: "プレゼン内容：この曲のここが好き！こんな人に刺さる！", maxlength: String(PITCH_MAX), "aria-label": "プレゼン内容",
  });
  // 以前の版で上限より長く書いていた文は、上限で切る
  if (it.pitch.length > PITCH_MAX) { it.pitch = it.pitch.slice(0, PITCH_MAX); save(); }
  pitch.value = it.pitch;
  const pitchCount = h("span", { class: "pitch-count", "aria-live": "polite" });
  const syncCount = () => {
    pitchCount.textContent = `${pitch.value.length}/${PITCH_MAX}文字`; // maxlength と同じ数え方
    pitchCount.classList.toggle("full", pitch.value.length >= PITCH_MAX);
  };
  syncCount();
  pitch.addEventListener("input", () => { it.pitch = pitch.value; autosize(pitch); syncCount(); save(); });
  const pitchBox = h("div", { class: "pitch-box" }, pitch, pitchCount);

  // --- 歌って欲しいアイドル
  const tags = h("div", { class: "tags" });
  const drawTags = () => {
    tags.replaceChildren(
      ...it.members.map((m, i) => {
        const c = memberColor(m);
        return h("span", { class: "tag" + (isLight(c) ? " light" : ""), style: { "--tag-bg": c, "--tag-ink": inkFor(c) } },
          m.name,
          h("button", {
            type: "button", "aria-label": `${m.name}を外す`,
            onclick: () => { it.members.splice(i, 1); drawTags(); save(); },
          }, "×"));
      }),
      h("button", { type: "button", class: "tag-add", onclick: () => openMembers(it, drawTags) }, "＋ アイドルを選ぶ"),
    );
  };
  drawTags();

  // ジャケットの下に「歌：…」「収録CD：…」（曲を選んだ・変えたときは paintJacket から描き直す）
  const singer = h("div", { class: "jk-singer" });
  const cd = h("div", { class: "jk-singer jk-cd" });
  jacket._drawSinger = () => {
    for (const [el, t] of [[singer, singerLine(it)], [cd, cdLine(it)]]) { el.textContent = t; el.hidden = !t; }
  };
  jacket._drawSinger();
  card.append(
    head, chips,
    h("div", { class: "card-body" },
      h("div", { class: "jk-col sheet-jk" }, jacket, singer, cd),
      h("div", { class: "card-main" },
        songField,
        pitchBox,
        h("div", { class: "members" },
          h("div", { class: "members-label" }, "歌って欲しいアイドル"),
          tags),
      ),
    ),
  );
  return card;
}

// 歌唱者名で見つかった曲の候補に出す「歌：…」。ユニットで登録されている曲はユニット名、
// そうでない曲は歌唱者名を全員並べる（ユーザー判断：人数が多くても省略しない）。
// 「越境曲」「全体曲」「スタマス」などは検索用の名前でユニットではないので、ユニット名としては出さない
// （NOT_UNIT・dropShodai は common.js。「ディアリースターズ」は「Dearly Stars」の検索用の別表記）
// アイドル名 → よみ（全ブランドのアイドル一覧から。越境曲の他ブランドの歌唱者も、よみで探せるように）
// （アイドル一覧はブランドを開いたときに読み込むので、読み込んだブランドが増えたら作り直す）
let kanaByName = null, kanaBrands = 0;
function idolKana(name) {
  const loaded = Object.keys(DB.idols).length;
  if (!kanaByName || kanaBrands !== loaded) {
    kanaBrands = loaded;
    kanaByName = new Map();
    for (const list of Object.values(DB.idols)) for (const i of list || []) if (i.kana && !kanaByName.has(i.name)) kanaByName.set(i.name, i.kana);
  }
  return kanaByName.get(name) || "";
}
// ジャケットの下に出す「歌：…」。管理者が決めた表示（song_tags.json の singer）があればそれ、無ければ自動（ユーザー判断）
function singerLine(it) {
  if (!it.songId) return "";
  const b = it.brand || state.from;
  const custom = DB.singers.get(`${b}:${it.songId}`) || DB.singers.get(String(it.songId));
  if (custom) return `歌：${custom}`;
  const s = (DB.songs[b] || []).find((x) => String(x.id) === String(it.songId));
  return s ? singerNote(s, b) : "";
}
// その下の「収録CD：…」（別の公式ジャケットを選んだ曲には出さない）
const cdLine = (it) => (it.jacketAlt ? "" : cdNote(DB.cds, it.brand || state.from, it.songId));
// 全体曲は「歌：SideM全体」のようにブランド名＋全体（ユーザー判断）。複数ユニットは「歌：Beit、Jupiter、THE 虎牙道」
// （作り方は common.js の singerNote と同じ。ここではブランドIDで呼べるようにする）
const singerNote = (s, b = state.from) => singerNoteBase(s, brand(b).name);

const JK_WAIT = "楽曲を選ぶと自動で更新されます";
const JK_FAIL = "この曲のジャケット画像はありません";
// ジャケット未設定の曲に出す画像は common.js の NOW_PRINTING（scripts/make_now_printing.py で作成）

// ジャケットの表示位置。表と裏が横に並んだジャケットを正方形の中央で切ると背表紙が映るので、
// 横長（幅が高さの WIDE_RATIO 倍以上）の画像は表紙側を見せる。今のデータで横長なのはランティスの
// MTG01（表紙が左半分）と MTG11（左右とも同じ絵柄）なので、自動では左側にする。外れたらジャケット設定で選び直せる
const JK_POSITIONS = [["auto", "自動"], ["left", "左"], ["center", "中央"], ["right", "右"]];
const WIDE_RATIO = 1.6;
const ratioCache = new Map();
function imageRatio(url) {
  if (!url) return Promise.resolve(1);
  url = imgUrl(url);
  if (!ratioCache.has(url)) {
    ratioCache.set(url, new Promise((res) => {
      const img = new Image();
      img.referrerPolicy = "no-referrer";
      img.onload = () => res(img.naturalWidth / (img.naturalHeight || 1));
      img.onerror = () => res(1);
      img.src = url;
    }));
  }
  return ratioCache.get(url);
}

// 参照元（Referer）付きで読み込むと「This image was hotlinked」画像を返す配信元。
// index.html で参照元を送らない設定にしているが、Chrome は CSS の背景画像の読み込みには参照元を付けてしまう。
// そのためジャケットは CSS 背景ではなく <img referrerpolicy="no-referrer"> で表示する（setBg）。
// 一度でも差し替え画像を受け取ったブラウザは同じURLだとキャッシュの差し替え画像を出し続ける
// （配信元がキャッシュ期限を付けていないため長く残る）ので、配信元が無視するクエリを付けて別URLにする
const HOTLINK_HOSTS = new Set(["shinycolors.lantis.jp"]);
const HOTLINK_NR = "2"; // 以前の版（CSS 背景で表示）で「?nr=1」に差し替え画像がキャッシュされているので変更
const hotlinkFallback = new Map(); // 元URL → 差し替え画像を受け取ったときの代わりのURL（画像変換サービス経由）
function imgUrl(u) {
  if (!u || u.startsWith("data:")) return u;
  if (hotlinkFallback.has(u)) return hotlinkFallback.get(u);
  try {
    const x = new URL(u);
    if (HOTLINK_HOSTS.has(x.host) && !x.searchParams.has("nr")) { x.searchParams.set("nr", HOTLINK_NR); return x.href; }
  } catch {}
  return u;
}
// それでも差し替え画像（200×200）が返ってきたら（拡張機能などで参照元が送られている等）、
// 画像変換サービスに配信元から取ってきてもらう。サービス側は参照元を送らないので本物が返る
function isHotlinkPlaceholder(u, img) {
  try { return HOTLINK_HOSTS.has(new URL(u).host) && img.naturalWidth === 200 && img.naturalHeight === 200; }
  catch { return false; }
}
// 縦長のジャケット（Blu-ray サイズ・ボックス物など）は正方形に切らず、全体が入るように引きで表示する
const TALL_RATIO = 0.95;
const FIT_WHOLE = "contain"; // jacketPos が返す特別な値：切らずに全体を表示
async function jacketPos(url, pos) {
  if (pos && pos !== "auto") return `${pos} center`;
  const r = await imageRatio(url);
  if (r < TALL_RATIO) return FIT_WHOLE;
  if (r < WIDE_RATIO) return "center";
  // 日本コロムビア（765AS）の横長画像は見開き（左が裏・右が表）なので右側、ほかは左側
  return /^https?:\/\/columbia\.jp\//.test(url) ? "right center" : "left center";
}

// ジャケット枠の表示：画像 / 選曲待ち / ジャケット無し・読み込み失敗（NOW PRINTING）
// typing=true の間は入力途中なので失敗表示にしない
function paintJacket(el, it, typing = false) {
  el._drawSinger?.();
  const span = el.querySelector("span");
  const token = (el._tok = (el._tok || 0) + 1);
  // 押せるのは公式ジャケットが複数ある曲だけ
  const canPick = !!it.songId && altsOf(it.songId, it.brand || state.from).length > 0;
  el.classList.toggle("can-pick", canPick);
  el.setAttribute("aria-label", canPick ? "ジャケットを選ぶ" : "ジャケット画像");
  el.tabIndex = canPick ? 0 : -1;
  const fail = () => {
    // 未設定・読み込み失敗は「NOW PRINTING...」画像を出し、上に「ジャケット画像はありません」の案内を重ねる
    setBg(el, NOW_PRINTING);
    setBgPos(el, "");
    el.classList.add("is-failed");
    span.textContent = JK_FAIL;
  };
  el.classList.remove("is-failed");
  if (it.jacket) {
    setBg(el, it.jacket);
    setBgPos(el, "");
    jacketPos(it.jacket, it.jkPos).then((p) => { if (el._tok === token) setBgPos(el, p); });
    const img = new Image();
    img.referrerPolicy = "no-referrer";
    img.onerror = () => { if (el._tok === token) fail(); };
    img.onload = () => {
      if (!isHotlinkPlaceholder(it.jacket, img) || hotlinkFallback.has(it.jacket)) return;
      hotlinkFallback.set(it.jacket, IMG_PROXIES[0](it.jacket));
      if (el._tok === token) setBg(el, it.jacket);
    };
    img.src = imgUrl(it.jacket);
    return;
  }
  setBg(el, "");
  if (!typing && (it.songId || it.title.trim())) fail();
  else span.textContent = JK_WAIT;
}

// 枠にジャケット画像を表示する（CSS 背景だと参照元が送られてしまうので <img> を重ねる。見た目は cover と同じ）
function setBg(el, url) {
  let img = el.querySelector(":scope > img.jk-img");
  if (!url) {
    img?.remove();
    el.classList.remove("has-img");
    return;
  }
  if (!img) {
    img = document.createElement("img");
    img.className = "jk-img";
    img.alt = "";
    img.referrerPolicy = "no-referrer";
    img.decoding = "async";
    el.prepend(img);
  }
  const src = imgUrl(url);
  if (img.getAttribute("src") !== src) img.src = src;
  el.classList.add("has-img");
}
// 表示位置（object-position）。横長ジャケットの左寄せ・ユーザーの選び直しに使う。縦長は全体表示（contain）
function setBgPos(el, pos) {
  const img = el.querySelector(":scope > img.jk-img");
  if (!img) return;
  const whole = pos === FIT_WHOLE;
  img.style.objectFit = whole ? "contain" : "";
  img.style.objectPosition = whole ? "center" : pos || "";
}

// ---------------------------------------------------------------- member dialog

// 初期表示は「その曲のブランド」のアイドル。ブランドのタグで他ブランドにも切り替えられる
const memDlg = { item: null, onDone: null, brand: "", group: "" };

async function openMembers(item, onDone) {
  memDlg.item = item; memDlg.onDone = onDone;
  memDlg.brand = songBrand(item); memDlg.group = "";
  await withLoading(() => Promise.all(DB.brands.map((b) => ensureBrand(b.id))));
  $("#mem-brand").textContent = item.title ? `「${item.title}」` : "";
  $("#mem-search").value = "";
  $("#mem-custom-in").value = "";
  drawBrandChips();
  drawGroupChips();
  drawMemList();
  $("#dlg-members").showModal();
  if (matchMedia("(pointer:fine)").matches) $("#mem-search").focus();
}

// タグの選択肢：各ブランド + イベント（デレミリ対バンなど、出演者で絞り込む）
// memDlg.brand は ブランドID か "event:<イベントID>"
const EVENT_PREFIX = "event:";
const isEventTab = (v) => v.startsWith(EVENT_PREFIX);
const ALL_COLOR = "#57525f"; // 「全員」タグ（ブランドをまたぐもの）の色
const eventOf = (v) => DB.events.find((e) => EVENT_PREFIX + e.id === v);
// イベント内のブランドの並び順＝ events.json に最初に出てくる順（デレミリ：デレ→ミリオン、エムシャニ：SideM→シャニマス）
const eventBrandRank = (ev) => {
  const order = [...new Set(ev.days.flatMap((d) => d.members.map((m) => m.brand)))];
  return (b) => { const k = order.indexOf(b); return k < 0 ? order.length : k; };
};

function drawBrandChips() {
  const box = $("#mem-brands");
  const pick = (v) => { memDlg.brand = v; memDlg.group = ""; drawBrandChips(); drawGroupChips(); drawMemList(); };
  box.replaceChildren(
    ...DB.brands.map((b) => {
      const on = b.id === memDlg.brand;
      return h("button", {
        type: "button", class: "chip brand-chip" + (on ? " on" : ""), "aria-pressed": String(on),
        style: on ? { background: b.color, borderColor: b.color, color: b.ink } : { borderColor: b.color },
        onclick: () => pick(b.id),
      }, b.short);
    }),
    ...DB.events.map((e) => {
      const v = EVENT_PREFIX + e.id, on = v === memDlg.brand;
      return h("button", {
        type: "button", class: "chip event-chip" + (on ? " on" : ""), "aria-pressed": String(on),
        title: e.title, onclick: () => pick(v),
      }, e.name);
    }),
  );
  scrollChipIntoView(box);
  // スマホ用のプルダウン（ブランドと合同ライブを分けて並べる。選んだブランドの色を枠に付ける）
  const sel = $("#mem-brand-sel");
  sel.replaceChildren(
    h("optgroup", { label: "ブランド" }, ...DB.brands.map((b) => h("option", { value: b.id }, b.name))),
    ...(DB.events.length ? [h("optgroup", { label: "合同ライブ・イベント" },
      ...DB.events.map((e) => h("option", { value: EVENT_PREFIX + e.id }, e.name)))] : []),
  );
  sel.value = memDlg.brand;
  const cur = DB.brands.find((b) => b.id === memDlg.brand);
  sel.style.borderColor = cur ? cur.color : ALL_COLOR;
  sel.onchange = () => pick(sel.value);
}

// スマホではタグが横スクロールの1行になるので、選択中のタグが見える位置までずらす
function scrollChipIntoView(box) {
  const on = box.querySelector(".chip.on");
  if (!on || box.scrollWidth <= box.clientWidth) return;
  const left = on.offsetLeft - box.offsetLeft;
  if (left < box.scrollLeft || left + on.offsetWidth > box.scrollLeft + box.clientWidth) box.scrollLeft = Math.max(0, left - 24);
}

// いま表示する候補（ブランドならそのアイドル、イベントなら出演日ごとの出演者）
function memberPool() {
  const ev = eventOf(memDlg.brand);
  if (!ev) {
    const b = memDlg.brand;
    return (DB.idols[b] || []).map((i) => ({ ...i, brand: b, groups: i.group ? [i.group] : [] }));
  }
  const pool = new Map();
  for (const d of ev.days) {
    for (const m of d.members) {
      const key = m.brand + ":" + m.name;
      if (!pool.has(key)) {
        const i = (DB.idols[m.brand] || []).find((x) => x.name === m.name) || { name: m.name, kana: "", cv: "", color: "" };
        pool.set(key, { ...i, brand: m.brand, groups: [] });
      }
      pool.get(key).groups.push(d.id);
    }
  }
  // 並び順：イベントのブランド順（対バンの出演日をまたいでも、ブランドごとにまとまる）
  const rank = eventBrandRank(ev);
  return [...pool.values()].sort((a, b) => rank(a.brand) - rank(b.brand)); // sort は安定ソート
}

function groupOptions() {
  const ev = eventOf(memDlg.brand);
  if (ev) return ev.days.map((d) => ({ key: d.id, label: d.label }));
  const idols = DB.idols[memDlg.brand] || [];
  const groups = [...new Set(idols.map((i) => i.group).filter(Boolean))];
  // ユニットの色があれば（シャニマス・SideM）タグの縁に付ける
  const colorOf = (g) => (idols.find((i) => i.group === g && i.group_color) || {}).group_color || "";
  return groups.length > 1 ? groups.map((g) => ({ key: g, label: g, color: colorOf(g) })) : [];
}

function drawGroupChips() {
  const opts = groupOptions();
  const gbox = $("#mem-groups");
  gbox.replaceChildren(...(opts.length
    ? [{ key: "", label: "すべて" }, ...opts].map((o) => h("button", {
        type: "button", class: "chip" + (o.key === memDlg.group ? " on" : ""), "data-g": o.key,
        style: o.color ? { borderColor: isLight(o.color) ? "#cfc8bc" : o.color, borderLeft: `6px solid ${o.color}` } : {},
        onclick: () => { memDlg.group = o.key; gbox.querySelectorAll(".chip").forEach((c) => c.classList.toggle("on", c.dataset.g === o.key)); drawMemList(); },
      }, o.label))
    : []));
  gbox.scrollLeft = 0;
  scrollChipIntoView(gbox);
  setupChipArrows($("#mem-groups-wrap"));
}

// 横スクロールのタグの左右に矢印ボタンを出す（続きがある側だけ）。押すと表示幅の7割ずつ動く
const chipArrowUpdaters = new Set(); // 画面の幅が変わったら測り直す（消えた列は外す）
window.addEventListener("resize", () => {
  for (const u of chipArrowUpdaters) { if (u.wrap.isConnected) u(); else chipArrowUpdaters.delete(u); }
});
function setupChipArrows(wrap) {
  const row = wrap.querySelector(".chip-row, .mem-alls");
  const [left, right] = wrap.querySelectorAll(".chip-arrow");
  const update = () => {
    const max = row.scrollWidth - row.clientWidth;
    left.hidden = !(max > 4 && row.scrollLeft > 4);
    right.hidden = !(max > 4 && row.scrollLeft < max - 4);
    wrap.classList.toggle("at-start", left.hidden);
    wrap.classList.toggle("at-end", right.hidden);
  };
  if (!wrap._arrows) {
    wrap._arrows = true;
    const step = (dir) => row.scrollBy({ left: dir * Math.max(120, row.clientWidth * 0.7), behavior: "smooth" });
    left.onclick = () => step(-1);
    right.onclick = () => step(1);
    row.addEventListener("scroll", update, { passive: true });
    update.wrap = wrap;
    chipArrowUpdaters.add(update);
  }
  // ダイアログを開く前に描いたときは幅が 0 なので、開いたあとにも測り直す
  requestAnimationFrame(update);
  setTimeout(update, 80);
}

// 「○○全員」タグ：個別のアイドルを選ばず、まとめて1つのタグとして追加する
function allRows(searching = false) {
  const ev = eventOf(memDlg.brand);
  if (!ev) {
    const b = brand(memDlg.brand);
    if (memDlg.group) {
      // ユニットで分けているブランド（シャニマス・SideM）は、ユニット名を1つのタグとして追加できる（色はユニットの色）
      const u = (DB.idols[b.id] || []).find((i) => i.group === memDlg.group && i.group_color);
      return u ? [{ label: u.group, brand: b.id, color: u.group_color }] : [];
    }
    return [{ label: `${b.short}全員`, brand: b.id, color: b.color }];
  }
  const rows = [];
  const rank = eventBrandRank(ev);
  for (const d of ev.days) {
    if (memDlg.group && memDlg.group !== d.id) continue;
    const day = d.label.split(/\s/)[0]; // "Day1 2/27(土)" → "Day1"
    rows.push({ label: `${day}全員`, brand: "", color: ALL_COLOR });
    // ブランド別（Day1シンデレラ全員など）は、出演日を選んだとき（か検索したとき）だけ出す。
    // 「すべて」のときは Day ごとの全員だけにして、スマホでも横にはみ出さないようにする
    if (!memDlg.group && !searching) continue;
    const ids = [...new Set(d.members.map((m) => m.brand))].sort((a, b) => rank(a) - rank(b));
    for (const id of ids) rows.push({ label: `${day}${brand(id).short}全員`, brand: id, color: brand(id).color });
  }
  return rows;
}

// 歌って欲しいアイドル（タグ）はもう足せないか（上限 MAX_TAGS。超えるときは知らせる）
function tagsFull(it) {
  if (it.members.length < MAX_TAGS) return false;
  toast(`歌って欲しいアイドルは1曲${MAX_TAGS}人までです`);
  return true;
}

function toggleMember(m) {
  const it = memDlg.item;
  const k = it.members.findIndex((x) => x.name === m.name);
  if (k >= 0) it.members.splice(k, 1);
  else if (tagsFull(it)) return;
  else it.members.push(m);
  drawMemList(); memDlg.onDone?.(); save();
}

function drawMemList() {
  const it = memDlg.item;
  const showBrand = isEventTab(memDlg.brand); // イベントでは両ブランドが混ざるのでブランド名も出す
  const q = norm($("#mem-search").value);
  const idols = memberPool().filter((i) =>
    (!memDlg.group || i.groups.includes(memDlg.group)) &&
    (!q || norm(i.name).includes(q) || norm(i.kana).includes(q) || norm(i.cv).includes(q)));
  const chosen = new Set(it.members.map((m) => m.name));
  // 「全員」は1行にまとめた小さめのボタンにする（全幅の行が並ぶと、スマホでアイドル一覧が画面外に押し出されるため）
  const allBtns = allRows(!!q).filter((r) => !q || norm(r.label).includes(q)).map((r) => h("button", {
    type: "button", class: "mem-all" + (chosen.has(r.label) ? " on" : ""), "aria-pressed": String(chosen.has(r.label)),
    onclick: () => toggleMember({ name: r.label, color: r.color, brand: r.brand, all: true }),
  }, h("span", { class: "dot", style: { "--c": r.color } }), r.label));
  // 合同ライブでは「Day1全員」「Day1SideM全員」…と数が多く見切れるので、ユニットのタグと同じく左右の矢印を付ける
  const allsWrap = allBtns.length
    ? h("div", { class: "chip-scroll mem-alls-wrap" },
        h("button", { type: "button", class: "chip-arrow left", "aria-label": "左へ", hidden: true }, "‹"),
        h("div", { class: "mem-alls" }, h("span", { class: "mem-alls-label" }, "まとめて1タグで追加"), ...allBtns),
        h("button", { type: "button", class: "chip-arrow right", "aria-label": "右へ", hidden: true }, "›"))
    : null;
  const alls = allsWrap ? [allsWrap] : [];
  const prevScroll = $("#mem-list .mem-alls")?.scrollLeft || 0; // 押すたびに描き直すので、横の位置を引き継ぐ
  $("#mem-list").replaceChildren(...alls, ...idols.map((i) => {
    const b = brand(i.brand);
    // CV はふだん出さない。CV で検索して見つかった人（名前・よみでは当たらない人）にだけ、理由が分かるよう出す
    const byCv = q && i.cv && norm(i.cv).includes(q) && !norm(i.name).includes(q) && !norm(i.kana).includes(q);
    const sub = [showBrand ? b.short : "", byCv ? `CV.${i.cv}` : ""].filter(Boolean).join(" / ");
    return h("button", {
      type: "button", class: "mem-item" + (chosen.has(i.name) ? " on" : ""), "aria-pressed": String(chosen.has(i.name)),
      onclick: () => {
        const k = it.members.findIndex((m) => m.name === i.name);
        if (k >= 0) it.members.splice(k, 1);
        else if (tagsFull(it)) return;
        else it.members.push({ name: i.name, color: i.color || "", brand: b.id });
        drawMemList(); memDlg.onDone?.(); save();
      },
    }, h("span", { class: "dot", style: { "--c": i.color || b.color } }),
       h("span", {}, i.name, sub ? h("small", {}, sub) : null));
  }));
  if (allsWrap) {
    allsWrap.querySelector(".mem-alls").scrollLeft = prevScroll;
    setupChipArrows(allsWrap);
  }
  $("#mem-count").textContent = `${it.members.length}/${MAX_TAGS}人選択中`;
}

function addCustomMember() {
  const inp = $("#mem-custom-in");
  const name = inp.value.trim();
  if (!name || !memDlg.item) return;
  const b = isEventTab(memDlg.brand) ? songBrand(memDlg.item) : memDlg.brand;
  if (!memDlg.item.members.some((m) => m.name === name)) {
    if (tagsFull(memDlg.item)) return;
    memDlg.item.members.push({ name, color: "", brand: b });
  }
  inp.value = "";
  drawMemList(); memDlg.onDone?.(); save();
}

// ---------------------------------------------------------------- jacket dialog

const jkDlg = { item: null, value: "", pos: "auto" };

function openJacket(item) {
  jkDlg.item = item; jkDlg.value = item.jacket || ""; jkDlg.pos = item.jkPos || "auto";
  paintJkPreview();
  $("#dlg-jacket").showModal();
}

// プレビューと「表示する位置」ボタン（画像があるときだけ出す）
function paintJkPreview() {
  const pv = $("#jk-preview");
  setBg(pv, jkDlg.value);
  setBgPos(pv, "");
  const v = jkDlg.value, pos = jkDlg.pos;
  if (v) jacketPos(v, pos).then((p) => { if (jkDlg.value === v && jkDlg.pos === pos) setBgPos(pv, p); });
  const box = $("#jk-pos");
  box.hidden = !v;
  box.querySelector(".jk-pos-btns").replaceChildren(...JK_POSITIONS.map(([id, label]) => h("button", {
    type: "button", class: "chip" + (id === pos ? " on" : ""), "aria-pressed": String(id === pos),
    onclick: () => { jkDlg.pos = id; paintJkPreview(); },
  }, label)));
  // 盤ごとにジャケットが違う曲（F＠NTASTIC COMBINATION の合同曲など）は、公式ジャケットから選べる
  const alts = altsOf(jkDlg.item?.songId, jkDlg.item?.brand || state.from);
  const altBox = $("#jk-alts");
  altBox.hidden = !alts.length;
  altBox.querySelector(".jk-alt-btns").replaceChildren(...alts.map((a) => {
    const on = a.jacket === v;
    const img = h("img", { alt: "", loading: "lazy", decoding: "async" });
    img.referrerPolicy = "no-referrer";
    img.src = imgUrl(a.jacket);
    return h("button", {
      type: "button", class: "jk-alt" + (on ? " on" : ""), "aria-pressed": String(on), title: a.cd,
      onclick: () => { jkDlg.value = a.jacket; jkDlg.pos = "auto"; paintJkPreview(); },
    }, img, h("span", {}, a.label));
  }));
}

// ---------------------------------------------------------------- export

function blobToDataURL(b) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(b); });
}
async function fetchImage(u, ms = 8000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms); // 応答がない画像で出力が止まらないように
  const r = await fetch(u, { mode: "cors", credentials: "omit", signal: ctl.signal }).finally(() => clearTimeout(timer));
  if (!r.ok) throw new Error(String(r.status));
  const b = await r.blob();
  if (!b.type.startsWith("image/")) throw new Error("not image");
  return blobToDataURL(b);
}
// 画像出力用にジャケットを data URL 化（CORS 不可なら画像プロキシ経由で再挑戦）
async function resolveJacket(u) {
  if (!u) return "";
  if (u.startsWith("data:")) return u;
  u = imgUrl(u);
  try { return await fetchImage(u); } catch {}
  for (const proxy of IMG_PROXIES) {
    try { return await fetchImage(proxy(u), 20000); } catch {}
  }
  return null;
}

// 画像に入れるカード（何か入力のあるもの）
const exportItems = () => state.items.filter((it) => it.title || it.pitch || it.members.length || it.jacket);

// 1枚の画像。items は exportItems() の一部、start はその最初のカードの通し番号（0始まり）、
// page / pages は「何枚目／全何枚」（1枚だけのときは出さない）
// 出力する画像。X のタイムラインで切られない比率にする（ユーザー判断）。
// ・4曲：横長 4:3（1500×1125）。曲のカードを2列×2段に並べる
// ・1〜3曲：縦長 3:4（1350×1800）。以前と同じく曲のカードを縦に並べる（style.css の .x-sheet.port）
// 入りきらない文（曲名・プレゼン内容・歌唱者）と歌って欲しいアイドルは、画像にする直前に fitSheet で「…」に切る
function buildSheet(items, jackets, start = 0, page = 1, pages = 1) {
  const f = brand(state.from);
  const bg = `linear-gradient(160deg, ${tint(f.color, 0.26)} 0%, #fbf8f3 34%, #fbf8f3 66%, ${tint(f.color, 0.18)} 100%)`;
  const port = items.length < 4;
  const rows = port ? items.length : Math.ceil(items.length / 2);
  return h("div", { class: `x-sheet ${port ? "port" : "land"} rows-${rows}`, style: { backgroundImage: bg } },
    h("div", { class: "x-head" },
      h("div", { class: "x-name" }, state.name.trim() || DEFAULT_NAME),
      h("div", { class: "x-sub" },
        h("span", { class: "x-pill", style: { background: f.color, color: f.ink } }, f.name),
        h("span", {}, "のおすすめ曲")),
      pages > 1 ? h("div", { class: "x-page", style: { background: f.color, color: f.ink } }, `${page} / ${pages}`) : null,
    ),
    h("div", { class: "x-items" }, items.map((it, j) => {
      const i = start + j;
      const jk = jackets.get(it.id);
      return h("div", { class: "x-card" + (!port && j === items.length - 1 && items.length % 2 ? " wide" : "") },
        h("div", { class: "x-theme", style: { background: tint(f.color, 0.2), borderBottom: `3px solid ${tint(f.color, 0.45)}` } },
          h("span", { class: "x-no", style: { background: f.color, color: f.ink } }, String(i + 1)),
          h("span", { class: "x-theme-text" }, it.theme.trim() || "オススメ曲")),
        h("div", { class: "x-body" },
          h("div", { class: "x-jk-col" },
            h("div", { class: "x-jacket", style: jk.src ? { backgroundImage: `url("${jk.src}")`,
              ...(jk.pos === FIT_WHOLE ? { backgroundSize: "contain", backgroundPosition: "center" } : { backgroundPosition: jk.pos }) } : {} },
              jk.src ? "" : "NO IMAGE",
              // 試聴できそうな曲（一覧から選んだ曲）には、共有ページと同じ ▶ を描いて「聴ける」と気付いてもらう
              it.songId ? h("span", { class: "x-play", style: { background: f.color } }, h("span", { class: "x-play-icon", style: { borderLeftColor: f.ink } })) : null),
            singerLine(it) ? h("div", { class: "x-singer" }, singerLine(it)) : null,
            cdLine(it) ? h("div", { class: "x-singer x-cd" }, cdLine(it)) : null),
          h("div", { class: "x-main" },
            // 全ブランドのシートでは、曲ごとにブランドを出す
            isAll() && songBrand(it) !== ALL_BRAND.id ? h("div", { class: "x-brand", style: { background: brand(songBrand(it)).color, color: brand(songBrand(it)).ink } }, brand(songBrand(it)).name) : null,
            h("div", { class: "x-title" }, it.title.trim() || "（曲名未入力）"),
            h("div", { class: "x-pitch" }, it.pitch.trim()),
            it.members.length ? h("div", { class: "x-mem-label" }, "歌って欲しいアイドル") : null,
            it.members.length ? h("div", { class: "x-tags" }, it.members.map((m) => {
              const c = memberColor(m);
              // 白に近い色は縁取り（html2canvas が確実に描ける border で付ける）
              const edge = isLight(c) ? { border: "2px solid rgba(0,0,0,.18)", padding: "3px 14px 5px" } : {};
              return h("span", { class: "x-tag", style: { background: c, color: inkFor(c), ...edge } }, m.name);
            })) : null,
          ),
        ),
      );
    })),
    // 画像だけ見て終わらないよう、共有URLから試聴できることを書く（ポストの文章と同じ言い方）
    h("div", { class: "x-listen", style: { background: f.color, color: f.ink } }, LISTEN_BAND),
    h("div", { class: "x-foot" },
      h("span", {}, h("b", {}, HASHTAG), "　", location.host + location.pathname.replace(/index\.html$/, "")),
      h("span", {}, "楽曲データ：ふじわらはじめ (CC BY-NC 4.0)")),
  );
}

// ---- 画像の中で入りきらないものを「…」にする（カードの大きさは決まっているので、長い文や人数の多い曲はあふれる）
// 続きは共有ページで読める。html2canvas は CSS の line-clamp を描けないので、文字を実際に切って「…」を付ける
const ELLIPSIS = "…";
// el の文字を、入るところまで切って「…」を付ける（入っていれば何もしない）。
// fits(el) が「今の文字で入っている」を返す
function fitText(el, fits) {
  if (!el || fits(el)) return;
  const full = el.textContent;
  let lo = 0, hi = full.length; // lo 文字なら入る
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    el.textContent = full.slice(0, mid).trimEnd() + ELLIPSIS;
    if (fits(el)) lo = mid; else hi = mid - 1;
  }
  el.textContent = full.slice(0, lo).trimEnd() + ELLIPSIS;
}
// n 行まで（上下の余白は行に数えない）
const inLines = (n) => (el) => {
  const cs = getComputedStyle(el);
  return el.scrollHeight <= parseFloat(cs.lineHeight) * n + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + 1;
};
// 1行（折り返さない要素）の幅に入っているか
const inWidth = (el) => el.scrollWidth <= el.clientWidth + 1;
// 決まった高さの箱に入っているか
const inBox = (el) => el.scrollHeight <= el.clientHeight + 1;
// 歌って欲しいアイドルは2行まで。あふれる分は後ろから外して、最後に「…」を付ける
function fitTags(box) {
  const tags = [...box.children];
  if (!tags.length) return;
  const gap = parseFloat(getComputedStyle(box).rowGap) || 0;
  const maxH = tags[0].offsetHeight * 2 + gap;
  if (box.scrollHeight <= maxH + 1) return;
  const more = h("span", { class: "x-tag x-tag-more" }, ELLIPSIS);
  box.append(more);
  for (let k = tags.length - 1; k > 0 && box.scrollHeight > maxH + 1; k--) tags[k].remove();
}
function fitSheet(sheet) {
  // プロデューサー名・お題は1行
  const name = sheet.querySelector(".x-name");
  fitText(name, inWidth);
  for (const card of sheet.querySelectorAll(".x-card")) {
    const tags = card.querySelector(".x-tags");
    if (tags) fitTags(tags); // 先にアイドルを決める（残りの高さがプレゼン内容の場所になる）
    const theme = card.querySelector(".x-theme-text");
    fitText(theme, inWidth);
    // 曲名は2行まで。それでプレゼン内容の最低2行（style.css の min-height）が押し出されるなら1行にする
    const title = card.querySelector(".x-title");
    fitText(title, inLines(2));
    if (!inBox(card.querySelector(".x-main"))) fitText(title, inLines(1));
    for (const line of card.querySelectorAll(".x-singer")) fitText(line, inLines(2)); // 「歌：…」「収録CD：…」
    const pitch = card.querySelector(".x-pitch");
    if (pitch?.textContent) fitText(pitch, inBox);
  }
  // 「歌：…」「収録CD：…」がジャケットの下に入りきらないときは、足りない分だけジャケットを小さくする（1枚の中では同じ大きさ）
  const over = Math.max(0, ...[...sheet.querySelectorAll(".x-jk-col")].map((c) => c.scrollHeight - c.clientHeight));
  if (over) for (const j of sheet.querySelectorAll(".x-jacket")) j.style.width = j.style.height = `${j.offsetWidth - over}px`;
}

// 上限（ユーザー判断）は共有URLの形式と同じ share.js の LIMITS を使う（1枚の画像の曲数は config.js の SONGS_PER_IMAGE）
const PITCH_MAX = LIMITS.pitch; // プレゼン内容の文字数（1曲あたり）
const MAX_SONGS = LIMITS.items; // 曲数
const MAX_TAGS = LIMITS.members; // 歌って欲しいアイドル（タグ）の人数（1曲あたり）

// はじめての人向けの「使い方」。初回だけ自動で出し、見たことを端末に覚える（使えない環境でも動くように try）
const GUIDE_KEY = "imas-presen-guide-seen";
function showGuide() { $("#dlg-guide").showModal(); }
function showGuideFirstTime() {
  let seen = false;
  try { seen = localStorage.getItem(GUIDE_KEY) === "1"; localStorage.setItem(GUIDE_KEY, "1"); } catch {}
  if (seen) return;
  // 閉じ方（はじめる・×・Esc）によらず、閉じたらブランドを聞く
  $("#dlg-guide").addEventListener("close", askBrand, { once: true });
  showGuide();
}
// 初回だけ、使い方のあとに好きなブランドを聞いて「○○のおすすめ曲」に入れる。選ばずに閉じたら「全ブランド」のまま。
// もう曲を入れているシートでは聞かない（ブランドを変えると曲が消えるため）
function askBrand() {
  if (state.items.length) return;
  const dlg = $("#dlg-brand");
  $("#brand-ask").replaceChildren(...[...pickableBrands(), ALL_BRAND].map((b) => h("button", {
    type: "button", class: "brand-ask-btn", style: { borderColor: b.color },
    onclick: async () => { dlg.close(); if (b.id !== state.from) await changeBrands(b.id); },
  }, b === ALL_BRAND ? "全ブランド、決められない" : b.name)));
  dlg.showModal();
}

// 「画像を作る」を押したら、まず何が起きるか（プレゼンシートが画像になる・4曲で1枚が目安・今の曲数なら何枚か）を
// 知らせる画面を出し、そこで「画像を作成」を押したら作り始める
function confirmExport() {
  if (!state.items.some((it) => it.title || it.pitch)) { toast("曲名かプレゼン内容を入力してください"); return; }
  const n = exportItems().length;
  const pages = Math.max(1, Math.ceil(n / SONGS_PER_IMAGE));
  $("#pre-count").textContent = `いまは${n}曲なので、画像は${pages}枚になります。`;
  $("#dlg-preexport").showModal();
}

let lastExport = []; // [{ blob（JPEG）, url, name, canvas（コピー用の PNG を作る元）, png（作った PNG。コピーのときだけ） }]

// 画像作成中の進み具合（0〜1）と、いま何をしているかの文
function setProgress(frac, text) {
  const pct = Math.round(Math.max(0, Math.min(1, frac)) * 100);
  $("#loading-bar").style.width = `${pct}%`;
  $("#loading .progress").setAttribute("aria-valuenow", String(pct));
  if (text) $("#loading-text").textContent = text;
}

async function exportImage() {
  if (!state.items.some((it) => it.title || it.pitch)) { toast("曲名かプレゼン内容を入力してください"); return; }
  // 進み具合：ジャケットの読み込みで前半3割、画像（1枚ずつ）の作成で残り7割
  const JK_SHARE = 0.3;
  setProgress(0, "準備中…");
  $("#loading").hidden = false;
  // 画像作成の部品（まだ届いていなければここで読む）
  try { await loadHtml2canvas(); } catch {
    $("#loading").hidden = true;
    toast("画像ライブラリを読み込めませんでした。通信状態を確認してください");
    return;
  }
  setProgress(0, "ジャケットを読み込み中…");
  try {
    const jackets = new Map();
    let failed = 0, loaded = 0;
    const total = state.items.length;
    let nowPrinting; // ジャケットが無い・読めない曲は「NOW PRINTING...」画像にする（1回だけ読み込む）
    const placeholder = () => (nowPrinting ??= resolveJacket(new URL(NOW_PRINTING, location.href).href).then((d) => d || ""));
    await Promise.all(state.items.map(async (it) => {
      const [d, pos] = await Promise.all([resolveJacket(it.jacket), it.jacket ? jacketPos(it.jacket, it.jkPos) : "center"]);
      if (d === null) failed++;
      jackets.set(it.id, d ? { src: d, pos } : { src: await placeholder(), pos: "center" });
      loaded++;
      setProgress(JK_SHARE * loaded / total, `ジャケットを読み込み中… ${loaded}/${total}`);
    }));
    await document.fonts.ready;
    const stage = $("#export-stage");
    const items = exportItems();

    // 上から順に SONGS_PER_IMAGE 曲ずつ1枚にする
    const chunks = [];
    for (let k = 0; k < items.length; k += SONGS_PER_IMAGE) chunks.push(items.slice(k, k + SONGS_PER_IMAGE));

    const blobs = [];
    let start = 0;
    for (const [k, chunk] of chunks.entries()) {
      setProgress(JK_SHARE + (1 - JK_SHARE) * k / chunks.length,
        chunks.length > 1 ? `画像を作成中… ${k + 1}/${chunks.length}枚目` : "画像を作成中…");
      const sheet = buildSheet(chunk, jackets, start, k + 1, chunks.length);
      start += chunk.length;
      stage.replaceChildren(sheet);
      // レイアウト確定待ち（requestAnimationFrame は裏タブで止まるのでタイマーで待つ）
      await new Promise((r) => setTimeout(r, 60));
      fitSheet(sheet);
      // iPhone(Safari) は1枚のキャンバスが約1,677万画素を超えると描画できないので、
      // 長いカードで上限を超えるときは解像度を自動で下げる（通常は config.js の IMAGE_SCALE 倍、最低0.5倍）
      const MAX_PIXELS = 16_000_000, MAX_SIDE = 16_000;
      const w = sheet.offsetWidth, ht = sheet.offsetHeight;
      const scale = Math.max(0.5, Math.min(IMAGE_SCALE, Math.sqrt(MAX_PIXELS / (w * ht)), MAX_SIDE / ht));
      const canvas = await html2canvas(sheet, { scale, backgroundColor: "#fbf8f3", logging: false, useCORS: true });
      // 保存・共有・ポストは JPEG（PNG の約3分の1の大きさ。config.js の IMAGE_QUALITY）
      const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", IMAGE_QUALITY));
      if (!blob) throw new Error("toBlob failed");
      blobs.push({ blob, canvas });
      setProgress(JK_SHARE + (1 - JK_SHARE) * (k + 1) / chunks.length);
    }
    stage.replaceChildren();

    for (const e of lastExport) URL.revokeObjectURL(e.url);
    lastExport = blobs.map(({ blob, canvas }, k) => ({ blob, canvas, url: URL.createObjectURL(blob), name: fileName(k + 1, blobs.length) }));
    renderExportImages();
    const notes = [];
    if (lastExport.length > 1) notes.push(`${items.length}曲を${lastExport.length}枚に分けました（1枚あたり${SONGS_PER_IMAGE}曲）。` +
      (lastExport.length > X_MAX_IMAGES ? `X は1回の投稿に${X_MAX_IMAGES}枚まで添付できるので、${X_MAX_IMAGES + 1}枚目以降はリプライなどで続けて投稿してください。` : ""));
    if (failed) notes.push(`ジャケット ${failed} 件は配信元の制限で読み込めず「NOW PRINTING」画像になりました。`);
    $("#ex-note").textContent = notes.join(" ");
    $("#ex-share").hidden = !canShareFile();
    $("#ex-save").textContent = lastExport.length > 1 ? `${lastExport.length}枚まとめて保存` : "画像を保存";
    $("#ex-copy").hidden = lastExport.length > 1; // クリップボードは1枚しか入らないので、複数枚のときは各画像の下のボタンでコピー
    await prepareShareUrl();
    $("#dlg-export").showModal();
  } catch (e) {
    console.error(e);
    toast("画像の作成に失敗しました");
  } finally {
    $("#loading").hidden = true;
  }
}

const fileName = (k = 1, n = 1) => `imas-presen-${state.from}${n > 1 ? `-${k}` : ""}.jpg`;
// 投稿文はハッシュタグと共有URL（内容は画像で伝え、URL を開くとシートを見て試聴できる）
let lastShareUrl = "";
// ポスト・共有の文章。画像だけ見て通り過ぎないよう、URLの真上で「このURLから試聴できる」と書く（ユーザー判断。文言は config.js）
const shareText = () => (lastShareUrl ? `${LISTEN_LEAD}\n${lastShareUrl}\n${HASHTAG}` : HASHTAG);

// 共有URLを作って出力画面に出す（画像を作るたびに今の内容で作り直す）。
// シート（プレゼン内容も含む）をサーバーに保存して短いURL（view?s=ID）にする。保存できなければ長いURL（view#コード）
async function prepareShareUrl() {
  lastShareUrl = "";
  try {
    // アイドルを ID にするため、選ばれたアイドルのブランドの一覧を読んでおく
    const memBrands = new Set(state.items.flatMap((it) => it.members.map((m) => m.brand)).filter((b) => DB.brands.some((x) => x.id === b)));
    await Promise.all([...memBrands].map(ensureBrand));
    const packed = packState(state, {
      themes: DB.themes,
      altIndex: (it) => altsOf(it.songId, it.brand || state.from).findIndex((a) => a.jacket === it.jacket),
      // 歌って欲しいアイドル1人を、共有用の形にする（一覧のアイドル → ID、「○○全員」・ユニット → 種類だけ、それ以外は名前と色）
      look: (it, m) => {
        const b = m.brand || "";
        const list = DB.idols[b] || [];
        const idol = !m.all && list.find((i) => i.name === m.name);
        if (idol) return { kind: "idol", brand: b, id: idol.id };
        const br = DB.brands.find((x) => x.id === b);
        if (m.all && br && m.name === `${br.short}全員`) return { kind: "all", brand: b };
        if (list.some((i) => i.group === m.name && i.group_color)) return { kind: "unit", brand: b, name: m.name };
        return { kind: "custom", name: m.name, brand: b, color: m.color || "" };
      },
    });
    lastShareUrl = (await createShortUrl(encodeSheet(packed))) || shareUrl(packed);
  } catch (e) { console.error(e); }
  $(".ex-share-url").hidden = !lastShareUrl;
  $("#ex-url").value = lastShareUrl;
  $("#ex-url-open").href = lastShareUrl || "view.html";
}

// 出力画面に画像を並べる。複数枚のときは各画像に「何枚目」と、その画像だけの保存・コピーボタンを付ける
function renderExportImages() {
  const many = lastExport.length > 1;
  $("#ex-imgs").replaceChildren(...lastExport.map((e, k) => h("figure", { class: "ex-fig" },
    many ? h("figcaption", {}, `${k + 1} / ${lastExport.length} 枚目`) : null,
    h("img", { src: e.url, alt: `出力したプレゼンシート${many ? `（${k + 1}枚目）` : ""}` }),
    many ? h("div", { class: "ex-fig-actions" },
      h("button", { type: "button", class: "btn small", onclick: () => download(k) }, "この画像を保存"),
      h("button", { type: "button", class: "btn small", onclick: () => copyImage(k) }, "この画像をコピー")) : null,
  )));
}

// X の1回の投稿に添付できる画像の数（以前は4枚、今は20枚まで）
const X_MAX_IMAGES = 20;
function canShareFile() {
  try {
    return !!navigator.canShare && navigator.canShare({ files: [new File([""], "a.jpg", { type: "image/jpeg" })] });
  } catch { return false; }
}
// k を省くと全部保存（複数枚のときは少し間を空けて順に保存する。ブラウザによっては複数ダウンロードの許可を聞かれる）
async function download(k) {
  const list = k == null ? lastExport : [lastExport[k]];
  for (const [i, e] of list.entries()) {
    if (i) await new Promise((r) => setTimeout(r, 400));
    const a = h("a", { href: e.url, download: e.name });
    document.body.append(a); a.click(); a.remove();
  }
}
async function copyImage(k = 0) {
  try {
    // ブラウザのクリップボードは PNG しか入らないので、コピーのときだけ PNG を作る。
    // Safari は押した直後に write を呼ばないと断るので、PNG は作り終わるのを待たずに Promise のまま渡す
    const e = lastExport[k];
    e.png ??= new Promise((r, j) => e.canvas.toBlob((b) => (b ? r(b) : j(new Error("toBlob failed"))), "image/png"));
    await navigator.clipboard.write([new ClipboardItem({ "image/png": e.png })]);
    toast(lastExport.length > 1 ? `${k + 1}枚目の画像をコピーしました` : "画像をコピーしました");
    return true;
  } catch {
    toast("このブラウザではコピーできません。保存してから添付してください");
    return false;
  }
}

// ---------------------------------------------------------------- wire up

function wire() {
  $("#btn-add").onclick = () => {
    if (state.items.length >= MAX_SONGS) { toast(`曲は${MAX_SONGS}曲までです`); return; }
    const used = new Set(state.items.map((i) => i.theme));
    const next = DB.themes.find((t) => !used.has(t)) || "";
    state.items.push(newItem(next));
    renderItems(); save();
    if (!poolReady()) loadPool().catch(() => {}); // 次に曲名を探すので、裏で読んでおく（全ブランドのとき）
    const cards = document.querySelectorAll(".card");
    cards[cards.length - 1]?.scrollIntoView({ behavior: "smooth", block: "center" });
  };
  $("#btn-reset").onclick = () => {
    if (!confirm("入力内容をすべて消してリセットしますか？")) return;
    state = defaultState();
    renderHead(); onBrandChange();
  };
  $("#btn-guide").onclick = showGuide;
  $("#guide-ok").onclick = () => $("#dlg-guide").close();
  $("#guide-close").onclick = () => $("#dlg-guide").close();
  $("#brand-close").onclick = () => $("#dlg-brand").close();
  $("#btn-export").onclick = confirmExport;
  $("#pre-ok").onclick = () => { $("#dlg-preexport").close(); exportImage(); };
  $("#pre-cancel").onclick = () => $("#dlg-preexport").close();
  $("#pre-close").onclick = () => $("#dlg-preexport").close();
  let rz = 0;
  window.addEventListener("resize", () => {
    clearTimeout(rz);
    rz = setTimeout(() => document.querySelectorAll(".pitch, .theme-input").forEach(autosize), 150);
  });

  $("#mem-search").addEventListener("input", drawMemList);
  $("#mem-custom-add").onclick = addCustomMember;
  $("#mem-custom-in").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addCustomMember(); } });
  $("#mem-search").addEventListener("keydown", (e) => { if (e.key === "Enter") e.preventDefault(); });

  // 「決定」で反映（dialog の close イベントには頼らない）。選べるのは公式ジャケット（jacket_alts.json）だけ
  const applyJacket = () => {
    if (!jkDlg.item) return;
    const v = jkDlg.value;
    if (altsOf(jkDlg.item.songId, jkDlg.item.brand || state.from).some((a) => a.jacket === v)) {
      jkDlg.item.jacket = v;
      jkDlg.item.jacketAuto = true;
      jkDlg.item.jacketAlt = v !== jacketOf(jkDlg.item.songId, jkDlg.item.brand || state.from);
    }
    jkDlg.item.jkPos = jkDlg.pos;
    const el = document.querySelector(`.card[data-id="${jkDlg.item.id}"] .jacket`);
    if (el) paintJacket(el, jkDlg.item);
    save();
    $("#dlg-jacket").close();
  };
  $("#jk-ok").addEventListener("click", (e) => { e.preventDefault(); applyJacket(); });
  $("#jk-close").addEventListener("click", (e) => { e.preventDefault(); $("#dlg-jacket").close(); });

  $("#ex-close").onclick = () => $("#dlg-export").close();
  $("#ex-url-copy").onclick = async () => {
    try { await navigator.clipboard.writeText(lastShareUrl); toast("共有URLをコピーしました"); }
    catch { $("#ex-url").select(); toast("URLを選択しました。長押し（右クリック）でコピーしてください"); }
  };
  $("#ex-url").addEventListener("focus", (e) => e.target.select());
  $("#ex-save").onclick = () => download();
  $("#ex-copy").onclick = () => copyImage(0);
  $("#ex-share").onclick = async () => {
    try {
      await navigator.share({ files: lastExport.map((e) => new File([e.blob], e.name, { type: "image/jpeg" })), text: shareText() });
    } catch (e) { if (e?.name !== "AbortError") toast("共有できませんでした"); }
  };
  $("#ex-x").onclick = async () => {
    // X の投稿画面（intent）は文字しか渡せないので、文字入りの投稿画面を開き、画像は添付してもらう（ユーザー判断で改修前の形）。
    // 1枚なら（PC は）コピーして貼り付け。複数枚はクリップボードに入らないので保存して添付してもらう
    const one = lastExport.length === 1;
    const copied = one && matchMedia("(pointer:fine)").matches ? await copyImage(0) : false;
    if (!copied) await download();
    window.open(`https://x.com/intent/post?text=${encodeURIComponent(shareText())}`, "_blank", "noopener,noreferrer");
    toast(copied ? "画像をコピーしました。ポスト画面に貼り付けてください"
      : one ? "画像を保存しました。ポストに添付してください"
      : `画像を${lastExport.length}枚保存しました。ポストに添付してください（1回の投稿は${X_MAX_IMAGES}枚まで）`, 5000);
  };
}

async function init() {
  // 前回のブランドの曲・アイドルを、ブランド一覧などと同時に取りに行く（初めての人・全ブランドの人は、必要になるまで読まない）
  const saved = loadState()?.from;
  if (saved && saved !== ALL_BRAND.id) prefetchBrand(saved);
  [DB.brands, DB.themes, DB.jackets, DB.meta, DB.events, DB.units, DB.jacketAlts] = await Promise.all([
    getJSON("data/brands.json"),
    getJSON("data/themes.json").catch(() => []),
    getJSON("data/jackets.json").catch(() => ({})),
    getJSON("data/meta.json").catch(() => ({})),
    getJSON("data/events.json").catch(() => []),
    getJSON("data/units.json").catch(() => ({})),
    getJSON("data/jacket_alts.json").catch(() => ({})),
  ]);
  // 曲の略称（data/song_tags.json の aliases。履修ガチャの管理画面 gacha?edit=1 で付ける）。無くても検索はできるので待たない
  loadAliases();
  state = loadState() || defaultState();
  const pk = pickableBrands();
  if (!isAll() && !pk.some((b) => b.id === state.from)) state.from = pk[0].id;
  if (DB.meta.updated_at) $("#data-date").textContent = ` / データ更新 ${DB.meta.updated_at}`;
  wire();
  renderHead();
  await onBrandChange();
}

// 履修ガチャの「プレゼンシートに感想を書く」から来たとき（sheet#add=ブランド:曲ID）、その曲のカードを足して感想欄を開く。
// シートが別のブランドなら、ブランドを切り替える確認（changeBrands）を出す。空のカードがあればそれを使い、同じ曲は二重に足さない。
// 足す処理をしたら true（使い方の自動表示はしない）
async function addFromGacha() {
  const m = /^#add=([^&#]+)$/.exec(location.hash);
  if (!m) return false;
  history.replaceState(null, "", location.pathname + location.search); // 再読み込みで二重に足さない
  let key = "";
  try { key = decodeURIComponent(m[1]); } catch { return false; }
  const sep = key.indexOf(":");
  const b = key.slice(0, sep), id = key.slice(sep + 1);
  if (sep <= 0 || !id || !pickableBrands().some((x) => x.id === b)) return false;
  await withLoading(() => ensureBrand(b));
  const s = (DB.songs[b] || []).find((x) => String(x.id) === id);
  if (!s) { toast("ガチャの曲が見つかりませんでした"); return true; }
  if (b !== state.from && !isAll()) {
    await changeBrands(b);
    if (state.from !== b) { toast("ブランドを切り替えなかったので、曲は追加していません", 4000); return true; }
  }
  const isEmpty = (it) => !it.title.trim() && !it.pitch.trim() && !it.members.length;
  let it = state.items.find((x) => String(x.songId) === id && songBrand(x) === b);
  const already = !!it;
  if (!it) {
    it = state.items.find(isEmpty);
    if (!it) {
      if (state.items.length >= MAX_SONGS) { toast(`曲は${MAX_SONGS}曲までです。カードを1枚消してから、もう一度ガチャから来てください`, 5000); return true; }
      it = newItem("");
      state.items.push(it);
    }
    const jk = jacketOf(s.id, b) || "";
    Object.assign(it, { title: s.title, songId: s.id, url: s.url, brand: b, jacket: jk, jacketAuto: !!jk, jacketAlt: false, jkPos: "auto" });
    renderItems(); save();
  }
  const card = document.querySelector(`.card[data-id="${it.id}"]`);
  card?.scrollIntoView({ behavior: "smooth", block: "center" });
  setTimeout(() => card?.querySelector(".pitch")?.focus({ preventScroll: true }), 400);
  // 足したときは知らせない（カードが見えるので不要：ユーザー判断）。もう入っていた曲のときだけ知らせる
  if (already) toast(`「${s.title}」はもうシートに入っています。プレゼン内容に感想を書いてみましょう`, 4000);
  return true;
}

// 起動中の「読み込み中…」を外して画面を出す（ブランド色を塗り終えてから。失敗時もエラー文を見せるため外す）
const finishBoot = () => document.documentElement.classList.remove("booting");

init().then(async () => {
  finishBoot();
  const fromGacha = await addFromGacha().catch((e) => { console.error(e); return false; });
  if (!fromGacha) showGuideFirstTime();
  // 画像作成の部品は、画面が出て落ち着いてから裏で読んでおく（「画像を作成」ですぐ作れるように）
  setTimeout(() => loadHtml2canvas().catch(() => {}), 3000);
}).catch((e) => {
  console.error(e);
  document.querySelector("#items").textContent = "データの読み込みに失敗しました。ページを再読み込みしてください。";
  finishBoot();
});
