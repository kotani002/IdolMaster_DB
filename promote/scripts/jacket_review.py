#!/usr/bin/env python3
"""
Apple Music 以外のジャケットを、Apple Music（iTunes）のジャケットと見比べて、どちらを使うか目で決める。

  python scripts/jacket_review.py build    # 比べるデータを作る（scripts/.cache/jacket_review/items.json）
  python scripts/jacket_review.py serve    # ブラウザで見比べる（http://127.0.0.1:8765/ 。決めた内容はすぐ保存）
  python scripts/jacket_review.py apply    # 「Apple にする」「複数パターン」と決めた曲を data/ に書く

- 対象は data/jackets.json のうち、URL が Apple（mzstatic.com）でない曲。
- Apple 側のジャケットは data/previews.json の trackId（お試し視聴と同じ曲）を lookup API でまとめて引く。
  trackId が無い曲は対象外（build の最後に件数を出す）。
  その曲が GAME VERSION（まとめアルバム）なら、Apple で元の CD 版の曲を探し、そのジャケットで比べる（視聴の曲は変えない）。
- 決めた内容は scripts/jacket_review_decisions.json に保存する（キー → choice: apple / keep / hold）。
  既存のジャケットか Apple のジャケットが後から変わった曲は、決め直し（未決定）扱いになる。
- apply は jacket_overrides.json にも書くので、fetch_jackets.py を実行し直しても公式のジャケットに戻らない。
- 「複数パターン」：1曲に盤ごとの違うジャケットがある曲は、候補（既存・別盤・Apple で見つかった盤・貼り付けた URL）から
  複数選んで名前を付ける。apply で data/jacket_alts.json（サイトのジャケット画面で選べる）と
  data/jacket_alts_manual.json（fetch_jackets.py が作り直しても残す）に書く。1つ目が既定のジャケットになる。
"""
from __future__ import annotations

import http.server
import json
import re
import sys
import threading
import time
import urllib.parse
import urllib.request
import hashlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_data import CROSSOVER_SONGS, EXTRA_SONGS  # noqa: E402
from fetch_jackets import classify, song_key  # noqa: E402
from fetch_jackets_itunes import BRAND_WORDS, IMAS_WORDS, get_json, has_any, search  # noqa: E402

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
DATA = ROOT / "data"
WORK = HERE / ".cache" / "jacket_review"
ITEMS = WORK / "items.json"
IMG = WORK / "img"
DECISIONS = HERE / "jacket_review_decisions.json"
MANUAL_ALTS = DATA / "jacket_alts_manual.json"
PAGE = HERE / "jacket_review.html"
UA = "imas-presen-sheet/1.0 (fan-made static site; jacket review script)"
PORT = 8765


def load(p: Path, default=None):
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else default


def save(p: Path, obj) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(obj, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def is_apple(url: str) -> bool:
    return "mzstatic.com" in (url or "")


def song_index() -> dict[str, list[tuple[str, dict]]]:
    """曲ID → [(ブランド, 曲)]"""
    idx: dict[str, list[tuple[str, dict]]] = {}
    for f in sorted((DATA / "songs").glob("*.json")):
        for s in load(f, []):
            idx.setdefault(str(s["id"]), []).append((f.stem, s))
    return idx


def shared(sid: str, brand: str) -> bool:
    """越境曲・他ブランドから足した曲（jackets.json ではブランドごとに「ブランド:曲ID」で持つ）か"""
    return sid.isdigit() and (int(sid) in CROSSOVER_SONGS or int(sid) in EXTRA_SONGS.get(brand, []))


def owner_brand(key: str, idx) -> tuple[str | None, str, dict | None]:
    """jackets.json のキー → (ブランド, 曲ID, 曲)。「ブランド:曲ID」ならそのブランド。"""
    if ":" in key:
        b, sid = key.split(":", 1)
        hit = next((s for bb, s in idx.get(sid, []) if bb == b), None)
        return b, sid, hit
    hits = idx.get(key, [])
    # 越境曲・他ブランドから足した曲としてのブランドではなく、本来のブランドを選ぶ
    for b, s in hits:
        if not shared(key, b):
            return b, key, s
    return (hits[0][0], key, hits[0][1]) if hits else (None, key, None)


GAME_VER = re.compile(r"GAME VERSION", re.I)


def cd_version(title: str, singers: list[str], track: dict, brand: str | None) -> dict | None:
    """お試し視聴が GAME VERSION（まとめアルバム）の曲 → Apple にある元の CD 版の曲（いちばん早く出たもの）。
    見比べる Apple 側のジャケットだけに使う（お試し視聴の曲は変えない）。
    曲名だけで探すと GAME VERSION や別の曲で50件が埋まるので、歌唱者・ブランド名を足しても探す。
    同じ日なら、アルバム名に歌唱者が入っていて名前が短いもの（3人セット CD より本人の EP）を選ぶ。"""
    want = song_key(title)
    term = re.sub(r"\s*[（(\[]\s*GAME VERSION\s*[)）\]]\s*", " ", track.get("trackName", ""), flags=re.I).strip()
    words = BRAND_WORDS.get(brand or "", [])
    if not words:
        return None
    terms = [term] + [f"{term} {s}" for s in singers[:1]] + [f"{term} {words[-1]}"]
    hits = {}
    for t in terms:
        for r in search(t):
            name, col = r.get("trackName", ""), r.get("collectionName", "")
            if GAME_VER.search(name) or GAME_VER.search(col) or not r.get("artworkUrl100"):
                continue
            key, rank = classify(name)
            if key != want or rank != 0 or not has_any(col, words) or not has_any(col, IMAS_WORDS):
                continue
            # 同じ曲名の別の曲・別の人が歌った版を除く（歌唱者が分かる曲だけ）
            if singers and not any(s in r.get("artistName", "") + col for s in singers):
                continue
            hits[r["trackId"]] = r
    if not hits:
        return None
    return min(hits.values(), key=lambda r: ((r.get("releaseDate") or "9")[:10],
                                             not any(s in r.get("collectionName", "") for s in singers),
                                             len(r.get("collectionName", ""))))


def candidates(it: dict, alts: dict) -> list[dict]:
    """複数パターン用の候補：既存・登録済みの別盤・Apple（視聴の盤と、同じ曲が入った他の盤）"""
    out: dict[str, dict] = {}

    def add(url: str, cd: str, src: str, date: str = "") -> None:
        if url and url not in out:
            out[url] = {"jacket": url, "cd": cd, "src": src, "date": date}

    add(it["current"], it.get("cd") or host_of(it["current"]), "既存")
    for a in alts.get(it["key"], []):
        add(a["jacket"], a.get("cd", ""), a.get("label") or "別盤")
    add(it["apple"], it["album"], "Apple", it["date"])
    want = song_key(it["title"])
    words = BRAND_WORDS.get(it.get("brand") or "", [])
    terms = [it["title"]] + [f"{it['title']} {s}" for s in it.get("singers", [])[:1]] + [f"{it['title']} {w}" for w in words[-1:]]
    hits = []
    for t in terms:
        for r in search(t):
            col = r.get("collectionName", "")
            key, rank = classify(r.get("trackName", ""))
            # 同じ曲名の他ブランドの曲（SideM の ONE LIFE とシンデレラの One Life など）を除く
            if key == want and rank == 0 and r.get("artworkUrl100") and has_any(col, IMAS_WORDS) and (not words or has_any(col, words)):
                hits.append(r)
    for r in sorted(hits, key=lambda r: r.get("releaseDate") or "9"):
        add(re.sub(r"/\d+x\d+bb\.(jpg|png)$", "/600x600bb.jpg", r["artworkUrl100"]), r.get("collectionName", ""), "Apple",
            (r.get("releaseDate") or "")[:10])
    return list(out.values())


def host_of(u: str) -> str:
    return urllib.parse.urlparse(u).netloc


def build() -> None:
    jackets = load(DATA / "jackets.json", {})
    previews = load(DATA / "previews.json", {})
    overrides = load(DATA / "jacket_overrides.json", {})
    alts = load(DATA / "jacket_alts.json", {})
    idx = song_index()
    targets = [k for k, v in jackets.items() if k != "_comment" and isinstance(v, str) and not is_apple(v)]
    no_track = [k for k in targets if not isinstance(previews.get(k), int)]
    ids = sorted({previews[k] for k in targets if isinstance(previews.get(k), int)})
    print(f"Apple 以外のジャケット: {len(targets)} 曲（trackId あり {len(targets) - len(no_track)} / なし {len(no_track)}）")

    tracks: dict[int, dict] = {}
    for i in range(0, len(ids), 150):
        chunk = ids[i:i + 150]
        q = urllib.parse.urlencode({"id": ",".join(map(str, chunk)), "country": "JP"})
        for r in get_json(f"https://itunes.apple.com/lookup?{q}").get("results", []):
            if r.get("trackId") and r.get("artworkUrl100"):
                tracks[r["trackId"]] = r
        print(f"  lookup {min(i + 150, len(ids))}/{len(ids)}")

    items, missing, no_cd, via_cd = [], [], [], 0
    for k in targets:
        tid = previews.get(k)
        r = tracks.get(tid) if isinstance(tid, int) else None
        if not r:
            if isinstance(tid, int):
                missing.append(k)
            continue
        b, sid, song = owner_brand(k, idx)
        ov = overrides.get(b or "", {}).get(sid) or overrides.get("_all", {}).get(k)
        title = (song or {}).get("title") or (ov or {}).get("title") or r.get("trackName", "")
        game = None
        if GAME_VER.search(r.get("collectionName", "")) or GAME_VER.search(r.get("trackName", "")):
            cd = cd_version(title, (song or {}).get("singers") or [], r, b)
            if cd:
                game, r = r.get("collectionName", ""), cd
                via_cd += 1
            else:
                no_cd.append(f"{k}\t{title}\t{r.get('collectionName', '')}")
        items.append({
            "key": k,
            "brand": b,
            "title": title,
            "game": game,  # 視聴は GAME VERSION のまま、ジャケットは CD 版で比べている曲（視聴のアルバム名）
            "singers": (song or {}).get("singers") or [],
            "url": (song or {}).get("url", ""),
            "current": jackets[k],
            "apple": re.sub(r"/\d+x\d+bb\.(jpg|png)$", "/600x600bb.jpg", r["artworkUrl100"]),
            "track": r.get("trackName", ""),
            "artist": r.get("artistName", ""),
            "album": r.get("collectionName", ""),
            "date": (r.get("releaseDate") or "")[:10],
            "trackId": tid,
            "trackUrl": r.get("trackViewUrl", ""),
            "manual": bool(ov),
            "cd": (ov or {}).get("cd", ""),
            "alts": len(alts.get(k, [])),
        })
    save(ITEMS, items)
    print(f"比べる曲: {len(items)}（trackId はあるが Apple で見つからない: {len(missing)}）")
    print(f"視聴が GAME VERSION の曲: CD 版のジャケットで比べる {via_cd} / CD 版が見つからず GAME VERSION のまま {len(no_cd)}"
          + (" → scripts/.cache/jacket_review/no_cd.txt" if no_cd else ""))
    (WORK / "no_cd.txt").write_text("\n".join(no_cd) + "\n", encoding="utf-8")
    if no_track:
        print(f"trackId が無いので対象外: {len(no_track)} 曲 → scripts/.cache/jacket_review/no_track.txt")
    (WORK / "no_track.txt").write_text("\n".join(
        f"{k}\t{owner_brand(k, idx)[2] and owner_brand(k, idx)[2]['title']}" for k in no_track + missing) + "\n", encoding="utf-8")
    print("次は: python scripts/jacket_review.py serve")


def fetch_image(url: str) -> tuple[bytes, str] | None:
    IMG.mkdir(parents=True, exist_ok=True)
    f = IMG / hashlib.sha1(url.encode()).hexdigest()
    if f.exists():
        return f.read_bytes(), "image/jpeg"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=30) as r:
            data = r.read()
            ctype = r.headers.get("Content-Type", "image/jpeg")
    except Exception as e:
        print(f"  ! image {url}: {e}", file=sys.stderr)
        return None
    f.write_bytes(data)
    return data, ctype


def serve() -> None:
    items = load(ITEMS)
    if items is None:
        sys.exit("先に python scripts/jacket_review.py build を実行してください")
    allowed = {i["current"] for i in items} | {i["apple"] for i in items}
    by_key = {i["key"]: i for i in items}
    lock = threading.Lock()

    class H(http.server.BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def send(self, code: int, body: bytes, ctype: str, cache: bool = False) -> None:
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "max-age=86400" if cache else "no-store")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            u = urllib.parse.urlparse(self.path)
            if u.path == "/":
                self.send(200, PAGE.read_bytes(), "text/html; charset=utf-8")
            elif u.path == "/data":
                body = {"items": items, "decisions": load(DECISIONS, {})}
                self.send(200, json.dumps(body, ensure_ascii=False).encode(), "application/json; charset=utf-8")
            elif u.path == "/candidates":
                it = by_key.get(urllib.parse.parse_qs(u.query).get("key", [""])[0])
                if not it:
                    return self.send(404, b"", "text/plain")
                cands = candidates(it, load(DATA / "jacket_alts.json", {}))
                allowed.update(c["jacket"] for c in cands)
                self.send(200, json.dumps(cands, ensure_ascii=False).encode(), "application/json; charset=utf-8")
            elif u.path == "/img":
                src = urllib.parse.parse_qs(u.query).get("u", [""])[0]
                # 決めた内容に入っている画像（Apple の別の盤・複数パターン）も読めるようにする
                ok = src in allowed or any(src in (d.get("apple"), *(a.get("jacket") for a in d.get("alts") or []))
                                           for d in load(DECISIONS, {}).values())
                got = fetch_image(src) if ok else None
                if got:
                    self.send(200, got[0], got[1], cache=True)
                else:
                    self.send(404, b"", "text/plain")
            else:
                self.send(404, b"", "text/plain")

        def do_POST(self):
            if self.path != "/decide":
                return self.send(404, b"", "text/plain")
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
            with lock:
                dec = load(DECISIONS, {})
                for d in body.get("decisions", []):
                    at = time.strftime("%Y-%m-%dT%H:%M:%S%z")  # 決めた時刻（見比べページの「最近決めた曲」用）
                    if d.get("choice") in ("apple", "keep", "hold"):
                        dec[d["key"]] = {k: d.get(k) for k in ("choice", "title", "current", "apple", "album", "base") if d.get(k) is not None}
                        dec[d["key"]]["at"] = at
                    elif d.get("choice") == "multi" and d.get("alts"):
                        dec[d["key"]] = {**{k: d.get(k) for k in ("choice", "title", "current", "apple", "album", "alts")}, "at": at}
                    else:
                        dec.pop(d["key"], None)
                save(DECISIONS, dict(sorted(dec.items())))
            self.send(200, b'{"ok":true}', "application/json")

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), H)
    print(f"http://127.0.0.1:{PORT}/ を開いてください（終了は Ctrl+C）")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


def apply() -> None:
    dec = load(DECISIONS, {})
    jf, of, af = DATA / "jackets.json", DATA / "jacket_overrides.json", DATA / "jacket_alts.json"
    jackets, overrides, alts, manual = load(jf, {}), load(of, {}), load(af, {}), load(MANUAL_ALTS, {})
    idx = song_index()
    done, multi, stale = 0, 0, []

    def set_default(k: str, d: dict, new: str, cd: str) -> None:
        """既定のジャケットを new にする（jacket_overrides.json にも書く）"""
        jackets[k] = new
        entry = {"title": d.get("title", ""), "jacket": new, "cd": cd}
        b, sid, _ = owner_brand(k, idx)
        # 同じジャケットを手で指定していた箇所（Migratory Echoes の sc など、ブランド側にある指定）は、そこを書き換える
        same = [(ob, key) for ob, ov in overrides.items() for key in ({k} if ob == "_all" else {sid} if ":" not in k or ob == b else set())
                if ov.get(key, {}).get("jacket") == d["current"]]
        if same:
            for ob, key in same:
                overrides[ob][key] = {**overrides[ob][key], "jacket": new, "cd": cd}
        elif ":" in k or (b and not shared(sid, b)):
            overrides.setdefault(b, {})[sid] = entry  # fetch_jackets.py が同じキーに書き戻す
        else:
            overrides.setdefault("_all", {})[k] = entry

    for k, d in dec.items():
        if d.get("choice") == "apple":
            if jackets.get(k) == d["apple"]:
                continue
            if jackets.get(k) != d["current"]:
                stale.append(f"{k} {d.get('title')}")
                continue
            set_default(k, d, d["apple"], f"{d.get('album', '')}（Apple Music）")
            done += 1
        elif d.get("choice") == "multi":
            lst = [{"jacket": a["jacket"], "label": a.get("label") or f"{i + 1}つ目", "cd": a.get("cd", "")}
                   for i, a in enumerate(d.get("alts") or []) if a.get("jacket")]
            if not lst:
                continue
            first = lst[0]["jacket"]
            if jackets.get(k) != first:
                if jackets.get(k) != d["current"]:
                    stale.append(f"{k} {d.get('title')}")
                    continue
                set_default(k, d, first, lst[0]["cd"] + ("（Apple Music）" if is_apple(first) else ""))
            b = owner_brand(k, idx)[0] or "_all"
            if len(lst) >= 2:
                alts[k] = lst
                manual.setdefault(b, {})[k] = lst
            else:
                alts.pop(k, None)
                manual.get(b, {}).pop(k, None)
            multi += 1
    save(jf, jackets)
    save(of, overrides)
    save(af, alts)
    save(MANUAL_ALTS, {b: dict(sorted(v.items())) for b, v in sorted(manual.items()) if v})
    print(f"Apple のジャケットにした曲: {done}")
    print(f"複数パターンを登録した曲: {multi}")
    if stale:
        print(f"決めた後に既存のジャケットが変わったので飛ばした曲: {len(stale)}（serve で決め直してください）")
        for s in stale:
            print("  " + s)


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    {"build": build, "serve": serve, "apply": apply}.get(cmd, lambda: sys.exit(__doc__))()
