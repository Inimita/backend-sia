import { z } from "zod";

export const createUserSchema = z.object({
  username: z.string().trim().min(3, "Username minimal 3 karakter"),
  email: z.string().email("Format email tidak valid"),
  nama_lengkap: z.string().trim().min(1, "Nama lengkap wajib diisi"),
  is_active: z.boolean().optional().default(true),
});

export const updateUserSchema = z.object({
  username: z.string().trim().min(3).optional(),
  email: z.string().email().optional(),
  nama_lengkap: z.string().trim().min(1).optional(),
  is_active: z.boolean().optional(),
}).refine(
  (data) => Object.keys(data).length > 0,
  "Minimal satu data harus diubah"
);

export type CreateUserSchema = z.infer<typeof createUserSchema>;
export type UpdateUserSchema = z.infer<typeof updateUserSchema>;