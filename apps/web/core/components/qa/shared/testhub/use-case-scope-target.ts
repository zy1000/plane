import { useEffect, useMemo, useState } from "react";
import { readLastRepository, type TScopeProductGroup } from "./project-case-scope";

export type TCaseScopeProductOption = {
  value: string;
  label: string;
  searchText: string;
  disabled: boolean;
  unavailableReason: string;
  name: string;
  shortName: string | null;
  identifier: string;
  isSet: boolean;
  parentSetId: string | null;
};

type TOptions = {
  /** 项目入口传关联产品及各自用例库；不传（或为空）则不可改，目标就是当前所在的产品 / 测试库 */
  groups?: TScopeProductGroup[];
  productId?: string;
  repositoryId?: string;
  /** 弹窗每次打开都回到当前所在的产品 / 测试库 */
  isOpen: boolean;
  /** 换了测试库（含换产品带出的换库）：调用方清掉跟着库走的东西，如模块、标签 */
  onRepositoryChange?: (repositoryId?: string) => void;
};

/** 新建用例 / 从模板导入共用：目标「所属产品 / 所属测试库」，默认当前所在的，项目入口下可改 */
export const useCaseScopeTarget = ({ groups, productId, repositoryId, isOpen, onRepositoryChange }: TOptions) => {
  const enabled = Boolean(groups?.length);
  const [selectedProductId, setSelectedProductId] = useState<string | undefined>(productId);
  const [selectedRepositoryId, setSelectedRepositoryId] = useState<string | undefined>(repositoryId);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedProductId(productId);
    setSelectedRepositoryId(repositoryId);
  }, [isOpen, productId, repositoryId]);

  const targetProductId = enabled ? selectedProductId : productId;
  const targetRepositoryId = enabled ? selectedRepositoryId : repositoryId;

  const productOptions = useMemo<TCaseScopeProductOption[]>(
    () =>
      (groups ?? []).map((group) => {
        const unavailable = group.failed ? "无权限" : group.repositories.length === 0 ? "暂无用例库" : "";
        return {
          value: group.productId,
          label: unavailable ? `${group.productName}（${unavailable}）` : group.productName,
          searchText: `${group.productName} ${group.productShortName ?? ""} ${group.productIdentifier ?? ""}`,
          disabled: Boolean(unavailable),
          unavailableReason: unavailable,
          name: group.productName,
          shortName: group.productShortName ?? null,
          identifier: group.productIdentifier ?? "",
          isSet: Boolean(group.productIsSet),
          parentSetId: group.productSetId ?? null,
        };
      }),
    [groups]
  );
  const targetGroup = groups?.find((group) => group.productId === targetProductId);
  const repositoryOptions = useMemo(
    () => (targetGroup?.repositories ?? []).map((repo) => ({ value: repo.id, label: repo.name })),
    [targetGroup]
  );

  const changeRepository = (nextRepositoryId?: string) => {
    setSelectedRepositoryId(nextRepositoryId);
    onRepositoryChange?.(nextRepositoryId);
  };
  // 换产品：测试库默认上次在这个产品下看的，没有就第一个
  const changeProduct = (nextProductId: string) => {
    setSelectedProductId(nextProductId);
    const repositories = groups?.find((group) => group.productId === nextProductId)?.repositories ?? [];
    const last = readLastRepository(nextProductId);
    changeRepository((repositories.find((repo) => repo.id === last) ?? repositories[0])?.id);
  };

  const targetRepositoryName = targetGroup?.repositories.find((repo) => repo.id === targetRepositoryId)?.name;

  return {
    enabled,
    productId: targetProductId,
    repositoryId: targetRepositoryId,
    productOptions,
    repositoryOptions,
    changeProduct,
    changeRepository,
    /** 选到了别的测试库（当前列表里看不到结果） */
    movedElsewhere: enabled && targetRepositoryId !== repositoryId,
    /** 「产品 / 测试库」，提示用 */
    targetLabel: targetGroup && targetRepositoryName ? `${targetGroup.productName} / ${targetRepositoryName}` : "",
  };
};
