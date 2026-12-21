// 履修ガチャ（gacha.html）：知らないブランドの曲を、方向性を選んで1曲ずつ引く。その場で試聴して、
// 気に入ったらサブスク（Apple Music・Spotify・YouTube Music・Amazon Music）で聴く／プレゼンシートに感想を書く。
//   候補はお試し視聴できる曲（data/previews.json）だけ（876プロだけは、試聴が無くてもジャケットがあれば候補にする）。
//   引いた曲を試聴すると「履修した曲」としてこの端末に記録する（localStorage。試聴が無い曲は、サブスクのリンクを開いたら記録）。
//
// 曲の方向性（1曲ごと）：
//   形式：whole（全体曲）／ unit（ユニット曲）／ solo（ソロ曲）／ crossover（越境曲）／ xenoglossia（XENOGLOSSIA） … 書いていなければ曲のデータから自動で決まる
//   ユニット名：書いていなければ曲のデータの units（「全体曲」「越境曲」などの検索用の名前は除く）
//   属性：data/song_tags.json の attrs（かっこいい・かわいい・メロい…）から最大 MAX_ATTRS 個
// 管理者は gacha?edit=1 の編集画面で付け替え、song_tags.json に書き出して commit する（サーバーは使わない）。
// 編集中の内容はこの端末の下書き（localStorage）にあり、編集画面を開いているときだけガチャにも反映される。
//
// 試聴の再生・ジャケット・サブスクのリンクなどの部品は common.js（共有ページと共通）

import {
  $, h, getJSON, toast, own, ownList, trackIdOf, jacketOf, singerNote, cdNote, SINGER_MAX, jacketEl, NOT_UNIT, dropShodai,
  lookupTracks, musicLinks, linkEls, audio, startPreview, stopPreview,
} from "./common.js?v=2ef35c5b";
import { LINKS } from "./config.js?v=fca5d0a0";

const STORE_KEY = "imas-gacha-v1";
const DRAFT_KEY = "imas-gacha-tags-draft-v1";
const EDIT = new URLSearchParams(location.search).has("edit");
const MAX_ATTRS = 5;
const FORMS = { whole: "全体曲", unit: "ユニット曲", solo: "ソロ曲", crossover: "越境曲", xenoglossia: "XENOGLOSSIA" };
const FORM_CHOICES = [
  { id: "all", label: "おまかせ" },
  { id: "whole", label: "全体歌唱曲" },
  { id: "unit", label: "ユニット曲" },
  { id: "solo", label: "ソロ曲" },
  { id: "crossover", label: "ブランドを越えた曲（越境曲）" },
  { id: "xenoglossia", label: "XENOGLOSSIA" }, // アニメ「アイドルマスター XENOGLOSSIA」の曲。自動では付かず、song_tags.json の form で付ける
];
// 当てはまる曲があるブランドでだけ出す形式。この形式の曲は「おまかせ」では出さず、形式を選んだときだけ出す（ユーザー判断）
const RARE_FORMS = new Set(["xenoglossia"]);
// いくつかのグループでできているブランドは、「全体歌唱曲」「ソロ曲」をグループ別に分けて出す（ユーザー判断）。
// 876プロは vα-liv とディアリースターズの2つ：vα-liv全体歌唱曲・vα-livソロ曲・ディアリ全体歌唱曲・ディアリソロ曲。
// 全体曲は曲のデータの units（「全体曲」＋グループ名）、ソロ曲は歌唱者がそのグループのメンバーかで分ける
const FORM_GROUPS = {
  "876": [
    { unit: "vα-liv", members: ["レトラ", "上水流宇宙", "灯里愛夏"], whole: "vα-liv全体歌唱曲", solo: "vα-livソロ曲" },
    { unit: "Dearly Stars", members: ["日高愛", "水谷絵理", "秋月涼"], whole: "ディアリ全体歌唱曲", solo: "ディアリソロ曲" },
  ],
};
const GROUPED_FORMS = ["whole", "solo"];
const formGroups = (b) => ownList(FORM_GROUPS, b);
// 全体曲・ソロ曲がどのグループの曲か（グループ別に分けないブランド・形式なら null）
function groupOf(b, s, m) {
  if (!GROUPED_FORMS.includes(m.form)) return null;
  const singers = singersOf(s);
  return formGroups(b).find((g) => m.units.includes(g.unit)
    || (m.form === "solo" && singers.length && singers.every((n) => g.members.includes(n)))) || null;
}

const DB = { brands: [], previews: {}, jackets: {}, tags: { attrs: [], brandAttrs: {}, songs: {} }, songs: {} };
let draft = {}; // 「ブランド:曲ID」→ 方向性（編集画面の下書き。{} は「自動に戻す」）

// ---------------------------------------------------------------- 曲の方向性
const unitsOf = (s) => (Array.isArray(s.units) ? s.units : []);
const realUnits = (s) => unitsOf(s).filter((u) => !NOT_UNIT.has(u));
const singersOf = (s) => [...new Set((Array.isArray(s.singers) ? s.singers : []).map(dropShodai))];
function autoForm(s) {
  // ブランドをまたいで歌う曲（データの「越境曲」）を先に見る（VOY@GER・GR@TITUDE・スタマスの曲など）
  if (unitsOf(s).includes("越境曲")) return "crossover";
  if (unitsOf(s).includes("全体曲")) return "whole";
  if (singersOf(s).length === 1) return "solo";
  if (realUnits(s).length) return "unit";
  return ""; // ユニット名の無い何人かの曲（デュオなど）は「おまかせ」でだけ出る（編集画面で形式を付けられる）
}
const songKey = (b, s) => `${b}:${s.id}`;
const MAX_ALIASES = 10; // 1曲に付けられる略称の数

// 方向性の1曲分を、決まった形にそろえる（書き出したファイル・下書きの読み込みにも使う）
// そのブランドの曲に付けられるタグ：どのブランドにも付けられるタグ（attrs）＋そのブランドだけのタグ（brand_attrs）
const attrsFor = (b) => [...DB.tags.attrs, ...ownList(DB.tags.brandAttrs, b)];
const brandOfKey = (k) => String(k).split(":")[0];

function cleanEntry(e, b) {
  const out = {};
  if (!e || typeof e !== "object") return out;
  if (Object.prototype.hasOwnProperty.call(FORMS, e.form)) out.form = e.form;
  if (Array.isArray(e.units)) out.units = [...new Set(e.units.filter((u) => typeof u === "string" && u.trim()).map((u) => u.trim().slice(0, 40)))].slice(0, 5);
  // ほかのブランド限定のタグ（シンデレラの曲に「Luna」など）は付けない
  if (Array.isArray(e.attrs)) { const ok = attrsFor(b); out.attrs = [...new Set(e.attrs.filter((a) => ok.includes(a)))].slice(0, MAX_ATTRS); }
  // 略称（プレゼンシートの曲の検索で使う。「ハピラキ」など。表記ゆれは検索側で吸収するので1通りでよい）
  // 歌唱者の表示（ジャケットの下の「歌：…」。「ALSTROMERIA」など。空なら曲のデータから自動）
  if (typeof e.singer === "string" && e.singer.trim()) out.singer = e.singer.trim().slice(0, SINGER_MAX);
  if (Array.isArray(e.aliases)) out.aliases = [...new Set(e.aliases.filter((a) => typeof a === "string" && a.trim()).map((a) => a.trim().slice(0, 30)))].slice(0, MAX_ALIASES);
  return out;
}
// 手で付けた方向性（編集画面では下書きが優先。曲IDだけのキーも読む）
function overrideOf(b, s) {
  const k = songKey(b, s);
  if (EDIT && own(draft, k)) return draft[k];
  return own(DB.tags.songs, k) || own(DB.tags.songs, String(s.id)) || null;
}
// 以前は越境曲に自動で「越境」タグを付けていたが、形式の「ブランドを越えた曲（越境曲）」と同じ意味で
// 2か所に出ていたのでやめた（ユーザー判断）。書き出したデータに残っていても読み飛ばす
const CROSSOVER_TAG = "越境";
function metaOf(b, s) {
  const o = cleanEntry(overrideOf(b, s), b);
  const form = o.form ?? autoForm(s);
  const attrs = (o.attrs ?? []).filter((a) => a !== CROSSOVER_TAG);
  return { form, units: o.units ?? realUnits(s), attrs };
}
// 「歌：…」（管理者が決めた表示があればそれ。編集画面では下書きが優先）
const singerText = (b, s) => singerNote(s, brand(b).name, cleanEntry(overrideOf(b, s), b).singer || "");
// 手で付けたタグ（編集画面で使う）
const ownAttrs = (b, s) => metaOf(b, s).attrs;

// ---------------------------------------------------------------- 状態（この端末に保存）
const st = { brand: "", form: "all", unit: "", offAttrs: new Set(), current: null, results: [], drawCount: 1 };
// offAttrs：選択を外したタグ。このタグが付いた曲は出さない（最初は全部選んだ状態。タグの無い曲はいつも出る：ユーザー判断）
const NO_ATTRS = new Set();
const DRAW_COUNTS = [1, 5, 10]; // 管理者用の編集画面で選べる、1回に引く曲数
function loadStore() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
    if (s && typeof s === "object") {
      if (typeof s.brand === "string") st.brand = s.brand;
      if (FORM_CHOICES.some((f) => f.id === s.form)) st.form = s.form;
    }
  } catch {}
  if (EDIT) {
    try {
      const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null");
      if (d && typeof d === "object") draft = d;
    } catch {}
  }
}
function saveStore() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify({ brand: st.brand, form: st.form })); } catch {}
}
function saveDraft() {
  try { localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch { toast("下書きを保存できませんでした"); }
}

// ---------------------------------------------------------------- 履修した曲（この端末に保存）
// ガチャで引いた曲の試聴を再生したら「履修した」として記録する（管理者用の編集画面では記録しない）
const STUDY_KEY = "imas-gacha-studied-v1";
const STUDY_MAX = 5000;
const studied = new Map(); // 「ブランド:曲ID」→ 初めて試聴した日時（ms）
function loadStudied() {
  try {
    const s = JSON.parse(localStorage.getItem(STUDY_KEY) || "null");
    if (s && typeof s === "object" && !Array.isArray(s)) {
      for (const [k, v] of Object.entries(s).slice(-STUDY_MAX)) {
        if (/^[a-z0-9]{1,12}:[\w-]{1,40}$/i.test(k) && Number.isFinite(v)) studied.set(k, v);
      }
    }
  } catch {}
}
function saveStudied() {
  try { localStorage.setItem(STUDY_KEY, JSON.stringify(Object.fromEntries([...studied].slice(-STUDY_MAX)))); } catch {}
}
function markStudied(key) {
  if (EDIT || studied.has(key)) return;
  studied.set(key, Date.now());
  saveStudied();
  for (const el of document.querySelectorAll(`.g-studied-badge[data-key="${CSS.escape(key)}"]`)) el.hidden = false;
  drawStudied();
}
const studyBadge = (key) => {
  const el = h("span", { class: "g-studied-badge", "data-key": key }, "✓ 履修済み");
  el.hidden = !studied.has(key);
  return el;
};
const songById = (b, id) => ownList(DB.songs, b).find((s) => String(s.id) === id);
const fmtDate = (t) => { const d = new Date(t); return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`; };

// 選んでいるブランドで履修した曲の一覧（新しい順）
function drawStudied() {
  const box = $("#g-studied");
  const b = brand(st.brand);
  if (EDIT || !b) { box.hidden = true; return; }
  const total = playable(b.id).length;
  const items = [...studied]
    .filter(([k]) => brandOfKey(k) === b.id)
    .map(([k, t]) => ({ k, t, s: songById(b.id, k.slice(b.id.length + 1)) }))
    .filter((x) => x.s)
    .sort((x, y) => y.t - x.t);
  const n = items.length;
  const open = box.querySelector("details")?.open ?? false;
  box.replaceChildren(h("details", { class: "g-studied", open: open || null },
    h("summary", {},
      h("span", { class: "g-studied-title" }, `📖 ${b.short}で履修した曲`),
      h("span", { class: "g-studied-n" }, `${n} / ${total}曲`),
      h("span", { class: "g-studied-bar", "aria-hidden": "true" },
        h("span", { style: { width: `${total ? Math.min(100, (n / total) * 100) : 0}%` } }))),
    n ? h("ul", { class: "g-studied-list" }, items.map(({ k, t, s }) => h("li", { class: "g-studied-item" },
      jacketEl(jacketOf(DB.jackets, s.id, b.id), "auto", "g-studied-jk"),
      h("div", { class: "g-studied-main" },
        h("strong", {}, s.title),
        h("span", { class: "muted small" }, [singerText(b.id, s), `履修 ${fmtDate(t)}`].filter(Boolean).join(" ／ ")),
        h("div", { class: "g-studied-links" },
          linkEls(musicLinks(s.title), LINKS.gachaSmall),
          h("a", { class: "v-link", href: `sheet#add=${encodeURIComponent(k)}` }, "✎ 感想を書く"))),
      h("button", {
        type: "button", class: "g-studied-del", title: "この曲の記録を消す", "aria-label": `「${s.title}」の履修の記録を消す`,
        onclick: () => {
          studied.delete(k); saveStudied(); drawStudied();
          for (const el of document.querySelectorAll(`.g-studied-badge[data-key="${CSS.escape(k)}"]`)) el.hidden = true;
        },
      }, "×"))))
      : h("p", { class: "muted small g-studied-empty" }, "引いた曲を試聴すると、ここに記録されます。"),
    h("p", { class: "muted small g-studied-foot" }, "記録はこの端末（ブラウザ）にだけ保存されます。",
      n ? h("button", {
        type: "button", class: "btn small ghost",
        onclick: () => {
          if (!confirm(`${b.name}で履修した${n}曲の記録をすべて消しますか？`)) return;
          for (const { k } of items) studied.delete(k);
          saveStudied(); drawStudied();
          for (const el of document.querySelectorAll(".g-studied-badge")) el.hidden = !studied.has(el.dataset.key);
        },
      }, "このブランドの記録を消す") : null)));
  box.hidden = false;
}

// ---------------------------------------------------------------- 候補
const brand = (id) => DB.brands.find((b) => b.id === id);
async function ensureSongs(b) {
  // 曲データ（形式の判定に使う全体曲・ユニット名など）も毎回新しいか確かめる（直した分がすぐ出るように。変わっていなければ軽い）
  if (!own(DB.songs, b)) DB.songs[b] = await getJSON(`data/songs/${b}.json`, [], { cache: "no-cache" });
  return DB.songs[b];
}
// お試し視聴が無くても、ジャケットがあれば引けるブランド（876プロは配信・試聴の無い曲が多いため：ユーザー判断）
const JACKET_ONLY_BRANDS = new Set(["876"]);
const hasPreview = (b, s) => Boolean(trackIdOf(DB.previews, b, s.id));
const playable = (b) => ownList(DB.songs, b).filter((s) => hasPreview(b, s)
  || (JACKET_ONLY_BRANDS.has(b) && jacketOf(DB.jackets, s.id, b)));
const poolNote = (b) => JACKET_ONLY_BRANDS.has(b) ? "お試し視聴できる曲・ジャケットがある曲から" : "お試し視聴できる曲から";
function matches(b, s, { form = st.form, unit = st.unit, offAttrs = st.offAttrs } = {}) {
  const m = metaOf(b, s);
  if (form === "all" ? RARE_FORMS.has(m.form) : m.form !== form) return false;
  if (form === "unit" && unit && !m.units.includes(unit)) return false;
  if (GROUPED_FORMS.includes(form) && unit && groupOf(b, s, m)?.unit !== unit) return false;
  if (m.attrs.some((a) => offAttrs.has(a))) return false;
  return true;
}
function candidates(b, cond = {}) {
  return playable(b).filter((s) => matches(b, s, cond));
}

// ---------------------------------------------------------------- 条件の表示
function applyBrandColors() {
  const b = brand(st.brand);
  if (!b) return;
  const root = document.documentElement.style;
  root.setProperty("--from", b.color); root.setProperty("--from-ink", b.ink);
  root.setProperty("--to", b.color); root.setProperty("--to-ink", b.ink);
}

function drawBrandChips() {
  $("#g-brands").replaceChildren(...DB.brands.map((b) => {
    const on = b.id === st.brand;
    return h("button", {
      type: "button", class: "chip brand-chip" + (on ? " on" : ""), "aria-pressed": String(on),
      style: on ? { background: b.color, borderColor: b.color, color: b.ink } : { borderColor: b.color },
      onclick: () => selectBrand(b.id),
    }, b.short);
  }));
}

const chip = (label, n, on, onclick) => h("button", {
  type: "button", class: "chip" + (on ? " on" : ""), "aria-pressed": String(on), disabled: !on && n === 0,
  title: n ? `${n}曲` : "候補がありません", onclick,
}, label, h("small", { class: "g-n" }, String(n)));

function drawFilters() {
  const b = st.brand;
  // 形式
  if (RARE_FORMS.has(st.form) && !candidates(b, { form: st.form, unit: "", offAttrs: NO_ATTRS }).length) { st.form = "all"; st.unit = ""; }
  // （グループ別に分けるブランドは「全体歌唱曲」「ソロ曲」の代わりにグループ別のボタンを出し、0曲の形式は出さない）
  const groups = formGroups(b);
  const others = FORM_CHOICES.filter((f) => !["all", ...GROUPED_FORMS].includes(f.id) && candidates(b, { form: f.id, unit: "", offAttrs: NO_ATTRS }).length);
  if (groups.length && (GROUPED_FORMS.includes(st.form) ? !groups.some((g) => g.unit === st.unit)
    : st.form !== "all" && !others.some((f) => f.id === st.form))) { st.form = "all"; st.unit = ""; }
  const formChip = (label, form, unit) => chip(label, candidates(b, { form, unit }).length,
    st.form === form && st.unit === unit, () => { st.form = form; st.unit = unit; saveStore(); drawFilters(); });
  $("#g-forms").replaceChildren(...(groups.length
    ? [formChip("おまかせ", "all", ""),
      ...groups.flatMap((g) => [formChip(g.whole, "whole", g.unit), formChip(g.solo, "solo", g.unit)]),
      ...others.map((f) => formChip(f.label, f.id, ""))]
    : FORM_CHOICES.filter((f) => !RARE_FORMS.has(f.id) || others.some((o) => o.id === f.id)).map((f) => formChip(f.label, f.id, ""))));
  // ユニット（形式がユニット曲のとき。候補の曲が多い順）
  const unitField = $("#g-units-field");
  unitField.hidden = st.form !== "unit";
  if (st.form === "unit") {
    const count = new Map();
    for (const s of candidates(b, { form: "unit", unit: "" })) for (const u of metaOf(b, s).units) count.set(u, (count.get(u) || 0) + 1);
    if (st.unit && !count.has(st.unit)) st.unit = "";
    const all = candidates(b, { form: "unit", unit: "" }).length;
    $("#g-units").replaceChildren(
      chip("すべて", all, !st.unit, () => { st.unit = ""; drawFilters(); }),
      ...[...count].sort((x, y) => y[1] - x[1]).map(([u, n]) => chip(u, n, u === st.unit, () => { st.unit = u; drawFilters(); })));
  }
  // タグ（属性）。いまの形式・ユニットの条件で当てはまる曲があるタグだけ出す（0曲で押せないタグは出さない：ユーザー判断）。
  // 選択を外したタグの曲は候補から除く。曲数は、選択に関係なくそのタグが付いている曲の数
  const tagged = candidates(b, { offAttrs: NO_ATTRS });
  const used = attrsFor(b).map((a) => [a, tagged.filter((s) => metaOf(b, s).attrs.includes(a)).length]).filter(([, n]) => n > 0);
  const allOn = used.every(([a]) => !st.offAttrs.has(a));
  $("#g-attrs-field").hidden = !used.length;
  $("#g-attrs").replaceChildren(
    // 「すべて」：全部選ぶ。全部選んであるときに押すと全部外す
    chip("すべて", tagged.length, allOn, () => { for (const [a] of used) st.offAttrs[allOn ? "add" : "delete"](a); drawFilters(); }),
    ...used.map(([a, n]) => chip(a, n, !st.offAttrs.has(a), () => { if (!st.offAttrs.delete(a)) st.offAttrs.add(a); drawFilters(); })));
  // 件数
  const n = candidates(b).length;
  $("#g-count").textContent = n ? `候補 ${n}曲（${poolNote(b)}）` : "この条件の曲はありません";
  $("#g-draw").disabled = n === 0;
}

async function selectBrand(id) {
  if (!brand(id)) return;
  // 別のブランドに変えたら、前に引いて表示している曲（と試聴）は消す
  if (st.brand !== id && st.results.length) {
    stopPreview();
    st.results = []; st.current = null;
    $("#g-result").replaceChildren();
    $("#g-result").hidden = true;
  }
  st.brand = id; st.unit = ""; saveStore();
  applyBrandColors(); drawBrandChips();
  $("#g-forms").replaceChildren(h("span", { class: "muted small" }, "読み込み中…"));
  await ensureSongs(id);
  if (st.brand !== id) return;
  drawFilters();
  drawStudied();
  if (EDIT) drawEditor();
}

// ---------------------------------------------------------------- 引く・結果
async function draw() {
  const b = st.brand;
  let list = candidates(b);
  if (!list.length) { toast("この条件の曲はもうありません"); return; }
  // 同じ曲が続けて出ないように（ほかに候補があれば、今出ている曲を外す）
  const shown = new Set(st.results.map((r) => songKey(r.brand, r.song)));
  if (list.length > shown.size) list = list.filter((s) => !shown.has(songKey(b, s)));
  // 引く曲数：ふだんは1曲。管理者用の編集画面では 1／5／10曲（重ならないように選ぶ）
  const n = EDIT ? Math.min(st.drawCount, list.length) : 1;
  const picked = [];
  const pool = [...list];
  while (picked.length < n && pool.length) picked.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
  await stopPreview();
  const ids = picked.map((s) => trackIdOf(DB.previews, b, s.id)).filter(Boolean);
  const tracks = await lookupTracks(ids);
  st.results = picked.map((s) => ({ brand: b, song: s, track: tracks.get(trackIdOf(DB.previews, b, s.id)) }));
  st.current = st.results[0];
  renderResults();
}

// 曲の方向性の表示：形式・ユニット名と、タグ（属性）。編集画面では属性が無いときも「未設定」と出す
function metaEl(b, s) {
  const m = metaOf(b, s);
  // グループ別の全体曲・ソロ曲は「全体曲」「ソロ曲」＋グループ名（vα-liv など）
  const group = groupOf(b, s, m);
  const kinds = [m.form ? FORMS[m.form] : "", ...(m.form === "unit" ? m.units : group ? [group.unit] : [])].filter(Boolean);
  return h("div", { class: "g-metas", "data-key": songKey(b, s) },
    kinds.map((t) => h("span", { class: "g-meta" }, t)),
    m.attrs.length || EDIT ? h("span", { class: "g-meta-label" }, "タグ：") : null,
    m.attrs.map((a) => h("span", { class: "g-meta attr" }, a)),
    // 編集画面では、タグが無ければ「未設定」も出す
    EDIT && !ownAttrs(b, s).length ? h("span", { class: "g-meta none" }, "未設定") : null);
}
// 方向性を変えたら、表示中の同じ曲の表示も描き直す
function refreshMeta(b, s) {
  for (const el of document.querySelectorAll(`.g-metas[data-key="${CSS.escape(songKey(b, s))}"]`)) el.replaceWith(metaEl(b, s));
}

// 試聴の再生（表示中の曲のうち1曲だけ鳴らす。▶ をもう一度押すと止める）
const playingKey = { v: "" };
function syncPlaying() {
  for (const el of document.querySelectorAll(".g-card")) el.classList.toggle("playing", !audio.paused && el.dataset.key === playingKey.v);
}
audio.onplay = syncPlaying;
audio.onpause = syncPlaying;
audio.onended = () => {
  const bar = document.querySelector(`.g-card[data-key="${CSS.escape(playingKey.v)}"] .v-progress-bar`);
  if (bar) bar.style.width = "0%";
  syncPlaying();
};
audio.ontimeupdate = () => {
  const bar = document.querySelector(`.g-card[data-key="${CSS.escape(playingKey.v)}"] .v-progress-bar`);
  if (bar && audio.duration) bar.style.width = `${(audio.currentTime / audio.duration) * 100}%`;
};
async function togglePlay(key, url) {
  if (!audio.paused && playingKey.v === key) { await stopPreview(); return; }
  for (const bar of document.querySelectorAll(".g-card .v-progress-bar")) bar.style.width = "0%";
  playingKey.v = key;
  try { await startPreview(url); markStudied(key); } catch (e) { console.error(e); toast("試聴を再生できませんでした"); }
  syncPlaying();
}

function renderResults() {
  const box = $("#g-result");
  if (st.results.length > 1) {
    box.replaceChildren(
      h("div", { class: "g-multi-head" },
        h("strong", {}, `${st.results.length}曲引きました`),
        h("button", { type: "button", class: "btn primary small", onclick: draw }, `🎲 もう${st.drawCount}曲引く`)),
      ...st.results.map((r) => compactCard(r)));
  } else {
    box.replaceChildren(resultCard(st.current));
  }
  box.hidden = false;
  box.scrollIntoView({ behavior: "smooth", block: "start" });
}

// 管理者用の複数引き：ジャケット・試聴・方向性の編集が1枚にまとまった小さなカード
function compactCard({ brand: b, song: s, track }) {
  const key = songKey(b, s);
  const btn = track?.preview ? h("button", { type: "button", class: "v-play", "aria-label": `「${s.title}」を試聴する`, onclick: () => togglePlay(key, track.preview) },
    h("span", { class: "v-play-icon", "aria-hidden": "true" })) : null;
  return h("article", { class: "card v-card g-card g-compact", "data-key": key },
    h("div", { class: "g-compact-top" },
      h("div", { class: "v-jacket-wrap g-compact-jacket" }, jacketEl(jacketOf(DB.jackets, s.id, b), "auto", "g-reveal"), btn),
      h("div", { class: "g-compact-main" },
        h("h3", { class: "v-title" }, s.title),
        h("div", { class: "v-singers" }, singerText(b, s)),
        metaEl(b, s),
        track?.preview ? h("div", { class: "v-progress", "aria-hidden": "true" }, h("span", { class: "v-progress-bar" }))
          : h("span", { class: "v-nopreview" }, hasPreview(b, s) ? "試聴を読み込めませんでした" : "この曲はお試し視聴がありません"),
        h("div", { class: "v-links" }, linkEls(musicLinks(s.title, track), LINKS.gachaSmall)))),
    editRow(b, s, { compact: true }));
}

// ふだんの1曲の結果
function resultCard({ brand: b, song: s, track }) {
  const br = brand(b);
  const note = singerText(b, s);
  const cd = cdNote(DB.cds, b, s.id);
  const key = songKey(b, s);
  const btn = h("button", { type: "button", class: "v-play", "aria-label": `「${s.title}」を試聴する`, onclick: () => togglePlay(key, track.preview) },
    h("span", { class: "v-play-icon", "aria-hidden": "true" }));
  const bar = h("span", { class: "v-progress-bar" });
  return h("article", { class: "card v-card g-card" + (track?.preview ? " has-preview" : ""), "data-key": key },
    h("div", { class: "card-theme" },
      h("span", { class: "card-no" }, "🎲"),
      h("span", { class: "v-theme" }, `${br.short}の曲`),
      EDIT ? null : studyBadge(key)),
    h("div", { class: "card-body" },
      // ジャケットの下に「歌：…」「収録CD：…」
      h("div", { class: "jk-col" },
        h("div", { class: "v-jacket-wrap" },
          jacketEl(jacketOf(DB.jackets, s.id, b), "auto", "g-reveal"),
          track?.preview ? btn : null),
        note ? h("div", { class: "jk-singer" }, note) : null,
        cd ? h("div", { class: "jk-singer jk-cd" }, cd) : null),
      h("div", { class: "card-main" },
        h("div", { class: "v-title-row" },
          h("h2", { class: "v-title" }, s.title),
          metaEl(b, s)),
        track?.preview ? h("div", { class: "v-progress", "aria-hidden": "true" }, bar)
          : h("span", { class: "v-nopreview" }, hasPreview(b, s) ? "試聴を読み込めませんでした" : "この曲はお試し視聴がありません"),
        h("div", { class: "g-listen-label" }, "気に入ったら、サブスクで聴いてみよう"),
        // 試聴が無い曲は、サブスクのリンクを開いたら「履修した」として記録する
        h("div", { class: "v-links", onclick: (e) => { if (!track?.preview && e.target.closest("a")) markStudied(key); } },
          linkEls(musicLinks(s.title, track), LINKS.gacha)),
      ),
    ),
    h("div", { class: "g-actions" },
      h("button", { type: "button", class: "btn primary", onclick: draw }, "🎲 もう1曲引く"),
      h("a", { class: "btn", href: `sheet#add=${encodeURIComponent(songKey(b, s))}` }, "✎ プレゼンシートに感想を書く"),
    ),
    // 管理者用の編集画面では、1曲のときもその場で方向性を付けられる
    EDIT ? editRow(b, s, { compact: true }) : null,
  );
}

// ---------------------------------------------------------------- 管理者用：方向性の編集（gacha?edit=1）
const ed = { q: "", onlyPlayable: true, onlyUntagged: false };

// 1曲分の方向性を下書きに書く（自動と同じ値は書かない。全部自動なら {} =「自動に戻す」）
function setDraft(b, s, patch) {
  const cur = cleanEntry(overrideOf(b, s), b);
  const next = cleanEntry({ ...cur, ...patch }, b);
  if (next.form === autoForm(s)) delete next.form;
  if (next.units && next.units.join("\n") === realUnits(s).join("\n")) delete next.units;
  if (next.attrs && !next.attrs.length) delete next.attrs;
  if (next.aliases && !next.aliases.length) delete next.aliases;
  if (!next.singer) delete next.singer;
  draft[songKey(b, s)] = next;
  afterEdit(b, s);
}
// 方向性を変えたあと：下書きを保存し、条件の件数・同じ曲の表示（一覧の行・引いた曲のカード）を描き直す
function afterEdit(b, s) {
  saveDraft();
  drawFilters();
  drawEditStatus();
  refreshMeta(b, s);
  for (const el of document.querySelectorAll(`.g-edit-row[data-key="${CSS.escape(songKey(b, s))}"]`)) {
    el.replaceWith(editRow(b, s, { compact: el.classList.contains("compact") }));
  }
}

function drawEditStatus() {
  const n = Object.keys(draft).length;
  const box = $("#g-edit-status");
  if (box) box.textContent = n ? `下書き：${n}曲（書き出して data/song_tags.json に置き、commit すると全員のガチャに反映されます）` : "下書きはありません";
}

// 1曲分の編集欄。compact は引いた曲のカードの中に置く形（曲名・方向性の表示はカード側にあるので出さない）
function editRow(b, s, { compact = false } = {}) {
  const m = metaOf(b, s);
  const auto = autoForm(s);
  const form = h("select", { "aria-label": `「${s.title}」の形式` },
    h("option", { value: "" }, `自動（${auto ? FORMS[auto] : "なし"}）`),
    ...Object.entries(FORMS).map(([id, label]) => h("option", { value: id }, label)));
  form.value = cleanEntry(overrideOf(b, s), b).form || "";
  form.onchange = () => setDraft(b, s, { form: form.value || auto || undefined });
  const units = h("input", {
    type: "text", list: "g-unit-list", value: m.units.join(", "), placeholder: "ユニット名（, 区切り）",
    "aria-label": `「${s.title}」のユニット名`,
  });
  units.onchange = () => setDraft(b, s, { units: units.value.split(/[,、]/) });
  const aliases = h("input", {
    type: "text", value: (cleanEntry(overrideOf(b, s), b).aliases || []).join(", "), placeholder: "略称（, 区切り。プレゼンシートの検索用）",
    "aria-label": `「${s.title}」の略称`,
  });
  aliases.onchange = () => setDraft(b, s, { aliases: aliases.value.split(/[,、]/) });
  const singer = h("input", {
    type: "text", value: cleanEntry(overrideOf(b, s), b).singer || "", maxlength: SINGER_MAX,
    placeholder: `歌唱者の表示（例：ALSTROMERIA。空なら自動：${singerNote(s, brand(b).name).replace(/^歌：/, "") || "なし"}）`,
    "aria-label": `「${s.title}」の歌唱者の表示`,
  });
  singer.onchange = () => setDraft(b, s, { singer: singer.value });
  const attrs = h("div", { class: "chip-row g-edit-attrs" }, attrsFor(b).map((a) => {
    const on = m.attrs.includes(a);
    return h("button", {
      type: "button", class: "chip" + (on ? " on" : ""), "aria-pressed": String(on),
      onclick: () => {
        const cur = ownAttrs(b, s);
        if (!cur.includes(a) && cur.length >= MAX_ATTRS) { toast(`属性は1曲${MAX_ATTRS}つまでです`); return; }
        setDraft(b, s, { attrs: cur.includes(a) ? cur.filter((x) => x !== a) : [...cur, a] });
      },
    }, a);
  }));
  const edited = own(draft, songKey(b, s));
  return h("div", { class: "g-edit-row" + (edited ? " edited" : "") + (compact ? " compact" : ""), "data-key": songKey(b, s) },
    compact ? h("div", { class: "g-edit-label" }, "方向性を編集" + (edited ? "（下書きあり）" : ""))
      : h("div", { class: "g-edit-title" }, h("strong", {}, s.title), h("small", {}, singerText(b, s)), metaEl(b, s)),
    h("div", { class: "g-edit-ctrls" }, form, units, singer, aliases,
      edited ? h("button", {
        type: "button", class: "btn small ghost", title: "下書きを取り消す",
        onclick: () => { delete draft[songKey(b, s)]; afterEdit(b, s); },
      }, "取消") : null),
    attrs);
}

function drawEditList() {
  const b = st.brand;
  const q = ed.q.trim().toLowerCase();
  const list = (ed.onlyPlayable ? playable(b) : ownList(DB.songs, b))
    .filter((s) => !q || s.title.toLowerCase().includes(q))
    .filter((s) => !ed.onlyUntagged || !ownAttrs(b, s).length);
  const box = $("#g-edit-list");
  box.replaceChildren(
    h("p", { class: "muted small" }, `${list.length}曲`),
    ...list.slice(0, 200).map((s) => editRow(b, s)),
    list.length > 200 ? h("p", { class: "muted small" }, `ほか${list.length - 200}曲は、検索で絞り込んでください`) : null);
  const units = new Set(ownList(DB.songs, b).flatMap((s) => metaOf(b, s).units));
  $("#g-unit-list").replaceChildren(...[...units].map((u) => h("option", { value: u })));
}

// 書き出し：公開中の song_tags.json に下書きを重ねたもの（下書きの {} は「自動に戻す」なので消す）
function exportTags() {
  const songs = {};
  for (const [k, v] of Object.entries(DB.tags.songs || {})) { const c = cleanEntry(v, brandOfKey(k)); if (Object.keys(c).length) songs[k] = c; }
  for (const [k, v] of Object.entries(draft)) {
    const c = cleanEntry(v, brandOfKey(k));
    if (Object.keys(c).length) songs[k] = c; else delete songs[k];
  }
  const body = {
    _comment: DB.tags._comment || "履修ガチャの曲の方向性（/gacha?edit=1 で書き出したもの）",
    attrs: DB.tags.attrs,
    brand_attrs: DB.tags.brandAttrs,
    songs: Object.fromEntries(Object.entries(songs).sort(([a], [b]) => a.localeCompare(b))),
  };
  const blob = new Blob([JSON.stringify(body, null, 1) + "\n"], { type: "application/json" });
  const a = h("a", { href: URL.createObjectURL(blob), download: "song_tags.json" });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast(`song_tags.json を書き出しました（${Object.keys(body.songs).length}曲）`);
}

async function importTags(file) {
  try {
    const d = JSON.parse(await file.text());
    if (!d || typeof d.songs !== "object") throw new Error("songs がありません");
    let n = 0;
    for (const [k, v] of Object.entries(d.songs)) if (/^[a-z0-9]+:.+$/.test(k)) { draft[k] = cleanEntry(v, brandOfKey(k)); n++; }
    saveDraft(); drawFilters(); drawEditList(); drawEditStatus();
    toast(`${n}曲分を下書きに読み込みました`);
  } catch (e) { console.error(e); toast("読み込めませんでした（song_tags.json の形か確認してください）"); }
}

function drawEditor() {
  const box = $("#g-edit");
  box.hidden = false;
  if (!$("#g-edit-list")) {
    const q = h("input", { type: "search", id: "g-edit-q", placeholder: "曲名で検索", "aria-label": "曲名で検索" });
    q.oninput = () => { ed.q = q.value; drawEditList(); };
    const check = (label, key) => {
      const c = h("input", { type: "checkbox" }); c.checked = ed[key];
      c.onchange = () => { ed[key] = c.checked; drawEditList(); };
      return h("label", { class: "g-edit-check" }, c, label);
    };
    const file = h("input", { type: "file", accept: "application/json,.json", hidden: true });
    file.onchange = () => { if (file.files[0]) importTags(file.files[0]); file.value = ""; };
    box.append(
      h("h2", { id: "g-edit-title", class: "g-h1" }, "方向性の編集（管理者用）"),
      h("p", { class: "muted small" },
        `形式（全体・ユニット・ソロ）とユニット名は、空なら曲のデータから自動で決まります。属性は1曲${MAX_ATTRS}つまで。`,
        "編集はこの端末の下書きに保存されます（この画面を開いているときだけガチャにも反映）。全員に反映するには「書き出す」で song_tags.json を保存し、data/ に置いて commit してください。"),
      h("div", { class: "g-edit-tools" },
        q, check("試聴できる曲だけ", "onlyPlayable"), check("属性が未設定の曲だけ", "onlyUntagged")),
      h("div", { class: "g-edit-tools" },
        h("button", { type: "button", class: "btn primary small", onclick: exportTags }, "書き出す（song_tags.json）"),
        h("button", { type: "button", class: "btn small", onclick: () => file.click() }, "読み込む"),
        h("button", {
          type: "button", class: "btn small ghost",
          onclick: () => {
            if (!Object.keys(draft).length || !confirm("この端末の下書きをすべて消しますか？（書き出していない編集は失われます）")) return;
            draft = {}; saveDraft(); drawFilters(); drawEditList(); drawEditStatus();
          },
        }, "下書きを消す"),
        file),
      h("p", { class: "small g-edit-status", id: "g-edit-status" }),
      h("datalist", { id: "g-unit-list" }),
      h("div", { id: "g-edit-list", class: "g-edit-list" }));
  }
  drawEditStatus();
  drawEditList();
}

// 管理者用：1回に引く曲数（1／5／10曲）。「1曲引く」ボタンの前に置く
function drawCountChips() {
  let row = $("#g-draw-count");
  if (!row) {
    row = h("div", { id: "g-draw-count", class: "chip-row", role: "group", "aria-label": "1回に引く曲数" });
    $("#g-draw").before(row);
  }
  row.replaceChildren(...DRAW_COUNTS.map((n) => h("button", {
    type: "button", class: "chip" + (n === st.drawCount ? " on" : ""), "aria-pressed": String(n === st.drawCount),
    onclick: () => { st.drawCount = n; drawCountChips(); },
  }, `${n}曲`)));
  $("#g-draw").textContent = `🎲 ${st.drawCount}曲引く`;
}

// ---------------------------------------------------------------- 起動
async function init() {
  loadStore();
  loadStudied();
  let tags;
  [DB.brands, DB.jackets, tags, DB.previews, DB.cds] = await Promise.all([
    getJSON("data/brands.json"),
    getJSON("data/jackets.json", {}),
    // 方向性・試聴データは毎回新しいか確かめる（共有ページと同じ。足した曲・付けた方向性がすぐ出るように）
    getJSON("data/song_tags.json", {}, { cache: "no-cache" }),
    getJSON("data/previews.json", {}, { cache: "no-cache" }),
    getJSON("data/jacket_cds.json", {}), // ジャケットの下の「収録CD：…」
  ]);
  DB.tags = {
    _comment: typeof tags?._comment === "string" ? tags._comment : "",
    attrs: Array.isArray(tags?.attrs) ? tags.attrs.filter((a) => typeof a === "string").slice(0, 30) : [],
    // ブランド限定のタグ（ブランド → タグの配列）
    brandAttrs: Object.fromEntries(Object.entries(tags?.brand_attrs && typeof tags.brand_attrs === "object" ? tags.brand_attrs : {})
      .filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.filter((a) => typeof a === "string").slice(0, 20)])),
    songs: tags?.songs && typeof tags.songs === "object" ? tags.songs : {},
  };
  // 引ける曲（お試し視聴できる曲）が1曲も無いブランドは出さない（全ブランドの曲一覧を先に読んで数える）
  await Promise.all(DB.brands.map((b) => ensureSongs(b.id)));
  DB.brands = DB.brands.filter((b) => playable(b.id).length > 0);
  if (!DB.brands.length) throw new Error("no playable songs");
  // 共有ページの「〇〇の曲をガチャで聴く」から来たとき（gacha?brand=ml）はそのブランドを選ぶ
  const fromLink = new URLSearchParams(location.search).get("brand");
  if (fromLink && brand(fromLink)) { st.brand = fromLink; st.form = "all"; saveStore(); }
  if (!brand(st.brand)) st.brand = DB.brands[0].id;
  $("#g-draw").onclick = draw;
  if (EDIT) drawCountChips();
  drawBrandChips();
  await selectBrand(st.brand);
}

init()
  .catch((e) => { console.error(e); $("#g-count").textContent = "データの読み込みに失敗しました。ページを再読み込みしてください。"; })
  .finally(() => document.documentElement.classList.remove("booting"));
