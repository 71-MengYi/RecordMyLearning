#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""memory.py — 按需加载记忆库的维护工具。

目录约定：
    <root>/memory/*.md        记忆条目，frontmatter 至少含 title / when / updated
    <root>/memory/index.md    索引，由本脚本从各条目 frontmatter 生成

命令：
    new   --title T --when W [--tags a,b] [--slug s] [--body B] [--force]
    index [--check]          重建索引 / 只检查索引是否最新
    touch <slug>             把某条记忆的 updated 推到今天并重建索引
    find  <关键词...> [--limit N]
    list

为什么索引由脚本生成：手改表格一定会在某次写入时漏改，而漏改的索引比没有索引更危险——
它会让人以为某条记忆不存在。索引是派生数据，就只该有一个来源。
"""

from __future__ import annotations

import argparse
import datetime as dt
import re
import sys
from pathlib import Path

INDEX_NAME = "index.md"
INDEX_BEGIN = "<!-- memory-index:begin -->"
INDEX_END = "<!-- memory-index:end -->"
REQUIRED = ("title", "when", "updated")

INDEX_HEADER = """# 记忆索引

> 先读这张表，再决定打开哪个文件——不要整目录通读。
> 表格由 `python .agents/scripts/memory.py index` 从各条目 frontmatter 生成，手改会被覆盖。
> 「何时读」写具体触发情境（当……时），不是主题名。

"""

ENTRY_BODY = """## 结论

（一句话：这条记忆到底想让人知道什么）

## 为什么

（依据、取舍、被否掉的方案）

## 怎么用

（下次遇到同类情况该怎么做）
"""


# ---------------------------------------------------------------- 基础解析


def _reconfigure_stdout() -> None:
    """管道里跑的时候用 utf-8，避免调用方按 utf-8 解码时炸掉。"""
    try:
        if not sys.stdout.isatty():
            sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        if not sys.stderr.isatty():
            sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass


def find_root(explicit: str | None) -> Path:
    if explicit:
        return Path(explicit).expanduser().resolve()
    here = Path(__file__).resolve()
    if here.parent.name == "scripts" and here.parent.parent.name == ".agents":
        return here.parent.parent.parent
    if (Path.cwd() / "memory").is_dir():
        return Path.cwd()
    raise SystemExit(
        "错误：找不到工作区根目录。请在 <root>/.agents/scripts/ 下运行，或用 --root 指定。"
    )


def split_frontmatter(text: str) -> tuple[dict[str, str] | None, str]:
    lines = text.splitlines()
    if not lines or lines[0].strip() != "---":
        return None, text
    for i in range(1, len(lines)):
        if lines[i].strip() in ("---", "..."):
            return parse_frontmatter("\n".join(lines[1:i])), "\n".join(lines[i + 1:])
    return None, text


def parse_frontmatter(raw: str) -> dict[str, str]:
    meta: dict[str, str] = {}
    for line in raw.splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        m = re.match(r"^([A-Za-z_][\w-]*)\s*:\s*(.*)$", line)
        if not m:
            continue
        value = m.group(2).strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        meta[m.group(1)] = value
    return meta


def parse_entry(path: Path) -> tuple[dict[str, str], str]:
    meta, body = split_frontmatter(path.read_text(encoding="utf-8-sig"))
    return (meta or {}), body


def entry_files(memory_dir: Path) -> list[Path]:
    return sorted(p for p in memory_dir.glob("*.md") if p.name != INDEX_NAME)


def field(meta: dict[str, str], key: str) -> str:
    return (meta.get(key) or "").strip()


def tag_list(meta: dict[str, str]) -> list[str]:
    raw = field(meta, "tags")
    if raw.startswith("[") and raw.endswith("]"):
        raw = raw[1:-1]
    return [t.strip().strip("\"'") for t in raw.split(",") if t.strip()]


def cell(value: str) -> str:
    """表格单元格：进不了多行，竖线要转义。"""
    return " ".join((value or "").split()).replace("|", "\\|") or "—"


def sort_key(item: tuple[Path, dict[str, str]]) -> tuple:
    path, meta = item
    updated = field(meta, "updated")
    try:
        stamp = dt.date.fromisoformat(updated)
    except ValueError:
        stamp = dt.date.min
    return (stamp == dt.date.min, -stamp.toordinal(), path.name)


def build_table(memory_dir: Path) -> tuple[str, list[str]]:
    rows = ["| 何时读 | 主题 | 文件 | 更新时间 |", "|---|---|---|---|"]
    problems: list[str] = []
    entries = []
    for path in entry_files(memory_dir):
        meta, _body = parse_entry(path)
        missing = [k for k in REQUIRED if not field(meta, k)]
        if missing:
            problems.append(f"{path.name} 缺少字段：{', '.join(missing)}")
        entries.append((path, meta))
    for path, meta in sorted(entries, key=sort_key):
        rows.append(
            "| {when} | {title} | [{name}]({name}) | {updated} |".format(
                when=cell(field(meta, "when")),
                title=cell(field(meta, "title") or path.stem),
                name=path.name,
                updated=cell(field(meta, "updated")),
            )
        )
    return "\n".join(rows), problems


def render_index(memory_dir: Path) -> str:
    table, _ = build_table(memory_dir)
    return f"{INDEX_HEADER}{INDEX_BEGIN}\n{table}\n{INDEX_END}\n"


def replace_region(text: str, begin: str, end: str, inner: str) -> str | None:
    b = text.find(begin)
    e = text.find(end, b + 1) if b >= 0 else -1
    if b < 0 or e < 0:
        return None
    middle = f"\n{inner.rstrip()}\n"
    return text[: b + len(begin)] + middle + text[e:]


def write_index(memory_dir: Path) -> list[str]:
    """只重写标记之间的表格，标记外的说明文字是人工的，不能碰。"""
    index_path = memory_dir / INDEX_NAME
    table, problems = build_table(memory_dir)
    if index_path.exists():
        current = index_path.read_text(encoding="utf-8-sig").replace("\r\n", "\n")
        updated = replace_region(current, INDEX_BEGIN, INDEX_END, table)
        if updated is None:
            raise SystemExit(
                f"错误：memory/{INDEX_NAME} 缺少 {INDEX_BEGIN} / {INDEX_END} 标记。"
                "请补回标记，或删除该文件后重跑 `memory.py index` 重建。"
            )
        if not updated.endswith("\n"):
            updated += "\n"
        index_path.write_text(updated, encoding="utf-8", newline="\n")
    else:
        index_path.write_text(render_index(memory_dir), encoding="utf-8", newline="\n")
    return problems


def index_region(text: str) -> str | None:
    b, e = text.find(INDEX_BEGIN), text.find(INDEX_END)
    if b < 0 or e < 0 or e < b:
        return None
    return text[b + len(INDEX_BEGIN):e].strip("\n")


# ---------------------------------------------------------------- 命令


FULLWIDTH_JUNK = "：；！？，。、（）【】「」『』《》“”‘’·"


def slugify(title: str) -> str:
    """文件名要能双击打开、能在链接里出现，所以把标点统统去掉，只留字词。"""
    slug = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "", title.strip())
    slug = re.sub(f"[{FULLWIDTH_JUNK}]", "", slug)
    slug = re.sub(r"\s+", "-", slug).strip()
    slug = re.sub(r"-{2,}", "-", slug).strip("-.")[:40].rstrip("-.")
    return slug or f"mem-{dt.date.today():%Y%m%d}"


def cmd_new(args: argparse.Namespace) -> int:
    root = find_root(args.root)
    memory_dir = root / "memory"
    memory_dir.mkdir(parents=True, exist_ok=True)

    if not args.title.strip():
        print("错误：--title 不能为空。", file=sys.stderr)
        return 2
    if not args.when.strip():
        print(
            "错误：--when 不能为空。它决定这条记忆下次会不会被读到；"
            '写具体情境，例如「当要改 CI 或排查构建失败时」。',
            file=sys.stderr,
        )
        return 2

    slug = (args.slug or slugify(args.title)).strip()
    target = memory_dir / f"{slug}.md"
    if target.exists() and not args.force:
        print(f"已存在：memory/{target.name}（要覆盖请加 --force，改写请用 touch）", file=sys.stderr)
        return 1

    body = (args.body or ENTRY_BODY).strip("\n") + "\n"
    lines = [
        "---",
        f"title: {args.title.strip()}",
        f"when: {args.when.strip()}",
        f"tags: [{', '.join(t.strip() for t in (args.tags or '').split(',') if t.strip())}]",
        f"updated: {dt.date.today():%Y-%m-%d}",
        "source: （出处：日期 / 消息 / 文件 / 命令）",
        "---",
        "",
        body,
    ]
    target.write_text("\n".join(lines), encoding="utf-8", newline="\n")
    problems = write_index(memory_dir)

    print(f"已创建：memory/{target.name}")
    for problem in problems:
        print(f"  注意：{problem}", file=sys.stderr)
    print("下一步：把「结论 / 为什么 / 怎么用」写实，索引已更新。")
    return 0


def cmd_index(args: argparse.Namespace) -> int:
    root = find_root(args.root)
    memory_dir = root / "memory"
    if not memory_dir.is_dir():
        print(f"错误：{memory_dir} 不存在。", file=sys.stderr)
        return 2

    expected = render_index(memory_dir)
    index_path = memory_dir / INDEX_NAME
    if args.check:
        if not index_path.exists():
            print(f"索引不存在：memory/{INDEX_NAME}")
            return 1
        current = index_path.read_text(encoding="utf-8-sig")
        if index_region(current) is None:
            print("索引缺少 memory-index:begin/end 标记，无法比对。")
            return 1
        if index_region(current) == index_region(expected):
            print("索引是最新的。")
            return 0
        print("索引已过期：条目与索引不一致，运行 `memory.py index` 重建。")
        return 1

    problems = write_index(memory_dir)
    count = len(entry_files(memory_dir))
    print(f"索引已重建：{count} 条记忆 → memory/{INDEX_NAME}")
    for problem in problems:
        print(f"  注意：{problem}", file=sys.stderr)
    return 0


def cmd_touch(args: argparse.Namespace) -> int:
    root = find_root(args.root)
    memory_dir = root / "memory"
    target = memory_dir / f"{args.slug.removesuffix('.md')}.md"
    if not target.exists():
        print(f"错误：找不到 memory/{target.name}", file=sys.stderr)
        return 1
    text = target.read_text(encoding="utf-8-sig")
    stamp = f"{dt.date.today():%Y-%m-%d}"
    if re.search(r"(?m)^updated\s*:.*$", text):
        text = re.sub(r"(?m)^updated\s*:.*$", f"updated: {stamp}", text, count=1)
    else:
        text = text.replace("---\n", f"---\nupdated: {stamp}\n", 1)
    target.write_text(text, encoding="utf-8", newline="\n")
    write_index(memory_dir)
    print(f"已更新 memory/{target.name} 的 updated → {stamp}，索引已重建。")
    return 0


def cmd_find(args: argparse.Namespace) -> int:
    root = find_root(args.root)
    memory_dir = root / "memory"
    terms = [t.lower() for t in args.query if t.strip()]
    if not terms:
        print("错误：请给出关键词。", file=sys.stderr)
        return 2

    hits = []
    for path in entry_files(memory_dir):
        meta, body = parse_entry(path)
        haystack = "\n".join([field(meta, "title"), field(meta, "when"), field(meta, "tags"), body]).lower()
        score = sum(haystack.count(term) for term in terms)
        if score and all(term in haystack for term in terms):
            hits.append((score, path, meta, body))

    if not hits:
        print(f"没有命中：{' '.join(args.query)}（可以新建一条，或换关键词）")
        return 0

    hits.sort(key=lambda item: (-item[0], item[1].name))
    for _score, path, meta, body in hits[: args.limit]:
        print(f"memory/{path.name}")
        print(f"  何时读：{field(meta, 'when') or '（缺）'}")
        print(f"  主题：{field(meta, 'title') or '（缺）'}")
        line = next(
            (raw.strip() for raw in body.splitlines() if any(t in raw.lower() for t in terms)),
            "",
        )
        if not line:
            line = next(
                (raw.strip() for raw in body.splitlines()
                 if raw.strip() and not raw.lstrip().startswith("#")),
                "",
            )
        if line:
            print(f"  摘要：{line[:120]}")
        print()
    print(f"共 {len(hits)} 条命中，显示前 {min(len(hits), args.limit)} 条。展开读文件本身即可。")
    return 0


def cmd_list(args: argparse.Namespace) -> int:
    root = find_root(args.root)
    memory_dir = root / "memory"
    table, problems = build_table(memory_dir)
    print(table)
    for problem in problems:
        print(f"\n注意：{problem}", file=sys.stderr)
    return 0


def main(argv: list[str]) -> int:
    _reconfigure_stdout()
    parser = argparse.ArgumentParser(description="按需加载记忆库的维护工具")
    parser.add_argument("--root", help="工作区根目录（默认由脚本位置推断）")
    sub = parser.add_subparsers(dest="command", required=True)

    p_new = sub.add_parser("new", help="新建一条记忆并重建索引")
    p_new.add_argument("--title", required=True)
    p_new.add_argument("--when", required=True, help="具体触发情境，例如「当要改 CI 时」")
    p_new.add_argument("--tags", default="", help="逗号分隔")
    p_new.add_argument("--slug", default="", help="文件名（默认由 title 生成）")
    p_new.add_argument("--body", default="", help="正文（默认三段骨架）")
    p_new.add_argument("--force", action="store_true")
    p_new.set_defaults(func=cmd_new)

    p_index = sub.add_parser("index", help="重建索引")
    p_index.add_argument("--check", action="store_true", help="只检查是否最新")
    p_index.set_defaults(func=cmd_index)

    p_touch = sub.add_parser("touch", help="把 updated 推到今天")
    p_touch.add_argument("slug")
    p_touch.set_defaults(func=cmd_touch)

    p_find = sub.add_parser("find", help="按关键词检索记忆")
    p_find.add_argument("query", nargs="+")
    p_find.add_argument("--limit", type=int, default=5)
    p_find.set_defaults(func=cmd_find)

    p_list = sub.add_parser("list", help="以表格列出索引")
    p_list.set_defaults(func=cmd_list)

    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
