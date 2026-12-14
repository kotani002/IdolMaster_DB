#!/usr/bin/env python3
"""
読み込むファイルの「?v=」を、中身に合わせて自動で付け直す（ブラウザに古いファイルを使わせないため）。

  python scripts/update_versions.py          # 付け直す（続けて _headers の CSP も作り直す）
  python scripts/update_versions.py --check  # 付け直しが必要なファイルがあれば一覧を出して終了コード 1

assets/ の JS・CSS・画像は、_headers の設定で30日間ブラウザに保存される。中身を変えても「?v=」が
同じままだと、前に開いたことのある人には古いファイルが使われ続ける。以前は手で番号を上げていたが、
忘れやすい・import している側（view.js が読む common.js など）も上げる必要がある、ので自動にした。

- 「?v=」は、そのファイルの中身から作った8文字（中身が同じなら同じ、1文字でも変われば別の文字）。
- JS が import しているファイルの番号も中身に含めて計算するので、common.js を変えると、
  それを読む view.js・gacha.js・app.js の番号も変わり、HTML の番号も変わる。
- 対象は「assets/ファイル名?v=…」「./ファイル名?v=…」と書いてある所（HTML・assets の JS・CSS）。
  新しく読み込むファイルを足したときも、「?v=0」のように何か付けておけば、ここで正しい値になる。

ファイルを変えたら、commit の前に必ず実行する。
"""
import hashlib
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"
# 書き換える対象：公開するページと、assets の JS・CSS（update_csp.py の PAGES と同じページ）
PAGES = ["index.html", "sheet.html", "view.html", "gacha.html"]
TEXT_EXT = {".js", ".css", ".html"}
# 「assets/xxx?v=…」（ページから見た位置。絶対URLの …/assets/ogp.png?v=… も含む）と「./xxx?v=…」（assets の JS 同士の import）
REF = re.compile(r"(?P<pre>assets/|\./)(?P<name>[A-Za-z0-9_.-]+)\?v=(?P<v>[A-Za-z0-9]*)")

versions: dict[Path, str] = {}
rewritten: dict[Path, str] = {}
visiting: set[Path] = set()


def read_text(p: Path) -> str:
    # 公開されるのはリポジトリの中身（改行は LF）。Windows の作業フォルダは CRLF のことがあるので LF にそろえる
    return p.read_text(encoding="utf-8").replace("\r\n", "\n")


def target_of(src: Path, pre: str, name: str) -> Path:
    if pre == "./":
        return (src.parent / name).resolve()
    return (ASSETS / name).resolve()


def rewrite(src: Path) -> str:
    """src の中の ?v= を、読み込む先の今の中身に合わせた値にした文字列"""
    if src in rewritten:
        return rewritten[src]
    text = read_text(src)

    def repl(m: re.Match) -> str:
        dep = target_of(src, m["pre"], m["name"])
        if not dep.exists():
            print(f"  ! {src.relative_to(ROOT)}: {m['pre']}{m['name']} が見つかりません（?v= はそのまま）")
            return m.group(0)
        return f"{m['pre']}{m['name']}?v={version(dep)}"

    out = REF.sub(repl, text)
    rewritten[src] = out
    return out


def version(p: Path) -> str:
    if p in versions:
        return versions[p]
    if p in visiting:
        raise SystemExit(f"読み込みが輪になっています：{p.relative_to(ROOT)}")
    visiting.add(p)
    data = rewrite(p).encode("utf-8") if p.suffix in TEXT_EXT else p.read_bytes()
    visiting.discard(p)
    versions[p] = hashlib.sha256(data).hexdigest()[:8]
    return versions[p]


def main() -> None:
    check = "--check" in sys.argv[1:]
    files = [ROOT / p for p in PAGES] + sorted(ASSETS.glob("*.js")) + sorted(ASSETS.glob("*.css"))
    changed = []
    for f in files:
        f = f.resolve()
        new = rewrite(f)
        if new != read_text(f):
            changed.append(f)
            if not check:
                f.write_text(new, encoding="utf-8", newline="\n")
    for f in changed:
        print(("  要更新: " if check else "  更新: ") + str(f.relative_to(ROOT)).replace("\\", "/"))
    if check:
        if changed:
            print("?v= が古いファイルがあります。python scripts/update_versions.py を実行してください。")
            sys.exit(1)
        print("?v= はすべて最新です")
        return
    print(f"?v= を確認しました（更新 {len(changed)} ファイル）")
    # ページに直接書いたスクリプトが変わっていれば CSP も作り直す（変わっていなければ同じ内容のまま）
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import update_csp
    update_csp.main()


if __name__ == "__main__":
    main()
