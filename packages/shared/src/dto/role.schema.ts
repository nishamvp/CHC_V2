import { z } from 'zod';

export const createRoleSchema = z.object({
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().max(200).optional(),
  permissionCodes: z.array(z.string().min(1)).min(1),
});
export type CreateRoleDto = z.infer<typeof createRoleSchema>;

export const updateRoleSchema = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  description: z.string().trim().max(200).optional(),
  permissionCodes: z.array(z.string().min(1)).min(1).optional(),
});
export type UpdateRoleDto = z.infer<typeof updateRoleSchema>;

export const assignRoleSchema = z
  .object({
    roleId: z.string().uuid(),
    scope: z.enum(['GLOBAL', 'DEPARTMENT']),
    departmentId: z.string().uuid().optional(),
  })
  .refine((v) => (v.scope === 'DEPARTMENT') === Boolean(v.departmentId), {
    message: 'DEPARTMENT scope needs a departmentId, and GLOBAL scope must not have one',
    path: ['departmentId'],
  });
export type AssignRoleDto = z.infer<typeof assignRoleSchema>;