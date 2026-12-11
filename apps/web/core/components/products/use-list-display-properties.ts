import { useCallback, useEffect, useMemo, useState } from "react";
import { getValueFromLocalStorage, setValueIntoLocalStorage } from "@/hooks/use-local-storage";

export type TListDisplay<K extends string> = {
  displayProperties: Record<K, boolean>;
  toggleDisplayProperty: (key: K) => void;
  setDisplayProperties: (next: Partial<Record<K, boolean>>) => void;
};

const readStored = <K extends string>(storageKey: string): Partial<Record<K, boolean>> =>
  getValueFromLocalStorage(storageKey, {}) ?? {};

/**
 * 列表的「显示属性」（哪些列显示）：记在本地，下次进来还是上次的列。
 * 存的值与默认值合并，以后加列时新列走默认；改了默认值要给 storageKey 升版本号。
 */
export const useListDisplayProperties = <K extends string>(
  storageKey: string,
  defaults: Record<K, boolean>
): TListDisplay<K> => {
  const [stored, setStored] = useState(() => readStored<K>(storageKey));

  useEffect(() => {
    setStored(readStored<K>(storageKey));
  }, [storageKey]);

  const displayProperties = useMemo(() => ({ ...defaults, ...stored }), [defaults, stored]);

  const toggleDisplayProperty = useCallback(
    (key: K) => {
      const next = { ...displayProperties, [key]: !displayProperties[key] };
      setStored(next);
      setValueIntoLocalStorage(storageKey, next);
    },
    [displayProperties, storageKey]
  );

  const setDisplayProperties = useCallback(
    (patch: Partial<Record<K, boolean>>) => {
      const next = { ...defaults, ...patch };
      setStored(next);
      setValueIntoLocalStorage(storageKey, next);
    },
    [defaults, storageKey]
  );

  return { displayProperties, toggleDisplayProperty, setDisplayProperties };
};
