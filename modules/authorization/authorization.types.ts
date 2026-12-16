
export type Cycle =
  | "pendapatan"
  | "pengeluaran"
  | "produksi"
  | "penggajian"
  | "perpajakan";

export interface AuthorizationUser {
  id_user: number;
  id_role: number;
  is_active: boolean;
}

export interface AssignmentDuty {
  id_assignment: number;
  id_duty: number;
  siklus: Cycle;
}

export interface AuthorizationContext {
  id_user: number;
  id_role: number;
  siklus: Cycle;
  id_assignment: number;
}

export interface AuthorizationResult {
  allowed: boolean;
  message: string;
  context?: AuthorizationContext;
}
