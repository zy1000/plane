/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { match as pinyinMatch, pinyin } from "pinyin-pro";
import type { ICustomSearchSelectOption } from "@plane/types";

const HAS_HAN_REGEX = /[\u3400-\u9fff]/;
const HAS_LATIN_REGEX = /[a-z]/;
const WORD_SPLIT_REGEX = /[\s._-]+/;
const COMPACT_STRIP_REGEX = /[\s._-]+/g;

const PINYIN_MATCH_OPTIONS = { continuous: true, precision: "start" as const, v: true };
const PINYIN_MATCH_U_OPTIONS = { continuous: true, precision: "start" as const, v: "u" };

const chineseTermPinyinCache = new Map<string, string[]>();

/** 将中文搜索词转为不带声调的全拼变体（如「吕布」-> ["lvbu", "lubu"]），用于中文反查纯拼音名字 */
const getChineseTermPinyins = (term: string): string[] => {
  const cached = chineseTermPinyinCache.get(term);
  if (cached) return cached;

  const variants = new Set<string>();
  const surnamePy = pinyin(term, { toneType: "none", mode: "surname", v: true, separator: "" }).toLowerCase();
  const normalPy = pinyin(term, { toneType: "none", v: true, separator: "" }).toLowerCase();
  if (surnamePy) variants.add(surnamePy);
  if (normalPy) variants.add(normalPy);
  for (const py of [...variants]) {
    if (py.includes("v")) variants.add(py.replace(/v/g, "u"));
  }

  const result = [...variants];
  if (chineseTermPinyinCache.size > 256) chineseTermPinyinCache.clear();
  chineseTermPinyinCache.set(term, result);
  return result;
};

/** 对含汉字的文本做拼音连续前缀匹配（全拼、首字母、混合前缀、多音字，并兼容 v/u） */
export const matchPinyinIndices = (text: string, term: string): number[] | null => {
  if (!text || !term || !HAS_HAN_REGEX.test(text) || !HAS_LATIN_REGEX.test(term)) return null;
  const matched = pinyinMatch(text, term, PINYIN_MATCH_OPTIONS);
  if (matched && matched.length > 0) return matched;
  if (term.includes("u")) {
    const uMatched = pinyinMatch(text, term, PINYIN_MATCH_U_OPTIONS);
    if (uMatched && uMatched.length > 0) return uMatched;
  }
  return null;
};

/** 中文搜索词匹配纯拉丁字符文本（如搜「张三」命中库里的 zhangsan / Zhang San；邮箱仅匹配 @ 前本地部分） */
const findChineseToLatinRange = (text: string, term: string): [number, number] | null => {
  if (!HAS_HAN_REGEX.test(term) || HAS_HAN_REGEX.test(text)) return null;
  const atIdx = text.indexOf("@");
  const target = atIdx >= 0 ? text.slice(0, atIdx) : text;
  const lower = target.toLowerCase();
  if (!HAS_LATIN_REGEX.test(lower)) return null;

  const isSingleChar = term.length === 1;
  const compact = lower.replace(COMPACT_STRIP_REGEX, "");
  const words = isSingleChar ? lower.split(WORD_SPLIT_REGEX).filter(Boolean) : [];

  for (const py of getChineseTermPinyins(term)) {
    if (!py) continue;
    if (isSingleChar) {
      if (compact.startsWith(py)) {
        const directIdx = lower.indexOf(py);
        return directIdx >= 0 ? [directIdx, directIdx + py.length] : [0, target.length];
      }
      const wordHit = words.find((word) => word.startsWith(py));
      if (wordHit) {
        const directIdx = lower.indexOf(wordHit);
        return directIdx >= 0 ? [directIdx, directIdx + py.length] : [0, target.length];
      }
    } else if (compact.includes(py)) {
      const directIdx = lower.indexOf(py);
      return directIdx >= 0 ? [directIdx, directIdx + py.length] : [0, target.length];
    }
  }
  return null;
};

/** 单个字段文本是否命中单个已归一化（小写）搜索词：子串 → 拼音搜中文 → 中文搜拼音 */
const matchesSingleFieldTerm = (field: string, term: string): boolean => {
  const lower = field.toLowerCase();
  if (lower.includes(term)) return true;
  if (matchPinyinIndices(field, term)) return true;
  if (findChineseToLatinRange(field, term)) return true;
  return false;
};

/**
 * 按空白字符（半角空格、全角空格、制表符等）拆分成员搜索词，去重并保留输入顺序。
 * 例如："张三  李四　王五" -> ["张三", "李四", "王五"]
 */
export const parseMemberSearchTerms = (query: string): string[] => {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return [];
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const part of trimmed.split(/\s+/)) {
    if (part && !seen.has(part)) {
      seen.add(part);
      terms.push(part);
    }
  }
  return terms;
};

type TSearchableFields = string | null | undefined | readonly (string | null | undefined)[];

const collectRawFields = (fields: TSearchableFields): string[] => {
  if (!fields) return [];
  if (typeof fields === "string") return [fields];
  const result: string[] = [];
  for (const field of fields) {
    if (field) result.push(field);
  }
  return result;
};

/** 任一字段命中任一搜索词即返回 true；无搜索词时返回 true */
export const matchesAnySearchTerm = (fields: TSearchableFields, terms: readonly string[]): boolean => {
  if (terms.length === 0) return true;
  const rawFields = collectRawFields(fields);
  if (rawFields.length === 0) return false;
  return terms.some((term) => rawFields.some((field) => matchesSingleFieldTerm(field, term)));
};

/** 返回首个命中关键词在 terms 中的下标，未命中返回 -1 */
export const findFirstMatchedTermIndex = (fields: TSearchableFields, terms: readonly string[]): number => {
  if (terms.length === 0) return 0;
  const rawFields = collectRawFields(fields);
  if (rawFields.length === 0) return -1;
  return terms.findIndex((term) => rawFields.some((field) => matchesSingleFieldTerm(field, term)));
};

/** 成员多关键词匹配：按空格拆分，支持子串与拼音双向匹配，满足任一关键词即命中 */
export const matchesMemberSearch = (fields: TSearchableFields, query: string): boolean => {
  const terms = parseMemberSearchTerms(query);
  return matchesAnySearchTerm(fields, terms);
};

type TFilterOptionsConfig = {
  /** 保持原列表顺序（用于带 group 标题的分组列表，避免拆分同组选项） */
  preserveOrder?: boolean;
  /**
   * 多词时优先检查完整短语是否命中任一选项；若有命中则只返回完整短语匹配项，否则按空格拆分 OR 匹配。
   * 适用于通用筛选下拉：搜 "In Progress" 保持精确，搜 "张三 李四" 或 "zs ls" 自动返回两者。
   */
  wholePhraseFirst?: boolean;
};

/** 通用选项数组的多关键词过滤（供 CustomSearchSelect / MultiSelectFilterChip 等使用） */
export const filterOptionsWithMultiTerm = <T,>(
  options: T[],
  query: string,
  getText: (option: T) => string,
  config?: TFilterOptionsConfig
): T[] => {
  const terms = parseMemberSearchTerms(query);
  if (terms.length === 0) return options;

  const { preserveOrder = false, wholePhraseFirst = false } = config ?? {};

  if (terms.length === 1) {
    const term = terms[0];
    return options.filter((option) => matchesSingleFieldTerm(getText(option), term));
  }

  if (wholePhraseFirst) {
    const normalizedPhrase = query.trim().toLowerCase().replace(/\s+/g, " ");
    const phraseMatches = options.filter((option) =>
      getText(option).toLowerCase().replace(/\s+/g, " ").includes(normalizedPhrase)
    );
    if (phraseMatches.length > 0) return phraseMatches;
  }

  if (preserveOrder) {
    return options.filter((option) => matchesAnySearchTerm(getText(option), terms));
  }

  const compactQuery = terms.join("");
  const matched: { option: T; firstMatchIndex: number; fullPinyinMatch: boolean }[] = [];
  for (const option of options) {
    const text = getText(option);
    const firstMatchIndex = findFirstMatchedTermIndex(text, terms);
    if (firstMatchIndex === -1) continue;
    // 兼顾用户把单人拼音拆成空格输入（如 "zhang san"），把整名命中的排到最前
    const fullPinyinMatch = !!matchPinyinIndices(text, compactQuery);
    matched.push({ option, firstMatchIndex, fullPinyinMatch });
  }
  matched.sort((a, b) => {
    if (a.fullPinyinMatch !== b.fullPinyinMatch) return a.fullPinyinMatch ? -1 : 1;
    return a.firstMatchIndex - b.firstMatchIndex;
  });
  return matched.map((item) => item.option);
};

/** 供 CustomSearchSelect 复用的多关键词过滤回调（稳定引用，避免虚拟列表重复计算） */
export const filterCustomSearchSelectOptions = (
  options: ICustomSearchSelectOption[],
  query: string
): ICustomSearchSelectOption[] =>
  filterOptionsWithMultiTerm(options, query, (option) => option.query, { wholePhraseFirst: true });

/** 找出文本中命中所有关键词的不重叠区间（支持原文本子串与拼音命中中文高亮） */
export const findHighlightRanges = (text: string, terms: readonly string[]): [number, number][] => {
  if (!text || terms.length === 0) return [];
  const lower = text.toLowerCase();
  const raw: [number, number][] = [];

  for (const term of terms) {
    if (!term) continue;
    let matchedDirect = false;
    let from = 0;
    while (from < lower.length) {
      const idx = lower.indexOf(term, from);
      if (idx === -1) break;
      matchedDirect = true;
      raw.push([idx, idx + term.length]);
      from = idx + term.length;
    }
    if (matchedDirect) continue;

    const pyIndices = matchPinyinIndices(text, term);
    if (pyIndices) {
      for (const idx of pyIndices) raw.push([idx, idx + 1]);
      continue;
    }

    const latinRange = findChineseToLatinRange(text, term);
    if (latinRange) raw.push(latinRange);
  }

  if (raw.length === 0) return [];
  raw.sort((a, b) => a[0] - b[0] || b[1] - a[1]);

  const merged: [number, number][] = [raw[0]];
  for (let i = 1; i < raw.length; i++) {
    const [start, end] = raw[i];
    const last = merged[merged.length - 1];
    if (start <= last[1]) {
      if (end > last[1]) last[1] = end;
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
};
