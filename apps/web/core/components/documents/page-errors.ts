/**
 * 项目笔记（Page）领域错误码 → @plane/i18n 翻译工具。
 * 后端与协同服务返回 `{ code / error_code, error / error_message }`，前端优先查
 * `project_page.errors.<code>`，未命中时回落到服务端原文或调用方默认文案。
 */

export type TTranslateFn = (key: string, params?: Record<string, unknown>) => string;

export const getPageError = (error: unknown): { message: string; code?: string } => {
  if (error && typeof error === "object") {
    const payload = error as Record<string, unknown>;
    const rawCode = payload.code ?? payload.error_code ?? payload.errorCode;
    const code = typeof rawCode === "string" && rawCode.trim() ? rawCode.trim() : undefined;
    const rawMsg = payload.error ?? payload.error_message ?? payload.detail ?? payload.message;
    const message = typeof rawMsg === "string" ? rawMsg : "";
    return { message, code };
  }
  if (error instanceof Error) return { message: error.message };
  if (typeof error === "string") return { message: error };
  return { message: "" };
};

export const translatePageErrorCode = (
  t: TTranslateFn,
  code: string | undefined,
  fallbackMessage?: string
): string => {
  if (code) {
    const key = `project_page.errors.${code}`;
    const translated = t(key);
    if (translated && translated !== key) return translated;
  }
  return fallbackMessage || "";
};

export const translatePageError = (
  t: TTranslateFn,
  error: unknown,
  fallbackMessage?: string
): string => {
  const { message, code } = getPageError(error);
  const translated = translatePageErrorCode(t, code);
  if (translated) return translated;
  return message || fallbackMessage || "";
};
