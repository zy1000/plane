type Props = {
  text: string;
  /** 字号等，要和输入框一致；不和下面的颜色类放进同一个 cn，免得被当成同组互斥吞掉 */
  className?: string;
};

/**
 * 必填输入框的占位：原生 placeholder 画不了红星，清空它，改用这一层叠在输入框上，
 * 值为空时显示「文字 + 红星」。父级要 `relative`，输入框左内边距是 12px（px-3 / p-3）。
 */
export function RequiredPlaceholder({ text, className = "" }: Props) {
  return (
    <span
      aria-hidden
      className={`pointer-events-none absolute inset-y-0 left-3 flex items-center text-placeholder ${className}`}
    >
      {text}
      <span className="ml-0.5 text-danger-primary">*</span>
    </span>
  );
}
