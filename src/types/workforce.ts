export type User = {
  id: string;
  employeeId: string | null;
  employeeCode?: string | null;
  branchId?: string | null;
  branchName?: string | null;
  designation?: string | null;
  phone?: string | null;
  joinedOn?: string | null;
  profileImageUrl?: string | null;
  email: string;
  fullName: string;
  role: "admin" | "employee";
  canOperateAttendance?: boolean;
  mustChangePassword: boolean;
};
export type Row = Record<string, any>;
