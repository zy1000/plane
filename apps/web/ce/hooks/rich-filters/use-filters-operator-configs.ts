/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TSupportedOperators } from "@plane/types";
import {
  CORE_OPERATORS,
  EXTENDED_COLLECTION_OPERATOR,
  EXTENDED_EQUALITY_OPERATOR,
  EXTENDED_NULL_OPERATOR,
} from "@plane/types";

export type TFiltersOperatorConfigs = {
  allowedOperators: Set<TSupportedOperators>;
  allowNegative: boolean;
};

export type TUseFiltersOperatorConfigsProps = {
  workspaceSlug: string;
};

const DEFAULT_FILTERS_OPERATOR_CONFIGS: TFiltersOperatorConfigs = {
  allowedOperators: new Set([
    ...Object.values(CORE_OPERATORS),
    EXTENDED_EQUALITY_OPERATOR.CONTAINS,
    EXTENDED_EQUALITY_OPERATOR.NOT_CONTAINS,
    EXTENDED_EQUALITY_OPERATOR.NOT_EXACT,
    EXTENDED_COLLECTION_OPERATOR.NOT_IN,
    EXTENDED_NULL_OPERATOR.IS_EMPTY,
    EXTENDED_NULL_OPERATOR.IS_NOT_EMPTY,
  ]),
  allowNegative: false,
};

export const useFiltersOperatorConfigs = (_props: TUseFiltersOperatorConfigsProps): TFiltersOperatorConfigs =>
  DEFAULT_FILTERS_OPERATOR_CONFIGS;
