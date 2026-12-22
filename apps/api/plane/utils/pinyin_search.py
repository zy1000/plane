"""人员中文拼音搜索辅助（全拼、首字母、混合前缀、多音字与中文反查拼音名）。"""

from functools import lru_cache
from itertools import product
import re
from typing import Any, Iterable, Sequence

try:
    from pypinyin import Style, pinyin as _pypinyin

    _HAS_PYPINYIN = True
except ImportError:
    _pypinyin = None
    Style = None
    _HAS_PYPINYIN = False

_HAS_HAN = re.compile(r"[\u3400-\u9fff]")
_HAS_LATIN = re.compile(r"[a-z]")
_SEP_RE = re.compile(r"[\s._-]+")


def parse_search_terms(search: str | None) -> list[str]:
    """按空白拆分搜索词，转小写并保序去重。"""
    raw = (search or "").strip().lower()
    if not raw:
        return []
    return list(dict.fromkeys(raw.split()))


@lru_cache(maxsize=8192)
def _single_char_pinyins(ch: str) -> tuple[str, ...]:
    if not _HAS_PYPINYIN or not _HAS_HAN.match(ch):
        return (ch.lower(),)
    raw_list = _pypinyin(ch, style=Style.NORMAL, heteronym=True, v_to_u=False)
    readings = raw_list[0] if raw_list else [ch]
    seen: list[str] = []
    for item in readings:
        item = item.lower()
        if item and item not in seen:
            seen.append(item)
        if "v" in item:
            u_item = item.replace("v", "u")
            if u_item not in seen:
                seen.append(u_item)
    return tuple(seen) or (ch.lower(),)


def _match_pinyin_continuous(text: str, term: str) -> bool:
    """在含中文文本中做连续汉字的拼音前缀匹配（与前端 pinyin-pro continuous + start 语义一致）。"""
    if not _HAS_PYPINYIN or not text or not term:
        return False
    if not _HAS_HAN.search(text) or not _HAS_LATIN.search(term):
        return False

    tokens = [_single_char_pinyins(ch) for ch in text]
    n_tokens = len(tokens)
    n_term = len(term)

    for start in range(n_tokens):
        # 仅当首字能匹配 term 首字符时进入搜索
        if not any(cand and cand[0] == term[0] for cand in tokens[start]):
            continue
        stack = [(start, 0)]
        visited = set()
        while stack:
            idx, pos = stack.pop()
            if pos == n_term:
                return True
            if idx >= n_tokens:
                continue
            state = (idx, pos)
            if state in visited:
                continue
            visited.add(state)

            rem = term[pos:]
            for cand in tokens[idx]:
                if not cand or cand[0] != rem[0]:
                    continue
                if cand.startswith(rem):
                    return True
                max_prefix = min(len(cand), len(rem))
                # 逐长度尝试匹配当前字的前缀（兼容全拼、首字母及部分前缀如 zhangs / zhsa）
                prefix_len = 1
                while prefix_len <= max_prefix and cand[prefix_len - 1] == rem[prefix_len - 1]:
                    stack.append((idx + 1, pos + prefix_len))
                    prefix_len += 1
    return False


@lru_cache(maxsize=512)
def _chinese_term_pinyins(term: str) -> tuple[str, ...]:
    if not _HAS_PYPINYIN or not term:
        return ()
    per_char = [_single_char_pinyins(ch)[:3] for ch in term]
    results: list[str] = []
    for combo in product(*per_char):
        joined = "".join(combo)
        if joined not in results:
            results.append(joined)
        if len(results) >= 16:
            break
    return tuple(results)


def _match_chinese_to_latin(text: str, term: str) -> bool:
    """中文搜索词反查纯拉丁字符文本（如搜「张三」命中 zhangsan / Zhang San）。"""
    if not _HAS_PYPINYIN or not _HAS_HAN.search(term) or _HAS_HAN.search(text):
        return False
    lower = text.lower()
    if not _HAS_LATIN.search(lower):
        return False
    compact = _SEP_RE.sub("", lower)
    is_single = len(term) == 1
    words = [w for w in _SEP_RE.split(lower) if w] if is_single else []
    for py in _chinese_term_pinyins(term):
        if not py:
            continue
        if is_single:
            if compact.startswith(py) or any(word.startswith(py) for word in words):
                return True
        elif py in compact:
            return True
    return False


def matches_pinyin_term(text: str | None, term: str) -> bool:
    """单文本与单关键词（小写）匹配：子串 -> 拼音搜中文 -> 中文搜拼音。"""
    if not text or not term:
        return False
    if term in text.lower():
        return True
    if _match_pinyin_continuous(text, term):
        return True
    if _match_chinese_to_latin(text, term):
        return True
    return False


def match_user_ids_by_pinyin(
    candidates: Iterable[tuple[Any, str | None]],
    terms: Sequence[str],
) -> list[Any]:
    """在候选 (user_id, display_name) 列表中找出经拼音/中文反查命中的 user_id（用于补充 SQL icontains）。"""
    if not _HAS_PYPINYIN or not terms:
        return []
    relevant_terms = [t for t in terms if t and (_HAS_LATIN.search(t) or _HAS_HAN.search(t))]
    if not relevant_terms:
        return []
    matched_ids: list[Any] = []
    for user_id, display_name in candidates:
        if not display_name:
            continue
        if any(
            _match_pinyin_continuous(display_name, term) or _match_chinese_to_latin(display_name, term)
            for term in relevant_terms
        ):
            matched_ids.append(user_id)
    return matched_ids
