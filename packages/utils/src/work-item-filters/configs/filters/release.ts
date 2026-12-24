/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { FILTER_EMPTY_VALUE } from "@plane/constants";
import type { IRelease, TFilterProperty, TSupportedOperators } from "@plane/types";
import { EQUALITY_OPERATOR, COLLECTION_OPERATOR } from "@plane/types";
// local imports
import type { TCreateFilterConfigParams, IFilterIconConfig, TCreateFilterConfig } from "../../../rich-filters";
import { createFilterConfig, getMultiSelectConfig, createOperatorConfigEntry } from "../../../rich-filters";

export type TCreateReleaseFilterParams = TCreateFilterConfigParams &
  IFilterIconConfig<undefined> & {
    releases: IRelease[];
  };

export const getReleaseMultiSelectConfig = (
  params: TCreateReleaseFilterParams,
  singleValueOperator: TSupportedOperators = EQUALITY_OPERATOR.EXACT
) =>
  getMultiSelectConfig<IRelease, string, undefined>(
    {
      items: params.releases,
      getId: (release) => release.id,
      getLabel: (release) => release.name,
      getValue: (release) => release.id,
      getIconData: () => undefined,
    },
    {
      singleValueOperator,
      emptyOption: { value: FILTER_EMPTY_VALUE },
      ...params,
    },
    {
      ...params,
    }
  );

export const getReleaseFilterConfig =
  <P extends TFilterProperty>(key: P): TCreateFilterConfig<P, TCreateReleaseFilterParams> =>
  (params: TCreateReleaseFilterParams) =>
    createFilterConfig<P>({
      id: key,
      label: "发布",
      ...params,
      icon: params.filterIcon,
      supportedOperatorConfigsMap: new Map([
        createOperatorConfigEntry(COLLECTION_OPERATOR.IN, params, (updatedParams) =>
          getReleaseMultiSelectConfig(updatedParams, EQUALITY_OPERATOR.EXACT)
        ),
        createOperatorConfigEntry(COLLECTION_OPERATOR.NOT_IN, params, (updatedParams) =>
          getReleaseMultiSelectConfig(updatedParams, EQUALITY_OPERATOR.NOT_EXACT)
        ),
      ]),
    });
