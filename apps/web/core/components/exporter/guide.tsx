/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import { useParams, useSearchParams } from "next/navigation";
import { mutate } from "swr";
// constants
import { EXPORT_SERVICES_LIST } from "@/constants/fetch-keys";
// local imports
import { ExportForm } from "./export-form";
import { PrevExports } from "./prev-exports";

export const ExportGuide = observer(function ExportGuide() {
  // router
  const { workspaceSlug } = useParams();
  const searchParams = useSearchParams();
  const provider = searchParams.get("provider");
  // state
  const [perPage, setPerPage] = useState(10);
  const [cursor, setCursor] = useState<string | undefined>(`10:0:0`);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-y-8 overflow-hidden">
      <div className="shrink-0">
        <ExportForm
          workspaceSlug={workspaceSlug}
          provider={provider}
          mutateServices={() => mutate(EXPORT_SERVICES_LIST(workspaceSlug, `${cursor}`, `${perPage}`))}
        />
      </div>
      <PrevExports
        workspaceSlug={workspaceSlug}
        cursor={cursor}
        per_page={perPage}
        setCursor={setCursor}
        onPerPageChange={(nextSize) => {
          setPerPage(nextSize);
          setCursor(`${nextSize}:0:0`);
        }}
      />
    </div>
  );
});
