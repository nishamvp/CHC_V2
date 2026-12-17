import { z } from "zod";
import { ATTACHMENT_MAX_BYTES } from "../attachments";

export const requestUploadSchema = z.object({
  filename: z.string().trim().min(1).max(255),
  mime: z.string().trim().min(1).max(150),
  size: z.number().int().min(1).max(ATTACHMENT_MAX_BYTES),
  commentId: z.string().uuid().optional(),
});

export type RequestUploadDto = z.infer<typeof requestUploadSchema>;
