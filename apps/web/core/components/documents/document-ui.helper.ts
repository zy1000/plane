const AVATAR_PALETTE = [
  "#3370FF",
  "#00B42A",
  "#FF7D00",
  "#7F3BF5",
  "#0EA5E9",
  "#14B8A6",
  "#E11D48",
];

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** 根据用户 ID 或姓名稳定映射飞书风协调头像色 */
export function getDocAvatarColor(seed?: string | null): string {
  const str = seed || "member";
  let hash = 0;
  for (let i = 0; i < str.length; i += 1) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  }
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
}

/** 提取头像单字简称 */
export function getDocAvatarChar(name?: string | null): string {
  const trimmed = (name || "").trim();
  if (!trimmed) return "成";
  return trimmed.slice(0, 1).toUpperCase();
}

/** 统一中文友好时间：今天 HH:mm / 昨天 HH:mm / MM月DD日 HH:mm / YYYY-MM-DD */
export function formatDocRelativeTime(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfDate = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDiff = Math.round((startOfToday - startOfDate) / 86400000);
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

  if (dayDiff === 0) return `今天 ${hm}`;
  if (dayDiff === 1) return `昨天 ${hm}`;
  if (d.getFullYear() === now.getFullYear()) {
    return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
  }
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** 中文完整时间：2026年12月14日 14:38 */
export function formatDocDateTimeFull(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** 中文短日期时间：2026-12-14 14:38 */
export function formatDocDateTimeCompact(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** 短日期：2026-12-14（纯日期字符串原样返回，避免 UTC 解析产生时区偏移） */
export function formatDocDateShort(iso?: string | null): string {
  if (!iso) return "—";
  const trimmed = iso.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return "—";
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export type TFileExtBadgeMeta = {
  label: string;
  className: string;
};

/** 按扩展名返回飞书风格配色徽标（亮暗双主题适配） */
export function getFileExtBadgeMeta(filename?: string | null): TFileExtBadgeMeta {
  const raw = (filename || "").split(".").pop()?.toLowerCase() ?? "";
  if (raw === "pdf") {
    return {
      label: "PDF",
      className: "bg-[#FEECEC] text-[#F54A45] dark:bg-[#F54A45]/20 dark:text-[#FF8884]",
    };
  }
  if (["doc", "docx", "rtf"].includes(raw)) {
    return {
      label: raw.toUpperCase().slice(0, 4),
      className: "bg-[#EBF2FF] text-[#3370FF] dark:bg-[#3370FF]/20 dark:text-[#85ADFF]",
    };
  }
  if (["xls", "xlsx", "csv"].includes(raw)) {
    return {
      label: raw.toUpperCase().slice(0, 4),
      className: "bg-[#E8FFEA] text-[#00B42A] dark:bg-[#00B42A]/20 dark:text-[#7BE188]",
    };
  }
  if (["ppt", "pptx"].includes(raw)) {
    return {
      label: raw.toUpperCase().slice(0, 4),
      className: "bg-[#FFF2E8] text-[#FA541C] dark:bg-[#FA541C]/20 dark:text-[#FF9C6E]",
    };
  }
  if (raw === "xmind") {
    return {
      label: "XMIND",
      className: "bg-[#FFF7E8] text-[#FF7D00] dark:bg-[#FF7D00]/20 dark:text-[#FFB65C]",
    };
  }
  if (["png", "jpg", "jpeg", "gif", "webp", "svg"].includes(raw)) {
    return {
      label: raw.toUpperCase().slice(0, 4),
      className: "bg-[#F4EEFF] text-[#7F3BF5] dark:bg-[#7F3BF5]/20 dark:text-[#C59EFF]",
    };
  }
  return {
    label: (raw || "FILE").toUpperCase().slice(0, 5),
    className: "bg-layer-1 text-secondary",
  };
}
