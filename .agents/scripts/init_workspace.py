#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""init_workspace.py — 幂等部署 / 更新工作区基本结构。

它只做四件事：
  1. 建目录：memory/、.agents/scripts/、.agents/templates/
  2. 铺脚本与模板（受管文件，重跑会覆盖）
  3. 在 AGENTS.md 里维护受管区块（标记之间整体替换，标记外一个字不碰）
  4. 首次创建「项目规则」区与 memory/index.md

为什么用受管区块而不是"整个文件生成"：AGENTS.md 是人工会长期编辑的文件，
整文件生成等于每次重跑都丢掉人工沉淀。用标记圈出机器负责的部分，两边各管各的。

用法：
    python .agents/scripts/init_workspace.py [--root DIR] [--dry-run]
"""

from __future__ import annotations

import argparse
import json
import shutil
import sys
from pathlib import Path

VERSION = "1.0.0"
BEGIN = "<!-- workspace-init:begin -->"
END = "<!-- workspace-init:end -->"
PROJECT_HEADING = "## 项目规则（人工维护）"
MARKER = "<!-- memory-index:begin -->"
SCRIPT_NAMES = ("init_workspace.py", "memory.py", "check_workspace.py")
TEMPLATE_NAMES = ("agents-block.md", "project-rules.md")
MANIFEST = ".agents/workspace-init.json"


def _reconfigure_stdout() -> None:
    """管道里跑的时候用 utf-8，避免调用方按 utf-8 解码时炸掉。"""
    try:
        if not sys.stdout.isatty():
            sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        if not sys.stderr.isatty():
            sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass


def read_text(path: Path) -> str:
    return path.read_text(encoding="utf-8-sig").replace("\r\n", "\n")


def write_text(path: Path, text: str, crlf: bool = False) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8", newline="\r\n" if crlf else "\n")


def locate_asset(root: Path, name: str, override: str | None) -> Path:
    """资产查找顺序：显式指定 → 技能目录 assets/ → 工作区 .agents/templates/。"""
    if override:
        path = Path(override)
        if not path.is_absolute():
            path = (root / path).resolve()
        if not path.exists():
            raise SystemExit(f"错误：找不到 --block 指定的模板：{path}")
        return path
    candidates = [Path(__file__).resolve().parent.parent / "assets" / name,
                  root / ".agents" / "templates" / name]
    for candidate in candidates:
        if candidate.exists():
            return candidate
    raise SystemExit(
        f"错误：找不到模板 {name}。请从技能目录运行，或把模板放到 .agents/templates/{name}。"
    )


def ensure_dirs(root: Path, log: list[str], dry: bool) -> None:
    for relative in ("memory", ".agents/scripts", ".agents/templates"):
        path = root / relative
        if path.is_dir():
            continue
        log.append(f"[新建] {relative}/")
        if not dry:
            path.mkdir(parents=True, exist_ok=True)


def sync_file(source: Path, target: Path, label: str, log: list[str], dry: bool) -> None:
    content = source.read_bytes()
    if target.exists():
        if target.read_bytes() == content:
            log.append(f"[保留] {label}（已是最新）")
            return
        log.append(f"[更新] {label}")
    else:
        log.append(f"[新建] {label}")
    if not dry:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)


def deploy_scripts(root: Path, log: list[str], dry: bool) -> None:
    here = Path(__file__).resolve().parent
    for name in SCRIPT_NAMES:
        source = (here / name).resolve()
        target = (root / ".agents" / "scripts" / name).resolve()
        if source == target:
            log.append(f"[保留] .agents/scripts/{name}（就地运行）")
            continue
        if not source.exists():
            log.append(f"[跳过] .agents/scripts/{name}（源文件缺失）")
            continue
        sync_file(source, target, f".agents/scripts/{name}", log, dry)


def deploy_templates(root: Path, log: list[str], dry: bool, block_override: str | None) -> None:
    for name in TEMPLATE_NAMES:
        override = block_override if name == "agents-block.md" else None
        source = locate_asset(root, name, override)
        target = root / ".agents" / "templates" / name
        if source.resolve() == target.resolve():
            log.append(f"[保留] .agents/templates/{name}（就地运行）")
            continue
        sync_file(source, target, f".agents/templates/{name}", log, dry)


def strip_markers(text: str) -> str:
    """只取标记之间的正文。模板文件本身带标记，写入时必须剥掉，否则会套娃。"""
    begin = text.find(BEGIN)
    end = text.rfind(END)
    if begin >= 0 and end > begin:
        return text[begin + len(BEGIN):end].strip("\n")
    return text.strip("\n")


def insert_anchor(text: str) -> int:
    """受管区块插在哪里：H1 标题之后；没有 H1 就放最前面。

    放最前面是为了让"常驻规则"读起来是开头那一段，而不是文件末尾的附录；
    但也不能插到 H1 上面——文件标题挡在规则前面是可读性的一部分。
    """
    if text.startswith("---\n"):
        close = text.find("\n---", 4)
        if close > 0:
            return close + len("\n---")
    lines = text.splitlines(keepends=True)
    index = 0
    while index < len(lines) and not lines[index].strip():
        index += 1
    if index < len(lines) and lines[index].startswith("# "):
        return sum(len(line) for line in lines[: index + 1])
    return 0


def apply_block(existing: str, block: str) -> tuple[str, str]:
    """返回 (新文本, 动作说明)。

    区块已存在就整段替换（从第一个 begin 到最后一个 end，顺手修复历史套娃）；
    不存在就插到 H1 之后。标记之外的任何内容都不动。
    """
    inner = strip_markers(block)
    begin, end = existing.find(BEGIN), existing.rfind(END)
    if begin >= 0 and end > begin:
        tail = existing[end + len(END):]
        return f"{existing[:begin]}{BEGIN}\n{inner}\n{END}{tail}", "受管区块已替换"

    position = insert_anchor(existing)
    head, tail = existing[:position].rstrip("\n"), existing[position:].lstrip("\n")
    parts = []
    if head:
        parts.append(head)
    parts.append(f"{BEGIN}\n{inner}\n{END}")
    if tail:
        parts.append(tail)
    return "\n\n".join(parts) + "\n", "受管区块已插入"


def deploy_agents(root: Path, log: list[str], dry: bool, block_override: str | None) -> None:
    block_path = locate_asset(root, "agents-block.md", block_override)
    block = read_text(block_path).strip("\n")
    rules_path = locate_asset(root, "project-rules.md", None)
    rules = read_text(rules_path).strip("\n")

    agents_path = root / "AGENTS.md"
    created = not agents_path.exists()
    if created:
        original = f"# AGENTS.md — {root.name}（常驻规则）\n"
        crlf = False
        log.append("[新建] AGENTS.md")
    else:
        original = read_text(agents_path)
        crlf = b"\r\n" in agents_path.read_bytes()[:4096]

    text, action = apply_block(original, block)
    if PROJECT_HEADING in text:
        rules_action = "项目规则区已存在，保留"
    else:
        text = text.rstrip("\n") + "\n\n" + rules + "\n"
        rules_action = "项目规则区已创建"

    if text == original:
        log.append("[保留] AGENTS.md（无变化）")
        return
    if not created:
        log.append(f"[更新] AGENTS.md（{action}；{rules_action}）")
    if not dry:
        write_text(agents_path, text, crlf=crlf)


def ensure_index(root: Path, log: list[str], dry: bool) -> None:
    index_path = root / "memory" / "index.md"
    if index_path.exists():
        if MARKER not in read_text(index_path):
            log.append("[警告] memory/index.md 缺少索引标记，未重建（运行 memory.py index 查看）")
            return
        log.append("[更新] memory/index.md（按条目 frontmatter 重建表格）")
        if not dry:
            sys.path.insert(0, str(Path(__file__).resolve().parent))
            import memory  # noqa: WPS433 — 同目录工具模块
            memory.write_index(root / "memory")
        return
    log.append("[新建] memory/index.md")
    if not dry:
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        import memory  # noqa: WPS433
        memory.write_index(root / "memory")


def write_manifest(root: Path, log: list[str], dry: bool) -> None:
    path = root / MANIFEST
    existed = path.exists()
    data = {
        "schema": 1,
        "tool": "workspace-init",
        "version": VERSION,
        "managed": {
            "agents_block": "AGENTS.md 内 workspace-init:begin/end 之间",
            "scripts": [f".agents/scripts/{n}" for n in SCRIPT_NAMES],
            "templates": [f".agents/templates/{n}" for n in TEMPLATE_NAMES],
        },
        "protected": ["AGENTS.md 受管区块之外的内容", "memory/*.md 记忆条目"],
    }
    if not dry:
        write_text(path, json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    log.append(f"[{'更新' if existed else '新建'}] {MANIFEST}")


def main(argv: list[str]) -> int:
    _reconfigure_stdout()
    parser = argparse.ArgumentParser(description="部署 / 更新工作区基本结构（幂等）")
    parser.add_argument("--root", default=".", help="工作区根目录，默认当前目录")
    parser.add_argument("--dry-run", action="store_true", help="只打印计划，不落盘")
    parser.add_argument("--block", default=None, help="自定义受管区块模板路径")
    args = parser.parse_args(argv)

    root = Path(args.root).expanduser().resolve()
    if not root.is_dir():
        print(f"错误：{root} 不是目录。", file=sys.stderr)
        return 2

    log: list[str] = []
    ensure_dirs(root, log, args.dry_run)
    deploy_scripts(root, log, args.dry_run)
    deploy_templates(root, log, args.dry_run, args.block)
    deploy_agents(root, log, args.dry_run, args.block)
    ensure_index(root, log, args.dry_run)
    write_manifest(root, log, args.dry_run)

    print(f"工作区结构 — {root}")
    for line in log:
        print(f"  {line}")
    created = sum(1 for line in log if line.startswith("[新建]"))
    updated = sum(1 for line in log if line.startswith("[更新]"))
    print(f"\n完成：{created} 新建 / {updated} 更新" + ("（dry-run，未落盘）" if args.dry_run else ""))
    print("下一步：python .agents/scripts/check_workspace.py 自检；再和用户一起补「项目规则」区。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
