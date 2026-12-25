/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef } from "react";
import { observer } from "mobx-react";
import { useParams } from "next/navigation";
import type { SubmitHandler } from "react-hook-form";
import { Controller, useForm } from "react-hook-form";
import { useOutsideClickDetector } from "@plane/hooks";
import { useTranslation } from "@plane/i18n";
// plane helpers
// plane ui
import { FavoriteFolderIcon } from "@plane/propel/icons";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { Input } from "@plane/ui";
// hooks
import { useFavorite } from "@/hooks/store/use-favorite";

type TForm = {
  name: string;
  entity_type: string;
  parent: string | null;
  project_id: string | null;
  is_folder: boolean;
};
type TProps = {
  setCreateNewFolder: (value: boolean | string | null) => void;
  actionType: "create" | "rename";
  defaultName?: string;
  favoriteId?: string;
};
export const NewFavoriteFolder = observer(function NewFavoriteFolder(props: TProps) {
  const { setCreateNewFolder, actionType, defaultName, favoriteId } = props;
  const { t } = useTranslation();
  const { workspaceSlug } = useParams();
  const { addFavorite, updateFavorite, existingFolders } = useFavorite();

  // ref
  const ref = useRef<HTMLDivElement>(null);
  const isSubmittingRef = useRef(false);
  const isComposingRef = useRef(false);
  const pendingOutsideSubmitRef = useRef(false);

  // form info
  const { handleSubmit, control, setValue, setFocus, getValues } = useForm<TForm>({
    reValidateMode: "onChange",
    defaultValues: {
      name: defaultName ?? "",
    },
  });

  const closeFolderInput = () => {
    setCreateNewFolder(false);
    setValue("name", "");
  };

  const submitFolder = (rawName: string | undefined, options?: { silentOnEmpty?: boolean }) => {
    if (isSubmittingRef.current) return;

    const trimmedName = (rawName ?? "").trim();

    if (trimmedName === "") {
      if (options?.silentOnEmpty) {
        closeFolderInput();
        return;
      }
      setToast({
        type: TOAST_TYPE.ERROR,
        title: t("error"),
        message: t("folder_name_cannot_be_empty"),
      });
      return;
    }

    if (actionType === "rename" && trimmedName === (defaultName ?? "").trim()) {
      closeFolderInput();
      return;
    }

    if (existingFolders.some((folderName) => folderName?.trim() === trimmedName)) {
      setToast({
        type: TOAST_TYPE.ERROR,
        title: t("error"),
        message: t("folder_already_exists"),
      });
      return;
    }

    if (actionType === "create") {
      isSubmittingRef.current = true;
      const payload = {
        entity_type: "folder",
        is_folder: true,
        name: trimmedName,
        parent: null,
        project_id: null,
      };
      addFavorite(workspaceSlug.toString(), payload)
        .then(() => {
          setToast({
            type: TOAST_TYPE.SUCCESS,
            title: t("success"),
            message: t("favorite_created_successfully"),
          });
        })
        .catch(() => {
          setToast({
            type: TOAST_TYPE.ERROR,
            title: t("error"),
            message: t("something_went_wrong"),
          });
        });
      closeFolderInput();
      return;
    }

    if (!favoriteId) return;
    isSubmittingRef.current = true;
    updateFavorite(workspaceSlug.toString(), favoriteId, { name: trimmedName })
      .then(() => {
        setToast({
          type: TOAST_TYPE.SUCCESS,
          title: t("success"),
          message: t("favorite_updated_successfully"),
        });
      })
      .catch(() => {
        setToast({
          type: TOAST_TYPE.ERROR,
          title: t("error"),
          message: t("something_went_wrong"),
        });
      });
    closeFolderInput();
  };

  const handleFormSubmit: SubmitHandler<TForm> = (formData) => {
    submitFolder(formData.name, { silentOnEmpty: false });
  };

  useEffect(() => {
    setFocus("name");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useOutsideClickDetector(
    ref,
    () => {
      if (isComposingRef.current) {
        pendingOutsideSubmitRef.current = true;
        return;
      }
      submitFolder(getValues("name"), { silentOnEmpty: true });
    },
    true
  );

  return (
    <div className="flex items-center gap-1.5 px-2 py-[1px]" ref={ref}>
      <FavoriteFolderIcon className="size-4" />
      <form onSubmit={handleSubmit(handleFormSubmit)}>
        <Controller
          name="name"
          control={control}
          render={({ field }) => (
            <Input
              className="w-full"
              placeholder={t("new_folder")}
              aria-label={t("aria_labels.projects_sidebar.enter_folder_name")}
              {...field}
              onCompositionStart={() => {
                isComposingRef.current = true;
              }}
              onCompositionEnd={() => {
                isComposingRef.current = false;
              }}
              onBlur={(e) => {
                field.onBlur();
                if (pendingOutsideSubmitRef.current) {
                  pendingOutsideSubmitRef.current = false;
                  submitFolder(e.target.value, { silentOnEmpty: true });
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  pendingOutsideSubmitRef.current = false;
                  closeFolderInput();
                  return;
                }
                if (e.key === "Enter" && (isComposingRef.current || e.nativeEvent.isComposing)) {
                  e.preventDefault();
                }
              }}
            />
          )}
        />
      </form>
    </div>
  );
});
