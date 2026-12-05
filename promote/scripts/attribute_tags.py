#!/usr/bin/env python3
"""
履修ガチャ：歌唱者（アイドル）の属性から、曲に雰囲気のタグ（かわいい・かっこいい・元気 など）を仮置きする。

  python scripts/attribute_tags.py --refresh   # アイドルの属性を取り直して scripts/idol_attributes.json に保存（Wikipedia を3回読む）
  python scripts/attribute_tags.py             # idol_attributes.json を使って data/song_tags.json にタグを足す
  python scripts/attribute_tags.py --dry-run   # 足すだけで書き込まない（数だけ見る）
  python scripts/attribute_tags.py --undo      # このスクリプトで足したタグを外す（管理者が外した分・付け直した分はそのまま）

- 付けたタグは普通のタグ（song_tags.json の attrs）なので、/gacha?edit=1 の編集画面で付け外しできる（仮置き）。
- 足したタグは scripts/attribute_tags_added.json に記録する（--undo で使う。もう一度実行しても同じタグは二重に足さない。
  ただし管理者が外したタグも、もう一度実行すると足し直すので、仮置きを直し始めたら実行しないこと）。
- アイドルの属性（scripts/idol_attributes.json）の出どころ：
  - シンデレラ：Wikipedia「アイドルマスター シンデレラガールズの登場人物」のキュート／クール／パッションの節
  - ミリオン：Wikipedia「アイドルマスター ミリオンライブ!の登場人物」の「タイプ：Princess/Fairy/Angel」（ミリシタのタイプ。シアター組39人だけ。765AS の13人は載っていないので不明）
  - SideM：曲データの「315 STARS（インテリVer.／メンタルVer.／フィジカルVer.）」の歌唱者（ANYWHERE・リトルハピネス・RED HOT BEAT!!。49人全員）
  - シャニマス：曲データの Team.Luna／Team.Stella／Team.Sol の歌唱者（Wikipedia と同じく 9／9／10人）。
    ただしこれはユニットをまたいだチーム分けで、曲の雰囲気とは関係ないので、属性からはタグを付けない（ATTR_TO_TAG に sc を書いていない）。
    シャニマスは代わりに、ユニットの雰囲気でユニット曲にタグを1つ付ける（UNIT_TO_TAG）
- 曲の決め方：
  - その曲にブランド限定タグ（キュート・インテリ・プリンセス など）がもう付いていれば、それに対応するタグ（属性曲・属性Ver.）
  - 全体曲・越境曲は付けない（いろいろな属性のアイドルが混ざるため）
  - ソロ曲は歌唱者の属性。ユニット曲・デュオなどは多数決で、いちばん多い属性が歌唱者の半分より多いときだけ付ける（同数・属性不明が多いときは付けない）
  - 1曲最大5つ（自動の「越境」は数えない）。もう5つあれば足さない。同じタグがもう付いていれば足さない
- データ: Wikipedia（CC BY-SA 4.0）/ アイマス楽曲DB ふじわらはじめ（CC BY-NC 4.0）
"""
from __future__ import annotations

import json
import re
import sys
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
HERE = Path(__file__).resolve().parent
ATTRS_FILE = HERE / "idol_attributes.json"
ADDED_FILE = HERE / "attribute_tags_added.json"
TAGS_FILE = DATA / "song_tags.json"
UA = "imas-presen-sheet/1.0 (fan-made static site; data fetch script)"
MAX_ATTRS = 5
CROSSOVER_TAG = "越境"

# 属性 → 付けるタグ（どれも song_tags.json の attrs にある、どのブランドにも付けられるタグ）。ユーザー判断で変えてよい
ATTR_TO_TAG: dict[str, dict[str, str]] = {
    "cg": {"キュート": "かわいい", "クール": "かっこいい", "パッション": "元気"},
    "ml": {"プリンセス": "かわいい", "フェアリー": "かっこいい", "エンジェル": "元気"},
    "sidem": {"インテリ": "かっこいい", "メンタル": "爽やか", "フィジカル": "元気"},
    # "sc": {"Luna": ..., "Stella": ..., "Sol": ...},  # チーム分けは曲の雰囲気と関係ないので付けない
}

# シャニマスは曲がユニット単位で作られているので、属性ではなくユニットの雰囲気でタグを1つ付ける（ユーザー判断）。
# そのユニットだけが歌うユニット曲に付ける（ユニットをまたぐ曲・シャッフルユニット・Team.〇〇 の曲には付けない）
UNIT_TO_TAG: dict[str, dict[str, str]] = {
    "sc": {
        "illumination STARS": "爽やか",
        "L'Antica": "かっこいい",
        "放課後クライマックスガールズ": "元気",
        "ALSTROEMERIA": "かわいい",
        "Straylight": "かっこいい",
        "noctchill": "爽やか",
        "SHHis": "おしゃれ",
        "CoMETIK": "ロック",
    },
}


def wiki_text(title: str) -> str:
    q = urllib.parse.urlencode({"action": "parse", "page": title, "prop": "wikitext", "redirects": 1,
                                "format": "json", "formatversion": 2})
    req = urllib.request.Request(f"https://ja.wikipedia.org/w/api.php?{q}", headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)["parse"]["wikitext"]


def nospace(s: str) -> str:
    return re.sub(r"\s", "", s)


def cg_attributes() -> dict[str, str]:
    """節「== キュート ==」などの下の「; {{Anchors|名前}}姓 名（よみ）」を拾う。"""
    out, sec = {}, None
    for line in wiki_text("アイドルマスター シンデレラガールズの登場人物").splitlines():
        m = re.match(r"^==\s*([^=]+?)\s*==\s*$", line)
        if m:
            sec = m.group(1)
            continue
        if sec in ("キュート", "クール", "パッション"):
            m = re.match(r"^;\s*(?:\{\{Anchors\|([^}|]+)[^}]*\}\})?\s*([^（(]+)", line)
            if m:
                out[nospace(m.group(1) or m.group(2))] = sec
    return out


def ml_attributes() -> dict[str, str]:
    """「; {{Anchors|名前}}…」のあとの「タイプ：Princess」を拾う（シアターデイズのタイプ）。"""
    ja = {"Princess": "プリンセス", "Fairy": "フェアリー", "Angel": "エンジェル"}
    out, cur = {}, None
    for line in wiki_text("アイドルマスター ミリオンライブ!の登場人物").splitlines():
        m = re.match(r"^;\s*\{\{Anchors\|([^}|]+)", line)
        if m:
            cur = nospace(m.group(1))
        m = re.search(r"タイプ：(Princess|Fairy|Angel)", line)
        if m and cur:
            out[cur] = ja[m.group(1)]
    return out


def songs_of(b: str) -> list[dict]:
    return json.loads((DATA / "songs" / f"{b}.json").read_text(encoding="utf-8"))


def from_songs(b: str, song_to_attr: dict[str, str]) -> dict[str, str]:
    """属性ごとに歌い分けた曲（曲ID → 属性）の歌唱者から 名前 → 属性 を作る。"""
    by_id = {str(s["id"]): s for s in songs_of(b)}
    out: dict[str, str] = {}
    for sid, attr in song_to_attr.items():
        for n in by_id[sid]["singers"]:
            if out.get(n, attr) != attr:
                raise SystemExit(f"{b}: {n} が {out[n]} と {attr} の両方にいます")
            out[n] = attr
    return out


def refresh() -> None:
    data = {
        "_comment": "履修ガチャの属性タグ用：アイドル名 → 属性（scripts/attribute_tags.py --refresh で作る。出どころはそのスクリプトの説明）",
        "cg": cg_attributes(),
        "ml": ml_attributes(),
        # 8702 POKER FAITH・8704 Friendly Smile は、ふじわらはじめの歌唱者とユニット名（インテリ／メンタル）が食い違うので使わない
        "sidem": from_songs("sidem", {"8640": "インテリ", "8641": "メンタル", "8642": "フィジカル"}),
        "sc": from_songs("sc", {"11832": "Luna", "11833": "Stella", "11831": "Sol"}),
    }
    ATTRS_FILE.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    for b in ("cg", "ml", "sidem", "sc"):
        idols = [i["name"] for i in json.loads((DATA / "idols" / f"{b}.json").read_text(encoding="utf-8"))]
        missing = [n for n in idols if n not in data[b]]
        print(f"[{b}] {len(data[b])}人  属性が分からないアイドル: {len(missing)}人 {' '.join(missing)}")


def form_of(s: dict, entry: dict) -> str:
    """gacha.js の autoForm と同じ決め方（song_tags.json に form があればそれ）。"""
    if entry.get("form"):
        return entry["form"]
    units = s.get("units") or []
    if "越境曲" in units:
        return "crossover"
    if "全体曲" in units:
        return "whole"
    if len(s.get("singers") or []) == 1:
        return "solo"
    return "unit"


def song_attr(s: dict, entry: dict, brand_attrs: list[str], idol_attr: dict[str, str]) -> str | None:
    have = [a for a in entry.get("attrs", []) if a in brand_attrs]
    if len(have) == 1:
        return have[0]  # 属性曲・属性Ver.（ブランド限定タグがもう付いている）
    if have or form_of(s, entry) in ("whole", "crossover"):
        return None
    singers = s.get("singers") or []
    if not singers:
        return None
    count: dict[str, int] = {}
    for n in singers:
        a = idol_attr.get(n)
        if a:
            count[a] = count.get(a, 0) + 1
    if not count:
        return None
    top = max(count.values())
    winners = [a for a, c in count.items() if c == top]
    return winners[0] if len(winners) == 1 and top * 2 > len(singers) else None


def song_unit(s: dict, entry: dict, mapping: dict[str, str]) -> str | None:
    """ユニット曲で、歌うユニットが UNIT_TO_TAG のユニット1つだけならそのユニット名。"""
    if form_of(s, entry) != "unit":
        return None
    units = [u for u in (entry.get("units") or s.get("units") or []) if u not in ("全体曲", "越境曲")]
    return units[0] if len(units) == 1 and units[0] in mapping else None


def apply(dry: bool) -> None:
    tags = json.loads(TAGS_FILE.read_text(encoding="utf-8"))
    attrs_all = json.loads(ATTRS_FILE.read_text(encoding="utf-8"))
    added = json.loads(ADDED_FILE.read_text(encoding="utf-8")) if ADDED_FILE.exists() else {}
    songs_tags = tags.setdefault("songs", {})
    jobs = [(b, m, "attr") for b, m in ATTR_TO_TAG.items()] + [(b, m, "unit") for b, m in UNIT_TO_TAG.items()]
    for b, mapping, kind in jobs:
        for t in mapping.values():
            assert t in tags["attrs"], f"{t} は song_tags.json の attrs にありません"
        brand_attrs = tags.get("brand_attrs", {}).get(b, [])
        stats = {"added": 0, "full": 0, "already": 0, "skip": 0}
        per_tag: dict[str, int] = {}
        for s in songs_of(b):
            key = f"{b}:{s['id']}"
            entry = songs_tags.get(key, {})
            if kind == "attr":
                attr = song_attr(s, entry, brand_attrs, attrs_all.get(b, {}))
            else:
                attr = song_unit(s, entry, mapping)
            if not attr:
                stats["skip"] += 1
                continue
            tag = mapping[attr]
            cur = [a for a in entry.get("attrs", []) if a != CROSSOVER_TAG]
            if tag in cur:
                stats["already"] += 1
                continue
            if len(cur) >= MAX_ATTRS:
                stats["full"] += 1
                continue
            songs_tags[key] = {**entry, "attrs": cur + [tag]}
            added[key] = tag
            stats["added"] += 1
            per_tag[tag] = per_tag.get(tag, 0) + 1
        print(f"[{b}] 足した {stats['added']}曲 {per_tag}  もう付いていた {stats['already']}  5つ埋まっていた {stats['full']}  付けない {stats['skip']}")
    if dry:
        print("(--dry-run なので書き込みません)")
        return
    write_tags(tags)
    ADDED_FILE.write_text(json.dumps(dict(sorted(added.items())), ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def undo() -> None:
    tags = json.loads(TAGS_FILE.read_text(encoding="utf-8"))
    added = json.loads(ADDED_FILE.read_text(encoding="utf-8")) if ADDED_FILE.exists() else {}
    n = 0
    for key, tag in added.items():
        e = tags["songs"].get(key)
        if e and tag in e.get("attrs", []):
            e["attrs"] = [a for a in e["attrs"] if a != tag]
            if not e["attrs"]:
                del e["attrs"]
            if not e:
                del tags["songs"][key]
            n += 1
    write_tags(tags)
    ADDED_FILE.unlink(missing_ok=True)
    print(f"{n}曲からタグを外しました")


def write_tags(tags: dict) -> None:
    tags["songs"] = dict(sorted(tags["songs"].items()))
    TAGS_FILE.write_text(json.dumps(tags, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


if __name__ == "__main__":
    args = sys.argv[1:]
    if "--refresh" in args:
        refresh()
    elif "--undo" in args:
        undo()
    else:
        apply("--dry-run" in args)
