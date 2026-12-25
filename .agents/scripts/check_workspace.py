#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""check_workspace.py — 工作区结构自检。

检查的是"会不会在下次会话里坑人"的那几件事，不是格式洁癖：
  - 结构缺失（AGENTS.md / memory / 索引 / 脚本）
  - 索引与条目不一致（比没有索引更糟：它让人以为某条记忆不存在）
  - 条目缺 frontmatter 字段（缺 when 的条目永远不会被读到）
  - 疑似密钥写进规则或记忆
  - 常驻规则膨胀（AGENTS.md 越长，关键约束越容易被稀释）

用法：python .agents/scripts/check_workspace.py [--root DIR] [--strict]
退出码：0 无错误；1 有错误；加 --strict 时警告也算失败。
"""

from __future__ import annotations

import argparse
import datetime as dt
import re
import sys
from pathlib import Path

BEGIN = "<!-- workspace-init:begin -->"
END = "<!-- workspace-init:end -->"
REQUIRED = ("title", "when", "updated")
AGENTS_LINE_LIMIT = 400
ENTRY_LINE_LIMIT = 300
INDEX_ROW_LIMIT = 150

SECRET_RE = re.compile(
    r"(?i)(token|secret|password|passwd|pwd|api[_-]?key|access[_-]?key|"
    r"private[_-]?key|appsecret|app_secret|密码|口令|密钥|私钥|令牌)"
    r"\s*[:：=]\s*([^\s,;)\]]+)"
)
PLACEHOLDER_HINTS = ("<", "${", "***", "...", "xxx", "redacted", "略", "见", "待补")
CJK_RE = re.compile(r"[\u4e00-\u9fff\u3400-\u4dbf]")


class Report:
    def __init__(self) -> None:
        self.errors: list[str] = []
        self.warnings: list[str] = []
        self.passes: list[str] = []

    def ok(self, message: str) -> None:
        self.passes.append(message)

    def warn(self, message: str) -> None:
        self.warnings.append(message)

    def error(self, message: str) -> None:
        self.errors.append(message)

    def render(self) -> None:
        for message in self.passes:
            print(f"[通过] {message}")
        for message in self.warnings:
            print(f"[警告] {message}")
        for message in self.errors:
            print(f"[错误] {message}")
        print(
            f"\n结果：{len(self.passes)} 通过 / {len(self.warnings)} 警告 / {len(self.errors)} 错误"
        )


def _reconfigure_stdout() -> None:
    """管道里跑的时候用 utf-8，避免调用方按 utf-8 解码时炸掉。"""
    try:
        if not sys.stdout.isatty():
            sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        if not sys.stderr.isatty():
            sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass


def looks_like_placeholder(value: str) -> bool:
    lowered = value.lower()
    if len(value) < 6 or CJK_RE.search(value):
        return True
    return any(hint in lowered for hint in PLACEHOLDER_HINTS)


def scan_secrets(path: Path, report: Report, label: str) -> None:
    hits = []
    for number, line in enumerate(path.read_text(encoding="utf-8-sig").splitlines(), 1):
        for match in SECRET_RE.finditer(line):
            if not looks_like_placeholder(match.group(2)):
                hits.append((number, match.group(1)))
    for number, field in hits:
        report.error(f"{label}:{number} 疑似写入 {field} 明文，请改成凭证位置说明")


def main(argv: list[str]) -> int:
    _reconfigure_stdout()
    parser = argparse.ArgumentParser(description="工作区结构自检")
    parser.add_argument("--root", default=None)
    parser.add_argument("--strict", action="store_true", help="警告也算失败")
    args = parser.parse_args(argv)

    here = Path(__file__).resolve()
    root = Path(args.root).expanduser().resolve() if args.root else here.parent.parent.parent
    if not root.is_dir():
        print(f"错误：{root} 不是目录。", file=sys.stderr)
        return 2

    sys.path.insert(0, str(here.parent))
    try:
        import memory as mem
    except ImportError as exc:  # 脚本被单独拷走时会走到这里
        print(f"错误：无法导入 memory.py（{exc}）。请确认 .agents/scripts/ 完整。", file=sys.stderr)
        return 2

    report = Report()
    memory_dir = root / "memory"
    agents_path = root / "AGENTS.md"
    index_path = memory_dir / "index.md"

    # 1. 结构
    for relative in ("AGENTS.md", "memory", "memory/index.md",
                     ".agents/scripts/memory.py", ".agents/scripts/check_workspace.py"):
        if (root / relative).exists():
            report.ok(f"存在 {relative}")
        else:
            report.error(f"缺少 {relative}（运行 init_workspace.py 补齐）")

    # 2. 受管区块
    if agents_path.exists():
        text = agents_path.read_text(encoding="utf-8-sig").replace("\r\n", "\n")
        begins, ends = text.count(BEGIN), text.count(END)
        if begins == 1 and ends == 1 and text.index(BEGIN) < text.index(END):
            report.ok("AGENTS.md 受管区块标记完整（1 组）")
            block = text[text.index(BEGIN) + len(BEGIN): text.rindex(END)].strip("\n")
            template = root / ".agents" / "templates" / "agents-block.md"
            if template.exists():
                expected = template.read_text(encoding="utf-8-sig")
                begin, end = expected.find(BEGIN), expected.rfind(END)
                if begin >= 0 and end > begin:
                    expected = expected[begin + len(BEGIN):end]
                if block.strip() == expected.strip():
                    report.ok("受管区块与模板一致")
                else:
                    report.warn(
                        "受管区块与 .agents/templates/agents-block.md 不一致"
                        "（手改过？重跑 init_workspace.py 会被覆盖）"
                    )
        else:
            report.error(
                f"AGENTS.md 受管标记异常（begin {begins} 个 / end {ends} 个），"
                "重跑 init_workspace.py 会追加新区块"
            )
        lines = len(text.splitlines())
        if lines > AGENTS_LINE_LIMIT:
            report.warn(
                f"AGENTS.md {lines} 行，超过 {AGENTS_LINE_LIMIT} 行；"
                "把细节移到 memory/ 并在这里留指针"
            )
        else:
            report.ok(f"AGENTS.md 体量正常（{lines} 行）")
        scan_secrets(agents_path, report, "AGENTS.md")

    # 3. 条目字段
    entries = mem.entry_files(memory_dir) if memory_dir.is_dir() else []
    broken = 0
    for path in entries:
        label = f"memory/{path.name}"
        meta, _body = mem.parse_entry(path)
        if not meta:
            report.error(f"{label} 缺少 frontmatter（title / when / updated 三段线之间）")
            broken += 1
            continue
        missing = [key for key in REQUIRED if not mem.field(meta, key)]
        if missing:
            report.error(f"{label} 缺少字段：{', '.join(missing)}")
            broken += 1
        updated = mem.field(meta, "updated")
        if updated:
            try:
                dt.date.fromisoformat(updated)
            except ValueError:
                report.warn(f"{label} 的 updated 不是 YYYY-MM-DD：{updated}")
        if len(path.read_text(encoding="utf-8-sig").splitlines()) > ENTRY_LINE_LIMIT:
            report.warn(
                f"{label} 超过 {ENTRY_LINE_LIMIT} 行：按主题拆成多个 memory/*.md（各写 when），"
                "再跑 memory.py index；不是删内容"
            )
        scan_secrets(path, report, label)
    if entries and broken == 0:
        report.ok(f"{len(entries)} 条记忆字段齐全")

    # 4. 索引一致性（这是重点）
    if index_path.exists():
        current = index_path.read_text(encoding="utf-8-sig")
        if mem.index_region(current) is None:
            report.error("memory/index.md 缺少 memory-index 标记，索引等于不可用")
        else:
            expected = mem.render_index(memory_dir)
            if mem.index_region(current) == mem.index_region(expected):
                report.ok(f"索引与 {len(entries)} 条记忆一致")
            else:
                report.error("索引已过期：条目与索引不一致，运行 memory.py index 重建")
            rows = max(0, len(mem.index_region(current).splitlines()) - 2)
            if rows > INDEX_ROW_LIMIT:
                report.warn(f"索引 {rows} 行，超过 {INDEX_ROW_LIMIT} 行，考虑按主题分组")

    # 5. 清单
    manifest = root / ".agents" / "workspace-init.json"
    if manifest.exists():
        report.ok("存在 .agents/workspace-init.json（记录受管文件）")
    else:
        report.warn("缺少 .agents/workspace-init.json（重跑 init_workspace.py 会补）")

    print(f"工作区自检 — {root}\n")
    report.render()
    failed = bool(report.errors) or (args.strict and bool(report.warnings))
    if report.errors:
        print("先修错误：错误会让下次会话读到错误的事实。")
    elif report.warnings:
        print("警告不阻塞，但值得看一眼。")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
