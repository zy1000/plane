import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import type { TNetworkZone } from "@plane/types";
import { EModalPosition, EModalWidth, ModalCore } from "@plane/ui";
import { cn } from "@plane/utils";

type Props = {
  isOpen: boolean;
  memberCount: number;
  onClose: () => void;
  onSubmit: (zone: TNetworkZone | null) => Promise<void>;
};

const OPTIONS: { value: TNetworkZone | null; labelKey: string }[] = [
  { value: "wan", labelKey: "network_zone.wan" },
  { value: "lan", labelKey: "network_zone.lan" },
  { value: null, labelKey: "network_zone.unbound" },
];

/** 批量设置大网 / 小网归属弹窗 */
export function MemberBulkNetworkZoneModal(props: Props) {
  const { isOpen, memberCount, onClose, onSubmit } = props;
  const { t } = useTranslation();
  const [zone, setZone] = useState<TNetworkZone | null>("wan");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setZone("wan");
    setError(null);
  }, [isOpen]);

  const handleSubmit = async () => {
    setIsSubmitting(true);
    setError(null);
    try {
      await onSubmit(zone);
    } catch (submitError) {
      const payload = submitError as { error?: string } | undefined;
      setError(payload?.error ?? "保存失败，请重试");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <ModalCore isOpen={isOpen} handleClose={onClose} position={EModalPosition.TOP} width={EModalWidth.MD}>
      <div className="flex items-center justify-between border-b border-subtle px-5 py-4">
        <div className="flex items-baseline gap-2">
          <h2 className="text-14 font-medium text-primary">批量设置网络归属</h2>
          <span className="text-12 tabular-nums text-tertiary">已选 {memberCount} 人</span>
        </div>
        <button
          type="button"
          className="grid size-8 place-items-center rounded-md text-secondary transition-colors hover:bg-layer-transparent-hover disabled:opacity-50"
          onClick={onClose}
          disabled={isSubmitting}
          aria-label="关闭"
        >
          <X className="size-4" />
        </button>
      </div>

      <div className="flex flex-col gap-4 px-5 py-5">
        <div className="flex flex-col gap-1.5">
          <span className="text-12 font-medium text-secondary">
            网络归属<span className="ml-0.5 text-danger-primary">*</span>
          </span>
          <div className="grid grid-cols-3 gap-2">
            {OPTIONS.map((option) => {
              const active = zone === option.value;
              return (
                <button
                  key={String(option.value)}
                  type="button"
                  onClick={() => setZone(option.value)}
                  className={cn(
                    "h-9 rounded-md border text-13 transition-colors",
                    active
                      ? "border-accent-strong bg-accent-subtle font-medium text-accent-primary"
                      : "border-subtle-1 bg-surface-1 text-secondary hover:bg-layer-1 hover:text-primary"
                  )}
                >
                  {t(option.labelKey)}
                </button>
              );
            })}
          </div>
        </div>

        <p className="text-12 text-warning-primary">
          变更后将立即踢掉所选 {memberCount} 名成员的所有已登录会话。
        </p>

        {error && <p className="text-12 leading-4 text-danger-primary">{error}</p>}

        <div className="flex items-center justify-end gap-2">
          <Button variant="secondary" size="lg" type="button" onClick={onClose} disabled={isSubmitting}>
            取消
          </Button>
          <Button variant="primary" size="lg" type="button" loading={isSubmitting} onClick={() => void handleSubmit()}>
            确认变更
          </Button>
        </div>
      </div>
    </ModalCore>
  );
}
