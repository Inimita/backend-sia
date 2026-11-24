export interface User {
  id_user: number;
  username: string;
  email: string;
  nama_lengkap: string;
  is_active: boolean;
  created_at: string;
}

export type CreateUserInput = {
  username: string;
  email: string;
  nama_lengkap: string;
  is_active?: boolean;
};

export type UpdateUserInput = Partial<CreateUserInput>;