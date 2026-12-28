/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { Database as HocuspocusDatabase } from "@hocuspocus/extension-database";
// plane imports
import {
  getAllDocumentFormatsFromDocumentEditorBinaryData,
  getBinaryDataFromDocumentEditorHTMLString,
  sanitizeDocumentBinary,
} from "@plane/editor";
import type { TDocumentPayload } from "@plane/types";
import { logger } from "@plane/logger";
// lib
import { AppError } from "@/lib/errors";
// services
import { getPageService } from "@/services/page/handler";
// type
import type { FetchPayloadWithContext, StorePayloadWithContext } from "@/types";
import { ForceCloseReason, CloseCode } from "@/types/admin-commands";
import { broadcastError } from "@/utils/broadcast-error";
import { Redis } from "./redis";
// force close utility
import { forceCloseDocumentAcrossServers } from "./force-close-handler";

const fetchDocument = async ({ context, documentName: pageId, instance }: FetchPayloadWithContext) => {
  try {
    const service = getPageService(context.documentType, context);
    // fetch details
    const response = (await service.fetchDescriptionBinary(pageId)) as Buffer;
    const binaryData = new Uint8Array(response);
    // if binary data is empty, convert HTML to binary data
    if (binaryData.byteLength === 0) {
      const pageDetails = await service.fetchDetails(pageId);
      const convertedBinaryData = getBinaryDataFromDocumentEditorHTMLString(
        pageDetails.description_html ?? "<p></p>",
        pageDetails.name
      );
      if (convertedBinaryData) {
        // save the converted binary data back to the database
        try {
          const { contentBinaryEncoded, contentHTML, contentJSON } = getAllDocumentFormatsFromDocumentEditorBinaryData(
            convertedBinaryData,
            true
          );
          const payload: TDocumentPayload = {
            description_binary: contentBinaryEncoded,
            description_html: contentHTML,
            description_json: contentJSON,
          };
          await service.updateDescriptionBinary(pageId, payload);
        } catch (e) {
          const error = new AppError(e);
          logger.error("Failed to save binary after first conversion from html:", error);
        }
        return convertedBinaryData;
      }
    }
    // 防御存量/异常文档中 orderedList.start 为 NaN 等非法值，避免前端打开卡死
    const { binary: sanitizedBinary, changed: wasSanitized } = sanitizeDocumentBinary(binaryData);
    if (wasSanitized) {
      logger.warn(`Sanitized invalid orderedList start attribute in document ${pageId}`);
      if (!context?.isReadOnly) {
        try {
          const { contentBinaryEncoded, contentHTML, contentJSON } =
            getAllDocumentFormatsFromDocumentEditorBinaryData(sanitizedBinary, true);
          await service.updateDescriptionBinary(pageId, {
            description_binary: contentBinaryEncoded,
            description_html: contentHTML,
            description_json: contentJSON,
          });
        } catch (e) {
          logger.error("Failed to persist sanitized document binary:", new AppError(e));
        }
      }
      return sanitizedBinary;
    }
    // return binary data
    return binaryData;
  } catch (error) {
    const appError = new AppError(error, { context: { pageId } });
    logger.error("Error in fetching document", appError);

    // Broadcast error to frontend for user document types
    await broadcastError(
      instance,
      pageId,
      "Unable to load page content.",
      "fetch",
      context,
      "LIVE_FETCH_FAILED"
    );

    throw appError;
  }
};

const storeDocument = async ({
  context,
  state: pageBinaryData,
  documentName: pageId,
  instance,
}: StorePayloadWithContext) => {
  if (context?.isReadOnly) return;
  try {
    const service = getPageService(context.documentType, context);
    // convert binary data to all formats
    const { contentBinaryEncoded, contentHTML, contentJSON } = getAllDocumentFormatsFromDocumentEditorBinaryData(
      pageBinaryData,
      true
    );
    // create payload
    const payload: TDocumentPayload = {
      description_binary: contentBinaryEncoded,
      description_html: contentHTML,
      description_json: contentJSON,
    };
    await service.updateDescriptionBinary(pageId, payload);
    // 落库成功后广播 document_stored，前端据此立即结束保存态并刷新关联对象等衍生数据
    try {
      const redisExtension = instance?.configuration?.extensions?.find((ext) => ext instanceof Redis);
      if (redisExtension) {
        await redisExtension.broadcastToDocument(pageId, {
          action: "document_stored",
          page_id: pageId,
          timestamp: new Date().toISOString(),
        });
      }
    } catch (broadcastErr) {
      logger.warn("Failed to broadcast document_stored event:", broadcastErr);
    }
  } catch (error) {
    const appError = new AppError(error, { context: { pageId } });
    logger.error("Error in updating document:", appError);

    const rawDetail = `${JSON.stringify((error as any)?.response?.data || "")} ${appError.responseDetail || ""} ${appError.message || ""}`;
    const isContentTooLarge =
      appError.statusCode === 413 || rawDetail.includes("exceeds maximum size limit");
    const isPageLocked = rawDetail.includes("PAGE_LOCKED");
    const isPageArchived = rawDetail.includes("PAGE_ARCHIVED");

    // Determine if we should disconnect and unload
    const shouldDisconnect = isContentTooLarge;

    // Determine error message and code
    let errorMessage: string;
    let errorCode: "content_too_large" | "page_locked" | "page_archived" | "LIVE_STORE_FAILED";

    if (isContentTooLarge) {
      errorMessage = "Page content exceeds maximum size limit (10MB).";
      errorCode = "content_too_large";
    } else if (isPageLocked) {
      errorMessage = "Page is locked.";
      errorCode = "page_locked";
    } else if (isPageArchived) {
      errorMessage = "Page is archived.";
      errorCode = "page_archived";
    } else {
      errorMessage = "Failed to auto-save page.";
      errorCode = "LIVE_STORE_FAILED";
    }

    // Broadcast error to frontend for user document types
    await broadcastError(instance, pageId, errorMessage, "store", context, errorCode, shouldDisconnect);

    // If we should disconnect, close connections and unload document
    if (shouldDisconnect) {
      // Map error code to ForceCloseReason with proper types
      const reason =
        errorCode === "content_too_large" ? ForceCloseReason.DOCUMENT_TOO_LARGE : ForceCloseReason.CRITICAL_ERROR;

      const closeCode = errorCode === "content_too_large" ? CloseCode.DOCUMENT_TOO_LARGE : CloseCode.FORCE_CLOSE;

      // force close connections and unload document
      await forceCloseDocumentAcrossServers(instance, pageId, reason, closeCode);

      // Don't throw after force close - document is already unloaded
      // Throwing would cause hocuspocus's finally block to access the null document
      return;
    }

    throw appError;
  }
};

export class Database extends HocuspocusDatabase {
  constructor() {
    super({ fetch: fetchDocument, store: storeDocument });
  }
}
