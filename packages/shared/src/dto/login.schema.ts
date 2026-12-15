import { z } from "zod";

export const loginSchema = z.object({
  orgSlug: z.string().trim().toLowerCase().min(1).max(50),
  username: z.string().min(1, "Username is required"),
  password: z.string().min(8, "Password must be at least 8 characters"),
});

export type LoginDto = z.infer<typeof loginSchema>;