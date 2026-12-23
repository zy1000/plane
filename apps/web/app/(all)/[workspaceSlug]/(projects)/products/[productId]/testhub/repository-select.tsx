"use client";

import React from "react";
import { Combobox } from "@headlessui/react";
import { Search, ChevronDown, Check } from "lucide-react";
import { usePopper } from "react-popper";
import { cn } from "@plane/utils";
import { useOutsideClickDetector } from "@plane/hooks";
import { primeRepositoryMetaCache } from "@/hooks/store/use-case-repository-modules";
import { RepositoryService } from "@/services/qa";

type TRepository = { id: string; name: string; description?: string | null };

const repositoryListCache = new Map<string, TRepository[]>();

type RepositorySelectProps = {
  workspaceSlug: string;
  productId?: string;
  className?: string;
  buttonClassName?: string;
  labelClassName?: string;
  hideChevron?: boolean;
  defaultRepositoryId?: string | null;
  /** 列表尚未加载或超出列表范围时兜底显示的当前库名称 */
  fallbackLabel?: string | null;
  /** 是否在下拉顶部显示「全部测试库」选项，默认 true */
  allowAll?: boolean;
  onRepositoryChange?: (repository: { id: string | null; name?: string | null }) => void;
  /** 本产品属于某个产品集时传本产品 id：下拉里并入引用的产品集用例库 */
  referenceProductId?: string;
};

export const RepositorySelect: React.FC<RepositorySelectProps> = ({
  workspaceSlug,
  productId,
  className,
  buttonClassName,
  labelClassName,
  hideChevron = false,
  defaultRepositoryId = null,
  fallbackLabel = null,
  allowAll = true,
  onRepositoryChange,
  referenceProductId,
}) => {
  const listCacheKey = `${workspaceSlug}:${referenceProductId || productId || "all"}`;
  const [isOpen, setIsOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [repositories, setRepositories] = React.useState<TRepository[]>(() => repositoryListCache.get(listCacheKey) ?? []);
  const [isLoading, setIsLoading] = React.useState(false);
  const [selectedId, setSelectedId] = React.useState<string | null>(defaultRepositoryId);

  React.useEffect(() => {
    setSelectedId(defaultRepositoryId);
  }, [defaultRepositoryId]);

  const [referenceElement, setReferenceElement] = React.useState<HTMLButtonElement | null>(null);
  const [popperElement, setPopperElement] = React.useState<HTMLDivElement | null>(null);
  const dropdownRef = React.useRef<HTMLDivElement | null>(null);
  const { styles, attributes } = usePopper(referenceElement, popperElement, { placement: "bottom-start" });
  useOutsideClickDetector(dropdownRef, () => setIsOpen(false));

  const fetchRepositories = React.useCallback(
    async (nameQuery?: string) => {
      if (!nameQuery && !repositoryListCache.has(listCacheKey)) setIsLoading(true);
      else if (nameQuery) setIsLoading(true);
      try {
        const service = new RepositoryService();
        const params: any = {
          page_size: 200,
          ...(nameQuery ? { name__icontains: nameQuery } : {}),
        };
        // 引用模式不能同时带 product_id（会被收窄成只剩自有的库）
        if (referenceProductId) params.reference_product_id = referenceProductId;
        else if (productId) params.product_id = productId;
        const resp = await service.getRepositories(workspaceSlug, params);
        const rawList: any[] = resp?.data ?? [];
        primeRepositoryMetaCache(rawList);
        const list: TRepository[] = rawList.map((r: any) => ({ id: r.id, name: r.name, description: r.description }));
        if (!nameQuery) repositoryListCache.set(listCacheKey, list);
        setRepositories(list);
      } catch (e) {
      } finally {
        setIsLoading(false);
      }
    },
    [workspaceSlug, productId, referenceProductId, listCacheKey]
  );

  React.useEffect(() => {
    const cached = repositoryListCache.get(listCacheKey);
    if (cached) setRepositories(cached);
    fetchRepositories();
  }, [fetchRepositories, listCacheKey]);
  const queryMountedRef = React.useRef(false);
  React.useEffect(() => {
    if (!queryMountedRef.current) {
      queryMountedRef.current = true;
      return;
    }
    const handler = setTimeout(() => {
      if (query.trim()) fetchRepositories(query.trim());
      else fetchRepositories();
    }, 250);
    return () => clearTimeout(handler);
  }, [query, fetchRepositories]);

  const filtered = React.useMemo(() => {
    if (!query.trim()) return repositories;
    const q = query.toLowerCase();
    return repositories.filter((r) => r.name.toLowerCase().includes(q));
  }, [repositories, query]);

  const selectedName = selectedId
    ? (repositories.find((r) => r.id === selectedId)?.name ?? fallbackLabel ?? "已选择的测试库")
    : "全部测试库";
  const onChange = (val: string | null) => {
    setSelectedId(val);
    const selectedRepo = val ? repositories.find((r) => r.id === val) : null;
    onRepositoryChange?.({ id: val, name: selectedRepo?.name ?? null });
    setIsOpen(false);
  };

  return (
    <Combobox as="div" ref={dropdownRef} value={selectedId} onChange={onChange} className={cn("relative", className)}>
      <Combobox.Button as={React.Fragment}>
        <button
          ref={setReferenceElement}
          type="button"
          className={cn(
            "flex items-center gap-1 rounded border-[0.5px] border-subtle-1 px-3 py-1.5 text-xs hover:bg-layer-1-hover min-w-[220px]",
            buttonClassName
          )}
          onClick={() => setIsOpen((p) => !p)}
        >
          <span className={cn("truncate max-w-[180px]", labelClassName)}>{selectedName}</span>
          {!hideChevron && <ChevronDown className="h-3 w-3 flex-shrink-0" />}
        </button>
      </Combobox.Button>

      {isOpen && (
        <Combobox.Options className="fixed z-30" static>
          <div
            className="my-1 min-w-56 rounded border-[0.5px] border-subtle-1 bg-surface-1 px-2 py-2.5 text-xs shadow-raised-200 focus:outline-none"
            ref={setPopperElement}
            style={styles.popper}
            {...attributes.popper}
          >
            <div className="flex items-center gap-1.5 rounded border border-subtle-1 bg-layer-1 px-2">
              <Search className="h-3.5 w-3.5 text-placeholder" strokeWidth={1.5} />
              <Combobox.Input
                as="input"
                className="w-full bg-transparent py-1 text-xs text-primary placeholder:text-placeholder focus:outline-none"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="按名称搜索"
              />
            </div>

            <div className="mt-2 max-h-48 overflow-y-scroll space-y-1">
              {allowAll && (
                <Combobox.Option
                  key="__all__"
                  value={null}
                  className={({ active, selected }) =>
                    cn(
                      "flex w-full cursor-pointer select-none items-center justify-between gap-2 truncate rounded px-1 py-1.5",
                      active && "bg-layer-1-hover",
                      selected ? "text-primary" : "text-primary"
                    )
                  }
                >
                  {({ selected }) => (
                    <>
                      <span className="flex-grow truncate">全部测试库</span>
                      {selected && <Check className="h-3.5 w-3.5 flex-shrink-0" />}
                    </>
                  )}
                </Combobox.Option>
              )}

              {isLoading ? (
                <div className="flex items-center justify-center py-2">
                  <div className="w-4 h-4 border-2 border-accent-strong border-t-transparent rounded-full animate-spin" />
                </div>
              ) : filtered.length > 0 ? (
                filtered.map((repo) => (
                  <Combobox.Option
                    key={repo.id}
                    value={repo.id}
                    className={({ active, selected }) =>
                      cn(
                        "flex w-full cursor-pointer select-none items-center justify-between gap-2 truncate rounded px-1 py-1.5",
                        active && "bg-layer-1-hover",
                        selected ? "text-primary" : "text-primary"
                      )
                    }
                  >
                    {({ selected }) => (
                      <>
                        <span className="flex-grow truncate">{repo.name}</span>
                        {selected && <Check className="h-3.5 w-3.5 flex-shrink-0" />}
                      </>
                    )}
                  </Combobox.Option>
                ))
              ) : (
                <p className="text-placeholder italic py-1 px-1.5">没有匹配项</p>
              )}
            </div>
          </div>
        </Combobox.Options>
      )}
    </Combobox>
  );
};
