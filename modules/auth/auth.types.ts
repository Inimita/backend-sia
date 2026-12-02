
// Data user yang boleh dikembalikan ke frontend
export interface AuthUser {
  id_user: number;
  username: string;
  email: string;
  nama_lengkap: string | null;
  is_active: boolean;
  id_role: number;
  id_karyawan: number | null;
}

// Input untuk login
export type LoginInput = {
  identifier: string;
  password: string;
};

// Hasil login
export type LoginResult = {
  user: AuthUser;
};